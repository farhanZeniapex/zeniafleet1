"use strict";
/**
 * ZENIA FINANCE F4: purchases & expenses + driver wallet.
 * New tables only (fin_expenses / fin_expense_payments / driver_wallet_txns:
 * created by sync) plus the two module entitlements. Idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");

(async () => {
  console.log("[migrate-f4]");
  await sequelize.sync();
  for (const t of await models.tenants.findAll()) {
    for (const key of ["fin.expenses", "fin.wallet"]) {
      const [, created] = await models.entitlements.findOrCreate({
        where: { tenant_id: t.id, module_key: key },
        defaults: { tenant_id: t.id, module_key: key, enabled: 1 },
      });
      if (created) console.log(`  + tenant ${t.id}: ${key}`);
    }
  }
  console.log("[migrate-f4] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-f4] failed:", e.message); process.exit(1); });
