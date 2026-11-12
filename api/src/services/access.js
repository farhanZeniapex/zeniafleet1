"use strict";
/**
 * One answer to "is this caller an admin?", shared by the permission guard and
 * the users/roles screens.
 *
 * The role is read from the DB on every call, not from the 12-hour token, so a
 * demotion takes effect on the next request. Cached on `req` for that request.
 */
const { models } = require("../db");
const { WEBSITE_TENANT_ID } = require("./website-tenant");

async function callerIsAdmin(req) {
  if (req._isAdmin !== undefined) return req._isAdmin;
  let yes = false;
  if (req.admin?.role === "platform_admin") {
    yes = true;
  } else if (req.admin?.id) {
    const me = await models.admin_users.findByPk(req.admin.id, { attributes: ["id", "role_key", "status"] });
    if (me && me.status === 1 && me.role_key) {
      const where = { key: me.role_key, status: 1 };
      if (req.tenantId != null) where.tenant_id = req.tenantId;
      const role = await models.roles.findOne({ where });
      yes = !!(role && role.is_admin);
    }
  }
  req._isAdmin = yes;
  return yes;
}

/**
 * The retail fare tables (website_*_trip_fare*, vehicle_types) have no tenant
 * column: they ARE the website tenant's live pulpitcabs.com prices. Until fares
 * are per tenant, only that tenant and the platform admin may read or change
 * them; any other tenant editing them would reprice someone else's website.
 */
const FARE_TENANT = WEBSITE_TENANT_ID;
function fareOwnerOnly(req, res, next) {
  if (req.admin?.role === "platform_admin" || Number(req.tenantId) === FARE_TENANT) return next();
  return res.status(403).json({
    ok: false, code: "FARES_NOT_SET_UP",
    message: "Retail fare tables are not set up for your account yet. Corporate and rental rate cards are unaffected.",
  });
}

module.exports = { callerIsAdmin, fareOwnerOnly, FARE_TENANT };
