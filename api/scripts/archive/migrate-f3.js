"use strict";
/**
 * ZENIA FINANCE F3: receivables + multi-GSTIN registrations.
 *
 * Only NEW tables (corporate_receipts, customer_gst_registrations): created by
 * sync: plus a seed: every client that already carries a single gstin/home_state
 * gets that pair as its first (default) registration, so the invoice wizard's
 * registration picker starts populated. Idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");

(async () => {
  console.log("[migrate-f3]");
  await sequelize.sync();

  const clients = await models.customers.findAll({ where: { status: 1 } });
  for (const c of clients) {
    if (!c.gstin) continue;
    const have = await models.customer_gst_registrations.findOne({
      where: { tenant_id: c.tenant_id, customer_id: c.id, gstin: c.gstin },
    });
    if (have) continue;
    await models.customer_gst_registrations.create({
      tenant_id: c.tenant_id, customer_id: c.id, gstin: c.gstin,
      state: c.home_state || "Unknown", label: c.home_state || "Registered office", is_default: 1,
    });
    console.log(`  + client ${c.id} (${c.name}): registration ${c.gstin}`);
  }

  for (const t of await models.tenants.findAll()) {
    const [, created] = await models.entitlements.findOrCreate({
      where: { tenant_id: t.id, module_key: "fin.receivables" },
      defaults: { tenant_id: t.id, module_key: "fin.receivables", enabled: 1 },
    });
    if (created) console.log(`  + tenant ${t.id}: fin.receivables`);
  }
  console.log("[migrate-f3] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-f3] failed:", e.message); process.exit(1); });
