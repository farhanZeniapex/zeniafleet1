"use strict";
/**
 * Document API: /admin/v1/docs  (mounted after admin auth).
 * One upload pipeline shared by every module: GeM contracts & tenders, driver
 * packs, bill supporting packs, corporate contracts, Enterprise Core masters,
 * and the digital logbook.
 *
 * Uploading into a named slot ticks that owner's boolean flag; deleting clears
 * it: so every doc-pack gate in the app is driven by files that really exist.
 */
const router = require("express").Router();
const multer = require("multer");
const { models } = require("../db");
const store = require("../services/docstore");
const { requireTenant, needTenant } = require("../services/require-tenant");
const { modulesForWorkspaces } = require("../modules");
const audit = require("../services/audit");
const notify = require("../services/notify");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
const sc = (req, where = {}) => (req.tenantId == null ? where : { ...where, tenant_id: req.tenantId });
// QA-2026-11: documents are one company's papers. Platform staff name the
// company (tenant_id) or get 400 TENANT_REQUIRED, never every tenant's files.
router.use(needTenant);

// ---------------------------------------------------------------- who may touch which papers
/**
 * QA-2026-11 P1-12. The admin wall (routes/admin.js effectiveModules) lets any
 * document manager upload; these rules narrow two things inside docs.js:
 *   1. pushing a document's expiry onto the master (driver DL, vehicle insurance)
 *      needs the module that owns that master;
 *   2. a user with no document-manager module at all may only open documents of
 *      owner types their own modules cover.
 * DOC_MANAGERS mirrors modules.js (not exported there).
 */
const DOC_MANAGERS = [
  "core_comp", "core.vehicles", "core.drivers", "core.vendors", "core.customers",
  "gov.vendors", "gov.drivers", "gov.vehicles", "gov.contracts",
  "corp.clients", "corp.vendor_recon", "rental.availability", "rental.handover",
  "fleet.fleet", "etms.employees",
];
const OWNER_MODULES = {
  core_driver: ["core.drivers", "fleet.fleet", "gov.drivers", "core_comp", "apps.drivers"],
  core_vehicle: ["core.vehicles", "fleet.fleet", "gov.vehicles", "rental.availability", "rental.handover", "core_comp", "apps.vehicles"],
  core_vendor: ["core.vendors", "gov.vendors", "corp.vendor_recon", "fleet.fleet"],
  corporate_client: ["core.customers", "corp.clients"],
  corporate_trip: ["corp.pipeline", "corp.invoicing", "corp.vendor_recon"],
  vendor_bill: ["corp.vendor_recon"],
  gov_contract: ["gov.contracts", "gov.billing", "gov.recon"],
  gov_tender: ["gov.tenders", "gov.contracts"],
  gov_bill: ["gov.billing", "gov.recon"],
  gov_driver_enrolment: ["gov.drivers", "gov.contracts"],
  gov_vehicle_deployment: ["gov.vehicles", "gov.contracts"],
  gov_logbook_entry: ["gov.logbook", "gov.billing"],
};
// who may move a master's statutory date (the masters whose columns docs sync)
const DATE_OWNER_MODULES = {
  core_driver: ["core.drivers", "fleet.fleet", "gov.drivers", "core_comp"],
  core_vehicle: ["core.vehicles", "fleet.fleet", "gov.vehicles", "rental.availability", "rental.handover", "core_comp"],
};

/**
 * The caller's modules, resolved exactly as the admin wall resolves them
 * (bought ∩ role grants, role read from the DB; admin role = everything bought;
 * platform staff = everything). Reuses req._modules when the wall already did it.
 */
async function callerModules(req) {
  if (req._modules) return req._modules;
  if (req.admin?.role === "platform_admin") return null; // null = no limit
  const tenant = await models.tenants.findByPk(req.tenantId, { attributes: ["id", "workspaces"] });
  const ents = await models.entitlements.findAll({ where: { tenant_id: req.tenantId, enabled: 1 }, attributes: ["module_key"] });
  const bought = ents.length ? new Set(ents.map((r) => r.module_key)) : new Set(modulesForWorkspaces(tenant?.workspaces || []));
  const user = await models.admin_users.findByPk(req.admin?.id, { attributes: ["id", "role_key", "status"] });
  const role = user && user.status === 1 && user.role_key
    ? await models.roles.findOne({ where: { tenant_id: req.tenantId, key: user.role_key, status: 1 } })
    : null;
  let mods = new Set();
  if (role && role.is_admin) mods = bought;
  else if (role) {
    const g = await models.role_grants.findAll({ where: { tenant_id: req.tenantId, role_id: role.id }, attributes: ["module_key"] });
    const granted = new Set(g.map((x) => x.module_key));
    mods = new Set([...bought].filter((k) => granted.has(k)));
  }
  req._modules = mods;
  return mods;
}
async function holdsAny(req, keys) {
  const mods = await callerModules(req);
  if (mods === null) return true;
  return (keys || []).some((k) => mods.has(k));
}
/** May this caller open this document's bytes / see it in a list? */
async function mayRead(req, ownerType) {
  if (await holdsAny(req, DOC_MANAGERS)) return true;
  return holdsAny(req, OWNER_MODULES[ownerType] || []);
}

// ---------------------------------------------------------------- events + trail
const SUBJECT = { core_driver: "driver", core_vehicle: "vehicle", core_vendor: "vendor", corporate_client: "customer" };
async function subjectOf(req, doc) {
  const Model = models[store.OWNER_MODELS[doc.owner_type]];
  const row = Model ? await Model.findOne({ where: sc(req, { id: doc.owner_id }) }).catch(() => null) : null;
  const name = row ? (row.registration_number || row.name || row.contract_no || row.title || `#${row.id}`) : `#${doc.owner_id}`;
  return {
    row, name,
    hints: doc.owner_type === "core_driver" ? { driver_id: doc.owner_id } : doc.owner_type === "core_vendor" ? { vendor_id: doc.owner_id } : doc.owner_type === "corporate_client" ? { customer_id: doc.owner_id } : (row?.vendor_id ? { vendor_id: row.vendor_id } : {}),
  };
}
const istDay = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
async function docEvent(req, key, doc, extra = {}) {
  try {
    const subj = await subjectOf(req, doc);
    await notify.emit(req, key, {
      entity: { type: "document", id: doc.id },
      hints: subj.hints,
      vars: {
        document_type: doc.slot || doc.original_name || "Document", document_number: doc.doc_no || "",
        subject_type: SUBJECT[doc.owner_type] || doc.owner_type, subject_name: subj.name,
        driver_name: doc.owner_type === "core_driver" ? subj.name : "", vehicle_number: doc.owner_type === "core_vehicle" ? subj.name : "",
        vendor_name: doc.owner_type === "core_vendor" ? subj.name : "", expires_on: doc.expires_on || "",
        ...extra,
      },
    });
  } catch (e) { console.warn("[docs] event", key, e.message); }
}
const DOC_AUDIT = ["owner_type", "owner_id", "slot", "original_name", "version", "doc_no", "issued_on", "expires_on", "status", "reject_reason"];

// buffer in memory so the file is validated BEFORE anything is stored
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: store.MAX_BYTES, files: 1 } });

// ---------------------------------------------------------------- tenant slug
/**
 * The S3 folder is the tenant's slug, so every upload needs it. Cached because
 * it is read on every upload and changes about once per tenant lifetime.
 */
const slugCache = new Map();
async function tenantSlug(tenantId) {
  // Never guess the company: a file must not land in another company's folder.
  const id = Number(tenantId);
  if (!Number.isInteger(id) || id <= 0) throw new Error("This upload is not linked to a company. Choose a company first.");
  if (slugCache.has(id)) return slugCache.get(id);
  const t = await models.tenants.findByPk(id);
  const slug = t ? t.slug : `tenant-${id}`;
  slugCache.set(id, slug);
  return slug;
}

// ---------------------------------------------------------------- shaping
function humanSize(b) {
  const n = Number(b) || 0;
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

const publicRow = (d) => {
  const exp = store.expiryState(d.expires_on);
  return {
    id: d.id, owner_type: d.owner_type, owner_id: d.owner_id, slot: d.slot,
    name: d.original_name, ext: (d.ext || "").toUpperCase(), mime: d.mime,
    size_bytes: d.size_bytes, size: humanSize(d.size_bytes),
    version: d.version, uploaded_by: d.uploaded_by, uploaded_at: d.created_at,
    storage: d.storage,
    doc_no: d.doc_no, issued_on: d.issued_on, expires_on: d.expires_on,
    expiry_state: exp.state, expiry_label: exp.label, expiry_days: exp.days,
    status: d.status, verified_by: d.verified_by, verified_at: d.verified_at,
    reject_reason: d.reject_reason,
    url: `/admin/v1/docs/${d.id}/file`,
  };
};

/** Tick/clear the owner's boolean column for a named slot. */
async function syncFlag(req, ownerType, ownerId, slot, present) {
  const map = store.SLOT_FLAGS[ownerType];
  if (!map || !slot || !map[slot]) return;
  const Model = models[store.OWNER_MODELS[ownerType]];
  if (!Model) return;
  const row = await Model.findOne({ where: sc(req, { id: ownerId }) });
  if (!row) return;
  await row.update({ [map[slot]]: present ? 1 : 0 });
  // A government driver's Active/Blocked state is not stored anywhere:
  // driverDocs() derives it at read time from the master PAN plus the three
  // enrolment documents, so ticking either layer's flag is enough.
}

/**
 * Push a document's expiry date onto the owner's own statutory column, where
 * one exists (vehicle RC/insurance/permit/PUC/fitness, driver DL/badge).
 *
 * Not cleared on delete: those columns predate documents and may hold a date
 * somebody entered legitimately from the physical papers. Removing a scan
 * should not silently wipe the fleet's compliance data.
 */
async function syncOwnerDate(req, doc) {
  const field = store.SLOT_DATE_FIELDS[doc.owner_type]?.[doc.slot];
  if (!field || !doc.expires_on) return null;
  // QA-2026-11 P1-12: only someone who manages that master may move its date
  if (!(await holdsAny(req, DATE_OWNER_MODULES[doc.owner_type] || []))) {
    return { field, synced: false, message: `The document is saved, but the ${field.replace(/_/g, " ")} on the master was not changed: your role does not manage ${SUBJECT[doc.owner_type] || doc.owner_type}s.` };
  }
  const Model = models[store.OWNER_MODELS[doc.owner_type]];
  if (!Model) return null;
  const row = await Model.findOne({ where: sc(req, { id: doc.owner_id }) });
  if (!row) return null;
  const before = row[field];
  await row.update({ [field]: doc.expires_on });
  if (String(before || "") !== String(doc.expires_on)) {
    await audit.log(req, { action: "docs.master_date_synced", entity_type: SUBJECT[doc.owner_type] || doc.owner_type, entity_id: doc.owner_id, before: { [field]: before }, after: { [field]: doc.expires_on, document_id: doc.id } });
  }
  return { field, synced: true, value: doc.expires_on };
}

// QA-2026-11: one date rule for documents and masters (services/docstore.js)
const cleanDate = store.cleanDate;

// ---------------------------------------------------------------- catalogue
/**
 * The checklist for an owner type, so the UI renders the same slots the server
 * enforces. One source of truth beats a hard-coded list in each screen.
 */
router.get("/catalog", (req, res) => {
  const t = req.query.owner_type;
  if (t) return ok(res, { owner_type: t, slots: store.SLOT_SPECS[t] || [] });
  return ok(res, {
    catalog: store.SLOT_SPECS,
    max_bytes: store.MAX_BYTES,
    allowed: store.ALLOWED_LABEL,
    expiring_window_days: store.EXPIRING_WINDOW_DAYS,
    storage: store.MODE,
  });
});

// ---------------------------------------------------------------- expiring soon
/**
 * Every document across the tenant that has expired or is about to. This is the
 * question a fleet actually has to answer daily: an expired permit is a
 * vehicle that must come off the road today, not at the next audit.
 *
 * Declared before "/:id/..." routes so "expiring" is not read as an id.
 */
router.get("/expiring", async (req, res) => {
  // Counted and filtered in the database: after the legacy import a tenant holds
  // ~100k documents, and reading them all to count the lapsed ones cost seconds
  // and ~10 MB on every console load. The list is capped (soonest to expire
  // first, then the most recently lapsed); the counts stay exact.
  const { Op } = require("sequelize");
  const istDay = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3600000 + offsetDays * 86400000).toISOString().slice(0, 10);
  const today = istDay(0), horizon = istDay(store.EXPIRING_WINDOW_DAYS - 1); // same edges as expiryState()
  const cap = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
  const [expiredN, expiringN, soonRows, lapsedRows] = await Promise.all([
    models.documents.count({ where: sc(req, { expires_on: { [Op.lt]: today } }) }),
    models.documents.count({ where: sc(req, { expires_on: { [Op.gte]: today, [Op.lte]: horizon } }) }),
    models.documents.findAll({ where: sc(req, { expires_on: { [Op.gte]: today, [Op.lte]: horizon } }), order: [["expires_on", "ASC"]], limit: cap }),
    models.documents.findAll({ where: sc(req, { expires_on: { [Op.lt]: today } }), order: [["expires_on", "DESC"]], limit: cap }),
  ]);
  // QA-2026-11 P1-12: without a document-manager module, list only owner types the caller's modules cover
  const manager = await holdsAny(req, DOC_MANAGERS);
  const covered = {};
  if (!manager) for (const t of Object.keys(OWNER_MODULES)) covered[t] = await holdsAny(req, OWNER_MODULES[t]);
  const flagged = [...soonRows, ...lapsedRows].map(publicRow)
    .filter((d) => d.expires_on && (d.expiry_state === "expired" || d.expiry_state === "expiring"))
    .filter((d) => manager || covered[d.owner_type])
    .slice(0, cap);

  // resolve owner names in bulk so the list reads like a to-do, not a table of ids
  const byType = {};
  for (const d of flagged) (byType[d.owner_type] ||= new Set()).add(d.owner_id);
  const names = {};
  for (const [type, ids] of Object.entries(byType)) {
    const Model = models[store.OWNER_MODELS[type]];
    if (!Model) continue;
    const found = await Model.findAll({ where: sc(req, { id: [...ids] }) });
    for (const r of found) {
      names[`${type}:${r.id}`] =
        r.registration_number || r.name || r.contract_no || r.title || `#${r.id}`;
    }
  }

  return ok(res, {
    items: flagged.map((d) => ({ ...d, owner_name: names[`${d.owner_type}:${d.owner_id}`] || `#${d.owner_id}` })),
    expired: expiredN,
    expiring: expiringN,
    window_days: store.EXPIRING_WINDOW_DAYS,
    capped: flagged.length < expiredN + expiringN,
  });
});

// ---------------------------------------------------------------- list
router.get("/", async (req, res) => {
  const { owner_type, owner_id } = req.query;
  if (!owner_type || !owner_id) return fail(res, 400, "owner_type and owner_id are required");
  if (!(await mayRead(req, owner_type))) return fail(res, 403, "Your role does not cover these documents.");
  const rows = await models.documents.findAll({
    where: sc(req, { owner_type, owner_id }),
    order: [["id", "DESC"]],
  });
  const docs = rows.map(publicRow);
  const specs = store.SLOT_SPECS[owner_type] || [];
  // what is still missing, so the caller does not have to diff it themselves
  const missing = specs.filter((s) => !docs.some((d) => d.slot === s.name)).map((s) => s.name);
  return ok(res, {
    documents: docs,
    slots: specs,
    missing,
    complete: specs.length > 0 && missing.length === 0,
    expired: docs.filter((d) => d.expiry_state === "expired").map((d) => d.slot || d.name),
  });
});

// ---------------------------------------------------------------- upload
router.post("/", (req, res) => {
  upload.single("file")(req, res, async (err) => {
    if (err) {
      // multer's own limit trips before our validator on very large files
      return fail(res, 400, err.code === "LIMIT_FILE_SIZE" ? "File exceeds the 10 MB limit" : err.message);
    }
    try {
      const { owner_type, owner_id, slot, doc_no } = req.body || {};
      if (!owner_type || !owner_id) return fail(res, 400, "owner_type and owner_id are required");
      if (!store.OWNER_MODELS[owner_type]) return fail(res, 400, `Unknown owner_type "${owner_type}"`);

      const problem = store.validate(req.file);
      if (problem) return fail(res, 400, problem);

      // dates before bytes: a rejected upload should not leave an orphan object
      const issued_on = cleanDate(req.body.issued_on);
      const expires_on = cleanDate(req.body.expires_on);
      if (issued_on === undefined) return fail(res, 400, "Issue date must be a real date (YYYY-MM-DD)");
      if (expires_on === undefined) return fail(res, 400, "Expiry date must be a real date (YYYY-MM-DD)");

      const spec = store.specFor(owner_type, slot);
      if (spec && spec.expiry === "required" && !expires_on) {
        return fail(res, 400, `“${slot}” must be uploaded with its expiry date.`);
      }
      if (issued_on && expires_on && expires_on < issued_on) {
        return fail(res, 400, "Expiry date is before the issue date.");
      }
      if (expires_on && store.expiryState(expires_on).state === "expired") {
        // uploading an already-dead permit is nearly always a typo in the date,
        // and storing it would tick the slot green while the vehicle is illegal
        return fail(res, 400, `That expiry date (${expires_on}) has already passed: check the date before uploading.`);
      }

      // the owner must exist inside this tenant: no cross-tenant attachments
      const Owner = models[store.OWNER_MODELS[owner_type]];
      const owner = await Owner.findOne({ where: sc(req, { id: owner_id }) });
      if (!owner) return fail(res, 404, "Owner record not found");

      // the caller's company, else the owner record's own; with neither, platform
      // staff must name one (tenant_id) rather than the file landing in tenant 1
      const tid = req.tenantId || owner.tenant_id || requireTenant(req, res);
      if (!tid) return;
      const slug = await tenantSlug(tid);

      // re-uploading a slot supersedes the previous file (and bumps the version)
      let version = "v1.0";
      let superseded = [];
      if (slot) {
        superseded = await models.documents.findAll({ where: sc(req, { owner_type, owner_id, slot }) });
        if (superseded.length) version = store.nextVersion(superseded[0].version);
      }

      const written = await store.write({
        tenantSlug: slug, ownerType: owner_type, ownerId: owner_id, file: req.file,
      });

      const row = await models.documents.create({
        tenant_id: tid,
        owner_type, owner_id, slot: slot || null,
        original_name: req.file.originalname,
        ...written,
        version,
        doc_no: doc_no || null,
        issued_on: issued_on || null,
        expires_on: expires_on || null,
        status: "pending",
        uploaded_by: req.admin ? req.admin.name : null,
      });

      // only after the new file is safely stored: a failed upload must not have
      // already destroyed the copy it was replacing
      for (const p of superseded) { await store.remove(p).catch(() => {}); await p.destroy(); }

      await syncFlag(req, owner_type, Number(owner_id), slot, true);
      const masterDate = await syncOwnerDate(req, row);
      await audit.log(req, {
        action: superseded.length ? "docs.replaced" : "docs.uploaded", entity_type: "document", entity_id: row.id,
        before: superseded.length ? audit.snap(superseded[0], DOC_AUDIT) : null, after: audit.snap(row, DOC_AUDIT),
      });
      await docEvent(req, "core.document_uploaded", row, { uploaded_by: row.uploaded_by || "", uploaded_on: istDay(), review_link: "" });
      return ok(res, { document: publicRow(row), master_date: masterDate });
    } catch (e) {
      if (e.status) return fail(res, e.status, e.message);
      console.error("[docs] upload", e.message);
      return fail(res, 500, "The upload could not be saved. Please try again.");
    }
  });
});

// ---------------------------------------------------------------- metadata edit
/** Correct a wrong expiry date or reference number without re-uploading. */
router.patch("/:id", async (req, res) => {
  const d = await models.documents.findOne({ where: sc(req, { id: req.params.id }) });
  if (!d) return fail(res, 404, "Document not found");

  const patch = {};
  if ("doc_no" in req.body) patch.doc_no = req.body.doc_no || null;
  for (const f of ["issued_on", "expires_on"]) {
    if (!(f in req.body)) continue;
    const v = cleanDate(req.body[f]);
    if (v === undefined) return fail(res, 400, `${f.replace("_", " ")} must be a real date (YYYY-MM-DD)`);
    patch[f] = v;
  }
  const spec = store.specFor(d.owner_type, d.slot);
  if (spec && spec.expiry === "required" && "expires_on" in patch && !patch.expires_on) {
    return fail(res, 400, `“${d.slot}” cannot have its expiry date removed.`);
  }
  const issued = "issued_on" in patch ? patch.issued_on : d.issued_on;
  const expires = "expires_on" in patch ? patch.expires_on : d.expires_on;
  if (issued && expires && String(expires) < String(issued)) {
    return fail(res, 400, "Expiry date is before the issue date.");
  }
  // an edited date invalidates the earlier approval: someone must look again
  if (("expires_on" in patch || "doc_no" in patch) && d.status === "verified") {
    patch.status = "pending";
    patch.verified_by = null;
    patch.verified_at = null;
  }
  const before = audit.snap(d, DOC_AUDIT);
  await d.update(patch);
  const masterDate = await syncOwnerDate(req, d); // a corrected expiry must reach the master too
  await audit.log(req, { action: "docs.edited", entity_type: "document", entity_id: d.id, ...audit.diff(before, audit.snap(d, DOC_AUDIT)) });
  return ok(res, { document: publicRow(d), master_date: masterDate });
});

// ---------------------------------------------------------------- verify / reject
router.post("/:id/verify", async (req, res) => {
  const d = await models.documents.findOne({ where: sc(req, { id: req.params.id }) });
  if (!d) return fail(res, 404, "Document not found");
  const spec = store.specFor(d.owner_type, d.slot);
  if (spec && spec.expiry === "required" && !d.expires_on) {
    return fail(res, 400, "Add the expiry date before verifying this document.");
  }
  const before = audit.snap(d, DOC_AUDIT);
  await d.update({
    status: "verified",
    verified_by: req.admin ? req.admin.name : null,
    verified_at: new Date(),
    reject_reason: null,
  });
  await audit.log(req, { action: "docs.verified", entity_type: "document", entity_id: d.id, ...audit.diff(before, audit.snap(d, DOC_AUDIT)) });
  await docEvent(req, "core.document_verified", d, { verified_by: d.verified_by || "", verified_on: istDay() });
  return ok(res, { document: publicRow(d) });
});

router.post("/:id/reject", async (req, res) => {
  const d = await models.documents.findOne({ where: sc(req, { id: req.params.id }) });
  if (!d) return fail(res, 404, "Document not found");
  const reason = String((req.body || {}).reason || "").trim();
  // "rejected: no reason given" tells the person who must re-upload nothing
  if (reason.length < 4) return fail(res, 400, "Give a reason so the uploader knows what to fix.");
  if (d.status === "rejected" && d.reject_reason === reason.slice(0, 255)) return ok(res, { document: publicRow(d) });
  await d.update({
    status: "rejected",
    reject_reason: reason.slice(0, 255),
    verified_by: req.admin ? req.admin.name : null,
    verified_at: new Date(),
  });
  // a rejected document must not keep its checklist gate ticked green
  await syncFlag(req, d.owner_type, d.owner_id, d.slot, false);
  await audit.log(req, { action: "docs.rejected", entity_type: "document", entity_id: d.id, after: { status: "rejected", reason: d.reject_reason } });
  await docEvent(req, "core.document_rejected", d, { rejected_by: d.verified_by || "", reason: d.reject_reason || "", reupload_link: "" });
  return ok(res, { document: publicRow(d) });
});

// ---------------------------------------------------------------- open
/**
 * A short-lived direct link when the bytes are in S3, so the browser fetches
 * them from S3 rather than through this box: a 1 GB instance should not be a
 * file proxy. Returns url:null for on-disk documents, which the caller then
 * streams from /file instead.
 */
router.get("/:id/link", async (req, res) => {
  const d = await models.documents.findOne({ where: sc(req, { id: req.params.id }) });
  if (!d) return fail(res, 404, "Document not found");
  if (!(await mayRead(req, d.owner_type))) return fail(res, 403, "Your role does not cover these documents.");
  try {
    const url = await store.directUrl(d);
    return ok(res, { url, expires_in: url ? 300 : null, name: d.original_name });
  } catch (e) {
    return fail(res, 502, `Could not create a download link: ${e.message}`);
  }
});

// ---------------------------------------------------------------- download / preview
router.get("/:id/file", async (req, res) => {
  const d = await models.documents.findOne({ where: sc(req, { id: req.params.id }) });
  if (!d) return fail(res, 404, "Document not found");
  // QA-2026-11 P1-12: no document-manager module = only papers of records your modules cover
  if (!(await mayRead(req, d.owner_type))) return fail(res, 403, "Your role does not cover these documents.");
  let buf;
  try {
    buf = await store.read(d);
  } catch (e) {
    return fail(res, 502, `Storage error: ${e.message}`);
  }
  if (!buf) return fail(res, 410, "File is no longer in storage");
  // user-supplied bytes: never sniff, never let the file pull anything in
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader("Content-Type", d.mime || "application/octet-stream");
  const inline = /^(application\/pdf|image\/)/.test(d.mime || "");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${store.sanitize(d.original_name)}"`);
  return res.end(buf);
});

// ---------------------------------------------------------------- delete
router.delete("/:id", async (req, res) => {
  const d = await models.documents.findOne({ where: sc(req, { id: req.params.id }) });
  if (!d) return fail(res, 404, "Document not found");
  const { owner_type, owner_id, slot } = d;
  const before = audit.snap(d, DOC_AUDIT);
  await store.remove(d).catch(() => {}); // a missing object must not block the row
  await d.destroy();
  await syncFlag(req, owner_type, owner_id, slot, false);
  await audit.log(req, { action: "docs.deleted", entity_type: "document", entity_id: Number(req.params.id), before });
  return ok(res, { deleted: Number(req.params.id) });
});

module.exports = router;
