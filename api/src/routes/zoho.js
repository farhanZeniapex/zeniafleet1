"use strict";
/**
 * /admin/v1/zoho: the Zoho Books mirror.
 *
 * Read-only by design. Zenia shows what the accountant raised; it does not raise
 * or edit invoices. The one thing an operator CAN change here is which list a
 * customer belongs in, because that is a Zenia decision (which workspace shows
 * them), not a Zoho one.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const fs = require("fs");
const path = require("path");
const { models, sequelize } = require("../db");
const zoho = require("../services/zoho");
const { isZohoTenant, ZOHO_OTHER_COMPANY } = require("../services/zoho-push");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });

// Sequelize returns DECIMAL as a string. Cast once, here, so no screen has to
// remember that "1000.00" + "1.00" is "1000.001.00".
const money = (v) => (v == null ? null : Number(v));
const SEGMENTS = ["government", "corporate", "retail"];

/** Captured line-item samples; see the note inside the file. */
let SAMPLES = null;
function samples() {
  if (SAMPLES) return SAMPLES;
  try {
    SAMPLES = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "data", "zoho-invoice-details.json"), "utf8"));
  } catch { SAMPLES = {}; }
  return SAMPLES;
}

// QA-2026-11: the Zoho mirror holds one company's invoices; platform staff name
// the company (tenant_id) or get 400 TENANT_REQUIRED, never every tenant's rows.
router.use((req, res, next) => {
  if (req.path === "/status" || req.path === "/sync") return next();
  return require("../services/require-tenant").needTenant(req, res, next);
});
function scoped(req, where = {}) {
  if (req.tenantId == null) return where;
  return { ...where, tenant_id: req.tenantId };
}

// This server's Zoho org belongs to one company (see services/zoho-push.js).
// That company and platform staff may sync from it; every other company is
// told so plainly and nothing reaches the other company's book.
const ownsZoho = (req) => req.admin?.role === "platform_admin" || isZohoTenant(req.tenantId);

// Corporate billing is Zenia's own book.  When this tenant cannot use the
// server's Zoho connection, the customer/invoice screen must still show the
// invoices raised locally instead of pretending that the tenant has no data.
async function localCorporateInvoices(req, where = {}) {
  const rows = await models.corporate_invoices.findAll({
    where: scoped(req, where),
    include: [{ model: models.customers, attributes: ["id", "name", "segment", "gstin", "home_state"] }],
    order: [["invoice_date", "DESC"], ["id", "DESC"]],
  });
  return rows.filter((r) => !r.segment || r.segment === "corporate").map((r) => {
    const c = r.customer;
    return {
      id: `local:${r.id}`,
      local_invoice_id: r.id,
      zoho_invoice_id: null,
      invoice_number: r.invoice_no || `LOCAL-${r.id}`,
      customer_id: r.client_id,
      customer_name: String(c?.name || "").trim(),
      segment: "corporate",
      date: r.invoice_date || r.issued_at || r.created_at,
      due_date: r.due_date,
      status: r.status,
      sub_total: money(r.subtotal),
      tax_total: money(r.gst),
      adjustment: money(r.round_off),
      total: money(r.total),
      balance: Math.max(0, money(r.total) - money(r.amount_paid)),
      gst_no: c?.gstin || r.buyer_gstin || null,
      place_of_supply: r.place_of_supply || c?.home_state || null,
      vehicle_no: null, vehicle_type: null,
      period_start: r.period_from, period_end: r.period_to,
      total_days: null, contract_no: r.contract_ref,
      rcm: r.rcm, salesperson: null,
      source: "local",
      has_detail: true,
    };
  });
}

function localInvoiceDetail(r, c, lines = []) {
  const invoice = {
    id: `local:${r.id}`, local_invoice_id: r.id, zoho_invoice_id: null,
    invoice_number: r.invoice_no || `LOCAL-${r.id}`, customer_id: r.client_id,
    customer_name: String(c?.name || "").trim(), segment: "corporate",
    date: r.invoice_date || r.issued_at || r.created_at, due_date: r.due_date,
    status: r.status, sub_total: money(r.subtotal), tax_total: money(r.gst),
    adjustment: money(r.round_off), total: money(r.total),
    balance: Math.max(0, money(r.total) - money(r.amount_paid)),
    gst_no: c?.gstin || r.buyer_gstin || null,
    place_of_supply: r.place_of_supply || c?.home_state || null,
    tax_specification: r.igst > 0 ? "inter" : "intra", gst_treatment: null,
    vehicle_no: null, vehicle_type: null, period_start: r.period_from,
    period_end: r.period_to, total_days: null, contract_no: r.contract_ref,
    rcm: r.rcm, salesperson: null, billing_address: c?.address ? { address: c.address } : null,
    reference_number: null, synced_at: r.updated_at, source: "local",
  };
  return { invoice, detail: {
    line_items: lines.map((l) => ({ name: l.description, description: l.description,
      hsn_or_sac: l.sac, quantity: l.qty || 1, rate: l.rate || l.amount,
      item_total: l.amount, line_item_taxes: l.tax ? [{ tax_name: "GST", tax_amount: l.tax }] : [] })),
    sub_total: money(r.subtotal), taxes: r.gst ? [{ tax_name: "GST", tax_amount: money(r.gst) }] : [],
    notes: r.notes || null,
  }, has_detail: true, can_refresh: false };
}

// ---------------------------------------------------------------- connection
router.get("/status", async (req, res) => {
  const rows = await models.zoho_invoices.findAll({
    where: scoped(req, {}),
    attributes: [
      [sequelize.fn("COUNT", sequelize.col("id")), "n"],
      [sequelize.fn("SUM", sequelize.col("total")), "invoiced"],
      [sequelize.fn("SUM", sequelize.col("balance")), "outstanding"],
      [sequelize.fn("MAX", sequelize.col("synced_at")), "synced_at"],
    ],
    raw: true,
  });
  const s = rows[0] || {};
  if (!ownsZoho(req)) {
    // Another company's connection: never report it as this company's, and
    // never show that company's org id.
    const local = await models.corporate_invoices.findAll({ where: scoped(req, {}), raw: true });
    const localInvoiced = local.reduce((n, r) => n + Number(r.total || 0), 0);
    const localOutstanding = local.reduce((n, r) => n + Math.max(0, Number(r.total || 0) - Number(r.amount_paid || 0)), 0);
    return ok(res, {
      connected: false, other_company: true, provider: "Zenia local billing", provider_short: "Local", org_id: null,
      invoices: local.length || Number(s.n) || 0,
      invoiced: local.length ? localInvoiced : (money(s.invoiced) || 0),
      outstanding: local.length ? localOutstanding : (money(s.outstanding) || 0),
      synced_at: s.synced_at || null,
      note: local.length
        ? `${ZOHO_OTHER_COMPANY} Showing this company's local corporate invoices below.`
        : ZOHO_OTHER_COMPANY,
    });
  }
  return ok(res, {
    connected: zoho.isConfigured(),
    // The product is provider-neutral: screens say "the accounting book" and
    // show THIS name only as the small provenance sign. A Tally connector
    // would report Tally here and every screen would follow.
    provider: "Zoho Books",
    provider_short: "Zoho",
    org_id: zoho.orgId() || null,
    invoices: Number(s.n) || 0,
    invoiced: money(s.invoiced) || 0,
    outstanding: money(s.outstanding) || 0,
    synced_at: s.synced_at || null,
    // Said plainly rather than left for someone to discover: the figures are a
    // snapshot until credentials exist, and a stale figure presented as live is
    // worse than no figure.
    note: zoho.isConfigured()
      ? "Live connection configured: refresh pulls current data from Zoho Books."
      : "Showing an imported snapshot. Add Zoho credentials on the server to refresh automatically.",
  });
});

// ---------------------------------------------------------------- sync
/**
 * Pull current data straight from Zoho Books: no MCP, no snapshot file.
 * Runs the same import that seeded the mirror (re-runnable, keeps human
 * segment corrections), as a child process so a Zoho outage can't wedge
 * the API worker.
 */
router.post("/sync", async (req, res) => {
  if (!ownsZoho(req)) return fail(res, 403, ZOHO_OTHER_COMPANY);
  if (!zoho.isConfigured()) {
    const missing = ["ZOHO_CLIENT_ID", "ZOHO_CLIENT_SECRET", "ZOHO_REFRESH_TOKEN", "ZOHO_ORG_ID"]
      .filter((k) => !process.env[k]);
    return fail(res, 400,
      `Zoho API is not connected: add ${missing.join(", ")} to api/.env on the server. ` +
      `(Zoho API console → Self Client → generate a refresh token with ZohoBooks.fullaccess.all scope.)`);
  }
  const { execFile } = require("child_process");
  const path = require("path");
  await new Promise((resolve) => {
    execFile("node", [path.join(__dirname, "..", "import-zoho.js"), "--live"],
      { cwd: path.join(__dirname, "..", ".."), timeout: 180000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          return resolve(fail(res, 502, `Sync failed: ${String(stderr || err.message).slice(-300)}`));
        }
        const tail = String(stdout).trim().split("\n").slice(-8);
        resolve(ok(res, { synced: true, summary: tail }));
      });
  });
});

// ---------------------------------------------------------------- customers
/**
 * The customer list for a workspace, with what each one has actually been
 * invoiced and still owes: joined from the mirror rather than from the
 * contact's stored balance, so the list and the invoices under it always agree.
 */
router.get("/customers", async (req, res) => {
  const segment = req.query.segment;
  if (segment && !SEGMENTS.includes(segment)) return fail(res, 400, "Unknown segment");

  const where = scoped(req, { account_code: { [Op.like]: "zoho:%" } });
  if (segment) where.segment = segment;
  if (req.query.q) where.name = { [Op.like]: `%${req.query.q}%` };

  const customers = await models.customers.findAll({
    where, order: [["name", "ASC"]], limit: 500,
  });

  // A tenant without its own Zoho connection still owns its Zenia invoices.
  // Return them in the same shape as the mirror so the existing screen can
  // render the real customer totals and does not show a misleading empty list.
  if (!ownsZoho(req)) {
    const localCustomers = await models.customers.findAll({
      where: scoped(req, { segment: segment || "corporate" }), order: [["name", "ASC"]], limit: 500,
    });
    const localInvoices = await localCorporateInvoices(req);
    const byId = new Map();
    for (const inv of localInvoices) {
      const t = byId.get(inv.customer_id) || { invoices: 0, invoiced: 0, outstanding: 0, last_invoice: null };
      t.invoices += 1; t.invoiced += inv.total || 0; t.outstanding += inv.balance || 0;
      if (!t.last_invoice || String(inv.date) > String(t.last_invoice)) t.last_invoice = inv.date;
      byId.set(inv.customer_id, t);
    }
    const q = String(req.query.q || "").toLowerCase();
    const rows = localCustomers.filter((c) => !q || String(c.name).toLowerCase().includes(q)).map((c) => {
      const t = byId.get(c.id) || {};
      return { id: c.id, name: String(c.name || "").trim(), segment: c.segment, gstin: c.gstin,
        pan: c.pan, email: c.email, phone: c.phone, home_state: c.home_state,
        credit_days: c.credit_days, status: c.status, zoho_contact_id: null,
        classified_by: "local", needs_review: false, invoices: t.invoices || 0,
        invoiced: t.invoiced || 0, outstanding: t.outstanding || 0, last_invoice: t.last_invoice || null };
    });
    return ok(res, { customers: rows, totals: {
      customers: rows.length, invoiced: rows.reduce((s, r) => s + r.invoiced, 0),
      outstanding: rows.reduce((s, r) => s + r.outstanding, 0), needs_review: 0,
    }});
  }

  const totals = await models.zoho_invoices.findAll({
    where: scoped(req, { customer_id: { [Op.ne]: null } }),
    attributes: [
      "customer_id",
      [sequelize.fn("COUNT", sequelize.col("id")), "invoices"],
      [sequelize.fn("SUM", sequelize.col("total")), "invoiced"],
      [sequelize.fn("SUM", sequelize.col("balance")), "outstanding"],
      [sequelize.fn("MAX", sequelize.col("date")), "last_invoice"],
    ],
    group: ["customer_id"],
    raw: true,
  });
  const byId = new Map(totals.map((t) => [Number(t.customer_id), t]));

  const rows = customers.map((c) => {
    const t = byId.get(c.id) || {};
    // contract_ref carries how the segment was decided: see import-zoho.js
    const ref = String(c.contract_ref || "");
    return {
      id: c.id, name: c.name, segment: c.segment,
      gstin: c.gstin, pan: c.pan, email: c.email, phone: c.phone,
      home_state: c.home_state, credit_days: c.credit_days, status: c.status,
      zoho_contact_id: String(c.account_code || "").replace("zoho:", ""),
      classified_by: ref.includes("manual") ? "manual" : ref.includes("inferred") ? "inferred" : ref.includes("zoho") ? "zoho" : null,
      needs_review: ref.includes(":review"),
      invoices: Number(t.invoices) || 0,
      invoiced: money(t.invoiced) || 0,
      outstanding: money(t.outstanding) || 0,
      last_invoice: t.last_invoice || null,
    };
  });

  return ok(res, {
    customers: rows,
    totals: {
      customers: rows.length,
      invoiced: rows.reduce((s, r) => s + r.invoiced, 0),
      outstanding: rows.reduce((s, r) => s + r.outstanding, 0),
      needs_review: rows.filter((r) => r.needs_review).length,
    },
  });
});

/**
 * Re-file a customer into another list.
 *
 * Stamped `segment:manual` so the next import leaves it alone. A sync that
 * silently reverts a human correction is how people learn to distrust a sync.
 */
router.post("/customers/:id/segment", async (req, res) => {
  const segment = String(req.body?.segment || "");
  if (!SEGMENTS.includes(segment)) return fail(res, 400, `segment must be one of ${SEGMENTS.join(", ")}`);
  const c = await models.customers.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Customer not found");

  await c.update({ segment, contract_ref: "zoho:segment:manual", updated_at: new Date() });
  // The invoices carry a denormalised segment so the lists can be filtered in
  // one query; move them with the customer or the two views disagree.
  const [moved] = await models.zoho_invoices.update(
    { segment, updated_at: new Date() },
    { where: scoped(req, { customer_id: c.id }) }
  );
  return ok(res, { customer: { id: c.id, name: c.name, segment }, invoices_moved: moved });
});

// ---------------------------------------------------------------- invoices
router.get("/invoices", async (req, res) => {
  const where = scoped(req, {});
  if (req.query.segment) {
    if (!SEGMENTS.includes(req.query.segment)) return fail(res, 400, "Unknown segment");
    where.segment = req.query.segment;
  }
  if (req.query.customer_id) where.customer_id = req.query.customer_id;
  if (req.query.status) where.status = req.query.status;
  if (req.query.unpaid === "1") where.balance = { [Op.gt]: 0 };
  if (req.query.from || req.query.to) {
    where.date = {};
    if (req.query.from) where.date[Op.gte] = req.query.from;
    if (req.query.to) where.date[Op.lte] = req.query.to;
  }
  if (req.query.q) {
    where[Op.or] = [
      { invoice_number: { [Op.like]: `%${req.query.q}%` } },
      { customer_name: { [Op.like]: `%${req.query.q}%` } },
      { vehicle_no: { [Op.like]: `%${req.query.q}%` } },
      { contract_no: { [Op.like]: `%${req.query.q}%` } },
    ];
  }

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(200, parseInt(req.query.limit, 10) || 40);

  if (!ownsZoho(req)) {
    let local = await localCorporateInvoices(req, {});
    if (req.query.customer_id) local = local.filter((r) => String(r.customer_id) === String(req.query.customer_id));
    if (req.query.status) local = local.filter((r) => r.status === req.query.status);
    if (req.query.unpaid === "1") local = local.filter((r) => r.balance > 0);
    if (req.query.from) local = local.filter((r) => String(r.date) >= req.query.from);
    if (req.query.to) local = local.filter((r) => String(r.date) <= req.query.to);
    if (req.query.q) { const q = req.query.q.toLowerCase(); local = local.filter((r) => [r.invoice_number, r.customer_name, r.vehicle_no, r.contract_no].some((v) => String(v || "").toLowerCase().includes(q))); }
    const total = local.length;
    const rows = local.slice((page - 1) * limit, page * limit);
    return ok(res, { invoices: rows, total, page, limit,
      stats: { invoiced: local.reduce((s, r) => s + (r.total || 0), 0), outstanding: local.reduce((s, r) => s + (r.balance || 0), 0), count: total } });
  }

  const { rows, count } = await models.zoho_invoices.findAndCountAll({
    where, order: [["date", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit,
  });

  // Totals over the WHOLE filter, not the page: a header that describes only
  // the 40 rows in view is a header nobody can quote.
  const agg = await models.zoho_invoices.findAll({
    where,
    attributes: [
      [sequelize.fn("SUM", sequelize.col("total")), "invoiced"],
      [sequelize.fn("SUM", sequelize.col("balance")), "outstanding"],
    ],
    raw: true,
  });

  return ok(res, {
    invoices: rows.map((r) => ({
      id: r.id, zoho_invoice_id: r.zoho_invoice_id, invoice_number: r.invoice_number,
      customer_id: r.customer_id, customer_name: r.customer_name, segment: r.segment,
      date: r.date, due_date: r.due_date, status: r.status,
      total: money(r.total), balance: money(r.balance),
      vehicle_no: r.vehicle_no, vehicle_type: r.vehicle_type,
      period_start: r.period_start, period_end: r.period_end, total_days: r.total_days,
      contract_no: r.contract_no, has_detail: !!samples()[r.zoho_invoice_id],
    })),
    total: count, page, limit,
    stats: {
      invoiced: money(agg[0]?.invoiced) || 0,
      outstanding: money(agg[0]?.outstanding) || 0,
      count,
    },
  });
});

/**
 * One invoice, shaped for the Zoho PDF layout.
 *
 * Line items live only on Zoho's detail endpoint, never on the list, so an
 * invoice has them when: it is one of the captured samples, a previous refresh
 * cached them, or credentials exist and ?refresh=1 was passed. When they are
 * missing the response says so: the header, the fleet block and the totals are
 * all still exact, and pretending to a line breakdown we do not have would be
 * the one unforgivable thing on a tax document.
 */
router.get("/invoices/:id", async (req, res) => {
  if (String(req.params.id).startsWith("local:")) {
    const id = Number(String(req.params.id).slice(6));
    const row = await models.corporate_invoices.findOne({ where: scoped(req, { id }) });
    if (!row) return fail(res, 404, "Invoice not found");
    const client = await models.customers.findOne({ where: scoped(req, { id: row.client_id }) });
    const lines = await models.corporate_invoice_lines.findAll({ where: scoped(req, { invoice_id: row.id }), order: [["id", "ASC"]] });
    return ok(res, localInvoiceDetail(row, client, lines));
  }
  const row = await models.zoho_invoices.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Invoice not found");

  let header = {};
  try { header = JSON.parse(row.raw || "{}"); } catch { header = {}; }
  let detail = samples()[row.zoho_invoice_id] || (header.line_items ? header : null);

  if (req.query.refresh === "1") {
    if (!ownsZoho(req)) return fail(res, 403, ZOHO_OTHER_COMPANY);
    if (!zoho.isConfigured()) {
      return fail(res, 503, "Zoho Books is not connected on this server: add the credentials to refresh from source.");
    }
    try {
      const live = await zoho.getInvoice(row.zoho_invoice_id);
      await row.update({
        raw: JSON.stringify(live),
        status: live.status || row.status,
        sub_total: live.sub_total ?? row.sub_total,
        tax_total: live.tax_total ?? row.tax_total,
        total: live.total ?? row.total,
        balance: live.balance ?? row.balance,
        tax_specification: live.tax_specification || row.tax_specification,
        synced_at: new Date(), updated_at: new Date(),
      });
      detail = live; header = live;
    } catch (err) {
      return fail(res, err.statusCode || 502, err.message);
    }
  }

  return ok(res, {
    invoice: {
      id: row.id, zoho_invoice_id: row.zoho_invoice_id, invoice_number: row.invoice_number,
      customer_id: row.customer_id, customer_name: row.customer_name, segment: row.segment,
      date: row.date, due_date: row.due_date, status: row.status,
      sub_total: money(row.sub_total), tax_total: money(row.tax_total),
      adjustment: money(row.adjustment), total: money(row.total), balance: money(row.balance),
      // Zoho's LIST endpoint omits the GST identity: it only appears on the
      // detail. Falling back to the detail keeps a tax invoice from rendering
      // without the two fields that make it a tax invoice.
      gst_no: row.gst_no || detail?.gst_no || null,
      place_of_supply: row.place_of_supply || detail?.place_of_supply || null,
      tax_specification: row.tax_specification || detail?.tax_specification || null,
      gst_treatment: detail?.gst_treatment || null,
      vehicle_no: row.vehicle_no, vehicle_type: row.vehicle_type,
      period_start: row.period_start, period_end: row.period_end, total_days: row.total_days,
      contract_no: row.contract_no, rcm: row.rcm, salesperson: row.salesperson,
      billing_address: detail?.billing_address || header.billing_address || null,
      reference_number: row.reference_number,
      synced_at: row.synced_at,
    },
    detail: detail || null,
    has_detail: !!detail,
    can_refresh: zoho.isConfigured() && ownsZoho(req),
  });
});

module.exports = router;
