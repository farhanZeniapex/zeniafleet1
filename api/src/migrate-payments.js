"use strict";
/**
 * Driver-payout columns. Idempotent: safe on every deploy.
 *
 * The customer settlement already had a JSON `paymemt_response` to hold its
 * reference, so it needs no schema change. The driver side had only an amount,
 * an advance and terms: no record of whether the driver was actually paid, how,
 * or with what UTR. These columns close that gap, mirroring the customer side so
 * a payout is as auditable as a receipt.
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
  console.log("[migrate-payments] starting");

  await addColumnIfMissing("trip_bookings_offline", "driver_paid", { type: S.FLOAT, allowNull: false, defaultValue: 0 });
  await addColumnIfMissing("trip_bookings_offline", "driver_payout_mode", { type: S.STRING(20), allowNull: true });
  await addColumnIfMissing("trip_bookings_offline", "driver_payout_ref", { type: S.STRING(120), allowNull: true });
  await addColumnIfMissing("trip_bookings_offline", "driver_payout_at", { type: S.DATE, allowNull: true });
  await addColumnIfMissing("trip_bookings_offline", "driver_payout_by", { type: S.STRING(120), allowNull: true });
  // Full structured payout details (payer/UTR/gateway response) as JSON, the
  // same way the customer settlement keeps paymemt_response.
  await addColumnIfMissing("trip_bookings_offline", "driver_payout_response", { type: S.TEXT, allowNull: true });

  console.log("[migrate-payments] done");
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-payments] failed:", e.message); process.exit(1); });
