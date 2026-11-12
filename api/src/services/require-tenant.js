"use strict";
/**
 * The company a console request works on.
 *
 * A tenant user's token carries its company (tid), so req.tenantId is always
 * set for them and this helper changes nothing: Pulpit (tenant 1) and every
 * other company behave exactly as before.
 *
 * Platform staff (role platform_admin) hold a token with no company (tid null).
 * They choose one per request with tenant_id: in the query string, which the
 * sign-in middleware in routes/admin.js already copies into req.tenantId, or,
 * for a write, in the JSON body.
 *
 * Routes used to fall back to tenant 1 when req.tenantId was empty, so a staff
 * call that forgot tenant_id silently wrote invoices, receipts, ledger postings, vendors and
 * documents into tenant 1's books. Now that call is refused with a plain 400
 * before anything is written.
 */
const MESSAGE = "Choose a company first. Add tenant_id to the request.";

/** A positive whole number, or null. */
function asTenantId(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const isPlatformStaff = (req) => req?.admin?.role === "platform_admin";

/**
 * The company id for this request, or null when none was chosen. Never guesses.
 * Only platform staff may name a company in the request; a tenant user is
 * always held to the company on their token.
 */
function tenantOf(req) {
  const own = asTenantId(req?.tenantId);
  if (own) return own;
  if (!isPlatformStaff(req)) return null;
  return asTenantId(req.query?.tenant_id) || asTenantId(req.body?.tenant_id);
}

/**
 * Route form. Returns the company id, or answers 400 and returns null:
 *
 *   if (!requireTenant(req, res)) return;
 *
 * It also pins req.tenantId to that company, so every scoped query later in
 * the handler reads the same company the handler writes to.
 */
function requireTenant(req, res) {
  const tid = tenantOf(req);
  if (tid) {
    req.tenantId = tid;
    return tid;
  }
  res.status(400).json({ ok: false, code: "TENANT_REQUIRED", message: MESSAGE });
  return null;
}

/** Express guard form, for a router whose every route works on one company's books. */
function needTenant(req, res, next) {
  if (requireTenant(req, res)) next();
}

module.exports = { requireTenant, needTenant, tenantOf, TENANT_REQUIRED_MESSAGE: MESSAGE };
