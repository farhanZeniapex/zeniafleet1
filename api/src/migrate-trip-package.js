"use strict";
/**
 * WHICH RENTAL PACKAGE, AND WHEN IT WAS BOOKED.
 *
 * A rental card carries two packages, 8h/80km and 12h/120km, and the trip
 * recorded neither. The desk could see "Rental · Innova" and had no way to
 * answer "which package did we sell them?", which is the first question on
 * every rental query and the difference between two very different fares.
 *
 * `booked_at` is separate from the reporting time on purpose: the doc asks for
 * BOTH ("Date and time both (Booking and Reporting time or Pickup time)"), and
 * they answer different questions: how much notice we got, versus when the
 * cab has to be there. Existing rows take their created_at, which is exactly
 * when the booking was made.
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
  console.log("[migrate-trip-package] starting");

  await addColumnIfMissing("corporate_trips", "rental_package", { type: S.STRING(40), allowNull: true });
  await addColumnIfMissing("corporate_trips", "booked_at", { type: S.DATE, allowNull: true });

  const [booked] = await sequelize.query(
    "UPDATE corporate_trips SET booked_at = created_at WHERE booked_at IS NULL"
  );
  if (booked?.affectedRows) console.log(`  ~ booking time backfilled from created_at for ${booked.affectedRows} trip(s)`);

  // Nothing guesses a package for existing rentals. Which one was sold is a
  // fact about the conversation, not something derivable from the fare: a
  // wrong package on an invoice is worse than a blank one.
  const [[gap]] = await sequelize.query(
    "SELECT COUNT(*) AS n FROM corporate_trips WHERE LOWER(COALESCE(service_type,'')) LIKE '%rent%' AND rental_package IS NULL"
  );
  if (Number(gap.n) > 0) {
    console.log(`  ! ${gap.n} existing rental trip(s) have no package recorded: set it on each from the booking screen`);
  }

  console.log("[migrate-trip-package] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-trip-package] FAILED", err); process.exit(1); });
