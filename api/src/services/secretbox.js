"use strict";
/**
 * Small symmetric secret box for per-tenant integration keys (a tenant's own
 * Google Maps key, etc.) stored at rest. AES-256-GCM. The master key comes from
 * ETMS_CONFIG_KEY when set (32 bytes as hex or base64); otherwise it is derived
 * from JWT_SECRET so the box works in development without extra configuration.
 *
 * Ciphertext format: "enc:v1:" + base64(iv[12] | tag[16] | ciphertext).
 * A plaintext value (no "enc:" prefix) decrypts to itself, so a hand-set dev
 * value still works.
 */
const crypto = require("crypto");

function masterKey() {
  const raw = process.env.ETMS_CONFIG_KEY;
  if (raw) {
    try {
      const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
      if (buf.length === 32) return buf;
    } catch (_) { /* fall through */ }
  }
  return crypto.createHash("sha256").update(String(process.env.JWT_SECRET || "change-me-local-only")).digest();
}

function encrypt(plain) {
  if (plain == null || plain === "") return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey(), iv);
  const ct = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return "enc:v1:" + Buffer.concat([iv, tag, ct]).toString("base64");
}

function decrypt(value) {
  if (value == null || value === "") return null;
  if (!String(value).startsWith("enc:v1:")) return String(value); // plaintext / dev
  try {
    const raw = Buffer.from(String(value).slice(7), "base64");
    const iv = raw.subarray(0, 12), tag = raw.subarray(12, 28), ct = raw.subarray(28);
    const d = crypto.createDecipheriv("aes-256-gcm", masterKey(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
  } catch (_) {
    return null; // wrong key or corrupt: never throw into a request
  }
}

/** Show only the last 4 chars, for a settings screen. */
function mask(value) {
  const v = decrypt(value);
  if (!v) return null;
  return v.length <= 4 ? "****" : "****" + v.slice(-4);
}

module.exports = { encrypt, decrypt, mask };
