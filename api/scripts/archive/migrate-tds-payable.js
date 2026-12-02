"use strict";
/**
 * Create the TDS challan table (remittances of TDS we deducted from vendors).
 * Pure new table: sequelize.sync() makes it from the model; this migration
 * just guarantees it exists before the register is queried. Idempotent.
 */
require("./env");
const { sequelize } = require("./db");
const q = sequelize.getQueryInterface();

async function run() {
  await sequelize.authenticate();
  const tables = await q.showAllTables().catch(() => []);
  const have = new Set((tables || []).map((t) => (typeof t === "string" ? t : t.tableName)));
  if (!have.has("corporate_tds_challans")) {
    await sequelize.sync();
    console.log("  + corporate_tds_challans (via sync)");
  }
  console.log("[migrate-tds-payable] done");
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-tds-payable] failed:", e.message); process.exit(1); });
