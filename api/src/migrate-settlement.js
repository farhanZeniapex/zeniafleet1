"use strict";
/**
 * Settlement Book: the FY bank statement as a workable ledger.
 *
 * Creates `sb_txns` (one row per bank transaction, imported from the
 * accountant's Excel book) with the invoice-connection, typed-deduction and
 * vendor-payout columns the Settlement Book screen works on. Data arrives via
 * POST /admin/v1/finance/sb/import (deploy/import-settlement-book.py), never
 * from seed: this is the real book, not demo rows.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-settlement] starting");

  const q = sequelize.getQueryInterface();
  const tables = await q.showAllTables();
  const has = tables.map((t) => (typeof t === "string" ? t : t.tableName));

  if (!has.includes("sb_txns")) {
    await models.sb_txns.sync();
    console.log("  + sb_txns created (with indexes)");
  } else {
    // additive columns on an existing install
    const desc = await q.describeTable("sb_txns");
    const S = sequelize.Sequelize;
    const want = {
      customer_name: { type: S.STRING(200), allowNull: true },
      contract_no: { type: S.STRING(80), allowNull: true },
      recon_status: { type: S.STRING(12), allowNull: true },
      query_note: { type: S.STRING(200), allowNull: true },
      pay_nature: { type: S.STRING(16), allowNull: true },
      utr: { type: S.STRING(60), allowNull: true },
      vendor_payment_id: { type: S.INTEGER, allowNull: true },
    };
    for (const [col, spec] of Object.entries(want)) {
      if (!desc[col]) { await q.addColumn("sb_txns", col, spec); console.log(`  + sb_txns.${col}`); }
    }
    console.log("  = sb_txns present");
  }

  console.log("[migrate-settlement] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-settlement] FAILED", err); process.exit(1); });
