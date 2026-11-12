"use strict";
/**
 * Provisioning: create a tenant, which means a brand-new database of its own,
 * built exactly like a fresh platform server (every table, the full migrate
 * chain, every performance index), then registered with its domains. Nothing
 * is shared with another tenant's data.
 *
 *   createTenant({ slug, name, domains })  -> a ready, active tenant
 *   addDomain(tenantId, host, role)        -> map/whitelist another domain
 *   dropTenant(slug)                       -> cancel: drop the database + registry
 */
const path = require("path");
const fs = require("fs");
const util = require("util");
const { execFile } = require("child_process");
const execFileP = util.promisify(execFile);

const { Tenant, TenantDomain, log } = require("./control");
const { makeTenantDb } = require("./tenant-db");
const { createDatabase, dropDatabase, databaseExists } = require("./admin");

const API_DIR = path.join(__dirname, "..", "..", "..");

function validSlug(s) { return /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(String(s || "")); }
function dbNameFor(slug) { return "zt_" + String(slug).replace(/-/g, "_"); }

function normalizeHost(h) {
  return String(h || "")
    .trim().toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}

/** Run the idempotent migrate chain (adds columns, seeds, indexes) against a DB. */
async function runMigrations(dbName, { host, port, onStep } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(API_DIR, "package.json"), "utf8"));
  const steps = String(pkg.scripts.migrate).split("&&").map((s) => s.trim()).filter(Boolean);
  const env = { ...process.env, DB_NAME: dbName };
  if (host) env.DB_HOST = host;
  if (port) env.DB_PORT = String(port);
  const ran = [];
  for (const step of steps) {
    const m = step.match(/^node\s+(.+\.js)\s*$/);
    if (!m) continue;
    const script = m[1];
    await execFileP(process.execPath, [script], { cwd: API_DIR, env, timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    ran.push(script);
    if (onStep) onStep(script);
  }
  return ran;
}

async function addDomain(tenantId, host, role = "console", isPrimary = 0) {
  const h = normalizeHost(host);
  if (!h || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) throw new Error(`invalid domain: ${host}`);
  const clash = await TenantDomain.findOne({ where: { host: h } });
  if (clash) {
    if (clash.tenant_id === tenantId) return clash;
    throw new Error(`domain ${h} is already mapped to another tenant`);
  }
  return TenantDomain.create({ tenant_id: tenantId, host: h, role, is_primary: isPrimary ? 1 : 0, status: "active" });
}

/** Create a tenant and its own database. Returns the active tenant row. */
async function createTenant({ slug, name, legal_name, plan, industry, region, domains = [] } = {}, { onStep } = {}) {
  slug = String(slug || "").toLowerCase().trim();
  if (!validSlug(slug)) throw new Error("slug must be 3-40 chars, lowercase letters/digits/hyphens, no leading or trailing hyphen");
  if (await Tenant.findOne({ where: { slug } })) throw new Error(`tenant "${slug}" already exists`);
  const db_name = dbNameFor(slug);
  if (await databaseExists(db_name)) throw new Error(`database ${db_name} already exists; pick another slug or drop it first`);

  const tenant = await Tenant.create({ slug, name: name || slug, legal_name: legal_name || null, db_name, plan: plan || null, industry: industry || null, region: region || "ap-south-1", status: "provisioning" });
  try {
    await createDatabase(db_name);
    // first boot: create every table, exactly as a fresh server does
    const { sequelize } = makeTenantDb({ dbName: db_name });
    await sequelize.sync();
    await sequelize.close();
    // the full idempotent chain: columns, seeds and performance indexes
    const ran = await runMigrations(db_name, { onStep });
    for (const d of (domains || [])) await addDomain(tenant.id, d.host, d.role || "console", d.is_primary ? 1 : 0);
    await tenant.update({ status: "active", updated_at: new Date() });
    await log({ tenant_id: tenant.id, slug, action: "create", detail: `db ${db_name}, ${ran.length} migrations, ${(domains || []).length} domain(s)`, ok: 1 });
    return tenant;
  } catch (e) {
    await log({ tenant_id: tenant.id, slug, action: "create", detail: e.message, ok: 0 });
    await tenant.update({ status: "cancelled", updated_at: new Date() }).catch(() => undefined);
    throw e;
  }
}

/** Cancel a tenant: drop its database and registry rows. Guarded by admin.js. */
async function dropTenant(slug) {
  const tenant = await Tenant.findOne({ where: { slug: String(slug || "").toLowerCase() } });
  if (!tenant) return false;
  // QA-2026-11: clear the tenant's notification rows first (opt-outs are kept), so
  // a cancelled company leaves no orphan outbox/templates/rules behind.
  try { await require("../tenant-onboard").purgeTenantNotifications(tenant.id); } catch (e) { console.warn("[provision] notification purge skipped:", e.message); }
  await dropDatabase(tenant.db_name);
  await TenantDomain.destroy({ where: { tenant_id: tenant.id } });
  await tenant.destroy();
  await log({ slug, action: "drop", detail: `dropped ${tenant.db_name}`, ok: 1 });
  return true;
}

module.exports = { createTenant, addDomain, dropTenant, runMigrations, validSlug, dbNameFor, normalizeHost };
