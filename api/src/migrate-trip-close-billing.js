"use strict";
/**
 * CLOSING A TRIP, PAYING FOR IT, AND BILLING IT: the columns that were missing.
 *
 * Everything here answers a question the desk already asks out loud:
 *
 *   garage_km        the cab leaves the garage before the guest sees it and
 *                    comes back after. The driver's odometer photos cover the
 *                    guest's part only, so the running we actually paid for was
 *                    nowhere on the trip.
 *   start/end_address a pair of coordinates is not a place. The office reads
 *                    "22.3072, 73.1812" and still has to open Maps.
 *   payout_party     a vendor-supplied driver can be paid three ways: pay the
 *                    vendor, pay the driver directly, or hold it to be billed:
 *                    and which one it is was a fact kept in somebody's head.
 *   payout_*         the driver's rate was typed by hand at allotment. The
 *                    client side has been priced by an engine since day one;
 *                    the cost side deserves the same working shown.
 *   paid_by_*        somebody physically pays the toll: often the driver or an
 *                    employee out of pocket. That is a reimbursement owed to a
 *                    person, and it had no record at all.
 *   proof_doc_id     "payment screenshot" was a button that toggled a boolean.
 *                    No file was ever uploaded. This points at the real one.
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

const RATE_COLS = {
  rate_per_km: { type: S.FLOAT, allowNull: true },
  min_km_day: { type: S.INTEGER, allowNull: true },
  driver_allowance: { type: S.FLOAT, allowNull: true },
  night_charge: { type: S.FLOAT, allowNull: true },
};

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-trip-close-billing] starting");

  // ---- the trip itself ----
  await addColumnIfMissing("corporate_trips", "garage_km", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("corporate_trips", "start_address", { type: S.STRING(255), allowNull: true });
  await addColumnIfMissing("corporate_trips", "end_address", { type: S.STRING(255), allowNull: true });
  await addColumnIfMissing("corporate_trips", "payout_party", { type: S.STRING(16), allowNull: true });
  await addColumnIfMissing("corporate_trips", "vendor_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("corporate_trips", "vendor_bill_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("corporate_trips", "payout_rate_per_km", { type: S.FLOAT, allowNull: true });
  await addColumnIfMissing("corporate_trips", "payout_min_km", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("corporate_trips", "payout_allowance", { type: S.FLOAT, allowNull: true });
  await addColumnIfMissing("corporate_trips", "payout_night", { type: S.FLOAT, allowNull: true });
  await addColumnIfMissing("corporate_trips", "payout_snapshot", { type: S.TEXT, allowNull: true });

  // ---- who actually paid, and what proves it ----
  await addColumnIfMissing("corporate_trip_payments", "paid_by_party", { type: S.STRING(16), allowNull: true });
  await addColumnIfMissing("corporate_trip_payments", "paid_by_name", { type: S.STRING(120), allowNull: true });
  await addColumnIfMissing("corporate_trip_payments", "proof_doc_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("corporate_trip_payments", "vendor_bill_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("corporate_trip_payments", "reimbursed_at", { type: S.DATE, allowNull: true });
  await addColumnIfMissing("corporate_trip_payments", "reimburse_ref", { type: S.STRING(60), allowNull: true });

  // ---- the payout rate lives on whoever supplies the cab ----
  for (const [col, spec] of Object.entries(RATE_COLS)) {
    await addColumnIfMissing("vendors", col, spec);
    await addColumnIfMissing("drivers", col, spec);
  }

  // ---- one bill over many trips ----
  await models_sync();

  // ---- backfill, only where it is unambiguous ----
  // vendor_name has always been free text. Link it to the master ONLY when
  // exactly one vendor carries that name: two "Shah Travels" rows mean the
  // operator picks, not us.
  const [linked] = await sequelize.query(`
    UPDATE corporate_trips t
      JOIN (SELECT LOWER(TRIM(name)) nm, MIN(id) id, COUNT(*) n FROM vendors GROUP BY LOWER(TRIM(name)) HAVING n = 1) v
        ON LOWER(TRIM(t.vendor_name)) = v.nm
       SET t.vendor_id = v.id
     WHERE t.vendor_id IS NULL AND t.vendor_name IS NOT NULL AND TRIM(t.vendor_name) <> ''
  `);
  if (linked?.affectedRows) console.log(`  ~ ${linked.affectedRows} trip(s) linked to a vendor in the master`);

  // "Own fleet" is our own driver; anything else named is a vendor's cab.
  const [party] = await sequelize.query(`
    UPDATE corporate_trips
       SET payout_party = CASE
             WHEN vendor_name IS NULL OR TRIM(vendor_name) = '' OR LOWER(vendor_name) = 'own fleet' THEN 'driver'
             ELSE 'vendor' END
     WHERE payout_party IS NULL
  `);
  if (party?.affectedRows) console.log(`  ~ payout party set on ${party.affectedRows} trip(s)`);

  // Every payment already on file was made by the company: that is what the
  // rows meant when they were written, so say so rather than leaving it blank.
  const [payer] = await sequelize.query(
    "UPDATE corporate_trip_payments SET paid_by_party = 'company' WHERE paid_by_party IS NULL"
  );
  if (payer?.affectedRows) console.log(`  ~ ${payer.affectedRows} existing payment(s) marked paid by the company`);

  // Nothing invents a payout rate. A rate typed into a form once is not a
  // contracted ₹/km, and a wrong one would silently mis-pay every future trip.
  const [[novend]] = await sequelize.query(
    "SELECT COUNT(*) n FROM vendors WHERE (rate_per_km IS NULL OR rate_per_km = 0) AND vendor_type = 'cab_supplier' AND status = 1"
  );
  if (Number(novend.n) > 0) {
    console.log(`  ! ${novend.n} cab-supplier vendor(s) have no ₹/km on file: set it on the vendor to auto-calculate their payout`);
  }

  console.log("[migrate-trip-close-billing] done");
  await sequelize.close();
}

/** The vendor-bill table, created from the model so the two never drift. */
async function models_sync() {
  const { models } = require("./db");
  await models.corporate_vendor_bills.sync();
  // added after the table shipped: a vendor billing in two states is two bills
  await addColumnIfMissing("corporate_vendor_bills", "state", { type: S.STRING(60), allowNull: true });
  await addColumnIfMissing("corporate_vendor_bills", "vendor_city", { type: S.STRING(80), allowNull: true });
  console.log("  = corporate_vendor_bills ready");
}

run().catch((err) => { console.error("[migrate-trip-close-billing] FAILED", err); process.exit(1); });
