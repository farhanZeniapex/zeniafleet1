"use strict";
/**
 * Rider OTP machinery: one hash, one issue, one check, shared by the rider
 * portal (/rider/v1) and the admin Riders screen (manual resend). Moved out of
 * routes/rider.js in RP4 so the salt string exists in exactly one place.
 */
const crypto = require("crypto");
const { models } = require("../db");
const { WEBSITE_TENANT_ID } = require("./website-tenant");

const TENANT = WEBSITE_TENANT_ID; // riders belong to the website tenant
const OTP_TTL_MIN = 10;
const hashCode = (c) => crypto.createHash("sha256").update(`rider-otp:${c}`).digest("hex");

/** Fresh 6-digit code; retires every earlier one for the same target+purpose. */
async function issueOtp(purpose, target, riderId, tenantId = TENANT) { // QA-2026-11: tenant per request
  await models.rider_otps.update({ used: 1 }, { where: { tenant_id: tenantId, target, purpose, used: 0 } });
  const code = String(crypto.randomInt(100000, 1000000));
  await models.rider_otps.create({
    tenant_id: tenantId, rider_id: riderId || null, purpose, target,
    code_hash: hashCode(code), expires_at: new Date(Date.now() + OTP_TTL_MIN * 60_000),
  });
  return code; // goes ONLY into the email: never into a response body
}

async function checkOtp(purpose, target, code, tenantId = TENANT) {
  const row = await models.rider_otps.findOne({
    where: { tenant_id: tenantId, target, purpose, used: 0 },
    order: [["id", "DESC"]],
  });
  if (!row) return { ok: false, why: "No code was requested: ask for a new one" };
  if (new Date(row.expires_at) < new Date()) return { ok: false, why: "That code has expired: ask for a new one" };
  if (row.attempts >= 5) return { ok: false, why: "Too many wrong tries: ask for a new code" };
  if (row.code_hash !== hashCode(String(code || "").trim())) {
    await row.update({ attempts: row.attempts + 1 });
    return { ok: false, why: "That code is not right" };
  }
  await row.update({ used: 1 });
  return { ok: true };
}

module.exports = { OTP_TTL_MIN, hashCode, issueOtp, checkOtp };
