"use strict";
/**
 * CONSOLIDATE MONEY LEDGER
 * ------------------------
 * Rebuilds `money_ledger`, the single reconciliation register, from the source
 * subledgers, so every rupee lives in one model instead of three overlapping ones
 * (Settlement Book / Gov-Tender / Corporate).
 *
 *   fy_book    : sb_txns (the FY bank statement) = the CASH SPINE. One row per
 *                 real bank line, CR = money in, DR = money out.
 *   corporate  : corporate_vendor_payments + corporate_receipts (operational).
 *   tender_sheet: gov_payment_lines is NOT inserted as its own money rows (the same
 *                 payments already sit in the bank statement); instead its TDS split
 *                 and trip detail are ENRICHED onto the matching bank rows.
 *
 * Idempotent: findOrCreate on the unique (tenant_id, source, source_ref).
 * Run with --fresh to wipe tenant rows and rebuild from scratch (needed after an
 * enrichment-logic change, since matches are consumed per run).
 *
 *   node src/consolidate-money.js --fresh
 */
require("./env");
const { sequelize, models } = require("./db");
const n = (v) => (v == null || v === "" ? 0 : Math.round(parseFloat(v) * 100) / 100);
const ML = models.money_ledger;

async function insert(rows) {
  for (const r of rows) {
    await ML.findOrCreate({ where: { tenant_id: 1, source: r.source, source_ref: r.source_ref }, defaults: r });
  }
}

(async () => {
  try {
    await sequelize.authenticate();
    const fresh = process.argv.includes("--fresh");
    if (fresh) { await ML.destroy({ where: { tenant_id: 1 } }); console.log("(cleared money_ledger)"); }

    // ---------- 1) Settlement Book (sb_txns) = FY bank statement ----------
    const sb = await models.sb_txns.findAll({ where: { tenant_id: 1 }, raw: true });
    const sbRows = sb.map((t) => {
      const isIn = t.crdr === "CR";
      return {
        tenant_id: 1, direction: isIn ? "in" : "out",
        entry_date: t.value_date, amount: n(t.amount),
        gross: isIn ? (n(t.invoice_amt) || null) : (n(t.agreed_amount) || null),
        invoice_no: t.invoice_no || null, invoice_source: t.invoice_no ? "zoho" : null,
        contract_ref: t.contract_no || null,
        party_name: isIn ? (t.customer_name || t.client_dept || null) : (t.vendor_name || null),
        vehicle_no: t.vehicle_no || null,
        tds_itds: isIn ? (n(t.ded_itds) || null) : (n(t.tds_payable) || null),
        tds_gst: isIn ? (n(t.ded_gst_tds) || null) : null,
        ded_penalty: n(t.ded_penalty) || null, ded_sd: n(t.ded_sd) || null,
        ded_cess: n(t.ded_cess) || null, ded_other: n(t.ded_other) || null,
        pay_nature: t.pay_nature || null,
        bank_ref: t.utr || t.txn_id || null, bank_matched: true,
        recon_status: t.recon_status || null,
        source: "fy_book", source_ref: "sb:" + t.id,
      };
    });
    await insert(sbRows);

    // ---------- 2) Corporate bookings: TRIP LEVEL ----------
    // The trip row carries the authoritative per-booking money: client_received
    // (IN) and vendor_paid (OUT). Booking one row per trip per direction captures
    // the whole picture once, and replaces ingesting the receipts / vendor-payment
    // subtables (which held only a fraction and would double-count). bank_matched
    // is honest here: true only when the trip has a real payment reference, so the
    // register shows exactly which bookings are reconciled to a statement.
    const trips = await models.corporate_trips.findAll({ where: { tenant_id: 1 }, raw: true });
    const tClientIds = [...new Set(trips.map((t) => t.client_id).filter(Boolean))];
    const custs = tClientIds.length ? await models.customers.findAll({ where: { tenant_id: 1, id: tClientIds }, raw: true }) : [];
    const custBy = Object.fromEntries(custs.map((c) => [c.id, c]));
    const tInvIds = [...new Set(trips.map((t) => t.invoice_id).filter(Boolean))];
    const tInvs = tInvIds.length ? await models.corporate_invoices.findAll({ where: { tenant_id: 1, id: tInvIds }, raw: true }) : [];
    const tInvBy = Object.fromEntries(tInvs.map((i) => [i.id, i]));
    const tripRows = [];
    for (const t of trips) {
      const inv = t.invoice_id ? tInvBy[t.invoice_id] : null;
      if (n(t.client_received) > 0) tripRows.push({
        tenant_id: 1, direction: "in", entry_date: t.client_payment_at || t.billed_at || t.trip_date,
        amount: n(t.client_received), gross: n(t.final_client_billing) || n(t.client_billing) || null,
        invoice_no: inv?.invoice_no || null, invoice_source: inv ? "own" : null, corporate_invoice_id: t.invoice_id || null,
        party_name: custBy[t.client_id]?.name || t.booker_name || null, customer_id: t.client_id || null,
        bank_ref: t.client_payment_ref || null, bank_matched: !!t.client_payment_ref,
        source: "corporate", source_ref: "trip-in:" + t.id,
      });
      if (n(t.vendor_paid) > 0) tripRows.push({
        tenant_id: 1, direction: "out", entry_date: t.payout_at || t.trip_date,
        amount: n(t.vendor_paid), gross: n(t.vendor_cost) || null,
        invoice_no: inv?.invoice_no || null, invoice_source: inv ? "own" : null, corporate_invoice_id: t.invoice_id || null,
        party_name: t.vendor_name || null, vendor_id: t.vendor_id || null, driver_id: t.driver_id || null,
        bank_ref: t.payout_ref || null, bank_matched: !!t.payout_ref,
        pay_nature: t.payout_party === "driver" ? "driver" : "contractor",
        source: "corporate", source_ref: "trip-out:" + t.id,
      });
    }
    await insert(tripRows);

    // ---------- 3) ENRICH: attach gov tender-sheet TDS split + trip detail onto
    //            the matching bank rows (contract + amount), so the register
    //            carries the 194C/GST breakdown without a second money row ----------
    const gpl = await models.gov_payment_lines.findAll({ where: { tenant_id: 1 }, raw: true });
    const key = (contract, amt) => `${String(contract || "").replace(/\s/g, "").toLowerCase()}|${Math.round(n(amt))}`;
    const govOut = new Map(); // key -> [gov lines]
    for (const g of gpl) {
      if (n(g.driver_payment) > 0) {
        const k = key(g.contract_ref, g.driver_payment);
        (govOut.get(k) || govOut.set(k, []).get(k)).push(g);
      }
    }
    const mlOut = await ML.findAll({ where: { tenant_id: 1, direction: "out" } });
    let enriched = 0, govTdsAttached = 0;
    for (const m of mlOut) {
      if (!m.contract_ref) continue;
      const bucket = govOut.get(key(m.contract_ref, m.amount));
      if (!bucket || !bucket.length) continue;
      const g = bucket.shift(); // consume one match
      let itds = n(g.tds_it), gst = n(g.tds_gst);
      // Imported sheet rows lump the vendor TDS into one column (tds_pay) and
      // leave the it/gst split null. Fall back to the total → 194C bucket so the
      // deduction is captured and the gross tie-out (gross = cash + tds) holds.
      if (!itds && !gst && n(g.tds_pay)) itds = n(g.tds_pay);
      await m.update({
        tds_itds: itds || m.tds_itds, tds_gst: gst || m.tds_gst,
        gross: n(g.agreement_amount) || m.gross,
        driver_id: g.driver_id || m.driver_id, vehicle_no: g.vehicle_no || m.vehicle_no,
        pay_kind: g.pay_kind || m.pay_kind, pay_month: g.pay_month || m.pay_month,
        ded_penalty: n(g.penalty) || m.ded_penalty, toll: n(g.toll) || m.toll, outstation: n(g.outstation_charges) || m.outstation,
        pay_period_from: g.pay_period_from || m.pay_period_from, pay_period_to: g.pay_period_to || m.pay_period_to,
        tds_section: (itds ? "194C" : m.tds_section), note: (m.note ? m.note + " · " : "") + "gov#" + g.id,
      });
      enriched++; govTdsAttached += itds + gst;
    }
    const govOutTotal = gpl.filter((g) => n(g.driver_payment) > 0).length;
    console.log(`\n=== gov TDS enrichment ===\n  matched ${enriched} of ${govOutTotal} gov vendor payments onto bank rows · Rs ${Math.round(govTdsAttached)} gov TDS attached`);

    // ---------- reconciliation report ----------
    const rpt = async (src) => {
      const [[r]] = await sequelize.query(`
        SELECT COUNT(*) AS n_rows,
          ROUND(SUM(CASE WHEN direction='in' THEN amount END),0)  money_in,
          ROUND(SUM(CASE WHEN direction='out' THEN amount END),0) money_out,
          ROUND(SUM(COALESCE(tds_itds,0)+COALESCE(tds_gst,0)),0)   tds_total
        FROM money_ledger WHERE tenant_id=1 ${src ? `AND source='${src}'` : ""}`);
      return r;
    };
    console.log("\n=== money_ledger: per source ===");
    for (const s of ["fy_book", "corporate", null]) {
      const r = await rpt(s);
      console.log((s || "TOTAL").padEnd(12), "rows", String(r.n_rows).padStart(6),
        "| in", String(r.money_in ?? 0).padStart(12), "| out", String(r.money_out ?? 0).padStart(12), "| tds", String(r.tds_total ?? 0).padStart(10));
    }
  } catch (e) { console.error("ERR", e.message, e.stack); process.exitCode = 1; }
  finally { await sequelize.close(); }
})();
