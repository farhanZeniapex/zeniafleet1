"use strict";
/**
 * ONE INVOICE ENGINE for every client: corporate trips, government contracts,
 * and hand-written invoices.
 *
 * The statutory document is corporate_invoices (+ lines, + receipts): one
 * numbering series (services/invoice-no), one GST treatment, one lock, one
 * ledger posting, one Zoho push. Corporate trip invoicing already raised it
 * from completed trips (routes/corporate.js). This engine raises the same
 * document from free lines (a month's vehicle hire on a government contract,
 * an advance bill, a one-off charge), keeps it as a DRAFT until it is issued,
 * and keeps the government money spine (gov_cycles / gov_invoices) in step:
 * issuing a contract invoice books its cycle line with the buyer's 2% IT-TDS +
 * 2% GST-TDS on the taxable value, and every payment recorded against the
 * invoice updates that line's received amount.
 *
 * Money rules (same as the corporate desk):
 *   total        = taxable + GST, rounded to the rupee (round_off kept)
 *   amount_paid  = cash received + TDS the client withheld + advance applied
 *   balance      = total - amount_paid
 *   advances     = corporate_receipts kind "advance"; applied through receipts
 */
const { Op } = require("sequelize");
const { models, sequelize } = require("../db");
const invoiceNo = require("./invoice-no");
const ledger = require("./ledger");
const zohoPush = require("./zoho-push");

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const sc = (tenantId, where = {}) => (tenantId == null ? where : { ...where, tenant_id: tenantId });
const today = () => new Date().toISOString().slice(0, 10);
const norm = (s) => String(s || "").trim().toLowerCase();

/** The buyer's withholding on a government invoice: % of the taxable value (never on GST). */
const GOV_IT_TDS_PCT = 2;   // Income-tax 194C
const GOV_GST_TDS_PCT = 2;  // GST Sec 51 (1% CGST + 1% SGST, or 2% IGST)

/**
 * Price a document from its lines. Each line carries its own GST rate (0 for
 * exempt reimbursements). The split follows the place of supply: same state as
 * the supplier = CGST + SGST, otherwise IGST. Reverse charge = no tax on our paper.
 */
/**
 * QA-2026-11 P1-11: the GST rate a line gets when it does not name one. It used
 * to be 0, which produced zero-GST tax invoices to registered clients that then
 * landed in GSTR-1 at 0%. Now: the client's own rate, else the company's rate,
 * else 5% (passenger transport). An explicit 0 on a line is still honoured
 * (toll / parking reimbursements are billed at 0%).
 */
function defaultGstPct(tenant, client) {
  const pick = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return pick(client?.gst_pct) ?? pick(tenant?.gst_pct) ?? 5;
}
const pctMissing = (v) => v === undefined || v === null || v === "";

function priceDoc({ tenant, client, placeOfSupply, lines, docType }) {
  const rcm = !!client?.rcm;
  const noTax = rcm || docType === "bill_of_supply";
  const fallbackPct = defaultGstPct(tenant, client);
  const pos = placeOfSupply || client?.home_state || client?.state || null;
  const intra = !pos || !tenant?.state || norm(pos) === norm(tenant.state);
  const priced = (lines || []).map((l) => {
    const qty = l.qty === "" || l.qty == null ? null : Number(l.qty);
    const rate = l.rate === "" || l.rate == null ? null : Number(l.rate);
    const amount = r2(qty != null && rate != null && Number.isFinite(qty * rate) ? qty * rate : l.amount);
    const pct = noTax ? 0 : Math.max(0, pctMissing(l.gst_pct) ? fallbackPct : (Number(l.gst_pct) || 0));
    return {
      description: String(l.description || "").trim().slice(0, 500),
      sac: String(l.sac || tenant?.hsn_sac || "9966").slice(0, 16),
      qty, unit: l.unit ? String(l.unit).slice(0, 16) : null, rate,
      amount, gst_pct: pct, tax: r2((amount * pct) / 100),
    };
  });
  const subtotal = r2(priced.reduce((s, l) => s + l.amount, 0));
  const tax = r2(priced.reduce((s, l) => s + l.tax, 0));
  let cgst = 0, sgst = 0, igst = 0;
  if (tax > 0) { if (intra) { cgst = r2(tax / 2); sgst = r2(tax - cgst); } else igst = tax; }
  const raw = subtotal + tax;
  const total = Math.round(raw);
  return {
    lines: priced, subtotal, gst: tax, cgst, sgst, igst, rcm: rcm ? 1 : 0,
    round_off: r2(total - raw), total, place_of_supply: pos, intra,
  };
}

/**
 * What notes have done to each invoice: credit notes lower what it can still
 * collect, debit notes raise it. Map of parent id -> (credits - debits).
 */
async function noteNetFor(tenantId, parentIds) {
  const out = new Map();
  const ids = [...new Set((parentIds || []).filter(Boolean))];
  if (!ids.length) return out;
  const notes = await models.corporate_invoices.findAll({
    where: sc(tenantId, { parent_invoice_id: ids, doc_type: ["credit_note", "debit_note"], status: { [Op.ne]: "cancelled" } }),
    attributes: ["parent_invoice_id", "doc_type", "total"],
  });
  for (const n of notes) {
    const sign = n.doc_type === "credit_note" ? 1 : -1;
    out.set(n.parent_invoice_id, r2((out.get(n.parent_invoice_id) || 0) + sign * (n.total || 0)));
  }
  return out;
}

const balanceOf = (inv, noteNet = 0) => Math.max(0, r2((inv.total || 0) - (inv.amount_paid || 0) - (noteNet || 0)));

/** What the desk sees: draft / unpaid / partially paid / overdue / paid / cancelled / proforma. */
function displayStatus(inv, on = today(), noteNet = 0) {
  if (inv.status === "draft") return "draft";
  if (inv.status === "cancelled") return "cancelled";
  if (inv.doc_type === "proforma" || inv.status === "proforma") return "proforma";
  if (["credit_note", "debit_note"].includes(inv.doc_type)) return inv.doc_type;
  if (balanceOf(inv, noteNet) <= 0.01) return "paid";
  if (inv.due_date && String(inv.due_date) < on) return "overdue";
  return (inv.amount_paid || 0) > 0 ? "partially_paid" : "unpaid";
}

const isOpenDoc = (inv) => !["proforma", "credit_note", "debit_note"].includes(inv.doc_type || "tax_invoice")
  && !["cancelled", "draft", "proforma"].includes(inv.status);

/** Advance a client (or one government contract) still has parked with us. */
async function advanceBalance(tenantId, clientId, { govContractId } = {}) {
  const where = sc(tenantId, { client_id: clientId, ...(govContractId ? { gov_contract_id: govContractId } : {}) });
  const recs = await models.corporate_receipts.findAll({ where, attributes: ["kind", "amount", "advance_applied"] });
  const inn = recs.filter((r) => r.kind === "advance").reduce((s, r) => s + (r.amount || 0), 0);
  const used = recs.filter((r) => r.kind === "receipt").reduce((s, r) => s + (r.advance_applied || 0), 0);
  return r2(inn - used);
}

const isTrue = (v) => v === true || v === 1 || v === "1" || v === "true";
/** QA-2026-11 (gov): "Nov 2026" and "November 2026" are one cycle; null when unreadable. */
function govLabel(raw) {
  if (!raw) return null;
  try {
    const { normaliseMonthLabel } = require("./gov-contract-reports").cycleHelpers || {};
    return (normaliseMonthLabel && normaliseMonthLabel(raw)) || String(raw).trim();
  } catch { return String(raw).trim(); }
}
/** The existing cycle for a document's period: normalised label first, then the raw one (older rows). */
async function govCycleFor(tenantId, contractId, rawLabel, { transaction } = {}) {
  const label = govLabel(rawLabel);
  if (!label) return { label: null, cycle: null };
  const labels = [...new Set([label, String(rawLabel).trim()])];
  const cycle = await models.gov_cycles.findOne({ where: sc(tenantId, { contract_id: contractId, month_label: labels }), order: [["id", "ASC"]], transaction });
  return { label, cycle };
}
/**
 * QA-2026-11 (gov): mirror gov.js POST /contracts/:id/invoice. A contract
 * invoice needs a gross above zero, and a cycle that already carries a live
 * invoice takes a second one only when the caller says so (allow_second).
 * Throws a 400 with the reason; returns nothing when the document may book.
 */
async function assertGovLineAllowed(tenantId, doc, { allowSecond = false, transaction } = {}) {
  if (!doc.gov_contract_id || doc.doc_type === "proforma") return;
  if (!(Number(doc.total) > 0)) { const e = new Error("A contract invoice needs an amount above zero"); e.status = 400; throw e; }
  const already = await models.gov_invoices.findOne({ where: sc(tenantId, { document_id: doc.id }), transaction });
  if (already) return; // this document already has its line
  const { label, cycle } = await govCycleFor(tenantId, doc.gov_contract_id, doc.period_label, { transaction });
  if (!cycle) return;
  const existing = await models.gov_invoices.findOne({
    where: sc(tenantId, { cycle_id: cycle.id, status: { [Op.ne]: "cancelled" } }), order: [["id", "ASC"]], transaction,
  });
  if (existing && !isTrue(allowSecond)) {
    const e = new Error(`${label} already has invoice ${existing.invoice_no || "#" + existing.id} on this contract. Tick "second invoice for this month" to add another to the same cycle.`);
    e.status = 400; e.code = "SECOND_INVOICE"; throw e;
  }
}

/**
 * Keep the government money spine in step with an issued contract invoice:
 * one gov_invoices line per document, booked under the cycle of its period,
 * with the buyer's TDS on the taxable value and the cash received so far.
 */
async function syncGovLine(tenantId, doc, { transaction, allowSecond = false } = {}) {
  if (!doc.gov_contract_id || doc.status === "draft" || doc.doc_type === "proforma") return null;
  const c = await models.gov_contracts.findOne({ where: sc(tenantId, { id: doc.gov_contract_id }), transaction });
  if (!c) return null;
  let line = await models.gov_invoices.findOne({ where: sc(tenantId, { document_id: doc.id }), transaction });
  const receipts = await models.corporate_receipts.findAll({
    where: sc(tenantId, { invoice_id: doc.id, kind: "receipt" }), transaction,
  });
  // money the department has actually paid on this invoice: cash now plus any
  // advance it paid earlier that was adjusted here (its TDS is not cash to us)
  const cash = r2(receipts.reduce((s, r) => s + (r.amount || 0) + (r.advance_applied || 0), 0));
  const lastOn = receipts.map((r) => r.received_at).filter(Boolean).sort().pop() || null;
  const cancelled = doc.status === "cancelled";
  if (!line) {
    if (cancelled) return null;
    await assertGovLineAllowed(tenantId, doc, { allowSecond, transaction });
    const found = await govCycleFor(tenantId, c.id, doc.period_label, { transaction });
    const label = found.label;
    let cycle = found.cycle;
    if (!cycle) {
      cycle = await models.gov_cycles.create({
        tenant_id: tenantId, contract_id: c.id, month_label: label,
        period_from: doc.period_from || null, period_to: doc.period_to || null,
        cycle_day: c.cycle_day || null, status: "invoiced", source: "invoice",
      }, { transaction });
    }
    // IT-TDS (194C) is on everything payable except GST; GST-TDS (Sec 51) only
    // on the taxable supply, so a toll reimbursement billed at 0% is left out
    const taxable = r2(doc.subtotal);
    const docLines = await models.corporate_invoice_lines.findAll({ where: sc(tenantId, { invoice_id: doc.id }), attributes: ["amount", "gst_pct"], transaction });
    const supplyBase = r2(docLines.filter((l) => Number(l.gst_pct) > 0).reduce((s, l) => s + Number(l.amount || 0), 0));
    const itTds = r2((taxable * GOV_IT_TDS_PCT) / 100);
    const gstTds = (doc.gst || 0) > 0 ? r2((supplyBase * GOV_GST_TDS_PCT) / 100) : 0;
    line = await models.gov_invoices.create({
      tenant_id: tenantId, contract_id: c.id, cycle_id: cycle.id, document_id: doc.id,
      invoice_no: doc.invoice_no, invoice_date: doc.invoice_date,
      gross: r2(doc.total), it_tds: itTds, gst_tds: gstTds, net: r2(doc.total - itTds - gstTds),
      received: 0, status: "raised", source: "invoice", source_ref: `doc-${doc.id}`,
    }, { transaction });
  }
  const net = r2((line.gross || 0) - (line.it_tds || 0) - (line.gst_tds || 0) - (line.other_ded || 0));
  await line.update({
    invoice_no: doc.invoice_no, invoice_date: doc.invoice_date,
    received: cash, received_on: lastOn,
    status: cancelled ? "cancelled" : cash >= net - 1 ? "received" : cash > 0 ? "part" : "raised",
  }, { transaction });
  return line;
}

/**
 * Issue a draft: allot the number, re-price, apply any advance, post the
 * ledger, book the government line, try Zoho. Returns the fresh document.
 */
async function issueDraft({ req, doc, applyAdvance = 0, allowSecond = false }) {
  const tenantId = req.tenantId;
  const tenant = await models.tenants.findByPk(tenantId);
  const client = await models.customers.findOne({ where: sc(tenantId, { id: doc.client_id }) });
  if (!client) { const e = new Error("The client on this invoice no longer exists"); e.status = 400; throw e; }
  const lines = await models.corporate_invoice_lines.findAll({ where: sc(tenantId, { invoice_id: doc.id }), order: [["id", "ASC"]] });
  if (!lines.length) { const e = new Error("Add at least one line before issuing"); e.status = 400; throw e; }
  const priced = priceDoc({ tenant, client, placeOfSupply: doc.place_of_supply, lines: lines.map((l) => l.toJSON()), docType: doc.doc_type });
  if (priced.total <= 0) { const e = new Error("The invoice total is zero"); e.status = 400; throw e; }
  // QA-2026-11 P1-11: a tax invoice to a GST-registered client with no GST on it
  // is wrong on paper and in GSTR-1, unless the client pays under reverse charge.
  const docType = doc.doc_type || "tax_invoice";
  if (docType === "tax_invoice" && String(client.gstin || "").trim() && !client.rcm && priced.gst <= 0) {
    const e = new Error(`${client.name} is GST registered (${client.gstin}): a tax invoice to them needs GST on its lines. Set the GST rate, or mark the client as reverse charge (RCM) if they pay the tax.`);
    e.status = 400; throw e;
  }
  const adv = r2(applyAdvance);
  if (adv > 0) {
    const avail = await advanceBalance(tenantId, client.id, { govContractId: doc.gov_contract_id || undefined });
    if (adv > avail + 0.01) { const e = new Error(`Only ₹${avail.toLocaleString("en-IN")} of advance is available to adjust`); e.status = 400; throw e; }
    if (adv > priced.total + 0.01) { const e = new Error("The advance adjusted cannot be more than the invoice total"); e.status = 400; throw e; }
  }
  // checked before the number is allotted, so a refusal does not burn a number
  await assertGovLineAllowed(tenantId, { ...doc.toJSON(), total: priced.total }, { allowSecond });
  const invDate = doc.invoice_date || today();
  const no = await invoiceNo.nextDocNo(tenantId, doc.doc_type || "tax_invoice", new Date(invDate));
  const actor = req.admin?.name || req.admin?.email || null;

  const result = await sequelize.transaction(async (t) => {
    // QA-2026-11: two clicks on Issue must not issue twice: re-read under a row lock
    const fresh = await models.corporate_invoices.findOne({ where: sc(tenantId, { id: doc.id }), transaction: t, lock: t.LOCK.UPDATE });
    if (!fresh || fresh.status !== "draft") { const e = new Error("This invoice has already been issued"); e.status = 409; throw e; }
    await doc.update({
      invoice_no: no.invoice_no, invoice_date: invDate,
      subtotal: priced.subtotal, gst: priced.gst, cgst: priced.cgst, sgst: priced.sgst, igst: priced.igst,
      rcm: priced.rcm, round_off: priced.round_off, total: priced.total,
      place_of_supply: priced.place_of_supply,
      supplier_gstin: tenant?.gstin || doc.supplier_gstin || null,
      status: doc.doc_type === "proforma" ? "proforma" : "issued",
      issued_at: new Date(), locked: 1, locked_at: new Date(), locked_by: actor,
      advance_adjusted: adv, updated_at: new Date(),
    }, { transaction: t });
    // the stored lines carry the priced tax (the rate may have changed in the draft)
    for (let i = 0; i < lines.length; i++) {
      await lines[i].update({ amount: priced.lines[i].amount, tax: priced.lines[i].tax, gst_pct: priced.lines[i].gst_pct }, { transaction: t });
    }
    let receipt = null;
    if (adv > 0 && doc.doc_type !== "proforma") {
      receipt = await models.corporate_receipts.create({
        tenant_id: tenantId, client_id: client.id, invoice_id: doc.id, kind: "receipt",
        amount: 0, tds_amount: 0, advance_applied: adv, gov_contract_id: doc.gov_contract_id || null,
        mode: "advance", reference: `ADV-ADJ ${no.invoice_no}`, received_at: invDate,
        note: "Advance adjusted on issue", recorded_by: actor,
      }, { transaction: t });
      await doc.update({ amount_paid: adv, status: adv >= priced.total - 0.01 ? "paid" : "partially_paid" }, { transaction: t });
    }
    await syncGovLine(tenantId, doc, { transaction: t, allowSecond });
    return { receipt };
  });

  if (doc.doc_type !== "proforma") {
    try {
      const fresh = await models.corporate_invoice_lines.findAll({ where: { invoice_id: doc.id } });
      await ledger.postInvoiceIssued(tenantId, doc, fresh, actor);
      if (result.receipt) await ledger.postReceipt(tenantId, result.receipt, actor);
    } catch (e) { console.warn("[ledger] invoice posting failed:", e.message); }
    if (zohoPush.pushable(doc)) {
      try {
        const zlines = await models.corporate_invoice_lines.findAll({ where: { invoice_id: doc.id } });
        const zr = await zohoPush.pushInvoice(doc, zlines, client);
        const zpatch = { zoho_push_status: zr.status };
        if (zr.pushed) { zpatch.zoho_ref = zr.zoho_number; zpatch.zoho_invoice_id = zr.zoho_invoice_id; zpatch.zoho_pushed_at = new Date(); }
        await doc.update(zpatch);
      } catch (e) { console.warn("[zoho] push failed:", e.message); }
    }
  }
  return doc;
}

/**
 * Record money against an issued invoice: cash (with UTR), TDS the client
 * withheld, and/or advance applied. Refuses anything beyond the balance.
 */
async function recordPayment({ req, doc, body }) {
  const tenantId = req.tenantId;
  if (!isOpenDoc(doc)) { const e = new Error("Payments are recorded against issued invoices"); e.status = 400; throw e; }
  const cash = r2(body.amount), tds = r2(body.tds_amount), adv = r2(body.advance_applied);
  const settled = r2(cash + tds + adv);
  if (settled <= 0) { const e = new Error("Enter the amount received, the TDS withheld or an advance to adjust"); e.status = 400; throw e; }
  if (cash < 0 || tds < 0 || adv < 0) { const e = new Error("Amounts cannot be negative"); e.status = 400; throw e; }
  if (cash > 0 && !String(body.reference || "").trim()) { const e = new Error("UTR / cheque / reference number is required for money received"); e.status = 400; throw e; }
  const net = (await noteNetFor(tenantId, [doc.id])).get(doc.id) || 0;
  const due = balanceOf(doc, net);
  if (settled > due + 0.01) { const e = new Error(`That settles ₹${settled.toLocaleString("en-IN")} but only ₹${due.toLocaleString("en-IN")} is due`); e.status = 400; throw e; }
  if (adv > 0) {
    const avail = await advanceBalance(tenantId, doc.client_id, { govContractId: doc.gov_contract_id || undefined });
    if (adv > avail + 0.01) { const e = new Error(`Only ₹${avail.toLocaleString("en-IN")} of advance is available`); e.status = 400; throw e; }
  }
  const actor = req.admin?.name || req.admin?.email || null;
  const receipt = await sequelize.transaction(async (t) => {
    // QA-2026-11 rule 7: re-check the balance on the locked row, so two receipts
    // posted at the same moment cannot both pass the check made above
    const locked = await models.corporate_invoices.findOne({ where: sc(tenantId, { id: doc.id }), transaction: t, lock: t.LOCK.UPDATE });
    if (!locked) { const e = new Error("Invoice not found"); e.status = 404; throw e; }
    const dueNow = balanceOf(locked, net);
    if (settled > dueNow + 0.01) { const e = new Error(`That settles ₹${settled.toLocaleString("en-IN")} but only ₹${dueNow.toLocaleString("en-IN")} is due`); e.status = 400; throw e; }
    doc.amount_paid = locked.amount_paid;
    doc.advance_adjusted = locked.advance_adjusted;
    const rc = await models.corporate_receipts.create({
      tenant_id: tenantId, client_id: doc.client_id, invoice_id: doc.id, kind: "receipt",
      amount: cash, tds_amount: tds, advance_applied: adv, gov_contract_id: doc.gov_contract_id || null,
      mode: body.mode || (cash > 0 ? "bank" : adv > 0 ? "advance" : null),
      reference: String(body.reference || "").trim() || null,
      received_at: body.received_at || today(), note: body.note ? String(body.note).slice(0, 255) : null,
      recorded_by: actor,
    }, { transaction: t });
    const paid = r2((doc.amount_paid || 0) + settled);
    await doc.update({
      amount_paid: paid, advance_adjusted: r2((doc.advance_adjusted || 0) + adv),
      status: paid >= (doc.total || 0) - net - 0.01 ? "paid" : "partially_paid", updated_at: new Date(),
    }, { transaction: t });
    await syncGovLine(tenantId, doc, { transaction: t });
    return rc;
  });
  ledger.postReceipt(tenantId, receipt, actor).catch((e) => console.warn("[ledger] receipt failed:", e.message));
  return receipt;
}

module.exports = {
  r2, sc, today, priceDoc, defaultGstPct, noteNetFor, balanceOf, displayStatus, isOpenDoc, advanceBalance,
  syncGovLine, issueDraft, recordPayment, assertGovLineAllowed, govLabel, GOV_IT_TDS_PCT, GOV_GST_TDS_PCT,
};
