"use strict";
/**
 * Console sign-in lockout (ported from Yug P0, 853f695; platform-wide here).
 *
 * LOGIN_MAX_FAILS failed sign-ins for one email inside LOGIN_WINDOW_MS lock
 * that account. The count restarts after a successful sign-in or an admin
 * unlock (an "unlocked" row is written as a marker, so history is never
 * deleted). It is stored in MySQL, so it holds across API restarts and does
 * not depend on any rate limiter.
 *
 * The lock is per email, not per IP: it protects the account being attacked.
 * Crossing the threshold raises core.login_locked for the company's admins.
 */
const { Op } = require("sequelize");
const { models } = require("../db");

const LOGIN_WINDOW_MS = 30 * 60000;
const LOGIN_MAX_FAILS = 5;

// Only real failures count. A "locked" row (an attempt refused while locked)
// must not, or a user who keeps retrying would extend their own lock forever.
const FAIL_REASONS = ["bad_password", "unknown_email"];

const emailKey = (email) => String(email || "").trim().toLowerCase();
const ipOf = (req) => String(req.headers["x-forwarded-for"] || req.ip || req.socket?.remoteAddress || "").split(",")[0].trim().slice(0, 64);

/** Failures since the later of: the window start, the last success, the last unlock. */
async function recentFails(email) {
  const since = new Date(Date.now() - LOGIN_WINDOW_MS);
  const reset = await models.admin_login_attempts.findOne({
    where: { email, [Op.or]: [{ ok: true }, { reason: "unlocked" }] },
    order: [["id", "DESC"]], attributes: ["created_at"],
  });
  const after = reset && reset.created_at > since ? reset.created_at : since;
  return models.admin_login_attempts.count({ where: { email, ok: false, reason: { [Op.in]: FAIL_REASONS }, created_at: { [Op.gt]: after } } });
}

async function log(email, req, { ok, reason, tenantId = null, door = "console" }) {
  try {
    await models.admin_login_attempts.create({
      email, ok: !!ok, reason, tenant_id: tenantId, door,
      ip: ipOf(req), user_agent: String(req.headers["user-agent"] || "").slice(0, 255),
    });
  } catch (_) { /* logging never blocks sign-in */ }
}

async function alertLocked(tenantId, email, req) {
  if (!tenantId) return;
  try {
    const notify = require("./notify");
    await notify.emit({ tenantId }, "core.login_locked", {
      vars: { email, ip: ipOf(req), attempts: String(LOGIN_MAX_FAILS), locked_minutes: String(LOGIN_WINDOW_MS / 60000) },
    });
  } catch (_) { /* an alert never blocks sign-in */ }
}

/** Accounts at or over the threshold right now, for one company. */
async function lockedEmails(tenantId) {
  const since = new Date(Date.now() - LOGIN_WINDOW_MS);
  const rows = await models.admin_login_attempts.findAll({ where: { tenant_id: tenantId, created_at: { [Op.gt]: since } }, order: [["id", "ASC"]] });
  const fails = {};
  for (const r of rows) {
    if (r.ok || r.reason === "unlocked") fails[r.email] = 0;
    else if (FAIL_REASONS.includes(r.reason)) fails[r.email] = (fails[r.email] || 0) + 1;
  }
  return { fails, locked: Object.keys(fails).filter((e) => fails[e] >= LOGIN_MAX_FAILS) };
}

module.exports = { LOGIN_WINDOW_MS, LOGIN_MAX_FAILS, FAIL_REASONS, emailKey, ipOf, recentFails, log, alertLocked, lockedEmails };
