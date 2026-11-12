"use strict";
/**
 * INVOICES: one workspace for every invoice the company raises:
 * /admin/v1/invoices (mounted after admin auth; guard rule in modules.js).
 *
 *   GET    /                    list + money summary (filters: status, segment, client_id, gov_contract_id, q)
 *   GET    /meta                our own billing identity (the "From" block) + defaults
 *   GET    /clients?q=          clients to bill, with GSTIN registrations and credit days
 *   GET    /prefill/gov/:id     a draft prefilled from a government contract
 *   GET    /summary/gov/:id     contract money: value, invoiced, received, advances, outstanding
 *   GET    /advances            advances parked by a client / contract
 *   POST   /advances            record an advance received
 *   POST   /                    create a DRAFT (free lines)
 *   GET    /:id                 the document, lines, payments, notes, linked contract
 *   PATCH  /:id                 edit a draft
 *   DELETE /:id                 discard a draft
 *   POST   /:id/issue           allot the number, lock, post, book the contract line
 *   POST   /:id/payments        record money: cash + TDS withheld + advance adjusted
 *   POST   /:id/note            credit / debit note (admins)
 *   POST   /:id/send            send the invoice to the client (notification rules)
 *   GET    /:id/pdf             the invoice PDF
 *
 * Corporate trip invoicing keeps its own screen (routes/corporate.js) and the
 * same tables, so its invoices appear here too.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models } = require("../db");
const { requireTenant, needTenant } = require("../services/require-tenant");
const audit = require("../services/audit");
const { callerIsAdmin } = require("../services/access");
const invoiceNo = require("../services/invoice-no");
const ledger = require("../services/ledger");
const notify = require("../services/notify");
const invoiceDoc = require("../services/invoice-doc");
const letterhead = require("../services/letterhead");
const E = require("../services/invoice-engine");

const { r2, today } = E;
const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
const sc = (req, where = {}) => (req.tenantId == null ? where : { ...where, tenant_id: req.tenantId });
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  if (!e.status) console.error("[invoices]", req.method, req.path, e.message);
  return fail(res, e.status || 500, e.status ? e.message : "Something went wrong: " + e.message);
});
// QA-2026-11: every route here reads or writes one company's invoices. Platform
// staff with no company chosen get 400 TENANT_REQUIRED instead of every
// tenant's invoices at once (sc() is unscoped when tenantId is null).
router.use(needTenant);
const DOC_TYPES = ["tax_invoice", "bill_of_supply", "proforma"];
const INV_AUDIT = ["invoice_no", "status", "doc_type", "client_id", "subtotal", "gst", "total", "amount_paid", "advance_adjusted", "invoice_date", "due_date", "locked"];
const addDays = (ymd, n) => new Date(new Date(`${ymd}T00:00:00Z`).getTime() + (Number(n) || 0) * 86400000).toISOString().slice(0, 10);
const money = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** Our own identity on the invoice: the tenant's legal details, never a hard-coded company. */
function supplierOf(t) {
  if (!t) return null;
  return {
    name: t.legal_name || t.name, gstin: t.gstin || null, pan: t.pan || null,
    address: [t.address_line1, t.address_line2, t.city, t.state, t.pincode].filter(Boolean).join(", ") || null,
    state: t.state || null, phone: t.billing_phone || t.support_phone || null, email: t.billing_email || t.support_email || null,
    bank: t.bank_account_no ? {
      name: t.bank_name, account_name: t.bank_account_name, account_no: t.bank_account_no,
      branch: t.bank_branch, ifsc: t.bank_ifsc,
    } : null,
    terms: t.invoice_terms || null, notes: t.invoice_notes || null,
    gst_pct: t.gst_pct != null ? Number(t.gst_pct) : 5, sac: t.hsn_sac || "9966",
  };
}

const clientView = (c, regs = []) => c && ({
  id: c.id, name: c.name, segment: c.segment, gstin: c.gstin, pan: c.pan, address: c.address,
  state: c.home_state || c.state || null, city: c.city, email: c.email, phone: c.phone,
  credit_days: c.credit_days ?? 30, rcm: !!c.rcm, contract_ref: c.contract_ref || c.work_order_no || null,
  sub_dept: c.sub_dept || null,
  gst_registrations: regs.map((g) => ({ id: g.id, gstin: g.gstin, state: g.state, address: g.address, label: g.label, is_default: !!g.is_default })),
});

/** One row of the list: the money, the status in words, the client. */
function rowView(inv, on, noteNet = 0) {
  const c = inv.customer;
  return {
    id: inv.id, invoice_no: inv.invoice_no, doc_type: inv.doc_type || "tax_invoice",
    status: E.displayStatus(inv, on, noteNet), raw_status: inv.status,
    segment: inv.segment || c?.segment || "corporate",
    client_id: inv.client_id, client_name: c?.name || "-",
    contract_ref: inv.contract_ref || null, gov_contract_id: inv.gov_contract_id || null,
    period_label: inv.period_label, invoice_date: inv.invoice_date, due_date: inv.due_date,
    subtotal: r2(inv.subtotal), gst: r2(inv.gst), total: r2(inv.total),
    paid: r2(inv.amount_paid), balance: E.balanceOf(inv, noteNet), notes_net: noteNet,
    source: inv.source || (inv.trip_count ? "trips" : null), zoho_push_status: inv.zoho_push_status || null,
    sent_at: inv.sent_at || null,
  };
}

// ── list ────────────────────────────────────────────────────────────────────
// ── QA-2026-11 P2: one register over every invoice source ──────────────────
/**
 * The company raises invoices in four places: corporate_invoices (corporate,
 * government via the engine and manual), gov_invoices that predate the engine
 * (document_id empty, the migrated ledger), rental_invoices and retail booking
 * receipts (trip_bookings_offline_payment_settlement). One normalised row per
 * document: { id, segment, number, date, client, taxable, gst, total, received,
 * status, link }. Rows already represented by a corporate_invoices document are
 * not repeated.
 */
const REG_SEGMENTS = ["corporate", "government", "rental", "retail"];
async function registerRows(req, segment, { limit = 3000 } = {}) {
  const want = (k) => segment === "all" || !segment || segment === k;
  const out = [];
  const on = today();
  if (want("corporate") || want("government")) {
    const docs = await models.corporate_invoices.findAll({
      where: sc(req, { [Op.or]: [{ doc_type: { [Op.in]: DOC_TYPES } }, { doc_type: null }] }),
      include: [{ model: models.customers, attributes: ["id", "name", "segment"] }],
      order: [["invoice_date", "DESC"], ["id", "DESC"]], limit,
    });
    const nets = await E.noteNetFor(req.tenantId, docs.filter((d) => E.isOpenDoc(d)).map((d) => d.id));
    for (const d of docs) {
      const seg = d.gov_contract_id || (d.segment || d.customer?.segment) === "government" ? "government" : "corporate";
      if (!want(seg)) continue;
      out.push({
        id: `inv-${d.id}`, segment: seg, number: d.invoice_no || "Draft", date: d.invoice_date,
        client: d.customer?.name || "-", taxable: r2(d.subtotal), gst: r2(d.gst), total: r2(d.total),
        received: r2(d.amount_paid), status: E.displayStatus(d, on, nets.get(d.id) || 0),
        link: `/invoices/${d.id}`, source: "invoice",
      });
    }
  }
  if (want("government")) {
    const lines = await models.gov_invoices.findAll({
      where: sc(req, { document_id: null }), order: [["invoice_date", "DESC"], ["id", "DESC"]], limit, raw: true,
    });
    const cids = [...new Set(lines.map((l) => l.contract_id).filter(Boolean))];
    const contracts = cids.length ? await models.gov_contracts.findAll({
      where: sc(req, { id: cids }), attributes: ["id", "name", "gemc_no", "customer_id"],
      include: [{ model: models.customers, attributes: ["name"] }],
    }) : [];
    const cById = Object.fromEntries(contracts.map((c) => [c.id, c]));
    for (const l of lines) {
      const c = cById[l.contract_id];
      const gross = r2(l.gross), net = r2(Number(l.gross || 0) - Number(l.it_tds || 0) - Number(l.gst_tds || 0) - Number(l.other_ded || 0));
      out.push({
        id: `gov-${l.id}`, segment: "government", number: l.invoice_no || `Cycle ${l.cycle_id || "-"}`, date: l.invoice_date,
        client: c?.customer?.name || c?.name || "-", taxable: null, gst: null, total: gross,
        received: r2(l.received), status: l.status === "cancelled" ? "cancelled" : Number(l.received || 0) >= net - 1 ? "paid" : Number(l.received || 0) > 0 ? "partially_paid" : "unpaid",
        link: c ? `/gov/contracts/${c.id}` : "/gov/recon", source: "gov_ledger", contract: c?.gemc_no || null,
      });
    }
  }
  if (want("rental")) {
    const rinv = await models.rental_invoices.findAll({ where: sc(req, {}), order: [["id", "DESC"]], limit, raw: true });
    const bids = [...new Set(rinv.map((r) => r.booking_id).filter(Boolean))];
    const bookings = bids.length ? await models.rental_bookings.findAll({ where: sc(req, { id: bids }), attributes: ["id", "booking_no", "customer_ref", "advance_paid", "status"], raw: true }) : [];
    const bById = Object.fromEntries(bookings.map((b) => [b.id, b]));
    const rids = [...new Set(bookings.map((b) => b.customer_ref).filter(Boolean))];
    const riders = rids.length ? await models.rider_users.findAll({ where: { id: rids }, attributes: ["id", "name"], raw: true }).catch(() => []) : [];
    const rById = Object.fromEntries(riders.map((r) => [r.id, r]));
    const paidBy = {};
    if (bids.length) {
      const pays = await models.rental_payments.findAll({ where: sc(req, { booking_id: bids }), raw: true }).catch(() => []);
      for (const p of pays) if (!p.is_deposit && !/fail|reject|refund|pending|created/i.test(String(p.pay_status || ""))) paidBy[p.booking_id] = r2((paidBy[p.booking_id] || 0) + Number(p.amount || 0));
    }
    for (const r of rinv) {
      const b = bById[r.booking_id] || {};
      const rider = rById[b.customer_ref] || {};
      const received = r2(Math.min(Number(r.total || 0), paidBy[r.booking_id] || 0));
      out.push({
        id: `rent-${r.id}`, segment: "rental", number: r.invoice_no, date: String(r.created_at || "").slice(0, 10),
        client: rider.name || (b.booking_no ? `Booking ${b.booking_no}` : "-"),
        taxable: r2(r.taxable), gst: r2(Number(r.cgst || 0) + Number(r.sgst || 0) + Number(r.igst || 0)), total: r2(r.total),
        received, status: received >= Number(r.total || 0) - 0.5 ? "paid" : received > 0 ? "partially_paid" : "unpaid",
        link: "/w/vehicle_rental/reservations", source: "rental_invoice",
      });
    }
  }
  if (want("retail")) {
    const S = models.trip_bookings_offline_payment_settlement;
    const sums = await S.findAll({
      where: sc(req, {}), raw: true,
      attributes: ["trip_bookings_offline_id", [models.trip_bookings_offline.sequelize.fn("SUM", models.trip_bookings_offline.sequelize.col("amount")), "paid"],
        [models.trip_bookings_offline.sequelize.fn("MAX", models.trip_bookings_offline.sequelize.col("created_at")), "last_at"]],
      group: ["trip_bookings_offline_id"], order: [[models.trip_bookings_offline.sequelize.literal("last_at"), "DESC"]], limit,
    });
    const ids = sums.map((x) => x.trip_bookings_offline_id).filter(Boolean);
    const bookings = ids.length ? await models.trip_bookings_offline.findAll({
      where: sc(req, { id: ids }), raw: true,
      attributes: ["id", "order_id", "first_name", "last_name", "booked_date", "grand_total", "status"],
    }) : [];
    const bById = Object.fromEntries(bookings.map((b) => [b.id, b]));
    for (const x of sums) {
      const b = bById[x.trip_bookings_offline_id];
      if (!b) continue;
      const total = r2(b.grand_total), paid = r2(x.paid);
      out.push({
        id: `ret-${b.id}`, segment: "retail", number: b.order_id || `BK-${b.id}`, date: b.booked_date || String(x.last_at || "").slice(0, 10),
        client: [b.first_name, b.last_name].filter(Boolean).join(" ") || "-",
        // retail fares are GST-inclusive and the booking does not store the split
        taxable: null, gst: null, total, received: paid,
        status: Number(b.status) === 4 ? "cancelled" : paid >= total - 0.5 ? "paid" : paid > 0 ? "partially_paid" : "unpaid",
        link: `/bookings/${b.id}`, source: "retail_settlement",
      });
    }
  }
  out.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  const sum = (k, rows) => r2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0));
  const live = out.filter((r) => !["draft", "cancelled"].includes(r.status));
  const bySeg = Object.fromEntries(REG_SEGMENTS.map((k) => {
    const rows = live.filter((r) => r.segment === k);
    return [k, { count: rows.length, total: sum("total", rows), received: sum("received", rows) }];
  }));
  return { rows: out, summary: { count: out.length, total: sum("total", live), received: sum("received", live), by_segment: bySeg } };
}

// shared with Enterprise Core > Billing & Invoices (routes/core.js)
router.registerRows = registerRows;

router.get("/register", wrap(async (req, res) => {
  const seg = String(req.query.segment || "all");
  if (seg !== "all" && !REG_SEGMENTS.includes(seg)) return fail(res, 400, "segment must be corporate, government, rental, retail or all");
  const reg = await registerRows(req, seg);
  return ok(res, { register: reg.rows, register_summary: reg.summary, segment: seg });
}));

router.get("/", wrap(async (req, res) => {
  const on = today();
  const where = sc(req, {});
  const and = [{ [Op.or]: [{ doc_type: { [Op.in]: DOC_TYPES } }, { doc_type: null }] }];
  if (req.query.client_id) where.client_id = Number(req.query.client_id);
  if (req.query.gov_contract_id) where.gov_contract_id = Number(req.query.gov_contract_id);
  const q = String(req.query.q || "").trim();
  if (q) {
    const like = { [Op.like]: `%${q.replace(/[%_]/g, "")}%` };
    const clients = await models.customers.findAll({ where: sc(req, { name: like }), attributes: ["id"], limit: 200 });
    and.push({ [Op.or]: [{ invoice_no: like }, { contract_ref: like }, { period_label: like }, { client_id: clients.map((c) => c.id) }] });
  }
  where[Op.and] = and;
  const docs = await models.corporate_invoices.findAll({
    where, include: [{ model: models.customers, attributes: ["id", "name", "segment"] }],
    order: [["invoice_date", "DESC"], ["id", "DESC"]], limit: 1000,
  });
  const nets = await E.noteNetFor(req.tenantId, docs.filter((d) => E.isOpenDoc(d)).map((d) => d.id));
  let rows = docs.map((d) => rowView(d, on, nets.get(d.id) || 0));
  const seg = String(req.query.segment || "");
  if (seg && seg !== "all") rows = rows.filter((r) => r.segment === seg);
  const summary = {
    count: rows.length,
    drafts: rows.filter((r) => r.status === "draft").length,
    outstanding: r2(rows.filter((r) => ["unpaid", "partially_paid", "overdue"].includes(r.status)).reduce((s, r) => s + r.balance, 0)),
    overdue: r2(rows.filter((r) => r.status === "overdue").reduce((s, r) => s + r.balance, 0)),
    overdue_count: rows.filter((r) => r.status === "overdue").length,
    invoiced: r2(rows.filter((r) => !["draft", "cancelled", "proforma"].includes(r.status)).reduce((s, r) => s + r.total, 0)),
  };
  // money actually collected this month, from the receipts themselves
  const monthStart = `${on.slice(0, 7)}-01`;
  const recWhere = sc(req, { kind: "receipt", received_at: { [Op.gte]: monthStart } });
  const ids = new Set(rows.map((r) => r.id));
  const recs = await models.corporate_receipts.findAll({ where: recWhere, attributes: ["invoice_id", "amount", "tds_amount", "advance_applied"] });
  summary.collected_this_month = r2(recs.filter((r) => ids.has(r.invoice_id)).reduce((s, r) => s + (r.amount || 0), 0));
  const st = String(req.query.status || "");
  if (st === "open") rows = rows.filter((r) => ["unpaid", "partially_paid", "overdue"].includes(r.status));
  else if (st) rows = rows.filter((r) => r.status === st);
  // QA-2026-11 P2: segment=rental|retail|all (or register=1) adds the unified
  // register across every invoice source; corporate/government keep the
  // document list above unchanged, so existing callers see the same shape.
  if (["rental", "retail", "all"].includes(seg) || req.query.register === "1") {
    const reg = await registerRows(req, seg || "all");
    let regRows = reg.rows;
    if (st === "open") regRows = regRows.filter((r) => ["unpaid", "partially_paid", "overdue"].includes(r.status));
    else if (st) regRows = regRows.filter((r) => r.status === st);
    if (q) { const ql = q.toLowerCase(); regRows = regRows.filter((r) => `${r.number} ${r.client}`.toLowerCase().includes(ql)); }
    if (["rental", "retail"].includes(seg)) rows = [];
    return ok(res, { invoices: rows, summary, register: regRows, register_summary: reg.summary });
  }
  return ok(res, { invoices: rows, summary });
}));

// ── reference data ──────────────────────────────────────────────────────────
router.get("/meta", wrap(async (req, res) => {
  const t = req.tenantId != null ? await models.tenants.findByPk(req.tenantId) : null;
  return ok(res, {
    supplier: supplierOf(t),
    gst_rates: [0, 5, 12, 18, 28],
    units: ["month", "vehicle-month", "day", "trip", "km", "hour", "nos"],
    is_admin: await callerIsAdmin(req),
  });
}));

router.get("/clients", wrap(async (req, res) => {
  const q = String(req.query.q || "").trim().replace(/[%_]/g, "");
  const where = sc(req, { status: { [Op.ne]: 0 } });
  if (q) where.name = { [Op.like]: `%${q}%` };
  if (req.query.segment) where.segment = String(req.query.segment);
  if (req.query.id) where.id = Number(req.query.id);
  const rows = await models.customers.findAll({ where, order: [["name", "ASC"]], limit: 30 });
  const regs = rows.length ? await models.customer_gst_registrations.findAll({ where: sc(req, { customer_id: rows.map((r) => r.id), status: 1 }) }) : [];
  return ok(res, { clients: rows.map((c) => clientView(c, regs.filter((g) => g.customer_id === c.id))) });
}));

/** The next billing month for a contract, from its billing day and its last invoice. */
async function nextPeriod(req, c) {
  const last = await models.gov_cycles.findOne({ where: sc(req, { contract_id: c.id }), order: [["period_to", "DESC"], ["id", "DESC"]] });
  const monthName = (d) => d.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  if (last && last.period_to) {
    const from = addDays(String(last.period_to), 1);
    const f = new Date(`${from}T00:00:00Z`);
    const to = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate() - 1)).toISOString().slice(0, 10);
    return { from, to, label: monthName(new Date(`${to}T00:00:00Z`)) };
  }
  // calendar month before today when nothing is known yet
  const now = new Date();
  const f = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  return { from: f.toISOString().slice(0, 10), to: t.toISOString().slice(0, 10), label: monthName(f) };
}

router.get("/prefill/gov/:id", wrap(async (req, res) => {
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const client = c.customer_id ? await models.customers.findOne({ where: sc(req, { id: c.customer_id }) }) : null;
  const regs = client ? await models.customer_gst_registrations.findAll({ where: sc(req, { customer_id: client.id, status: 1 }) }) : [];
  const t = req.tenantId != null ? await models.tenants.findByPk(req.tenantId) : null;
  const sup = supplierOf(t);
  const deps = await models.gov_vehicle_deployments.findAll({ where: sc(req, { contract_id: c.id }), order: [["id", "ASC"]] });
  const vIds = deps.map((d) => d.vehicle_id).filter(Boolean);
  const vehicles = vIds.length ? await models.fleet_vehicles.findAll({ where: sc(req, { id: vIds }), attributes: ["id", "registration_number", "vehicle_class"] }) : [];
  const per = new Map(vehicles.map((v) => [v.id, v]));
  const p = await nextPeriod(req, c);
  const rate = Number(c.monthly_rate) || 0;
  const spec = c.vehicle_spec || "vehicle";
  const lines = deps.length
    ? deps.map((d) => {
        const v = per.get(d.vehicle_id);
        return {
          description: `Hiring of ${v?.vehicle_class || spec} with driver${v ? ` · ${v.registration_number}` : ""} · ${p.label}${c.km_included ? ` · up to ${c.km_included} km` : ""}`,
          sac: "9966", qty: 1, unit: "vehicle-month", rate, gst_pct: sup?.gst_pct ?? 5,
        };
      })
    : [{ description: `Hiring of ${spec} with driver · ${p.label}`, sac: "9966", qty: 1, unit: "vehicle-month", rate, gst_pct: sup?.gst_pct ?? 5 }];
  const advance = client ? await E.advanceBalance(req.tenantId, client.id, { govContractId: c.id }) : 0;
  return ok(res, {
    draft: {
      client_id: client?.id || null, gov_contract_id: c.id, contract_ref: c.gemc_no,
      doc_type: "tax_invoice", invoice_date: today(), due_date: addDays(today(), client?.credit_days ?? 30),
      period_label: p.label, period_from: p.from, period_to: p.to, lines,
      notes: `Contract ${c.gemc_no}${c.name ? ` · ${c.name}` : ""}${c.city ? ` · ${c.city}` : ""}`,
    },
    client: clientView(client, regs), contract: { id: c.id, gemc_no: c.gemc_no, name: c.name || null, city: c.city, monthly_rate: rate, vehicles: deps.length },
    advance_available: advance,
    missing: [
      !client && "This contract has no department (client) yet: set it on the contract first.",
      !rate && "The contract has no monthly rate: enter the rate on each line.",
      !deps.length && "No vehicles are deployed on this contract: one line was added for you to fill in.",
    ].filter(Boolean),
  });
}));

// ── contract money, from the invoices themselves ───────────────────────────
async function contractMoney(req, contractId) {
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: contractId }) });
  if (!c) return null;
  const lines = await models.gov_invoices.findAll({ where: sc(req, { contract_id: c.id }) });
  const live = lines.filter((l) => l.status !== "cancelled");
  const invoiced = r2(live.reduce((s, l) => s + Number(l.gross || 0), 0));
  const tds = r2(live.reduce((s, l) => s + Number(l.it_tds || 0) + Number(l.gst_tds || 0) + Number(l.other_ded || 0), 0));
  const received = r2(live.reduce((s, l) => s + Number(l.received || 0), 0));
  const open = live.filter((l) => l.status !== "received");
  const receivable = r2(open.reduce((s, l) => s + Math.max(0, Number(l.gross || 0) - Number(l.it_tds || 0) - Number(l.gst_tds || 0) - Number(l.other_ded || 0) - Number(l.received || 0)), 0));
  const recs = await models.corporate_receipts.findAll({ where: sc(req, { gov_contract_id: c.id }) });
  const advIn = r2(recs.filter((r) => r.kind === "advance").reduce((s, r) => s + (r.amount || 0), 0));
  const advUsed = r2(recs.filter((r) => r.kind === "receipt").reduce((s, r) => s + (r.advance_applied || 0), 0));
  return {
    contract_id: c.id, contract_value: c.contract_value != null ? r2(c.contract_value) : null,
    invoiced, tds_withheld: tds, received, outstanding: receivable,
    invoices: live.length, pending_invoices: open.length,
    advances_received: advIn, advances_adjusted: advUsed, advance_balance: r2(advIn - advUsed),
    // what is still due once the parked advance is used
    net_outstanding: r2(Math.max(0, receivable - (advIn - advUsed))),
  };
}
router.contractMoney = contractMoney;

router.get("/summary/gov/:id", wrap(async (req, res) => {
  const m = await contractMoney(req, req.params.id);
  if (!m) return fail(res, 404, "Contract not found");
  const advances = await models.corporate_receipts.findAll({
    where: sc(req, { gov_contract_id: Number(req.params.id) }), order: [["received_at", "DESC"], ["id", "DESC"]], limit: 100,
  });
  return ok(res, { summary: m, movements: advances });
}));

// ── advances ────────────────────────────────────────────────────────────────
router.get("/advances", wrap(async (req, res) => {
  const clientId = Number(req.query.client_id) || null;
  const contractId = Number(req.query.gov_contract_id) || null;
  if (!clientId && !contractId) return fail(res, 400, "client_id or gov_contract_id is required");
  const where = sc(req, { kind: "advance" });
  if (clientId) where.client_id = clientId;
  if (contractId) where.gov_contract_id = contractId;
  const rows = await models.corporate_receipts.findAll({ where, order: [["received_at", "DESC"], ["id", "DESC"]] });
  let cid = clientId;
  if (!cid && contractId) cid = (await models.gov_contracts.findOne({ where: sc(req, { id: contractId }), attributes: ["customer_id"] }))?.customer_id;
  return ok(res, { advances: rows, available: cid ? await E.advanceBalance(req.tenantId, cid, { govContractId: contractId || undefined }) : 0 });
}));

router.post("/advances", wrap(async (req, res) => {
  if (!requireTenant(req, res)) return;
  const b = req.body || {};
  let clientId = Number(b.client_id) || null;
  let contract = null;
  if (b.gov_contract_id) {
    contract = await models.gov_contracts.findOne({ where: sc(req, { id: b.gov_contract_id }) });
    if (!contract) return fail(res, 404, "Contract not found");
    clientId = clientId || contract.customer_id;
  }
  const client = clientId ? await models.customers.findOne({ where: sc(req, { id: clientId }) }) : null;
  if (!client) return fail(res, 400, "Choose the client the advance came from");
  const amount = r2(b.amount);
  if (amount <= 0) return fail(res, 400, "Enter the advance amount");
  if (!String(b.reference || "").trim()) return fail(res, 400, "UTR / cheque / reference number is required");
  const rc = await models.corporate_receipts.create({
    tenant_id: req.tenantId, client_id: client.id, gov_contract_id: contract?.id || null, kind: "advance",
    amount, mode: b.mode || "bank", reference: String(b.reference).trim(),
    received_at: b.received_at || today(), note: b.note ? String(b.note).slice(0, 255) : null,
    recorded_by: req.admin?.name || req.admin?.email,
  });
  ledger.postReceipt(req.tenantId, rc, req.admin?.name).catch((e) => console.warn("[ledger] advance failed:", e.message));
  await audit.log(req, { action: "invoice.advance_received", entity_type: "corporate_receipt", entity_id: rc.id, after: audit.snap(rc, ["client_id", "gov_contract_id", "kind", "amount", "mode", "reference", "received_at"]) });
  return ok(res, { advance: rc, available: await E.advanceBalance(req.tenantId, client.id, { govContractId: contract?.id || undefined }) });
}));

// ── drafts ──────────────────────────────────────────────────────────────────
async function draftFields(req, b, existing) {
  const client = await models.customers.findOne({ where: sc(req, { id: b.client_id ?? existing?.client_id }) });
  if (!client) { const e = new Error("Choose the client to bill"); e.status = 400; throw e; }
  let reg = null;
  if (b.gst_reg_id) {
    reg = await models.customer_gst_registrations.findOne({ where: sc(req, { id: b.gst_reg_id, customer_id: client.id, status: 1 }) });
    if (!reg) { const e = new Error("That GST registration is not on file for this client"); e.status = 400; throw e; }
  }
  let contract = null;
  const gcId = b.gov_contract_id !== undefined ? b.gov_contract_id : existing?.gov_contract_id;
  if (gcId) {
    contract = await models.gov_contracts.findOne({ where: sc(req, { id: gcId }) });
    if (!contract) { const e = new Error("Contract not found"); e.status = 404; throw e; }
  }
  const lines = Array.isArray(b.lines) ? b.lines.filter((l) => l && (String(l.description || "").trim() || Number(l.amount) || Number(l.rate))) : null;
  if (lines && lines.length > 200) { const e = new Error("An invoice can carry at most 200 lines"); e.status = 400; throw e; }
  const tenant = await models.tenants.findByPk(req.tenantId);
  const docType = DOC_TYPES.includes(b.doc_type) ? b.doc_type : (existing?.doc_type || "tax_invoice");
  // choosing (or clearing) a registration decides the place of supply afresh;
  // only an untouched draft keeps the one it had
  const keepOld = !("gst_reg_id" in b) && !("client_id" in b);
  const pos = reg?.state || b.place_of_supply || (keepOld ? existing?.place_of_supply : null) || client.home_state || client.state || null;
  const priced = E.priceDoc({ tenant, client, placeOfSupply: pos, lines: lines || [], docType });
  const invDate = b.invoice_date || existing?.invoice_date || today();
  return {
    client, priced, lines,
    fields: {
      client_id: client.id, doc_type: docType,
      segment: contract ? "government" : (client.segment || "corporate"),
      source: contract ? "gov_contract" : (existing?.source || "manual"),
      gov_contract_id: contract?.id || null,
      contract_ref: (b.contract_ref !== undefined ? b.contract_ref : existing?.contract_ref) || contract?.gemc_no || client.contract_ref || null,
      invoice_date: invDate,
      due_date: b.due_date || existing?.due_date || addDays(invDate, client.credit_days ?? 30),
      period_label: (b.period_label !== undefined ? b.period_label : existing?.period_label) || null,
      period_from: (b.period_from !== undefined ? b.period_from : existing?.period_from) || null,
      period_to: (b.period_to !== undefined ? b.period_to : existing?.period_to) || null,
      place_of_supply: priced.place_of_supply, buyer_gstin: reg?.gstin || client.gstin || null,
      supplier_gstin: tenant?.gstin || null, sac: tenant?.hsn_sac || "9966",
      notes: (b.notes !== undefined ? b.notes : existing?.notes) || null,
      subtotal: priced.subtotal, gst: priced.gst, cgst: priced.cgst, sgst: priced.sgst, igst: priced.igst,
      rcm: priced.rcm, round_off: priced.round_off, total: priced.total,
      trip_count: 0, updated_at: new Date(),
    },
  };
}
const lineRows = (req, invId, priced, lines) => priced.lines.map((l, i) => ({
  tenant_id: req.tenantId, invoice_id: invId, trip_id: null,
  description: l.description || "-", sac: l.sac, qty: l.qty, unit: l.unit, rate: l.rate,
  amount: l.amount, gst_pct: l.gst_pct, tax: l.tax,
  trip_date: lines[i]?.service_date || null,
}));

router.post("/", wrap(async (req, res) => {
  if (!requireTenant(req, res)) return;
  const { priced, lines, fields } = await draftFields(req, req.body || {});
  const doc = await models.corporate_invoices.sequelize.transaction(async (t) => {
    const d = await models.corporate_invoices.create({
      tenant_id: req.tenantId, invoice_no: null, status: "draft", amount_paid: 0, advance_adjusted: 0, locked: 0, ...fields,
    }, { transaction: t });
    if (lines && lines.length) await models.corporate_invoice_lines.bulkCreate(lineRows(req, d.id, priced, lines), { transaction: t });
    return d;
  });
  await audit.log(req, { action: "invoice.draft_created", entity_type: "corporate_invoice", entity_id: doc.id, after: audit.snap(doc, INV_AUDIT) });
  return ok(res, { invoice: doc });
}));

router.patch("/:id", wrap(async (req, res) => {
  if (!requireTenant(req, res)) return;
  const doc = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!doc) return fail(res, 404, "Invoice not found");
  if (doc.status !== "draft") return fail(res, 400, `${doc.invoice_no || "This invoice"} is issued: correct it with a credit or debit note`);
  const { priced, lines, fields } = await draftFields(req, req.body || {}, doc);
  const before = audit.snap(doc, INV_AUDIT);
  await models.corporate_invoices.sequelize.transaction(async (t) => {
    if (lines) {
      await models.corporate_invoice_lines.destroy({ where: sc(req, { invoice_id: doc.id }), transaction: t });
      if (lines.length) await models.corporate_invoice_lines.bulkCreate(lineRows(req, doc.id, priced, lines), { transaction: t });
    } else {
      // header-only edit: re-price the lines already on the draft
      const cur = await models.corporate_invoice_lines.findAll({ where: sc(req, { invoice_id: doc.id }), transaction: t });
      const tenant = await models.tenants.findByPk(req.tenantId);
      const p2 = E.priceDoc({ tenant, client: await models.customers.findByPk(fields.client_id), placeOfSupply: fields.place_of_supply, lines: cur.map((l) => l.toJSON()), docType: fields.doc_type });
      Object.assign(fields, { subtotal: p2.subtotal, gst: p2.gst, cgst: p2.cgst, sgst: p2.sgst, igst: p2.igst, round_off: p2.round_off, total: p2.total, rcm: p2.rcm });
    }
    await doc.update(fields, { transaction: t });
  });
  await audit.log(req, { action: "invoice.draft_edited", entity_type: "corporate_invoice", entity_id: doc.id, ...audit.diff(before, audit.snap(doc, INV_AUDIT)) });
  return ok(res, { invoice: doc });
}));

router.delete("/:id", wrap(async (req, res) => {
  if (!requireTenant(req, res)) return;
  const doc = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!doc) return fail(res, 404, "Invoice not found");
  if (doc.status !== "draft") return fail(res, 400, "Only a draft can be discarded; an issued invoice is corrected with a credit note");
  const before = audit.snap(doc, INV_AUDIT);
  await models.corporate_invoice_lines.destroy({ where: sc(req, { invoice_id: doc.id }) });
  await doc.destroy();
  await audit.log(req, { action: "invoice.draft_discarded", entity_type: "corporate_invoice", entity_id: before.id || req.params.id, before });
  return ok(res, { removed: true });
}));

// ── one document ───────────────────────────────────────────────────────────
router.get("/:id", wrap(async (req, res) => {
  const doc = await models.corporate_invoices.findOne({
    where: sc(req, { id: req.params.id }),
    include: [{ model: models.customers }, { model: models.corporate_invoice_lines }],
  });
  if (!doc) return fail(res, 404, "Invoice not found");
  const [notes, receipts, regs, govLine, tenant] = await Promise.all([
    models.corporate_invoices.findAll({ where: sc(req, { parent_invoice_id: doc.id }), order: [["id", "ASC"]] }),
    models.corporate_receipts.findAll({ where: sc(req, { invoice_id: doc.id }), order: [["received_at", "ASC"], ["id", "ASC"]] }),
    models.customer_gst_registrations.findAll({ where: sc(req, { customer_id: doc.client_id, status: 1 }) }),
    models.gov_invoices.findOne({ where: sc(req, { document_id: doc.id }) }),
    req.tenantId != null ? models.tenants.findByPk(req.tenantId) : null,
  ]);
  const contract = doc.gov_contract_id
    ? await models.gov_contracts.findOne({ where: sc(req, { id: doc.gov_contract_id }), attributes: ["id", "gemc_no", "name", "city"] })
    : null;
  const lines = (doc.corporate_invoice_lines || []).map((l) => l.toJSON()).sort((a, b) => a.id - b.id);
  const j = doc.toJSON(); delete j.corporate_invoice_lines; delete j.customer;
  const noteNet = r2(notes.filter((n) => n.status !== "cancelled")
    .reduce((s, n) => s + (n.doc_type === "credit_note" ? 1 : n.doc_type === "debit_note" ? -1 : 0) * (n.total || 0), 0));
  return ok(res, {
    invoice: { ...j, display_status: E.displayStatus(doc, today(), noteNet), balance: E.balanceOf(doc, noteNet), notes_net: noteNet },
    lines, receipts, notes, client: clientView(doc.customer, regs), supplier: supplierOf(tenant),
    contract, gov_line: govLine,
    advance_available: await E.advanceBalance(req.tenantId, doc.client_id, { govContractId: doc.gov_contract_id || undefined }),
    can_admin: await callerIsAdmin(req),
  });
}));

router.post("/:id/issue", wrap(async (req, res) => {
  if (!requireTenant(req, res)) return;
  const doc = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!doc) return fail(res, 404, "Invoice not found");
  if (doc.status !== "draft") return fail(res, 400, `${doc.invoice_no} is already issued`);
  const before = audit.snap(doc, INV_AUDIT);
  await E.issueDraft({ req, doc, applyAdvance: req.body?.apply_advance, allowSecond: req.body?.allow_second });
  await audit.log(req, { action: "invoice.issued", entity_type: "corporate_invoice", entity_id: doc.id, ...audit.diff(before, audit.snap(doc, INV_AUDIT)) });
  return ok(res, { invoice: doc });
}));

router.post("/:id/payments", wrap(async (req, res) => {
  if (!requireTenant(req, res)) return;
  const doc = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!doc) return fail(res, 404, "Invoice not found");
  const before = audit.snap(doc, ["invoice_no", "status", "amount_paid", "advance_adjusted"]);
  const receipt = await E.recordPayment({ req, doc, body: req.body || {} });
  await audit.log(req, {
    action: "invoice.payment_recorded", entity_type: "corporate_invoice", entity_id: doc.id, before,
    after: { ...audit.snap(doc, ["invoice_no", "status", "amount_paid", "advance_adjusted"]), receipt: audit.snap(receipt, ["id", "amount", "tds_amount", "advance_applied", "mode", "reference", "received_at"]) },
  });
  const net = (await E.noteNetFor(req.tenantId, [doc.id])).get(doc.id) || 0;
  return ok(res, { receipt, invoice: doc, balance: E.balanceOf(doc, net) });
}));

router.post("/:id/note", wrap(async (req, res) => {
  if (!requireTenant(req, res)) return;
  if (!(await callerIsAdmin(req))) return fail(res, 403, "Only an admin can raise a credit or debit note");
  const parent = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!parent) return fail(res, 404, "Invoice not found");
  if (!["tax_invoice", "bill_of_supply", null].includes(parent.doc_type) || ["draft", "cancelled"].includes(parent.status)) {
    return fail(res, 400, "Notes are raised against an issued tax invoice / bill of supply");
  }
  const kind = req.body?.kind === "debit" ? "debit_note" : "credit_note";
  const taxable = r2(req.body?.amount);
  if (taxable <= 0) return fail(res, 400, "Enter the taxable value of the note");
  if (!String(req.body?.reason || "").trim()) return fail(res, 400, "Give the reason: it is printed on the note and reported in GSTR-1");
  if (kind === "credit_note") {
    // all credit notes together can never take back more than was invoiced
    const prior = await models.corporate_invoices.findAll({
      where: sc(req, { parent_invoice_id: parent.id, doc_type: "credit_note", status: { [Op.ne]: "cancelled" } }), attributes: ["subtotal"],
    });
    const room = r2((parent.subtotal || 0) - prior.reduce((s, n) => s + (n.subtotal || 0), 0));
    if (taxable > room + 0.01) return fail(res, 400, prior.length
      ? `Only ₹${money(room)} of taxable value is left to credit on ${parent.invoice_no} after its earlier credit notes`
      : `A credit note cannot exceed the invoice's taxable value (₹${money(parent.subtotal)})`);
  }
  // GST follows the parent's own split at the rate of its TAXED lines: an exempt
  // reimbursement (toll at 0%) on the invoice must not dilute the note's tax
  const plines = await models.corporate_invoice_lines.findAll({ where: sc(req, { invoice_id: parent.id }), attributes: ["amount", "gst_pct"] });
  const taxedBase = plines.filter((l) => Number(l.gst_pct) > 0).reduce((s, l) => s + Number(l.amount || 0), 0) || parent.subtotal || 0;
  const ratio = taxedBase > 0 ? taxable / taxedBase : 0;
  const part = (n) => r2((n || 0) * ratio);
  const cgst = part(parent.cgst), sgst = part(parent.sgst), igst = part(parent.igst);
  const tax = r2(cgst + sgst + igst);
  const no = await invoiceNo.nextDocNo(req.tenantId, kind);
  const note = await models.corporate_invoices.create({
    tenant_id: req.tenantId, invoice_no: no.invoice_no, client_id: parent.client_id,
    doc_type: kind, parent_invoice_id: parent.id, reason: String(req.body.reason).slice(0, 255),
    sac: parent.sac, invoice_date: today(), place_of_supply: parent.place_of_supply,
    supplier_gstin: parent.supplier_gstin, buyer_gstin: parent.buyer_gstin, rcm: parent.rcm,
    cgst, sgst, igst, subtotal: taxable, gst: tax, total: r2(taxable + tax),
    period_label: parent.period_label, segment: parent.segment, gov_contract_id: parent.gov_contract_id,
    contract_ref: parent.contract_ref, status: "issued", issued_at: new Date(), locked: 1, locked_at: new Date(),
    locked_by: req.admin?.name || null,
  });
  try { await ledger.postNote(req.tenantId, note, req.admin?.name); }
  catch (e) { console.warn("[ledger] note posting failed:", e.message); }
  // a credit note lowers what the government line expects (debit raises it)
  const line = parent.gov_contract_id ? await models.gov_invoices.findOne({ where: sc(req, { document_id: parent.id }) }) : null;
  if (line) {
    const sign = kind === "credit_note" ? -1 : 1;
    const gross = r2(Number(line.gross || 0) + sign * note.total);
    const it = r2(Number(line.it_tds || 0) + sign * (taxable * E.GOV_IT_TDS_PCT) / 100);
    const gt = Number(line.gst_tds || 0) > 0 ? r2(Number(line.gst_tds) + sign * (taxable * E.GOV_GST_TDS_PCT) / 100) : 0;
    await line.update({ gross, it_tds: it, gst_tds: gt, net: r2(gross - it - gt - Number(line.other_ded || 0)) });
  }
  await audit.log(req, { action: `invoice.${kind}`, entity_type: "corporate_invoice", entity_id: parent.id, after: audit.snap(note, ["id", "invoice_no", "doc_type", "subtotal", "gst", "total", "reason"]) });
  return ok(res, { note });
}));

router.post("/:id/send", wrap(async (req, res) => {
  if (!requireTenant(req, res)) return;
  const doc = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }), include: [{ model: models.customers }] });
  if (!doc) return fail(res, 404, "Invoice not found");
  if (doc.status === "draft") return fail(res, 400, "Issue the invoice before sending it");
  const c = doc.customer;
  const emitted = await notify.emit(req, "corp.invoice_generated", {
    entity: { type: "corporate_invoice", id: doc.id },
    hints: { customer_id: doc.client_id },
    // the client's accounts desk; their saved contacts are found through customer_id
    direct: { accounts: { name: c?.name || "", phone: c?.phone || null, email: req.body?.email || c?.email || null } },
    vars: {
      client_name: c?.name || "", invoice_number: doc.invoice_no, invoice_date: doc.invoice_date,
      due_date: doc.due_date, period: doc.period_label || "", trip_count: doc.trip_count || 0,
      invoice_total: money(doc.total), balance_due: money(E.balanceOf(doc, (await E.noteNetFor(req.tenantId, [doc.id])).get(doc.id) || 0)), invoice_link: "",
    },
  });
  const rows = (emitted?.rows || []).map((r) => ({ channel: r.channel, to: r.recipient_name || r.recipient_contact || r.recipient_role, status: r.status, error: r.error || null }));
  const sentAny = rows.some((r) => ["sent", "delivered", "queued", "pending"].includes(r.status));
  if (sentAny) await doc.update({ sent_at: new Date(), sent_to: rows.filter((r) => ["sent", "delivered", "queued", "pending"].includes(r.status)).map((r) => `${r.channel}:${r.to}`).join(", ").slice(0, 200) });
  return ok(res, { sent: sentAny, deliveries: rows, reason: emitted?.reason || null });
}));

router.get("/:id/pdf", wrap(async (req, res) => {
  if (!requireTenant(req, res)) return;
  const inv = await models.corporate_invoices.findOne({
    where: sc(req, { id: req.params.id }),
    include: [{ model: models.customers }, { model: models.corporate_invoice_lines }],
  });
  if (!inv) return fail(res, 404, "Invoice not found");
  const tenant = await models.tenants.findByPk(req.tenantId);
  const parent = inv.parent_invoice_id ? await models.corporate_invoices.findOne({ where: sc(req, { id: inv.parent_invoice_id }) }) : null;
  const noteNet = (await E.noteNetFor(req.tenantId, [inv.id])).get(inv.id) || 0;
  const buf = invoiceDoc.consolidatedInvoice({
    tenant: tenant ? await letterhead.withLogo(tenant.toJSON()) : { name: "Zenia Fleets" },
    client: inv.customer ? inv.customer.toJSON() : null,
    invoice: inv.toJSON(),
    lines: (inv.corporate_invoice_lines || []).map((l) => l.toJSON()).sort((a, b) => a.id - b.id),
    parent: parent ? parent.toJSON() : null,
    noteNet,
  });
  const name = `${inv.invoice_no || `DRAFT-${inv.id}`}.pdf`.replace(/[^A-Za-z0-9._-]/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${name}"`);
  return res.end(buf);
}));

module.exports = router;
