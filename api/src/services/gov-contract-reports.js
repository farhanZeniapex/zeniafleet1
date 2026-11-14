"use strict";
/**
 * CONTRACT REPORTS: one government contract's money for a chosen period.
 *
 * Reads the money spine only (gov_cycles -> gov_invoices -> gov_payouts, plus
 * the vendor stints in gov_contract_vendors for agreed amounts). Every query is
 * pinned to the contract's own tenant and the contract id, so a report can only
 * ever contain this contract's rows.
 *
 * Every report answers the same shape:
 *   { headers, types, rows, totals, totals_row, summary, kpis, notes }
 * rows are arrays aligned to headers (dates as YYYY-MM-DD, money as numbers, a
 * missing value as null) so the same rows feed the screen and the CSV. totals
 * are computed FROM the rows, so a total can never disagree with its column.
 *
 * Dates the imported sheet never carried (most payouts have no paid-on date,
 * some invoices no invoice date) are placed in their billing cycle's month for
 * period filtering, never invented: the date cell stays empty and a note on
 * the report says how many rows were placed that way.
 */
const { Op } = require("sequelize");
const { models } = require("../db");

const TYPES = ["invoiced", "collections", "pending", "overdue", "in-vs-out", "payouts", "vendor-statement", "margin", "tds"];
const TITLES = {
  invoiced: "Invoiced (sales)",
  collections: "Collections",
  pending: "Pending",
  overdue: "Overdue",
  "in-vs-out": "Invoiced vs received",
  payouts: "Vendor payouts",
  "vendor-statement": "Vendor statement",
  margin: "Margin by cycle",
  tds: "TDS register",
};
const PAY_TYPES = {
  core: "Core",
  salary_advance: "Salary advance",
  salary: "Salary",
  pf: "PF",
  penalty: "Penalty",
};
const OVERDUE_DAYS = 45;
// own keys only: "constructor", "toString" or "__proto__" in a URL must never
// resolve to something on Object.prototype
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, String(k));

class ReportError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------------------------------------------------------------- helpers ---
const num = (v) => Number(v || 0);
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, "0");
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A real calendar date as YYYY-MM-DD, or null. */
function isoOrNull(v) {
  if (v == null || v === "") return null;
  const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
  if (!ISO_RE.test(s)) return null;
  const d = new Date(s + "T00:00:00Z");
  return isNaN(d) || d.toISOString().slice(0, 10) !== s ? null : s;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
const normName = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
const flatReg = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const monthLabelOf = (key) => {
  const [y, m] = String(key).split("-").map(Number);
  return m ? `${MON[m - 1]} ${y}` : key;
};

/** Last day of the month a cycle label names ("Apr 2026", "October 2026"), or null. */
function labelMonthEnd(label) {
  const m = /^([A-Za-z]{3,9})\.?\s+(\d{4})$/.exec(String(label || "").trim());
  if (!m) return null;
  const mi = MON.map((x) => x.toLowerCase()).indexOf(m[1].slice(0, 3).toLowerCase());
  if (mi < 0) return null;
  const y = Number(m[2]);
  return `${y}-${pad(mi + 1)}-${pad(new Date(Date.UTC(y, mi + 1, 0)).getUTCDate())}`;
}

// ------------------------------------------------------- cycle helpers ---
// QA-2026-11: the one billing-cycle convention, shared by routes/gov.js (the
// invoice desk), these reports and api/src/repair/qa-2026-11-gov.js.
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const isoLocal = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;

/**
 * The billing cycle that CONTAINS a date, from the contract's billing day. A
 * contract that bills on the 16th runs 16 Sep to 15 Oct and is labelled by the
 * month it ENDS in ("October 2026"). Day 1 is the calendar month. The day is
 * capped to 1..28 so it exists in every month.
 */
function cycleWindow(cycleDay, anchorISO) {
  const d = Math.min(28, Math.max(1, Math.trunc(Number(cycleDay)) || 0));
  if (!d) return null;
  const s = String(anchorISO || "").slice(0, 10);
  if (!ISO_RE.test(s)) return null;
  const a = new Date(s + "T00:00:00");
  if (isNaN(a)) return null;
  let from = new Date(a.getFullYear(), a.getMonth(), d);
  if (a.getDate() < d) from = new Date(a.getFullYear(), a.getMonth() - 1, d);
  const to = new Date(from.getFullYear(), from.getMonth() + 1, d); to.setDate(to.getDate() - 1);
  return { period_from: isoLocal(from), period_to: isoLocal(to), month_label: `${MONTHS_LONG[to.getMonth()]} ${to.getFullYear()}` };
}

/** "Nov 2026", "nov-2026", "Sept 2026", "November 2026" -> "November 2026"; anything else -> null */
function normaliseMonthLabel(label) {
  const m = /^\s*([A-Za-z]{3,9})\.?[\s\-/,]+(\d{4})\s*$/.exec(String(label == null ? "" : label));
  if (!m) return null;
  const key = m[1].toLowerCase();
  const mi = MONTHS_LONG.findIndex((x) => x.toLowerCase().startsWith(key));
  const y = Number(m[2]);
  if (mi < 0 || y < 2000 || y > 2100) return null;
  return `${MONTHS_LONG[mi]} ${y}`;
}

/** The window a cycle label names for a billing day (no day: the calendar month). */
function windowForLabel(label, cycleDay) {
  const norm = normaliseMonthLabel(label);
  if (!norm) return null;
  const [mon, yr] = norm.split(" ");
  const mi = MONTHS_LONG.indexOf(mon);
  const d = Math.min(28, Math.max(1, Math.trunc(Number(cycleDay)) || 1));
  // the cycle that ENDS in the named month: anchor on its last day
  const anchor = `${yr}-${pad(mi + 1)}-${pad(Math.max(1, d - 1))}`;
  return cycleWindow(d, anchor);
}

/** ?from=&to= into a checked period. as_of is the "as on" date for pending money: to, or today if to is later. */
function parsePeriod(q = {}) {
  const from = isoOrNull(q.from);
  const to = isoOrNull(q.to);
  if ((q.from && !from) || (q.to && !to)) throw new ReportError(400, "Dates must be written as YYYY-MM-DD.");
  if (from && to && from > to) throw new ReportError(400, "The start date is after the end date. Swap them and try again.");
  const t = today();
  return { from, to, asOf: to && to < t ? to : t };
}
const hasPeriod = (p) => !!(p.from || p.to);
function inPeriod(d, p) {
  if (!hasPeriod(p)) return true;
  if (!d) return false;
  if (p.from && d < p.from) return false;
  if (p.to && d > p.to) return false;
  return true;
}
const byDateThenId = (dateOf) => (a, b) => {
  const da = dateOf(a) || "9999-12-31", db = dateOf(b) || "9999-12-31";
  return da < db ? -1 : da > db ? 1 : a.id - b.id;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;

/**
 * cols: [{ h: header, t: text|date|money|int|days|pct, k: key, sum: bool }]
 * The totals row is computed from the rows themselves.
 */
function makeTable(cols, rows, extra = {}) {
  const sums = {};
  cols.forEach((c, i) => {
    if (!c.sum) return;
    const s = rows.reduce((acc, r) => acc + num(r[i]), 0);
    sums[c.k] = c.t === "int" ? s : r2(s);
  });
  const totals_row = cols.map((c, i) => (i === 0 ? "Total" : c.sum ? sums[c.k] : (c.k in extra ? extra[c.k] : null)));
  return {
    headers: cols.map((c) => c.h),
    types: cols.map((c) => c.t),
    keys: cols.map((c) => c.k),
    rows,
    totals_row,
    totals: { ...sums, count: rows.length },
  };
}

// --------------------------------------------------------------- context ---
/** Everything one contract's reports read, loaded once per request. */
async function load(contract, { zoho = false, stints = false, masters = false } = {}) {
  const where = { tenant_id: contract.tenant_id, contract_id: contract.id };
  const [cycles, allInvoices, payouts] = await Promise.all([
    models.gov_cycles.findAll({ where, raw: true, order: [["id", "ASC"]] }),
    models.gov_invoices.findAll({ where, raw: true, order: [["id", "ASC"]] }),
    models.gov_payouts.findAll({ where, raw: true, order: [["id", "ASC"]] }),
  ]);
  // QA-2026-11b: a cancelled invoice is void. The register, the dashboard and Cycles & money
  // leave it out, so every contract report does too: one figure on every screen. A payout
  // drawn against a cancelled invoice still shows, as money paid with no invoice behind it.
  const invoices = allInvoices.filter((i) => i.status !== "cancelled");
  const cyById = new Map(cycles.map((c) => [c.id, c]));
  const invById = new Map(invoices.map((i) => [i.id, i]));
  const invByCycle = new Map();
  // QA-2026-11: every invoice of a cycle, not only its first
  const invsByCycle = new Map();
  for (const i of invoices) {
    if (i.cycle_id == null) continue;
    if (!invByCycle.has(i.cycle_id)) invByCycle.set(i.cycle_id, i);
    if (!invsByCycle.has(i.cycle_id)) invsByCycle.set(i.cycle_id, []);
    invsByCycle.get(i.cycle_id).push(i);
  }

  const ctx = {
    contract, cycles, invoices, payouts, cyById, invById, invByCycle, invsByCycle,
    cycleDate(cy) {
      if (!cy) return null;
      return isoOrNull(cy.period_to) || labelMonthEnd(cy.month_label) || isoOrNull(cy.period_from);
    },
    cycleLabel(cy) {
      if (!cy) return null;
      if (cy.month_label) return cy.month_label;
      if (cy.period_from && cy.period_to) return `${cy.period_from} to ${cy.period_to}`;
      return `Cycle ${cy.id}`;
    },
    /** the invoice's own date, else its cycle's month */
    invDate(inv) { return isoOrNull(inv.invoice_date) || ctx.cycleDate(cyById.get(inv.cycle_id)); },
    /** the payout's own date, else its cycle's month, else its invoice's date */
    payDate(p) {
      return isoOrNull(p.paid_on) || ctx.cycleDate(cyById.get(p.cycle_id))
        || (p.invoice_id && invById.get(p.invoice_id) ? ctx.invDate(invById.get(p.invoice_id)) : null);
    },
    /** what should land: gross less every deduction the department makes */
    expected(inv) { return r2(num(inv.gross) - num(inv.it_tds) - num(inv.gst_tds) - num(inv.other_ded)); },
    /** received as on a date; a receipt with no date counts once it is recorded */
    receivedAsOf(inv, asOf) {
      const amt = num(inv.received);
      if (!amt) return 0;
      const d = isoOrNull(inv.received_on);
      return !d || d <= asOf ? amt : 0;
    },
    cycleOfPayout(p) { return cyById.get(p.cycle_id) || (p.invoice_id && invById.get(p.invoice_id) ? cyById.get(invById.get(p.invoice_id).cycle_id) : null) || null; },
  };

  if (zoho) {
    const nos = [...new Set(invoices.map((i) => i.invoice_no).filter(Boolean))];
    const zrows = nos.length
      ? await models.zoho_invoices.findAll({
        where: { tenant_id: contract.tenant_id, invoice_number: { [Op.in]: nos } },
        attributes: ["id", "invoice_number", "sub_total", "tax_total", "total"], raw: true,
      })
      : [];
    const byNo = new Map(zrows.map((z) => [z.invoice_number, z]));
    ctx.zohoOf = (inv) => (inv.invoice_no ? byNo.get(inv.invoice_no) || null : null);
  }

  if (stints) {
    ctx.stints = await models.gov_contract_vendors.findAll({ where, raw: true, order: [["from_date", "ASC"], ["id", "ASC"]] });
  }

  if (masters) {
    const driverIds = [...new Set(payouts.map((p) => p.driver_id).filter(Boolean))];
    const vendorIds = [...new Set([...payouts.map((p) => p.vendor_id), ...(ctx.stints || []).map((s) => s.vendor_id)].filter(Boolean))];
    const vehicleIds = [...new Set(payouts.map((p) => p.vehicle_id).filter(Boolean))];
    const [drivers, vendors, vehicles] = await Promise.all([
      driverIds.length ? models.drivers.findAll({ where: { tenant_id: contract.tenant_id, id: driverIds }, attributes: ["id", "name", "phone_number"], raw: true }) : [],
      vendorIds.length ? models.vendors.findAll({ where: { tenant_id: contract.tenant_id, id: vendorIds }, attributes: ["id", "name", "phone"], raw: true }) : [],
      vehicleIds.length ? models.fleet_vehicles.findAll({ where: { tenant_id: contract.tenant_id, id: vehicleIds }, attributes: ["id", "registration_number"], raw: true }) : [],
    ]);
    ctx.driverById = new Map(drivers.map((d) => [d.id, d]));
    ctx.vendorById = new Map(vendors.map((v) => [v.id, v]));
    ctx.vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  }
  return ctx;
}

// ------------------------------------------------------------ money in ---
function rInvoiced(ctx, p) {
  const list = ctx.invoices.filter((i) => inPeriod(ctx.invDate(i), p)).sort(byDateThenId((i) => ctx.invDate(i)));
  const split = list.some((i) => { const z = ctx.zohoOf(i); return z && z.sub_total != null; });
  const cols = [
    { h: "Invoice no", t: "text", k: "invoice_no" },
    { h: "Invoice date", t: "date", k: "invoice_date" },
    { h: "Cycle", t: "text", k: "cycle" },
    ...(split ? [{ h: "Basic", t: "money", k: "basic", sum: true }, { h: "GST", t: "money", k: "gst", sum: true }] : []),
    { h: "Gross", t: "money", k: "gross", sum: true },
  ];
  const rows = list.map((i) => {
    const z = ctx.zohoOf(i);
    return [
      i.invoice_no || null, isoOrNull(i.invoice_date), ctx.cycleLabel(ctx.cyById.get(i.cycle_id)),
      ...(split ? [z && z.sub_total != null ? num(z.sub_total) : null, z && z.tax_total != null ? num(z.tax_total) : null] : []),
      num(i.gross),
    ];
  });
  const t = makeTable(cols, rows);
  const placed = list.filter((i) => !isoOrNull(i.invoice_date)).length;
  const notes = [];
  if (placed && hasPeriod(p)) notes.push(`${plural(placed, "invoice has", "invoices have")} no invoice date and ${placed === 1 ? "is" : "are"} counted in its billing cycle's month.`);
  if (list.length && !split) notes.push("Basic and GST are not split: the linked Zoho invoices carry only the total, so Gross includes GST.");
  const gross = t.totals.gross || 0;
  const summary = { invoiced: gross, invoices: list.length, average: list.length ? r2(gross / list.length) : 0, placed_by_cycle: placed };
  return {
    ...t, summary, notes,
    kpis: [
      { label: "Invoiced", value: gross, kind: "money" },
      { label: "Invoices", value: list.length, kind: "int" },
      { label: "Average invoice", value: summary.average, kind: "money" },
    ],
  };
}

function rCollections(ctx, p) {
  const list = ctx.invoices
    .filter((i) => num(i.received) > 0 && inPeriod(isoOrNull(i.received_on), p))
    .sort(byDateThenId((i) => isoOrNull(i.received_on)));
  const cols = [
    { h: "Invoice no", t: "text", k: "invoice_no" },
    { h: "Invoice date", t: "date", k: "invoice_date" },
    { h: "Received on", t: "date", k: "received_on" },
    { h: "Gross", t: "money", k: "gross", sum: true },
    { h: "IT TDS", t: "money", k: "it_tds", sum: true },
    { h: "GST TDS", t: "money", k: "gst_tds", sum: true },
    { h: "Received", t: "money", k: "received", sum: true },
    { h: "Days to collect", t: "days", k: "days" },
  ];
  let negative = 0;
  const rows = list.map((i) => {
    const a = isoOrNull(i.invoice_date), b = isoOrNull(i.received_on);
    let days = a && b ? daysBetween(a, b) : null;
    if (days != null && days < 0) { negative++; days = null; }
    return [i.invoice_no || null, a, b, num(i.gross), i.it_tds == null ? null : num(i.it_tds), i.gst_tds == null ? null : num(i.gst_tds), num(i.received), days];
  });
  const dayVals = rows.map((r) => r[7]).filter((d) => d != null);
  const avg = dayVals.length ? Math.round(dayVals.reduce((s, d) => s + d, 0) / dayVals.length) : null;
  const t = makeTable(cols, rows, { days: avg });
  const notes = [];
  const undated = ctx.invoices.filter((i) => num(i.received) > 0 && !isoOrNull(i.received_on)).length;
  if (undated && hasPeriod(p)) notes.push(`${plural(undated, "receipt has", "receipts have")} no received-on date and ${undated === 1 ? "shows" : "show"} only under All time.`);
  if (negative) notes.push(`${plural(negative, "receipt is", "receipts are")} dated before ${negative === 1 ? "its" : "their"} invoice, so days to collect is left blank. Check those dates.`);
  const tds = r2((t.totals.it_tds || 0) + (t.totals.gst_tds || 0));
  const summary = { received: t.totals.received || 0, tds_deducted: tds, receipts: list.length, avg_days_to_collect: avg, slowest_days: dayVals.length ? Math.max(...dayVals) : null };
  return {
    ...t, summary, notes,
    kpis: [
      { label: "Received", value: summary.received, kind: "money" },
      { label: "TDS deducted by the department", value: tds, kind: "money" },
      { label: "Receipts", value: list.length, kind: "int" },
      { label: "Average days to collect", value: avg, kind: "days", sub: summary.slowest_days != null ? `slowest ${summary.slowest_days} days` : null },
    ],
  };
}

/** Every invoice with money still due as on asOf, oldest first. */
function pendingList(ctx, asOf) {
  const out = [];
  for (const inv of ctx.invoices) {
    const d = ctx.invDate(inv);
    if (d && d > asOf) continue;                       // not raised yet on that date
    const expected = ctx.expected(inv);
    const rec = ctx.receivedAsOf(inv, asOf);
    const pending = r2(expected - rec);
    if (pending <= 1) continue;                        // rupee rounding is not money owed
    const noTds = inv.it_tds == null && inv.gst_tds == null;
    const note = rec <= 0 ? "Not received"
      : noTds ? "Short paid. TDS not recorded on this invoice"
        : "Short paid";
    out.push({ inv, date: d, expected, rec, pending, age: d ? daysBetween(d, asOf) : null, note, unpaid: rec <= 0 });
  }
  return out.sort((a, b) => (b.age ?? -1) - (a.age ?? -1) || a.inv.id - b.inv.id);
}
const PENDING_COLS = [
  { h: "Invoice no", t: "text", k: "invoice_no" },
  { h: "Invoice date", t: "date", k: "invoice_date" },
  { h: "Cycle", t: "text", k: "cycle" },
  { h: "Gross", t: "money", k: "gross", sum: true },
  { h: "Expected net", t: "money", k: "expected", sum: true },
  { h: "Received", t: "money", k: "received", sum: true },
  { h: "Pending", t: "money", k: "pending", sum: true },
  { h: "Age (days)", t: "days", k: "age" },
  { h: "Note", t: "text", k: "note" },
];
const pendingRow = (ctx, x) => [
  x.inv.invoice_no || null, isoOrNull(x.inv.invoice_date), ctx.cycleLabel(ctx.cyById.get(x.inv.cycle_id)),
  num(x.inv.gross), x.expected, x.rec, x.pending, x.age, x.note,
];

function rPending(ctx, p) {
  const list = pendingList(ctx, p.asOf);
  const t = makeTable(PENDING_COLS, list.map((x) => pendingRow(ctx, x)));
  const unpaid = list.filter((x) => x.unpaid), short = list.filter((x) => !x.unpaid);
  const sum = (xs) => r2(xs.reduce((s, x) => s + x.pending, 0));
  const ages = list.map((x) => x.age).filter((a) => a != null);
  const notes = [];
  const noTds = short.filter((x) => x.inv.it_tds == null && x.inv.gst_tds == null).length;
  if (noTds) notes.push(`${plural(noTds, "short-paid invoice has", "short-paid invoices have")} no TDS recorded. The gap is often the department's TDS: record it on the invoice and it stops showing as pending.`);
  const summary = {
    as_of: p.asOf, pending: t.totals.pending || 0, invoices: list.length,
    not_received: { count: unpaid.length, amount: sum(unpaid) },
    short_paid: { count: short.length, amount: sum(short) },
    oldest_days: ages.length ? Math.max(...ages) : null,
  };
  return {
    ...t, summary, notes,
    kpis: [
      { label: "Pending", value: summary.pending, kind: "money", sub: plural(list.length, "invoice") },
      { label: "Not received at all", value: summary.not_received.amount, kind: "money", sub: plural(unpaid.length, "invoice") },
      { label: "Short paid", value: summary.short_paid.amount, kind: "money", sub: plural(short.length, "invoice") },
      { label: "Oldest", value: summary.oldest_days, kind: "days" },
    ],
  };
}

const BUCKETS = [
  { key: "0-30", label: "0 to 30 days", lo: 0, hi: 30 },
  { key: "31-60", label: "31 to 60 days", lo: 31, hi: 60 },
  { key: "61-90", label: "61 to 90 days", lo: 61, hi: 90 },
  { key: "90+", label: "Over 90 days", lo: 91, hi: Infinity },
];
const bucketOf = (age) => BUCKETS.find((b) => age >= b.lo && age <= b.hi) || BUCKETS[0];

function rOverdue(ctx, p, q) {
  let days = q.days == null || q.days === "" ? OVERDUE_DAYS : Number(q.days);
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new ReportError(400, "Overdue days must be a whole number from 1 to 365.");
  const all = pendingList(ctx, p.asOf);
  const list = all.filter((x) => x.age != null && x.age > days);
  const cols = [...PENDING_COLS.slice(0, 8), { h: "Ageing", t: "text", k: "bucket" }, PENDING_COLS[8]];
  const rows = list.map((x) => { const r = pendingRow(ctx, x); return [...r.slice(0, 8), bucketOf(x.age).label, r[8]]; });
  const t = makeTable(cols, rows);
  // ageing of EVERYTHING pending, so the overdue slice reads against the whole
  const buckets = BUCKETS.map((b) => {
    const xs = all.filter((x) => x.age != null && x.age >= b.lo && x.age <= b.hi);
    return { key: b.key, label: b.label, count: xs.length, amount: r2(xs.reduce((s, x) => s + x.pending, 0)) };
  });
  const undated = all.filter((x) => x.age == null).length;
  const notes = [];
  if (undated) notes.push(`${plural(undated, "pending invoice has", "pending invoices have")} no date, so ${undated === 1 ? "its" : "their"} age is unknown and ${undated === 1 ? "it is" : "they are"} left out of overdue.`);
  const summary = { as_of: p.asOf, days, overdue: t.totals.pending || 0, invoices: list.length, buckets, undated_pending: undated };
  return {
    ...t, summary, notes,
    kpis: [
      { label: `Overdue (over ${days} days)`, value: summary.overdue, kind: "money", sub: plural(list.length, "invoice") },
      ...buckets.map((b) => ({ label: b.label, value: b.amount, kind: "money", sub: plural(b.count, "invoice") })),
    ],
  };
}

function rInVsOut(ctx, p) {
  const groups = new Map();
  for (const inv of ctx.invoices) {
    const d = ctx.invDate(inv);
    if (!inPeriod(d, p)) continue;
    const key = d ? d.slice(0, 7) : "undated";
    const g = groups.get(key) || { key, n: 0, gross: 0, expected: 0, received: 0 };
    g.n += 1;
    g.gross += num(inv.gross);
    g.expected += ctx.expected(inv);
    g.received += ctx.receivedAsOf(inv, p.asOf);
    groups.set(key, g);
  }
  const list = [...groups.values()].sort((a, b) => (a.key === "undated" ? 1 : b.key === "undated" ? -1 : a.key.localeCompare(b.key)));
  const cols = [
    { h: "Month", t: "text", k: "month" },
    { h: "Invoices", t: "int", k: "invoices", sum: true },
    { h: "Invoiced", t: "money", k: "invoiced", sum: true },
    { h: "Expected net", t: "money", k: "expected", sum: true },
    { h: "Received", t: "money", k: "received", sum: true },
    { h: "Gap", t: "money", k: "gap", sum: true },
  ];
  const rows = list.map((g) => [
    g.key === "undated" ? "No date" : monthLabelOf(g.key), g.n, r2(g.gross), r2(g.expected), r2(g.received), r2(g.expected - g.received),
  ]);
  const t = makeTable(cols, rows);
  const expected = t.totals.expected || 0, received = t.totals.received || 0;
  const pctIn = expected ? Math.round((received / expected) * 1000) / 10 : null;
  const summary = { as_of: p.asOf, invoiced: t.totals.invoiced || 0, expected, received, gap: t.totals.gap || 0, collected_pct: pctIn };
  return {
    ...t, summary,
    notes: ["Each month holds the invoices raised in it, and what has come in against those invoices so far."],
    kpis: [
      { label: "Invoiced", value: summary.invoiced, kind: "money" },
      { label: "Received", value: received, kind: "money" },
      { label: "Gap", value: summary.gap, kind: "money", sub: "expected net not yet in" },
      { label: "Collected", value: pctIn, kind: "pct", sub: "of expected net" },
    ],
  };
}

// ----------------------------------------------------------- money out ---
const payTypeLabel = (t) => (hasOwn(PAY_TYPES, t) ? PAY_TYPES[t] : String(t || "").replace(/_/g, " "));
function payoutRef(ctx, p) {
  const inv = p.invoice_id ? ctx.invById.get(p.invoice_id) : null;
  const cy = ctx.cycleOfPayout(p);
  return [inv && inv.invoice_no, ctx.cycleLabel(cy)].filter(Boolean).join(" · ") || null;
}

function rPayouts(ctx, p, q) {
  const vendor = normName(q.vendor);
  const payType = q.pay_type ? String(q.pay_type) : "";
  if (payType && !hasOwn(PAY_TYPES, payType)) throw new ReportError(400, "Unknown payment type.");
  const list = ctx.payouts
    .filter((x) => inPeriod(ctx.payDate(x), p))
    .filter((x) => !vendor || normName(x.party_name) === vendor)
    .filter((x) => !payType || x.pay_type === payType)
    .sort(byDateThenId((x) => ctx.payDate(x)));
  const cols = [
    { h: "Paid on", t: "date", k: "paid_on" },
    { h: "Driver or vendor", t: "text", k: "party" },
    { h: "Type", t: "text", k: "type" },
    { h: "Amount", t: "money", k: "amount", sum: true },
    { h: "TDS", t: "money", k: "tds", sum: true },
    { h: "Net paid", t: "money", k: "net", sum: true },
    { h: "UTR", t: "text", k: "utr" },
    { h: "Invoice or cycle", t: "text", k: "ref" },
  ];
  const rows = list.map((x) => [
    isoOrNull(x.paid_on), x.party_name || "Not named", payTypeLabel(x.pay_type),
    num(x.amount), x.tds_amount == null ? null : num(x.tds_amount), num(x.net_paid), x.utr || null, payoutRef(ctx, x),
  ]);
  const t = makeTable(cols, rows);
  // no TDS recorded on any of these payments: say so instead of a confident zero
  const tdsKnown = list.some((x) => x.tds_amount != null);
  if (!tdsKnown) { t.totals.tds = null; t.totals_row[4] = null; }
  const undated = list.filter((x) => !isoOrNull(x.paid_on)).length;
  const notes = [];
  if (undated) notes.push(`${plural(undated, "payment has", "payments have")} no paid-on date${hasPeriod(p) ? `, so ${undated === 1 ? "it is" : "they are"} counted in ${undated === 1 ? "its" : "their"} billing cycle's month` : ""}.`);
  const parties = new Set(list.map((x) => normName(x.party_name)).filter(Boolean)).size;
  const summary = { paid: t.totals.amount || 0, tds: tdsKnown ? t.totals.tds || 0 : null, net_paid: t.totals.net || 0, payments: list.length, parties, undated };
  return {
    ...t, summary, notes,
    kpis: [
      { label: "Paid out", value: summary.paid, kind: "money", sub: "before TDS" },
      { label: "TDS withheld", value: summary.tds, kind: "money", sub: tdsKnown ? null : (list.length ? "not recorded" : null) },
      { label: "Net paid", value: summary.net_paid, kind: "money" },
      { label: "Payments", value: list.length, kind: "int", sub: plural(parties, "vendor") },
    ],
  };
}

/**
 * Stints that belong to this vendor: the stint's name is the payout name, or
 * the name in the master the payout points at, or the same vendor master id.
 * Strict on purpose: a statement is shared outside the company, so a near-miss
 * name must never pull in someone else's agreement.
 */
function stintsFor(ctx, vendor, mine) {
  const names = new Set([vendor]);
  const vendorIds = new Set();
  for (const x of mine) {
    if (x.driver_id && ctx.driverById && ctx.driverById.get(x.driver_id)) names.add(normName(ctx.driverById.get(x.driver_id).name));
    if (x.vendor_id) {
      vendorIds.add(x.vendor_id);
      if (ctx.vendorById && ctx.vendorById.get(x.vendor_id)) names.add(normName(ctx.vendorById.get(x.vendor_id).name));
    }
  }
  return (ctx.stints || []).filter((s) => names.has(normName(s.name)) || (s.vendor_id && vendorIds.has(s.vendor_id)));
}

/** One vendor, cycle by cycle. Cycles whose month falls in the period. */
function rVendorStatement(ctx, p, q) {
  const vendor = normName(q.vendor);
  if (!vendor) throw new ReportError(400, "Pick a vendor for the statement.");
  const mine = ctx.payouts.filter((x) => normName(x.party_name) === vendor);
  const stints = stintsFor(ctx, vendor, mine);
  const agreedFor = (d) => {
    if (!d) return null;
    const s = stints.find((st) => st.from_date <= d && (!st.to_date || st.to_date >= d) && st.agreed_amount != null);
    return s ? num(s.agreed_amount) : null;
  };
  const hasPenalty = mine.some((x) => x.pay_type === "penalty");

  // a row per cycle this vendor was paid in, plus every cycle his agreement
  // covers with nothing paid yet (that is exactly the balance he will ask about)
  const rowsByKey = new Map();
  const rowFor = (cy, fallbackDate) => {
    const key = cy ? `c${cy.id}` : "none";
    if (!rowsByKey.has(key)) {
      const d = cy ? ctx.cycleDate(cy) : fallbackDate;
      rowsByKey.set(key, { key, cy, date: d, label: cy ? ctx.cycleLabel(cy) : "Not linked to a cycle", agreed: cy ? agreedFor(d) : null, paid: 0, tds: 0, tdsKnown: false, net: 0, penalty: 0, payments: [] });
    }
    return rowsByKey.get(key);
  };
  for (const x of mine) {
    const cy = ctx.cycleOfPayout(x);
    const d = cy ? ctx.cycleDate(cy) : isoOrNull(x.paid_on);
    if (!inPeriod(d, p)) continue;
    const r = rowFor(cy, d);
    if (x.pay_type === "penalty") r.penalty += num(x.amount);
    else {
      r.paid += num(x.amount); r.net += num(x.net_paid);
      if (x.tds_amount != null) { r.tds += num(x.tds_amount); r.tdsKnown = true; }
    }
    r.payments.push(x);
  }
  if (stints.length) {
    for (const cy of ctx.cycles) {
      const d = ctx.cycleDate(cy);
      if (!d || !inPeriod(d, p) || agreedFor(d) == null) continue;
      rowFor(cy, d);
    }
  }
  const list = [...rowsByKey.values()].sort((a, b) => (a.date || "9999") < (b.date || "9999") ? -1 : (a.date || "9999") > (b.date || "9999") ? 1 : 0);

  const cols = [
    { h: "Cycle", t: "text", k: "cycle" },
    { h: "Agreed", t: "money", k: "agreed", sum: true },
    { h: "Paid", t: "money", k: "paid", sum: true },
    { h: "TDS withheld", t: "money", k: "tds", sum: true },
    { h: "Net paid", t: "money", k: "net", sum: true },
    ...(hasPenalty ? [{ h: "Penalty", t: "money", k: "penalty", sum: true }] : []),
    { h: "Balance", t: "money", k: "balance", sum: true },
  ];
  // TDS the sheet never recorded stays "not recorded", never a confident zero
  const rows = list.map((r) => [
    r.label, r.agreed, r2(r.paid), r.tdsKnown ? r2(r.tds) : null, r2(r.net),
    ...(hasPenalty ? [r2(r.penalty)] : []),
    r.agreed == null ? null : r2(r.agreed - r.paid - r.penalty),
  ]);
  const t = makeTable(cols, rows);
  // the agreed total only means something over the cycles where it is known
  if (!list.some((r) => r.agreed != null)) {
    t.totals_row[1] = null; t.totals_row[t.totals_row.length - 1] = null;
    t.totals.agreed = null; t.totals.balance = null;
  }
  if (!list.some((r) => r.tdsKnown)) { t.totals_row[3] = null; t.totals.tds = null; }

  // the payments themselves, so the vendor can match each one to his bank
  const byPayDate = byDateThenId((y) => ctx.payDate(y));
  const payments = list.flatMap((r) => r.payments.map((x) => ({ x, cycle: r.label })))
    .sort((a, b) => byPayDate(a.x, b.x));
  const detail = makeTable([
    { h: "Paid on", t: "date", k: "paid_on" },
    { h: "Cycle", t: "text", k: "cycle" },
    { h: "Type", t: "text", k: "type" },
    { h: "Amount", t: "money", k: "amount", sum: true },
    { h: "TDS", t: "money", k: "tds", sum: true },
    { h: "Net paid", t: "money", k: "net", sum: true },
    { h: "UTR", t: "text", k: "utr" },
  ], payments.map(({ x, cycle }) => {
    // a penalty is held back from the vendor, not cash to him: no TDS, no net paid
    const pen = x.pay_type === "penalty";
    return [
      isoOrNull(x.paid_on), cycle, payTypeLabel(x.pay_type), num(x.amount),
      pen || x.tds_amount == null ? null : num(x.tds_amount), pen ? null : num(x.net_paid), x.utr || null,
    ];
  }));

  if (!payments.some(({ x }) => x.pay_type !== "penalty" && x.tds_amount != null)) { detail.totals_row[4] = null; detail.totals.tds = null; }

  const vehicles = new Set();
  for (const x of mine) {
    const v = x.vehicle_id && ctx.vehicleById ? ctx.vehicleById.get(x.vehicle_id) : null;
    if (v && v.registration_number) vehicles.add(flatReg(v.registration_number));
  }
  for (const s of stints) if (s.vehicle_no) vehicles.add(flatReg(s.vehicle_no));

  const display = (mine.find((x) => x.party_name) || {}).party_name || (stints[0] && stints[0].name) || String(q.vendor).trim();
  const undated = payments.filter(({ x }) => !isoOrNull(x.paid_on)).length;
  const notes = [];
  if (!stints.some((s) => s.agreed_amount != null)) notes.push("No agreed amount is recorded for this vendor on this contract, so the balance is left blank. Add it on the vendor's stint to see what is still due.");
  const withAgreed = list.filter((r) => r.agreed != null).length;
  if (!withAgreed && list.length && stints.some((s) => s.agreed_amount != null)) {
    notes.push("The vendor's agreement dates do not cover these cycles, so the balance is left blank.");
  }
  if (withAgreed && withAgreed < list.length) {
    notes.push(`Balance covers only the ${plural(withAgreed, "cycle")} with an agreed amount. ${plural(list.length - withAgreed, "cycle falls", "cycles fall")} outside the vendor's agreement dates.`);
  }
  if (undated) notes.push(`${plural(undated, "payment has", "payments have")} no paid-on date recorded.`);
  const summary = {
    vendor: display, vehicles: [...vehicles],
    agreed: t.totals.agreed, paid: t.totals.paid || 0, tds: t.totals.tds == null ? null : t.totals.tds, net_paid: t.totals.net || 0,
    penalty: hasPenalty ? t.totals.penalty || 0 : null, balance: t.totals.balance,
    cycles: list.length, payments: payments.length, undated,
  };
  return {
    ...t, summary, notes,
    vendor: display, vehicles: [...vehicles],
    detail: { title: "Payments", ...detail },
    kpis: [
      ...(summary.agreed != null ? [{ label: "Agreed", value: summary.agreed, kind: "money", sub: plural(list.filter((r) => r.agreed != null).length, "cycle") }] : []),
      { label: "Paid", value: summary.paid, kind: "money", sub: plural(payments.length, "payment") },
      { label: "TDS withheld", value: summary.tds, kind: "money", sub: summary.tds == null ? "not recorded" : null },
      ...(hasPenalty ? [{ label: "Penalty", value: summary.penalty, kind: "money" }] : []),
      ...(summary.balance != null
        ? [{ label: "Balance", value: summary.balance, kind: "money", sub: withAgreed < list.length ? `agreed less paid, ${plural(withAgreed, "cycle")}` : "agreed less paid" }]
        : [{ label: "Net paid", value: summary.net_paid, kind: "money" }]),
    ],
  };
}

// -------------------------------------------------------------- overall ---
function rMargin(ctx, p) {
  const paidBy = new Map();
  const loose = [];
  for (const x of ctx.payouts) {
    const cy = ctx.cycleOfPayout(x);
    if (cy) paidBy.set(cy.id, (paidBy.get(cy.id) || 0) + num(x.amount));
    else loose.push(x);
  }
  const list = ctx.cycles
    .filter((cy) => inPeriod(ctx.cycleDate(cy), p))
    .map((cy) => {
      // QA-2026-11 P1-6: a cycle's received is the sum of ALL its invoices
      const invs = ctx.invsByCycle.get(cy.id) || [];
      const received = invs.reduce((s, i) => s + num(i.received), 0);
      const paid = paidBy.get(cy.id) || 0;
      const nos = invs.map((i) => i.invoice_no).filter(Boolean);
      return { date: ctx.cycleDate(cy), label: ctx.cycleLabel(cy), invoice: nos.length ? nos.join(", ") : null, received, paid, empty: cy.source === "migrated" && !invs.length && !paidBy.has(cy.id) };
    })
    // a migrated cycle emptied by the duplicate-cycle merge has nothing to say
    .filter((r) => !r.empty);
  const looseIn = loose.filter((x) => inPeriod(isoOrNull(x.paid_on), p));
  if (looseIn.length) list.push({ date: null, label: "Not linked to a cycle", invoice: null, received: 0, paid: looseIn.reduce((s, x) => s + num(x.amount), 0) });
  list.sort((a, b) => (a.date || "9999") < (b.date || "9999") ? -1 : (a.date || "9999") > (b.date || "9999") ? 1 : 0);
  const pctOf = (m, r) => (r ? Math.round((m / r) * 1000) / 10 : null);
  const rows = list.map((r) => [r.label, r.invoice, r2(r.received), r2(r.paid), r2(r.received - r.paid), pctOf(r.received - r.paid, r.received)]);
  const cols = [
    { h: "Cycle", t: "text", k: "cycle" },
    { h: "Invoice no", t: "text", k: "invoice_no" },
    { h: "Received", t: "money", k: "received", sum: true },
    { h: "Paid out", t: "money", k: "paid", sum: true },
    { h: "Margin", t: "money", k: "margin", sum: true },
    { h: "Margin %", t: "pct", k: "margin_pct" },
  ];
  const draft = makeTable(cols, rows);
  const mPct = pctOf(draft.totals.margin || 0, draft.totals.received || 0);
  const t = makeTable(cols, rows, { margin_pct: mPct });
  const loss = list.filter((r) => r.received - r.paid < 0).length;
  const summary = { received: t.totals.received || 0, paid: t.totals.paid || 0, margin: t.totals.margin || 0, margin_pct: mPct, cycles: list.length, loss_cycles: loss };
  const notes = ["Margin is what the department paid in, less everything paid out against the same cycle (before TDS)."];
  if (loss) notes.push(`${plural(loss, "cycle shows", "cycles show")} more paid out than received. Most often the department has not paid that cycle yet.`);
  return {
    ...t, summary, notes,
    kpis: [
      { label: "Received", value: summary.received, kind: "money" },
      { label: "Paid out", value: summary.paid, kind: "money" },
      { label: "Margin", value: summary.margin, kind: "money", sub: plural(loss, "cycle") + " below zero" },
      { label: "Margin %", value: mPct, kind: "pct", sub: "of received" },
    ],
  };
}

function rTds(ctx, p) {
  // IN: deducted by the department when it pays us, so dated by the receipt
  const ins = ctx.invoices
    .filter((i) => num(i.it_tds) > 0 || num(i.gst_tds) > 0)
    .map((i) => ({ i, d: isoOrNull(i.received_on) || ctx.invDate(i) }))
    .filter((x) => inPeriod(x.d, p))
    .sort((a, b) => ((a.d || "9999") < (b.d || "9999") ? -1 : (a.d || "9999") > (b.d || "9999") ? 1 : a.i.id - b.i.id));
  const inT = makeTable([
    { h: "Invoice no", t: "text", k: "invoice_no" },
    { h: "Invoice date", t: "date", k: "invoice_date" },
    { h: "Received on", t: "date", k: "received_on" },
    { h: "Gross", t: "money", k: "gross", sum: true },
    { h: "IT TDS (194C)", t: "money", k: "it_tds", sum: true },
    { h: "GST TDS (Sec 51)", t: "money", k: "gst_tds", sum: true },
    { h: "Total TDS", t: "money", k: "total", sum: true },
    { h: "Status", t: "text", k: "status" },
  ], ins.map(({ i }) => [
    i.invoice_no || null, isoOrNull(i.invoice_date), isoOrNull(i.received_on), num(i.gross),
    num(i.it_tds), num(i.gst_tds), r2(num(i.it_tds) + num(i.gst_tds)), num(i.received) > 0 ? "Deducted" : "Expected, not paid yet",
  ]));
  // OUT: the 1% we withhold from the vendor, dated by the payment
  const outs = ctx.payouts
    .filter((x) => num(x.tds_amount) > 0 && inPeriod(ctx.payDate(x), p))
    .sort(byDateThenId((x) => ctx.payDate(x)));
  const outT = makeTable([
    { h: "Paid on", t: "date", k: "paid_on" },
    { h: "Paid to", t: "text", k: "party" },
    { h: "Invoice or cycle", t: "text", k: "ref" },
    { h: "Amount", t: "money", k: "amount", sum: true },
    { h: "TDS %", t: "pct", k: "tds_pct" },
    { h: "TDS withheld", t: "money", k: "tds", sum: true },
    { h: "UTR", t: "text", k: "utr" },
  ], outs.map((x) => [
    isoOrNull(x.paid_on), x.party_name || "Not named", payoutRef(ctx, x), num(x.amount),
    x.tds_pct == null ? null : num(x.tds_pct), num(x.tds_amount), x.utr || null,
  ]));

  // one flat register for the CSV and the main table: IN rows, then OUT rows
  const cols = [
    { h: "Side", t: "text", k: "side" },
    { h: "Date", t: "date", k: "date" },
    { h: "Reference", t: "text", k: "ref" },
    { h: "Party", t: "text", k: "party" },
    { h: "Base amount", t: "money", k: "base", sum: true },
    { h: "IT TDS", t: "money", k: "it_tds", sum: true },
    { h: "GST TDS", t: "money", k: "gst_tds", sum: true },
    { h: "Total TDS", t: "money", k: "total", sum: true },
  ];
  const dept = ctx.departmentName || "Department";
  const rows = [
    ...ins.map(({ i, d }) => ["IN: deducted from us", d, i.invoice_no || null, dept, num(i.gross), num(i.it_tds), num(i.gst_tds), r2(num(i.it_tds) + num(i.gst_tds))]),
    ...outs.map((x) => ["OUT: withheld by us", isoOrNull(x.paid_on), payoutRef(ctx, x), x.party_name || "Not named", num(x.amount), num(x.tds_amount), 0, num(x.tds_amount)]),
  ];
  const t = makeTable(cols, rows);
  const unrecorded = ctx.invoices.filter((i) => num(i.received) > 0 && i.it_tds == null && i.gst_tds == null && inPeriod(isoOrNull(i.received_on) || ctx.invDate(i), p)).length;
  const outMissing = ctx.payouts.filter((x) => x.tds_amount == null && num(x.amount) > 0 && inPeriod(ctx.payDate(x), p)).length;
  const notes = [];
  if (unrecorded) notes.push(`${plural(unrecorded, "paid invoice has", "paid invoices have")} no TDS recorded, so ${unrecorded === 1 ? "it is" : "they are"} not in the IN side. Check Form 26AS for ${unrecorded === 1 ? "it" : "them"}.`);
  if (outMissing) notes.push(`${plural(outMissing, "payment has", "payments have")} no TDS amount recorded, so ${outMissing === 1 ? "it is" : "they are"} not in the OUT side.`);
  const summary = {
    in: { it_tds: inT.totals.it_tds || 0, gst_tds: inT.totals.gst_tds || 0, total: inT.totals.total || 0, invoices: ins.length },
    out: { tds: outT.totals.tds || 0, payments: outs.length },
    unrecorded_in: unrecorded, unrecorded_out: outMissing,
  };
  return {
    ...t, summary, notes,
    sections: [
      { key: "in", title: "IN: TDS the department deducted from us", sub: "IT TDS 2% under 194C and GST TDS 2% under Sec 51, per invoice. Claim it against Form 26AS and GSTR-7A.", ...inT },
      { key: "out", title: "OUT: TDS we withheld from vendors", sub: "Usually 1% under 194C, per payment. Deposit it and file it in Form 26Q.", ...outT },
    ],
    kpis: [
      { label: "TDS deducted from us", value: summary.in.total, kind: "money", sub: `IT ₹${Math.round(summary.in.it_tds).toLocaleString("en-IN")}, GST ₹${Math.round(summary.in.gst_tds).toLocaleString("en-IN")}` },
      { label: "TDS we withheld", value: summary.out.tds, kind: "money", sub: plural(outs.length, "payment") },
      { label: "Invoices with TDS", value: ins.length, kind: "int" },
    ],
  };
}

const BUILDERS = {
  invoiced: rInvoiced,
  collections: rCollections,
  pending: rPending,
  overdue: rOverdue,
  "in-vs-out": rInVsOut,
  payouts: rPayouts,
  "vendor-statement": rVendorStatement,
  margin: rMargin,
  tds: rTds,
};

async function departmentOf(contract) {
  if (!contract.customer_id) return null;
  const c = await models.customers.findOne({ where: { id: contract.customer_id, tenant_id: contract.tenant_id }, attributes: ["name", "sub_dept"], raw: true }).catch(() => null);
  return c ? [c.name, c.sub_dept].filter(Boolean).join(", ") : null;
}

/** Build one report for one contract. Throws ReportError(400/404) for a bad request. */
async function build(contract, type, query = {}) {
  if (!TYPES.includes(type) || !hasOwn(BUILDERS, type)) throw new ReportError(404, "Unknown report: there is no report with that name.");
  const fn = BUILDERS[type];
  const p = parsePeriod(query);
  const ctx = await load(contract, {
    zoho: type === "invoiced",
    stints: type === "vendor-statement",
    masters: type === "vendor-statement",
  });
  if (type === "tds") ctx.departmentName = await departmentOf(contract);
  const rep = fn(ctx, p, query);
  const asOfTypes = ["pending", "overdue", "in-vs-out"];
  rep.type = type;
  rep.title = TITLES[type];
  rep.period = { from: p.from, to: p.to, as_of: asOfTypes.includes(type) ? p.asOf : null };
  rep.contract = { id: contract.id, gemc_no: contract.gemc_no };
  rep.notes = rep.notes || [];
  return rep;
}

/** CSV rows for a report: its table and totals, then any section or detail table under its own heading. */
function csvOf(rep) {
  const blocks = [];
  const add = (t) => { blocks.push(t.headers); for (const r of t.rows) blocks.push(r); if (t.rows.length) blocks.push(t.totals_row); };
  if (rep.sections) {
    rep.sections.forEach((s, i) => { if (i) blocks.push([]); blocks.push([s.title]); add(s); });
    return { headers: blocks[0], rows: blocks.slice(1) };
  }
  add(rep);
  if (rep.detail && rep.detail.rows.length) { blocks.push([]); blocks.push([rep.detail.title]); add(rep.detail); }
  return { headers: blocks[0], rows: blocks.slice(1) };
}

function csvFilename(contract, type, query = {}) {
  const safe = (s) => String(s || "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  const span = query.from || query.to ? `${query.from || "start"}_${query.to || "today"}` : "all-time";
  const who = type === "vendor-statement" || (type === "payouts" && query.vendor) ? `-${safe(query.vendor).toLowerCase()}` : "";
  return `${safe(contract.gemc_no) || "contract-" + contract.id}-${type}${who}-${safe(span)}.csv`;
}

/**
 * The pickers for the Reports screen: every party paid on this contract plus
 * every vendor stint, with a phone number when a master knows it (for the
 * WhatsApp share), and the payment types actually used.
 */
async function options(contract) {
  const ctx = await load(contract, { stints: true, masters: true });
  const byName = new Map();
  const touch = (name) => {
    const k = normName(name);
    if (!k) return null;
    if (!byName.has(k)) byName.set(k, { name: String(name).trim().replace(/\s+/g, " "), payouts: 0, paid: 0, phone: null, vehicles: new Set(), stint: false });
    return byName.get(k);
  };
  for (const x of ctx.payouts) {
    const v = touch(x.party_name);
    if (!v) continue;
    v.payouts += 1;
    v.paid += num(x.amount);
    const d = x.driver_id ? ctx.driverById.get(x.driver_id) : null;
    const m = x.vendor_id ? ctx.vendorById.get(x.vendor_id) : null;
    v.phone = v.phone || phoneOf(m && m.phone) || phoneOf(d && d.phone_number);
    const veh = x.vehicle_id ? ctx.vehicleById.get(x.vehicle_id) : null;
    if (veh && veh.registration_number) v.vehicles.add(flatReg(veh.registration_number));
  }
  for (const s of ctx.stints || []) {
    // a stint already represented by a payout name keeps that name
    const owner = [...byName.values()].find((v) => stintsFor(ctx, normName(v.name), ctx.payouts.filter((x) => normName(x.party_name) === normName(v.name))).some((st) => st.id === s.id));
    const v = owner || touch(s.name);
    if (!v) continue;
    v.stint = true;
    if (s.vehicle_no) v.vehicles.add(flatReg(s.vehicle_no));
    const m = s.vendor_id ? ctx.vendorById.get(s.vendor_id) : null;
    v.phone = v.phone || phoneOf(m && m.phone);
  }
  // last resort for a phone: exactly one master row with the same name. Only
  // the names still without a phone are asked for (never the whole master).
  const missing = [...byName.values()].filter((v) => !v.phone);
  if (missing.length) {
    const names = [...new Set(missing.map((v) => v.name))];
    const [vs, ds] = await Promise.all([
      models.vendors.findAll({ where: { tenant_id: contract.tenant_id, name: { [Op.in]: names } }, attributes: ["name", "phone"], raw: true }),
      models.drivers.findAll({ where: { tenant_id: contract.tenant_id, name: { [Op.in]: names } }, attributes: ["name", "phone_number"], raw: true }),
    ]);
    for (const v of missing) {
      const k = normName(v.name);
      const hv = vs.filter((x) => normName(x.name) === k && phoneOf(x.phone));
      const hd = ds.filter((x) => normName(x.name) === k && phoneOf(x.phone_number));
      if (hv.length === 1) v.phone = phoneOf(hv[0].phone);
      else if (!hv.length && hd.length === 1) v.phone = phoneOf(hd[0].phone_number);
    }
  }
  const vendors = [...byName.values()]
    .map((v) => ({ name: v.name, payouts: v.payouts, paid: r2(v.paid), phone: v.phone, vehicles: [...v.vehicles], has_stint: v.stint }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  const payTypes = [...new Set(ctx.payouts.map((x) => x.pay_type).filter(Boolean))]
    .map((k) => ({ key: k, label: payTypeLabel(k) }));
  const dates = [
    ...ctx.invoices.map((i) => ctx.invDate(i)),
    ...ctx.payouts.map((x) => ctx.payDate(x)),
  ].filter(Boolean).sort();
  return {
    contract: { id: contract.id, gemc_no: contract.gemc_no, department: await departmentOf(contract), city: contract.city || null },
    vendors,
    pay_types: payTypes,
    data_span: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
    counts: { cycles: ctx.cycles.length, invoices: ctx.invoices.length, payouts: ctx.payouts.length },
  };
}

/** An Indian mobile as 91XXXXXXXXXX for wa.me, or null. */
function phoneOf(raw) {
  const d = String(raw || "").replace(/\D+/g, "");
  if (d.length === 10 && /^[6-9]/.test(d)) return "91" + d;
  if (d.length === 12 && d.startsWith("91") && /^[6-9]/.test(d.slice(2))) return d;
  if (d.length === 11 && d.startsWith("0") && /^[6-9]/.test(d.slice(1))) return "91" + d.slice(1);
  return null;
}

/** Does this vendor appear on this contract (paid, or on a stint)? */
async function vendorKnown(contract, vendor) {
  const k = normName(vendor);
  if (!k) return null;
  const where = { tenant_id: contract.tenant_id, contract_id: contract.id };
  const [pays, stints] = await Promise.all([
    models.gov_payouts.findAll({ where, attributes: ["party_name"], raw: true }),
    models.gov_contract_vendors.findAll({ where, attributes: ["name"], raw: true }),
  ]);
  const hit = pays.find((x) => normName(x.party_name) === k) || stints.find((s) => normName(s.name) === k);
  return hit ? String(hit.party_name || hit.name).trim().replace(/\s+/g, " ") : null;
}

/**
 * The vendor statement as a vendor may see it through a share link: that
 * vendor's cycles and payments for the shared period, and nothing else. No
 * margin, no other vendor, no department money. Figures only: the notes and
 * KPI sub-texts of the office report ("add it on the vendor's stint", "not
 * recorded") are written for the office and are left out here.
 */
async function publicVendorStatement(contract, { vendor, from, to }) {
  const rep = await build(contract, "vendor-statement", { vendor, from: from || "", to: to || "" });
  const pick = (t) => ({ headers: t.headers, types: t.types, rows: t.rows, totals_row: t.totals_row });
  return {
    vendor: rep.vendor,
    vehicles: rep.vehicles,
    contract: { ref: contract.gemc_no, department: await departmentOf(contract), city: contract.city || null },
    period: { from: from || null, to: to || null },
    ...pick(rep),
    totals: {
      agreed: rep.summary.agreed, paid: rep.summary.paid, tds: rep.summary.tds,
      net_paid: rep.summary.net_paid, penalty: rep.summary.penalty, balance: rep.summary.balance,
    },
    payments: pick(rep.detail),
  };
}

module.exports = {
  TYPES, TITLES, PAY_TYPES, ReportError,
  build, csvOf, csvFilename, options, vendorKnown, publicVendorStatement,
  _internals: { parsePeriod, labelMonthEnd, phoneOf, normName, isoOrNull },
  cycleHelpers: { cycleWindow, normaliseMonthLabel, windowForLabel, MONTHS_LONG },
};
