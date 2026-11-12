"use strict";
/**
 * ZENIA FINANCE: the posting engine (F1).
 *
 * One rule the whole ERP stands on: money enters the system ONLY as a balanced
 * journal entry, and every line carries the fleet dimensions (client, driver,
 * vehicle, vendor, trip, state, service). Statements and 250 reports are then
 * queries, not features.
 *
 * Idempotency: (tenant, source_type, source_id) is unique. Posting the same
 * business event twice is a no-op, which makes `rebuild()`: replaying all of
 * history: safe to run any number of times.
 */
const { models, sequelize } = require("../db");
const { Op } = require("sequelize");

// ---- transport chart of accounts (system rows; rename ok, delete never) ----
const COA = [
  // assets
  ["1100", "Bank", "asset", "bank"],
  ["1150", "Cash", "asset", "cash"],
  ["1200", "Accounts Receivable", "asset", "receivable"],
  ["1250", "TDS Receivable (194C)", "asset", "tds"], // clients deduct at source; recoverable via 26AS
  ["1300", "Driver Advances", "asset", "advance"],
  ["1400", "GST Input Credit (ITC)", "asset", "gst"],
  ["1500", "Vehicles", "asset", "fixed"],
  ["1600", "FASTag / Fuel Card Balance", "asset", "prepaid"],
  // liabilities
  ["2100", "Accounts Payable", "liability", "payable"],
  ["2200", "GST Output Payable", "liability", "gst"],
  ["2300", "TDS Payable", "liability", "tds"],
  ["2400", "Customer Advances", "liability", "advance"],
  // equity
  ["3100", "Opening Balance Equity", "equity", "opening"],
  ["3200", "Retained Earnings", "equity", "retained"],
  // income
  ["4100", "Trip Revenue", "income", "revenue"],
  ["4200", "Other Income", "income", "revenue"],
  ["4900", "Round Off", "income", "revenue"], // the ± paise that make a bill a whole rupee
  // expenses
  ["5100", "Vendor Trip Cost", "expense", "fleet_cost"],
  ["5150", "Driver Trip Earnings", "expense", "fleet_cost"],
  ["5300", "Fuel", "expense", "fleet_cost"],
  ["5310", "Tyres", "expense", "fleet_cost"],
  ["5320", "Maintenance & Repairs", "expense", "fleet_cost"],
  ["5330", "Insurance", "expense", "fleet_cost"],
  ["5340", "Toll / FASTag", "expense", "fleet_cost"],
  ["5350", "Permits & Fitness", "expense", "fleet_cost"],
  ["5400", "Salaries", "expense", "admin"],
  ["5500", "Office & Admin", "expense", "admin"],
  ["5600", "Marketing & Ads", "expense", "admin"],
  ["5700", "Bank Charges", "expense", "admin"],
  ["5800", "Depreciation", "expense", "admin"],
];

async function ensureCoA(tenantId) {
  const have = new Set((await models.fin_accounts.findAll({
    where: { tenant_id: tenantId }, attributes: ["code"],
  })).map((a) => a.code));
  for (const [code, name, type, grp] of COA) {
    if (!have.has(code)) {
      await models.fin_accounts.create({ tenant_id: tenantId, code, name, type, grp, is_system: 1 });
    }
  }
}

/** Cash arrives to 1150, everything traceable to 1100. */
const settlementAccount = (mode) => (/cash/i.test(String(mode || "")) ? "1150" : "1100");

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Post one balanced entry. Returns the journal row, or null when the same
 * (source_type, source_id) already posted: never a duplicate, never a
 * one-sided entry.
 */
async function post(tenantId, { date, narration, source_type, source_id, posted_by, lines }) {
  const clean = (lines || []).map((l) => ({ ...l, debit: r2(l.debit), credit: r2(l.credit) }))
    .filter((l) => l.debit > 0 || l.credit > 0);
  if (!clean.length) return null;
  const dr = r2(clean.reduce((s, l) => s + l.debit, 0));
  const cr = r2(clean.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(dr - cr) > 0.01) throw new Error(`Unbalanced entry ${source_type}:${source_id}: Dr ${dr} vs Cr ${cr}`);

  const dupe = await models.fin_journals.findOne({
    where: { tenant_id: tenantId, source_type, source_id: String(source_id) },
  });
  if (dupe) return null;

  const jrn = await models.fin_journals.create({
    tenant_id: tenantId, date: date || new Date().toISOString().slice(0, 10),
    narration: (narration || "").slice(0, 255), source_type, source_id: String(source_id),
    total: dr, posted_by: posted_by || "system",
  });
  await jrn.update({ jrn_no: "JV-" + String(jrn.id).padStart(6, "0") });
  await models.fin_journal_lines.bulkCreate(clean.map((l) => ({
    tenant_id: tenantId, journal_id: jrn.id, account_code: l.account,
    debit: l.debit, credit: l.credit, memo: (l.memo || "").slice(0, 255) || null,
    client_id: l.client_id || null, vendor_id: l.vendor_id || null,
    driver_id: l.driver_id || null, vehicle_id: l.vehicle_id || null,
    contract_id: l.contract_id || null, trip_id: l.trip_id || null,
    branch: l.branch || null, state: l.state || null, service_type: l.service_type || null,
  })));
  return jrn;
}

// ---- posting rules for the events the platform already produces ----

const dims = (trip) => ({
  client_id: trip.client_id || null, driver_id: trip.driver_id || null,
  trip_id: trip.id, state: trip.state || null, service_type: trip.service_type || null,
});

/** Trip billed: Dr AR (total+GST) · Cr Revenue · Cr GST Output. */
async function postTripBilled(tenantId, trip, postedBy) {
  const total = Number(trip.final_client_billing ?? trip.client_billing) || 0;
  if (total <= 0) return null;
  const gst = r2(total * ((Number(trip.gst_pct) || 0) / 100));
  const d = dims(trip);
  return post(tenantId, {
    // dOf, not toString().slice(0, 10): a Date's toString() starts "Mon Nov 09",
    // which the date column parsed as a year-2001 date
    date: dOf(trip.billed_at || trip.trip_end_date || trip.trip_date),
    narration: `Trip ${trip.trip_code} billed${trip.bill_no ? ` · ${trip.bill_no}` : ""} · ${trip.guest_name || ""}`,
    source_type: "trip_billed", source_id: trip.id, posted_by: postedBy,
    lines: [
      { account: "1200", debit: total + gst, ...d, memo: trip.bill_no || null },
      { account: "4100", credit: total, ...d },
      ...(gst > 0 ? [{ account: "2200", credit: gst, ...d, memo: `GST ${trip.gst_pct}%` }] : []),
      // ACCRUAL: the cost of the trip belongs to the trip, not to the day the
      // driver happened to be paid: Dr cost, Cr Accounts Payable now; the
      // payout later clears the payable, never re-books the expense.
      ...((Number(trip.vendor_cost) || 0) > 0 ? [
        { account: trip.payout_party === "driver" ? "5150" : "5100", debit: trip.vendor_cost, ...d },
        { account: "2100", credit: trip.vendor_cost, ...d },
      ] : []),
    ],
  });
}

/** ISO date from whatever a Sequelize DATE/DATEONLY column hands back. */
// QA-2026-11: a plain YYYY-MM-DD passes through; a timestamp is read as the
// India calendar day (a payout at 00:30 IST belongs to that day, not the UTC one).
const dOf = (v) => {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = v ? new Date(v) : new Date();
  return isNaN(d) ? String(v).slice(0, 10) : new Date(d.getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
};

/**
 * A per-trip bill numbered in the PF series is a proforma (2026-11-09): it books
 * no revenue, only the trip's cost; the monthly tax invoice books the revenue.
 * Anything else (an older per-trip tax-invoice number, a legacy bill) keeps the
 * full trip_billed posting so past books do not move.
 */
const isProformaBill = (billNo) => /^PF/i.test(String(billNo || ""));

/**
 * The cost half of postTripBilled, alone. Used when a trip's REVENUE moves onto
 * a consolidated invoice (which posts it) but the vendor-cost accrual still
 * belongs to the trip.
 */
async function postTripCost(tenantId, trip, postedBy) {
  const cost = Number(trip.vendor_cost) || 0;
  if (cost <= 0) return null;
  const d = dims(trip);
  return post(tenantId, {
    date: dOf(trip.billed_at || trip.trip_end_date || trip.trip_date),
    narration: `Trip ${trip.trip_code} cost accrual`,
    source_type: "trip_cost", source_id: trip.id, posted_by: postedBy,
    lines: [
      { account: trip.payout_party === "driver" ? "5150" : "5100", debit: cost, ...d },
      { account: "2100", credit: cost, ...d },
    ],
  });
}

/**
 * A consolidated GST invoice issued: Dr AR (rounded grand total) · Cr Revenue
 * per line (each line keeps its trip's dimensions) · Cr GST Output (unless the
 * document is RCM: then the recipient owes the tax, not us) · the round-off
 * to 4900. Lines may be absent for legacy header-only invoices.
 */
async function postInvoiceIssued(tenantId, inv, lines, postedBy) {
  const taxable = r2(inv.subtotal), tax = r2(inv.gst), ro = r2(inv.round_off);
  if (taxable <= 0) return null;
  const revenue = (lines && lines.length)
    ? lines.map((l) => ({
        account: "4100", credit: l.amount, client_id: inv.client_id, trip_id: l.trip_id || null,
        driver_id: l.driver_id || null, state: l.state || null, service_type: l.service_type || null,
        memo: l.trip_id ? null : (l.description || "").slice(0, 120),
      }))
    : [{ account: "4100", credit: taxable, client_id: inv.client_id }];
  return post(tenantId, {
    date: dOf(inv.invoice_date || inv.issued_at),
    narration: `Invoice ${inv.invoice_no} · ${inv.period_label || ""}${inv.rcm ? " · RCM" : ""}`,
    source_type: "invoice", source_id: inv.id, posted_by: postedBy,
    lines: [
      { account: "1200", debit: r2(taxable + tax + ro), client_id: inv.client_id, memo: inv.invoice_no },
      ...revenue,
      ...(tax > 0 ? [{ account: "2200", credit: tax, client_id: inv.client_id, memo: "GST output" }] : []),
      ...(ro > 0 ? [{ account: "4900", credit: ro, client_id: inv.client_id }] : []),
      ...(ro < 0 ? [{ account: "4900", debit: -ro, client_id: inv.client_id }] : []),
    ],
  });
}

/**
 * Credit note: give value back, Dr Revenue (+GST if it carried tax) · Cr AR.
 * Debit note is the mirror image.
 */
async function postNote(tenantId, note, postedBy) {
  const taxable = r2(note.subtotal), tax = r2(note.gst), total = r2(note.total);
  if (total <= 0) return null;
  const dim = { client_id: note.client_id };
  const credit = note.doc_type === "credit_note";
  return post(tenantId, {
    date: dOf(note.invoice_date || note.issued_at),
    narration: `${credit ? "Credit" : "Debit"} note ${note.invoice_no} · ${note.reason || ""}`,
    source_type: note.doc_type, source_id: note.id, posted_by: postedBy,
    lines: credit ? [
      { account: "4100", debit: taxable, ...dim, memo: note.invoice_no },
      ...(tax > 0 ? [{ account: "2200", debit: tax, ...dim }] : []),
      { account: "1200", credit: total, ...dim },
    ] : [
      { account: "1200", debit: total, ...dim, memo: note.invoice_no },
      { account: "4100", credit: taxable, ...dim },
      ...(tax > 0 ? [{ account: "2200", credit: tax, ...dim }] : []),
    ],
  });
}

/**
 * Move trips' revenue postings onto an invoice: each trip's trip_billed entry
 * (revenue + cost together) is withdrawn and replaced by a cost-only accrual;
 * the invoice entry then carries the revenue. Locked journals stay: a locked
 * period is immutable and the trip simply cannot be re-invoiced.
 */
async function absorbTrips(tenantId, trips, postedBy) {
  for (const trip of trips) {
    const old = await models.fin_journals.findOne({
      where: { tenant_id: tenantId, source_type: "trip_billed", source_id: String(trip.id), locked: 0 },
    });
    if (old) {
      await models.fin_journal_lines.destroy({ where: { journal_id: old.id } });
      await old.destroy();
    }
    await postTripCost(tenantId, trip, postedBy);
  }
}

/** Undo absorbTrips when an (unlocked) invoice is cancelled. */
async function releaseTrips(tenantId, trips, postedBy) {
  for (const trip of trips) {
    const cost = await models.fin_journals.findOne({
      where: { tenant_id: tenantId, source_type: "trip_cost", source_id: String(trip.id), locked: 0 },
    });
    if (cost) {
      await models.fin_journal_lines.destroy({ where: { journal_id: cost.id } });
      await cost.destroy();
    }
    if (["billed", "settled"].includes(trip.status)) {
      // a proforma trip goes back to cost-only, never to booked revenue
      if (isProformaBill(trip.bill_no)) await postTripCost(tenantId, trip, postedBy);
      else await postTripBilled(tenantId, trip, postedBy);
    }
  }
}

/** Delete one unlocked event journal (used when cancelling its source). */
async function unpost(tenantId, source_type, source_id) {
  const jrn = await models.fin_journals.findOne({
    where: { tenant_id: tenantId, source_type, source_id: String(source_id), locked: 0 },
  });
  if (!jrn) return false;
  await models.fin_journal_lines.destroy({ where: { journal_id: jrn.id } });
  await jrn.destroy();
  return true;
}

/**
 * F3: invoice-level receipt. One balanced entry covers the three ways an
 * invoice gets settled at once: cash/bank in, TDS the client deducted (an
 * asset: the government owes it back), and a parked advance being consumed.
 * A pure advance (no invoice) parks on 2400 instead of touching AR.
 */
async function postReceipt(tenantId, receipt, postedBy) {
  const cash = r2(receipt.amount), tds = r2(receipt.tds_amount), adv = r2(receipt.advance_applied);
  const dim = { client_id: receipt.client_id };
  if (receipt.kind === "advance") {
    if (cash <= 0) return null;
    return post(tenantId, {
      date: dOf(receipt.received_at || receipt.created_at),
      narration: `Advance from client · ${receipt.mode || ""} ${receipt.reference || ""}`,
      source_type: "adv_receipt", source_id: receipt.id, posted_by: postedBy,
      lines: [
        { account: settlementAccount(receipt.mode), debit: cash, ...dim, memo: receipt.reference || null },
        { account: "2400", credit: cash, ...dim },
      ],
    });
  }
  const settled = r2(cash + tds + adv);
  if (settled <= 0) return null;
  return post(tenantId, {
    date: dOf(receipt.received_at || receipt.created_at),
    narration: `Receipt against invoice #${receipt.invoice_id} · ${receipt.mode || ""} ${receipt.reference || ""}`,
    source_type: "inv_receipt", source_id: receipt.id, posted_by: postedBy,
    lines: [
      ...(cash > 0 ? [{ account: settlementAccount(receipt.mode), debit: cash, ...dim, memo: receipt.reference || null }] : []),
      ...(tds > 0 ? [{ account: "1250", debit: tds, ...dim, memo: "TDS 194C deducted by client" }] : []),
      ...(adv > 0 ? [{ account: "2400", debit: adv, ...dim, memo: "Advance applied" }] : []),
      { account: "1200", credit: settled, ...dim },
    ],
  });
}

/**
 * F4: a vendor bill / expense, accrued on its bill date.
 *   Dr expense account (taxable, + the GST when ITC is blocked)
 *   Dr 1400 GST Input Credit (only when itc_eligible)
 *   Cr 2100 AP (what the vendor will actually be paid = total − TDS)
 *   Cr 2300 TDS Payable (what we deducted and owe the government)
 */
async function postExpense(tenantId, exp, postedBy) {
  const taxable = r2(exp.taxable), gst = r2(exp.gst_amount), tds = r2(exp.tds_amount);
  const total = r2(taxable + gst);
  if (total <= 0) return null;
  const itc = exp.itc_eligible ? gst : 0;
  const dim = { vendor_id: exp.vendor_id || null, vehicle_id: exp.vehicle_id || null, driver_id: exp.driver_id || null };
  return post(tenantId, {
    date: dOf(exp.bill_date),
    narration: `${exp.vendor_name || "Expense"} · ${exp.bill_no || ""} · ${exp.description || ""}`.slice(0, 255),
    source_type: "expense", source_id: exp.id, posted_by: postedBy,
    lines: [
      { account: exp.category, debit: r2(taxable + (gst - itc)), ...dim, memo: exp.bill_no || null },
      ...(itc > 0 ? [{ account: "1400", debit: itc, ...dim, memo: "Input GST (eligible)" }] : []),
      { account: "2100", credit: r2(total - tds), ...dim },
      ...(tds > 0 ? [{ account: "2300", credit: tds, ...dim, memo: "TDS deducted" }] : []),
    ],
  });
}

/** Paying a vendor bill: Dr AP · Cr Bank/Cash. */
async function postExpensePayment(tenantId, exp, pay, postedBy) {
  return post(tenantId, {
    date: dOf(pay.paid_at || pay.created_at),
    narration: `Paid ${exp.vendor_name || "expense"} · ${pay.mode || ""} ${pay.reference || ""}`,
    source_type: "expense_pay", source_id: pay.id, posted_by: postedBy,
    lines: [
      { account: "2100", debit: pay.amount, vendor_id: exp.vendor_id || null, memo: pay.reference || null },
      { account: settlementAccount(pay.mode), credit: pay.amount, vendor_id: exp.vendor_id || null },
    ],
  });
}

/** Driver wallet: advances and penalties raise 1300, recoveries clear it. */
async function postWalletTxn(tenantId, txn, postedBy) {
  const amt = r2(txn.amount);
  if (amt <= 0) return null;
  const dim = { driver_id: txn.driver_id };
  const againstPayout = /payout/i.test(String(txn.mode || ""));
  const lines = txn.kind === "advance" ? [
    { account: "1300", debit: amt, ...dim, memo: txn.reference || null },
    { account: settlementAccount(txn.mode), credit: amt, ...dim },
  ] : txn.kind === "penalty" ? [
    { account: "1300", debit: amt, ...dim, memo: txn.note || null },
    { account: "4200", credit: amt, ...dim, memo: "Driver penalty" },
  ] : [ // recover: cash back, or netted off the driver's payout
    { account: againstPayout ? "2100" : settlementAccount(txn.mode), debit: amt, ...dim, memo: txn.reference || null },
    { account: "1300", credit: amt, ...dim },
  ];
  return post(tenantId, {
    date: dOf(txn.at || txn.created_at),
    narration: `Driver wallet ${txn.kind} · ${txn.note || txn.reference || ""}`,
    source_type: "wallet", source_id: txn.id, posted_by: postedBy,
    lines,
  });
}

/** Money in from client: Dr Bank/Cash · Cr AR. */
async function postPaymentIn(tenantId, trip, payment, postedBy) {
  const d = dims(trip);
  return post(tenantId, {
    date: dOf(payment.paid_at || new Date()) /* QA-2026-11: IST YYYY-MM-DD, not Date.toString() */,
    narration: `Received ${trip.trip_code} · ${payment.mode || ""} ${payment.reference || ""}`,
    source_type: "payment_in", source_id: payment.id, posted_by: postedBy,
    lines: [
      { account: settlementAccount(payment.mode), debit: payment.amount, ...d, memo: payment.reference || null },
      { account: "1200", credit: payment.amount, ...d },
    ],
  });
}

/**
 * Payout to the driver/vendor. Clears the payable for the GROSS owed and splits
 * it: cash actually transferred goes to Bank, and any 194C we withheld goes to
 * TDS Payable (2300): so the vendor's payable closes to zero even though we
 * only moved cash − TDS. `payment.tds_amount` is the 194C on THIS part (set by
 * the operational vendor-payment flow); driver payouts carry none.
 *   Dr 2100 AP (cash + TDS)  ·  Cr Bank (cash)  ·  Cr 2300 TDS Payable (TDS)
 */
async function postPayout(tenantId, trip, payment, postedBy) {
  const d = dims(trip);
  const cash = r2(payment.amount);
  const tds = r2(payment.tds_amount || 0);
  return post(tenantId, {
    date: dOf(payment.paid_at || new Date()) /* QA-2026-11: IST YYYY-MM-DD, not Date.toString() */,
    narration: `Payout ${trip.trip_code} · ${payment.mode || ""} ${payment.reference || ""}`,
    source_type: "payout", source_id: payment.id, posted_by: postedBy,
    lines: [
      { account: "2100", debit: r2(cash + tds), ...d, memo: payment.reference || null },
      { account: settlementAccount(payment.mode), credit: cash, ...d },
      ...(tds > 0 ? [{ account: "2300", credit: tds, ...d, memo: "194C withheld on vendor payout" }] : []),
    ],
  });
}

/**
 * Replay ALL history into the journal. Idempotent: already-posted events
 * skip. Rows imported with money but no payment row (the duty-register
 * import) post as *_gap entries so the books match reality, not just the
 * event log.
 */
async function rebuild(tenantId, postedBy, { reset = false } = {}) {
  await ensureCoA(tenantId);
  if (reset) {
    // wipe every event-sourced entry (manual JVs and locked periods survive)
    const gone = await models.fin_journals.findAll({
      where: { tenant_id: tenantId, locked: 0, source_type: { [Op.notIn]: ["manual", "opening"] } },
      attributes: ["id"],
    });
    const ids = gone.map((j) => j.id);
    if (ids.length) {
      await models.fin_journal_lines.destroy({ where: { tenant_id: tenantId, journal_id: { [Op.in]: ids } } });
      await models.fin_journals.destroy({ where: { id: { [Op.in]: ids } } });
    }
  }
  const out = { trips_billed: 0, payments_in: 0, payouts: 0, receipt_gaps: 0, payout_gaps: 0, invoices: 0, notes: 0 };
  const trips = await models.corporate_trips.findAll({ where: { tenant_id: tenantId, archived_at: null } });
  const pays = await models.corporate_trip_payments.findAll({ where: { tenant_id: tenantId } });
  const byTrip = {};
  for (const p of pays) (byTrip[p.corporate_trip_id] = byTrip[p.corporate_trip_id] || []).push(p);

  // F2: trips whose revenue was issued on a consolidated invoice post cost-only;
  // the invoice entry carries the revenue.
  const invoices = await models.corporate_invoices.findAll({
    where: { tenant_id: tenantId, status: { [Op.notIn]: ["cancelled", "draft"] }, doc_type: { [Op.notIn]: ["proforma"] } },
  });
  const realInvoices = invoices.filter((i) => ["tax_invoice", "bill_of_supply"].includes(i.doc_type));
  const absorbed = new Set(realInvoices.map((i) => i.id));

  for (const trip of trips) {
    const onInvoice = trip.invoice_id && absorbed.has(trip.invoice_id);
    if (["billed", "settled"].includes(trip.status)) {
      if (onInvoice || isProformaBill(trip.bill_no)) { await postTripCost(tenantId, trip, postedBy); }
      else if (await postTripBilled(tenantId, trip, postedBy)) out.trips_billed++;
    }
    let inRows = 0, outRows = 0;
    for (const p of byTrip[trip.id] || []) {
      if (p.direction === "in") { inRows += p.amount || 0; if (await postPaymentIn(tenantId, trip, p, postedBy)) out.payments_in++; }
      else { outRows += p.amount || 0; if (await postPayout(tenantId, trip, p, postedBy)) out.payouts++; }
    }
    const d = dims(trip);
    const recGap = r2((trip.client_received || 0) - inRows);
    if (recGap > 0.01 && await post(tenantId, {
      date: dOf(trip.client_payment_at || trip.trip_end_date || trip.trip_date || new Date()) /* QA-2026-11: IST YYYY-MM-DD, not Date.toString() */,
      narration: `Receipt (imported register) ${trip.trip_code}`,
      source_type: "receipt_gap", source_id: trip.id, posted_by: postedBy,
      lines: [
        { account: settlementAccount(trip.client_payment_mode), debit: recGap, ...d },
        { account: "1200", credit: recGap, ...d },
      ],
    })) out.receipt_gaps++;
    const payGap = r2((trip.vendor_paid || 0) - outRows);
    if (payGap > 0.01 && await post(tenantId, {
      date: dOf(trip.payout_at || trip.trip_end_date || trip.trip_date || new Date()) /* QA-2026-11: IST YYYY-MM-DD, not Date.toString() */,
      narration: `Payout (imported register) ${trip.trip_code}`,
      source_type: "payout_gap", source_id: trip.id, posted_by: postedBy,
      lines: [
        { account: "2100", debit: payGap, ...d },
        { account: settlementAccount(trip.payout_mode), credit: payGap, ...d },
      ],
    })) out.payout_gaps++;
  }

  // replay the invoice documents themselves
  for (const inv of invoices) {
    if (["credit_note", "debit_note"].includes(inv.doc_type)) {
      if (await postNote(tenantId, inv, postedBy)) out.notes++;
    } else {
      const lines = await models.corporate_invoice_lines.findAll({ where: { invoice_id: inv.id } });
      if (await postInvoiceIssued(tenantId, inv, lines, postedBy)) out.invoices++;
    }
  }

  // F3: invoice-level receipts and advances
  out.receipts = 0;
  for (const rec of await models.corporate_receipts.findAll({ where: { tenant_id: tenantId } })) {
    if (await postReceipt(tenantId, rec, postedBy)) out.receipts++;
  }

  // F4: vendor bills, their payments, and the driver wallet
  out.expenses = 0; out.expense_pays = 0; out.wallet = 0;
  const exps = await models.fin_expenses.findAll({ where: { tenant_id: tenantId, status: { [Op.ne]: "cancelled" }, recurring: 0 } });
  const expById = Object.fromEntries(exps.map((e) => [e.id, e]));
  for (const exp of exps) if (await postExpense(tenantId, exp, postedBy)) out.expenses++;
  for (const pay of await models.fin_expense_payments.findAll({ where: { tenant_id: tenantId } })) {
    const exp = expById[pay.expense_id];
    if (exp && await postExpensePayment(tenantId, exp, pay, postedBy)) out.expense_pays++;
  }
  for (const txn of await models.driver_wallet_txns.findAll({ where: { tenant_id: tenantId } })) {
    if (await postWalletTxn(tenantId, txn, postedBy)) out.wallet++;
  }

  // Whole-bill (tds_mode='bill') vendor 194C: posted once the bill is fully
  // paid. Per-part mode books its TDS inside each payout, so it is skipped here.
  out.vendor_bill_tds = 0;
  for (const bill of await models.corporate_vendor_bills.findAll({
    where: { tenant_id: tenantId, tds_mode: "bill", status: "paid" },
  })) {
    if (await postVendorBillTds(tenantId, bill, postedBy)) out.vendor_bill_tds++;
  }
  return out;
}

/**
 * Whole-bill (tds_mode='bill') 194C: booked once the vendor bill is fully paid.
 * The cash part-payments only cleared (gross − TDS) of the payable; this posts
 * the withheld slice so the payable closes to zero and 2300 carries what we owe.
 *   Dr 2100 AP (TDS)  ·  Cr 2300 TDS Payable (TDS)
 */
async function postVendorBillTds(tenantId, bill, postedBy) {
  const tds = r2(bill.tds_amount || 0);
  if (bill.tds_mode !== "bill" || tds <= 0 || bill.status !== "paid") return false;
  const dim = { vendor_id: bill.vendor_id || null };
  return post(tenantId, {
    date: dOf(bill.paid_at || bill.updated_at || new Date()) /* QA-2026-11: IST YYYY-MM-DD, not Date.toString() */,
    narration: `Vendor bill ${bill.bill_no || bill.id} · 194C withheld`,
    source_type: "vendor_bill_tds", source_id: bill.id, posted_by: postedBy,
    lines: [
      { account: "2100", debit: tds, ...dim, memo: bill.vendor_name || null },
      { account: "2300", credit: tds, ...dim, memo: "194C withheld (whole bill)" },
    ],
  });
}

/**
 * MONEY LEDGER → F1 (cash basis)
 * ------------------------------
 * Books one `money_ledger` cash row into the double-entry ledger. This is the
 * bridge that lets the books hold the whole bank spine, not just the corporate
 * events. Always balances by construction.
 *
 *   in  (receipt):  Dr Bank (amount) · Dr TDS Receivable (client-withheld) · Cr Revenue (gross)
 *   out (payout):   Dr Vendor Cost (gross) · Cr Bank (amount) · Cr TDS Payable (we-withheld)
 *
 * where gross = cash + TDS, so revenue/cost is recognised at the vendor's/our
 * gross value while the TDS parks in the right statutory account.
 *
 * SCOPE: only rows the corporate event replay does NOT already post, i.e.
 * source='fy_book' (the imported FY bank statement). Corporate rows are booked
 * in full operational detail by rebuild(), so they are skipped here to avoid a
 * double count.
 *
 * COARSENESS (Phase A): every receipt lands in Trip Revenue and every payout in
 * Vendor Trip Cost. Refining the account by counterparty/narration (salaries,
 * fuel, taxes, transfers, refunds) and layering invoice accruals is Phase B.
 */
async function postMoneyEntry(tenantId, m, postedBy) {
  if (m.source === "corporate") return false; // already booked by the event replay
  const amount = r2(m.amount);
  const tds = r2((Number(m.tds_itds) || 0) + (Number(m.tds_gst) || 0));
  if (amount <= 0 && tds <= 0) return false;
  const gross = r2(amount + tds);
  const dim = {
    client_id: m.customer_id || null, vendor_id: m.vendor_id || null,
    driver_id: m.driver_id || null, contract_id: m.contract_id || null,
  };
  const date = dOf(m.entry_date || new Date()) /* QA-2026-11: IST YYYY-MM-DD, not Date.toString() */;
  const lines = m.direction === "in"
    ? [
        { account: "1100", debit: amount, ...dim, memo: m.bank_ref || null },
        ...(tds > 0 ? [{ account: "1250", debit: tds, ...dim, memo: "TDS withheld by client" }] : []),
        { account: "4100", credit: gross, ...dim, memo: m.invoice_no || m.party_name || null },
      ]
    : [
        { account: "5100", debit: gross, ...dim, memo: m.party_name || m.vendor_invoice_no || null },
        { account: "1100", credit: amount, ...dim, memo: m.bank_ref || null },
        ...(tds > 0 ? [{ account: "2300", credit: tds, ...dim, memo: "194C withheld on payout" }] : []),
      ];
  return post(tenantId, {
    date,
    narration: `${m.direction === "in" ? "Receipt" : "Payout"} (${m.source}) ${m.party_name || m.bank_ref || m.source_ref}`.slice(0, 200),
    source_type: "money", source_id: m.id, posted_by: postedBy, lines,
  });
}

/**
 * Replay every fy_book money row into F1. Separate from rebuild() so the
 * historical bank posting can be run and verified on its own before it is
 * folded into the main books. reset wipes prior "money" journals first.
 */
async function rebuildMoney(tenantId, postedBy, { reset = false } = {}) {
  await ensureCoA(tenantId);
  if (reset) {
    const gone = await models.fin_journals.findAll({
      where: { tenant_id: tenantId, locked: 0, source_type: "money" }, attributes: ["id"],
    });
    const ids = gone.map((j) => j.id);
    if (ids.length) {
      await models.fin_journal_lines.destroy({ where: { tenant_id: tenantId, journal_id: { [Op.in]: ids } } });
      await models.fin_journals.destroy({ where: { id: { [Op.in]: ids } } });
    }
  }
  const rows = await models.money_ledger.findAll({ where: { tenant_id: tenantId, source: "fy_book" } });
  let posted = 0;
  for (const m of rows) if (await postMoneyEntry(tenantId, m, postedBy)) posted++;
  return { money_rows: rows.length, posted };
}

module.exports = {
  ensureCoA, post, postTripBilled, postPaymentIn, postPayout, rebuild, COA,
  postTripCost, postInvoiceIssued, postNote, absorbTrips, releaseTrips, unpost, isProformaBill,
  postReceipt, postExpense, postExpensePayment, postWalletTxn, postVendorBillTds,
  postMoneyEntry, rebuildMoney,
};
