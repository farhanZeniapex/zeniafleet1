"use strict";
/**
 * Per-tenant GST treatment of reimbursed charges (SaaS-configurable).
 *
 * Toll and parking are pass-through reimbursements: the operator paid the exact
 * amount and recovers it, so no GST is charged on them; GST applies only to the
 * fare + driver allowance. Some tenants bill "other charges" with tax, some
 * without, so each is a switch:
 *   gst_on_toll     default FALSE  (toll is a reimbursement: no GST)
 *   gst_on_parking  default FALSE  (parking is a reimbursement: no GST)
 *   gst_on_other    default TRUE   (other charges taxed unless turned off)
 *
 * Idempotent. Appended to `npm run migrate`.
 */
require("./env");
const { sequelize } = require("./db");
const q = sequelize.getQueryInterface();
const { DataTypes } = require("sequelize");

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => ({}));
  if (desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}

async function run() {
  await sequelize.authenticate();
  await addColumnIfMissing("tenants", "gst_on_toll", { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
  await addColumnIfMissing("tenants", "gst_on_parking", { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
  await addColumnIfMissing("tenants", "gst_on_other", { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true });
  console.log("[migrate-charge-gst] done");
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-charge-gst] failed:", e.message); process.exit(1); });
