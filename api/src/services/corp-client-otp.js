"use strict";
/**
 * QA-2026-11: client portal password reset codes.
 *
 * The rider-otp pattern (services/rider-otp.js): a 6-digit code, only its hash
 * stored (rider_otps table, purpose "client_reset", target "client:<email>"),
 * 10 minutes to live, 5 wrong tries, every earlier code retired on a new send.
 * The code travels only in the email, never in a response.
 *
 * Sending goes through the Notification Center like every other account email:
 * corp.client_password_reset when the catalogue has it, else the existing
 * rider.password_reset template (same variables), so a reset works today on a
 * tenant with SMTP configured. With no email provider the code cannot arrive;
 * the desk can still set a new password from Corporate > Clients > portal users.
 */
const crypto = require("crypto");
const { models } = require("../db");
const notify = require("./notify");

const TTL_MIN = 10;
const PURPOSE = "client_reset";
const target = (email) => `client:${String(email || "").trim().toLowerCase()}`.slice(0, 120);
const hash = (c) => crypto.createHash("sha256").update(`client-otp:${c}`).digest("hex");

async function issue(tenantId, email, userId) {
  await models.rider_otps.update({ used: 1 }, { where: { tenant_id: tenantId, target: target(email), purpose: PURPOSE, used: 0 } });
  const code = String(crypto.randomInt(100000, 1000000));
  await models.rider_otps.create({
    tenant_id: tenantId, rider_id: null, purpose: PURPOSE, target: target(email),
    code_hash: hash(code), expires_at: new Date(Date.now() + TTL_MIN * 60_000),
  });
  void userId;
  return code;
}

async function check(tenantId, email, code) {
  const row = await models.rider_otps.findOne({
    where: { tenant_id: tenantId, target: target(email), purpose: PURPOSE, used: 0 }, order: [["id", "DESC"]],
  });
  if (!row) return { ok: false, why: "No code was requested: ask for a new one" };
  if (new Date(row.expires_at) < new Date()) return { ok: false, why: "That code has expired: ask for a new one" };
  if (row.attempts >= 5) return { ok: false, why: "Too many wrong tries: ask for a new code" };
  if (row.code_hash !== hash(String(code || "").trim())) {
    await row.update({ attempts: row.attempts + 1 });
    return { ok: false, why: "That code is not right" };
  }
  await row.update({ used: 1 });
  return { ok: true };
}

async function send(user, code) {
  const ctx = { tenantId: user.tenant_id, admin: { name: "client-portal" } };
  const payload = {
    entity: { type: "client_user", id: user.id },
    direct: { customer: { name: user.name, email: user.email, phone: user.phone } },
    vars: { user_name: user.name, rider_name: user.name, otp: code, valid_minutes: TTL_MIN },
  };
  const r = await notify.emit(ctx, "corp.client_password_reset", payload);
  if (r && r.reason === "unknown_event") return notify.emit(ctx, "rider.password_reset", payload);
  return r;
}

module.exports = { issue, check, send, TTL_MIN };
