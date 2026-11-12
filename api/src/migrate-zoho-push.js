"use strict";
/**
 * Track the Zoho push on each invoice: the linked Zoho invoice id, the push
 * status (not_configured | disabled | pushed | error | ...) and when. The Zoho
 * document NUMBER continues to live in the existing `zoho_ref`. Idempotent.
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
  await addColumnIfMissing("corporate_invoices", "zoho_invoice_id", { type: S.STRING(40), allowNull: true });
  await addColumnIfMissing("corporate_invoices", "zoho_push_status", { type: S.STRING(16), allowNull: true });
  await addColumnIfMissing("corporate_invoices", "zoho_pushed_at", { type: S.DATE, allowNull: true });
  console.log("[migrate-zoho-push] done");
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-zoho-push] failed:", e.message); process.exit(1); });
