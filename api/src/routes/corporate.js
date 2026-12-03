"use strict";
/**
 * Corporate workspace API: mounted under /admin/v1/corporate AFTER the admin
 * auth middleware, so req.admin and req.tenantId are already set. Every query is
 * tenant-scoped. Covers the operational + billing spine: clients, guests, the
 * trip pipeline, and CREDIT-leg invoicing.
 */
const router = require("express").Router();
const { Op } = require("sequelize");

// Archived trips are trial/dummy rows the master admin has parked: every
// operational query must look through scLive so they vanish from screens,
// counters and money totals alike. Only the Archived view asks for them.
const scLive = (req, w = {}) => sc(req, { ...w, archived_at: null });
const { models, sequelize } = require("../db");
// Money routes refuse a staff call with no company instead of writing into tenant 1.
const { requireTenant } = require("../services/require-tenant");
const { isWebsiteTenant } = require("../services/website-tenant");
const { slipBaseUrl, clientPortalUrl } = require("../services/tenant-links");
const { applyPhones, applyLoosePhones } = require("../phone");
const billing = require("../services/billing");
const notify = require("../services/notify");
const ledger = require("../services/ledger");
const zohoPush = require("../services/zoho-push");
const geocode = require("../services/geocode");
const tripDocs = require("../services/trip-docs");
const invoiceDoc = require("../services/invoice-doc");
const invoiceNo = require("../services/invoice-no");
// withLogo attaches the company's uploaded logo (tenant_settings.logo_path) so the
// invoice letterhead prefers it over the slug file.
const letterhead = require("../services/letterhead");
// QA-2026-11: one set of trip rules (quote input, dates, status flow, legs)
const rules = require("../services/corp-trip-rules");
require("../services/corp-schema").ensureCorpColumns(sequelize);
// a 4xx thrown inside an async route reaches the error middleware as JSON
const { httpError } = require("../lib/async-errors");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
const money = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const sc = (req, where = {}) => (req.tenantId == null ? where : { ...where, tenant_id: req.tenantId });
const mark = (name) => String(name || "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

/**
 * The one place margin is computed: estimated vs final, with an override.
 *
 * ESTIMATE (at booking): contracted client billing − the payout committed at
 * assignment (est_vendor_cost). This is what the assign modal shows.
 *
 * FINAL: what actually happened, the invoiced amount (final_client_billing)
 * minus the ACTUAL money paid to the driver/vendor (vendor_paid) once any
 * payment exists, else the committed cost. This is why the list margin used to
 * look static: it read vendor_cost, which pay-driver never touches. `margin`
 * below tracks vendor_paid, so changing the driver payment moves it.
 *
 * OVERRIDE: a figure the office typed by hand always wins (auto-but-editable).
 * `is_final` = the trip is both invoiced and paid, or has an override.
 */
function marginOf(t) {
  const estBilling = Number(t.client_billing) || 0;
  const estCost = t.est_vendor_cost != null ? Number(t.est_vendor_cost) : (Number(t.vendor_cost) || 0);
  const estMargin = estBilling - estCost;

  const finalBilling = Number(t.final_client_billing != null ? t.final_client_billing : t.client_billing) || 0;
  const paid = Number(t.vendor_paid) || 0;
  const committed = Number(t.vendor_cost) || 0;
  const actualCost = paid > 0 ? paid : committed;    // real outflow once the driver is paid
  const autoMargin = finalBilling - actualCost;

  const override = t.margin_override != null ? Number(t.margin_override) : null;
  const finalMargin = override != null ? override : autoMargin;
  const invoiced = t.final_client_billing != null;
  const isFinal = override != null || (invoiced && paid > 0);

  return {
    est_billing: estBilling, est_cost: estCost, est_margin: estMargin,
    final_billing: finalBilling, actual_cost: actualCost,
    auto_margin: autoMargin, margin_override: override,
    final_margin: finalMargin, margin_pct: finalBilling ? Math.round((finalMargin / finalBilling) * 1000) / 10 : 0,
    is_final: isFinal, margin_note: t.margin_note || null,
    margin_override_by: t.margin_override_by || null, margin_override_at: t.margin_override_at || null,
  };
}

// GST treatment of reimbursed charges: per tenant, SaaS-configurable. A rule
// that is FALSE means the charge is a pass-through reimbursement carrying NO GST
// (toll/parking by default). `tripReimbursement` totals the exempt charges so
// GST is levied on the fare + allowance only, and the reimbursement is added to
// the grand total untaxed.
function chargeGstRules(tenant) {
  return {
    toll: !!(tenant && tenant.gst_on_toll),
    parking: !!(tenant && tenant.gst_on_parking),
    other: tenant && tenant.gst_on_other != null ? !!tenant.gst_on_other : true,
  };
}
function tripReimbursement(t, rules) {
  return (rules.toll ? 0 : Number(t.toll) || 0)
    + (rules.parking ? 0 : Number(t.parking) || 0)
    + (rules.other ? 0 : Number(t.other_charges) || 0);
}

// pipeline stages (design board order)
// how the ride reads on a tax invoice, in the client's language
const SERVICE_LINE = {
  airport: "Only pick & Drop",
  rental: "Local / Rental usage",
  outstation: "Outstation duty",
};

const STAGES = ["assign_pending", "assigned", "on_trip", "awaiting_slip", "completed", "billed", "settled"];
const STAGE_LABEL = {
  assign_pending: "Assign pending", assigned: "Assigned", on_trip: "On trip",
  awaiting_slip: "Awaiting slip", completed: "Completed", billed: "Billed", settled: "Settled",
};

// ---------- dashboard ----------
router.get("/dashboard", async (req, res) => {
  const T = models.corporate_trips;
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const pipeline = {};
  await Promise.all(STAGES.map(async (s) => { pipeline[s] = await T.count({ where: scLive(req, { status: s }) }); }));

  const [needsDriver, activeTrips] = await Promise.all([
    T.count({ where: scLive(req, { status: "assign_pending" }) }),
    T.count({ where: scLive(req, { status: { [Op.in]: ["assigned", "on_trip"] } }) }),
  ]);

  // money: invoice pending (issued/partially_paid), payment pending (unpaid balance), profit this month
  const openInvoices = await models.corporate_invoices.findAll({
    where: sc(req, { status: { [Op.in]: ["issued", "partially_paid", "overdue"] } }),
    attributes: ["total", "amount_paid"],
  });
  const invoicePending = openInvoices.reduce((s, i) => s + Math.max(0, (i.total || 0) - (i.amount_paid || 0)), 0);

  // marginOf so the dashboard reads the ACTUAL payout (+ any override): the
  // same number as the Margin Register, Profit Analytics and the booking list.
  const MARGIN_ATTRS = ["client_billing", "final_client_billing", "vendor_cost", "vendor_paid", "est_vendor_cost", "margin_override"];
  const monthTrips = await T.findAll({
    where: scLive(req, { created_at: { [Op.gte]: monthStart }, status: { [Op.ne]: "cancelled" } }),
    attributes: MARGIN_ATTRS,
  });
  const billedThisMonth = monthTrips.reduce((s, t) => s + marginOf(t).final_billing, 0);
  const vendorCostThisMonth = monthTrips.reduce((s, t) => s + marginOf(t).actual_cost, 0);
  const profitThisMonth = monthTrips.reduce((s, t) => s + marginOf(t).final_margin, 0);

  // completed-not-billed trips (invoice-pending basis)
  const invoiceTrips = await T.findAll({ where: scLive(req, { status: "completed", invoice_id: null }), attributes: ["client_billing"] });
  const invoicePendingAmount = invoiceTrips.reduce((s, t) => s + (t.client_billing || 0), 0);

  // clients-this-month rollup (trips, billed, margin, rate-card status): design "Clients this month"
  const clients = await models.customers.findAll({ where: sc(req, {}) });
  const clientsThisMonth = [];
  for (const c of clients) {
    const rows = await T.findAll({ where: sc(req, { client_id: c.id, created_at: { [Op.gte]: monthStart }, status: { [Op.ne]: "cancelled" } }), attributes: MARGIN_ATTRS });
    if (!rows.length) continue;
    const billed = rows.reduce((s, t) => s + marginOf(t).final_billing, 0);
    const profit = rows.reduce((s, t) => s + marginOf(t).final_margin, 0);
    clientsThisMonth.push({
      client_id: c.id, name: c.name, mark: c.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase(),
      trips: rows.length, billed, margin: billed ? Math.round((profit / billed) * 100) : 0,
      has_rate_card: c.has_rate_card,
    });
  }
  clientsThisMonth.sort((a, b) => b.billed - a.billed);

  // needs-attention summary (design categories)
  const awaitingSlip = pipeline.awaiting_slip;
  const rateCardsPending = clients.filter((c) => !c.has_rate_card).length;
  const attention = [
    { count: needsDriver, title: "Trips awaiting a driver", detail: "Assign & auto-dispatch on WhatsApp", tone: "bad", link: "/corporate/pipeline?stage=assign_pending" },
    { count: awaitingSlip, title: "Duty slips to close", detail: "Upload signed slip + toll/parking", tone: "accent", link: "/corporate/pipeline?stage=awaiting_slip" },
    { count: rateCardsPending, title: "Clients on manual billing", detail: "Seed rate cards to auto-price", tone: "warn", link: "/corporate/clients" },
  ].filter((a) => a.count > 0);

  return ok(res, {
    pipeline: STAGES.map((s) => ({ key: s, label: STAGE_LABEL[s], count: pipeline[s] })),
    kpis: {
      needsDriver, activeTrips, invoicePending: invoicePendingAmount, invoiceTrips: invoiceTrips.length,
      paymentPending: invoicePending, paymentClients: openInvoices.length,
      profitThisMonth, billedThisMonth, profitMargin: billedThisMonth ? Math.round((profitThisMonth / billedThisMonth) * 100) : 0,
    },
    clientsThisMonth,
    attention,
  });
});

// ---------- clients ----------
router.get("/clients", async (req, res) => {
  const clients = await models.customers.findAll({
    where: sc(req, { segment: "corporate", status: 1 }), // govt accounts live in Enterprise Core Customers Master
    order: [["name", "ASC"]],
    include: [{ model: models.corporate_guests, attributes: ["id"] }],
  });
  // rollups per client (this month trips + billed)
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const out = [];
  for (const c of clients) {
    const [trips, billed] = await Promise.all([
      models.corporate_trips.count({ where: scLive(req, { client_id: c.id, created_at: { [Op.gte]: monthStart } }) }),
      models.corporate_trips.sum("client_billing", { where: scLive(req, { client_id: c.id, created_at: { [Op.gte]: monthStart } }) }),
    ]);
    out.push({ ...c.toJSON(), guest_count: c.corporate_guests?.length || 0, month_trips: trips, month_billed: billed || 0 });
  }
  return ok(res, { clients: out });
});

async function resolveSiteCoords(cleanAddr) {
  if (!cleanAddr) return { lat: null, lng: null };
  const clean = String(cleanAddr).trim();
  const lower = clean.toLowerCase();

  // 1. Exact Landmark dictionary for corporate campuses (Gandhinagar / Ahmedabad / Gujarat)
  const dict = [
    { k: "capitol icon", lat: 23.1857, lng: 72.6183 },
    { k: "sargasan", lat: 23.1857, lng: 72.6183 },
    { k: "kudasan", lat: 23.1780, lng: 72.6288 },
    { k: "gift city", lat: 23.1610, lng: 72.6840 },
    { k: "gift", lat: 23.1610, lng: 72.6840 },
    { k: "infocity", lat: 23.1890, lng: 72.6280 },
    { k: "sector 24", lat: 23.242147, lng: 72.643867 },
    { k: "sector 21", lat: 23.2198, lng: 72.6509 },
    { k: "sector 7", lat: 23.2189, lng: 72.6505 },
    { k: "gandhinagar", lat: 23.2156, lng: 72.6369 },
    { k: "prahlad", lat: 23.0125, lng: 72.5085 },
    { k: "vastrapur", lat: 23.0360, lng: 72.5310 },
    { k: "sg highway", lat: 23.0338, lng: 72.5126 },
    { k: "vadgam", lat: 24.1030, lng: 72.5140 },
  ];
  for (const item of dict) {
    if (lower.includes(item.k)) {
      return { lat: Number(item.lat.toFixed(6)), lng: Number(item.lng.toFixed(6)) };
    }
  }

  // 2. OpenStreetMap Nominatim fallback
  try {
    const osmUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(clean)}&format=json&limit=1&countrycodes=in`;
    const r = await fetch(osmUrl, {
      headers: { "User-Agent": "ZeniaFleets/1.0 (fleet operations)" },
      signal: AbortSignal.timeout(3000),
    });
    const j = await r.json();
    if (Array.isArray(j) && j.length > 0 && j[0].lat && j[0].lon) {
      return { lat: Number(Number(j[0].lat).toFixed(6)), lng: Number(Number(j[0].lon).toFixed(6)) };
    }
  } catch (_) {}

  return { lat: 23.1950, lng: 72.6100 };
}

router.post("/clients", async (req, res) => {
  const b = req.body || {};
  if (!b.name) return fail(res, 400, "name is required");
  const perr = applyPhones(b, "phone", "travel_desk_phone");
  if (perr) return fail(res, 400, perr);
  const row = await models.customers.create({
    tenant_id: req.tenantId,
    name: b.name, entity_type: b.entity_type || null, gstin: b.gstin || null, pan: b.pan || null,
    address: b.address || null, home_state: b.home_state || null,
    service_types: b.service_types || [], billing_cycle: b.billing_cycle || "monthly",
    credit_days: b.credit_days ?? 30, dispute_window_days: b.dispute_window_days ?? 7,
    travel_desk_name: b.travel_desk_name || null, travel_desk_role: b.travel_desk_role || null,
    travel_desk_phone: b.travel_desk_phone || null,
    work_order_no: b.work_order_no || null, contract_start: b.contract_start || null, contract_end: b.contract_end || null,
    contract_status: b.contract_status || "pending", docs: b.docs || null,
    has_rate_card: b.has_rate_card ? 1 : 0,
  });
  // Automatically create a default office campus/site for ETMS if none exists
  try {
    if (models.etms_sites) {
      const coords = await resolveSiteCoords(row.address);
      await models.etms_sites.create({
        tenant_id: req.tenantId,
        customer_id: row.id,
        name: `${row.name} - Main Campus`,
        code: `SITE-${row.id}-01`,
        address: row.address || `${row.name} Office`,
        lat: coords.lat,
        lng: coords.lng,
        geofence_radius_m: 200,
        timezone: "Asia/Kolkata",
        status: 1,
      });
    }
  } catch (siteErr) {
    console.warn("[corporate] auto-site creation skipped:", siteErr.message);
  }

  await notify.emit(req, "corp.client_onboarded", {
    entity: { type: "customer", id: row.id },
    hints: { customer_id: row.id },
    direct: { travel_desk: { name: row.travel_desk_name, phone: row.travel_desk_phone, email: row.email } },
    vars: {
      client_name: row.name, contact_name: row.travel_desk_name || row.name,
      billing_cycle: row.billing_cycle, credit_days: row.credit_days,
      account_manager: req.admin?.name || "", portal_link: await clientPortalUrl(row.tenant_id),
    },
  });
  return ok(res, { client: row });
});

router.patch("/clients/:id", async (req, res) => {
  const row = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Client not found");
  const prevClientName = String(row.name || "").trim();
  const data = { updated_at: new Date() };
  const DATE_FIELDS = new Set(["contract_start", "contract_end", "rate_card_effective"]);
  for (const f of ["name", "entity_type", "gstin", "pan", "address", "home_state", "service_types", "billing_cycle",
    "credit_days", "dispute_window_days", "travel_desk_name", "travel_desk_role", "travel_desk_phone",
    "work_order_no", "contract_start", "contract_end", "contract_status", "rate_card_states", "rate_card_effective",
    "docs", "has_rate_card", "status"]) {
    if (req.body?.[f] === undefined) continue;
    let v = req.body[f];
    // empty/blank date → null so an empty <input type=date> never crashes MySQL
    if (DATE_FIELDS.has(f) && (v === "" || v === "Invalid date" || v == null)) v = null;
    data[f] = v;
  }
  await row.update(data);

  // Auto-sync ETMS Office Site when client address or name is updated
  if ((data.address !== undefined || data.name !== undefined) && models.etms_sites) {
    try {
      let site = await models.etms_sites.findOne({
        where: { tenant_id: req.tenantId, customer_id: row.id },
      });
      const siteAddr = data.address || row.address;
      const coords = await resolveSiteCoords(siteAddr);
      if (site) {
        let nextSiteName = site.name || `${row.name} - Main Campus`;
        if (data.name !== undefined && row.name) {
          const curSiteName = String(site.name || "").trim();
          const newClientName = String(row.name).trim();
          if (!curSiteName || (prevClientName && curSiteName.toLowerCase() === prevClientName.toLowerCase())) {
            nextSiteName = `${newClientName} - Main Campus`;
          } else if (prevClientName && curSiteName.toLowerCase().startsWith(`${prevClientName.toLowerCase()} - `)) {
            nextSiteName = `${newClientName}${curSiteName.slice(prevClientName.length)}`;
          } else if (prevClientName && curSiteName.toLowerCase().startsWith(`${prevClientName.toLowerCase()} · `)) {
            nextSiteName = `${newClientName}${curSiteName.slice(prevClientName.length)}`;
          }
        }
        await site.update({
          address: siteAddr || site.address,
          name: nextSiteName,
          lat: coords.lat || site.lat,
          lng: coords.lng || site.lng,
        });
      } else if (siteAddr) {
        await models.etms_sites.create({
          tenant_id: req.tenantId,
          customer_id: row.id,
          name: `${row.name} - Main Campus`,
          code: `SITE-${row.id}-01`,
          address: siteAddr,
          lat: coords.lat,
          lng: coords.lng,
          geofence_radius_m: 200,
          timezone: "Asia/Kolkata",
          status: 1,
        });
      }
    } catch (e) {
      console.warn("[corporate] site sync error:", e.message);
    }
  }

  return ok(res, { client: row });
});

// ---------- guests ----------
router.get("/guests", async (req, res) => {
  const where = sc(req, {});
  if (req.query.client_id) where.client_id = req.query.client_id;
  const guests = await models.corporate_guests.findAll({
    where, order: [["name", "ASC"]], limit: 500,
    include: [{ model: models.customers, attributes: ["name"] }],
  });
  // trips + billed per guest
  const out = [];
  for (const g of guests) {
    const [trips, billed] = await Promise.all([
      models.corporate_trips.count({ where: scLive(req, { guest_id: g.id }) }),
      models.corporate_trips.sum("client_billing", { where: scLive(req, { guest_id: g.id }) }),
    ]);
    out.push({ ...g.toJSON(), trips, billed: billed || 0 });
  }
  return ok(res, { guests: out });
});

router.post("/guests", async (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.client_id) return fail(res, 400, "name and client_id are required");
  const perr = applyPhones(b, "phone");
  if (perr) return fail(res, 400, perr);
  const row = await models.corporate_guests.create({
    tenant_id: req.tenantId, client_id: b.client_id, name: b.name, phone: b.phone || null, email: b.email || null,
  });
  return ok(res, { guest: row });
});

/**
 * The people on this client's contract.
 *
 * A corporate account is rarely one person: there is a travel desk, someone in
 * accounts who gets the bill, and an escalation number for 2am. They are on the
 * contract and already in the Customer Master: but the booking form made the
 * desk retype a name, a mobile and an email on every single booking, which is
 * how the same travel desk ends up spelled three ways with two wrong numbers.
 */
router.get("/clients/:id/contacts", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const rows = await models.customer_contacts.findAll({
    where: sc(req, { customer_id: client.id, status: 1 }),
    order: [["is_primary", "DESC"], ["role", "ASC"], ["name", "ASC"]],
  });
  const contacts = rows.map((c) => ({
    id: c.id, name: c.name, designation: c.designation, phone: c.phone, email: c.email,
    role: c.role, is_primary: !!c.is_primary,
  }));
  // The legacy travel-desk columns predate the contacts table and some clients
  // still only have those. Surface them as a contact rather than pretending the
  // client has none: but never write them back silently.
  if (!contacts.length && (client.travel_desk_name || client.travel_desk_phone)) {
    contacts.push({
      id: null, name: client.travel_desk_name || "Travel desk", designation: "Travel Desk",
      phone: client.travel_desk_phone || null, email: client.email || null,
      role: "travel_desk", is_primary: true, legacy: true,
    });
  }
  return ok(res, { client: { id: client.id, name: client.name }, contacts });
});

/** Add a contact to the client's contract from wherever you happen to be. */
router.post("/clients/:id/contacts", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const b = req.body || {};
  if (!b.name) return fail(res, 400, "Name is required");
  // a client's own people are theirs: same rule as the booking form
  applyLoosePhones(b, "phone");
  try {
    const row = await models.customer_contacts.create({
      tenant_id: req.tenantId, customer_id: client.id,
      name: b.name, designation: b.designation || "Travel Desk",
      phone: b.phone || null, email: b.email || null,
      role: b.role || "travel_desk", is_primary: b.is_primary ? 1 : 0, status: 1,
    });
    return ok(res, { contact: row });
  } catch (err) {
    return fail(res, 400, `Could not save the contact: ${err.message}`);
  }
});

// ---------- client portal logins ----------
/**
 * The ops desk issues a CLIENT's login: the first `admin` of their portal;
 * that admin invites their own colleagues from inside the portal after that.
 *
 * Hand-over model: the operator types the password (min 8) and tells the
 * client to change it: the platform never generates or emails one.
 */
/**
 * Offboard a contract: the client relationship ends but the history doesn't.
 * The contract flips to "ended", the rate card comes OFF (an ended contract
 * must never auto-price a new booking; the signed PDF can re-ingest it if the
 * client returns), and every trip, invoice and guest stays exactly where it
 * is. Master admin only.
 */
router.post("/clients/:id/offboard", async (req, res) => {
  if (!(await requireMasterAdmin(req, res))) return;
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const cells = await models.corporate_rate_cards.destroy({ where: sc(req, { client_id: client.id }) });
  await client.update({
    contract_status: "ended", has_rate_card: 0, rate_card_states: 0,
    contract_end: client.contract_end || new Date().toISOString().slice(0, 10),
    updated_at: new Date(),
  });
  return ok(res, { offboarded: client.name, rate_card_cells_removed: cells });
});

router.get("/clients/:id/portal-users", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const users = await models.client_users.findAll({
    where: sc(req, { customer_id: client.id }), order: [["id", "ASC"]],
  });
  return ok(res, {
    users: users.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, last_login_at: u.last_login_at, created_by: u.created_by })),
  });
});

router.post("/clients/:id/portal-users", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const b = req.body || {};
  const email = String(b.email || "").trim().toLowerCase();
  if (!b.name || !email) return fail(res, 400, "Name and email are required");
  if (String(b.password || "").length < 8) return fail(res, 400, "Password must be at least 8 characters");
  const dup = await models.client_users.findOne({ where: sc(req, { email }) });
  if (dup) return fail(res, 409, "A portal user with this email already exists");
  const bcrypt = require("bcryptjs");
  const user = await models.client_users.create({
    tenant_id: req.tenantId, customer_id: client.id,
    name: b.name, email, phone: b.phone || null,
    password_hash: bcrypt.hashSync(String(b.password), 10),
    role: ["admin", "desk", "finance", "viewer"].includes(b.role) ? b.role : "admin",
    status: 1, created_by: `ops:${req.admin?.email || "admin"}`,
  });
  return ok(res, { user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});

router.patch("/clients/:id/portal-users/:uid", async (req, res) => {
  const user = await models.client_users.findOne({
    where: sc(req, { id: req.params.uid, customer_id: req.params.id }),
  });
  if (!user) return fail(res, 404, "Portal user not found");
  const patch = {};
  if (req.body?.status === 0 || req.body?.status === 1) patch.status = req.body.status;
  if (req.body?.password) {
    if (String(req.body.password).length < 8) return fail(res, 400, "Password must be at least 8 characters");
    patch.password_hash = require("bcryptjs").hashSync(String(req.body.password), 10);
  }
  await user.update({ ...patch, updated_at: new Date() });
  return ok(res, {});
});

/**
 * The client's logo: shown on their portal login once their email is
 * recognised, and in their portal sidebar. PNG/JPG/WebP ≤512 KB; the bytes
 * decide the type (services/branding), the browser's mimetype claim is ignored.
 */
router.get("/clients/:id/logo", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  return ok(res, { logo: require("../services/branding").logoDataUri(client.portal_logo) });
});

router.post("/clients/:id/logo", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const branding = require("../services/branding");
  let rel;
  try {
    rel = branding.saveLogo(client.tenant_id, client.id, (req.body || {}).image);
  } catch (e) {
    return fail(res, 400, e.message);
  }
  await client.update({ portal_logo: rel, updated_at: new Date() });
  return ok(res, { logo: branding.logoDataUri(rel) });
});

router.delete("/clients/:id/logo", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const branding = require("../services/branding");
  branding.deleteLogo(client.portal_logo);
  await client.update({ portal_logo: null, updated_at: new Date() });
  return ok(res, {});
});

// ---------- client portal messages (the ops side of the thread) ----------
/** Unread badge: how many client messages await an ops reply, per company. */
router.get("/portal-messages/unread", async (req, res) => {
  const rows = await models.client_messages.findAll({
    where: sc(req, { direction: "client", read_by_ops: 0 }),
    attributes: ["customer_id"],
  });
  const byCustomer = {};
  for (const r of rows) byCustomer[r.customer_id] = (byCustomer[r.customer_id] || 0) + 1;
  return ok(res, { total: rows.length, by_customer: byCustomer });
});

router.get("/clients/:id/messages", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const rows = await models.client_messages.findAll({
    where: sc(req, { customer_id: client.id }), order: [["id", "ASC"]], limit: 500,
    include: [{ model: models.corporate_trips, attributes: ["trip_code"] }],
  });
  await models.client_messages.update(
    { read_by_ops: 1 },
    { where: sc(req, { customer_id: client.id, direction: "client", read_by_ops: 0 }) }
  );
  return ok(res, {
    messages: rows.map((m) => ({
      id: m.id, kind: m.kind, direction: m.direction, sender: m.sender, body: m.body,
      trip_code: m.corporate_trip?.trip_code || null, at: m.created_at,
    })),
  });
});

router.post("/clients/:id/messages", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const body = String(req.body?.body || "").trim();
  if (!body) return fail(res, 400, "Write a message first");
  const m = await models.client_messages.create({
    tenant_id: client.tenant_id, customer_id: client.id,
    kind: ["chat", "dispute", "support"].includes(req.body?.kind) ? req.body.kind : "chat",
    direction: "ops", sender: `${await opsName(client.tenant_id)} (${req.admin?.email || "admin"})`.slice(0, 160),
    body, read_by_ops: 1,
  });
  return ok(res, { message: { id: m.id, body: m.body, at: m.created_at } });
});

/**
 * How an ops reply is signed in the client portal: the operator's own name
 * (white-label product name, else the company name) followed by "Ops". Pulpit
 * keeps "Pulpit Ops", the label its clients have always seen; its company
 * record would give "Pulpit Mobility Ops". Rows already saved keep their text.
 */
async function opsName(tenantId) {
  if (isWebsiteTenant(tenantId)) return "Pulpit Ops";
  const [settings, tenant] = await Promise.all([
    tenantId ? models.tenant_settings.findOne({ where: { tenant_id: tenantId }, attributes: ["product_name"] }).catch(() => null) : null,
    tenantId ? models.tenants.findByPk(tenantId, { attributes: ["name"] }).catch(() => null) : null,
  ]);
  const name = String(settings?.product_name || "").trim() || String(tenant?.name || "").trim();
  return name ? `${name} Ops` : "Ops";
}

// ---------- trips (pipeline) ----------
router.get("/trips", async (req, res) => {
  // ?archived=1 is the Archived view; everything else sees live rows only
  const where = req.query.archived === "1"
    ? sc(req, { archived_at: { [Op.ne]: null } })
    : scLive(req, {});
  if (req.query.status) where.status = req.query.status;
  if (req.query.client_id) where.client_id = req.query.client_id;
  const rows = await models.corporate_trips.findAll({
    where, order: [["created_at", "DESC"]], limit: 400,
    include: [{ model: models.customers, attributes: ["name"] }, { model: models.drivers, attributes: ["name", "phone_number"] }],
  });
  // Attach the computed margin block so the list shows the FINAL (actual-payout)
  // margin and can mark rows still on an estimate: one source of truth.
  // One slip base per company (every row here is the caller's company), so the
  // list shows the same per-company slip link the trip view does.
  const slipBase = rows.some((r) => r.slip_code) ? await slipBaseUrl(req.tenantId) : null;
  const trips = rows.map((r) => ({
    ...r.toJSON(), margin: marginOf(r),
    slip_display: r.slip_code && slipBase ? slipDisplay(`${slipBase}/d/${r.slip_code}`) : null,
  }));
  return ok(res, { trips, stages: STAGES.map((s) => ({ key: s, label: STAGE_LABEL[s] })) });
});

/**
 * Margin Register: every trip's estimated margin, its final margin (auto =
 * invoiced billing − actual payout), the gap, and whether an override was
 * typed. Optional period filter on the booking date. Excludes archived rows.
 */
router.get("/margin", async (req, res) => {
  // Cancelled trips carry no margin: exclude them, same as Profit Analytics.
  const where = scLive(req, { status: { [Op.ne]: "cancelled" } });
  if (req.query.from || req.query.to) {
    where.trip_date = {};
    if (req.query.from) where.trip_date[Op.gte] = req.query.from;
    if (req.query.to) where.trip_date[Op.lte] = req.query.to;
  }
  if (req.query.client_id) where.client_id = req.query.client_id;
  const rows = await models.corporate_trips.findAll({
    where, order: [["trip_date", "DESC"], ["id", "DESC"]], limit: 500,
    include: [{ model: models.customers, attributes: ["name"] }],
  });
  const trips = rows.map((r) => {
    const m = marginOf(r);
    return {
      id: r.id, trip_code: r.trip_code, trip_date: r.trip_date, status: r.status,
      client: r.customer?.name || null, guest_name: r.guest_name,
      route: [r.pickup_address, r.drop_address].filter(Boolean).join(" → ") || null,
      vendor_name: r.vendor_name, driver_name: r.driver_name,
      vendor_paid: Number(r.vendor_paid) || 0, vendor_cost: Number(r.vendor_cost) || 0,
      invoiced: r.final_client_billing != null, bill_no: r.bill_no || null,
      ...m,
    };
  });
  const totals = trips.reduce((a, t) => ({
    est_margin: a.est_margin + t.est_margin,
    final_margin: a.final_margin + t.final_margin,
    est_billing: a.est_billing + t.est_billing,
    final_billing: a.final_billing + t.final_billing,
  }), { est_margin: 0, final_margin: 0, est_billing: 0, final_billing: 0 });
  totals.final_margin_pct = totals.final_billing ? Math.round((totals.final_margin / totals.final_billing) * 1000) / 10 : 0;
  return ok(res, { trips, totals });
});

/**
 * Set or clear the margin override on one trip (auto-but-editable). Pass
 * `margin_override` as a number to fix a final margin by hand, or null/"" to
 * clear it and fall back to the auto figure. An optional `margin_note` records
 * why. Who/when is stamped from the session.
 */
router.patch("/trips/:id/margin", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  const raw = req.body?.margin_override;
  const clearing = raw == null || raw === "";
  if (!clearing && !Number.isFinite(parseFloat(raw))) return fail(res, 400, "margin_override must be a number, or empty to clear it");
  await trip.update({
    margin_override: clearing ? null : parseFloat(raw),
    margin_note: clearing ? null : (String(req.body?.margin_note || "").slice(0, 255) || null),
    margin_override_by: clearing ? null : (req.admin?.name || null),
    margin_override_at: clearing ? null : new Date(),
    updated_at: new Date(),
  });
  return ok(res, { trip: { id: trip.id, trip_code: trip.trip_code }, margin: marginOf(trip) });
});

/**
 * Onboarding status for the Corporate workspace: a live checklist for setting
 * up a new SaaS tenant. Every step's `done` is computed from real data, so the
 * page reflects the actual account, not a static tick list.
 */
router.get("/onboarding", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const t = await models.tenants.findByPk(req.tenantId);
  const [clients, rateCards, trips, invoices, gstRegs] = await Promise.all([
    models.customers.count({ where: sc(req, { segment: "corporate" }) }),
    models.corporate_rate_cards.count({ where: sc(req, {}) }),
    models.corporate_trips.count({ where: scLive(req, {}) }),
    models.corporate_invoices.count({ where: sc(req, {}) }),
    models.customer_gst_registrations.count({ where: sc(req, { status: 1 }) }).catch(() => 0),
  ]);
  const companyDone = !!(t?.legal_name && t?.address_line1 && t?.state && t?.gstin);
  const invoiceDone = !!(t?.invoice_prefix || t?.invoice_series);
  const steps = [
    { key: "company", label: "Company & legal details", done: companyDone, link: "/core/company",
      detail: companyDone ? `${t.legal_name}` : "Legal name, registered address, state, PAN: printed on every invoice." },
    { key: "gstin", label: "GSTIN (your registration)", done: !!t?.gstin, link: "/core/company",
      detail: t?.gstin ? t.gstin : "Your supplier GSTIN. Client GSTINs (multiple, per state) are added on each client." },
    { key: "invoice_series", label: "Invoice numbering", done: invoiceDone, link: "/corporate/invoicing",
      detail: invoiceDone ? `Prefix ${t.invoice_prefix || ""}${t.invoice_series || ""}` : "Prefix + series + starting number for INV / PF / CN / DN." },
    { key: "tax_rules", label: "Tax rules (GST on toll/parking/other)", done: true, link: "/corporate/invoicing",
      detail: `GST ${t?.gst_pct ?? 5}% · toll ${t?.gst_on_toll ? "taxed" : "no GST"} · parking ${t?.gst_on_parking ? "taxed" : "no GST"}` },
    { key: "clients", label: "Add corporate clients", done: clients > 0, link: "/corporate/clients", count: clients,
      detail: clients > 0 ? `${clients} client(s) on file` : "Add the companies you serve: each carries its own GSTINs & contacts." },
    { key: "rate_cards", label: "Contracted rate cards", done: rateCards > 0, link: "/corporate/rate-cards", count: rateCards,
      detail: rateCards > 0 ? `${rateCards} rate cell(s)` : "Per client/state/service/vehicle: fares then auto-price at booking." },
    { key: "first_trip", label: "First booking", done: trips > 0, link: "/corporate/bookings", count: trips,
      detail: trips > 0 ? `${trips} trip(s) booked` : "Take a booking to see the full book → allot → bill → settle flow." },
    { key: "first_invoice", label: "First invoice raised", done: invoices > 0, link: "/corporate/invoicing", count: invoices,
      detail: invoices > 0 ? `${invoices} document(s) raised` : "Raise a proforma or tax invoice from completed trips." },
  ];
  const done = steps.filter((s) => s.done).length;
  return ok(res, {
    steps, progress: { done, total: steps.length, pct: Math.round((done / steps.length) * 100) },
    tenant: { name: t?.name, legal_name: t?.legal_name, gstin: t?.gstin, gst_pct: t?.gst_pct ?? 5, client_gstins: gstRegs },
  });
});

/**
 * Charge-tax rules (SaaS-configurable): whether toll / parking / other carry
 * GST. Default: toll & parking are reimbursements (no GST), other is taxed.
 */
router.get("/settings/tax-rules", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const tenant = await models.tenants.findByPk(req.tenantId);
  return ok(res, {
    rules: {
      gst_on_toll: !!tenant?.gst_on_toll,
      gst_on_parking: !!tenant?.gst_on_parking,
      gst_on_other: tenant?.gst_on_other == null ? true : !!tenant.gst_on_other,
      gst_pct: tenant?.gst_pct ?? 5,
    },
  });
});
router.patch("/settings/tax-rules", async (req, res) => {
  if (!requireTenant(req, res)) return;
  if (!(await requireMasterAdmin(req, res))) return;
  const tenant = await models.tenants.findByPk(req.tenantId);
  if (!tenant) return fail(res, 404, "Tenant not found");
  const b = req.body || {};
  const patch = { updated_at: new Date() };
  ["gst_on_toll", "gst_on_parking", "gst_on_other"].forEach((k) => { if (b[k] !== undefined) patch[k] = !!b[k]; });
  if (b.gst_pct !== undefined && b.gst_pct !== "" && Number.isFinite(Number(b.gst_pct))) patch.gst_pct = Number(b.gst_pct);
  await tenant.update(patch);
  return ok(res, { rules: { gst_on_toll: !!tenant.gst_on_toll, gst_on_parking: !!tenant.gst_on_parking, gst_on_other: !!tenant.gst_on_other, gst_pct: tenant.gst_pct } });
});

/**
 * Attach a receipt from the ADMIN side (office), not just the driver's phone.
 *
 * "No receipt, no charge" strikes any toll/parking/other charge that has no
 * matching receipt kind at billing time. The receipt used to be uploadable only
 * on the driver's duty slip, so if the driver skipped the photo the desk had no
 * way to keep a genuine charge except force_charges. This lets the office upload
 * the receipt itself, stored with the SAME kind the billing rule looks for.
 */
const RECEIPT_KINDS = new Set(["toll_receipt", "parking_receipt", "other_receipt"]);
router.post("/trips/:id/slip-media", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  const kind = String(req.body?.kind || "");
  if (!RECEIPT_KINDS.has(kind)) return fail(res, 400, "kind must be toll_receipt, parking_receipt or other_receipt");
  const dataUrl = String(req.body?.data_url || "");
  if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(dataUrl)) return fail(res, 400, "Attach an image receipt (PNG/JPG/WebP)");
  if (dataUrl.length > 8 * 1024 * 1024) return fail(res, 400, "Image is too large: keep it under ~6 MB");
  const row = await models.trip_slip_media.create({
    tenant_id: req.tenantId || trip.tenant_id, trip_id: trip.id, kind, data_url: dataUrl,
    captured_at: new Date(), label: String(req.body?.label || "").slice(0, 120) || `Uploaded by ${req.admin?.name || "office"}`,
  });
  return ok(res, { media: { id: row.id, kind: row.kind, label: row.label, data_url: row.data_url } });
});

// Remove a receipt the office attached (a wrong/blurred upload).
router.delete("/trips/:id/slip-media/:mid", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  const row = await models.trip_slip_media.findOne({ where: sc(req, { id: req.params.mid, trip_id: trip.id }) });
  if (!row) return fail(res, 404, "Receipt not found");
  await row.destroy();
  return ok(res, { deleted: req.params.mid });
});

/**
 * Book a corporate trip.
 *
 * The desk takes these by phone and email from a travel desk, so the form
 * carries the whole booking: guest AND booker contacts, reporting time, the
 * rate-card state: not just the four fields the seeder used. Everything past
 * client_id is optional: a call that arrives as "Infosys, Innova, tomorrow 6am"
 * must still become a trip, and the rest gets filled in before dispatch.
 */
router.post("/trips", async (req, res) => {
  const b = req.body || {};
  if (!b.client_id) return fail(res, 400, "client_id is required");
  // The guest's and the travel desk's numbers are the client's, not ours: take
  // them as given (tidied, never rejected). Every number dispatch has to RING
  // still goes through the strict ten-digit rule.
  applyLoosePhones(b, "guest_phone", "booker_phone");
  // which rental package was sold, and when the booking was actually taken:
  // the reporting time answers a different question entirely
  const rentalPackage = b.rental_package || null;
  const client = await models.customers.findOne({ where: sc(req, { id: b.client_id }) });
  if (!client) return fail(res, 404, "Client not found");

  // QA-2026-11: validate before the database sees it. Service is a whitelist
  // ("Rental" is stored as "rental"); end >= start; a past date only when the
  // desk ticks Backdated entry; km is a number.
  const svc = rules.cleanServiceType(b.service_type);
  if (svc.error) return fail(res, 400, svc.error);
  const dates = rules.checkTripDates(b, { allowPast: b.backdate === true || b.backdate === "true" || b.backdate === 1 });
  if (dates.error) return fail(res, 400, dates.error);
  const estKm = rules.cleanKm(b.est_distance_km, "Estimated distance");
  if (estKm.error) return fail(res, 400, estKm.error);
  const estToll = rules.cleanCharge(b.toll, "Toll");
  if (estToll.error) return fail(res, 400, estToll.error);
  const estHours = rules.cleanKm(b.hours, "Hours", 24 * 31);
  if (estHours.error) return fail(res, 400, estHours.error);
  b.service_type = svc.value;
  b.trip_date = dates.trip_date;
  b.trip_end_date = dates.trip_end_date;

  // Auto-price from the client's contracted card for the chosen state, through
  // the same quote input assign / close / bill use.
  const input = { hours: estHours.value || 0, night: !!b.night && b.night !== "false", toll: estToll.value || 0 };
  const draft = {
    service_type: b.service_type, vehicle_class: b.vehicle_class, state: b.state, rental_package: rentalPackage,
    est_distance_km: estKm.value || 0, trip_date: b.trip_date, trip_end_date: b.trip_end_date || b.trip_date,
    pricing_snapshot: JSON.stringify({ input }),
  };
  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: b.client_id }) });
  const estimate = cells.length
    ? billing.quoteTrip(cells, rules.tripQuoteInput(draft, { toll: input.toll }))
    : { matched: false, base_fare: 0, extras: 0, total: 0, breakdown: [], cell: null };
  // GST follows the company rule, not a number in the request body
  const tenantRow = await models.tenants.findByPk(req.tenantId || client.tenant_id, { attributes: ["gst_pct"] });

  // Keep the traveller directory in sync with the booking form. The booking
  // may carry guest details as free text, but Guests 360 needs a stable master
  // row to count trips and billed value. Reuse the same guest for repeated
  // bookings from this client when name + phone match; otherwise create it.
  let guestId = b.guest_id || null;
  if (!guestId && String(b.guest_name || "").trim()) {
    const guestName = String(b.guest_name).trim();
    const guestPhone = b.guest_phone ? String(b.guest_phone).trim() : null;
    const guestWhere = sc(req, { client_id: b.client_id, name: guestName });
    if (guestPhone) guestWhere.phone = guestPhone;
    const guest = await models.corporate_guests.findOne({ where: guestWhere });
    const row = guest || await models.corporate_guests.create({
      tenant_id: req.tenantId, client_id: b.client_id, name: guestName,
      phone: guestPhone, email: b.guest_email || null, status: 1,
    });
    guestId = row.id;
  }

  // Next code comes from the highest code ever issued, not the row count:
  // once delete exists, a count reuses the code of whatever was removed.
  const row = await models.corporate_trips.create({
    tenant_id: req.tenantId,
    trip_code: await rules.nextTripCode(req.tenantId || client.tenant_id),
    client_id: b.client_id, guest_id: guestId, guest_name: b.guest_name || null,
    guest_phone: b.guest_phone || null, guest_email: b.guest_email || null,
    booker_name: b.booker_name || null, booker_phone: b.booker_phone || null, booker_email: b.booker_email || null,
    service_type: b.service_type || null,
    rental_package: rentalPackage,
    booked_at: new Date(), vehicle_class: b.vehicle_class || null,
    pickup_address: b.pickup_address || null, drop_address: b.drop_address || null,
    trip_date: b.trip_date || null, trip_time: b.trip_time || null,
    // end of the journey: same day unless the desk says otherwise
    trip_end_date: b.trip_end_date || b.trip_date || null,
    trip_end_time: b.trip_end_time || null,
    reporting_at: b.reporting_at || null, state: b.state || null,
    est_distance_km: estKm.value || null,
    // PHASE 1 prices itself off the client's contracted card for the state
    // chosen above. The desk does not type a fare: a typed fare is how a
    // contract quietly stops being the contract. Vendor cost belongs to
    // PHASE 2 (allot), final billing to PHASE 3, so both start at zero.
    client_billing: estimate.total, vendor_cost: 0,
    rate_card_id: estimate.cell?.id || null,
    pricing_snapshot: JSON.stringify({ phase: "booking", input, ...estimate }),
    gst_pct: tenantRow?.gst_pct ?? 5, status: "assign_pending", notes: b.notes || null,
  });
  await notify.emit(req, "corp.trip_requested", {
    entity: { type: "corporate_trip", id: row.id },
    hints: { customer_id: row.client_id },
    direct: { travel_desk: { name: row.booker_name, phone: row.booker_phone, email: row.booker_email } },
    vars: {
      client_name: client.name, trip_code: row.trip_code, guest_name: row.guest_name,
      pickup_address: row.pickup_address, drop_address: row.drop_address,
      trip_date: row.trip_date, trip_time: row.trip_time, service_type: row.service_type,
    },
  }).catch(() => undefined);
  return ok(res, { trip: row });
});

/**
 * Archive / restore / delete a trip: the master admin's broom.
 *
 * Trial and dummy trips accumulate while testing; they must not pollute the
 * pipeline, the KPIs or the month's money. Archive parks a row out of every
 * operational query but keeps it recoverable. Permanent delete is a second,
 * separate step and only from the archive: and never for a trip that has
 * reached billing, because a billed trip is part of the money trail.
 */
async function requireMasterAdmin(req, res) {
  if (["org_owner", "platform_admin"].includes(req.admin.role)) return true;
  const u = await models.admin_users.findByPk(req.admin.id, { attributes: ["role_key"] });
  if (u?.role_key) {
    const role = await models.roles.findOne({ where: { tenant_id: req.tenantId, key: u.role_key, status: 1 } });
    if (role?.is_admin) return true;
  }
  fail(res, 403, "Only the master admin can archive or delete trips");
  return false;
}

/**
 * Edit a trip's particulars: guest spelling, timings, addresses, the cab
 * label, which driver. The phone call gets things wrong and the desk must be
 * able to fix them without cancel-and-rebook. Money and lifecycle are NOT
 * editable here: billing has its own phase and status has its own buttons:
 * an edit form that can also change the money is how contracts leak.
 */
router.patch("/trips/:id", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  const b = req.body || {};
  applyLoosePhones(b, "guest_phone", "booker_phone");
  const EDITABLE = [
    "guest_name", "guest_phone", "guest_email", "booker_name", "booker_phone", "booker_email",
    "pickup_address", "drop_address", "trip_date", "trip_end_date", "trip_time", "trip_end_time",
    "reporting_at", "state", "vehicle_class", "vehicle_label", "rental_package",
    "service_type", "est_distance_km", "notes",
  ];
  const patch = {};
  for (const f of EDITABLE) if (b[f] !== undefined) patch[f] = b[f] === "" ? null : b[f];
  // QA-2026-11: the same rules as booking, and nothing that changes the price
  // once the trip sits on a tax invoice.
  const ymd0 = (v) => (v ? String(v).slice(0, 10) : null);
  if (patch.service_type !== undefined) {
    const svc = rules.cleanServiceType(patch.service_type);
    if (svc.error) return fail(res, 400, svc.error);
    patch.service_type = svc.value;
  }
  if (patch.est_distance_km !== undefined) {
    const km = rules.cleanKm(patch.est_distance_km, "Estimated distance");
    if (km.error) return fail(res, 400, km.error);
    patch.est_distance_km = km.value;
  }
  for (const [k, label] of [["trip_date", "Trip date"], ["trip_end_date", "Return date"]]) {
    if (patch[k] === undefined) continue;
    const d = rules.cleanDate(patch[k], label);
    if (d.error) return fail(res, 400, d.error);
    patch[k] = d.value;
  }
  const backdate = b.backdate === true || b.backdate === "true" || b.backdate === 1;
  if (patch.trip_date && ymd0(patch.trip_date) !== ymd0(trip.trip_date) && !backdate && patch.trip_date < rules.todayIST())
    return fail(res, 400, "The new trip date is in the past. Tick Backdated entry if this trip already happened.");
  const PRICED = ["trip_date", "trip_end_date", "state", "vehicle_class", "rental_package", "service_type", "est_distance_km"];
  const pricedChange = PRICED.some((k) => patch[k] !== undefined && String(patch[k] ?? "") !== String(k.includes("date") ? ymd0(trip[k]) ?? "" : trip[k] ?? ""));
  if (pricedChange && trip.invoice_id) {
    const inv = await models.corporate_invoices.findOne({ where: sc(req, { id: trip.invoice_id }), attributes: ["invoice_no", "locked"] });
    return fail(res, 400, `This trip is on invoice ${inv?.invoice_no || trip.invoice_id}${inv?.locked ? " (locked, filed)" : ""}: dates, route and pricing can no longer change. Raise a credit or debit note instead.`);
  }
  if (b.driver_id !== undefined && Number(b.driver_id || 0) !== Number(trip.driver_id || 0)
      && !["assign_pending", "assigned"].includes(trip.status))
    return fail(res, 400, "Use Assign to change the driver of a trip that has started, finished or been cancelled");
  if (b.driver_id !== undefined) {
    if (b.driver_id) {
      const d = await models.drivers.findOne({ where: sc(req, { id: b.driver_id }) });
      if (!d) return fail(res, 404, "Driver not found");
      patch.driver_id = d.id;
    } else patch.driver_id = null;
  }
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to update");
  // Moving the start date moves the end with it, keeping the trip's length:
  // a same-day trip moved from the 29th to the 31st used to keep ending on the
  // 29th, i.e. before it started, and per-day pricing read a negative span.
  const ymd = (v) => (v ? String(v).slice(0, 10) : null);
  if (patch.trip_date && b.trip_end_date === undefined && trip.trip_date && ymd(patch.trip_date) !== ymd(trip.trip_date)) {
    const dayMs = 86400000;
    const span = trip.trip_end_date ? Math.max(0, Math.round((Date.parse(ymd(trip.trip_end_date)) - Date.parse(ymd(trip.trip_date))) / dayMs)) : 0;
    patch.trip_end_date = new Date(Date.parse(ymd(patch.trip_date)) + span * dayMs).toISOString().slice(0, 10);
  }
  if (patch.trip_end_date && (patch.trip_date || trip.trip_date)
      && String(patch.trip_end_date) < String(ymd(patch.trip_date || trip.trip_date)))
    return fail(res, 400, "The trip cannot end before it starts");
  patch.updated_at = new Date();
  await trip.update(patch);
  // a new date can put the allotted driver / cab on top of another trip
  let clashes = [];
  if ((patch.trip_date || patch.trip_end_date) && (trip.driver_id || trip.vehicle_id)) {
    const D = require("../services/dispatch");
    const busy = await D.commitments(req.tenantId, {
      driverIds: trip.driver_id ? [trip.driver_id] : [], vehicleIds: trip.vehicle_id ? [trip.vehicle_id] : [],
      from: ymd(trip.trip_date), to: ymd(trip.trip_end_date) || ymd(trip.trip_date), exclude: { kind: "corporate_trip", id: trip.id },
    });
    clashes = [...(busy.drivers.get(trip.driver_id) || []).map((c) => ({ who: "driver", ...c })),
      ...(busy.vehicles.get(trip.vehicle_id) || []).map((c) => ({ who: "cab", ...c }))];
  }
  return ok(res, { trip, clashes });
});

// A booking filed under the wrong customer row (duplicate client records,
// desk mistakes): master admin moves it; money and history travel with it.
router.post("/trips/:id/reassign-client", async (req, res) => {
  if (!(await requireMasterAdmin(req, res))) return;
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  const client = await models.customers.findOne({ where: sc(req, { id: req.body?.client_id }) });
  if (!client) return fail(res, 404, "Target client not found");
  if (trip.invoice_id) return fail(res, 400, "This trip is on an invoice: move the invoice first");
  await trip.update({ client_id: client.id, updated_at: new Date() });
  return ok(res, { trip, client: { id: client.id, name: client.name } });
});

router.post("/trips/:id/archive", async (req, res) => {
  if (!(await requireMasterAdmin(req, res))) return;
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  if (trip.archived_at) return fail(res, 400, "Trip is already archived");
  await trip.update({ archived_at: new Date(), archived_by: req.admin.name || req.admin.email, updated_at: new Date() });
  return ok(res, { trip });
});

router.post("/trips/:id/restore", async (req, res) => {
  if (!(await requireMasterAdmin(req, res))) return;
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  if (!trip.archived_at) return fail(res, 400, "Trip is not archived");
  await trip.update({ archived_at: null, archived_by: null, updated_at: new Date() });
  return ok(res, { trip });
});

router.delete("/trips/:id", async (req, res) => {
  if (!(await requireMasterAdmin(req, res))) return;
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  // Delete is allowed directly from any phase now (not archive-first): but a
  // trip on the money trail can still only ever be archived, never deleted.
  if (trip.invoice_id || ["billed", "settled"].includes(trip.status))
    return fail(res, 400, "This trip is on the money trail (billed/settled or invoiced): it can be archived but never deleted");
  // the slip photos and notification log belong to the trip; they go with it
  await models.trip_slip_media.destroy({ where: { trip_id: trip.id } });
  await models.trip_notifications.destroy({ where: { trip_id: trip.id } });
  await trip.destroy();
  return ok(res, { deleted: trip.trip_code });
});

/**
 * Import a month's duty sheet (Excel → rows prepared by the caller).
 *
 * The desk keeps a one-row-per-day trip register; this brings it in BOTH WAYS:
 * the trip lands in Booking Management with its money, and the cab + driver
 * land in the Fleet masters (find-or-create, so a cab that already exists is
 * linked, never duplicated). Idempotent via a [source#sr] tag in notes:
 * re-running an import skips everything it already created.
 */
router.post("/trips/import", async (req, res) => {
  if (!(await requireMasterAdmin(req, res))) return;
  const source = String(req.body?.source || "").trim();
  const rowsIn = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (!source || !rowsIn.length) return fail(res, 400, "source and rows[] are required");

  const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const out = { created: 0, skipped: 0, clients_created: [], drivers_created: [], vehicles_created: [], issues: [] };

  // one read of the masters; find-or-create against in-memory maps
  const [allClients, allDrivers, allVehicles] = await Promise.all([
    models.customers.findAll({ where: sc(req, {}) }),
    models.drivers.findAll({ where: sc(req, {}) }),
    models.fleet_vehicles.findAll({ where: sc(req, {}) }),
  ]);
  // Two customer rows can share a name (the live Patel duplicate does). When
  // they do, the CONTRACTED one: the row with a rate card, then the older
  // row: is the one an import must attach money to.
  const clientByName = new Map();
  for (const c of allClients) {
    const k = String(c.name).trim().toLowerCase();
    const cur = clientByName.get(k);
    const better = !cur
      || (c.has_rate_card && !cur.has_rate_card)
      || (!!c.has_rate_card === !!cur.has_rate_card && c.id < cur.id);
    if (better) clientByName.set(k, c);
  }
  const driverByPhone = new Map(allDrivers.filter((d) => d.phone_number).map((d) => [norm(d.phone_number), d]));
  const driverByName = new Map(allDrivers.map((d) => [String(d.name).trim().toLowerCase(), d]));
  const vehicleByReg = new Map(allVehicles.map((v) => [norm(v.registration_number), v]));

  // the fleet master demands a vehicle TYPE; imported cabs bind by class name,
  // falling back through SUV to Sedan the way the Core master's own form does
  const typeIdFor = async (cls) => {
    const exact = cls && (await models.vehicle_types.findOne({ where: { name: String(cls).trim() } }));
    if (exact) return exact.id;
    for (const name of [/suv|innova|tempo/i.test(cls || "") ? "SUV" : "Sedan", "Sedan", "SUV"]) {
      const t = await models.vehicle_types.findOne({ where: { name } });
      if (t) return t.id;
    }
    return 1;
  };

  for (const r of rowsIn) {
    try {
    const tag = `[${source}#${r.sr}]`;
    const dupe = await models.corporate_trips.findOne({ where: sc(req, { notes: { [Op.like]: `%${tag}%` } }) });
    if (dupe) { out.skipped++; continue; }

    // client: the register abbreviates; the caller sends the canonical name
    const key = String(r.client_name || "").trim().toLowerCase();
    if (!key) { out.issues.push(`#${r.sr}: no client name, skipped`); continue; }
    let client = clientByName.get(key)
      || allClients.find((c) => c.name.toLowerCase().startsWith(key.split(" ")[0]));
    if (!client) {
      client = await models.customers.create({
        tenant_id: req.tenantId, name: r.client_name.trim(),
        segment: r.client_segment || "corporate",
      });
      clientByName.set(key, client); allClients.push(client);
      out.clients_created.push(client.name);
    }

    // driver: phone is the identity a register actually keeps stable
    let driver = null;
    if (r.driver_name || r.driver_phone) {
      driver = (r.driver_phone && driverByPhone.get(norm(r.driver_phone)))
        || driverByName.get(String(r.driver_name || "").trim().toLowerCase()) || null;
      if (!driver && r.driver_name) {
        driver = await models.drivers.create({
          tenant_id: req.tenantId, name: String(r.driver_name).trim(),
          phone_number: String(r.driver_phone || "").replace(/\D/g, "").slice(-10) || "0000000000",
        });
        if (r.driver_phone) driverByPhone.set(norm(r.driver_phone), driver);
        driverByName.set(driver.name.toLowerCase(), driver);
        out.drivers_created.push(driver.name);
      }
    }

    // vehicle: matched on the normalised plate (the same rule as the unique guard)
    let vehicle = null;
    if (r.vehicle_reg) {
      vehicle = vehicleByReg.get(norm(r.vehicle_reg)) || null;
      if (!vehicle) {
        vehicle = await models.fleet_vehicles.create({
          tenant_id: req.tenantId, registration_number: String(r.vehicle_reg).trim(),
          vehicle_type_id: await typeIdFor(r.vehicle_class),
          vehicle_class: r.vehicle_class || null, ownership: "vendor",
          assigned_driver_id: driver?.id || null,
          veh_status: "active", availability: "available", status: 1,
        });
        vehicleByReg.set(norm(r.vehicle_reg), vehicle);
        out.vehicles_created.push(vehicle.registration_number);
      }
    }

    const billing = parseFloat(r.client_billing) || 0;
    const trip = await models.corporate_trips.create({
      tenant_id: req.tenantId,
      trip_code: null, // set below from id so bulk import cannot race the max-code read
      client_id: client.id,
      guest_name: r.guest_name || null, guest_phone: r.guest_phone || null,
      service_type: r.service_type || "rental", rental_package: r.rental_package || null,
      vehicle_class: r.vehicle_class || null,
      vehicle_label: [r.vehicle_reg, r.vehicle_class].filter(Boolean).join(" · ") || null,
      driver_id: driver?.id || null,
      pickup_address: r.pickup || null, drop_address: r.drop || null,
      booked_at: r.booked_at || r.trip_date || new Date(),
      trip_date: r.trip_date || null, trip_end_date: r.trip_end_date || r.trip_date || null,
      trip_time: r.trip_time || null, reporting_at: r.reporting_at || null,
      state: r.state || null,
      est_distance_km: r.distance_km ? parseInt(r.distance_km, 10) : null,
      client_billing: billing, final_client_billing: billing || null,
      vendor_cost: parseFloat(r.vendor_cost) || 0,
      client_received: r.client_paid ? billing : 0,
      client_payment_mode: r.client_paid ? (r.payment_mode || "Online") : null,
      client_payment_at: r.client_paid ? (r.trip_end_date || r.trip_date || new Date()) : null,
      gst_pct: 0, // register amounts are as-billed; do not add tax on top of history
      status: billing > 0 ? "billed" : "completed",
      notes: [r.remarks, `Imported from duty register ${tag}`].filter(Boolean).join(" · "),
    });
    await trip.update({ trip_code: "TRP-" + String(7100 + trip.id) });
    out.created++;
    } catch (e) {
      out.issues.push(`#${r.sr}: ${e.message}: row skipped, fix and re-run`);
    }
  }
  return ok(res, out);
});

/**
 * Record money RECEIVED from the client.
 *
 * Kept separate from the invoice because a corporate client pays against a
 * bank statement line, not against our billing screen: the desk needs to say
 * "₹8,000 landed by NEFT with this UTR" against the trip the moment it clears,
 * whether or not the invoice has been raised.
 */
router.post("/trips/:id/receive-payment", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const amount = Math.round(parseFloat(req.body?.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) return fail(res, 400, "amount is required");
  if (!req.body?.mode) return fail(res, 400, "Payment mode is required: how did the money arrive?");
  const advance = req.body?.advance === true || req.body?.advance === "true" || req.body?.advance === 1;
  const paidAt = req.body?.paid_at ? new Date(req.body.paid_at) : new Date();
  if (isNaN(paidAt)) return fail(res, 400, "Payment date is not a real date");
  // QA-2026-11: capped to what the client owes (bill + GST), under a row lock,
  // so a typo or a double click cannot record more than was billed. Money
  // before the bill is an explicit advance.
  const out = await sequelize.transaction(async (t) => {
    const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }), transaction: t, lock: t.LOCK.UPDATE });
    if (!trip) throw httpError(404, "Trip not found");
    if (trip.status === "cancelled") throw httpError(400, "This trip is cancelled: record the money against another trip or as a client advance");
    const billedBase = trip.final_client_billing ?? null;
    const client = await models.customers.findOne({ where: sc(req, { id: trip.client_id }), attributes: ["rcm"], transaction: t });
    const gstPct = client?.rcm ? 0 : Number(trip.gst_pct ?? 5) || 0;
    const received = Number(trip.client_received) || 0;
    if (billedBase == null && !trip.bill_no && !trip.invoice_id) {
      if (!advance) throw httpError(400, "This trip has not been billed yet. Tick Advance to record money received before the bill.");
      if (received + amount > 10000000) throw httpError(400, "That advance is larger than any trip: check the amount");
    } else {
      const owed = Math.round((Number(billedBase ?? trip.client_billing) || 0) * (1 + gstPct / 100));
      const due = Math.round((owed - received) * 100) / 100;
      if (amount > due + 1 && !advance)
        throw httpError(400, due > 0 ? `Only Rs.${money(due)} is due on this trip (billed Rs.${money(owed)} incl. GST)` : "Nothing is due on this trip: it is fully paid");
    }
    const paymentRow = await models.corporate_trip_payments.create({
      tenant_id: req.tenantId, corporate_trip_id: trip.id, direction: "in",
      amount, mode: req.body.mode, reference: req.body.reference || null,
      paid_at: paidAt, recorded_by: req.admin?.name || null,
      note: [advance ? "Advance" : null, req.body.note || null].filter(Boolean).join(": ") || null,
    }, { transaction: t });
    await trip.update({
      client_received: received + amount,
      client_payment_mode: req.body.mode,
      client_payment_ref: req.body.reference || trip.client_payment_ref,
      client_payment_at: paidAt,
      updated_at: new Date(),
    }, { transaction: t });
    return { trip, paymentRow };
  });
  const { trip, paymentRow } = out;
  // money in → Dr Bank/Cash · Cr Accounts Receivable
  ledger.postPaymentIn(req.tenantId || trip.tenant_id, trip, paymentRow, req.admin?.name)
    .catch((e) => console.warn("[ledger] payment_in failed:", e.message));
  return ok(res, { trip, due: Math.max(0, (trip.final_client_billing ?? trip.client_billing) - trip.client_received) });
});

// The money ledger for one trip: both legs, newest first.
router.get("/trips/:id/payments", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  const payments = await models.corporate_trip_payments.findAll({
    where: { corporate_trip_id: trip.id }, order: [["paid_at", "DESC"], ["id", "DESC"]],
  });
  const billed = trip.final_client_billing ?? trip.client_billing;
  return ok(res, {
    payments,
    summary: {
      billed, received: trip.client_received || 0, client_due: Math.max(0, billed - (trip.client_received || 0)),
      vendor_cost: trip.vendor_cost || 0, vendor_paid: trip.vendor_paid || 0,
      // QA-2026-11: not clamped, so an overpayment is visible (negative)
      driver_due: Math.round(((trip.vendor_cost || 0) - (trip.vendor_paid || 0)) * 100) / 100,
    },
  });
});

/**
 * QA-2026-11: the status change follows the pipeline, one step at a time
 * (assign_pending -> assigned -> on_trip -> awaiting_slip -> completed ->
 * billed -> settled), each step only when its facts exist. Cancel is allowed
 * before billing and never for a billed or invoiced trip; it records who, when
 * and why, frees the driver, withdraws the trip's cost accrual and tells the
 * people involved.
 */
router.patch("/trips/:id/status", async (req, res) => {
  const status = req.body?.status;
  if (!STAGES.includes(status) && status !== "cancelled") return fail(res, 400, "Invalid status");
  const reason = String(req.body?.reason || req.body?.cancel_reason || "").trim().slice(0, 255);
  if (status === "cancelled" && reason.length < 3) return fail(res, 400, "Give a reason for the cancellation");
  const by = req.admin?.name || req.admin?.email || null;
  const before = {};
  const trip = await sequelize.transaction(async (t) => {
    const row = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }), transaction: t, lock: t.LOCK.UPDATE });
    if (!row) throw httpError(404, "Trip not found");
    if (row.status === status) return row;
    const why = rules.transitionError(row, status);
    if (why) throw httpError(400, why);
    before.status = row.status;
    before.driver_id = row.driver_id;
    const patch = { status, updated_at: new Date() };
    if (status === "cancelled") Object.assign(patch, { cancel_reason: reason, cancelled_at: new Date(), cancelled_by: by });
    await row.update(patch, { transaction: t });
    if (status === "cancelled") await rules.setDriverAvailability(row.tenant_id, row.driver_id, "available", { exceptTripId: row.id, transaction: t });
    return row;
  });
  if (status === "cancelled" && before.status) {
    // the cost accrual (if a proforma posted one) goes with the trip
    ledger.unpost(trip.tenant_id, "trip_cost", trip.id).catch((e) => console.warn("[ledger] cancel unpost failed:", e.message));
    await notify.emit(req, "corp.trip_cancelled", {
      entity: { type: "corporate_trip", id: trip.id },
      hints: { driver_id: trip.driver_id, customer_id: trip.client_id },
      direct: {
        guest: { name: trip.guest_name, phone: trip.guest_phone, email: trip.guest_email },
        travel_desk: { name: trip.booker_name, phone: trip.booker_phone, email: trip.booker_email },
        ...(trip.driver_id ? { driver: { name: trip.driver_name, phone: trip.driver_phone } } : {}),
      },
      vars: {
        client_name: (await models.customers.findByPk(trip.client_id))?.name || "",
        trip_code: trip.trip_code, guest_name: trip.guest_name, driver_name: trip.driver_name || "",
        trip_date: trip.trip_date, pickup_address: trip.pickup_address, cancel_reason: reason, cancelled_by: by || "",
      },
    }).catch(() => undefined);
  }
  return ok(res, { trip });
});

/**
 * QA-2026-11: the driver logged a day beyond the booked end date on the public
 * slip. That no longer stretches the bill by itself: the office approves it
 * here, which extends trip_end_date to the last day driven, or rejects it
 * (approve: false) and the bill stays on the booked days.
 */
router.post("/trips/:id/approve-extra-day", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  if (trip.invoice_id) return fail(res, 400, "This trip is on an invoice: its dates can no longer change");
  if (!trip.extra_day_requested) return fail(res, 400, "There is no extra-day request on this trip");
  const approve = req.body?.approve !== false && req.body?.approve !== "false";
  const patch = { extra_day_requested: false, updated_at: new Date() };
  if (approve) {
    const legs = await models.corporate_trip_legs.findAll({ where: sc(req, { trip_id: trip.id }), raw: true });
    const lastDate = legs.map((l) => l.leg_date && String(l.leg_date).slice(0, 10)).filter(Boolean).sort().pop();
    const days = rules.legDaysAll(legs);
    let end = lastDate;
    if (!end && trip.trip_date) {
      end = new Date(Date.parse(String(trip.trip_date).slice(0, 10)) + Math.max(0, days - 1) * 86400000).toISOString().slice(0, 10);
    }
    if (end && (!trip.trip_end_date || end > String(trip.trip_end_date).slice(0, 10))) patch.trip_end_date = end;
  }
  patch.close_notes = [trip.close_notes, `Extra day ${approve ? "approved" : "rejected"} by ${req.admin?.name || req.admin?.email || "office"}`].filter(Boolean).join(" | ");
  await trip.update(patch);
  return ok(res, { trip, approved: approve });
});

// A slip link is a bearer key: whoever holds it can run the duty and the guest
// sign-off. It used to be the lower-cased trip code (TRP-7101 -> trp-7101),
// which is guessable and collided whenever two trips shared a code. New links
// are random; a trip that already has one keeps it, so links already sent work.
const newSlipCode = rules.newSlipCode;
const slipCodeFor = (trip) => (trip.slip_code && !rules.isWeakSlipCode(trip.slip_code, trip.trip_code) ? trip.slip_code : newSlipCode());

/**
 * Dispatch automation.
 *
 * This used to build five message rows by hand right here, with the subject
 * string baked into the route handler. It now emits ONE event and the
 * Notification Center decides the rest: which channels, which recipients, which
 * template, whether the tenant even wants it. Adding "also WhatsApp the vendor"
 * is a toggle now instead of an edit to this function.
 *
 * The contacts still come from the trip because a corporate guest is a person on
 * a booking, not a row in Customer Master: `direct` is exactly for that case.
 */
async function createDispatchNotifications(req, trip) {
  await notify.emit(req, "corp.trip_assigned", {
    entity: { type: "corporate_trip", id: trip.id },
    hints: { driver_id: trip.driver_id, customer_id: trip.client_id },
    direct: {
      guest: { name: trip.guest_name, phone: trip.guest_phone, email: trip.guest_email },
      travel_desk: { name: trip.booker_name, phone: trip.booker_phone, email: trip.booker_email },
    },
    vars: {
      client_name: (await models.customers.findByPk(trip.client_id))?.name || "",
      trip_code: trip.trip_code, guest_name: trip.guest_name,
      driver_name: trip.driver_name, driver_phone: trip.driver_phone,
      vehicle_number: trip.vehicle_label || "", vehicle_model: trip.vehicle_label || "",
      reporting_time: trip.reporting_at || trip.trip_time || "",
      pickup_address: trip.pickup_address, drop_address: trip.drop_address,
      trip_date: trip.trip_date, slip_url: await slipUrl(trip),
    },
  });
  return tripMessages(req, trip.id);
}

/**
 * The duty slip a driver actually opens on their phone.
 *
 * The base is the trip's own company (services/tenant-links.js slipBaseUrl):
 * Pulpit keeps SLIP_BASE_URL or https://admin.pulpitcabs.com; another company
 * gets its slip link, else its console host. The path is /d/<code> on every
 * host: the console bundle serves the public DutySlip page at /d/:code (App.jsx)
 * and that page reads /duty/<code>, which the console host proxies to the API.
 */
// Only a stored code is a working link; a trip that was never assigned has none.
const slipUrl = async (trip) =>
  (trip.slip_code ? `${await slipBaseUrl(trip.tenant_id)}/d/${trip.slip_code}` : "");
/** The same link without the scheme, the way the console shows it. */
const slipDisplay = (url) => String(url || "").replace(/^https?:\/\//i, "");

/**
 * The outbox rows about one trip: what the Pipeline's automation panel shows.
 *
 * Shaped to the old trip_notifications contract (body_preview, event) so the
 * existing panel keeps working, with the ledger's extra columns alongside. The
 * UI gains provider and delivery state without a rewrite.
 */
async function tripMessages(req, tripId) {
  const rows = await models.notif_outbox.findAll({
    where: sc(req, { entity_type: "corporate_trip", entity_id: tripId }),
    order: [["id", "ASC"]],
  });
  return rows.map((r) => ({
    id: r.id, event: r.event_key, channel: r.channel,
    recipient_role: r.recipient_role, recipient_name: r.recipient_name,
    recipient_contact: r.recipient_contact, subject: r.subject,
    body_preview: (r.body || "").split("\n")[0].slice(0, 160),
    body: r.body, status: r.status, provider: r.provider, error: r.error,
    sent_at: r.sent_at, delivered_at: r.delivered_at, created_at: r.created_at,
  }));
}

// assign driver + auto-dispatch (design 2-step Assign → success). Billing is
// (re)computed from the client's contracted rate card, never hand-entered.
router.post("/trips/:id/assign", async (req, res) => {
  const { driver_id, vendor_name, driver_amount, new_driver, vehicle_id } = req.body || {};
  const b = req.body || {};
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  // QA-2026-11: a trip that is over (signed, billed, invoiced, settled or
  // cancelled) is never re-assigned; its driver is part of the record.
  const assignBlock = (t) => {
    if (t.invoice_id) return "This trip is on an invoice: it cannot be re-assigned";
    if (t.bill_no) return `This trip has been billed (${t.bill_no}): it cannot be re-assigned`;
    if (t.slip_submitted_at) return "The guest has signed this duty slip: the trip is over and cannot be re-assigned";
    if (["awaiting_slip", "completed", "billed", "settled", "cancelled"].includes(t.status))
      return `A trip that is ${STAGE_LABEL[t.status] || t.status} cannot be re-assigned`;
    return null;
  };
  const blocked = assignBlock(trip);
  if (blocked) return fail(res, 400, blocked);
  // a cab picked from the vehicle master (the allotment board); without one the
  // driver's own cab text is used, as before
  const vehicle = vehicle_id ? await models.fleet_vehicles.findOne({ where: sc(req, { id: vehicle_id }) }) : null;
  if (vehicle_id && !vehicle) return fail(res, 404, "Vehicle not found");
  let committed = null;
  if (driver_amount != null && driver_amount !== "") {
    committed = Number(driver_amount);
    if (!Number.isFinite(committed) || committed < 0 || committed > 1000000) return fail(res, 400, "Driver amount must be an amount from 0 to 10,00,000");
  }

  // resolve driver: existing id OR a brand-new driver saved to the fleet for reuse
  let driver = null;
  if (driver_id) {
    driver = await models.drivers.findOne({ where: sc(req, { id: driver_id }) });
    if (!driver) return fail(res, 404, "Driver not found");
  } else if (new_driver && new_driver.name && new_driver.phone_number) {
    const perr = applyPhones(new_driver, "phone_number");
    if (perr) return fail(res, 400, perr);
  }
  if (!driver && !(new_driver && new_driver.name && new_driver.phone_number)) return fail(res, 400, "Pick a driver or add a new one");

  // The cab (and an existing driver) must be free for the trip's dates. The
  // allot picker already shows the clash and asks for an acknowledgement; the
  // server enforces it so an API call cannot double-book a cab.
  const ymd = (v) => (v ? String(v).slice(0, 10) : null);
  let clashes = [];
  if (trip.trip_date && (vehicle || driver)) {
    const D = require("../services/dispatch");
    const busy = await D.commitments(req.tenantId || trip.tenant_id, {
      driverIds: driver ? [driver.id] : [], vehicleIds: vehicle ? [vehicle.id] : [],
      from: ymd(trip.trip_date), to: ymd(trip.trip_end_date) || ymd(trip.trip_date), exclude: { kind: "corporate_trip", id: trip.id },
    });
    clashes = [...(driver ? busy.drivers.get(driver.id) || [] : []).map((c) => ({ who: "driver", ...c })),
      ...(vehicle ? busy.vehicles.get(vehicle.id) || [] : []).map((c) => ({ who: "cab", ...c }))];
  }
  const allowClash = b.allow_clash === true || b.allow_clash === "true" || b.allow_clash === 1;
  if (clashes.some((c) => c.who === "cab") && !allowClash) {
    return res.status(409).json({
      ok: false, code: "CLASH", clashes,
      message: `This cab is already allotted on ${clashes.filter((c) => c.who === "cab").map((c) => `${c.ref} (${c.date})`).join(", ")}. Confirm the clash to allot it anyway.`,
    });
  }

  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: trip.client_id }) });
  const prev = { driver_id: trip.driver_id, driver_name: trip.driver_name, driver_phone: trip.driver_phone, vehicle_id: trip.vehicle_id, vehicle_label: trip.vehicle_label, slip_code: trip.slip_code, status: trip.status };
  let q = null;
  let handover = null;
  let wasRunning = false;
  await sequelize.transaction(async (t) => {
    // re-read under a lock: the slip may have been signed or the trip billed meanwhile
    const row = await models.corporate_trips.findOne({ where: { id: trip.id }, transaction: t, lock: t.LOCK.UPDATE });
    const again = assignBlock(row);
    if (again) throw httpError(400, again);
    if (!driver) {
      driver = await models.drivers.create({
        tenant_id: req.tenantId, name: new_driver.name, phone_number: new_driver.phone_number,
        licence_number: new_driver.licence_number || null, home_city: new_driver.home_city || null,
        home_state: new_driver.home_state || row.state || null, vehicle_label: new_driver.vehicle_label || null,
        availability: "available", status: 1,
      }, { transaction: t });
    }
    const driverChanged = !!row.driver_id && Number(row.driver_id) !== Number(driver.id);
    // money already went to the current driver: the swap would leave that
    // payout against the wrong person, so it is settled first
    if (driverChanged && (Number(row.vendor_paid) || 0) > 0)
      throw httpError(400, `${row.driver_name || "The current driver"} has already been paid Rs.${money(row.vendor_paid)} on this trip: settle or reverse that payment before handing the trip to another driver`);

    // Mid-trip driver swap: the running day is closed at the handover reading
    // and a continuation leg (same date, so still one billed day) opens at the
    // same reading for the new driver: the odometer never jumps.
    const legs = await models.corporate_trip_legs.findAll({ where: { tenant_id: row.tenant_id, trip_id: row.id }, order: [["day_no", "ASC"]], transaction: t, lock: t.LOCK.UPDATE });
    const running = legs.filter((l) => l.started_at && l.end_km == null).pop();
    wasRunning = !!running;
    if (running && driverChanged) {
      const hk = Number(b.handover_km);
      if (b.handover_km === undefined || b.handover_km === null || b.handover_km === "" || !Number.isFinite(hk))
        throw httpError(400, "The trip is running: enter the odometer reading at the handover (handover_km)");
      if (running.start_km != null && hk < running.start_km)
        throw httpError(400, `The handover reading cannot be below today's start (${running.start_km} km)`);
      const day = running.leg_date || rules.todayIST();
      await running.update({ end_km: Math.round(hk), ended_at: new Date(), distance_km: running.start_km != null ? Math.round(hk) - running.start_km : null, status: "closed", leg_date: day }, { transaction: t });
      const nextNo = (legs[legs.length - 1]?.day_no || 0) + 1;
      await models.corporate_trip_legs.create({
        tenant_id: row.tenant_id, trip_id: row.id, day_no: nextNo, leg_date: day,
        start_km: Math.round(hk), started_at: new Date(), status: "running",
      }, { transaction: t });
      handover = { closed_day: running.day_no, handover_km: Math.round(hk), continues_as_leg: nextNo };
      await rules.rollUpLegs(row, { transaction: t });
    }

    // client billing from the contracted rate card, on the same facts the
    // booking was priced on (package, dates, hours, night, booked toll)
    q = billing.quoteTrip(cells, rules.tripQuoteInput(row, { distance_km: row.est_distance_km || 0, toll: rules.bookingInput(row).toll || 0 }));
    const clientBilling = q.matched ? q.total : row.client_billing;
    const committedCost = committed != null ? committed : row.vendor_cost;
    await row.update({
      driver_id: driver.id, driver_name: driver.name, driver_phone: driver.phone_number,
      vehicle_id: vehicle ? vehicle.id : null,
      vehicle_label: vehicle ? [vehicle.registration_number, vehicle.brand_model].filter(Boolean).join(" · ") : driver.vehicle_label,
      assigned_at: new Date(), assigned_by: req.admin?.name || req.admin?.email || null,
      vendor_name: vendor_name ?? row.vendor_name,
      vendor_cost: committedCost,
      // Freeze the estimate: the payout committed at assignment. Close will
      // overwrite vendor_cost with actuals, so without this snapshot the
      // "estimated margin" would silently rewrite itself into the final one.
      est_vendor_cost: row.est_vendor_cost != null ? row.est_vendor_cost : committedCost,
      client_billing: clientBilling,
      // a new driver gets a new link: the old driver's link stops working
      slip_code: driverChanged ? newSlipCode() : slipCodeFor(row),
      // a running trip stays on the road with its new driver
      status: wasRunning || row.status === "on_trip" ? "on_trip" : "assigned", updated_at: new Date(),
    }, { transaction: t });
    await rules.setDriverAvailability(row.tenant_id, driver.id, "on_trip", { transaction: t });
    if (driverChanged) await rules.setDriverAvailability(row.tenant_id, prev.driver_id, "available", { exceptTripId: row.id, transaction: t });
    await trip.reload({ transaction: t });
  });

  const isReassign = !!prev.driver_id && (Number(prev.driver_id) !== Number(trip.driver_id) || Number(prev.vehicle_id || 0) !== Number(trip.vehicle_id || 0));
  let notifications;
  if (!prev.driver_id) {
    notifications = await createDispatchNotifications(req, trip);
  } else if (isReassign) {
    // one message about the change, to the old driver, the new driver and the
    // desk: not a second "trip assigned" burst to everyone
    await notify.emit(req, "corp.trip_reassigned", {
      entity: { type: "corporate_trip", id: trip.id },
      hints: { driver_id: trip.driver_id, customer_id: trip.client_id },
      direct: {
        driver: { name: trip.driver_name, phone: trip.driver_phone },
        ...(Number(prev.driver_id) !== Number(trip.driver_id) ? { previous_driver: { name: prev.driver_name, phone: prev.driver_phone } } : {}),
        travel_desk: { name: trip.booker_name, phone: trip.booker_phone, email: trip.booker_email },
      },
      vars: {
        client_name: (await models.customers.findByPk(trip.client_id))?.name || "",
        trip_code: trip.trip_code, guest_name: trip.guest_name,
        driver_name: trip.driver_name, driver_phone: trip.driver_phone,
        previous_driver_name: prev.driver_name || "", previous_vehicle: prev.vehicle_label || "",
        vehicle_number: trip.vehicle_label || "", reporting_time: trip.reporting_at || trip.trip_time || "",
        pickup_address: trip.pickup_address, trip_date: trip.trip_date, slip_url: await slipUrl(trip),
      },
    }).catch(() => undefined);
    notifications = await tripMessages(req, trip.id);
  } else {
    notifications = await tripMessages(req, trip.id);
  }
  return ok(res, {
    trip, slip_code: trip.slip_code, slip_url: `/d/${trip.slip_code}`, slip_display: slipDisplay(await slipUrl(trip)),
    notifications, rate_quote: q, reassigned: isReassign, handover, clashes,
  });
});

/**
 * Edit the duty slip start-to-end (office correction).
 *
 * The driver's slip is captured on the road, but readings get fat-fingered and a
 * receipt turns up late. This lets the desk fix any slip field directly:
 * odometers, timings, where it started/ended, and the charges: without redoing
 * the whole close. Guest distance re-derives from the odometers unless a
 * distance is given explicitly. It does not touch the raised bill; re-bill if a
 * charge change needs to reach an invoice already issued.
 */
router.patch("/trips/:id/slip", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  // QA-2026-11: once billed the slip is the bill's evidence; a correction
  // after that would silently disagree with the bill (and the invoice).
  if (trip.invoice_id) return fail(res, 400, "This trip is on an invoice: the slip can no longer change. Raise a credit or debit note instead.");
  if (trip.bill_no || ["billed", "settled"].includes(trip.status))
    return fail(res, 400, `This trip has been billed${trip.bill_no ? ` (${trip.bill_no})` : ""}: slip corrections are closed. Contact accounts to re-open the bill.`);
  const b = req.body || {};
  const patch = {};
  for (const k of ["start_km", "end_km", "garage_km", "distance_km"]) {
    const v = rules.cleanKm(b[k], k.replace(/_/g, " "), 2000000);
    if (v.error) return fail(res, 400, v.error);
  }
  for (const k of ["toll", "parking", "other_charges"]) {
    if (b[k] === undefined || b[k] === null || b[k] === "") continue;
    const v = rules.cleanCharge(b[k], k.replace(/_/g, " "));
    if (v.error) return fail(res, 400, v.error);
  }
  if (b.actual_hours !== undefined && b.actual_hours !== null && b.actual_hours !== "") {
    const h = Number(b.actual_hours);
    if (!Number.isFinite(h) || h < 0 || h > 24 * 31) return fail(res, 400, "Actual hours must be a number of hours");
  }
  const num = (k) => { if (b[k] !== undefined) patch[k] = (b[k] === "" || b[k] === null) ? null : Number(b[k]); };
  const str = (k) => { if (b[k] !== undefined) patch[k] = String(b[k] || "").trim() || null; };
  const dte = (k) => { if (b[k] !== undefined) patch[k] = b[k] ? new Date(b[k]) : null; };
  ["start_km", "end_km", "garage_km", "distance_km", "actual_hours", "toll", "parking", "other_charges"].forEach(num);
  ["start_address", "end_address", "slip_signed_by"].forEach(str);
  ["started_at", "ended_at"].forEach(dte);
  // Guest km re-derives from the odometers unless the desk typed a distance.
  if (patch.start_km != null && patch.end_km != null && b.distance_km === undefined) {
    patch.distance_km = Math.max(0, patch.end_km - patch.start_km);
  }
  // QA-2026-11: compare against the stored side when only one side is sent
  const sKm = patch.start_km !== undefined ? patch.start_km : trip.start_km;
  const eKm = patch.end_km !== undefined ? patch.end_km : trip.end_km;
  if (eKm != null && sKm != null && eKm < sKm)
    return fail(res, 400, `End odometer (${eKm}) cannot be lower than the start (${sKm})`);
  if ((patch.start_km !== undefined || patch.end_km !== undefined) && b.distance_km === undefined && sKm != null && eKm != null)
    patch.distance_km = Math.max(0, eKm - sKm);
  for (const k of ["started_at", "ended_at"]) if (patch[k] && isNaN(patch[k])) return fail(res, 400, `${k.replace("_", " ")} is not a real date`);
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to update");
  patch.updated_at = new Date();
  await trip.update(patch);
  return ok(res, { trip });
});

/**
 * WHO IS BEING PAID FOR THIS CAB, and at what rate.
 *
 * A trip can be run by our own driver or by a vendor's, and the money goes
 * three different ways: pay the vendor, pay the driver in his own hand, or
 * hold it against a bill still to be raised. `payout_party` says which; the
 * rate then comes off whichever master is actually being paid.
 */
async function payoutSupplier(req, trip) {
  const party = trip.payout_party || (trip.vendor_id ? "vendor" : "driver");
  let source = null, label = null;
  if (party === "vendor") {
    // A vendor named only as free text is not a vendor we can rate. Say so
    // rather than quietly falling back to the driver's rate and paying the
    // wrong party's number.
    source = trip.vendor_id ? await models.vendors.findOne({ where: sc(req, { id: trip.vendor_id }) }) : null;
    label = source?.name || trip.vendor_name || null;
  } else if (party === "driver" && trip.driver_id) {
    source = await models.drivers.findOne({ where: sc(req, { id: trip.driver_id }) });
    label = source?.name || trip.driver_name;
  } else {
    label = party === "to_bill" ? "Held to be billed" : trip.driver_name || null;
  }
  const unlinked = party === "vendor" && !source && !!trip.vendor_name;
  // A rate stamped on the trip wins: it is what was agreed for THIS job, and a
  // later change to the master must not silently re-price a trip already run.
  const rate = {
    service: trip.service_type,
    rate_per_km: trip.payout_rate_per_km ?? source?.rate_per_km ?? null,
    min_km_day: trip.payout_min_km ?? source?.min_km_day ?? null,
    driver_allowance: trip.payout_allowance ?? source?.driver_allowance ?? null,
    night_charge: trip.payout_night ?? source?.night_charge ?? null,
    // Rental payout card lives only on the trip (masters carry no packages).
    slab1: trip.payout_slab1 ?? null,
    slab2: trip.payout_slab2 ?? null,
    extra_hr: trip.payout_extra_hr ?? null,
  };
  const from_trip = trip.payout_rate_per_km != null || trip.payout_slab1 != null || trip.payout_slab2 != null;
  return { party, label, source_id: source?.id || null, unlinked, rate, from_trip };
}

/** The payout this trip works out to on the km we know so far. */
function payoutQuote(supplier, trip) {
  return billing.quotePayout(supplier.rate, {
    service: trip.service_type,
    rental_package: trip.rental_package,
    distance_km: trip.distance_km ?? trip.est_distance_km ?? 0,
    garage_km: trip.garage_km,
    hours: trip.actual_hours ?? 0,
    night: false,
    trip_date: trip.trip_date, trip_end_date: trip.trip_end_date,
  });
}

// full trip detail: powers the assign success view, Close Trip + Pay Driver modals
router.get("/trips/:id", async (req, res) => {
  const trip = await models.corporate_trips.findOne({
    where: sc(req, { id: req.params.id }),
    include: [{ model: models.customers, attributes: ["name", "travel_desk_name", "travel_desk_phone"] }],
  });
  if (!trip) return fail(res, 404, "Trip not found");
  // Words, not coordinates: resolved once and written back. Close Trip is where
  // the office checks where the cab actually started, so it cannot wait for the
  // trip to be closed before the lookup runs.
  try {
    const resolved = await resolveAddresses(trip);
    if (Object.keys(resolved).length) await trip.update(resolved);
  } catch (e) { console.warn("[trip] address lookup skipped:", e.message); }

  const [media, notifications] = await Promise.all([
    models.trip_slip_media.findAll({ where: sc(req, { trip_id: trip.id }), order: [["id", "ASC"]] }),
    tripMessages(req, trip.id),
  ]);
  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: trip.client_id }) });
  const quote = billing.quoteTrip(cells, rules.tripQuoteInput(trip, { toll: trip.toll, parking: trip.parking, other_charges: trip.other_charges }));
  const supplier = await payoutSupplier(req, trip);
  return ok(res, {
    trip,
    // the photographs come back WITH the image: Close Trip is where somebody
    // checks the odometer against the reading that was typed, and a checklist
    // of filenames does not let anyone do that
    media: media.map((m) => ({
      id: m.id, kind: m.kind, lat: m.lat, lng: m.lng, captured_at: m.captured_at,
      label: m.label, has_image: !!m.data_url, data_url: m.data_url || null,
      map: m.lat != null ? geocode.mapLinks(m.lat, m.lng) : null,
    })),
    locations: tripLocations(trip),
    payout: { ...supplier, quote: payoutQuote(supplier, trip) },
    notifications, quote, card: quote.cell, slip_url: trip.slip_code ? `/d/${trip.slip_code}` : null,
  });
});

/** Start/end as words + map links, from whatever the slip captured. */
function tripLocations(trip) {
  const pack = (lat, lng, address) => {
    const links = geocode.mapLinks(lat, lng);
    if (!links && !address) return null;
    return { ...(links || {}), address: address || null };
  };
  return {
    open: pack(trip.open_lat, trip.open_lng, trip.open_location),
    start: pack(trip.start_lat, trip.start_lng, trip.start_address),
    end: pack(trip.end_lat, trip.end_lng, trip.end_address),
  };
}

/**
 * Turn the slip's coordinates into addresses, once.
 *
 * Deliberately best-effort and never blocking: a geocoder being slow or down
 * must not stop a trip from closing. Whatever resolves is written to the trip
 * so the lookup never runs twice for the same fix.
 */
async function resolveAddresses(trip) {
  const jobs = [];
  if (trip.start_lat != null && !trip.start_address) {
    jobs.push(geocode.reverse(trip.start_lat, trip.start_lng).then((r) => ({ start_address: r.address })));
  }
  if (trip.end_lat != null && !trip.end_address) {
    jobs.push(geocode.reverse(trip.end_lat, trip.end_lng).then((r) => ({ end_address: r.address })));
  }
  if (!jobs.length) return {};
  const parts = await Promise.all(jobs).catch(() => []);
  return Object.assign({}, ...parts);
}

// Close Trip (design): final KM + toll/parking + notes → completed, with final
// client billing recomputed from the actual distance, then notify guest + desk.
router.post("/trips/:id/close", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  const b = req.body || {};
  // QA-2026-11: closing re-prices the trip, so never on a billed, invoiced or cancelled one
  if (trip.invoice_id) return fail(res, 400, "This trip is on an invoice: it cannot be closed again");
  if (trip.bill_no || ["billed", "settled"].includes(trip.status)) return fail(res, 400, "This trip has been billed: it cannot be closed again");
  if (trip.status === "cancelled") return fail(res, 400, "This trip is cancelled");
  if (trip.status === "assign_pending") return fail(res, 400, "Assign a driver before closing the trip");
  for (const k of ["start_km", "end_km", "garage_km"]) {
    const v = rules.cleanKm(b[k], k.replace(/_/g, " "), 2000000);
    if (v.error) return fail(res, 400, v.error);
  }
  for (const k of ["toll", "parking", "other_charges"]) {
    if (b[k] == null || b[k] === "") continue;
    const v = rules.cleanCharge(b[k], k.replace(/_/g, " "));
    if (v.error) return fail(res, 400, v.error);
  }
  if (b.start_km != null && b.end_km != null && b.start_km !== "" && b.end_km !== "" && Number(b.end_km) < Number(b.start_km))
    return fail(res, 400, "End odometer cannot be lower than the start");
  const start_km = b.start_km != null ? parseInt(b.start_km, 10) : trip.start_km;
  const end_km = b.end_km != null ? parseInt(b.end_km, 10) : trip.end_km;
  let distance = end_km != null && start_km != null ? Math.max(0, end_km - start_km) : (trip.distance_km ?? trip.est_distance_km ?? 0);
  const toll = b.toll != null ? parseFloat(b.toll) : trip.toll;
  const parking = b.parking != null ? parseFloat(b.parking) : trip.parking;
  const other = b.other_charges != null ? parseFloat(b.other_charges) : trip.other_charges;

  // The cab ran before the guest got in and after they got out. That running
  // is ours to pay for and was on no document anywhere.
  const garage = b.garage_km != null && b.garage_km !== "" ? parseInt(b.garage_km, 10) : trip.garage_km;
  // How long the cab was actually out. A rental cab is billed on hours as well
  // as km, so extra hours beyond the package reach both the client bill and the
  // payout the same way extra km already does.
  const actualHours = b.actual_hours != null && b.actual_hours !== "" ? parseFloat(b.actual_hours) : trip.actual_hours;

  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: trip.client_id }) });
  // the same quote input as booking and bill; days = closed slip days, capped at the booking
  const closeLegs = await models.corporate_trip_legs.findAll({ where: sc(req, { trip_id: trip.id }), raw: true });
  const closeDays = rules.billDays(trip, closeLegs);
  // a multi-day slip's km are its days summed, not last close minus first open
  // (the overnight gap is not the guest's running)
  const closedLegKm = closeLegs.filter((l) => l.end_km != null).reduce((s2, l) => s2 + (l.distance_km || 0), 0);
  if (b.start_km == null && b.end_km == null && closeLegs.some((l) => l.end_km != null)) distance = closedLegKm;
  const quote = billing.quoteTrip(cells, rules.tripQuoteInput(trip, {
    hours: actualHours, distance_km: distance, toll, parking, other_charges: other,
    ...(closeDays ? { days: closeDays } : {}),
  }));
  const finalBilling = quote.matched ? quote.total : (trip.client_billing || 0) + (Number(toll) || 0) + (Number(parking) || 0) + (Number(other) || 0);

  // The cost side re-prices on the actual km AND hours, the same way the client
  // side does. Only when a rate exists: a supplier with no rate on file keeps
  // whatever was agreed by hand at allotment.
  const supplier = await payoutSupplier(req, trip);
  const payout = billing.quotePayout(supplier.rate, {
    service: trip.service_type, rental_package: trip.rental_package,
    distance_km: distance, garage_km: garage, hours: actualHours, night: b.night,
    trip_date: trip.trip_date, trip_end_date: trip.trip_end_date,
  });

  if (end_km != null && start_km != null && end_km < start_km) return fail(res, 400, "End odometer cannot be lower than the start");
  await trip.update({
    start_km, end_km, distance_km: distance, garage_km: garage ?? null,
    actual_hours: actualHours ?? null,
    toll, parking, other_charges: other,
    ...(await resolveAddresses(trip)),
    close_notes: b.notes ?? trip.close_notes,
    final_client_billing: finalBilling, client_billing: quote.matched ? quote.base_fare : trip.client_billing,
    ...(payout.matched ? { vendor_cost: payout.amount, payout_snapshot: JSON.stringify({ phase: "close", ...payout }) } : {}),
    status: "completed", updated_at: new Date(),
  });
  // QA-2026-11: the trip is over: the driver is free unless another trip holds him
  await rules.setDriverAvailability(trip.tenant_id, trip.driver_id, "available", { exceptTripId: trip.id }).catch(() => undefined);
  // trip-closed automation: one event, the Center decides who hears about it
  await notify.emit(req, "corp.trip_closed", {
    entity: { type: "corporate_trip", id: trip.id },
    hints: { customer_id: trip.client_id },
    direct: {
      guest: { name: trip.guest_name, phone: trip.guest_phone, email: trip.guest_email },
      travel_desk: { name: trip.booker_name, phone: trip.booker_phone, email: trip.booker_email },
    },
    vars: {
      client_name: (await models.customers.findByPk(trip.client_id))?.name || "",
      trip_code: trip.trip_code, guest_name: trip.guest_name,
      start_km, end_km, distance_km: distance,
      final_billing: money(finalBilling), slip_url: await slipUrl(trip),
    },
  });
  return ok(res, { trip, final_client_billing: finalBilling, quote, payout });
});

/**
 * WHO WE PAY, AND AT WHAT RATE: set once, before the money moves.
 *
 * "Vendor-supplied driver" is the normal case in this fleet, and it has three
 * different answers to "who gets the money": the vendor invoices us monthly,
 * the driver takes it in his own hand, or it is held to be billed later. That
 * choice used to live in the operator's head and surface only as an argument
 * at month end.
 */
router.post("/trips/:id/payout", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  const b = req.body || {};
  const party = ["driver", "vendor", "to_bill"].includes(b.payout_party) ? b.payout_party : trip.payout_party;
  const patch = { payout_party: party, updated_at: new Date() };

  if (b.vendor_id !== undefined) {
    const vendorId = b.vendor_id === "" || b.vendor_id === null ? null : parseInt(b.vendor_id, 10);
    if (vendorId) {
      const vendor = await models.vendors.findOne({ where: sc(req, { id: vendorId }) });
      if (!vendor) return fail(res, 404, "Vendor not found");
      patch.vendor_id = vendor.id;
      patch.vendor_name = vendor.name;
    } else {
      patch.vendor_id = null;
    }
  }
  // A rate can be pinned to this trip when the job was agreed at something
  // other than the standing rate. Blank means "follow the master".
  ["payout_rate_per_km", "payout_min_km", "payout_allowance", "payout_night",
   "payout_slab1", "payout_slab2", "payout_extra_hr"].forEach((k) => {
    if (b[k] !== undefined) patch[k] = b[k] === "" || b[k] === null ? null : parseFloat(b[k]);
  });

  try {
    await trip.update(patch);
    const supplier = await payoutSupplier(req, trip);
    const quote = payoutQuote(supplier, trip);
    // Recompute the cost only when there is a rate to compute it from, and
    // never over a payout already made.
    if (quote.matched && b.apply !== false && !(trip.vendor_paid > 0)) {
      await trip.update({ vendor_cost: quote.amount, payout_snapshot: JSON.stringify({ phase: "payout-plan", ...quote }) });
    }
    return ok(res, { trip, payout: { ...supplier, quote } });
  } catch (err) {
    return fail(res, 400, `Could not save the payout plan: ${err.message}`);
  }
});

/**
 * PHASE 3: BILLING. Separate from closing the trip on purpose.
 *
 * Closing records what HAPPENED (odometer, toll, parking, from the duty slip).
 * Billing decides what the client OWES, and those are different acts done by
 * different people at different times: the desk closes a trip at midnight,
 * accounts bills it on the 1st. Re-running this recomputes from the actual
 * km on the slip, so a corrected odometer flows straight through to the bill.
 */
router.post("/trips/:id/bill", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  if (!["completed", "billed"].includes(trip.status)) {
    return fail(res, 400, "Close the trip first: billing runs on the actual km from the duty slip.");
  }
  // QA-2026-11: a trip on a tax invoice is billed by that invoice; changing
  // its per-trip bill would make the two disagree (and a locked one is filed).
  if (trip.invoice_id) {
    const inv = await models.corporate_invoices.findOne({ where: sc(req, { id: trip.invoice_id }), attributes: ["invoice_no", "locked"] });
    return fail(res, 400, `This trip is on invoice ${inv?.invoice_no || trip.invoice_id}${inv?.locked ? " (locked, filed)" : ""}: re-billing it is closed. Raise a credit or debit note instead.`);
  }
  const b = req.body || {};
  for (const [k, label] of [["toll", "Toll"], ["parking", "Parking"], ["other_charges", "Other charges"]]) {
    if (b[k] == null || b[k] === "") continue;
    const v = rules.cleanCharge(b[k], label);
    if (v.error) return fail(res, 400, v.error);
  }
  let toll = b.toll != null && b.toll !== "" ? parseFloat(b.toll) : (trip.toll || 0);
  let parking = b.parking != null && b.parking !== "" ? parseFloat(b.parking) : (trip.parking || 0);
  let other = b.other_charges != null && b.other_charges !== "" ? parseFloat(b.other_charges) : (trip.other_charges || 0);
  const km = trip.distance_km ?? trip.est_distance_km ?? 0;

  /**
   * NO RECEIPT, NO CHARGE: Yogesh's rule, 2026-07-29.
   *
   * A toll or parking amount only reaches the client's bill if the driver
   * photographed the receipt on the duty slip. An unsupported charge is
   * REMOVED here, at billing time: not at close, because a receipt can still
   * be uploaded between close and bill: and the removal is written into the
   * trip so the office can see what was struck and why. The client-side
   * portal shows the receipt photo beside every charge that survived.
   *
   * `force_charges: true` overrides for the genuine edge cases (FASTag debits
   * have no paper receipt): deliberate, per-bill, and recorded.
   */
  const dropped = [];
  if (!b.force_charges) {
    const kinds = new Set(
      (await models.trip_slip_media.findAll({
        where: sc(req, { trip_id: trip.id }), attributes: ["kind"],
      })).map((m) => m.kind)
    );
    const rule = [
      ["toll", toll, "toll_receipt", (v) => { toll = v; }],
      ["parking", parking, "parking_receipt", (v) => { parking = v; }],
      ["other charges", other, "other_receipt", (v) => { other = v; }],
    ];
    for (const [label, amount, kind, set] of rule) {
      if (amount > 0 && !kinds.has(kind)) { dropped.push({ label, amount }); set(0); }
    }
  }

  // Multi-day: when the slip has legs, THEY are authoritative, the billable
  // distance is the legs summed and the day count is the number of legs, so a
  // two-day slip bills two days (min km + driver allowance per day) off one bill.
  const legs = await models.corporate_trip_legs.findAll({
    where: sc(req, { trip_id: trip.id }), order: [["day_no", "ASC"]], raw: true,
  });
  // QA-2026-11: CLOSED legs only (an open day is not a billed day), one per
  // date, never more days than booked (a day the driver added on the public
  // link bills only once the office approves it)
  const closedLegs = legs.filter((l) => l.end_km != null);
  const legDistance = closedLegs.reduce((s, l) => s + (l.distance_km || 0), 0);
  const billKm = closedLegs.length ? (legDistance || km) : km;
  const legDays = rules.billDays(trip, legs);

  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: trip.client_id }) });
  // the same quote input as booking, assign and close: package, hours, dates
  const quote = billing.quoteTrip(cells, rules.tripQuoteInput(trip, {
    distance_km: billKm, toll, parking, other_charges: other,
    ...(legDays ? { days: legDays } : {}),
  }));
  // An override is allowed but must be deliberate and is kept beside the
  // computed number, never instead of it.
  let override = null;
  if (b.override_total != null && b.override_total !== "") {
    override = Number(b.override_total);
    if (!Number.isFinite(override) || override < 0) return fail(res, 400, "The override total must be zero or more");
    if (override > Math.max(100000, (quote.total || 0) * 10)) return fail(res, 400, "The override total is far above the computed bill: check the amount");
    override = Math.round(override * 100) / 100;
  }
  const total = override != null ? override : quote.total;
  // RCM (Notif. 13/2017: cab hire to a body corporate): OUR document carries no
  // tax; the client self-invoices the GST. The rate is kept for the PDF's
  // "payable by recipient" note, but nothing posts to GST Output.
  const billClient = await models.customers.findOne({ where: sc(req, { id: trip.client_id }) });
  const billTenant = await models.tenants.findByPk(req.tenantId || trip.tenant_id);
  const rcm = !!billClient?.rcm;
  // QA-2026-11: the rate is the company's rule. A different rate on one bill is
  // a deliberate master-admin override (gst_override: true), never a stray field.
  let gstPct = Number(billTenant?.gst_pct ?? 5);
  if (b.gst_override === true || b.gst_override === "true") {
    if (!(await requireMasterAdmin(req, res))) return;
    const p2 = Number(b.gst_pct);
    if (![0, 5, 12, 18, 28].includes(p2)) return fail(res, 400, "GST rate must be 0, 5, 12, 18 or 28 percent");
    gstPct = p2;
  }
  if (rcm) gstPct = 0;
  // GST on the fare only: toll / parking the company treats as reimbursements
  // carry none, the same rule the consolidated invoice uses
  const gstRules = chargeGstRules(billTenant);
  const reimb = Math.min(total, tripReimbursement({ toll, parking, other_charges: other }, gstRules));
  const gst = Math.round((total - reimb) * (gstPct / 100));

  // A per-trip bill is a PROFORMA (decision 2026-11-09). It fixes the price and
  // goes to the client with the duty slip, but the tax invoice is the monthly
  // one raised from Invoicing, so a trip can never carry two invoice numbers.
  // Proformas have their own PF series and never use a tax-invoice serial.
  // A trip billed before this keeps the number it already has.
  let billNo = trip.bill_no;
  if (!billNo) {
    try { billNo = (await invoiceNo.nextDocNo(req.tenantId || trip.tenant_id, "proforma")).invoice_no; }
    catch (e) { return fail(res, 400, `Could not allot a proforma number: ${e.message}`); }
  }
  await trip.update({
    toll, parking, other_charges: other,
    final_client_billing: total, gst_pct: gstPct,
    bill_no: billNo, billed_at: new Date(),
    // the struck charges are part of the record, not a silent adjustment
    ...(dropped.length ? {
      close_notes: [trip.close_notes, `Auto-removed at billing (no receipt): ${dropped.map((d) => `${d.label} Rs.${d.amount}`).join(", ")}`]
        .filter(Boolean).join(" | "),
    } : {}),
    pricing_snapshot: JSON.stringify({
      phase: "billing", km: billKm, days: legDays, input: rules.bookingInput(trip), computed: quote, override,
      gst_pct: gstPct, gst, gst_base: total - reimb, grand_total: total + gst,
      rcm, dropped_charges: dropped, ...(trip.extra_day_requested ? { extra_day_pending: true } : {}),
    }),
    status: "billed", updated_at: new Date(),
  });
  // QA-2026-11: the per-trip bill is a real proforma document in the register
  // (same builder as the consolidated invoice), so the client portal and the
  // Invoices screen read documents, not trip fields.
  let proforma = null;
  if (ledger.isProformaBill(billNo)) {
    try { proforma = await upsertTripProforma(req, trip, billClient, billTenant, billNo); }
    catch (e) { console.warn("[bill] proforma document failed:", e.message); }
  }
  // A proforma books no revenue: the monthly tax invoice does (postInvoiceIssued).
  // The vendor cost still accrues to the trip now. An older per-trip bill that
  // already holds a tax-invoice number keeps its original posting.
  const posting = ledger.isProformaBill(trip.bill_no)
    ? ledger.postTripCost(req.tenantId || trip.tenant_id, trip, req.admin?.name)
    : ledger.postTripBilled(req.tenantId || trip.tenant_id, trip, req.admin?.name);
  posting.catch((e) => console.warn("[ledger] trip billing post failed:", e.message));
  return ok(res, {
    trip, bill_no: billNo, quote, total, gst, grand_total: total + gst, dropped_charges: dropped,
    proforma_id: proforma?.id || null,
    ...(trip.extra_day_requested ? { warning: "The driver logged a day beyond the booking: it is not billed until the office approves the extra day" } : {}),
  });
});

/** Create or refresh the proforma document that mirrors one per-trip bill. */
async function upsertTripProforma(req, trip, client, tenant, billNo) {
  const doc = await buildDocument(req, { tenant, client, trips: [trip], docType: "proforma", reg: null });
  const invDate = new Date().toISOString().slice(0, 10);
  return sequelize.transaction(async (t) => {
    let inv = await models.corporate_invoices.findOne({
      where: { tenant_id: trip.tenant_id, invoice_no: billNo, doc_type: "proforma" }, transaction: t, lock: t.LOCK.UPDATE,
    });
    const fields = {
      client_id: client.id, sac: tenant?.hsn_sac || "9964",
      place_of_supply: client.home_state || client.state || null,
      supplier_gstin: tenant?.gstin || null, buyer_gstin: client.gstin || null,
      rcm: doc.tx.rcm, cgst: doc.tx.cgst, sgst: doc.tx.sgst, igst: doc.tx.igst, round_off: doc.roundOff,
      trip_count: 1, subtotal: doc.subtotal, gst: doc.tx.tax, total: doc.grand,
      notes: `Per-trip bill for ${trip.trip_code}`, updated_at: new Date(),
    };
    if (inv) {
      await inv.update(fields, { transaction: t });
      await models.corporate_invoice_lines.destroy({ where: { invoice_id: inv.id }, transaction: t });
    } else {
      inv = await models.corporate_invoices.create({
        tenant_id: trip.tenant_id, invoice_no: billNo, doc_type: "proforma", invoice_date: invDate,
        due_date: new Date(Date.now() + (client.credit_days ?? 30) * 86400_000).toISOString().slice(0, 10),
        period_label: new Date().toLocaleString("en-US", { month: "short" }) + " " + new Date().getFullYear(),
        status: "proforma", issued_at: new Date(), ...fields,
      }, { transaction: t });
    }
    await models.corporate_invoice_lines.bulkCreate(doc.lines.map((l) => ({ ...l, invoice_id: inv.id })), { transaction: t });
    return inv;
  });
}

// Pay Driver (design DEBIT leg): record payout + ref → settled.
router.post("/trips/:id/pay-driver", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const amount = Math.round(parseFloat(req.body?.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) return fail(res, 400, "amount is required");
  if (!req.body?.payout_ref) return fail(res, 400, "UTR / reference is required");
  const paidAt = new Date();
  // Who physically parted with the money. Anything other than the company is a
  // debt to a person, and it is settled on the Reimbursements list.
  const party = ["company", "employee", "owner", "driver", "other"].includes(req.body.paid_by_party)
    ? req.body.paid_by_party : "company";
  // QA-2026-11 (P0): the payout is capped at what is still owed, checked and
  // written under a row lock, so two clicks (or two tabs) cannot pay twice. A
  // trip with nothing committed, no driver, or already settled takes no payout.
  const { trip, payoutRow, paid } = await sequelize.transaction(async (t) => {
    const row = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }), transaction: t, lock: t.LOCK.UPDATE });
    if (!row) throw httpError(404, "Trip not found");
    if (!row.driver_id) throw httpError(400, "No driver is assigned to this trip: there is nobody to pay");
    if (row.status === "settled") throw httpError(400, "This trip is already settled: the driver has been paid in full");
    if (row.status === "cancelled") throw httpError(400, "This trip is cancelled: record any cancellation payout as an expense");
    const cost = Number(row.vendor_cost) || 0;
    if (cost <= 0) throw httpError(400, "No payout is committed on this trip yet: set the driver amount at Assign or Close first");
    const already = Number(row.vendor_paid) || 0;
    const due = Math.round((cost - already) * 100) / 100;
    if (due <= 0.01) throw httpError(400, "Nothing is due to the driver: the payout is complete");
    if (amount > due + 0.01) throw httpError(400, `Only Rs.${money(due)} is due to the driver (committed Rs.${money(cost)}, paid Rs.${money(already)})`);
    const payoutRow = await models.corporate_trip_payments.create({
      tenant_id: req.tenantId, corporate_trip_id: row.id, direction: "out",
      amount, mode: req.body.payout_mode || null, reference: req.body.payout_ref,
      paid_at: paidAt, recorded_by: req.admin?.name || null, note: req.body.note || null,
      paid_by_party: party, paid_by_name: party === "company" ? null : (req.body.paid_by_name || null),
      // the real bank/UPI screenshot, uploaded through the document store before
      // this call: the button that used to claim this only flipped a boolean
      proof_doc_id: req.body.proof_doc_id ? parseInt(req.body.proof_doc_id, 10) : null,
    }, { transaction: t });
    const paid = Math.round((already + amount) * 100) / 100;
    // A part-payment is not a settlement. Only a fully-paid driver on a trip
    // that has run (completed or billed) settles it; an advance on a trip still
    // on the road leaves the status alone.
    const full = paid >= cost - 0.01;
    await row.update({
      vendor_paid: paid, payout_ref: req.body.payout_ref,
      payout_type: req.body.payout_type || "post_trip_full",
      payout_mode: req.body.payout_mode || row.payout_mode,
      payout_by: req.admin?.name || row.payout_by,
      payout_at: paidAt,
      status: full && ["completed", "billed"].includes(row.status) ? "settled" : row.status,
      updated_at: new Date(),
    }, { transaction: t });
    return { trip: row, payoutRow, paid };
  });
  // payout → Dr Vendor Trip Cost / Driver Trip Earnings · Cr Bank/Cash
  ledger.postPayout(req.tenantId || trip.tenant_id, trip, payoutRow, req.admin?.name)
    .catch((e) => console.warn("[ledger] payout failed:", e.message));
  // the real balance, not clamped: a legacy overpayment shows as negative
  return ok(res, { trip, driver_due: Math.round(((trip.vendor_cost || 0) - paid) * 100) / 100 });
});

// trip notifications: now the notif_outbox ledger, filtered to this trip
router.get("/trips/:id/notifications", async (req, res) => {
  return ok(res, { notifications: await tripMessages(req, req.params.id) });
});

// Pay Driver → tell the driver. A payout the driver hears about from an SMS
// alert instead of from us is a support call we could have prevented.
router.post("/trips/:id/notify-payout", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  const r = await notify.emit(req, "fleet.driver_payout_made", {
    entity: { type: "corporate_trip", id: trip.id },
    hints: { driver_id: trip.driver_id },
    direct: { driver: { name: trip.driver_name, phone: trip.driver_phone } },
    vars: {
      driver_name: trip.driver_name, amount: money(trip.vendor_paid),
      utr: trip.payout_ref || "", paid_on: trip.payout_at, trip_ref: trip.trip_code,
    },
  });
  return ok(res, { emitted: r });
});

/* ═══════════════ vendor bills: many trips, one invoice, one transfer ═══════════════ */
/**
 * A vendor who supplied eleven cabs sends ONE invoice and expects ONE payment.
 * Paying trip by trip gave him eleven UTRs to reconcile against a single bill,
 * and gave us eleven rows nobody could match back to it.
 *
 * The list has two halves: bills already raised, and the trips still loose:
 * grouped by vendor, because that is how the next bill gets built.
 */
router.get("/vendor-bills", async (req, res) => {
  const bills = await models.corporate_vendor_bills.findAll({ where: sc(req, {}), order: [["id", "DESC"]], limit: 200 });
  // trips whose payout goes to a vendor and is not yet on a bill
  const loose = await models.corporate_trips.findAll({
    where: sc(req, {
      payout_party: "vendor", vendor_bill_id: null, archived_at: null,
      status: { [Op.in]: ["completed", "billed", "settled", "awaiting_slip"] },
    }),
    include: [{ model: models.customers, attributes: ["name"] }],
    order: [["trip_date", "ASC"]],
  });
  // A vendor who supplies in two states is two conversations and usually two
  // bills: different rates, different GST place-of-supply, often a different
  // person to chase. So the group is vendor + STATE, not vendor alone, and the
  // vendor's home city rides along because that is how the desk refers to him.
  const vendorIds = [...new Set(loose.map((t) => t.vendor_id).filter(Boolean))];
  const vendorRows = vendorIds.length
    ? await models.vendors.findAll({ where: sc(req, { id: { [Op.in]: vendorIds } }), attributes: ["id", "name", "city", "state"] })
    : [];
  const vendorById = Object.fromEntries(vendorRows.map((v) => [v.id, v]));

  const groups = new Map();
  for (const t of loose) {
    const v = t.vendor_id ? vendorById[t.vendor_id] : null;
    const state = t.state || v?.state || "No state";
    const key = `${t.vendor_id || `name:${t.vendor_name || "unnamed"}`}|${state}`;
    if (!groups.has(key)) {
      groups.set(key, {
        vendor_id: t.vendor_id || null,
        vendor_name: t.vendor_name || v?.name || "Unnamed vendor",
        state, vendor_city: v?.city || null,
        trips: [], amount: 0, paid: 0,
      });
    }
    const g = groups.get(key);
    g.trips.push({
      id: t.id, trip_code: t.trip_code, trip_date: t.trip_date, client_name: t.customer?.name || null,
      guest_name: t.guest_name, vehicle_label: t.vehicle_label, driver_name: t.driver_name,
      distance_km: t.distance_km, garage_km: t.garage_km,
      vendor_cost: t.vendor_cost || 0, vendor_paid: t.vendor_paid || 0,
      due: Math.max(0, (t.vendor_cost || 0) - (t.vendor_paid || 0)),
    });
    g.amount += t.vendor_cost || 0;
    g.paid += t.vendor_paid || 0;
  }
  const billIds = bills.map((b) => b.id);
  const onBills = billIds.length
    ? await models.corporate_trips.findAll({ where: sc(req, { vendor_bill_id: { [Op.in]: billIds } }), attributes: ["id", "trip_code", "trip_date", "vendor_bill_id", "vendor_cost", "vendor_paid", "vehicle_label", "guest_name"] })
    : [];
  const byBill = {};
  onBills.forEach((t) => { (byBill[t.vendor_bill_id] ||= []).push(t); });

  return ok(res, {
    bills: bills.map((b) => ({ ...b.toJSON(), trips: byBill[b.id] || [], due: Math.max(0, (b.amount || 0) - (b.amount_paid || 0)) })),
    unbilled: [...groups.values()].sort((a, b) => b.amount - a.amount),
  });
});

/** Combine the chosen trips into one bill. */
router.post("/vendor-bills", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const b = req.body || {};
  const ids = (b.trip_ids || []).map((n) => parseInt(n, 10)).filter(Boolean);
  if (!ids.length) return fail(res, 400, "Pick at least one trip for this bill");
  const trips = await models.corporate_trips.findAll({ where: sc(req, { id: { [Op.in]: ids } }) });
  if (!trips.length) return fail(res, 404, "None of those trips were found");
  const already = trips.find((t) => t.vendor_bill_id);
  if (already) return fail(res, 400, `${already.trip_code} is already on bill #${already.vendor_bill_id}`);

  const vendorId = b.vendor_id ? parseInt(b.vendor_id, 10) : trips[0].vendor_id;
  let vendor = vendorId ? await models.vendors.findOne({ where: sc(req, { id: vendorId }) }) : null;
  // A name-only vendor still has a master row once a default was set: find it so
  // the new bill inherits the deduction default.
  if (!vendor && trips[0].vendor_name) vendor = await models.vendors.findOne({ where: sc(req, { name: trips[0].vendor_name }) });
  const dates = trips.map((t) => t.trip_date).filter(Boolean).sort();
  const amount = trips.reduce((s, t) => s + (t.vendor_cost || 0), 0);

  try {
    const count = await models.corporate_vendor_bills.count({ where: sc(req, {}) });
    const bill = await models.corporate_vendor_bills.create({
      tenant_id: req.tenantId,
      vendor_id: vendor?.id || null,
      vendor_name: vendor?.name || trips[0].vendor_name || null,
      // where the cabs ran, and where the vendor is based: a bill is per place
      // of supply, and reconciliation later reads both
      state: b.state || trips[0].state || vendor?.state || null,
      vendor_city: vendor?.city || null,
      bill_no: b.bill_no || `VB/${new Date().getFullYear()}/${String(count + 1).padStart(4, "0")}`,
      vendor_invoice_no: b.vendor_invoice_no || null,
      period_from: dates[0] || null, period_to: dates[dates.length - 1] || null,
      trip_count: trips.length, amount,
      claimed_amount: b.claimed_amount != null && b.claimed_amount !== "" ? parseFloat(b.claimed_amount) : null,
      status: b.vendor_invoice_no ? "invoiced" : "draft",
      notes: b.notes || null, created_by: req.admin?.name || null,
      // Inherit the vendor's default deduction (set once on the vendor).
      ...(vendor && vendor.def_pay_type ? {
        pay_type: vendor.def_pay_type, tds_section: vendor.def_tds_section || null,
        tds_pct: vendor.def_tds_pct || 0, tds_mode: vendor.def_tds_mode || "bill",
        tds_amount: (vendor.def_tds_mode || "bill") === "part" ? 0
          : Math.round((amount || 0) * (vendor.def_tds_pct || 0)) / 100,
      } : {}),
    });
    await models.corporate_trips.update({ vendor_bill_id: bill.id }, { where: sc(req, { id: { [Op.in]: trips.map((t) => t.id) } }) });
    return ok(res, { bill });
  } catch (err) {
    return fail(res, 400, `Could not create the vendor bill: ${err.message}`);
  }
});

/** Attach the vendor's own invoice, or correct the header. */
router.patch("/vendor-bills/:id", async (req, res) => {
  const bill = await models.corporate_vendor_bills.findOne({ where: sc(req, { id: req.params.id }) });
  if (!bill) return fail(res, 404, "Vendor bill not found");
  const b = req.body || {};
  const patch = { updated_at: new Date() };
  ["bill_no", "vendor_invoice_no", "notes"].forEach((k) => { if (b[k] !== undefined) patch[k] = b[k] || null; });
  if (b.claimed_amount !== undefined) patch.claimed_amount = b.claimed_amount === "" ? null : parseFloat(b.claimed_amount);
  if (b.invoice_doc_id !== undefined) {
    patch.invoice_doc_id = b.invoice_doc_id ? parseInt(b.invoice_doc_id, 10) : null;
    if (patch.invoice_doc_id && bill.status === "draft") patch.status = "invoiced";
  }
  try {
    await bill.update(patch);
    return ok(res, { bill });
  } catch (err) {
    return fail(res, 400, `Could not update the bill: ${err.message}`);
  }
});

/**
 * Pay a whole bill in one transfer.
 *
 * One UTR against the vendor's invoice, and underneath it one payout row per
 * trip so each trip still shows what it cost and what was paid. Split
 * proportionally when the transfer is short of the full amount: a part
 * payment is real and must not silently mark every trip settled.
 */
/** Claimed − TDS − other = the cash that should leave the bank; the parts add up to it. */
function billTieOut(bill, parts) {
  const owed = Number(bill.amount) || 0;                                   // Σ trip payouts we owe
  const claimed = Number(bill.claimed_amount ?? bill.amount) || 0;         // what the vendor invoice says
  const base = Number(bill.taxable_base ?? bill.claimed_amount ?? bill.amount) || 0;
  const perPart = bill.tds_mode === "part";
  const tds = perPart ? parts.reduce((s, p) => s + (Number(p.tds_amount) || 0), 0) : (Number(bill.tds_amount) || 0);
  const other = (Number(bill.other_ded) || 0) + (perPart ? parts.reduce((s, p) => s + (Number(p.other_ded) || 0), 0) : 0);
  const netPayable = Math.round((owed - tds - other) * 100) / 100;         // cash we actually transfer in total
  const paid = parts.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const gap = Math.round((netPayable - paid) * 100) / 100;
  return { owed, claimed, base, tds, other, net_payable: netPayable, paid, gap, fully: gap <= 1 };
}

/**
 * The deduction plan on a vendor bill: how we pay (vendor hire vs salary),
 * what we withhold under 194C, whether TDS is taken once on the whole bill or
 * per transfer, and which client invoice these payouts settle.
 */
router.patch("/vendor-bills/:id/plan", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const bill = await models.corporate_vendor_bills.findOne({ where: sc(req, { id: req.params.id }) });
  if (!bill) return fail(res, 404, "Vendor bill not found");
  const b = req.body || {};
  const patch = { updated_at: new Date() };
  if (["vendor_hire", "salary"].includes(b.pay_type)) patch.pay_type = b.pay_type;
  if (["bill", "part"].includes(b.tds_mode)) patch.tds_mode = b.tds_mode;
  if (b.client_invoice_id !== undefined) patch.client_invoice_id = b.client_invoice_id ? parseInt(b.client_invoice_id, 10) : null;
  if (b.taxable_base !== undefined && b.taxable_base !== "") patch.taxable_base = parseFloat(b.taxable_base);
  if (b.other_ded !== undefined && b.other_ded !== "") patch.other_ded = parseFloat(b.other_ded) || 0;

  const payType = patch.pay_type || bill.pay_type;
  if (payType === "salary") {
    // Salary is Sec 192: no 194C withholding on our side unless explicitly set.
    patch.tds_section = b.tds_section || "192";
    patch.tds_pct = b.tds_pct != null && b.tds_pct !== "" ? parseFloat(b.tds_pct) : 0;
  } else {
    patch.tds_section = b.tds_section || bill.tds_section || "194C";
    patch.tds_pct = b.tds_pct != null && b.tds_pct !== "" ? parseFloat(b.tds_pct) : (bill.tds_pct || 0);
  }
  // Whole-bill TDS is computed here, once, on the taxable base. In per-part mode
  // the bill-level figure is left alone; each transfer carries its own.
  const base = patch.taxable_base ?? bill.taxable_base ?? bill.claimed_amount ?? bill.amount ?? 0;
  const tdsMode = patch.tds_mode || bill.tds_mode;
  patch.tds_amount = tdsMode === "part" ? (bill.tds_amount || 0) : Math.round((Number(base) || 0) * (patch.tds_pct || 0)) / 100;
  await bill.update(patch);

  // "Set as this vendor's default": write the plan onto the vendor master so
  // every future bill for Kamleshbhai inherits it. The vendor is found by id,
  // or created from the name on the bill so a name-only vendor still gets one.
  let vendor_default = null;
  if (b.set_vendor_default) {
    let vendor = bill.vendor_id ? await models.vendors.findOne({ where: sc(req, { id: bill.vendor_id }) }) : null;
    if (!vendor && bill.vendor_name) {
      vendor = await models.vendors.findOne({ where: sc(req, { name: bill.vendor_name }) })
        || await models.vendors.create({ tenant_id: req.tenantId, name: bill.vendor_name, state: bill.state || null });
      if (!bill.vendor_id) await bill.update({ vendor_id: vendor.id });
    }
    if (vendor) {
      await vendor.update({
        def_pay_type: patch.pay_type || bill.pay_type, def_tds_section: patch.tds_section,
        def_tds_pct: patch.tds_pct, def_tds_mode: patch.tds_mode || bill.tds_mode,
      });
      vendor_default = { pay_type: vendor.def_pay_type, tds_section: vendor.def_tds_section, tds_pct: vendor.def_tds_pct, tds_mode: vendor.def_tds_mode };
    }
  }

  const parts = await models.corporate_vendor_payments.findAll({ where: sc(req, { vendor_bill_id: bill.id }) });
  return ok(res, { bill, vendor_default, tie: billTieOut(bill, parts) });
});

/** The bill with its part-payments, the tie-out, and the client invoice it settles. */
router.get("/vendor-bills/:id", async (req, res) => {
  const bill = await models.corporate_vendor_bills.findOne({ where: sc(req, { id: req.params.id }) });
  if (!bill) return fail(res, 404, "Vendor bill not found");
  const parts = await models.corporate_vendor_payments.findAll({
    where: sc(req, { vendor_bill_id: bill.id }), order: [["part_no", "ASC"], ["id", "ASC"]],
  });
  const trips = await models.corporate_trips.findAll({
    where: sc(req, { vendor_bill_id: bill.id }),
    attributes: ["id", "trip_code", "trip_date", "guest_name", "vehicle_label", "vendor_cost", "vendor_paid", "invoice_id"],
  });
  let clientInvoice = null;
  if (bill.client_invoice_id) {
    clientInvoice = await models.corporate_invoices.findOne({
      where: sc(req, { id: bill.client_invoice_id }), attributes: ["id", "invoice_no", "total", "period_label"],
    });
  }
  const invIds = [...new Set(trips.map((t) => t.invoice_id).filter(Boolean))];
  const candidates = invIds.length
    ? await models.corporate_invoices.findAll({ where: sc(req, { id: { [Op.in]: invIds } }), attributes: ["id", "invoice_no", "total"] })
    : [];

  // The vendor's whole relationship, not just this bill: "with Kamleshbhai we
  // agreed ₹X across N bills and have paid ₹Y" is the number the office checks
  // before releasing the next transfer.
  const sibs = await models.corporate_vendor_bills.findAll({
    where: sc(req, bill.vendor_id ? { vendor_id: bill.vendor_id } : { vendor_name: bill.vendor_name }),
  });
  const n = (v) => Number(v) || 0;
  const agreed = sibs.reduce((s, b) => s + n(b.claimed_amount ?? b.amount), 0);
  const paid = sibs.reduce((s, b) => s + n(b.amount_paid), 0);
  const tdsTot = sibs.reduce((s, b) => s + (b.tds_mode === "bill" ? n(b.tds_amount) : 0), 0);
  const vendor_summary = {
    vendor_name: bill.vendor_name, bills: sibs.length,
    total_agreed: Math.round(agreed * 100) / 100,
    total_owed: Math.round(sibs.reduce((s, b) => s + n(b.amount), 0) * 100) / 100,
    total_paid: Math.round(paid * 100) / 100,
    total_tds: Math.round(tdsTot * 100) / 100,
    balance: Math.round((agreed - paid - tdsTot) * 100) / 100,
  };

  // The vendor's saved default deduction (if a master row exists), so the Pay
  // screen can show "Kamleshbhai's default: 194C 1%" and one-tap apply it.
  let vendor_default = null;
  const vmaster = bill.vendor_id
    ? await models.vendors.findOne({ where: sc(req, { id: bill.vendor_id }) })
    : (bill.vendor_name ? await models.vendors.findOne({ where: sc(req, { name: bill.vendor_name }) }) : null);
  if (vmaster && vmaster.def_pay_type) {
    vendor_default = { pay_type: vmaster.def_pay_type, tds_section: vmaster.def_tds_section, tds_pct: vmaster.def_tds_pct, tds_mode: vmaster.def_tds_mode };
  }

  return ok(res, {
    bill: bill.toJSON(), parts: parts.map((p) => p.toJSON()), trips,
    client_invoice: clientInvoice ? clientInvoice.toJSON() : null,
    candidate_invoices: candidates.map((c) => c.toJSON()),
    vendor_summary, vendor_default, tie: billTieOut(bill, parts),
  });
});

/**
 * Record one PART of a vendor payout: the actual bank transfer, with its own
 * date, time and UTR. The cash is distributed across the bill's trips; when the
 * tie-out closes (cash = owed − TDS − other) the trips settle.
 */
router.post("/vendor-bills/:id/pay", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const bill = await models.corporate_vendor_bills.findOne({ where: sc(req, { id: req.params.id }) });
  if (!bill) return fail(res, 404, "Vendor bill not found");
  const b = req.body || {};
  const amount = parseFloat(b.amount);
  if (!Number.isFinite(amount) || amount <= 0) return fail(res, 400, "amount is required");
  if (!b.reference) return fail(res, 400, "UTR / reference is required: a payout without one cannot be reconciled");

  const trips = await models.corporate_trips.findAll({ where: sc(req, { vendor_bill_id: bill.id }) });
  const outstanding = trips.reduce((s, t) => s + Math.max(0, (t.vendor_cost || 0) - (t.vendor_paid || 0)), 0);
  if (outstanding <= 0) return fail(res, 400, "Every trip on this bill is already paid");
  const paidAt = b.paid_at ? new Date(b.paid_at) : new Date();
  const party = ["company", "employee", "owner", "driver", "other"].includes(b.paid_by_party) ? b.paid_by_party : "company";
  const perPartTds = bill.tds_mode === "part" ? (parseFloat(b.tds_amount) || 0) : 0;
  const perPartOther = bill.tds_mode === "part" ? (parseFloat(b.other_ded) || 0) : 0;
  const ratio = Math.min(1, amount / outstanding);

  try {
    const result = await sequelize.transaction(async (tx) => {
      const last = await models.corporate_vendor_payments.findOne({
        where: sc(req, { vendor_bill_id: bill.id }), order: [["part_no", "DESC"]], transaction: tx,
      });
      const part = await models.corporate_vendor_payments.create({
        tenant_id: req.tenantId, vendor_bill_id: bill.id, part_no: (last?.part_no || 0) + 1,
        pay_date: b.pay_date || paidAt.toISOString().slice(0, 10), pay_time: b.pay_time || null,
        mode: b.mode || null, reference: b.reference, amount, tds_amount: perPartTds, other_ded: perPartOther,
        note: b.note || null, proof_doc_id: b.proof_doc_id ? parseInt(b.proof_doc_id, 10) : null,
        recorded_by: req.admin?.name || null,
      }, { transaction: tx });

      let applied = 0;
      for (const t of trips) {
        const due = Math.max(0, (t.vendor_cost || 0) - (t.vendor_paid || 0));
        if (due <= 0) continue;
        const share = Math.round(due * ratio);
        if (share <= 0) continue;
        applied += share;
        await models.corporate_trip_payments.create({
          tenant_id: req.tenantId, corporate_trip_id: t.id, direction: "out",
          amount: share, mode: b.mode || null, reference: b.reference, paid_at: paidAt,
          recorded_by: req.admin?.name || null, note: `Vendor bill ${bill.bill_no} · part ${part.part_no}`,
          vendor_bill_id: bill.id, vendor_payment_id: part.id,
          tds_amount: perPartTds ? Math.round(perPartTds * (share / amount)) : null,
          paid_by_party: party, paid_by_name: party === "company" ? null : (b.paid_by_name || null),
          proof_doc_id: b.proof_doc_id ? parseInt(b.proof_doc_id, 10) : null,
        }, { transaction: tx });
        await t.update({
          vendor_paid: (t.vendor_paid || 0) + share, payout_ref: b.reference,
          payout_mode: b.mode || t.payout_mode, payout_by: req.admin?.name || t.payout_by, payout_at: paidAt,
        }, { transaction: tx });
      }

      // tie-out on the whole bill decides "fully paid": cash need not equal the
      // gross owed, because TDS + other are withheld, not transferred.
      const partsNow = await models.corporate_vendor_payments.findAll({ where: sc(req, { vendor_bill_id: bill.id }), transaction: tx });
      const totalPaid = (bill.amount_paid || 0) + applied;
      bill.amount_paid = totalPaid;  // for the tie helper below
      const tie = billTieOut(bill, partsNow);
      await bill.update({
        amount_paid: totalPaid, paid_at: paidAt, paid_mode: b.mode || null, paid_ref: b.reference,
        status: tie.fully ? "paid" : bill.status === "draft" ? "invoiced" : bill.status, updated_at: new Date(),
      }, { transaction: tx });
      if (tie.fully) {
        await models.corporate_trips.update(
          { status: sequelize.literal("CASE WHEN status IN ('billed','completed') THEN 'settled' ELSE status END"), updated_at: new Date() },
          { where: sc(req, { vendor_bill_id: bill.id }), transaction: tx }
        );
      }
      return { part, applied, tie };
    });
    // Books: each trip allocation of this part clears its payable and books the
    // 194C to 2300. Idempotent (source = payment id); non-fatal so a ledger hiccup
    // never loses the recorded payout. Mirrors /trips/:id/pay-driver.
    try {
      const posted = await models.corporate_trip_payments.findAll({ where: sc(req, { vendor_payment_id: result.part.id }) });
      for (const p of posted) {
        const trip = trips.find((t) => t.id === p.corporate_trip_id);
        if (trip) await ledger.postPayout(req.tenantId, trip, p, req.admin?.name);
      }
      // whole-bill 194C is realised once the bill is fully paid (part-mode books
      // its TDS inside each payout above, so this only fires for bill-mode).
      if (result.tie?.fully && bill.tds_mode === "bill") {
        await ledger.postVendorBillTds(req.tenantId, bill, req.admin?.name);
      }
    } catch (e) { console.warn("[ledger] vendor payout posting failed:", e.message); }
    return ok(res, { bill, part: result.part, applied: result.applied, tie: result.tie });
  } catch (err) {
    return fail(res, 400, `Could not record the payment: ${err.message}`);
  }
});

/** Undo a part-payment (typed the wrong UTR / amount). Reverses its trip cash. */
router.delete("/vendor-bills/:id/pay/:partId", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const bill = await models.corporate_vendor_bills.findOne({ where: sc(req, { id: req.params.id }) });
  if (!bill) return fail(res, 404, "Vendor bill not found");
  const part = await models.corporate_vendor_payments.findOne({ where: sc(req, { id: req.params.partId, vendor_bill_id: bill.id }) });
  if (!part) return fail(res, 404, "Payment part not found");
  try {
    const removed = [];
    await sequelize.transaction(async (tx) => {
      const allocs = await models.corporate_trip_payments.findAll({ where: sc(req, { vendor_payment_id: part.id }), transaction: tx });
      for (const a of allocs) {
        const t = await models.corporate_trips.findByPk(a.corporate_trip_id, { transaction: tx });
        if (t) await t.update({ vendor_paid: Math.max(0, (t.vendor_paid || 0) - (a.amount || 0)) }, { transaction: tx });
        removed.push(a.id);
        await a.destroy({ transaction: tx });
      }
      await part.destroy({ transaction: tx });
      const partsNow = await models.corporate_vendor_payments.findAll({ where: sc(req, { vendor_bill_id: bill.id }), transaction: tx });
      const totalPaid = partsNow.reduce((s, p) => s + (p.amount || 0), 0);
      bill.amount_paid = totalPaid;
      const tie = billTieOut(bill, partsNow);
      await bill.update({ amount_paid: totalPaid, status: tie.fully ? "paid" : totalPaid > 0 ? "invoiced" : bill.status }, { transaction: tx });
    });
    // reverse the ledger postings (Dr 2100 · Cr Bank · Cr 2300) for the removed
    // allocations, so undoing a mistyped payout also clears its 194C from 2300.
    try {
      for (const id of removed) await ledger.unpost(req.tenantId, "payout", id);
      // if removing this part un-completed a bill-mode bill, drop its 194C entry too
      if (bill.tds_mode === "bill" && bill.status !== "paid") await ledger.unpost(req.tenantId, "vendor_bill_tds", bill.id);
    } catch (e) { console.warn("[ledger] payout unpost failed:", e.message); }
    const parts = await models.corporate_vendor_payments.findAll({ where: sc(req, { vendor_bill_id: bill.id }), order: [["part_no", "ASC"]] });
    return ok(res, { bill, tie: billTieOut(bill, parts) });
  } catch (err) {
    return fail(res, 400, `Could not remove the payment: ${err.message}`);
  }
});

/* ═══════════════ reimbursements: money a PERSON put in ═══════════════ */
/**
 * The toll at 2am is paid by whoever is holding cash: usually the driver,
 * sometimes an employee, sometimes the owner. It is company expense either way,
 * and until now the company had no record that it owed anyone for it.
 */
router.get("/reimbursements", async (req, res) => {
  const rows = await models.corporate_trip_payments.findAll({
    where: sc(req, { paid_by_party: { [Op.notIn]: ["company"] } }),
    order: [["paid_at", "DESC"], ["id", "DESC"]], limit: 200,
  });
  const tripIds = [...new Set(rows.map((r) => r.corporate_trip_id))];
  const trips = tripIds.length ? await models.corporate_trips.findAll({ where: sc(req, { id: { [Op.in]: tripIds } }), attributes: ["id", "trip_code", "trip_date", "guest_name", "driver_name"] }) : [];
  const byId = Object.fromEntries(trips.map((t) => [t.id, t]));
  const out = rows.map((r) => ({
    id: r.id, amount: r.amount, mode: r.mode, reference: r.reference, paid_at: r.paid_at,
    paid_by_party: r.paid_by_party, paid_by_name: r.paid_by_name, note: r.note,
    reimbursed_at: r.reimbursed_at, reimburse_ref: r.reimburse_ref,
    trip: byId[r.corporate_trip_id] || null,
  }));
  return ok(res, {
    reimbursements: out,
    outstanding: out.filter((r) => !r.reimbursed_at).reduce((s, r) => s + (r.amount || 0), 0),
  });
});

router.post("/reimbursements/:id/settle", async (req, res) => {
  const row = await models.corporate_trip_payments.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Payment not found");
  if (row.paid_by_party === "company") return fail(res, 400, "The company paid this one: there is nobody to reimburse");
  if (!req.body?.reference) return fail(res, 400, "UTR / reference is required");
  try {
    await row.update({ reimbursed_at: new Date(), reimburse_ref: req.body.reference, updated_at: new Date() });
    return ok(res, { reimbursement: row });
  } catch (err) {
    return fail(res, 400, `Could not settle: ${err.message}`);
  }
});

/* ═══════════════ the two PDFs ═══════════════ */
async function tripPack(req, id) {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id }) });
  if (!trip) return null;

  /**
   * Turn the fixes into words before printing them.
   *
   * This used to run ONLY on Close Trip, so a duty slip produced any other way:
   * and every trip closed before that code existed: printed "not captured"
   * beside coordinates that were sitting in the row all along. Resolving here
   * covers all three documents, and the result is written back, so the lookup
   * happens once per trip for the life of the trip.
   *
   * Best-effort by design: a slow or unreachable geocoder must never stop a
   * client's invoice from opening.
   */
  try {
    const resolved = await resolveAddresses(trip);
    if (Object.keys(resolved).length) await trip.update(resolved);
  } catch (e) {
    console.warn("[trip-docs] address lookup skipped:", e.message);
  }
  const [client, tenant, media, legs] = await Promise.all([
    models.customers.findOne({ where: sc(req, { id: trip.client_id }) }),
    models.tenants.findByPk(trip.tenant_id),
    models.trip_slip_media.findAll({ where: sc(req, { trip_id: trip.id }), order: [["id", "ASC"]] }),
    models.corporate_trip_legs.findAll({ where: sc(req, { trip_id: trip.id }), order: [["day_no", "ASC"]] }),
  ]);
  return { trip, client, tenant, media, legs };
}
const sendPdf = (res, buf, filename) => {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
  res.setHeader("Content-Length", buf.length);
  return res.end(buf);
};

/** The confirmation the travel desk was told about but could never open. */
router.get("/trips/:id/confirmation.pdf", async (req, res) => {
  const pack = await tripPack(req, req.params.id);
  if (!pack) return fail(res, 404, "Trip not found");
  const notes = await tripMessages(req, pack.trip.id);
  const buf = tripDocs.confirmation({
    trip: pack.trip, client: pack.client,
    tenant: pack.tenant ? pack.tenant.toJSON() : null, brand: pack.tenant?.name || "Zenia Fleets",
    slipUrl: pack.trip.slip_code ? await slipUrl(pack.trip) : null,
    recipients: notes
      .filter((n) => ["corp.trip_assigned", "corp.trip_requested"].includes(n.event))
      .map((n) => ({ channel: n.channel, name: n.recipient_name, role: n.recipient_role, contact: n.recipient_contact })),
  });
  return sendPdf(res, buf, `${pack.trip.trip_code}-confirmation.pdf`);
});

/**
 * TAX INVOICE CUM DUTY SLIP: the whole thing as one file.
 *
 * The office used to merge three PDFs by hand: a Zoho invoice, the duty slip
 * and a photo of the toll receipt. One trip, one document, and the numbers on
 * page 1 are computed from the readings on page 2.
 */
router.get("/trips/:id/invoice.pdf", async (req, res) => {
  const pack = await tripPack(req, req.params.id);
  if (!pack) return fail(res, 404, "Trip not found");
  const { trip, client, tenant, media, legs } = pack;
  if (!trip.bill_no) return fail(res, 400, "This trip has not been billed yet: raise the bill first");
  const multiDay = Array.isArray(legs) && legs.length > 1;

  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: trip.client_id }) });
  const pdfDays = rules.billDays(trip, legs);
  const quote = billing.quoteTrip(cells, rules.tripQuoteInput(trip, {
    toll: trip.toll, parking: trip.parking, other_charges: trip.other_charges,
    ...(pdfDays ? { days: pdfDays } : {}),
  }));

  // One line for the ride, then a line for each actual passed through at cost:
  // a client queries "what is this ₹240" and the answer has to be on the bill.
  const km = trip.distance_km ?? trip.est_distance_km ?? 0;
  // Only the actuals ACTUALLY in the billed total may be carved out of the ride
  // line and printed. A toll/parking/other struck at billing for a missing
  // receipt (recorded in the snapshot's dropped_charges) is NOT part of
  // final_client_billing: subtracting it understated the vehicle line (showed
  // ₹4,215 where the 300-km-minimum package was ₹4,500) and reprinted a struck
  // charge back onto the client's bill.
  let snap = null;
  try { snap = trip.pricing_snapshot ? JSON.parse(trip.pricing_snapshot) : null; } catch { snap = null; }
  const dropped = new Set((snap?.dropped_charges || []).map((d) => String(d.label || "").toLowerCase()));
  const charged = (label, key) => (dropped.has(label) ? 0 : (Number(trip[key]) || 0));
  const chToll = charged("toll", "toll");
  const chParking = charged("parking", "parking");
  const chOther = charged("other charges", "other_charges");
  const base = trip.final_client_billing != null
    ? trip.final_client_billing - chToll - chParking - chOther
    : quote.base_fare;
  const hsn = tenant?.hsn_sac || "996423";
  const lines = [{
    title: `Vehicle : ${trip.vehicle_class || "-"}`,
    mode: [SERVICE_LINE[String(trip.service_type || "").toLowerCase()] || trip.service_type, trip.rental_package].filter(Boolean).join(" · "),
    route: `${trip.pickup_address || "-"} to ${trip.drop_address || "-"} = ${km}Km.`
      + (multiDay ? " (" + legs.length + " days: "
          + legs.filter((l) => l.distance_km != null).map((l) => `D${l.day_no} ${l.distance_km}km`).join(", ") + ")" : ""),
    // Qty 1, not the kilometres. An outstation fare is a package: minimum km
    // for the day plus driver allowance plus night charge: so printing "700"
    // against a rate of 15,900 gave a line that did not multiply, and a client's
    // accounts department bounces an invoice whose arithmetic is visibly wrong.
    // The distance is stated in the route line above ("… = 700Km.").
    hsn, qty: "1.00", rate: base, amount: base,
  }];
  [["Toll (actuals)", chToll], ["Parking (actuals)", chParking], ["Other charges", chOther]]
    .forEach(([label, amt]) => {
      if (!amt) return;
      lines.push({ title: label, mode: null, route: null, hsn, qty: "1.00", rate: amt, amount: amt });
    });

  const taxable = lines.reduce((s2, l) => s2 + (Number(l.amount) || 0), 0);
  // RCM client → the document carries NO tax and says who owes it instead
  const rcm = !!client?.rcm;
  // QA-2026-11: GST on the fare only; reimbursed toll / parking carry none
  // unless the company taxes them (the same rule as the bill and the invoice)
  const pdfRules = chargeGstRules(tenant);
  const gstBase = Math.max(0, taxable - (pdfRules.toll ? 0 : chToll) - (pdfRules.parking ? 0 : chParking) - (pdfRules.other ? 0 : chOther));
  const split = rcm ? { rows: [], tax_total: 0 } : invoiceNo.gstSplit({
    taxable: gstBase, pct: trip.gst_pct ?? tenant?.gst_pct ?? 5,
    supplierState: tenant?.state, placeOfSupply: client?.state || trip.state,
  });
  const total = Math.round((taxable + split.tax_total) * 100) / 100;
  const tax = {
    taxable, rows: split.rows, total, rcm,
    rcm_note: rcm ? `GST @${tenant?.gst_pct ?? 5}% payable by recipient under reverse charge (Notif. 13/2017, SAC ${tenant?.hsn_sac || "9964"})` : null,
    balance_due: Math.max(0, Math.round((total - (trip.client_received || 0)) * 100) / 100),
  };

  const buf = invoiceDoc.invoiceCumDutySlip({
    tenant: tenant ? await letterhead.withLogo(tenant.toJSON()) : { name: "Zenia Fleets" },
    client: client ? client.toJSON() : null,
    trip: trip.toJSON(), lines, tax,
    media: media.map((m) => ({ kind: m.kind, data_url: m.data_url, label: m.label, captured_at: m.captured_at })),
    locations: tripLocations(trip),
  });
  return sendPdf(res, buf, `${trip.bill_no}-invoice.pdf`);
});

/** Duty slip + signature + locations + the fare, as one attachment. */
router.get("/trips/:id/duty-slip.pdf", async (req, res) => {
  const pack = await tripPack(req, req.params.id);
  if (!pack) return fail(res, 404, "Trip not found");
  const { trip } = pack;
  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: trip.client_id }) });
  const quote = billing.quoteTrip(cells, rules.tripQuoteInput(trip, { toll: trip.toll, parking: trip.parking, other_charges: trip.other_charges }));
  const buf = tripDocs.dutySlip({
    trip, client: pack.client,
    tenant: pack.tenant ? pack.tenant.toJSON() : null, brand: pack.tenant?.name || "Zenia Fleets",
    media: pack.media.map((m) => ({ kind: m.kind, data_url: m.data_url, label: m.label, captured_at: m.captured_at })),
    quote, locations: tripLocations(trip),
  });
  return sendPdf(res, buf, `${trip.bill_no || trip.trip_code}-duty-slip.pdf`);
});

/**
 * Send the client their bill: the duty slip, the signatures and the fare, on
 * the channels the Notification Center is configured for. The engine decides
 * WHO and HOW; this only says the bill is ready and where to read it.
 */
router.post("/trips/:id/share-bill", async (req, res) => {
  const trip = await models.corporate_trips.findOne({ where: sc(req, { id: req.params.id }) });
  if (!trip) return fail(res, 404, "Trip not found");
  if (!trip.bill_no) return fail(res, 400, "Raise the bill first: there is nothing to share yet");
  const client = await models.customers.findOne({ where: sc(req, { id: trip.client_id }) });
  const billed = trip.final_client_billing ?? trip.client_billing ?? 0;
  // QA-2026-11: the GST the bill itself worked out (fare only), not GST on everything
  let billSnap = null;
  try { billSnap = trip.pricing_snapshot ? JSON.parse(trip.pricing_snapshot) : null; } catch { billSnap = null; }
  const gst = billSnap?.phase === "billing" && billSnap.gst != null ? Number(billSnap.gst) : Math.round(billed * ((trip.gst_pct ?? 5) / 100));
  const emitted = await notify.emit(req, "corp.bill_shared", {
    entity: { type: "corporate_trip", id: trip.id },
    hints: { customer_id: trip.client_id },
    direct: {
      guest: { name: trip.guest_name, phone: trip.guest_phone, email: trip.guest_email },
      travel_desk: { name: trip.booker_name, phone: trip.booker_phone, email: trip.booker_email },
    },
    vars: {
      client_name: client?.name || "", trip_code: trip.trip_code, bill_no: trip.bill_no,
      guest_name: trip.guest_name, trip_date: trip.trip_date,
      distance_km: trip.distance_km, amount: money(billed + gst),
      slip_url: await slipUrl(trip),
    },
  });
  return ok(res, { emitted, notifications: await tripMessages(req, trip.id) });
});

// ---------- invoicing (CREDIT leg): F2: real GST documents ----------

/** A trip's taxable value at invoicing time: billed number first, booking estimate second. */
const tripTaxable = (t) => Number(t.final_client_billing ?? t.client_billing) || 0;

/**
 * The tax treatment for one client, decided ONCE per document:
 * RCM → zero tax on our paper; otherwise CGST+SGST vs IGST by place of supply.
 */
function docTax({ tenant, client, taxable, pct, pos }) {
  const rcm = !!client?.rcm;
  if (rcm) return { rcm: 1, cgst: 0, sgst: 0, igst: 0, tax: 0, pct };
  const split = invoiceNo.gstSplit({
    taxable, pct, supplierState: tenant?.state, placeOfSupply: pos || client?.home_state || client?.state,
  });
  const [a, b2] = split.rows;
  return split.intra
    ? { rcm: 0, cgst: a.amount, sgst: b2.amount, igst: 0, tax: split.tax_total, pct }
    : { rcm: 0, cgst: 0, sgst: 0, igst: a.amount, tax: split.tax_total, pct };
}

router.get("/invoices", async (req, res) => {
  if (!requireTenant(req, res)) return;
  // billable-by-client: completed or per-trip-billed trips not yet on an invoice
  const gstRules = chargeGstRules(await models.tenants.findByPk(req.tenantId));
  const clients = await models.customers.findAll({ where: sc(req, {}) });
  const billable = [];
  for (const c of clients) {
    const trips = await models.corporate_trips.findAll({
      where: scLive(req, { client_id: c.id, status: { [Op.in]: ["completed", "billed", "settled"] }, invoice_id: null }),
      attributes: ["client_billing", "final_client_billing", "gst_pct", "toll", "parking", "other_charges"],
    });
    if (!trips.length) continue;
    const subtotal = trips.reduce((s, t) => s + tripTaxable(t), 0);
    // GST only on the taxable part (fare + allowance), never on the reimbursed toll/parking.
    const gst = c.rcm ? 0 : trips.reduce((s, t) => s + (tripTaxable(t) - tripReimbursement(t, gstRules)) * (t.gst_pct || 5) / 100, 0);
    billable.push({
      client_id: c.id, client_name: c.name, trip_count: trips.length,
      subtotal, gst, total: subtotal + gst, rcm: !!c.rcm, gstin: c.gstin, home_state: c.home_state,
    });
  }
  const invoices = await models.corporate_invoices.findAll({
    where: sc(req, {}), order: [["id", "DESC"]], limit: 200,
    include: [{ model: models.customers, attributes: ["name"] }],
  });
  // receivables aging (open invoice balances)
  const open = invoices.filter((i) => ["issued", "partially_paid", "overdue"].includes(i.status) && !["proforma", "credit_note", "debit_note"].includes(i.doc_type));
  const receivable = open.reduce((s, i) => s + Math.max(0, (i.total || 0) - (i.amount_paid || 0)), 0);
  return ok(res, { billable, invoices, receivable });
});

/**
 * The trips that make up a client's next bill: the review list shown when the
 * office clicks "Raise invoice". Nothing is committed here; the operator sees
 * every completed, un-invoiced trip, can drop any of them or correct an amount,
 * and only then raises the document.
 */
router.get("/invoices/billable/:clientId", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.clientId }) });
  if (!client) return fail(res, 404, "Client not found");
  const trips = await models.corporate_trips.findAll({
    where: scLive(req, { client_id: client.id, invoice_id: null, status: { [Op.in]: ["completed", "billed", "settled"] } }),
    order: [["trip_date", "ASC"], ["id", "ASC"]],
  });
  const rows = trips.map((t) => ({
    id: t.id, trip_code: t.trip_code, trip_date: t.trip_date, guest_name: t.guest_name,
    pickup: t.pickup_address, drop: t.drop_address, vehicle_class: t.vehicle_class,
    distance_km: t.distance_km ?? t.est_distance_km ?? null,
    amount: tripTaxable(t), gst_pct: t.gst_pct || 5, status: t.status,
  }));
  let regs = [];
  try {
    regs = (await models.customer_gst_registrations.findAll({
      where: sc(req, { customer_id: client.id, status: 1 }), attributes: ["id", "gstin", "state"],
    })).map((r) => ({ id: r.id, gstin: r.gstin, state: r.state }));
  } catch { regs = []; }
  return ok(res, {
    client: { id: client.id, name: client.name, rcm: !!client.rcm, gstin: client.gstin, home_state: client.home_state },
    trips: rows, regs,
  });
});

/**
 * Raise a consolidated document over a set of trips.
 * body: { client_id, trip_ids?, doc_type? tax_invoice|bill_of_supply|proforma,
 *         invoice_date?, period_label?, notes? }
 *
 * A tax invoice / bill of supply takes the next number in the statutory series,
 * absorbs the trips' revenue postings into ONE journal entry, and rounds the
 * grand total to the rupee. A proforma takes a PF number, posts nothing, and
 * leaves the trips free to be invoiced for real later.
 */
/**
 * QA-2026-11: the document maths, shared by the consolidated invoice and the
 * per-trip proforma, so both levy GST the same way: per LINE at that trip's own
 * rate (a 5% trip and an 18% trip on one invoice are each taxed at their own
 * rate), and never on toll / parking the tenant treats as reimbursements.
 */
const tripGstPct = (tr, tenant, client, docType) =>
  (docType === "bill_of_supply" || client?.rcm ? 0 : Number(tr.gst_pct ?? tenant?.gst_pct ?? 5) || 0);

async function buildDocument(req, { tenant, client, trips, docType, reg }) {
  const gstRules = chargeGstRules(tenant);
  const rateCells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: client.id }) });
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const rcm = !!client?.rcm;
  function extraLine(tr, description, amount, qty = null, unit = null, isBase = false, taxed = true) {
    const lpct = rcm ? 0 : (taxed ? tripGstPct(tr, tenant, client, docType) : 0);
    return {
      tenant_id: req.tenantId || tr.tenant_id, invoice_id: null, trip_id: tr.id,
      description, sac: tenant?.hsn_sac || "9964",
      qty, unit, rate: null, amount, gst_pct: lpct, tax: Math.round(amount * lpct) / 100,
      state: tr.state || null, service_type: tr.service_type || null,
      driver_id: isBase ? (tr.driver_id || null) : null, vehicle_label: isBase ? (tr.vehicle_label || null) : null,
      trip_date: tr.trip_date || null,
    };
  }
  // Itemised lines: each trip becomes a BASE fare line plus its own rows for
  // driver allowance / toll / parking / other, so the bill reads the way the
  // client expects (a separate row for every reimbursed expense) instead of one
  // lumped figure. The rows always sum back to the trip's taxable total.
  const linesForTrip = (tr) => {
    const total = r2(tripTaxable(tr));
    const toll = r2(tr.toll), parking = r2(tr.parking), other = r2(tr.other_charges);
    let allow = 0;
    try {
      const q = billing.quoteTrip(rateCells, rules.tripQuoteInput(tr, {}));
      allow = r2((q?.breakdown || []).filter((l) => /driver allowance/i.test(l.label)).reduce((s, l) => s + (l.amount || 0), 0));
    } catch { allow = 0; }
    let base = r2(total - toll - parking - other - allow);
    // An override that priced the trip below its own extras: don't invent
    // negative rows; keep everything in the base line.
    if (base < 0) { allow = 0; base = r2(total - toll - parking - other); }
    if (base < 0) return [extraLine(tr, "Trip", total, tr.distance_km ?? tr.est_distance_km ?? null, "km", true, true)];
    // taxed flag follows the tenant's rules: toll/parking are reimbursements
    // (no GST) unless the tenant turned GST on for them.
    const out = [extraLine(tr, [tr.trip_code, tr.guest_name, `${tr.pickup_address || "-"} → ${tr.drop_address || "-"}`, tr.vehicle_class].filter(Boolean).join(" · "), base, tr.distance_km ?? tr.est_distance_km ?? null, "km", true, true)];
    if (allow > 0) out.push(extraLine(tr, "Driver allowance", allow, null, null, false, true));
    if (toll > 0) out.push(extraLine(tr, gstRules.toll ? "Toll (actuals)" : "Toll (actuals · no GST)", toll, null, null, false, gstRules.toll));
    if (parking > 0) out.push(extraLine(tr, gstRules.parking ? "Parking (actuals)" : "Parking (actuals · no GST)", parking, null, null, false, gstRules.parking));
    if (other > 0) out.push(extraLine(tr, gstRules.other ? "Other charges" : "Other charges (no GST)", other, null, null, false, gstRules.other));
    return out;
  };
  const lines = trips.flatMap(linesForTrip);
  // subtotal is the full pre-GST value (fare + allowance + reimbursements)
  const subtotal = r2(trips.reduce((s, t) => s + tripTaxable(t), 0));
  // GST per rate: every taxed line at its own trip's rate, split CGST/SGST or
  // IGST by the place of supply
  const byPct = new Map();
  for (const l of lines) if (Number(l.gst_pct) > 0) byPct.set(Number(l.gst_pct), r2((byPct.get(Number(l.gst_pct)) || 0) + l.amount));
  const tx = { rcm: rcm ? 1 : 0, cgst: 0, sgst: 0, igst: 0, tax: 0 };
  for (const [pct, taxable] of byPct) {
    const part = docTax({ tenant, client, taxable, pct, pos: reg?.state });
    tx.cgst = r2(tx.cgst + part.cgst); tx.sgst = r2(tx.sgst + part.sgst); tx.igst = r2(tx.igst + part.igst); tx.tax = r2(tx.tax + part.tax);
  }
  const rates = [...byPct.keys()];
  tx.pct = rates.length === 1 ? rates[0] : (rates.length ? null : 0);
  // grand = everything + GST on the taxable part only; round to the rupee.
  const raw = subtotal + tx.tax;
  const grand = Math.round(raw);
  const roundOff = Math.round((grand - raw) * 100) / 100;
  return { lines, subtotal, tx, grand, roundOff, mixedRates: rates.length > 1 };
}

router.post("/invoices", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const b = req.body || {};
  const docType = ["tax_invoice", "bill_of_supply", "proforma"].includes(b.doc_type) ? b.doc_type : "tax_invoice";
  const client = await models.customers.findOne({ where: sc(req, { id: b.client_id }) });
  if (!client) return fail(res, 404, "Client not found");
  const tenant = await models.tenants.findByPk(req.tenantId);

  const tripWhere = scLive(req, {
    client_id: client.id, invoice_id: null,
    status: { [Op.in]: ["completed", "billed", "settled"] },
    ...(Array.isArray(b.trip_ids) && b.trip_ids.length ? { id: { [Op.in]: b.trip_ids.map(Number) } } : {}),
  });
  const trips = await models.corporate_trips.findAll({ where: tripWhere, order: [["trip_date", "ASC"], ["id", "ASC"]] });
  if (!trips.length) return fail(res, 400, "No billable (completed, un-invoiced) trips for this client");
  const zero = trips.filter((t) => tripTaxable(t) <= 0);
  if (zero.length) return fail(res, 400, `${zero.length} selected trip(s) have no billing amount (${zero.map((t) => t.trip_code).join(", ")}): bill them or leave them out`);
  // QA-2026-11: a trip marked completed / settled that never ran (no km on the
  // slip, never closed) is not billable just because of its status
  const unrun = trips.filter((t) => t.final_client_billing == null && t.distance_km == null && t.end_km == null);
  if (unrun.length) return fail(res, 400, `${unrun.map((t) => t.trip_code).join(", ")} ${unrun.length === 1 ? "was" : "were"} never closed: close them from the pipeline or leave them out`);

  // Which of the client's GST registrations is being served? The split follows
  // the registration's state: their Odisha GSTIN gets IGST from a Gujarat
  // supplier even though the company's head office is next door.
  let reg = null;
  if (b.gst_reg_id) {
    reg = await models.customer_gst_registrations.findOne({
      where: sc(req, { id: b.gst_reg_id, customer_id: client.id, status: 1 }),
    });
    if (!reg) return fail(res, 404, "That GST registration is not on file for this client");
  }

  const now = new Date();
  const invDate = b.invoice_date || now.toISOString().slice(0, 10);
  const doc = await buildDocument(req, { tenant, client, trips, docType, reg });
  const { subtotal, tx, grand, roundOff } = doc;

  let no;
  try { no = await invoiceNo.nextDocNo(req.tenantId, docType, new Date(invDate)); }
  catch (e) { return fail(res, 400, `Could not allot a document number: ${e.message}`); }

  const invoice = await sequelize.transaction(async (t) => {
    const inv = await models.corporate_invoices.create({
      tenant_id: req.tenantId,
      invoice_no: no.invoice_no, client_id: client.id, doc_type: docType,
      sac: tenant?.hsn_sac || "9964", invoice_date: invDate,
      due_date: new Date(new Date(invDate).getTime() + (client.credit_days ?? 30) * 86400_000).toISOString().slice(0, 10),
      period_label: b.period_label || (now.toLocaleString("en-US", { month: "short" }) + " " + now.getFullYear()),
      place_of_supply: reg?.state || client.home_state || client.state || null,
      supplier_gstin: tenant?.gstin || null, buyer_gstin: reg?.gstin || client.gstin || null,
      rcm: tx.rcm, cgst: tx.cgst, sgst: tx.sgst, igst: tx.igst, round_off: roundOff,
      trip_count: trips.length, subtotal, gst: tx.tax, total: grand,
      notes: b.notes || null,
      status: docType === "proforma" ? "proforma" : "issued", issued_at: now,
    }, { transaction: t });
    const allLines = doc.lines.map((l) => ({ ...l, invoice_id: inv.id }));
    await models.corporate_invoice_lines.bulkCreate(allLines, { transaction: t });
    // a proforma reserves nothing: the trips stay invoicable
    if (docType !== "proforma") {
      // only trips still free: a parallel invoice over the same trips loses here
      const [n] = await models.corporate_trips.update(
        { invoice_id: inv.id, status: sequelize.literal(`CASE WHEN status='completed' THEN 'billed' ELSE status END`), updated_at: now },
        { where: sc(req, { id: trips.map((x) => x.id), invoice_id: null }), transaction: t }
      );
      if (n !== trips.length) throw httpError(409, "Some of these trips were invoiced a moment ago: reload and try again");
    }
    return inv;
  });

  // books: pull each trip's revenue posting, keep its cost accrual, post the invoice
  if (docType !== "proforma") {
    try {
      await ledger.absorbTrips(req.tenantId, trips, req.admin?.name);
      const lines = await models.corporate_invoice_lines.findAll({ where: { invoice_id: invoice.id } });
      await ledger.postInvoiceIssued(req.tenantId, invoice, lines, req.admin?.name);
    } catch (e) { console.warn("[ledger] invoice posting failed:", e.message); }
  }

  // Zoho Books: finalizing a tax invoice / bill of supply pushes it to Zoho as a
  // DRAFT (best effort, gated on creds + ZOHO_PUSH_ENABLED). The status is stored
  // so the console can show pushed / not-yet / failed and offer a manual retry.
  if (zohoPush.pushable(invoice)) {
    try {
      const zlines = await models.corporate_invoice_lines.findAll({ where: { invoice_id: invoice.id } });
      const zr = await zohoPush.pushInvoice(invoice, zlines, client);
      const zpatch = { zoho_push_status: zr.status };
      if (zr.pushed) { zpatch.zoho_ref = zr.zoho_number; zpatch.zoho_invoice_id = zr.zoho_invoice_id; zpatch.zoho_pushed_at = new Date(); }
      await invoice.update(zpatch);
    } catch (e) { console.warn("[zoho] push failed:", e.message); }
  }

  await notify.emit(req, "corp.invoice_generated", {
    entity: { type: "corporate_invoice", id: invoice.id },
    hints: { customer_id: client.id },
    vars: {
      client_name: client.name, invoice_number: invoice.invoice_no,
      invoice_date: invDate, due_date: invoice.due_date,
      period: invoice.period_label, trip_count: invoice.trip_count,
      invoice_total: money(invoice.total),
      invoice_link: `${await clientPortalUrl(invoice.tenant_id)}/invoices`,
    },
  });
  return ok(res, { invoice });
});

/**
 * Push (or retry) a single invoice to Zoho Books: the "Push to Zoho" button.
 * Forces past ZOHO_PUSH_ENABLED (so one invoice can be test-pushed before the
 * automatic path is switched on), but still needs the Zoho credentials.
 */
router.post("/invoices/:id/push-zoho", async (req, res) => {
  const invoice = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!invoice) return fail(res, 404, "Invoice not found");
  if (!zohoPush.pushable(invoice)) return fail(res, 400, "Only a tax invoice or bill of supply can be pushed to Zoho.");
  const client = await models.customers.findOne({ where: sc(req, { id: invoice.client_id }) });
  if (!client) return fail(res, 404, "Client not found");
  const lines = await models.corporate_invoice_lines.findAll({ where: { invoice_id: invoice.id } });
  const zr = await zohoPush.pushInvoice(invoice, lines, client, { force: true });
  const patch = { zoho_push_status: zr.status };
  if (zr.pushed) { patch.zoho_ref = zr.zoho_number; patch.zoho_invoice_id = zr.zoho_invoice_id; patch.zoho_pushed_at = new Date(); }
  await invoice.update(patch);
  // Zoho Books on this server belongs to one company; any other company's invoice
  // is not sent, and the console must not report it as pushed.
  if (!zr.pushed && zr.reason === "other_company") return fail(res, 403, zr.message);
  if (!zr.pushed && zr.status === "not_configured") return fail(res, 503, "Zoho Books is not connected on this server yet: add the ZOHO_* credentials in the API env.");
  if (!zr.pushed && zr.status === "error") return fail(res, 502, `Zoho push failed: ${zr.error}`);
  return ok(res, { invoice, zoho: zr });
});

/** Document detail: lines, client, lock state, revision history. */
router.get("/invoices/:id", async (req, res) => {
  const inv = await models.corporate_invoices.findOne({
    where: sc(req, { id: req.params.id }),
    include: [{ model: models.customers }, { model: models.corporate_invoice_lines }],
  });
  if (!inv) return fail(res, 404, "Invoice not found");
  const notes = await models.corporate_invoices.findAll({
    where: sc(req, { parent_invoice_id: inv.id }), order: [["id", "ASC"]],
  });
  const receipts = await models.corporate_receipts.findAll({
    where: sc(req, { invoice_id: inv.id }), order: [["id", "ASC"]],
  });
  return ok(res, { invoice: inv, notes, receipts });
});

/** The document itself: consolidated invoice / note / proforma as a PDF. */
router.get("/invoices/:id/pdf", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const inv = await models.corporate_invoices.findOne({
    where: sc(req, { id: req.params.id }),
    include: [{ model: models.customers }, { model: models.corporate_invoice_lines }],
  });
  if (!inv) return fail(res, 404, "Invoice not found");
  const tenant = await models.tenants.findByPk(req.tenantId);
  const parent = inv.parent_invoice_id
    ? await models.corporate_invoices.findOne({ where: sc(req, { id: inv.parent_invoice_id }) })
    : null;
  const buf = invoiceDoc.consolidatedInvoice({
    tenant: tenant ? await letterhead.withLogo(tenant.toJSON()) : { name: "Zenia Fleets" },
    client: inv.customer ? inv.customer.toJSON() : null,
    invoice: inv.toJSON(),
    lines: (inv.corporate_invoice_lines || []).map((l) => l.toJSON()),
    parent: parent ? parent.toJSON() : null,
    // credit / debit notes against it change the balance printed on it
    noteNet: (await require("../services/invoice-engine").noteNetFor(req.tenantId, [inv.id])).get(inv.id) || 0,
  });
  return sendPdf(res, buf, `${inv.invoice_no}.pdf`);
});

/** Pre-lock header edits, every one remembered. */
router.patch("/invoices/:id", async (req, res) => {
  if (!(await requireMasterAdmin(req, res))) return;
  const inv = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!inv) return fail(res, 404, "Invoice not found");
  if (inv.locked) return fail(res, 400, `${inv.invoice_no} is locked (filed): a filed document is amended by a credit/debit note, never edited`);
  const patch = {};
  ["period_label", "notes", "invoice_date", "due_date", "zoho_ref"].forEach((k) => {
    if (req.body?.[k] !== undefined) patch[k] = req.body[k] || null;
  });
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to change");
  const revisions = [...(inv.revisions || []), { at: new Date().toISOString(), by: req.admin?.name || req.admin?.email, patch }];
  await inv.update({ ...patch, revisions, updated_at: new Date() });
  return ok(res, { invoice: inv });
});

/**
 * Lock after filing: one-way. Once this number is in a GSTR-1 the row and its
 * journal are immutable; corrections happen by credit/debit note.
 */
router.post("/invoices/:id/lock", async (req, res) => {
  if (!requireTenant(req, res)) return;
  if (!(await requireMasterAdmin(req, res))) return;
  const inv = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!inv) return fail(res, 404, "Invoice not found");
  if (inv.doc_type === "proforma") return fail(res, 400, "A proforma is never filed: there is nothing to lock");
  if (inv.locked) return ok(res, { invoice: inv });
  await inv.update({ locked: 1, locked_at: new Date(), locked_by: req.admin?.name || req.admin?.email });
  await models.fin_journals.update({ locked: 1 }, {
    where: { tenant_id: req.tenantId, source_type: inv.doc_type === "tax_invoice" || inv.doc_type === "bill_of_supply" ? "invoice" : inv.doc_type, source_id: String(inv.id) },
  });
  return ok(res, { invoice: inv });
});

/** Cancel an UNLOCKED document: journals withdrawn, trips released to re-invoice. */
router.post("/invoices/:id/cancel", async (req, res) => {
  if (!requireTenant(req, res)) return;
  if (!(await requireMasterAdmin(req, res))) return;
  const inv = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!inv) return fail(res, 404, "Invoice not found");
  if (inv.locked) return fail(res, 400, `${inv.invoice_no} is locked (filed): issue a credit note instead of cancelling`);
  if (inv.status === "cancelled") return ok(res, { invoice: inv });
  if ((inv.amount_paid || 0) > 0) return fail(res, 400, "Money has been received against this invoice: reverse the receipt first");

  const trips = await models.corporate_trips.findAll({ where: sc(req, { invoice_id: inv.id }) });
  await models.corporate_trips.update({ invoice_id: null, updated_at: new Date() }, { where: sc(req, { invoice_id: inv.id }) });
  await inv.update({ status: "cancelled", updated_at: new Date() });
  try {
    if (["credit_note", "debit_note"].includes(inv.doc_type)) {
      await ledger.unpost(req.tenantId, inv.doc_type, inv.id);
    } else {
      await ledger.unpost(req.tenantId, "invoice", inv.id);
      await ledger.releaseTrips(req.tenantId, trips, req.admin?.name);
    }
  } catch (e) { console.warn("[ledger] cancel unpost failed:", e.message); }
  return ok(res, { invoice: inv });
});

/**
 * Credit / debit note against an issued invoice.
 * body: { kind: "credit"|"debit", amount (taxable), reason }
 * Tax follows the parent's treatment (same split, same RCM), proportionally.
 */
router.post("/invoices/:id/note", async (req, res) => {
  if (!requireTenant(req, res)) return;
  if (!(await requireMasterAdmin(req, res))) return;
  const parent = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!parent) return fail(res, 404, "Invoice not found");
  if (["proforma", "credit_note", "debit_note"].includes(parent.doc_type))
    return fail(res, 400, "Notes are raised against a tax invoice / bill of supply");
  const kind = req.body?.kind === "debit" ? "debit_note" : "credit_note";
  const taxable = Math.round((parseFloat(req.body?.amount) || 0) * 100) / 100;
  if (taxable <= 0) return fail(res, 400, "amount (taxable value) is required");
  if (!req.body?.reason) return fail(res, 400, "reason is required: GSTR-1 wants it on every note");
  if (kind === "credit_note" && taxable > parent.subtotal)
    return fail(res, 400, `A credit note cannot exceed the invoice's taxable value (₹${money(parent.subtotal)})`);

  // tax follows the parent's own split at the rate of its TAXED lines: exempt
  // toll / parking reimbursements on the invoice must not dilute the note's GST
  const plines = await models.corporate_invoice_lines.findAll({ where: sc(req, { invoice_id: parent.id }), attributes: ["amount", "gst_pct"] });
  const taxedBase = plines.filter((l) => Number(l.gst_pct) > 0).reduce((s, l) => s + Number(l.amount || 0), 0) || parent.subtotal || 0;
  const ratio = taxedBase > 0 ? taxable / taxedBase : 0;
  const r2n = (n) => Math.round(n * ratio * 100) / 100;
  const cgst = r2n(parent.cgst), sgst = r2n(parent.sgst), igst = r2n(parent.igst);
  const tax = Math.round((cgst + sgst + igst) * 100) / 100;

  let no;
  try { no = await invoiceNo.nextDocNo(req.tenantId, kind); }
  catch (e) { return fail(res, 400, `Could not allot a note number: ${e.message}`); }
  const note = await models.corporate_invoices.create({
    tenant_id: req.tenantId, invoice_no: no.invoice_no, client_id: parent.client_id,
    doc_type: kind, parent_invoice_id: parent.id, reason: req.body.reason,
    sac: parent.sac, invoice_date: new Date().toISOString().slice(0, 10),
    place_of_supply: parent.place_of_supply, supplier_gstin: parent.supplier_gstin, buyer_gstin: parent.buyer_gstin,
    rcm: parent.rcm, cgst, sgst, igst,
    subtotal: taxable, gst: tax, total: Math.round((taxable + tax) * 100) / 100,
    period_label: parent.period_label, status: "issued", issued_at: new Date(),
  });
  try { await ledger.postNote(req.tenantId, note, req.admin?.name); }
  catch (e) { console.warn("[ledger] note posting failed:", e.message); }
  return ok(res, { note });
});

/* ---- multiple GST registrations per client (one GSTIN per state) ---- */

// GSTIN state codes: the first two digits name the registration's state, so a
// pasted GSTIN can fill the state field itself instead of trusting the typist.
const GST_STATE = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
  "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka",
  "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};
const GSTIN_RE = /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/;

router.get("/clients/:id/gst-registrations", async (req, res) => {
  const regs = await models.customer_gst_registrations.findAll({
    where: sc(req, { customer_id: req.params.id, status: 1 }), order: [["is_default", "DESC"], ["id", "ASC"]],
  });
  return ok(res, { registrations: regs });
});

router.post("/clients/:id/gst-registrations", async (req, res) => {
  if (!requireTenant(req, res)) return;
  if (!(await requireMasterAdmin(req, res))) return;
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const g = String(req.body?.gstin || "").trim().toUpperCase();
  if (!GSTIN_RE.test(g)) return fail(res, 400, "That does not look like a GSTIN (15 characters)");
  const state = req.body?.state || GST_STATE[g.slice(0, 2)];
  if (!state) return fail(res, 400, `Unknown state code "${g.slice(0, 2)}": name the state explicitly`);
  const dupe = await models.customer_gst_registrations.findOne({ where: sc(req, { customer_id: client.id, gstin: g, status: 1 }) });
  if (dupe) return fail(res, 409, `${g} is already on file for this client`);
  const count = await models.customer_gst_registrations.count({ where: sc(req, { customer_id: client.id, status: 1 }) });
  const reg = await models.customer_gst_registrations.create({
    tenant_id: req.tenantId, customer_id: client.id, gstin: g, state,
    address: req.body?.address || null, label: req.body?.label || state,
    is_default: count === 0 ? 1 : 0,
  });
  // the master record keeps the default registration for the old single-GSTIN screens
  if (count === 0) await client.update({ gstin: g, home_state: state, updated_at: new Date() });
  return ok(res, { registration: reg });
});

router.delete("/clients/:id/gst-registrations/:regId", async (req, res) => {
  if (!(await requireMasterAdmin(req, res))) return;
  const reg = await models.customer_gst_registrations.findOne({
    where: sc(req, { id: req.params.regId, customer_id: req.params.id }),
  });
  if (!reg) return fail(res, 404, "Registration not found");
  const used = await models.corporate_invoices.count({ where: sc(req, { client_id: req.params.id, buyer_gstin: reg.gstin }) });
  if (used) return fail(res, 400, `${reg.gstin} is on ${used} issued document(s): it can be retired but those documents keep it`);
  await reg.update({ status: 0 });
  return ok(res, { removed: true });
});

/** The client's GST identity: GSTIN, home state, and the RCM decision. */
router.patch("/clients/:id/gst", async (req, res) => {
  if (!(await requireMasterAdmin(req, res))) return;
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const patch = {};
  if (req.body?.gstin !== undefined) {
    const g = String(req.body.gstin || "").trim().toUpperCase();
    if (g && !/^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/.test(g)) return fail(res, 400, "That does not look like a GSTIN (15 characters, e.g. 22AAAAA0000A1Z5)");
    patch.gstin = g || null;
  }
  if (req.body?.home_state !== undefined) patch.home_state = req.body.home_state || null;
  if (req.body?.rcm !== undefined) patch.rcm = req.body.rcm ? 1 : 0;
  await client.update({ ...patch, updated_at: new Date() });
  return ok(res, { client });
});

/* ═══════════════ F3 · receivables: receipts, advances, TDS, aging ═══════════════ */

const invBalance = (inv) => Math.max(0, Math.round(((inv.total || 0) - (inv.amount_paid || 0)) * 100) / 100);
const isOpenDoc = (inv) => !["proforma", "credit_note", "debit_note"].includes(inv.doc_type || "tax_invoice")
  && !["cancelled", "draft", "proforma"].includes(inv.status);

/** How much advance a client still has parked with us (advances minus applied). */
async function advanceBalance(req, clientId) {
  const recs = await models.corporate_receipts.findAll({ where: sc(req, { client_id: clientId }) });
  const inn = recs.filter((r) => r.kind === "advance").reduce((s, r) => s + (r.amount || 0), 0);
  const used = recs.filter((r) => r.kind === "receipt").reduce((s, r) => s + (r.advance_applied || 0), 0);
  return Math.round((inn - used) * 100) / 100;
}

/**
 * Receive money against an invoice.
 * body: { amount (cash/bank), tds_amount?, advance_applied?, mode, reference, received_at?, note? }
 * TDS the client deducted still settles the invoice: it becomes 1250 TDS
 * Receivable, and the certificate is tracked on the receipt row.
 */
router.post("/invoices/:id/receive", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const inv = await models.corporate_invoices.findOne({ where: sc(req, { id: req.params.id }) });
  if (!inv) return fail(res, 404, "Invoice not found");
  if (!isOpenDoc(inv)) return fail(res, 400, "Receipts are recorded against issued tax invoices / bills of supply");
  const b = req.body || {};
  const cash = Math.round((parseFloat(b.amount) || 0) * 100) / 100;
  const tds = Math.round((parseFloat(b.tds_amount) || 0) * 100) / 100;
  const adv = Math.round((parseFloat(b.advance_applied) || 0) * 100) / 100;
  const settled = Math.round((cash + tds + adv) * 100) / 100;
  if (settled <= 0) return fail(res, 400, "Nothing to record: amount, TDS or applied advance must be positive");
  if (cash > 0 && !b.reference) return fail(res, 400, "UTR / reference is required for money received");
  // what's collectible = invoice balance less any credit notes issued against it
  const cns = await models.corporate_invoices.findAll({
    where: sc(req, { parent_invoice_id: inv.id, doc_type: "credit_note", status: { [Op.ne]: "cancelled" } }),
  });
  const balance = Math.max(0, Math.round((invBalance(inv) - cns.reduce((s, n) => s + (n.total || 0), 0)) * 100) / 100);
  if (settled > balance + 0.01) return fail(res, 400, `That settles ₹${money(settled)} but only ₹${money(balance)} is due on ${inv.invoice_no}`);
  if (adv > 0) {
    const avail = await advanceBalance(req, inv.client_id);
    if (adv > avail + 0.01) return fail(res, 400, `Only ₹${money(avail)} of advance is parked for this client`);
  }
  const receipt = await models.corporate_receipts.create({
    tenant_id: req.tenantId, client_id: inv.client_id, invoice_id: inv.id, kind: "receipt",
    amount: cash, tds_amount: tds, advance_applied: adv,
    mode: b.mode || null, reference: b.reference || null,
    received_at: b.received_at || new Date().toISOString().slice(0, 10),
    note: b.note || null, recorded_by: req.admin?.name || req.admin?.email,
  });
  const paid = Math.round(((inv.amount_paid || 0) + settled) * 100) / 100;
  await inv.update({
    amount_paid: paid,
    status: paid >= (inv.total || 0) - 0.01 ? "paid" : "partially_paid",
    updated_at: new Date(),
  });
  ledger.postReceipt(req.tenantId, receipt, req.admin?.name)
    .catch((e) => console.warn("[ledger] receipt failed:", e.message));
  return ok(res, { receipt, invoice: inv });
});

/** Park an advance from a client (money before any invoice). */
router.post("/clients/:id/advance", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const amount = Math.round((parseFloat(req.body?.amount) || 0) * 100) / 100;
  if (amount <= 0) return fail(res, 400, "amount is required");
  if (!req.body?.reference) return fail(res, 400, "UTR / reference is required");
  const receipt = await models.corporate_receipts.create({
    tenant_id: req.tenantId, client_id: client.id, kind: "advance",
    amount, mode: req.body.mode || null, reference: req.body.reference,
    received_at: req.body.received_at || new Date().toISOString().slice(0, 10),
    note: req.body.note || null, recorded_by: req.admin?.name || req.admin?.email,
  });
  ledger.postReceipt(req.tenantId, receipt, req.admin?.name)
    .catch((e) => console.warn("[ledger] advance failed:", e.message));
  return ok(res, { receipt, advance_balance: await advanceBalance(req, client.id) });
});

/** The TDS certificate arrived (or was booked against 26AS). */
router.patch("/receipts/:id/tds-cert", async (req, res) => {
  const rec = await models.corporate_receipts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!rec) return fail(res, 404, "Receipt not found");
  if (!(rec.tds_amount > 0)) return fail(res, 400, "This receipt carries no TDS");
  await rec.update({ tds_cert: req.body?.received === false ? 0 : 1 });
  return ok(res, { receipt: rec });
});

/**
 * The receivables screen in one call: aging buckets per client over open
 * invoice balances, advances held, and TDS awaiting certificates.
 */
router.get("/receivables", async (req, res) => {
  const all = await models.corporate_invoices.findAll({
    where: sc(req, {}), include: [{ model: models.customers, attributes: ["name", "credit_days"] }],
  });
  // a credit note reduces what its parent invoice can still collect
  const creditByParent = {};
  for (const n of all) {
    if (n.doc_type === "credit_note" && n.status !== "cancelled" && n.parent_invoice_id)
      creditByParent[n.parent_invoice_id] = (creditByParent[n.parent_invoice_id] || 0) + (n.total || 0);
  }
  const netBalance = (i) => Math.max(0, Math.round((invBalance(i) - (creditByParent[i.id] || 0)) * 100) / 100);
  const invoices = all.filter((i) => isOpenDoc(i) && netBalance(i) > 0);
  const today = new Date();
  const BUCKETS = ["current", "d30", "d60", "d90", "d90p"];
  const byClient = {};
  for (const inv of invoices) {
    const due = new Date(inv.due_date || inv.invoice_date || inv.issued_at || inv.created_at);
    const overdue = Math.floor((today - due) / 86400_000);
    const bucket = overdue <= 0 ? "current" : overdue <= 30 ? "d30" : overdue <= 60 ? "d60" : overdue <= 90 ? "d90" : "d90p";
    const c = (byClient[inv.client_id] = byClient[inv.client_id] || {
      client_id: inv.client_id, client_name: inv.customer?.name || String(inv.client_id),
      current: 0, d30: 0, d60: 0, d90: 0, d90p: 0, total: 0, invoices: [],
    });
    const bal = netBalance(inv);
    c[bucket] += bal; c.total += bal;
    c.invoices.push({
      id: inv.id, invoice_no: inv.invoice_no, invoice_date: inv.invoice_date || inv.issued_at,
      due_date: inv.due_date, total: inv.total, amount_paid: inv.amount_paid, balance: bal,
      credit_noted: Math.round((creditByParent[inv.id] || 0) * 100) / 100,
      days_overdue: Math.max(0, overdue), status: overdue > 0 ? "overdue" : inv.status,
    });
  }
  const rows = Object.values(byClient).sort((a, b2) => b2.total - a.total);
  for (const r of rows) {
    r.advance_balance = await advanceBalance(req, r.client_id);
    BUCKETS.forEach((k) => { r[k] = Math.round(r[k] * 100) / 100; });
    r.total = Math.round(r.total * 100) / 100;
  }
  const tdsRows = await models.corporate_receipts.findAll({
    where: sc(req, { tds_cert: 0, tds_amount: { [Op.gt]: 0 } }),
    include: [{ model: models.customers, attributes: ["name"] }], order: [["received_at", "DESC"]],
  });
  const totals = rows.reduce((s, r) => {
    BUCKETS.forEach((k) => { s[k] = (s[k] || 0) + r[k]; });
    s.total = (s.total || 0) + r.total; return s;
  }, {});
  // advances held across ALL clients, not just the ones with open invoices
  const advRecs = await models.corporate_receipts.findAll({ where: sc(req, {}) });
  const advancesTotal = Math.round((
    advRecs.filter((r) => r.kind === "advance").reduce((s, r) => s + (r.amount || 0), 0)
    - advRecs.filter((r) => r.kind === "receipt").reduce((s, r) => s + (r.advance_applied || 0), 0)) * 100) / 100;
  return ok(res, {
    rows, totals, advances_total: advancesTotal,
    tds_pending: tdsRows.map((t) => ({
      id: t.id, client_name: t.customer?.name, invoice_id: t.invoice_id,
      tds_amount: t.tds_amount, received_at: t.received_at, reference: t.reference,
    })),
    tds_pending_total: Math.round(tdsRows.reduce((s, t) => s + (t.tds_amount || 0), 0) * 100) / 100,
  });
});

/** Customer statement: documents and money, chronological, with running balance. */
router.get("/clients/:id/statement", async (req, res) => {
  const client = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!client) return fail(res, 404, "Client not found");
  const invoices = (await models.corporate_invoices.findAll({ where: sc(req, { client_id: client.id }) }))
    .filter((i) => !["cancelled", "draft"].includes(i.status) && i.doc_type !== "proforma");
  const receipts = await models.corporate_receipts.findAll({ where: sc(req, { client_id: client.id }) });
  const events = [
    ...invoices.map((i) => ({
      date: i.invoice_date || (i.issued_at || i.created_at).toISOString?.().slice(0, 10) || String(i.issued_at).slice(0, 10),
      kind: i.doc_type, ref: i.invoice_no,
      debit: ["credit_note"].includes(i.doc_type) ? 0 : i.total,
      credit: ["credit_note"].includes(i.doc_type) ? i.total : 0,
    })),
    ...receipts.map((r) => ({
      date: r.received_at || String(r.created_at).slice(0, 10),
      kind: r.kind === "advance" ? "advance received" : "receipt",
      ref: [r.mode, r.reference].filter(Boolean).join(" "),
      debit: 0,
      credit: r.kind === "advance" ? 0 : Math.round(((r.amount || 0) + (r.tds_amount || 0) + (r.advance_applied || 0)) * 100) / 100,
      memo: r.tds_amount > 0 ? `incl. TDS ₹${money(r.tds_amount)}` : null,
    })),
  ].sort((a, b2) => String(a.date).localeCompare(String(b2.date)));
  let run = 0;
  const rows = events.map((e) => {
    run = Math.round((run + (e.debit || 0) - (e.credit || 0)) * 100) / 100;
    return { ...e, balance: run };
  });
  return ok(res, {
    client: { id: client.id, name: client.name, gstin: client.gstin },
    rows, closing_balance: run, advance_balance: await advanceBalance(req, client.id),
  });
});

/** Nudge now, without waiting for the scheduler's 7/15/30/45/60-day cascade. */
router.post("/invoices/:id/remind", async (req, res) => {
  const inv = await models.corporate_invoices.findOne({
    where: sc(req, { id: req.params.id }), include: [{ model: models.customers }],
  });
  if (!inv) return fail(res, 404, "Invoice not found");
  if (!isOpenDoc(inv) || invBalance(inv) <= 0) return fail(res, 400, "Nothing is due on this document");
  const due = new Date(inv.due_date || inv.invoice_date || inv.issued_at);
  const overdue = Math.max(0, Math.floor((new Date() - due) / 86400_000));
  const emitted = await notify.emit(req, "corp.invoice_overdue", {
    entity: { type: "corporate_invoice", id: inv.id },
    hints: { customer_id: inv.client_id },
    vars: {
      client_name: inv.customer?.name || "", invoice_number: inv.invoice_no,
      invoice_total: money(inv.total), balance_due: money(invBalance(inv)),
      due_date: due.toISOString().slice(0, 10), days_overdue: overdue,
    },
  });
  return ok(res, { emitted });
});

// =====================================================================
// CONTRACTED RATE CARDS (design "Rate Cards" + Onboard modal)
// Per-client, per-state class × slab matrices. Never auto-copied across clients.
// =====================================================================

// full rate-card view for a client (+ client switcher list)
/**
 * What can this client actually be booked for?
 *
 * The booking form is state-FIRST because a corporate rate card is negotiated
 * per state: the same Innova is a different number in Gujarat and Maharashtra.
 * So the form asks the card what exists rather than letting the desk type a
 * state the contract has never heard of and then quietly billing it at
 * someone else's rate.
 */
/** Label a rental card's two package slots from what the card actually holds. */
function rentalPackages(cell) {
  const out = [];
  if (cell?.slab1) out.push({ label: "8h / 80 km", amount: cell.slab1, slot: "slab1" });
  if (cell?.slab2) out.push({ label: "12h / 120 km", amount: cell.slab2, slot: "slab2" });
  if (cell?.slab3) out.push({ label: "Full day / outstation", amount: cell.slab3, slot: "slab3" });
  return out;
}

router.get("/rate-options", async (req, res) => {
  const clientId = Number(req.query.client_id);
  if (!clientId) return fail(res, 400, "client_id is required");
  const cells = await models.corporate_rate_cards.findAll({
    where: sc(req, { client_id: clientId }), order: [["state", "ASC"], ["service", "ASC"], ["vehicle_class", "ASC"]],
  });
  const states = {};
  for (const c of cells) {
    const s = (states[c.state] ||= { state: c.state, state_code: c.state_code, is_home_state: !!c.is_home_state, border_levy: c.border_levy, services: {} });
    const svc = (s.services[c.service] ||= []);
    svc.push({
      id: c.id, vehicle_class: c.vehicle_class, vehicle_examples: c.vehicle_examples,
      slab1: c.slab1, slab2: c.slab2, slab3: c.slab3,
      extra_km: c.extra_km, extra_hr: c.extra_hr,
      min_km_day: c.min_km_day, driver_allow: c.driver_allow, night_charge: c.night_charge,
      // named packages for rental, so the form offers what the card prices
      packages: String(c.service).toLowerCase().includes("rent") ? rentalPackages(c) : [],
    });
  }
  return ok(res, { states: Object.values(states), has_card: cells.length > 0 });
});

/**
 * Live auto-quote: the number the booking form shows while the desk types.
 *
 * Same engine as the close-trip final bill, so the estimate at booking and the
 * invoice at the end are produced by one piece of arithmetic. If they ever
 * disagree it is because the KM changed, not because two screens each did
 * their own maths.
 */
router.post("/quote", async (req, res) => {
  const b = req.body || {};
  if (!b.client_id) return fail(res, 400, "client_id is required");
  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: b.client_id }) });
  if (!cells.length) return ok(res, { matched: false, base_fare: 0, extras: 0, total: 0, breakdown: [{ label: "This client has no rate card: bill manually", amount: 0 }] });
  const quote = billing.quoteTrip(cells, {
    service_type: b.service_type, vehicle_class: b.vehicle_class, state: b.state,
    distance_km: b.distance_km, hours: b.hours, night: b.night,
    toll: b.toll, parking: b.parking, other_charges: b.other_charges,
    trip_date: b.trip_date, trip_end_date: b.trip_end_date, days: b.days,
    // QA-2026-11: the preview prices the package the booking will be priced on
    rental_package: b.rental_package,
  });
  return ok(res, quote);
});

router.get("/rate-cards", async (req, res) => {
  const clients = await models.customers.findAll({ where: sc(req, { segment: "corporate" }), order: [["name", "ASC"]] });
  const withCard = clients.find((c) => c.has_rate_card);
  const clientId = Number(req.query.client_id) || withCard?.id || clients[0]?.id || null;
  const client = clients.find((c) => c.id === clientId) || null;
  const cells = clientId
    ? await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: clientId }), order: [["id", "ASC"]] })
    : [];
  const order = [];
  const byState = {};
  for (const c of cells) {
    if (!byState[c.state]) {
      byState[c.state] = { state: c.state, state_code: c.state_code, region_label: c.region_label, is_home_state: c.is_home_state, border_levy: c.border_levy, airport: [], rental: [], outstation: [] };
      order.push(c.state);
    }
    (byState[c.state][c.service] || (byState[c.state][c.service] = [])).push(c);
  }
  return ok(res, {
    clients: clients.map((c) => ({ id: c.id, name: c.name, mark: mark(c.name), has_rate_card: !!c.has_rate_card, contract_status: c.contract_status })),
    client: client && { id: client.id, name: client.name, contract_status: client.contract_status, rate_card_states: client.rate_card_states, rate_card_effective: client.rate_card_effective, home_state: client.home_state },
    states: order.map((s) => ({ state: byState[s].state, state_code: byState[s].state_code, region_label: byState[s].region_label, is_home_state: byState[s].is_home_state, border_levy: byState[s].border_levy })),
    byState,
  });
});

// copy a signed client's rate card onto another client (design "Copy rate card from another contract")
router.post("/rate-cards/copy", async (req, res) => {
  const { from_client_id, to_client_id } = req.body || {};
  const src = await models.customers.findOne({ where: sc(req, { id: from_client_id }) });
  const dst = await models.customers.findOne({ where: sc(req, { id: to_client_id }) });
  if (!src || !dst) return fail(res, 404, "Client not found");
  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: from_client_id }) });
  if (!cells.length) return fail(res, 400, "Source client has no rate card to copy");
  const edits = Array.isArray(req.body?.edits) ? req.body.edits : []; // [{state,service,vehicle_class,...fields}]
  const editOf = (c) => edits.find((e) => e.state === c.state && e.service === c.service && e.vehicle_class === c.vehicle_class);
  await models.corporate_rate_cards.destroy({ where: sc(req, { client_id: to_client_id }) });
  const clones = cells.map((c) => {
    const j = c.toJSON(); delete j.id;
    const e = editOf(c) || {};
    return { ...j, client_id: to_client_id, tenant_id: req.tenantId,
      slab1: e.slab1 ?? j.slab1, slab2: e.slab2 ?? j.slab2, slab3: e.slab3 ?? j.slab3,
      extra_km: e.extra_km ?? j.extra_km, extra_hr: e.extra_hr ?? j.extra_hr,
      min_km_day: e.min_km_day ?? j.min_km_day, driver_allow: e.driver_allow ?? j.driver_allow, night_charge: e.night_charge ?? j.night_charge,
      created_at: new Date(), updated_at: new Date() };
  });
  await models.corporate_rate_cards.bulkCreate(clones);
  const stateCount = new Set(cells.map((c) => c.state)).size;
  await dst.update({ has_rate_card: 1, contract_status: "live", rate_card_states: stateCount, rate_card_effective: src.rate_card_effective || null, updated_at: new Date() });
  return ok(res, { message: `Rate card copied from ${src.name}: ${clones.length} cells, ${stateCount} states`, cells: clones.length, states: stateCount });
});

// save edits to individual cells (Rate Cards page inline edit / Onboard review grid)
router.post("/rate-cards/save", async (req, res) => {
  const cells = Array.isArray(req.body?.cells) ? req.body.cells : [];
  let updated = 0;
  for (const c of cells) {
    if (!c.id) continue;
    const row = await models.corporate_rate_cards.findOne({ where: sc(req, { id: c.id }) });
    if (!row) continue;
    const data = { updated_at: new Date() };
    for (const f of ["slab1", "slab2", "slab3", "extra_km", "extra_hr", "min_km_day", "driver_allow", "night_charge"])
      if (c[f] !== undefined) data[f] = c[f] === "" || c[f] == null ? null : parseFloat(c[f]);
    await row.update(data); updated++;
  }
  return ok(res, { updated });
});

/**
 * Ingest a client's full contracted card from the signed agreement (Annexure-A).
 * REPLACES the client's existing cells: a contract supersedes, it does not
 * merge: and stamps the customer row so has_rate_card / states / effective
 * date say what is actually on file. This is the missing write half of the
 * Rate Cards screen: until now cells existed only via seed or copy, so a brand
 * new contract had no way into a clean database.
 */
router.post("/rate-cards/ingest", async (req, res) => {
  const b = req.body || {};
  const client = await models.customers.findOne({ where: sc(req, { id: b.client_id }) });
  if (!client) return fail(res, 404, "Client not found");
  const cells = Array.isArray(b.cells) ? b.cells : [];
  if (!cells.length) return fail(res, 400, "cells[] is required");
  const SVC = new Set(["airport", "rental", "outstation"]);
  for (const c of cells) {
    if (!c.state || !SVC.has(c.service) || !c.vehicle_class)
      return fail(res, 400, "Every cell needs state, service (airport|rental|outstation) and vehicle_class");
  }
  const num = (v) => (v === "" || v == null ? null : parseFloat(v));
  await models.corporate_rate_cards.destroy({ where: sc(req, { client_id: client.id }) });
  const rows = await models.corporate_rate_cards.bulkCreate(cells.map((c) => ({
    tenant_id: req.tenantId, client_id: client.id,
    state: c.state, state_code: c.state_code || null, region_label: c.region_label || null,
    is_home_state: c.is_home_state ? 1 : 0, border_levy: c.border_levy || null,
    service: c.service, vehicle_class: c.vehicle_class, vehicle_examples: c.vehicle_examples || null,
    slab1: num(c.slab1), slab2: num(c.slab2), slab3: num(c.slab3),
    extra_km: num(c.extra_km), extra_hr: num(c.extra_hr),
    min_km_day: c.min_km_day != null ? parseInt(c.min_km_day, 10) : null,
    driver_allow: num(c.driver_allow), night_charge: num(c.night_charge),
    effective_from: b.effective_from || null,
  })));
  const states = new Set(cells.map((c) => c.state));
  await client.update({
    has_rate_card: 1,
    contract_status: "live",
    rate_card_states: states.size,
    rate_card_effective: b.effective_from || client.rate_card_effective,
    home_state: cells.find((c) => c.is_home_state)?.state || client.home_state,
    updated_at: new Date(),
  });
  return ok(res, { created: rows.length, states: states.size });
});

// billing preview for a trip against a client's contracted card (Assign confirm + Close trip)
router.get("/clients/:id/quote", async (req, res) => {
  const cells = await models.corporate_rate_cards.findAll({ where: sc(req, { client_id: req.params.id }) });
  const quote = billing.quoteTrip(cells, {
    service_type: req.query.service, vehicle_class: req.query.vehicle_class, state: req.query.state,
    distance_km: Number(req.query.distance_km) || 0, hours: Number(req.query.hours) || 0,
    toll: Number(req.query.toll) || 0, parking: Number(req.query.parking) || 0, other_charges: Number(req.query.other) || 0,
    trip_date: req.query.trip_date, trip_end_date: req.query.trip_end_date, days: Number(req.query.days) || undefined,
    rental_package: req.query.rental_package, // QA-2026-11
  });
  return ok(res, { quote, card: quote.cell });
});

// =====================================================================
// SALES ENGINE: Leads (Mod 13) · State Rate Master (Mod 11) ·
// Quotations (Mod 12) · convert-to-client (main-29) · seed-rate-card (main-30)
// =====================================================================

const LEAD_STAGES = ["new", "contacted", "visit_scheduled", "quoted", "won", "lost"];
const LEAD_STAGE_LABEL = {
  new: "New", contacted: "Contacted", visit_scheduled: "Visit scheduled",
  quoted: "Quoted", won: "Won", lost: "Lost",
};
const SERVICE_LABEL = {
  airport: "Airport Transfer", rental_4_40: "Rental 4h / 40km",
  rental_8_80: "Rental 8h / 80km", outstation: "Outstation",
};
const DEFAULT_TERMS =
  "• GST 5% extra as applicable\n• Toll, parking & state taxes at actuals\n" +
  "• Night allowance applies after 22:00\n• Payment: within 15 days of invoice\n" +
  "• Cancellation: free up to 4 hours before pickup";

async function logLead(req, leadId, kind, text) {
  await models.crm_lead_activities.create({ tenant_id: req.tenantId, lead_id: leadId, kind, text, created_by: req.admin.name || req.admin.email });
}

// ---------- leads ----------
router.get("/leads", async (req, res) => {
  const leads = await models.crm_leads.findAll({ where: sc(req, {}), order: [["id", "DESC"]], limit: 500 });
  // group by stage for the kanban
  const columns = LEAD_STAGES.map((k) => ({ key: k, label: LEAD_STAGE_LABEL[k], leads: leads.filter((l) => l.status === k) }));
  const kpis = {
    open: leads.filter((l) => !["won", "lost"].includes(l.status)).length,
    quoted: leads.filter((l) => l.status === "quoted").length,
    won: leads.filter((l) => l.status === "won").length,
    pipelineValue: leads.filter((l) => !["won", "lost"].includes(l.status)).reduce((s, l) => s + (l.expected_monthly_value || 0), 0),
  };
  return ok(res, { leads, columns, stages: LEAD_STAGES.map((k) => ({ key: k, label: LEAD_STAGE_LABEL[k] })), kpis });
});

router.get("/leads/:id", async (req, res) => {
  const lead = await models.crm_leads.findOne({
    where: sc(req, { id: req.params.id }),
    include: [
      { model: models.crm_lead_activities, separate: true, order: [["occurred_at", "DESC"]] },
      { model: models.crm_quotations, attributes: ["id", "number", "status", "total"] },
    ],
  });
  if (!lead) return fail(res, 404, "Lead not found");
  return ok(res, { lead });
});

router.post("/leads", async (req, res) => {
  const b = req.body || {};
  if (!b.company) return fail(res, 400, "company is required");
  const count = await models.crm_leads.count({ where: sc(req, {}) });
  const lead = await models.crm_leads.create({
    tenant_id: req.tenantId,
    code: "LD-" + String(count + 1).padStart(4, "0"),
    company: b.company, contact_name: b.contact_name || null, designation: b.designation || null,
    phone: b.phone || null, email: b.email || null,
    states: b.states || [], services: b.services || [],
    current_supplier: b.current_supplier || null, source: b.source || null,
    requirement: b.requirement || null, expected_monthly_value: parseFloat(b.expected_monthly_value) || null,
    follow_up_date: b.follow_up_date || null, owner: b.owner || (req.admin.name || null),
    status: "new", stage_detail: "conversation",
  });
  await logLead(req, lead.id, "note", "Lead created");
  return ok(res, { lead });
});

router.patch("/leads/:id/status", async (req, res) => {
  const status = req.body?.status;
  if (!LEAD_STAGES.includes(status)) return fail(res, 400, "Invalid status");
  const lead = await models.crm_leads.findOne({ where: sc(req, { id: req.params.id }) });
  if (!lead) return fail(res, 404, "Lead not found");
  const prev = lead.status;
  await lead.update({ status, lost_reason: status === "lost" ? (req.body?.lost_reason || lead.lost_reason) : lead.lost_reason, updated_at: new Date() });
  await logLead(req, lead.id, "stage_change", `Stage ${LEAD_STAGE_LABEL[prev]} → ${LEAD_STAGE_LABEL[status]}${req.body?.lost_reason ? " · " + req.body.lost_reason : ""}`);
  return ok(res, { lead });
});

router.post("/leads/:id/activity", async (req, res) => {
  const lead = await models.crm_leads.findOne({ where: sc(req, { id: req.params.id }) });
  if (!lead) return fail(res, 404, "Lead not found");
  if (!req.body?.text) return fail(res, 400, "text is required");
  await logLead(req, lead.id, req.body.kind || "note", req.body.text);
  return ok(res, { message: "Activity added" });
});

// convert-to-client (main-29): Won lead → customers record
router.post("/leads/:id/convert", async (req, res) => {
  const lead = await models.crm_leads.findOne({ where: sc(req, { id: req.params.id }) });
  if (!lead) return fail(res, 404, "Lead not found");
  if (lead.converted_client_id) return fail(res, 400, "Lead already converted");
  const client = await models.customers.create({
    tenant_id: req.tenantId,
    name: lead.company, address: null,
    service_types: (lead.services || []).slice(0, 3),
    billing_cycle: "monthly", credit_days: 30, dispute_window_days: 7,
    travel_desk_name: lead.contact_name, travel_desk_phone: lead.phone,
    has_rate_card: 0, status: 1,
  });
  await lead.update({ status: "won", converted_client_id: client.id, updated_at: new Date() });
  await logLead(req, lead.id, "stage_change", `Converted to client "${client.name}" (#${client.id})`);
  return ok(res, { client, lead });
});

// ---------- state rate master ----------
router.get("/state-rates", async (req, res) => {
  let rows = await models.crm_state_rates.findAll({ where: sc(req, {}), order: [["state", "ASC"]] });
  // Auto-seed default state rate master from master tenant if this tenant has none yet
  if (!rows.length) {
    const masterRows = await models.crm_state_rates.findAll({ where: { tenant_id: 1 } });
    if (masterRows.length) {
      const clones = masterRows.map((r) => {
        const j = r.toJSON();
        delete j.id;
        return { ...j, tenant_id: req.tenantId, created_at: new Date(), updated_at: new Date() };
      });
      await models.crm_state_rates.bulkCreate(clones);
      rows = await models.crm_state_rates.findAll({ where: sc(req, {}), order: [["state", "ASC"]] });
    }
  }
  const states = {};
  for (const r of rows) {
    if (!states[r.state]) states[r.state] = { state: r.state, state_code: r.state_code, version_label: r.version_label, is_sample: r.is_sample, cells: [] };
    states[r.state].cells.push(r);
  }
  return ok(res, { states: Object.values(states), serviceLabels: SERVICE_LABEL });
});

// price lines from state rates for the quotation wizard
// body: { state, services:[keys], vehicle_classes:[names] } -> priced lines
router.post("/state-rates/get-rates", async (req, res) => {
  const { state, services = [], vehicle_classes = [] } = req.body || {};
  const rows = await models.crm_state_rates.findAll({ where: sc(req, { state }) });
  const lines = [];
  for (const svc of services) {
    for (const vc of vehicle_classes) {
      const cell = rows.find((r) => r.service === svc && r.vehicle_class === vc);
      if (!cell) continue;
      lines.push({
        state, service: svc, vehicle_class: vc,
        master_amount: cell.base, amount: cell.base,
        source_version_ref: `${cell.state_code}-${cell.version_label}`,
        detail: cellDetail(cell),
      });
    }
  }
  return ok(res, { lines });
});

function cellDetail(c) {
  if (c.service === "outstation") return `₹${c.base}/km · min ${c.min_km_per_day}km/day · driver ₹${c.driver} · night ₹${c.night}`;
  if (c.service === "airport") return `Flat ₹${c.base} · extra ₹${c.extra_km}/km`;
  return `₹${c.base} for ${c.incl_hr}h/${c.incl_km}km · extra ₹${c.extra_km}/km, ₹${c.extra_hr}/hr`;
}

// ---------- quotations ----------
router.get("/quotations", async (req, res) => {
  const quotes = await models.crm_quotations.findAll({
    where: sc(req, {}), order: [["id", "DESC"]], limit: 300,
    include: [{ model: models.crm_leads, attributes: ["company", "code"] }, { model: models.customers, attributes: ["name"] }],
  });
  return ok(res, { quotations: quotes });
});

router.get("/quotations/:id", async (req, res) => {
  const q = await models.crm_quotations.findOne({
    where: sc(req, { id: req.params.id }),
    include: [
      { model: models.crm_quotation_lines, separate: true, order: [["seq", "ASC"]] },
      { model: models.crm_leads, attributes: ["id", "company", "code"] },
      { model: models.customers, attributes: ["id", "name"] },
    ],
  });
  if (!q) return fail(res, 404, "Quotation not found");
  return ok(res, { quotation: q });
});

// create from the wizard: { lead_id?, client_id?, for_whom, lines:[{state,service,vehicle_class,amount,master_amount,source_version_ref,description,is_custom}], discount_pct?, discount_flat?, valid_until?, terms_text?, remarks? }
router.post("/quotations", async (req, res) => {
  const b = req.body || {};
  const lines = Array.isArray(b.lines) ? b.lines : [];
  if (!lines.length) return fail(res, 400, "At least one line is required");
  const subtotal = lines.reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);
  const discountAmount = b.discount_flat ? parseFloat(b.discount_flat)
    : b.discount_pct ? Math.round(subtotal * (parseFloat(b.discount_pct) / 100) * 100) / 100 : 0;
  const total = Math.max(0, subtotal - discountAmount);

  const count = await models.crm_quotations.count({ where: sc(req, {}) });
  const fy = "2026-27";
  const number = `PMPL/QTN/${fy}/${String(count + 1).padStart(4, "0")}`;

  const quote = await sequelize.transaction(async (t) => {
    const q = await models.crm_quotations.create({
      tenant_id: req.tenantId, number, revision_no: 0,
      lead_id: b.lead_id || null, client_id: b.client_id || null, for_whom: b.for_whom || null,
      status: "draft", valid_until: b.valid_until || null,
      discount_pct: b.discount_pct ? parseFloat(b.discount_pct) : null,
      discount_flat: b.discount_flat ? parseFloat(b.discount_flat) : null,
      subtotal, discount_amount: discountAmount, total,
      terms_text: b.terms_text || DEFAULT_TERMS, remarks: b.remarks || null,
      prepared_by: req.admin.name || req.admin.email,
    }, { transaction: t });
    await models.crm_quotation_lines.bulkCreate(lines.map((l, i) => ({
      tenant_id: req.tenantId, quotation_id: q.id, seq: i,
      state: l.state || null, service: l.service || null, vehicle_class: l.vehicle_class || null,
      description: l.description || null, is_custom: l.is_custom ? 1 : 0,
      master_amount: l.master_amount != null ? parseFloat(l.master_amount) : null,
      amount: parseFloat(l.amount) || 0,
      overridden: l.master_amount != null && parseFloat(l.amount) !== parseFloat(l.master_amount) ? 1 : 0,
      source_version_ref: l.source_version_ref || null,
    })), { transaction: t });
    // link to lead → move lead to "quoted"
    if (b.lead_id) {
      const lead = await models.crm_leads.findOne({ where: sc(req, { id: b.lead_id }), transaction: t });
      if (lead && !["won", "lost"].includes(lead.status)) await lead.update({ status: "quoted" }, { transaction: t });
    }
    return q;
  });
  if (b.lead_id) await logLead(req, b.lead_id, "quote_shared", `Quotation ${number} created (${lines.length} lines, ₹${total})`);
  return ok(res, { quotation: quote });
});

router.patch("/quotations/:id/status", async (req, res) => {
  const valid = ["draft", "sent", "negotiating", "accepted", "rejected", "expired"];
  const status = req.body?.status;
  if (!valid.includes(status)) return fail(res, 400, "Invalid status");
  const q = await models.crm_quotations.findOne({ where: sc(req, { id: req.params.id }) });
  if (!q) return fail(res, 404, "Quotation not found");
  await q.update({ status, accepted_at: status === "accepted" ? new Date() : q.accepted_at, updated_at: new Date() });
  return ok(res, { quotation: q });
});

// seed-rate-card (main-30): accepted quote → draft client rate card flag
router.post("/quotations/:id/seed-rate-card", async (req, res) => {
  const q = await models.crm_quotations.findOne({ where: sc(req, { id: req.params.id }) });
  if (!q) return fail(res, 404, "Quotation not found");
  if (q.status !== "accepted") return fail(res, 400, "Quotation must be accepted first");
  await q.update({ seeded_rate_card: 1, updated_at: new Date() });
  // mark the client's rate-card as on-file if this quote is for a client
  if (q.client_id) {
    await models.customers.update({ has_rate_card: 1 }, { where: sc(req, { id: q.client_id }) });
  }
  return ok(res, { message: `Draft rate card seeded from ${q.number}`, quotation: q });
});

// =====================================================================
// Calls & Visits (Mod 14) · Vendor Reconciliation (main-13) · Profit Analytics (main-14)
// =====================================================================

// ---------- calls & visits ----------
router.get("/calls-visits", async (req, res) => {
  const where = sc(req, {});
  if (req.query.date) where.scheduled_date = req.query.date;
  if (req.query.type && req.query.type !== "all") where.kind = req.query.type;
  const rows = await models.crm_calls_visits.findAll({
    where, order: [["scheduled_date", "ASC"], ["scheduled_time", "ASC"]], limit: 500,
    include: [{ model: models.crm_leads, attributes: ["code", "company"] }],
  });
  const todayStr = req.query.date;
  const counts = {
    planned: rows.filter((r) => r.status === "planned").length,
    done: rows.filter((r) => r.status === "done").length,
    calls: rows.filter((r) => r.kind === "call").length,
    visits: rows.filter((r) => r.kind === "visit").length,
  };
  return ok(res, { activities: rows, counts });
});

router.post("/calls-visits", async (req, res) => {
  const b = req.body || {};
  if (!b.scheduled_date) return fail(res, 400, "scheduled_date is required");
  const count = await models.crm_calls_visits.count({ where: sc(req, {}) });
  let company = b.company, contact = b.contact_name, phone = b.phone;
  if (b.lead_id) {
    const lead = await models.crm_leads.findOne({ where: sc(req, { id: b.lead_id }) });
    if (lead) { company = company || lead.company; contact = contact || lead.contact_name; phone = phone || lead.phone; }
  }
  const row = await models.crm_calls_visits.create({
    tenant_id: req.tenantId, code: "AC-" + String(count + 1).padStart(4, "0"),
    kind: b.kind || "call", lead_id: b.lead_id || null, client_id: b.client_id || null,
    company, contact_name: contact, phone,
    scheduled_date: b.scheduled_date, scheduled_time: b.scheduled_time || null,
    duration_min: b.duration_min || null, location: b.location || null,
    note: b.note || null, channel: b.channel || null, status: "planned",
    created_by: req.admin.name || req.admin.email,
  });
  return ok(res, { activity: row });
});

router.patch("/calls-visits/:id", async (req, res) => {
  const row = await models.crm_calls_visits.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Activity not found");
  const data = { updated_at: new Date() };
  for (const f of ["status", "outcome", "scheduled_date", "scheduled_time", "note"]) if (req.body?.[f] !== undefined) data[f] = req.body[f];
  await row.update(data);
  return ok(res, { activity: row });
});

// ---------- vendor reconciliation ----------
router.get("/vendor-recon", async (req, res) => {
  const rows = await models.vendor_recons.findAll({ where: sc(req, {}), order: [["id", "ASC"]], limit: 300 });
  const kpis = {
    received: rows.reduce((s, r) => s + (r.received || 0), 0),
    payoutDue: rows.reduce((s, r) => s + Math.max(0, (r.due || 0) - (r.paid || 0)), 0),
    matched: rows.filter((r) => r.status === "matched").length,
    disputed: rows.filter((r) => r.status === "disputed").length,
    unmatched: rows.filter((r) => ["unmatched", "awaiting_receipt"].includes(r.status)).length,
  };
  return ok(res, { recons: rows, kpis });
});

// record a vendor payout on a recon row → paid, and matched if received>=due
router.post("/vendor-recon/:id/payout", async (req, res) => {
  const row = await models.vendor_recons.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Recon row not found");
  const amount = parseFloat(req.body?.amount);
  if (!Number.isFinite(amount) || amount <= 0) return fail(res, 400, "amount is required");
  const paid = (row.paid || 0) + amount;
  const count = await models.vendor_recons.count({ where: sc(req, {}) });
  const payRef = req.body?.payout_ref || ("PAY-" + (4400 + count + Math.round(amount) % 1000));
  const status = paid >= row.due && row.received >= row.due ? "matched" : row.received > 0 ? "unmatched" : "awaiting_receipt";
  await row.update({ paid, payout_ref: payRef, status: row.status === "disputed" ? "disputed" : status, updated_at: new Date() });
  // Tell the vendor their money moved, with the UTR they will be asked for.
  await notify.emit(req, "corp.vendor_payment_made", {
    entity: { type: "vendor_recon", id: row.id },
    hints: { vendor_id: row.vendor_id },
    vars: {
      vendor_name: row.vendor_name || "", amount: money(amount),
      utr: payRef, paid_on: new Date().toISOString().slice(0, 10),
      period: row.period || "",
    },
  });
  return ok(res, { recon: row });
});

router.post("/vendor-recon/:id/dispute", async (req, res) => {
  const row = await models.vendor_recons.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Recon row not found");
  const resolve = req.body?.resolve === true;
  await row.update({
    status: resolve ? "matched" : "disputed",
    dispute_note: req.body?.dispute_note ?? row.dispute_note,
    resolved_at: resolve ? new Date() : null,
    updated_at: new Date(),
  });
  return ok(res, { recon: row });
});

// ---------- profit analytics ----------
router.get("/profit-analytics", async (req, res) => {
  // Filterable: duty-date window, one client, one service. Archived trips are
  // excluded like everywhere else: parked dummy data must not move a margin.
  const where = scLive(req, { status: { [Op.ne]: "cancelled" } });
  if (req.query.client_id) where.client_id = req.query.client_id;
  if (req.query.service) where.service_type = req.query.service;
  if (req.query.from || req.query.to) {
    where.trip_date = {};
    if (req.query.from) where.trip_date[Op.gte] = req.query.from;
    if (req.query.to) where.trip_date[Op.lte] = req.query.to;
  }
  const trips = await models.corporate_trips.findAll({
    where,
    // marginOf reads the actual payout (vendor_paid) and any override, so profit
    // matches the Margin Register and the booking list: one source of truth.
    attributes: ["client_id", "client_billing", "final_client_billing", "vendor_cost", "vendor_paid", "est_vendor_cost", "margin_override"],
    include: [{ model: models.customers, attributes: ["name"] }],
  });
  const byClient = {};
  for (const t of trips) {
    const key = t.client_id;
    if (!byClient[key]) byClient[key] = { client_id: key, client_name: t.customer?.name || "-", billed: 0, vendorCost: 0, grossProfitRaw: 0, trips: 0 };
    const m = marginOf(t);
    byClient[key].billed += m.final_billing;
    byClient[key].vendorCost += m.actual_cost;
    byClient[key].grossProfitRaw += m.final_margin; // honours the override
    byClient[key].trips += 1;
  }
  const clients = Object.values(byClient).map((c) => ({
    client_id: c.client_id, client_name: c.client_name, billed: c.billed, vendorCost: c.vendorCost, trips: c.trips,
    grossProfit: c.grossProfitRaw, // final margin, override-aware
    marginPct: c.billed ? Math.round((c.grossProfitRaw / c.billed) * 1000) / 10 : 0,
  })).sort((a, b) => b.grossProfit - a.grossProfit);

  const totals = clients.reduce((s, c) => ({ billed: s.billed + c.billed, vendorCost: s.vendorCost + c.vendorCost, grossProfit: s.grossProfit + c.grossProfit }), { billed: 0, vendorCost: 0, grossProfit: 0 });
  totals.blendedMargin = totals.billed ? Math.round((totals.grossProfit / totals.billed) * 1000) / 10 : 0;

  return ok(res, { clients, totals });
});

/* ═══════════════ 194C-payable: TDS we deducted from vendors ═══════════════
 * The debit-side mirror of the on-us TDS register: what we WITHHELD from cab
 * vendors (194C) or salary (192) and must remit by the 7th of the next month.
 * Withheld comes off the bills (whole-bill TDS) and part-payments (per-part TDS);
 * remitted comes off the challans; the difference is the outstanding liability.
 */
router.get("/tds-payable", async (req, res) => {
  const bills = await models.corporate_vendor_bills.findAll({ where: sc(req, {}) });
  const parts = await models.corporate_vendor_payments.findAll({ where: sc(req, {}) });
  const challans = await models.corporate_tds_challans.findAll({ where: sc(req, {}), order: [["paid_date", "DESC"], ["id", "DESC"]] });

  const partsByBill = {};
  parts.forEach((p) => { (partsByBill[p.vendor_bill_id] ||= []).push(p); });
  const mo = (d) => (d ? String(d).slice(0, 7) : null);

  // one "withholding line" per source of deducted TDS
  const lines = [];
  for (const b of bills) {
    const bp = (partsByBill[b.id] || []).slice().sort((a, z) => String(a.pay_date || "").localeCompare(String(z.pay_date || "")));
    const section = b.tds_section || (b.pay_type === "salary" ? "192" : "194C");
    if (b.tds_mode === "part") {
      for (const p of bp) {
        if ((p.tds_amount || 0) > 0) lines.push({ month: mo(p.pay_date), section, vendor: b.vendor_name, bill_no: b.bill_no, amount: p.tds_amount, date: p.pay_date, deducted: true });
      }
    } else if ((b.tds_amount || 0) > 0) {
      // whole-bill TDS is deducted when we first pay; unpaid = accrued (flagged)
      const firstPay = bp.find((p) => p.pay_date)?.pay_date || b.paid_at;
      const dt = firstPay ? String(firstPay).slice(0, 10) : (b.period_to || (b.created_at && String(b.created_at).slice(0, 10)) || null);
      lines.push({ month: mo(dt), section, vendor: b.vendor_name, bill_no: b.bill_no, amount: b.tds_amount, date: dt, deducted: bp.length > 0 });
    }
  }

  const groups = {};
  for (const l of lines) {
    const k = `${l.month}|${l.section}`;
    (groups[k] ||= { month: l.month, section: l.section, tds: 0, lines: [] });
    groups[k].tds += l.amount; groups[k].lines.push(l);
  }
  const remitBy = {};
  challans.forEach((c) => { const k = `${c.period_month}|${c.section}`; remitBy[k] = (remitBy[k] || 0) + (c.amount || 0); });

  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const periods = Object.values(groups).map((g) => {
    const withheld = r2(g.tds);
    const remitted = r2(remitBy[`${g.month}|${g.section}`] || 0);
    let due = null;
    if (g.month) { const [y, m] = g.month.split("-").map(Number); due = new Date(Date.UTC(y, m, 7)).toISOString().slice(0, 10); }
    const outstanding = r2(withheld - remitted);
    return {
      month: g.month, section: g.section, withheld, remitted, outstanding, due_date: due,
      status: remitted >= withheld - 1 ? "paid" : remitted > 0 ? "part" : "unpaid",
      accrued_only: g.lines.every((l) => !l.deducted),
      lines: g.lines.sort((a, z) => String(a.date || "").localeCompare(String(z.date || ""))),
    };
  }).sort((a, z) => String(z.month || "").localeCompare(String(a.month || "")));

  const totals = periods.reduce((s, p) => ({ withheld: r2(s.withheld + p.withheld), remitted: r2(s.remitted + p.remitted), outstanding: r2(s.outstanding + p.outstanding) }), { withheld: 0, remitted: 0, outstanding: 0 });
  return ok(res, { periods, challans: challans.map((c) => c.toJSON()), totals });
});

/** Record a challan: TDS of one month/section remitted to the government. */
router.post("/tds-payable/remit", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const b = req.body || {};
  const month = String(b.period_month || "").slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, 400, "period_month (YYYY-MM) is required");
  if (!b.section) return fail(res, 400, "section is required");
  const amount = parseFloat(b.amount);
  if (!(amount > 0)) return fail(res, 400, "amount is required");
  const c = await models.corporate_tds_challans.create({
    tenant_id: req.tenantId, period_month: month, section: b.section, amount,
    challan_no: b.challan_no || null, bsr_code: b.bsr_code || null,
    paid_date: b.paid_date || new Date().toISOString().slice(0, 10),
    note: b.note || null, created_by: req.admin?.name || null,
  });
  return ok(res, { challan: c });
});

/** Undo a challan entry. */
router.delete("/tds-payable/remit/:id", async (req, res) => {
  const c = await models.corporate_tds_challans.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Challan not found");
  await c.destroy();
  return ok(res, { removed: true });
});

module.exports = router;
