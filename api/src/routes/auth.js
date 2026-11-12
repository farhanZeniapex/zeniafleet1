"use strict";
/**
 * Unified login - /auth/v1. The single front door for BOTH apps (user side and
 * driver/partner side). The mobile number is the key:
 *
 *   POST /auth/v1/request-otp { phone }        -> sends one OTP, always 200
 *   POST /auth/v1/verify-otp  { phone, otp }   -> { profiles:[...] } with tokens
 *
 * verify-otp returns every {app, role, tenant} the number owns, each with an app
 * token the existing per-app walls already accept. One profile: the app opens it
 * straight away. Several: the app shows a role switcher. The heavy lifting is in
 * services/identity-resolver; this file is the door, the OTP lifecycle, and the
 * anti-enumeration + rate-limit discipline around it.
 */
const router = require("express").Router();
const crypto = require("crypto");
const { Op, DataTypes } = require("sequelize");
const { models } = require("../db");
const resolver = require("../services/identity-resolver");

const OTP_TTL_SECS = 300;
const MAX_VERIFY_ATTEMPTS = 5;
const DEBUG_OTP = process.env.AUTH_OTP_DEBUG === "1"; // echo the code in dev only

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
// QA-2026-11 P0-11 / WF19-22: 6 digits from crypto, stored only as a peppered sha256.
const OTP_LEN = 6;
const genOtp = () => String(crypto.randomInt(100000, 1000000));
const PEPPER = process.env.OTP_PEPPER || process.env.JWT_SECRET || "change-me-local-only";
const hashCode = (phone, code) => crypto.createHash("sha256").update(`${PEPPER}|auth|${phone}|${String(code)}`).digest("hex");
const sameHash = (a, b) => !!a && !!b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** auth_otps.code_hash is new (QA-2026-11); add it on first use, once per connection. */
const _cols = new WeakMap();
function ensureCols() {
  const seq = models.auth_otps.sequelize;
  if (!_cols.has(seq)) {
    _cols.set(seq, (async () => {
      const qi = seq.getQueryInterface();
      const d = await qi.describeTable("auth_otps");
      if (!d.code_hash) await qi.addColumn("auth_otps", "code_hash", { type: DataTypes.STRING(64), allowNull: true });
    })().catch((e) => { _cols.delete(seq); throw e; }));
  }
  return _cols.get(seq);
}

/* ---- in-memory rate limits (per process; a Redis limiter is a later step) ---
 * Send: 3 per number / 15 min, 20 per IP / hour. Verify is attempt-capped on the
 * row itself, so it needs no separate window. */
const sends = new Map(); // key -> [timestamps]
function allow(key, max, windowMs) {
  const now = Date.now();
  const arr = (sends.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { sends.set(key, arr); return false; }
  arr.push(now); sends.set(key, arr);
  return true;
}
const clientIp = (req) => String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim();

/* ------------------------------------------------------------ request OTP --- */
router.post("/request-otp", async (req, res) => {
  try {
    const norm = resolver.normalisePhone(String((req.body || {}).phone || "").trim());
    if (!norm.ok) return fail(res, 400, norm.message); // format errors are not enumeration
    const phone = norm.value;
    if (!phone) return fail(res, 400, "Enter a mobile number");

    if (!allow("ip:" + clientIp(req), 20, 3600e3)) return fail(res, 429, "Too many requests, try again later");
    if (!allow("ph:" + phone, 3, 900e3)) return fail(res, 429, "Too many codes requested for this number, wait a few minutes");

    // Anti-enumeration: the response is identical whether or not the number is
    // known. We only mint + send a code when it actually resolves to someone.
    const known = await resolver.phoneHasIdentity(phone);
    let debug;
    if (known) {
      const code = genOtp();
      await ensureCols();
      // QA-2026-11: retire older live codes for this number, store the new one hashed
      await models.auth_otps.update({ used: 1 }, { where: { phone, used: 0 } });
      await models.auth_otps.create({ phone, code: "#", code_hash: hashCode(phone, code), expires_at: new Date(Date.now() + OTP_TTL_SECS * 1000) });
      try {
        const notify = require("../services/notify");
        // best-effort: dry_run until a live SMS provider is configured per tenant
        await notify.emit({ tenantId: 0 }, "auth.login_otp", { direct: { phone }, vars: { otp: code, valid_minutes: Math.round(OTP_TTL_SECS / 60) } });
      } catch (_) { /* notification never blocks login */ }
      if (DEBUG_OTP) debug = code;
    }
    return ok(res, { ttl_secs: OTP_TTL_SECS, otp_length: OTP_LEN, ...(debug ? { debug_otp: debug } : {}) });
  } catch (e) { fail(res, 500, e.message); }
});

/* ------------------------------------------------------------- verify OTP --- */
router.post("/verify-otp", async (req, res) => {
  try {
    const b = req.body || {};
    const norm = resolver.normalisePhone(String(b.phone || "").trim());
    if (!norm.ok) return fail(res, 400, norm.message);
    const phone = norm.value;
    const otp = String(b.otp || "").trim();
    if (!phone || !otp) return fail(res, 400, "Enter the number and the code");
    // QA-2026-11: verify is also limited per IP and per number (the per-code cap stays on the row)
    if (!allow("vip:" + clientIp(req), 30, 900e3)) return fail(res, 429, "Too many attempts, try again later");
    if (!allow("vph:" + phone, 10, 900e3)) return fail(res, 429, "Too many attempts for this number, wait a few minutes");
    await ensureCols();

    const row = await models.auth_otps.findOne({
      where: { phone, used: 0, expires_at: { [Op.gt]: new Date() } },
      order: [["id", "DESC"]],
    });
    if (!row) return fail(res, 401, "That code has expired, request a new one");
    if (row.attempts >= MAX_VERIFY_ATTEMPTS) return fail(res, 429, "Too many wrong attempts, request a new code");

    // a legacy plaintext row (no hash) is never accepted: request a new code
    if (!row.code_hash || !sameHash(hashCode(phone, otp), row.code_hash)) {
      await models.auth_otps.update({ attempts: models.auth_otps.sequelize.literal("attempts + 1") }, { where: { id: row.id } });
      return fail(res, 401, "Incorrect code");
    }
    // single use even under a race: consume with a conditional update
    const [consumed] = await models.auth_otps.update({ used: 1 }, { where: { id: row.id, used: 0 } });
    if (!consumed) return fail(res, 401, "That code has expired, request a new one");

    // possession proven -> now (and only now) resolve identities + mint tokens
    const r = await resolver.resolvePhone(phone, { withTokens: true });
    if (!r.ok) return fail(res, 400, r.message);
    // QA-2026-11 A6-12: one phone on several records of the same kind in one
    // company issues no identity for that company; the admin must fix it.
    if (r.count === 0 && (r.conflicts || []).length) return res.status(409).json({ ok: false, code: "DUPLICATE_PHONE", message: "This mobile number is on more than one record in the same company. Contact your admin to fix the duplicate phone.", conflicts: r.conflicts });
    if (r.count === 0) return fail(res, 404, "No account is registered on this number");

    const apps = { user: r.profiles.filter((p) => p.app === "user"), partner: r.profiles.filter((p) => p.app === "partner") };
    return ok(res, { phone, count: r.count, profiles: r.profiles, apps, conflicts: r.conflicts || [] });
  } catch (e) { fail(res, 500, e.message); }
});

module.exports = router;
// QA-2026-11: the limiter is shared with the per-app OTP doors (services/etms-ops)
module.exports.allow = allow;
module.exports.clientIp = clientIp;
