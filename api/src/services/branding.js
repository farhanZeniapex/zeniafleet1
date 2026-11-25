"use strict";
/**
 * Client portal branding: one small logo per customer, shown on the portal
 * login once the email is recognised and in the portal sidebar after.
 *
 * Logos live on local disk under uploads/branding (they are cosmetic assets,
 * not documents: no docstore row, no S3 dependency) and travel to the browser
 * as data URIs, so nothing here needs a public file route.
 */
const fs = require("fs");
const path = require("path");

const BRAND_DIR = path.join(__dirname, "..", "..", "uploads", "branding");

// Same philosophy as docstore: the bytes decide the type, the browser's claim
// is ignored. Only raster images: SVG is markup and has no place here.
const TYPES = [
  { ext: "png", mime: "image/png", test: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: "jpg", mime: "image/jpeg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: "webp", mime: "image/webp", test: (b) => b.slice(0, 4).toString("latin1") === "RIFF" && b.slice(8, 12).toString("latin1") === "WEBP" },
];

const MAX_BYTES = 5 * 1024 * 1024; // accept real photos; the UI normalizes them first

/** Decode a data-URI (or bare base64) upload. Returns {buffer, type} or throws. */
function decode(image) {
  const b64 = String(image || "").replace(/^data:[^;]+;base64,/, "");
  const buffer = Buffer.from(b64, "base64");
  if (!buffer.length) throw new Error("No image received");
  if (buffer.length > MAX_BYTES) throw new Error("Logo must be under 512 KB");
  const type = TYPES.find((t) => t.test(buffer));
  if (!type) throw new Error("Logo must be a PNG, JPG or WebP image");
  return { buffer, type };
}

/** Store a customer's logo; returns the relative path to persist on the row. */
function saveLogo(tenantId, customerId, image) {
  const { buffer, type } = decode(image);
  fs.mkdirSync(BRAND_DIR, { recursive: true });
  // one file per customer: a re-upload replaces, stale extensions are removed
  for (const t of TYPES) {
    const old = path.join(BRAND_DIR, `t${tenantId}-c${customerId}.${t.ext}`);
    if (fs.existsSync(old)) fs.unlinkSync(old);
  }
  const rel = `branding/t${tenantId}-c${customerId}.${type.ext}`;
  fs.writeFileSync(path.join(BRAND_DIR, path.basename(rel)), buffer);
  return rel;
}

function deleteLogo(relPath) {
  if (!relPath) return;
  const abs = path.join(BRAND_DIR, path.basename(relPath));
  if (fs.existsSync(abs)) fs.unlinkSync(abs);
}

/** The logo as a data URI, or null. Never throws: branding must not break auth. */
function logoDataUri(relPath) {
  try {
    if (!relPath) return null;
    const abs = path.join(BRAND_DIR, path.basename(relPath));
    if (!fs.existsSync(abs)) return null;
    const buffer = fs.readFileSync(abs);
    const type = TYPES.find((t) => t.test(buffer));
    if (!type) return null;
    return `data:${type.mime};base64,${buffer.toString("base64")}`;
  } catch {
    return null;
  }
}

module.exports = { saveLogo, deleteLogo, logoDataUri, BRAND_DIR };
