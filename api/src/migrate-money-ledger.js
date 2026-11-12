"use strict";
/**
 * UNIFIED MONEY LEDGER: creates `money_ledger`, the single reconciliation model
 * that consolidates sb_txns (Settlement Book), gov_payment_lines (Tender) and the
 * corporate vendor-payment side. Data arrives via the unified importer, never seed.
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-money-ledger] starting");
  const q = sequelize.getQueryInterface();
  const tables = await q.showAllTables();
  const has = tables.map((t) => (typeof t === "string" ? t : t.tableName));
  if (!has.includes("money_ledger")) {
    await models.money_ledger.sync();
    console.log("  + money_ledger created (with indexes)");
  } else {
    console.log("  = money_ledger present");
  }
  console.log("[migrate-money-ledger] done");
  await sequelize.close();
}
run().catch((e) => { console.error("[migrate-money-ledger] FAILED", e); process.exit(1); });
