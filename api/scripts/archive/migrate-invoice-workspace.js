"use strict";
/**
 * INVOICE WORKSPACE (one invoice engine for corporate and government billing).
 *
 * corporate_invoices was already the statutory invoice (numbering, GST split,
 * lock, Zoho push) but only for corporate trips. These additive columns let the
 * same document carry a government contract invoice or a hand-written one:
 *   corporate_invoices: segment, source, gov_contract_id, contract_ref,
 *                       period_from, period_to, advance_adjusted, sent_at, sent_to
 *   corporate_receipts: gov_contract_id   (an advance or receipt for one contract)
 *   gov_invoices:       document_id       (the government money line <-> its invoice)
 * Additive and idempotent: nothing is changed or removed.
 */
require("./env");
const { sequelize } = require("./db");

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-invoice-workspace] starting");
  const q = sequelize.getQueryInterface();
  const S = sequelize.Sequelize;
  const addAll = async (table, specs) => {
    const cols = await q.describeTable(table).catch(() => null);
    if (!cols) { console.log(`  ! ${table} missing, skipped`); return; }
    for (const [name, spec] of specs) {
      if (cols[name]) continue;
      await q.addColumn(table, name, spec);
      console.log(`  + ${table}.${name}`);
    }
  };
  await addAll("corporate_invoices", [
    ["segment", { type: S.STRING(16), allowNull: true }],
    ["source", { type: S.STRING(16), allowNull: true }],
    ["gov_contract_id", { type: S.INTEGER, allowNull: true }],
    ["contract_ref", { type: S.STRING(80), allowNull: true }],
    ["period_from", { type: S.DATEONLY, allowNull: true }],
    ["period_to", { type: S.DATEONLY, allowNull: true }],
    ["advance_adjusted", { type: S.FLOAT, allowNull: false, defaultValue: 0 }],
    ["sent_at", { type: S.DATE, allowNull: true }],
    ["sent_to", { type: S.STRING(200), allowNull: true }],
  ]);
  // "vehicle-month" and similar units did not fit the trip-era 12-character column
  const lineCols = await q.describeTable("corporate_invoice_lines").catch(() => null);
  const unitLen = lineCols?.unit ? Number(String(lineCols.unit.type).match(/\((\d+)\)/)?.[1] || 0) : 0;
  if (lineCols?.unit && unitLen && unitLen < 24) {
    await q.changeColumn("corporate_invoice_lines", "unit", { type: S.STRING(24), allowNull: true });
    console.log(`  ~ corporate_invoice_lines.unit widened ${unitLen} -> 24`);
  }
  await addAll("corporate_receipts", [["gov_contract_id", { type: S.INTEGER, allowNull: true }]]);
  await addAll("gov_invoices", [["document_id", { type: S.INTEGER, allowNull: true }]]);
  const idx = async (table, fields, name) => {
    const have = await q.showIndex(table).catch(() => []);
    if (have.some((i) => i.name === name)) return;
    await q.addIndex(table, fields, { name });
    console.log(`  + index ${name}`);
  };
  await idx("corporate_invoices", ["gov_contract_id"], "ix_corp_inv_gov_contract");
  await idx("corporate_receipts", ["gov_contract_id"], "ix_corp_rcpt_gov_contract");
  await idx("gov_invoices", ["document_id"], "ix_gov_inv_document");
  console.log("[migrate-invoice-workspace] done");
  await sequelize.close();
}
run().catch((e) => { console.error("[migrate-invoice-workspace] FAILED", e); process.exit(1); });
