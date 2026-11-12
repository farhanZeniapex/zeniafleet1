"use strict";
/**
 * Shared document store: one upload pipeline for every module.
 *
 * Bytes go to a storage backend (S3 in production, local disk for development),
 * metadata to the `documents` table. Nothing about a document is fabricated:
 * the filename, size, checksum and upload time are whatever the user sent.
 *
 * S3 LAYOUT: one bucket, one folder per tenant:
 *
 *   s3://zenia-fleets/
 *     ZENIA_DOCS/
 *       PULPIT/                     <- tenant slug, uppercased
 *         core_vehicle/12/2026/1737...-RC_Book.pdf
 *         gov_contract/3/2026/...
 *       XYZ/                        <- a new client gets the same structure
 *         core_vehicle/...
 *
 * The tenant folder is derived from `tenants.slug`, so a new tenant needs no
 * bucket, no policy and no deploy: its prefix exists the moment it does.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const s3 = require("./s3");

const UPLOAD_ROOT = path.join(__dirname, "..", "..", "uploads");
const ROOT_PREFIX = process.env.DOC_S3_PREFIX || "ZENIA_DOCS";

/** "s3" once DOC_STORAGE says so; "local" otherwise. Never silently downgraded. */
const MODE = (process.env.DOC_STORAGE || "local").toLowerCase() === "s3" ? "s3" : "local";

const MAX_BYTES = 10 * 1024 * 1024; // design: "PDF / DOC / JPG ≤10 MB each"

// ---------------------------------------------------------------- file typing
/**
 * What the bytes actually are.
 *
 * The old code trusted `file.mimetype`, which is whatever the browser chose to
 * put in the multipart part: entirely attacker-controlled. A file claiming
 * image/png but containing markup would be stored and later handed back; the
 * Content-Type header defended the browser, but nothing established that the
 * RC copy an officer approves is a PDF at all.
 *
 * So the type is decided here, from the leading bytes, and the browser's claim
 * is ignored. Anything unrecognised is refused rather than stored as
 * octet-stream: a document store that accepts unknown formats is a file drop.
 */
const SIGNATURES = [
  // the spec allows the header anywhere in the first 1024 bytes, and scanners
  // really do prepend whitespace junk
  { ext: "pdf",  mime: "application/pdf",  test: (b) => b.slice(0, 1024).toString("latin1").includes("%PDF-") },
  { ext: "png",  mime: "image/png",        test: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: "jpg",  mime: "image/jpeg",       test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: "webp", mime: "image/webp",       test: (b) => b.slice(0, 4).toString("latin1") === "RIFF" && b.slice(8, 12).toString("latin1") === "WEBP" },
  // phones default to HEIC; a driver photographing an odometer will send one
  { ext: "heic", mime: "image/heic",       test: (b) => b.slice(4, 8).toString("latin1") === "ftyp" && /^(heic|heix|hevc|mif1)$/.test(b.slice(8, 12).toString("latin1")) },
  // Office formats share a container, so the extension picks between them.
  // Both are inert to us: never executed, always served with nosniff.
  { ext: "zip",  mime: "application/zip",  container: "ooxml", test: (b) => b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07) },
  { ext: "ole",  mime: "application/x-ole-storage", container: "ole2", test: (b) => b.slice(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) },
];

const OOXML_BY_EXT = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const OLE2_BY_EXT = {
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
};

const ALLOWED_LABEL = "PDF, DOC/DOCX, XLS/XLSX, JPG, PNG, WEBP or HEIC";

/** Bytes → { ext, mime }, or null when nothing matches. */
function sniff(buffer, originalName) {
  if (!buffer || buffer.length < 12) return null;
  const declaredExt = path.extname(originalName || "").replace(".", "").toLowerCase();
  for (const sig of SIGNATURES) {
    if (!sig.test(buffer)) continue;
    if (sig.container === "ooxml") {
      const mime = OOXML_BY_EXT[declaredExt];
      // a bare .zip is a container of unknown things; only the Office ones pass
      return mime ? { ext: declaredExt, mime } : null;
    }
    if (sig.container === "ole2") {
      const mime = OLE2_BY_EXT[declaredExt];
      return mime ? { ext: declaredExt, mime } : null;
    }
    // jpeg arrives as .jpeg as often as .jpg; keep what the user called it
    if (sig.ext === "jpg" && declaredExt === "jpeg") return { ext: "jpeg", mime: sig.mime };
    return { ext: sig.ext, mime: sig.mime };
  }
  return null;
}

/**
 * Reject anything we would not want to hand back to a browser later.
 * Returns an error string, or null when the file is acceptable.
 */
// QA-2026-11 (platform-wide, was rental-only): programs and scripts are refused
// by name before their bytes are even looked at, and a file whose name says one
// kind of document while its bytes are another (an .exe renamed .pdf, a PNG
// called .pdf) is refused too. Any image name with any image bytes is fine:
// phones mislabel JPEG and PNG all the time.
const BLOCKED_EXT = new Set(["exe", "bat", "cmd", "sh", "js", "mjs", "msi", "apk", "dll", "scr", "ps1", "vbs", "jar", "html", "htm", "svg", "php"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "heic", "heif"]);
const familyOf = (ext) => (IMAGE_EXT.has(ext) ? "image" : ext === "pdf" ? "pdf" : ["doc", "docx"].includes(ext) ? "word" : ["xls", "xlsx"].includes(ext) ? "excel" : null);

function validate(file) {
  if (!file) return "No file received";
  if (!file.size || !file.buffer || !file.buffer.length) return "File is empty";
  if (file.size > MAX_BYTES) return `File is ${(file.size / 1048576).toFixed(1)} MB: the limit is 10 MB`;
  const name = String(file.originalname || "");
  // every dotted part counts: "rc.exe.pdf" still carries .exe
  const parts = name.toLowerCase().split(".").slice(1);
  const bad = parts.find((p) => BLOCKED_EXT.has(p));
  if (bad) return `.${bad} files cannot be uploaded: send the document as ${ALLOWED_LABEL}.`;
  if (file.buffer.length >= 2 && file.buffer[0] === 0x4d && file.buffer[1] === 0x5a) return "This file is a program, not a document: it cannot be uploaded.";
  const kind = sniff(file.buffer, file.originalname);
  if (!kind) {
    const claimed = file.mimetype || "unknown";
    return `This file is not a document we can accept (it claims to be ${claimed}, but its contents are not ${ALLOWED_LABEL}).`;
  }
  const declared = path.extname(name).replace(".", "").toLowerCase();
  if (declared) {
    const want = familyOf(declared);
    if (!want) return `.${declared} is not an accepted file type: send ${ALLOWED_LABEL}.`;
    if (want !== familyOf(kind.ext)) return `The file is named .${declared} but its contents are ${kind.ext.toUpperCase()}: rename it or export it again.`;
  }
  return null;
}

// ---------------------------------------------------------------- doc catalogue
/**
 * The compliance checklist per owner type.
 *
 * `expiry: "required"` means the upload is refused without an expiry date:
 * an insurance copy with no end date cannot answer the only question anyone
 * ever asks of it ("is this vehicle covered today?"), and a scanned PDF is not
 * something the server can read a date out of. `doc_no` names the reference
 * number the document carries, when it has one.
 */
const SLOT_SPECS = {
  core_vehicle: [
    { name: "Registration Certificate (RC)", expiry: "required", doc_no: "RC number" },
    { name: "Insurance policy",              expiry: "required", doc_no: "Policy number" },
    { name: "Permit",                        expiry: "required", doc_no: "Permit number" },
    { name: "Fitness certificate",           expiry: "required", doc_no: "Certificate number" },
    { name: "PUC certificate",               expiry: "required", doc_no: "PUC number" },
    { name: "Road tax receipt",              expiry: "optional" },
  ],
  core_driver: [
    { name: "Driving licence",     expiry: "required", doc_no: "DL number" },
    { name: "PAN card",            expiry: "none",     doc_no: "PAN" },
    { name: "Aadhaar",             expiry: "none" },
    { name: "Police verification", expiry: "required" },
    { name: "Badge / PSV licence", expiry: "required", doc_no: "Badge number" },
  ],
  core_vendor: [
    { name: "Vendor agreement", expiry: "required" },
    { name: "GST certificate",  expiry: "none", doc_no: "GSTIN" },
    { name: "PAN card",         expiry: "none", doc_no: "PAN" },
    { name: "Cancelled cheque", expiry: "none" },
  ],
  corporate_client: [
    { name: "Work order / contract", expiry: "required", doc_no: "Work order number" },
    { name: "Rate card (signed)",    expiry: "required" },
    { name: "GST certificate",       expiry: "none", doc_no: "GSTIN" },
    { name: "PAN card",              expiry: "none", doc_no: "PAN" },
    { name: "MSA / NDA",             expiry: "optional" },
  ],
  gov_contract: [
    { name: "Work order (GeM)",            expiry: "required", doc_no: "Work order number" },
    { name: "Signed agreement",            expiry: "required" },
    { name: "Bank guarantee / FDR copy",   expiry: "required", doc_no: "BG number" },
    { name: "Rate approval from director", expiry: "optional" },
  ],
  gov_tender: [
    { name: "Tender document (GeM PDF)",   expiry: "optional" },
    { name: "Rate approval from director", expiry: "optional" },
    { name: "EMD payment receipt",         expiry: "optional" },
    { name: "Technical bid documents",     expiry: "optional" },
  ],
  gov_driver_enrolment: [
    { name: "Vendor agreement",    expiry: "required" },
    { name: "Police verification", expiry: "required" },
    { name: "Affidavit",           expiry: "optional" },
  ],
  gov_bill: [
    { name: "Signed logbook",        expiry: "none" },
    { name: "PF challan",            expiry: "none" },
    { name: "Salary bank statement", expiry: "none" },
    { name: "GST invoice",           expiry: "none", doc_no: "Invoice number" },
  ],
  // Money moved on a trip, and what proves it. "Upload payment screenshot" was
  // a button that flipped a boolean and stored nothing: these are the slots it
  // should have been writing into all along.
  corporate_trip: [
    { name: "Payment proof (bank / UPI)", expiry: "none", doc_no: "UTR / txn reference" },
    { name: "Toll receipt", expiry: "none" },
    { name: "Parking receipt", expiry: "none" },
    { name: "Signed duty slip", expiry: "none" },
  ],
  // The vendor's own invoice against a combined multi-trip bill.
  vendor_bill: [
    { name: "Vendor invoice", expiry: "none", doc_no: "Invoice number" },
    { name: "Payment proof (bank / UPI)", expiry: "none", doc_no: "UTR / txn reference" },
  ],
  // A logbook day: the two odometer photos and the officer's signed sheet.
  // Until now these were three booleans with no file behind them.
  gov_logbook_entry: [
    { name: "Start KM photo",       expiry: "none" },
    { name: "End KM photo",         expiry: "none" },
    { name: "Officer signed sheet", expiry: "none" },
  ],
};

/** slot spec lookup, or null for a free-form attachment. */
function specFor(ownerType, slot) {
  if (!slot) return null;
  return (SLOT_SPECS[ownerType] || []).find((s) => s.name === slot) || null;
}

/**
 * Which boolean column a named slot maps to, per owner type. Uploading into a
 * slot ticks the flag; removing the file clears it: so the doc-pack gates
 * (bill submission, driver Active/Blocked, tender stage) follow real files.
 */
const SLOT_FLAGS = {
  gov_tender: {
    "Tender document (GeM PDF)": "doc_tender",
    "Rate approval from director": "doc_rate_approval",
    "EMD payment receipt": "doc_emd_receipt",
    "Technical bid documents": "doc_technical_bid",
  },
  // The driver doc pack spans TWO layers. PAN is master-level (a PAN is a PAN
  // under every contract); the other three are contract-specific and live on
  // the enrolment.
  core_driver: {
    "PAN card": "doc_pan",
  },
  gov_driver_enrolment: {
    "Vendor agreement": "doc_agreement",
    "Police verification": "doc_police_verification",
    Affidavit: "doc_affidavit",
  },
  gov_bill: {
    "Signed logbook": "pack_logbook",
    "PF challan": "pack_pf",
    "Salary bank statement": "pack_salary",
    "GST invoice": "pack_gst_invoice",
  },
  // Real files now stand behind the logbook's photo/signature flags. Before
  // this, GovLogbook counted "3 missing" against columns nothing could set.
  gov_logbook_entry: {
    "Start KM photo": "photo_start",
    "End KM photo": "photo_end",
    "Officer signed sheet": "officer_signed",
  },
};

/**
 * Slots whose expiry date is ALSO a column on the owner record.
 *
 * The masters carry their own statutory dates, and those dates drive the
 * compliance badges and the "expiring soon" screens. Before this, a vehicle
 * could show "RC:" while a valid RC copy sat in its document pack: two places
 * asserting the same fact, disagreeing, with nothing to reconcile them.
 *
 * The document is the evidence, so it writes through to the master. The reverse
 * is deliberately not true: a date typed with no scan behind it is exactly the
 * unbacked claim this whole change exists to remove.
 */
const SLOT_DATE_FIELDS = {
  core_vehicle: {
    "Registration Certificate (RC)": "rc_expiry",
    "Insurance policy": "insurance_expiry",
    "PUC certificate": "puc_expiry",
    Permit: "permit_expiry",
    "Fitness certificate": "fitness_expiry",
  },
  core_driver: {
    "Driving licence": "dl_expiry",
    "Badge / PSV licence": "psv_expiry",
  },
};

/** owner_type → the Sequelize model that owns it (for tenant checks + flag sync). */
const OWNER_MODELS = {
  gov_contract: "gov_contracts",
  gov_tender: "gov_tenders",
  gov_bill: "gov_bills",
  gov_driver_enrolment: "gov_driver_enrolments",
  gov_vehicle_deployment: "gov_vehicle_deployments",
  gov_logbook_entry: "gov_logbook_entries",
  corporate_client: "customers", // owner_type string kept stable so already-uploaded docs still resolve
  corporate_trip: "corporate_trips",
  vendor_bill: "corporate_vendor_bills",
  core_vehicle: "fleet_vehicles",
  core_driver: "drivers",
  core_vendor: "vendors",
};

// ---------------------------------------------------------------- expiry state
const DAY = 86400000;
const EXPIRING_WINDOW_DAYS = 30;

/**
 * valid | expiring | expired | none: derived at read time, never stored.
 * A stored status would be wrong the morning after it was written.
 */
function expiryState(expiresOn) {
  if (!expiresOn) return { state: "none", days: null, label: "" };
  // end-of-day IST: a permit expiring today is still valid at 6pm in Ahmedabad
  const end = new Date(`${String(expiresOn).slice(0, 10)}T23:59:59+05:30`);
  if (isNaN(end)) return { state: "none", days: null, label: "" };
  const days = Math.ceil((end - Date.now()) / DAY);
  if (days < 0) return { state: "expired", days, label: `Expired ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ago` };
  if (days <= EXPIRING_WINDOW_DAYS) return { state: "expiring", days, label: `Expires in ${days} day${days === 1 ? "" : "s"}` };
  return { state: "valid", days, label: `Valid until ${String(expiresOn).slice(0, 10)}` };
}

// ---------------------------------------------------------------- key layout
function sanitize(name) {
  return String(name || "file")
    .replace(/[^\w.\- ]+/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 120);
}

/** tenants.slug → the S3 folder name. "pulpit" becomes "PULPIT". */
function tenantFolder(slug) {
  const s = String(slug || "").trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, "_");
  return s || "UNKNOWN";
}

/**
 * ZENIA_DOCS/PULPIT/core_vehicle/12/2026/1737000000-a1b2c3d4-RC_Book.pdf
 *
 * The random component matters: two officers uploading "photo.jpg" for the same
 * vehicle in the same second must not land on the same key, and S3 has no
 * "create only if absent" for a plain PUT.
 */
function buildKey({ tenantSlug, ownerType, ownerId, originalName, ext }) {
  const base = sanitize(path.basename(originalName || "file", path.extname(originalName || "")));
  const stored = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${base}.${ext}`;
  const year = new Date().getFullYear();
  return {
    stored_name: stored,
    key: [ROOT_PREFIX, tenantFolder(tenantSlug), ownerType, String(ownerId), String(year), stored].join("/"),
  };
}

// ---------------------------------------------------------------- backends
const localBackend = {
  name: "local",
  async put({ key, buffer }) {
    const abs = path.join(UPLOAD_ROOT, key);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buffer);
    return { rel_path: key };
  },
  async get({ key }) {
    const abs = absPath(key);
    if (!abs || !fs.existsSync(abs)) return null;
    return fs.readFileSync(abs);
  },
  async del({ key }) {
    const abs = absPath(key);
    if (abs && fs.existsSync(abs)) { try { fs.unlinkSync(abs); } catch (_) { /* already gone */ } }
  },
  async url() { return null; }, // no direct URL on disk: the API streams it
};

const s3Backend = {
  name: "s3",
  async put({ key, buffer, mime, originalName, tenantSlug }) {
    await s3.putObject(key, buffer, {
      contentType: mime,
      metadata: { original: originalName || "", tenant: tenantFolder(tenantSlug) },
    });
    return { rel_path: key };
  },
  async get({ key }) {
    try { return await s3.getObject(key); }
    catch (e) { if (e.status === 404) return null; throw e; }
  },
  async del({ key }) {
    try { await s3.deleteObject(key); }
    catch (e) { if (e.status !== 404) throw e; }
  },
  async url({ key, filename, mime }) {
    return s3.presignGet(key, {
      expiresIn: 300,
      filename,
      inline: /^(application\/pdf|image\/)/.test(mime || ""),
      contentType: mime,
    });
  },
};

/**
 * Documents carried over from the old Pulpit admin are references, not bytes:
 * the stored URL IS the file, and it opens the way the old admin opened it, by
 * linking straight to it. Only https S3 URLs are handed out, so a row can never
 * turn the console into a redirect to anywhere else.
 */
const externalBackend = {
  name: "external",
  async put() { throw new Error("external documents are references only"); },
  async get() { return null; },
  async del() { /* the file is not ours to delete */ },
  async url({ key }) {
    const u = String(key || "").trim();
    return /^https:\/\/[a-z0-9.-]+\.amazonaws\.com\/\S+$/i.test(u) ? u : null;
  },
};

const BACKENDS = { local: localBackend, s3: s3Backend, external: externalBackend };
/**
 * Read/delete follow the row, not the current mode. After the switch to S3 the
 * older rows are still on disk; resolving by `documents.storage` keeps them
 * openable instead of 404-ing every document uploaded before the migration.
 */
const backendFor = (storage) => BACKENDS[storage] || localBackend;
const activeBackend = () => BACKENDS[MODE];

/** Never let a crafted path escape the uploads root (local backend only). */
function absPath(relPath) {
  const abs = path.resolve(UPLOAD_ROOT, relPath);
  if (!abs.startsWith(path.resolve(UPLOAD_ROOT) + path.sep)) return null;
  return abs;
}

// ---------------------------------------------------------------- operations
/**
 * Store bytes and return what the `documents` row needs. Callers validate first.
 */
async function write({ tenantSlug, ownerType, ownerId, file }) {
  const kind = sniff(file.buffer, file.originalname);
  if (!kind) throw new Error("Unsupported file contents");
  const { key, stored_name } = buildKey({
    tenantSlug, ownerType, ownerId, originalName: file.originalname, ext: kind.ext,
  });
  await activeBackend().put({
    key, buffer: file.buffer, mime: kind.mime,
    originalName: file.originalname, tenantSlug,
  });
  return {
    storage: MODE,
    stored_name,
    rel_path: key,
    ext: kind.ext,
    mime: kind.mime, // the sniffed type, not the browser's claim
    size_bytes: file.size,
    checksum_sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
  };
}

/** Read bytes back, honouring whichever backend the row was written with. */
const read = (doc) => backendFor(doc.storage).get({ key: doc.rel_path });

/** Remove bytes. A missing object is not an error: the row is going anyway. */
const remove = (doc) => backendFor(doc.storage).del({ key: doc.rel_path });

/** A short-lived direct URL, or null when the API must stream it itself. */
const directUrl = (doc) =>
  backendFor(doc.storage).url({ key: doc.rel_path, filename: doc.original_name, mime: doc.mime });

/** v1.0 → v1.1 → v1.2 when a slot is re-uploaded. */
function nextVersion(prev) {
  const m = /^v(\d+)\.(\d+)$/.exec(prev || "");
  if (!m) return "v1.0";
  return `v${m[1]}.${Number(m[2]) + 1}`;
}

/**
 * Lay down a tenant's folder structure. S3 has no real directories, so this
 * writes one zero-byte marker per owner type: enough that the console shows
 * the shape of a new tenant before anyone has uploaded anything.
 */
async function provisionTenant(slug) {
  if (MODE !== "s3") return { created: 0, mode: MODE, folder: tenantFolder(slug) };
  const folder = tenantFolder(slug);
  let created = 0;
  for (const t of Object.keys(OWNER_MODELS)) {
    const key = `${ROOT_PREFIX}/${folder}/${t}/`;
    const head = await s3.headObject(key).catch(() => ({ exists: false }));
    if (head.exists) continue;
    await s3.putObject(key, Buffer.alloc(0), { contentType: "application/x-directory" });
    created++;
  }
  return { created, folder, prefix: `${ROOT_PREFIX}/${folder}/`, mode: MODE };
}

/**
 * YYYY-MM-DD or nothing. Rejects "soon", "31/07/2026" and Excel serials alike.
 * Returns null for empty, undefined for malformed. QA-2026-11: moved here from
 * routes/docs.js so the Enterprise Core masters validate expiry dates the same way.
 */
function cleanDate(v) {
  if (v === undefined || v === null || v === "") return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined; // undefined = malformed
  const d = new Date(`${s}T00:00:00+05:30`);
  if (isNaN(d)) return undefined;
  // reject roll-overs such as 2026-02-31 that Date silently moves to March
  if (d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) !== s) return undefined;
  return s;
}

module.exports = {
  cleanDate,
  UPLOAD_ROOT, ROOT_PREFIX, MODE, MAX_BYTES, ALLOWED_LABEL,
  SLOT_FLAGS, OWNER_MODELS, SLOT_SPECS, SLOT_DATE_FIELDS,
  sniff, validate, specFor, expiryState, EXPIRING_WINDOW_DAYS,
  tenantFolder, buildKey, absPath,
  write, read, remove, directUrl, nextVersion, sanitize, provisionTenant,
};
