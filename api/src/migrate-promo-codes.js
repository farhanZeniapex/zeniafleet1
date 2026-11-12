"use strict";
/**
 * Personalised WhatsApp promo codes + the Promo Code Builder.
 *
 * All additive:
 *   1. coupon_code gains the builder fields: `discount_type` (flat|percent),
 *      `max_discount` (rupee cap for a percent coupon), `label` (human name),
 *      `tenant_id`, `usage_limit` / `used_count`, `created_by_admin_id`.
 *      Existing rows default to a flat, uncapped, unlimited, tenant-1 coupon, so
 *      every coupon already in the table keeps behaving exactly as before.
 *   2. Creates `promo_issuance`: the issued -> redeemed funnel for per-rider
 *      codes minted at carousel-send time.
 *   3. Entitles the new `fleet.promos` module for every Fleet Ops tenant that
 *      uses explicit entitlements, so the builder page is reachable on deploy.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
const { modulesForWorkspaces } = require("./modules");
const S = sequelize.Sequelize;
const q = sequelize.getQueryInterface();

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-promo-codes] starting");

  // ---- coupon_code builder fields ----
  await addColumnIfMissing("coupon_code", "discount_type", { type: S.STRING(10), allowNull: false, defaultValue: "flat" });
  await addColumnIfMissing("coupon_code", "max_discount", { type: S.FLOAT, allowNull: true });
  await addColumnIfMissing("coupon_code", "label", { type: S.STRING(120), allowNull: true });
  await addColumnIfMissing("coupon_code", "tenant_id", { type: S.INTEGER, allowNull: true, defaultValue: 1 });
  await addColumnIfMissing("coupon_code", "usage_limit", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("coupon_code", "used_count", { type: S.INTEGER, allowNull: false, defaultValue: 0 });
  await addColumnIfMissing("coupon_code", "created_by_admin_id", { type: S.INTEGER, allowNull: true });

  // ---- issued -> redeemed funnel ----
  // sync() creates the table if missing but never ALTERs an existing one, so add
  // any later columns explicitly for tables built by an earlier deploy.
  await models.promo_issuance.sync();
  await addColumnIfMissing("promo_issuance", "max_discount", { type: S.FLOAT, allowNull: true });
  console.log("  = promo_issuance ready");

  // ---- entitle the builder page (fleet.promos) ----
  // Only for tenants that already keep EXPLICIT entitlement rows: a tenant that
  // relies on the workspace fallback (0 rows) must NOT get its first row here, or
  // it would suddenly own only this one module. The modules.js addition already
  // covers those fallback tenants.
  const MODULE_KEY = "fleet.promos";
  const tenants = await models.tenants.findAll({ attributes: ["id", "workspaces"] });
  let granted = 0;
  for (const t of tenants) {
    const ws = Array.isArray(t.workspaces) ? t.workspaces : [];
    if (!ws.includes("fleet_ops")) continue;
    const existing = await models.entitlements.count({ where: { tenant_id: t.id } });
    if (existing === 0) continue; // fallback tenant: leave it on the fallback
    const [, created] = await models.entitlements.findOrCreate({
      where: { tenant_id: t.id, module_key: MODULE_KEY },
      defaults: { tenant_id: t.id, module_key: MODULE_KEY, enabled: 1, created_at: new Date(), updated_at: new Date() },
    });
    if (created) granted++;
  }
  console.log(`  = fleet.promos entitled for ${granted} tenant(s)`);

  console.log("[migrate-promo-codes] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-promo-codes] FAILED", err); process.exit(1); });
