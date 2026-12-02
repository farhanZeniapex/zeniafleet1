"use strict";
/**
 * A TRIP CAN BE FOUR DAYS LONG.
 *
 * The booking form asked for one date and one reporting time, so a cab sent to
 * Udaipur on Monday and back on Thursday was recorded, and priced, as a
 * single day. That is not a display problem, it is money: an outstation
 * contract sells a MINIMUM KM PER DAY and a DRIVER ALLOWANCE PER DAY, and the
 * driver sleeps away from home on the nights between. Billing four days as one
 * hands the client three days of running for nothing.
 *
 * Existing rows get an end date equal to their start date: which is what they
 * always meant: so nothing already booked or billed changes value.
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
  console.log("[migrate-trip-multiday] starting");

  await addColumnIfMissing("corporate_trips", "trip_end_date", { type: S.DATEONLY, allowNull: true });
  await addColumnIfMissing("corporate_trips", "trip_end_time", { type: S.TIME, allowNull: true });

  // Every trip on file was a same-day trip: that is what one date meant.
  const [same] = await sequelize.query(
    "UPDATE corporate_trips SET trip_end_date = trip_date WHERE trip_end_date IS NULL AND trip_date IS NOT NULL"
  );
  if (same?.affectedRows) console.log(`  ~ ${same.affectedRows} existing trip(s) marked same-day (end date = start date)`);

  const [[open]] = await sequelize.query(
    "SELECT COUNT(*) n FROM corporate_trips WHERE trip_date IS NULL"
  );
  if (Number(open.n) > 0) console.log(`  ! ${open.n} trip(s) have no date at all: they price as one day until one is set`);

  console.log("[migrate-trip-multiday] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-trip-multiday] FAILED", err); process.exit(1); });
