"use strict";
/**
 * The request router: turn an incoming domain into the right tenant's database.
 *
 * A host (admin.pulpitcabs.com, fleets.zeniafleets.com, acme.zeniafleets.com)
 * is looked up in the control registry's domain map; that names the tenant and
 * its database; a connection pool for that database is built once and reused.
 * Nothing crosses between tenants, because each request only ever sees its own
 * tenant's models.
 */
const { Tenant, TenantDomain } = require("./control");
const { makeTenantDb } = require("./tenant-db");
const { normalizeHost } = require("./provision");
const { dbCreds } = require("./admin");
const { base } = require("../../db");

const HOST_TTL_MS = Number(process.env.TENANT_HOST_TTL_MS || 60_000);
const hostCache = new Map(); // host -> { tenant|null, expires }
const dbCache = new Map();   // db_name -> { sequelize, models }

function cacheHost(host, tenant) { hostCache.set(host, { tenant, expires: Date.now() + HOST_TTL_MS }); }

/** The tenant that owns a domain, or null. Cached briefly, negatives included. */
async function tenantForHost(host) {
  const h = normalizeHost(host);
  if (!h) return null;
  const hit = hostCache.get(h);
  if (hit && hit.expires > Date.now()) return hit.tenant;

  const dom = await TenantDomain.findOne({ where: { host: h, status: "active" } });
  if (!dom) { cacheHost(h, null); return null; }
  const tenant = await Tenant.findByPk(dom.tenant_id);
  const live = tenant && tenant.status === "active" ? tenant.get({ plain: true }) : null;
  cacheHost(h, live);
  return live;
}

/** A tenant whose database is the default connection's own (same name, same server). */
function isDefaultDb(tenant) {
  const c = dbCreds();
  return tenant.db_name === (process.env.DB_NAME || "pulpit_fleet_ops")
    && (!tenant.db_host || tenant.db_host === c.host)
    && (!tenant.db_port || Number(tenant.db_port) === c.port);
}

/** The connection + models for a tenant row, built once per database. */
function dbForTenant(tenant) {
  if (isDefaultDb(tenant)) return base; // same database: share the default pool and models
  let entry = dbCache.get(tenant.db_name);
  if (!entry) {
    entry = makeTenantDb({ dbName: tenant.db_name, host: tenant.db_host, port: tenant.db_port });
    dbCache.set(tenant.db_name, entry);
  }
  return entry;
}

/** Resolve a host all the way to { tenant, sequelize, models }, or null. */
async function dbForHost(host) {
  const tenant = await tenantForHost(host);
  if (!tenant) return null;
  return { tenant, ...dbForTenant(tenant) };
}

/**
 * Express middleware. Puts the tenant and its database on the request, so a
 * handler uses req.tdb.models instead of the global models. A domain that is
 * not whitelisted is refused. (Wired into the request pipeline as handlers are
 * moved onto it; the resolver above is usable on its own today.)
 */
function tenantContext({ required = true } = {}) {
  return async (req, res, next) => {
    try {
      const host = req.headers["x-forwarded-host"] || req.headers.host || "";
      const resolved = await dbForHost(host);
      if (!resolved) {
        if (!required) return next();
        return res.status(404).json({ ok: false, message: "This workspace address is not set up." });
      }
      req.tenant = resolved.tenant;
      req.tdb = { sequelize: resolved.sequelize, models: resolved.models };
      next();
    } catch (e) {
      next(e);
    }
  };
}

function invalidateHost(host) { hostCache.delete(normalizeHost(host)); }
function invalidateAll() { hostCache.clear(); }
async function closeAll() {
  for (const { sequelize } of dbCache.values()) await sequelize.close().catch(() => undefined);
  dbCache.clear(); hostCache.clear();
}

module.exports = { tenantForHost, dbForTenant, dbForHost, tenantContext, invalidateHost, invalidateAll, closeAll };
