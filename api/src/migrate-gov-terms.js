"use strict";
/**
 * GOVERNMENT CONTRACT TERMS, EMD & PENALTIES (Phase 2).
 * Creates gov_contract_terms (penalty / SLA / deliverable / term / checklist
 * clauses) and adds tenure + EMD columns to gov_contracts. Additive, idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-gov-terms] starting");
  const q = sequelize.getQueryInterface();
  const S = sequelize.Sequelize;

  const tables = (await q.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tables.includes("gov_contract_terms")) { await models.gov_contract_terms.sync(); console.log("  + gov_contract_terms created"); }
  else console.log("  = gov_contract_terms present");

  const cols = await q.describeTable("gov_contracts").catch(() => ({}));
  const add = async (name, spec) => { if (!cols[name]) { await q.addColumn("gov_contracts", name, spec); console.log(`  + gov_contracts.${name}`); } };
  await add("term_years", { type: S.DECIMAL(4, 1), allowNull: true });
  await add("emd_amount", { type: S.DECIMAL(12, 2), allowNull: true });
  await add("emd_mode", { type: S.STRING(24), allowNull: true });
  await add("emd_paid_on", { type: S.DATEONLY, allowNull: true });
  await add("emd_refunded_on", { type: S.DATEONLY, allowNull: true });
  await add("emd_status", { type: S.STRING(16), allowNull: true });

  console.log("[migrate-gov-terms] done");
  await sequelize.close();
}
run().catch((e) => { console.error("[migrate-gov-terms] FAILED", e); process.exit(1); });
