"use strict";
/**
 * The website tenant: the one company whose retail website (pulpitcabs.com)
 * runs on the shared /website API, the retail fare tables, the rider portal
 * and the cab carousel. Today that is Pulpit, tenant 1.
 *
 * Every "tenant 1" literal that really means "the website tenant" reads it
 * from here, so the value lives in one place (WEBSITE_TENANT_ID, default 1)
 * and Pulpit keeps behaving exactly as before.
 */
function readId() {
  // The .env loader keeps quotes, so strip them before reading the number.
  const n = Number(String(process.env.WEBSITE_TENANT_ID ?? "").replace(/["'\s]/g, ""));
  return Number.isInteger(n) && n > 0 ? n : 1;
}
const WEBSITE_TENANT_ID = readId();

const isWebsiteTenant = (tenantId) => tenantId != null && Number(tenantId) === WEBSITE_TENANT_ID;

/**
 * Express guard for console routes that only make sense for the website
 * tenant (its riders, its retail website data). Platform staff pass too.
 */
function websiteTenantOnly(req, res, next) {
  if (req.admin?.role === "platform_admin" || isWebsiteTenant(req.tenantId)) return next();
  return res.status(403).json({
    ok: false, code: "WEBSITE_TENANT_ONLY",
    message: "This part of the console belongs to the company that runs the retail website. It is not set up for your account.",
  });
}

/**
 * QA-2026-11 P2-13: the company a PUBLIC funnel request (website, rider) belongs
 * to. With host routing on, the host the request arrived on names the tenant
 * (req.tenant, set by the tenancy router); otherwise it is the website tenant,
 * exactly as before. Never read from the request body.
 */
function funnelTenantId(req) {
  if (process.env.TENANCY_ROUTING === "on" && req && req.tenant && Number(req.tenant.id) > 0) return Number(req.tenant.id);
  return WEBSITE_TENANT_ID;
}

module.exports = { WEBSITE_TENANT_ID, isWebsiteTenant, websiteTenantOnly, funnelTenantId };
