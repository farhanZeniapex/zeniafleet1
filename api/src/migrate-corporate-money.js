"use strict";
/**
 * Corporate trip money: both legs, on the record.
 *
 * A corporate trip had `client_billing` (what we charge) and `vendor_paid`
 * (what went out to the driver), but nothing said whether the CLIENT had
 * actually paid us, and the payout knew its UTR without knowing HOW it was
 * paid. Those are the two questions the desk asks about every trip, so both
 * now have columns and a ledger row rather than living in someone's memory.
 *
 * `corporate_trip_payments` holds one row per movement in either direction:
 * 'in' from the client, 'out' to the driver/vendor: because a corporate
 * booking is routinely part-paid, and a single amount column cannot say
 * "₹5,000 by NEFT on the 3rd, ₹3,000 by UPI on the 9th".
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
  console.log("[migrate-corporate-money] starting");

  // ---- client receipt leg (money IN) ----
  await addColumnIfMissing("corporate_trips", "client_received", { type: S.FLOAT, allowNull: false, defaultValue: 0 });
  await addColumnIfMissing("corporate_trips", "client_payment_mode", { type: S.STRING(30), allowNull: true });
  await addColumnIfMissing("corporate_trips", "client_payment_ref", { type: S.STRING(120), allowNull: true });
  await addColumnIfMissing("corporate_trips", "client_payment_at", { type: S.DATE, allowNull: true });

  // ---- driver payout leg (money OUT): the "how" the UTR never carried ----
  await addColumnIfMissing("corporate_trips", "payout_mode", { type: S.STRING(30), allowNull: true });
  await addColumnIfMissing("corporate_trips", "payout_by", { type: S.STRING(120), allowNull: true });

  // ---- auto-pricing trail: which card cell priced it, and the working ----
  // Without these, "why is this ₹4,200?" is unanswerable the moment the rate
  // card is renegotiated: the card moves on and the trip keeps a bare number.
  await addColumnIfMissing("corporate_trips", "rate_card_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("corporate_trips", "pricing_snapshot", { type: S.TEXT, allowNull: true });
  await addColumnIfMissing("corporate_trips", "bill_no", { type: S.STRING(40), allowNull: true });
  await addColumnIfMissing("corporate_trips", "billed_at", { type: S.DATE, allowNull: true });

  // ---- the ledger both legs write to ----
  const tables = await q.showAllTables();
  const has = tables.map((t) => (typeof t === "string" ? t : t.tableName));
  if (!has.includes("corporate_trip_payments")) {
    await q.createTable("corporate_trip_payments", {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: S.INTEGER, allowNull: false, defaultValue: 1 },
      corporate_trip_id: { type: S.INTEGER, allowNull: false },
      direction: { type: S.STRING(4), allowNull: false }, // in = from client, out = to driver
      amount: { type: S.FLOAT, allowNull: false },
      mode: { type: S.STRING(30), allowNull: true },      // NEFT | UPI | Cash | Cheque | Card | Adjustment
      reference: { type: S.STRING(120), allowNull: true },// UTR / cheque no / txn id
      paid_at: { type: S.DATE, allowNull: true },
      recorded_by: { type: S.STRING(120), allowNull: true },
      note: { type: S.TEXT, allowNull: true },
      created_at: { type: S.DATE, allowNull: false, defaultValue: S.NOW },
      updated_at: { type: S.DATE, allowNull: false, defaultValue: S.NOW },
    });
    await q.addIndex("corporate_trip_payments", ["corporate_trip_id"]);
    console.log("  + corporate_trip_payments");
  }

  // Backfill: payouts already recorded before the ledger existed become their
  // own 'out' rows, so the ledger is the whole truth rather than the truth
  // since Tuesday.
  const [existing] = await sequelize.query("SELECT COUNT(*) AS n FROM corporate_trip_payments WHERE direction='out'");
  if (Number(existing?.[0]?.n || 0) === 0) {
    const [rows] = await sequelize.query(
      "SELECT id, tenant_id, vendor_paid, payout_ref, payout_at FROM corporate_trips WHERE vendor_paid > 0"
    );
    for (const r of rows) {
      await sequelize.query(
        `INSERT INTO corporate_trip_payments
           (tenant_id, corporate_trip_id, direction, amount, mode, reference, paid_at, note, created_at, updated_at)
         VALUES (?, ?, 'out', ?, NULL, ?, ?, 'backfilled from trip payout', NOW(), NOW())`,
        { replacements: [r.tenant_id || 1, r.id, r.vendor_paid, r.payout_ref || null, r.payout_at || null] }
      );
    }
    if (rows.length) console.log(`  ~ backfilled ${rows.length} payout rows into the ledger`);
  }

  console.log("[migrate-corporate-money] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-corporate-money] FAILED", err); process.exit(1); });
