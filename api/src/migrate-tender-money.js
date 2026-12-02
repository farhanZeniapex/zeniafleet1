"use strict";
/**
 * The two questions the tender ledger could not answer.
 *
 * 1. "WHEN did we pay him?": the sheet records what was paid and the bank
 *    knows the date, but the line itself carried no payout date, so a line
 *    that had not yet been matched to a statement showed money moving with no
 *    date attached. `driver_paid_on` is the operator's own answer; where the
 *    bank has already been matched, the backfill copies the statement's date
 *    rather than asking for it again.
 *
 * 2. "WHOSE money is this?": a payout made before the department pays us is
 *    our own money at risk, and one made after is simply passing the client's
 *    money along. Those are different facts about the business and the sheet
 *    never separated them. `pay_month` / `pay_period_*` record WHICH cycle the
 *    payout covers, which is the other half of the question: the same ₹52,000
 *    means something different for June than for a month billed and unpaid.
 *
 * `gov_contract_vendors` gains the agreed amount and a pointer to the signed
 * agreement, because "agreed" is a term of that document, not a number the
 * accountant should be retyping onto every line.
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
  console.log("[migrate-tender-money] starting");

  // ---- when the vendor was actually paid, and for which cycle ----
  await addColumnIfMissing("gov_payment_lines", "driver_paid_on", { type: S.DATEONLY, allowNull: true });
  await addColumnIfMissing("gov_payment_lines", "pay_period_from", { type: S.DATEONLY, allowNull: true });
  await addColumnIfMissing("gov_payment_lines", "pay_period_to", { type: S.DATEONLY, allowNull: true });
  await addColumnIfMissing("gov_payment_lines", "pay_month", { type: S.STRING(20), allowNull: true });

  // ---- the agreement's own terms, on the stint the agreement covers ----
  await addColumnIfMissing("gov_contract_vendors", "agreed_amount", { type: S.DECIMAL(12, 2), allowNull: true });
  await addColumnIfMissing("gov_contract_vendors", "agreement_doc_id", { type: S.INTEGER, allowNull: true });

  // Backfill the payout date from the bank statement the line is already
  // matched to. This invents nothing: an unmatched line stays blank, which is
  // the honest answer until someone types it or the match is made.
  const [dated] = await sequelize.query(`
    UPDATE gov_payment_lines l
      JOIN bank_payouts p ON p.id = l.payout_id
       SET l.driver_paid_on = p.pay_date
     WHERE l.payout_id IS NOT NULL AND l.driver_paid_on IS NULL AND p.pay_date IS NOT NULL
  `);
  if (dated?.affectedRows) console.log(`  ~ payout date copied from the bank for ${dated.affectedRows} lines`);

  // The cycle a payout covers is not derivable: a payment made in July can be
  // for June. Where the line has nothing else to go on, label it by the date it
  // was paid so the exposure view can group, and mark it as inferred by leaving
  // pay_period_from/to null for the operator to correct.
  const [labelled] = await sequelize.query(`
    UPDATE gov_payment_lines
       SET pay_month = DATE_FORMAT(COALESCE(driver_paid_on, payment_received_on, invoice_date), '%b %Y')
     WHERE pay_month IS NULL
       AND COALESCE(driver_paid_on, payment_received_on, invoice_date) IS NOT NULL
  `);
  if (labelled?.affectedRows) console.log(`  ~ cycle label inferred for ${labelled.affectedRows} lines (from the payout / receipt / invoice date)`);

  // A stint whose agreed amount is unambiguous in the ledger takes it: every
  // line for that vendor+vehicle agreeing on one figure IS the agreed amount.
  // Where the ledger disagrees with itself, the stint stays blank: that is a
  // question for the agreement, not something to average.
  const [stints] = await sequelize.query(`
    SELECT cv.id, cv.contract_id, cv.name, cv.vehicle_no,
           COUNT(DISTINCT l.agreement_amount) AS variants,
           MIN(l.agreement_amount) AS amount
      FROM gov_contract_vendors cv
      JOIN gov_payment_lines l
        ON l.contract_id = cv.contract_id
       AND UPPER(REPLACE(REPLACE(COALESCE(l.vehicle_no,''),'-',''),' ','')) =
           UPPER(REPLACE(REPLACE(COALESCE(cv.vehicle_no,''),'-',''),' ',''))
       AND l.agreement_amount IS NOT NULL AND l.agreement_amount > 0
     WHERE cv.agreed_amount IS NULL AND COALESCE(cv.vehicle_no,'') <> ''
     GROUP BY cv.id, cv.contract_id, cv.name, cv.vehicle_no
    HAVING COUNT(DISTINCT l.agreement_amount) = 1
  `);
  for (const s of stints) {
    await sequelize.query("UPDATE gov_contract_vendors SET agreed_amount = ? WHERE id = ?", { replacements: [s.amount, s.id] });
  }
  if (stints.length) console.log(`  ~ agreed amount taken from the ledger for ${stints.length} stints (single consistent figure only)`);

  // Point each stint at its signed agreement, matched on the cab in the slot:
  // the same rule the vendor record uses. A filename alone is never enough:
  // "Nileshbhai…agreement.pdf" is filed against four different vendors' cabs.
  const [docs] = await sequelize.query(`
    SELECT d.id AS doc_id, d.owner_id AS contract_id, d.slot
      FROM documents d
     WHERE d.owner_type = 'gov_contract'
       AND UPPER(CONCAT(COALESCE(d.slot,''),' ',d.original_name)) LIKE '%AGREEMENT%'
  `);
  const [allStints] = await sequelize.query(
    "SELECT id, contract_id, vehicle_no FROM gov_contract_vendors WHERE agreement_doc_id IS NULL AND COALESCE(vehicle_no,'') <> ''"
  );
  const plain = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  let linked = 0;
  for (const st of allStints) {
    const reg = plain(st.vehicle_no);
    if (reg.length < 6) continue;
    const hit = docs.find((d) => Number(d.contract_id) === Number(st.contract_id) && plain(d.slot).includes(reg));
    if (!hit) continue;
    await sequelize.query("UPDATE gov_contract_vendors SET agreement_doc_id = ? WHERE id = ?", { replacements: [hit.doc_id, st.id] });
    linked++;
  }
  if (linked) console.log(`  ~ signed agreement linked to ${linked} stints (matched on the cab in the slot)`);

  console.log("[migrate-tender-money] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-tender-money] FAILED", err); process.exit(1); });
