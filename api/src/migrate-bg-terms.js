"use strict";
/**
 * A bank guarantee is money we have LOCKED UP, not just a number and a date.
 *
 * The register held the BG number, bank, amount and expiry. What the desk
 * actually asks about it is the rest: is it a BG or an FDR (and if an FDR,
 * which receipt number), what interest is that money earning while it sits
 * there, what the security was given FOR, and where the copy is. Those were
 * living in someone's memory and in a PDF filed against the contract.
 *
 * `bg_doc_id` points at that PDF rather than duplicating it: the copy stays
 * in the contract's document pack, which is where the department's auditor
 * expects to find it.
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
  console.log("[migrate-bg-terms] starting");

  await addColumnIfMissing("gov_bank_guarantees", "fdr_no", { type: S.STRING(48), allowNull: true });
  await addColumnIfMissing("gov_bank_guarantees", "interest_rate", { type: S.DECIMAL(5, 2), allowNull: true });
  await addColumnIfMissing("gov_bank_guarantees", "bg_for", { type: S.STRING(160), allowNull: true });
  await addColumnIfMissing("gov_bank_guarantees", "branch", { type: S.STRING(120), allowNull: true });
  await addColumnIfMissing("gov_bank_guarantees", "claim_last_date", { type: S.DATEONLY, allowNull: true });
  await addColumnIfMissing("gov_bank_guarantees", "bg_doc_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("gov_bank_guarantees", "notes", { type: S.STRING(255), allowNull: true });

  // Where a BG/FDR copy is already filed on a contract, point any security
  // recorded for that contract at it. Nothing is created from a document alone
  //: a PDF is evidence of a guarantee, not a record of its terms, and
  // inventing an amount or an expiry from a filename would be fabrication.
  const [rows] = await sequelize.query(`
    SELECT g.id AS bg_id, d.id AS doc_id
      FROM gov_bank_guarantees g
      JOIN documents d
        ON d.owner_type = 'gov_contract'
       AND d.owner_id = g.contract_id
       AND UPPER(CONCAT(COALESCE(d.slot,''),' ',d.original_name)) REGEXP 'BANK GUARANTEE|BG |FDR'
     WHERE g.bg_doc_id IS NULL
  `);
  for (const r of rows) {
    await sequelize.query("UPDATE gov_bank_guarantees SET bg_doc_id = ? WHERE id = ? AND bg_doc_id IS NULL",
      { replacements: [r.doc_id, r.bg_id] });
  }
  if (rows.length) console.log(`  ~ BG copy linked for ${rows.length} security records`);

  const [[counts]] = await sequelize.query(`
    SELECT (SELECT COUNT(*) FROM gov_bank_guarantees) AS lodged,
           (SELECT COUNT(*) FROM documents
             WHERE owner_type='gov_contract'
               AND UPPER(CONCAT(COALESCE(slot,''),' ',original_name)) REGEXP 'BANK GUARANTEE|BG |FDR') AS copies
  `);
  console.log(`  · ${counts.lodged} security record(s) on file · ${counts.copies} BG/FDR copy document(s) uploaded`);
  if (Number(counts.lodged) === 0 && Number(counts.copies) > 0) {
    console.log("  ! copies exist but nothing is recorded: lodge each one from its contract so the register can track expiry");
  }

  console.log("[migrate-bg-terms] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-bg-terms] FAILED", err); process.exit(1); });
