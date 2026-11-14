"use strict";
/**
 * GOVERNMENT MONEY SPINE (Phase 1).
 *
 * Collapses the flat `gov_payment_lines` sheet (one row carrying both the client
 * invoice AND the vendor payout, name-only linked) into a reconciled spine:
 *
 *     gov_cycles   one per contract per month (line_group)
 *       -> gov_invoices   MONEY IN:  gross, IT-TDS, GST-TDS, net, received
 *       -> gov_payouts    MONEY OUT: tranches drawn against the invoice, 1% TDS
 *
 * A `line_group` in the sheet already means "one cycle": a row with an invoice,
 * plus continuation rows that are extra payout tranches. We keep every real link
 * (contract_id, driver_id, vehicle_id) and stamp provenance (source_ref = the
 * gov_payment_lines id) so the import is idempotent and auditable. The flat sheet
 * is NOT deleted - it stays as the read-only import archive.
 *
 * Idempotent - safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
const n = (v) => (v == null || v === "" ? null : Math.round(parseFloat(v) * 100) / 100);

async function ensureTable(name) {
  const tables = (await sequelize.getQueryInterface().showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tables.includes(name)) { await models[name].sync(); console.log(`  + ${name} created`); }
  else console.log(`  = ${name} present`);
}

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-gov-money-spine] starting");
  await ensureTable("gov_cycles");
  await ensureTable("gov_invoices");
  await ensureTable("gov_payouts");

  const rows = await models.gov_payment_lines.findAll({
    where: {}, order: [["contract_id", "ASC"], ["line_group", "ASC"], ["id", "ASC"]], raw: true,
  });

  // group by (tenant, contract, line_group); a null line_group becomes its own
  // group keyed by -id so re-runs stay idempotent.
  const groups = new Map();
  for (const r of rows) {
    if (!r.contract_id) continue;
    const grp = r.line_group != null ? r.line_group : -r.id;
    const key = `${r.tenant_id}|${r.contract_id}|${grp}`;
    if (!groups.has(key)) groups.set(key, { tenant_id: r.tenant_id, contract_id: r.contract_id, grp, rows: [] });
    groups.get(key).rows.push(r);
  }

  // QA-2026-11b: the old workbook had a second tab repeating contracts already in
  // the first tab; importing both doubled their money. For a contract found in
  // more than one tab of a file, only the tab with the most lines is used.
  const tabCount = new Map();
  for (const r of rows) {
    if (!r.contract_id) continue;
    const k = `${r.tenant_id}|${r.contract_id}|${r.source_file || ""}`;
    if (!tabCount.has(k)) tabCount.set(k, new Map());
    const m = tabCount.get(k); const sh = r.source_sheet || "";
    m.set(sh, (m.get(sh) || 0) + 1);
  }
  const mainTab = new Map();
  for (const [k, m] of tabCount) mainTab.set(k, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  let skippedTabs = 0;

  let nCycles = 0, nInv = 0, nPay = 0;
  for (const g of groups.values()) {
    const first = g.rows[0];
    if ((first.source_sheet || "") !== mainTab.get(`${g.tenant_id}|${g.contract_id}|${first.source_file || ""}`)) { skippedTabs++; continue; }
    // representative row for cycle period / label
    const label = g.rows.find((r) => r.pay_month)?.pay_month || null;
    const pf = g.rows.find((r) => r.pay_period_from)?.pay_period_from || null;
    const pt = g.rows.find((r) => r.pay_period_to)?.pay_period_to || null;

    // QA-2026-11: the gov repair merged duplicate (contract, month) cycles. If any
    // line of this group already landed on a cycle (as an invoice or a payout),
    // reuse that cycle so a re-run never resurrects the merged-away empty ones.
    const refs = g.rows.map((r) => String(r.id));
    const landed = (await models.gov_invoices.findOne({ where: { tenant_id: g.tenant_id, source: "migrated", source_ref: refs }, attributes: ["cycle_id"], raw: true }))
      || (await models.gov_payouts.findOne({ where: { tenant_id: g.tenant_id, source: "migrated", source_ref: refs }, attributes: ["cycle_id"], raw: true }));
    const existingCycle = landed && landed.cycle_id ? await models.gov_cycles.findByPk(landed.cycle_id) : null;
    const [cycle, cCreated] = existingCycle ? [existingCycle, false] : await models.gov_cycles.findOrCreate({
      where: { tenant_id: g.tenant_id, contract_id: g.contract_id, source_group: g.grp },
      defaults: {
        tenant_id: g.tenant_id, contract_id: g.contract_id, source_group: g.grp,
        period_from: pf, period_to: pt, month_label: label, source: "migrated", status: "closed",
      },
    });
    if (cCreated) nCycles++;

    // invoices: any row that carries invoice data
    const invRows = g.rows.filter((r) => (r.invoice_no && r.invoice_no !== "") || n(r.invoice_amount) || n(r.payment_received));
    let primaryInvoiceId = null;
    for (const r of invRows) {
      const gross = n(r.invoice_amount);
      const tds = n(r.tds_deduction);
      const recd = n(r.payment_received);
      const [inv, iCreated] = await models.gov_invoices.findOrCreate({
        where: { tenant_id: g.tenant_id, source: "migrated", source_ref: String(r.id) },
        defaults: {
          tenant_id: g.tenant_id, contract_id: g.contract_id, cycle_id: cycle.id,
          invoice_no: r.invoice_no || null, invoice_date: r.invoice_date || null,
          gross, it_tds: n(r.tds_it) || tds, gst_tds: n(r.tds_gst),
          other_ded: (gross != null && tds != null && recd != null && gross - tds - recd > 1) ? Math.round((gross - tds - recd) * 100) / 100 : null,
          net: gross != null && tds != null ? Math.round((gross - tds) * 100) / 100 : null,
          received: recd, received_on: r.payment_received_on || null,
          zoho_invoice_id: r.zoho_invoice_id || null,
          status: recd ? (gross && recd >= gross - (tds || 0) - 1 ? "received" : "part") : "raised",
          source: "migrated", source_ref: String(r.id),
        },
      });
      if (iCreated) nInv++;
      if (primaryInvoiceId == null) primaryInvoiceId = inv.id;
    }

    // payouts: any row that paid a driver/vendor
    const payRows = g.rows.filter((r) => n(r.driver_payment));
    for (const r of payRows) {
      const amt = n(r.driver_payment);
      const tds = n(r.tds_pay);
      const [, pCreated] = await models.gov_payouts.findOrCreate({
        where: { tenant_id: g.tenant_id, source: "migrated", source_ref: String(r.id) },
        defaults: {
          tenant_id: g.tenant_id, contract_id: g.contract_id, cycle_id: cycle.id, invoice_id: primaryInvoiceId,
          vendor_id: null, driver_id: r.driver_id || null, vehicle_id: r.vehicle_id || null,
          party_name: r.driver_name || null,
          pay_type: String(r.pay_kind || "").toLowerCase() === "advance" ? "salary_advance" : "core",
          amount: amt, tds_pct: (tds && amt) ? Math.round((tds / amt) * 10000) / 100 : 1,
          tds_amount: tds, net_paid: amt != null ? Math.round((amt - (tds || 0)) * 100) / 100 : null,
          paid_on: r.driver_paid_on || null, utr: null,
          note: n(r.penalty) ? `penalty Rs ${n(r.penalty)}` : null,
          source: "migrated", source_ref: String(r.id),
        },
      });
      if (pCreated) nPay++;
    }
  }

  console.log(`  ~ built ${nCycles} cycles, ${nInv} invoices, ${nPay} payouts from gov_payment_lines`);
  if (skippedTabs) console.log(`  ! skipped ${skippedTabs} line group(s) from a repeated tab (see repair/qa-2026-11-gov-second-tab.js)`);
  console.log("[migrate-gov-money-spine] done");
  await sequelize.close();
}
run().catch((e) => { console.error("[migrate-gov-money-spine] FAILED", e); process.exit(1); });
