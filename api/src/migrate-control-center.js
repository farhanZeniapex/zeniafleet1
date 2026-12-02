"use strict";
/**
 * ZeniaFleets Control Center schema. Idempotent, additive only.
 *
 *   1. New tables (created once, from their models): platform_leads,
 *      platform_lead_activities, platform_price_book, tenant_site_keys,
 *      demo_batches.
 *   2. New columns on tenant_subscriptions: account_type (default "paying"),
 *      lead_id, onboarding. Every existing tenant reads as "paying". Only on
 *      the run that ADDS account_type, rows whose status is already "trial"
 *      are marked account_type "trial" so the console tells the truth about
 *      them. No other value of any existing row is touched.
 *   3. The price book is seeded with the temporary price list if empty.
 *
 * Never sync({ alter: true }). See schema-sync.js for why.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema, report } = require("./schema-sync");

(async () => {
  console.log("[migrate-control-center] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, [
    models.tenant_subscriptions,
    models.platform_leads,
    models.platform_lead_activities,
    models.platform_price_book,
    models.tenant_site_keys,
    models.demo_batches,
  ]);
  report("control center", r);

  if (r.columns.includes("tenant_subscriptions.account_type")) {
    const [res] = await sequelize.query("UPDATE tenant_subscriptions SET account_type = 'trial' WHERE status = 'trial'");
    console.log(`  ↻ account_type: ${res.affectedRows || 0} existing trial subscription(s) marked trial, everyone else paying`);
  }

  const book = await require("./services/pricebook").load(); // seeds the default book once
  console.log(`  ✓ price book: ${book.workspaces.length} workspaces, ${book.bundles.length} bundles (updated by ${book.updated_by || "seed"})`);

  const [rows] = await sequelize.query("SELECT account_type, COUNT(*) n FROM tenant_subscriptions GROUP BY account_type");
  console.log("  subscriptions by account_type:", JSON.stringify(rows));
  console.log("[migrate-control-center] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-control-center] FAILED", e); process.exit(1); });
