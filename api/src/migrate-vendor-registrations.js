"use strict";
/**
 * Vendor Registrations console screen.
 *
 * The partner_onboarding / partner_leads tables already exist (created by
 * migrate-partner-onboarding.js). This only entitles the new `fleet.vendor_reg`
 * module so the review inbox is reachable for Fleet Ops tenants that keep
 * explicit entitlement rows (fallback-only tenants are covered by modules.js).
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-vendor-registrations] starting");

  const MODULE_KEY = "fleet.vendor_reg";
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
  console.log(`  = fleet.vendor_reg entitled for ${granted} tenant(s)`);

  console.log("[migrate-vendor-registrations] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-vendor-registrations] FAILED", err); process.exit(1); });
