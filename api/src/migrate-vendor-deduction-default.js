"use strict";
/**
 * A vendor's DEFAULT deduction: set once on Kamleshbhai, applied to every bill.
 *
 * The office does not re-decide "194C, 1%, whole bill" for each of a vendor's
 * bills; it is a fact about the vendor. These columns hold that default so a new
 * bill inherits it, and the Pay screen can still override it per bill.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize } = require("./db");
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
  await addColumnIfMissing("vendors", "def_pay_type", { type: S.STRING(16), allowNull: true });   // vendor_hire | salary
  await addColumnIfMissing("vendors", "def_tds_section", { type: S.STRING(12), allowNull: true }); // 194C | 192
  await addColumnIfMissing("vendors", "def_tds_pct", { type: S.FLOAT, allowNull: true });
  await addColumnIfMissing("vendors", "def_tds_mode", { type: S.STRING(8), allowNull: true });     // bill | part
  console.log("[migrate-vendor-deduction-default] done");
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-vendor-deduction-default] failed:", e.message); process.exit(1); });
