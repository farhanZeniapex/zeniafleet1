"use strict";
/**
 * Business Inquiries console screen.
 *
 * B2B "get a quote / contact us" leads were saved to `business_inquiries` but had
 * NO admin route, nav item or page: captured, then invisible. This adds the
 * follow-up columns (tenant_id, status, handled_at, updated_at) and entitles the
 * new `fleet.business` module so the screen is reachable.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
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
  console.log("[migrate-business-inquiries] starting");

  await addColumnIfMissing("business_inquiries", "tenant_id", { type: S.INTEGER, allowNull: true, defaultValue: 1 });
  await addColumnIfMissing("business_inquiries", "status", { type: S.TINYINT, allowNull: false, defaultValue: 1 });
  await addColumnIfMissing("business_inquiries", "handled_at", { type: S.DATE, allowNull: true });
  await addColumnIfMissing("business_inquiries", "updated_at", { type: S.DATE, allowNull: true });

  // Entitle the new module for every fleet_ops tenant that keeps EXPLICIT
  // entitlement rows (fallback-only tenants are covered by modules.js).
  const MODULE_KEY = "fleet.business";
  const tenants = await models.tenants.findAll({ attributes: ["id", "workspaces"] });
  let granted = 0;
  for (const t of tenants) {
    const ws = Array.isArray(t.workspaces) ? t.workspaces : [];
    if (!ws.includes("fleet_ops")) continue;
    if ((await models.entitlements.count({ where: { tenant_id: t.id } })) === 0) continue;
    const [, created] = await models.entitlements.findOrCreate({
      where: { tenant_id: t.id, module_key: MODULE_KEY },
      defaults: { tenant_id: t.id, module_key: MODULE_KEY, enabled: 1, created_at: new Date(), updated_at: new Date() },
    });
    if (created) granted++;
  }
  console.log(`  = fleet.business entitled for ${granted} tenant(s)`);

  console.log("[migrate-business-inquiries] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-business-inquiries] FAILED", err); process.exit(1); });
