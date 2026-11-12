"use strict";
/**
 * FIX: split the client-withheld TDS on receipts
 * ----------------------------------------------
 * The FY bank import parked the buyer-withheld TDS as a single unsplit figure in
 * sb_txns.imported_tds and left ded_itds / ded_gst_tds empty. That TDS is real
 * money: the income-tax slice is recoverable via 26AS, the GST slice via the GST
 * cash ledger. This splits it into the two statutory heads by the observed rate,
 * WITHOUT inventing anything:
 *
 *   ~4% of invoice  -> the standard govt deduction = 2% income-tax (194C) + 2%
 *                      GST-TDS (Sec 51). Split 50/50.
 *   ~2% of invoice  -> a single head. Booked to income-tax (194C), the near
 *                      universal govt deduction and the 26AS-recoverable one,
 *                      and flagged 'query' so it can be confirmed.
 *   anything else   -> left untouched, flagged 'query' for manual review.
 *
 * Reversible + idempotent: only ever fills rows still fully unsplit
 * (imported_tds>0, ded_itds=0, ded_gst_tds=0). imported_tds is never changed.
 * Rows it splits are stamped ded_note 'auto-split 2+2' / 'auto-single-194C' so a
 * reversal can target exactly them.
 *
 *   node src/fix-tds-split.js            # report only (dry run)
 *   node src/fix-tds-split.js --apply    # write the split
 */
require("./env");
const { sequelize, models } = require("./db");
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

(async () => {
  const apply = process.argv.includes("--apply");
  try {
    await sequelize.authenticate();
    const rows = await models.sb_txns.findAll({
      where: {
        tenant_id: 1, crdr: "CR",
        imported_tds: { [sequelize.Sequelize.Op.gt]: 0 },
      },
      raw: true,
    });
    const unsplit = rows.filter((t) => !Number(t.ded_itds) && !Number(t.ded_gst_tds));

    const plan = { std: [], single: [], outlier: [] };
    for (const t of unsplit) {
      const inv = Number(t.invoice_amt) || 0;
      const tds = r2(t.imported_tds);
      const pct = inv > 0 ? (100 * tds) / inv : null;
      if (pct !== null && pct >= 3.4 && pct <= 5.0) plan.std.push(t);
      else if (pct !== null && pct >= 1.5 && pct <= 2.5) plan.single.push(t);
      else plan.outlier.push(t);
    }
    const sum = (a) => Math.round(a.reduce((s, t) => s + Number(t.imported_tds), 0));
    console.log("unsplit receipts:", unsplit.length, "· total imported_tds Rs", sum(unsplit));
    console.log("  std 2+2  :", String(plan.std.length).padStart(4), "rows · Rs", sum(plan.std), "→ ded_itds + ded_gst_tds (half each)");
    console.log("  single 2%:", String(plan.single.length).padStart(4), "rows · Rs", sum(plan.single), "→ ded_itds (194C), flag query");
    console.log("  outlier  :", String(plan.outlier.length).padStart(4), "rows · Rs", sum(plan.outlier), "→ left as-is, flag query");

    if (!apply) { console.log("\n(dry run: pass --apply to write)"); await sequelize.close(); return; }

    let n = 0;
    for (const t of plan.std) {
      const tds = r2(t.imported_tds);
      const it = r2(tds / 2);
      await models.sb_txns.update(
        { ded_itds: it, ded_gst_tds: r2(tds - it), tds_pct: 2, ded_note: appendNote(t.ded_note, "auto-split 2+2") },
        { where: { id: t.id } });
      n++;
    }
    for (const t of plan.single) {
      await models.sb_txns.update(
        { ded_itds: r2(t.imported_tds), tds_pct: 2, recon_status: t.recon_status || "query",
          query_note: appendNote(t.query_note, "TDS ~2%: booked to 194C, confirm head"),
          ded_note: appendNote(t.ded_note, "auto-single-194C") },
        { where: { id: t.id } });
      n++;
    }
    for (const t of plan.outlier) {
      await models.sb_txns.update(
        { recon_status: t.recon_status || "query",
          query_note: appendNote(t.query_note, "TDS rate non-standard: review split") },
        { where: { id: t.id } });
      n++;
    }
    console.log(`\napplied to ${n} rows.`);

    // verify: client-withheld TDS now visible on the CR side
    const [[chk]] = await sequelize.query(
      `SELECT ROUND(SUM(COALESCE(ded_itds,0))) itds, ROUND(SUM(COALESCE(ded_gst_tds,0))) gst_tds
       FROM sb_txns WHERE tenant_id=1 AND crdr='CR'`);
    console.log("CR-side TDS now booked:  194C Rs", chk.itds, "· GST-TDS Rs", chk.gst_tds);
  } catch (e) { console.error("ERR", e.message, e.stack); process.exitCode = 1; }
  finally { await sequelize.close(); }

  function appendNote(existing, add) {
    const s = (existing || "").trim();
    return (s ? s + " · " : "") + add;
  }
})();
