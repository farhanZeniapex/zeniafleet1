"use strict";
// ZENIA FINANCE F6: entitlement only (the returns are queries over F2/F4 data).
require("./env");
const { sequelize, models } = require("./db");
(async () => {
  console.log("[migrate-f6]");
  for (const t of await models.tenants.findAll()) {
    const [, created] = await models.entitlements.findOrCreate({
      where: { tenant_id: t.id, module_key: "fin.gst" },
      defaults: { tenant_id: t.id, module_key: "fin.gst", enabled: 1 },
    });
    if (created) console.log(`  + tenant ${t.id}: fin.gst`);
  }
  console.log("[migrate-f6] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-f6] failed:", e.message); process.exit(1); });
