"use strict";
/**
 * Rental payout card + actual hours.
 *
 * The cost side of a trip could only be priced the outstation way: ₹/km with a
 * daily minimum, an allowance and a night charge. A RENTAL cab is not bought
 * that way: it is a package (8h/80km or 12h/120km) plus extra km and extra
 * hours beyond the package, exactly like the client's rental card. With nowhere
 * to record that, every rental payout had to be typed as one flat number and
 * the working was thrown away.
 *
 * These columns give the rental payout its own card on the trip: the two
 * package slabs, the extra-hour rate (the extra-KM rate reuses the existing
 * `payout_rate_per_km`): and `actual_hours` lets Close re-price both the
 * client bill and the payout on how long the cab was actually out, the same way
 * actual km already re-prices them.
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
  console.log("[migrate-rental-payout] starting");

  // ---- rental payout card, stamped on the trip at allotment ----
  await addColumnIfMissing("corporate_trips", "payout_slab1", { type: S.FLOAT, allowNull: true });   // 8h/80km package we pay
  await addColumnIfMissing("corporate_trips", "payout_slab2", { type: S.FLOAT, allowNull: true });   // 12h/120km package we pay
  await addColumnIfMissing("corporate_trips", "payout_extra_hr", { type: S.FLOAT, allowNull: true }); // ₹/extra hour we pay

  // ---- what the desk enters at Close, beside the actual km ----
  await addColumnIfMissing("corporate_trips", "actual_hours", { type: S.FLOAT, allowNull: true });

  console.log("[migrate-rental-payout] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-rental-payout] FAILED", err); process.exit(1); });
