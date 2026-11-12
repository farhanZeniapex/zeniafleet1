"use strict";
/**
 * FIX: create the 3 missing contracts and attach the 120 orphan payment lines.
 *
 * The tender sheet booked 120 lines against a plain ref instead of a GEM contract:
 *   HALOL     19 lines  -> Dy.Director General (cust 104), city Halol   (GEM)
 *   AMBAJI    19 lines  -> Dy.Director General (cust 104), city Ambaji  (GEM)
 *   Alphagrep 82 lines  -> Alphagrep Securities Pvt Ltd (cust 107)      (private)
 *
 * Creates a gov_contract per ref (billed/received summed from its lines) and sets
 * contract_id on the lines. gemc_no is left as the ref itself (not a fabricated
 * GEM number), so these 3 are obviously identifiable and reversible.
 *   Reverse = UPDATE gov_payment_lines SET contract_id=NULL WHERE contract_id IN (new ids);
 *             DELETE FROM gov_contracts WHERE gemc_no IN ('HALOL','AMBAJI','Alphagrep').
 * Idempotent: skips a ref whose contract already exists.
 *
 *   node src/fix-orphan-contracts.js --apply
 */
require("./env");
const { sequelize, models } = require("./db");

const REFS = [
  { ref: "HALOL", customer_id: 104, city: "Halol" },
  { ref: "AMBAJI", customer_id: 104, city: "Ambaji" },
  { ref: "Alphagrep", customer_id: 107, city: null },
];

(async () => {
  const apply = process.argv.includes("--apply");
  try {
    await sequelize.authenticate();
    for (const r of REFS) {
      const [[agg]] = await sequelize.query(
        `SELECT COUNT(*) n, ROUND(SUM(invoice_amount)) billed, ROUND(SUM(payment_received)) received,
                MIN(invoice_date) first_inv, MAX(invoice_date) last_inv
         FROM gov_payment_lines WHERE tenant_id=1 AND contract_ref=:ref AND contract_id IS NULL`,
        { replacements: { ref: r.ref } });
      if (!agg.n) { console.log(`${r.ref}: no orphan lines, skip`); continue; }

      let c = await models.gov_contracts.findOne({ where: { tenant_id: 1, gemc_no: r.ref } });
      if (!c && !apply) {
        console.log(`${r.ref}: WOULD create contract (cust ${r.customer_id}, city ${r.city}) · billed ${agg.billed} · received ${agg.received} · wire ${agg.n} lines`);
        continue;
      }
      if (!c) {
        const ended = agg.last_inv && String(agg.last_inv) < "2025-06-01";
        c = await models.gov_contracts.create({
          tenant_id: 1, gemc_no: r.ref, customer_id: r.customer_id, city: r.city,
          billed_amount: agg.billed || 0, received_amount: agg.received || 0,
          start_date: agg.first_inv || null, end_date: agg.last_inv || null,
          status: ended ? "Ended" : "Running",
          vehicle_spec: null, monthly_rate: 0,
        });
        console.log(`${r.ref}: created contract #${c.id} (cust ${r.customer_id}) · billed ${agg.billed} · received ${agg.received}`);
      } else {
        console.log(`${r.ref}: contract #${c.id} already exists`);
      }
      const [res] = await sequelize.query(
        `UPDATE gov_payment_lines SET contract_id=:id WHERE tenant_id=1 AND contract_ref=:ref AND contract_id IS NULL`,
        { replacements: { id: c.id, ref: r.ref } });
      console.log(`   wired ${res.affectedRows} lines to contract #${c.id}`);
    }
    if (!apply) console.log("\n(dry run: pass --apply; note: without --apply nothing is created either)");

    const [[chk]] = await sequelize.query(
      `SELECT SUM(contract_id IS NULL) still_orphan, COUNT(*) total FROM gov_payment_lines WHERE tenant_id=1`);
    console.log(`\npayment lines still orphan: ${chk.still_orphan} of ${chk.total}`);
  } catch (e) { console.error("ERR", e.message, e.stack); process.exitCode = 1; }
  finally { await sequelize.close(); }
})();
