"use strict";
/**
 * Margin: estimated-vs-final + an editable override.
 *
 * The list margin used to read the BOOKING commitment (vendor_cost set at
 * assign) and never moved when the driver was actually paid a different amount
 * at settlement: a static number that lied once the real payout landed. This
 * adds:
 *   est_vendor_cost  : the payout committed at assignment, snapshotted so the
 *                       "estimate" survives after close overwrites vendor_cost.
 *   margin_override   : a final margin the office types by hand; it WINS over
 *                       the auto figure (final billing − actual payout).
 *   margin_override_by / _at / margin_note: who set it, when, and why.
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
  const T = "corporate_trips";
  await addColumnIfMissing(T, "est_vendor_cost", { type: DataTypes.FLOAT, allowNull: true });
  await addColumnIfMissing(T, "margin_override", { type: DataTypes.FLOAT, allowNull: true });
  await addColumnIfMissing(T, "margin_override_by", { type: DataTypes.STRING(120), allowNull: true });
  await addColumnIfMissing(T, "margin_override_at", { type: DataTypes.DATE, allowNull: true });
  await addColumnIfMissing(T, "margin_note", { type: DataTypes.STRING(255), allowNull: true });
  console.log("[migrate-margin] done");
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-margin] failed:", e.message); process.exit(1); });
