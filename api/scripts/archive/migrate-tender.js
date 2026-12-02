"use strict";
/**
 * Tender-management schema, second wave: the columns the 24 Jul batch added.
 *
 * sequelize.sync() creates missing TABLES at boot but never adds a COLUMN to
 * an existing one, so without this the live API would boot happily and then
 * fail on the first insert that mentions tds_gst or billing_month.
 * Idempotent: every ALTER checks information_schema first.
 */
require("./env");
const { sequelize } = require("./db");

const WANT = {
  gov_payment_lines: [
    ["tds_gst", "DECIMAL(12,2) NULL"],
    ["tds_it", "DECIMAL(12,2) NULL"],
    ["penalty", "DECIMAL(12,2) NULL"],
    ["pay_kind", "VARCHAR(12) NULL"],
  ],
  gov_bills: [
    ["zoho_invoice_id", "INT NULL"],
    ["billing_month", "VARCHAR(20) NULL"],
    ["submitted_on", "DATE NULL"],
    ["query_note", "VARCHAR(240) NULL"],
    ["query_raised_on", "DATE NULL"],
    ["solved_on", "DATE NULL"],
    ["utr", "VARCHAR(40) NULL"],
    ["paid_amount", "DECIMAL(14,2) NULL"],
    ["bank_txn_id", "INT NULL"],
  ],
};

async function main() {
  await sequelize.authenticate();
  console.log("[migrate-tender] starting");
  let added = 0;
  for (const [table, cols] of Object.entries(WANT)) {
    const [existing] = await sequelize.query(
      `SELECT column_name c FROM information_schema.columns
       WHERE table_schema = DATABASE() AND table_name = :table`,
      { replacements: { table } }
    );
    const have = new Set(existing.map((r) => r.c || r.C));
    if (!have.size) { console.log(`  · ${table} does not exist yet: boot sync will create it complete`); continue; }
    for (const [col, ddl] of cols) {
      if (have.has(col)) continue;
      await sequelize.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${ddl}`);
      console.log(`  + ${table}.${col}`);
      added += 1;
    }
  }
  console.log(`[migrate-tender] done: ${added} column(s) added`);
  await sequelize.close();
}

main().catch((e) => { console.error("[migrate-tender] failed:", e.message); process.exit(1); });
