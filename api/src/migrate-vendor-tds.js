"use strict";
/**
 * VENDOR PAY-OUT: TDS, salary, and the client-invoice tie.
 *
 * Paying a sub-vendor is not just a transfer. Under 194C we withhold 1% (an
 * individual/HUF) or 2% (a firm) and remit it; a driver on the payroll is
 * salary (192) with no such deduction. And every rupee we pay out is against a
 * client invoice we raised: the office reasons "invoice 1209 → these payouts",
 * so the bill carries that link.
 *
 *   corporate_vendor_bills   gains the deduction + type + invoice fields
 *   corporate_trip_payments  gains a pointer to the part it was paid under
 *
 * The parts themselves live in the new `corporate_vendor_payments` table, which
 * sequelize.sync() creates from its model. Idempotent: safe on every deploy.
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

  // The vendor bill is where the deduction lives (whole-bill mode) and where
  // the payout is tied to the client invoice it settles.
  await addColumnIfMissing("corporate_vendor_bills", "client_invoice_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("corporate_vendor_bills", "pay_type", { type: S.STRING(16), allowNull: false, defaultValue: "vendor_hire" }); // vendor_hire | salary
  await addColumnIfMissing("corporate_vendor_bills", "tds_section", { type: S.STRING(12), allowNull: true });   // 194C | 192 | null
  await addColumnIfMissing("corporate_vendor_bills", "tds_pct", { type: S.FLOAT, allowNull: false, defaultValue: 0 });
  await addColumnIfMissing("corporate_vendor_bills", "tds_amount", { type: S.FLOAT, allowNull: false, defaultValue: 0 });
  await addColumnIfMissing("corporate_vendor_bills", "tds_mode", { type: S.STRING(8), allowNull: false, defaultValue: "bill" }); // bill | part
  await addColumnIfMissing("corporate_vendor_bills", "other_ded", { type: S.FLOAT, allowNull: false, defaultValue: 0 });
  await addColumnIfMissing("corporate_vendor_bills", "taxable_base", { type: S.FLOAT, allowNull: true }); // base for TDS; null => use `amount`

  // Each per-trip payout row now knows which part-payment it belonged to.
  await addColumnIfMissing("corporate_trip_payments", "vendor_payment_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("corporate_trip_payments", "tds_amount", { type: S.FLOAT, allowNull: true });

  // The parts table (create if sync has not already made it).
  const tables = await q.showAllTables().catch(() => []);
  const have = new Set((tables || []).map((t) => (typeof t === "string" ? t : t.tableName)));
  if (!have.has("corporate_vendor_payments")) {
    await sequelize.sync(); // model-driven create, no-op for everything that exists
    console.log("  + corporate_vendor_payments (via sync)");
  }

  console.log("[migrate-vendor-tds] done");
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-vendor-tds] failed:", e.message); process.exit(1); });
