"use strict";
/**
 * THE CLIENT PORTAL API: /client/v1
 *
 * What Patel Infra's travel desk sees when they log in: their own trips, the
 * duty slip behind every kilometre they are billed for, their invoices, their
 * rate card. Nothing of any other customer, and nothing of the fleet's side
 * (payouts, margins, vendors): a portal that leaks the fleet's buy price to
 * its client has ended the negotiation before it starts.
 *
 * TWO WALLS, BOTH AT THE BOTTOM:
 *
 *   1. Its own door. Tokens minted here carry aud:"client" and a client-user
 *      id: an admin token is refused here and a client token is refused on
 *      /admin/v1, because neither carries the field the other's middleware
 *      requires. The role is re-read from the DB per request, so disabling a
 *      user locks them out NOW, not at token expiry.
 *
 *   2. cc(req, where) folds tenant_id AND customer_id into every query, the
 *      same way sc() folds tenant_id on the admin side. No route trusts a
 *      client_id from the request body: ever.
 */
const express = require("express");
const { Op } = require("sequelize");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { models } = require("../db");
const billing = require("../services/billing");
const tripDocs = require("../services/trip-docs");
const invoiceDoc = require("../services/invoice-doc");
const invoiceNo = require("../services/invoice-no");
const geocode = require("../services/geocode");
const branding = require("../services/branding");
const tenantConfig = require("../services/tenant-config");
// QA-2026-11: shared trip rules, the console's lockout, the console's
// suspension check, and email OTP for password reset
const rules = require("../services/corp-trip-rules");
const loginGuard = require("../services/login-guard");
const clientOtp = require("../services/corp-client-otp");
const notify = require("../services/notify");
const { httpError } = require("../lib/async-errors");

const router = express.Router();

/**
 * QA-2026-11: the same suspension wall the console uses (routes/admin.js
 * tenantStatus, cached per tenant, fails open). A suspended or cancelled
 * company's clients are refused at sign-in and on every request.
 */
const CLIENT_BLOCKED = {
  suspended: "This portal is paused by your transport provider's account. Please contact them for access.",
  cancelled: "This portal has been closed by your transport provider. Please contact them if this is a mistake.",
};
async function tenantBlocked(tenantId) {
  try {
    const status = await require("./admin").tenantStatus(tenantId);
    return status === "suspended" || status === "cancelled" ? { status, message: CLIENT_BLOCKED[status] } : null;
  } catch { return null; }
}
/** The lockout key: client sign-ins are counted apart from console sign-ins. */
const clientKey = (email) => `client:${loginGuard.emailKey(email)}`;

/** The company that runs this account (name, logo, contact). Never throws: branding must not break sign-in. */
const operatorOf = (tenantId) => tenantConfig.operatorBrand(tenantId).catch(() => null);
const SECRET = process.env.JWT_SECRET || "dev-secret-change-me";

const ok = (res, extra = {}) => res.json({ ok: true, ...extra });
const fail = (res, status, message) => res.status(status).json({ ok: false, message });

/** Roles, weakest to strongest. A route states the minimum it needs. */
const ROLE_RANK = { viewer: 0, finance: 1, desk: 2, admin: 3 };
const atLeast = (role) => (req, res, next) =>
  ROLE_RANK[req.client.role] >= ROLE_RANK[role] ? next() : fail(res, 403, "Your role does not allow this");

/* ------------------------------------------------------------------ auth --- */
/**
 * Step 0: the brand of the address. The first screen shows the company that
 * owns this host (tenant_settings primary_domain or domains, for example a
 * future client.pulpitcabs.com), or ZeniaFleets on client.zeniafleets.com.
 * The portal sends ?host=location.hostname. Public data only.
 */
router.get("/branding", async (req, res) => {
  try {
    const qHost = typeof req.query.host === "string" ? req.query.host.slice(0, 253) : "";
    const tid = await tenantConfig.tenantByHost(qHost || req.headers.host);
    res.set("Cache-Control", "no-store");
    return ok(res, { branding: await tenantConfig.publicBranding(tid) });
  } catch (e) { return fail(res, 500, e.message); }
});

/**
 * Step 1 of the branded login: "whose portal is this email on?"
 *
 * PUBLIC BY DESIGN: it answers before a password, so it can only ever return
 * branding (company name + logo), never data. The enumeration trade-off is the
 * same one Microsoft/Slack sign-ins make, and it is rate-limited per IP so it
 * cannot be used as a harvesting loop.
 */
const IDENT_WINDOW_MS = 10 * 60 * 1000;
const IDENT_MAX = 30;
const identHits = new Map(); // ip -> {n, t0}
router.post("/auth/identify", async (req, res) => {
  const ip = String(req.headers["x-real-ip"] || req.ip || "?");
  const hit = identHits.get(ip);
  const now = Date.now();
  if (!hit || now - hit.t0 > IDENT_WINDOW_MS) identHits.set(ip, { n: 1, t0: now });
  else if (++hit.n > IDENT_MAX) return fail(res, 429, "Too many attempts: try again in a few minutes");
  if (identHits.size > 5000) identHits.clear(); // bounded memory, worst case a fresh window

  const email = String((req.body || {}).email || "").trim().toLowerCase();
  if (!email) return fail(res, 400, "Enter your email");
  const user = await models.client_users.findOne({ where: { email, status: 1 } });
  const customer = user ? await models.customers.findByPk(user.customer_id) : null;
  if (!user || !customer || customer.status !== 1) return ok(res, { found: false });
  return ok(res, {
    found: true,
    company: customer.name,
    logo: branding.logoDataUri(customer.portal_logo),
    operator: await operatorOf(user.tenant_id),
  });
});

router.post("/auth/login", async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== "string" || !email.trim() || typeof password !== "string") return fail(res, 400, "Enter your email and password");
  // QA-2026-11: LOGIN_MAX_FAILS wrong passwords lock this login for the window,
  // the same rule (and the same table) as the console door
  const key = clientKey(email);
  const fails = await loginGuard.recentFails(key).catch(() => 0);
  const user = await models.client_users.findOne({ where: { email: String(email || "").trim().toLowerCase(), status: 1 } });
  if (fails >= loginGuard.LOGIN_MAX_FAILS) {
    await loginGuard.log(key, req, { ok: false, reason: "locked", tenantId: user?.tenant_id ?? null, door: "client" });
    return fail(res, 429, `Too many wrong passwords. This login is locked for ${loginGuard.LOGIN_WINDOW_MS / 60000} minutes: try again later or reset your password.`);
  }
  if (!user || !bcrypt.compareSync(String(password || ""), user.password_hash)) {
    await loginGuard.log(key, req, { ok: false, reason: user ? "bad_password" : "unknown_email", tenantId: user?.tenant_id ?? null, door: "client" });
    if (user && fails + 1 >= loginGuard.LOGIN_MAX_FAILS) await loginGuard.alertLocked(user.tenant_id, key, req);
    return fail(res, 401, "Invalid email or password");
  }
  const customer = await models.customers.findByPk(user.customer_id);
  if (!customer) return fail(res, 401, "This account's company is no longer active");
  const blocked = await tenantBlocked(user.tenant_id);
  if (blocked) {
    await loginGuard.log(key, req, { ok: false, reason: `tenant_${blocked.status}`, tenantId: user.tenant_id, door: "client" });
    return res.status(403).json({ ok: false, code: `TENANT_${blocked.status.toUpperCase()}`, message: blocked.message });
  }
  await loginGuard.log(key, req, { ok: true, reason: "ok", tenantId: user.tenant_id, door: "client" });

  await user.update({ last_login_at: new Date() });
  const token = jwt.sign(
    { aud: "client", cuid: user.id, cid: user.customer_id, tid: user.tenant_id },
    SECRET,
    { expiresIn: "12h" }
  );
  return ok(res, {
    token,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
    company: { id: customer.id, name: customer.name, gstin: customer.gstin, state: customer.state, contract_status: customer.contract_status, logo: branding.logoDataUri(customer.portal_logo) },
    operator: await operatorOf(user.tenant_id),
  });
});

/**
 * QA-2026-11: forgot password, by a 6-digit code to the login's email (the
 * rider-otp pattern: hashed, 10 minutes, 5 tries). The answer never says
 * whether the email exists. Without an email provider the code cannot arrive,
 * and the fleet's desk can still set a password from Corporate > Clients.
 */
const RESET_WINDOW_MS = 15 * 60 * 1000;
const RESET_MAX = 5;
const resetHits = new Map(); // ip -> {n, t0}
function resetLimited(req) {
  const ip = String(req.headers["x-real-ip"] || req.ip || "?");
  const now = Date.now();
  const h = resetHits.get(ip);
  if (resetHits.size > 5000) resetHits.clear();
  if (!h || now - h.t0 > RESET_WINDOW_MS) { resetHits.set(ip, { n: 1, t0: now }); return false; }
  return ++h.n > RESET_MAX * 3;
}
router.post("/auth/forgot", async (req, res) => {
  if (resetLimited(req)) return fail(res, 429, "Too many attempts: try again in a few minutes");
  const email = String((req.body || {}).email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res, 400, "Enter your email");
  const generic = { sent: true, message: "If this email has portal access, a 6-digit code is on its way. It works for 10 minutes." };
  const user = await models.client_users.findOne({ where: { email, status: 1 } });
  if (!user) return ok(res, generic);
  if (await tenantBlocked(user.tenant_id)) return ok(res, generic);
  const code = await clientOtp.issue(user.tenant_id, email, user.id);
  await clientOtp.send(user, code).catch((e) => console.warn("[client] reset email failed:", e.message));
  return ok(res, generic);
});
router.post("/auth/reset", async (req, res) => {
  if (resetLimited(req)) return fail(res, 429, "Too many attempts: try again in a few minutes");
  const b = req.body || {};
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!email || !b.code) return fail(res, 400, "Enter the email and the code you received");
  if (password.length < 8) return fail(res, 400, "Password must be at least 8 characters");
  const user = await models.client_users.findOne({ where: { email, status: 1 } });
  if (!user) return fail(res, 400, "That code is not right");
  const check = await clientOtp.check(user.tenant_id, email, b.code);
  if (!check.ok) return fail(res, 400, check.why);
  await user.update({ password_hash: bcrypt.hashSync(password, 10), updated_at: new Date() });
  // a successful reset clears the lockout
  await loginGuard.log(clientKey(email), req, { ok: false, reason: "unlocked", tenantId: user.tenant_id, door: "client" });
  return ok(res, { reset: true });
});

/* ------------------------------------------------------------ the walls --- */
router.use(async (req, res, next) => {
  const h = String(req.headers.authorization || "");
  const raw = h.startsWith("Bearer ") ? h.slice(7) : null;
  if (!raw) return fail(res, 401, "Sign in to continue");
  let decoded;
  try { decoded = jwt.verify(raw, SECRET); } catch { return fail(res, 401, "Session expired: sign in again"); }
  // an admin token has no aud:"client" and no cuid: it stops here
  if (decoded.aud !== "client" || !decoded.cuid) return fail(res, 401, "This sign-in does not work on the client portal");

  const user = await models.client_users.findByPk(decoded.cuid);
  if (!user || user.status !== 1) return fail(res, 401, "This account has been disabled");
  // QA-2026-11: with host routing on, a token only works on its own company's host
  if (process.env.TENANCY_ROUTING === "on" && req.tenant && Number(req.tenant.id) > 0
      && Number(decoded.tid || user.tenant_id) !== Number(req.tenant.id))
    return fail(res, 401, "This sign-in belongs to another company's portal");
  if (Number(decoded.tid) && Number(decoded.tid) !== Number(user.tenant_id)) return fail(res, 401, "Session expired: sign in again");
  const blocked = await tenantBlocked(user.tenant_id);
  if (blocked) return res.status(403).json({ ok: false, code: `TENANT_${blocked.status.toUpperCase()}`, message: blocked.message });
  req.client = { id: user.id, name: user.name, email: user.email, role: user.role, customer_id: user.customer_id, tenant_id: user.tenant_id };
  next();
});

/** Every query goes through this. There is no unscoped read in this file. */
const cc = (req, where = {}) => ({ ...where, tenant_id: req.client.tenant_id, client_id: req.client.customer_id });
const ccCustomer = (req, where = {}) => ({ ...where, tenant_id: req.client.tenant_id, customer_id: req.client.customer_id });

/* -------------------------------------------------------------------- me --- */
router.get("/me", async (req, res) => {
  const customer = await models.customers.findByPk(req.client.customer_id);
  return ok(res, {
    user: { name: req.client.name, email: req.client.email, role: req.client.role },
    company: customer ? { id: customer.id, name: customer.name, gstin: customer.gstin, state: customer.state, contract_status: customer.contract_status, has_rate_card: customer.has_rate_card, logo: branding.logoDataUri(customer.portal_logo) } : null,
    operator: await operatorOf(req.client.tenant_id),
  });
});

/* --------------------------------------------------------------- helpers --- */
const STAGE_LABEL = {
  assign_pending: "Awaiting confirmation", assigned: "Confirmed", on_trip: "On trip",
  awaiting_slip: "Awaiting slip", completed: "Completed", billed: "Billed", settled: "Settled", cancelled: "Cancelled",
};

/**
 * The client's view of a trip. Built by PICKING fields, never by spreading the
 * row: corporate_trips carries vendor_cost, payout_*, margin, the fleet's buy
 * price. An allowlist survives new columns; a blocklist leaks the next one.
 */
function tripView(t) {
  return {
    id: t.id, trip_code: t.trip_code, status: t.status, status_label: STAGE_LABEL[t.status] || t.status,
    guest_name: t.guest_name, guest_phone: t.guest_phone,
    booker_name: t.booker_name,
    service_type: t.service_type, rental_package: t.rental_package, vehicle_class: t.vehicle_class,
    pickup_address: t.pickup_address, drop_address: t.drop_address, state: t.state,
    trip_date: t.trip_date, trip_time: t.trip_time, trip_end_date: t.trip_end_date, trip_end_time: t.trip_end_time,
    driver_name: t.driver_name, driver_phone: t.driver_phone, vehicle_label: t.vehicle_label,
    started_at: t.started_at, ended_at: t.ended_at,
    start_km: t.start_km, end_km: t.end_km, distance_km: t.distance_km, est_distance_km: t.est_distance_km,
    toll: t.toll, parking: t.parking, other_charges: t.other_charges,
    client_billing: t.client_billing, final_client_billing: t.final_client_billing, gst_pct: t.gst_pct,
    bill_no: t.bill_no, billed_at: t.billed_at,
    guest_rating: t.guest_rating, slip_signed_by: t.slip_signed_by, slip_submitted_at: t.slip_submitted_at,
    start_address: t.start_address, end_address: t.end_address,
    cost_centre: t.cost_centre,
    booked_at: t.created_at,
  };
}

async function clientTrip(req, id) {
  return models.corporate_trips.findOne({ where: cc(req, { id }) });
}

/* ------------------------------------------------------------- dashboard --- */
router.get("/dashboard", async (req, res) => {
  const trips = await models.corporate_trips.findAll({ where: cc(req), order: [["id", "DESC"]] });
  const now = new Date();
  const cycleStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const inCycle = trips.filter((t) => t.billed_at && new Date(t.billed_at) >= cycleStart);
  const live = trips.filter((t) => ["assigned", "on_trip", "awaiting_slip"].includes(t.status));
  const upcoming = trips.filter((t) => t.status === "assign_pending");
  const billedUnsettled = trips.filter((t) => t.status === "billed");
  const money = (rows) => rows.reduce((s, t) => {
    const base = Number(t.final_client_billing || 0);
    return s + base + Math.round(base * (Number(t.gst_pct ?? 5) / 100));
  }, 0);

  // QA-2026-11: what is owed comes from the tax invoices, never from per-trip proformas
  void billedUnsettled;
  const docs = await clientDocuments(req);
  const owed = docs.filter((r) => (r.doc_type === "tax_invoice" || r.doc_type === "bill_of_supply") && r.balance > 0);
  return ok(res, {
    spend_cycle: money(inCycle),
    cycle_trips: inCycle.length,
    cycle_km: inCycle.reduce((s, t) => s + Number(t.distance_km || 0), 0),
    active: live.length,
    pending: upcoming.length,
    outstanding: Math.round(owed.reduce((s, r) => s + r.balance, 0) * 100) / 100,
    outstanding_bills: owed.map((r) => r.invoice_no),
    recent: trips.slice(0, 6).map(tripView),
  });
});

/* ----------------------------------------------------------------- trips --- */
router.get("/trips", async (req, res) => {
  const where = cc(req);
  if (req.query.status && STAGE_LABEL[req.query.status]) where.status = req.query.status;
  const trips = await models.corporate_trips.findAll({ where, order: [["id", "DESC"]], limit: 200 });
  return ok(res, { trips: trips.map(tripView) });
});

router.get("/trips/:id", async (req, res) => {
  const trip = await clientTrip(req, req.params.id);
  if (!trip) return fail(res, 404, "Trip not found");
  const media = await models.trip_slip_media.findAll({
    where: { tenant_id: req.client.tenant_id, trip_id: trip.id }, order: [["id", "ASC"]],
  });
  // the notification log doubles as the trip's timeline
  const events = await models.trip_notifications.findAll({
    where: { tenant_id: req.client.tenant_id, trip_id: trip.id }, order: [["id", "ASC"]],
  }).catch(() => []);
  return ok(res, {
    trip: tripView(trip),
    media: media.map((m) => ({ kind: m.kind, label: m.label, captured_at: m.captured_at, data_url: m.data_url })),
    timeline: events.map((e) => ({ title: e.event || e.channel, at: e.created_at })),
  });
});

/** The signed duty slip, as the same PDF the fleet prints. */
router.get("/trips/:id/duty-slip.pdf", async (req, res) => {
  const trip = await clientTrip(req, req.params.id);
  if (!trip) return fail(res, 404, "Trip not found");
  const [customer, tenant, media] = await Promise.all([
    models.customers.findByPk(req.client.customer_id),
    models.tenants.findByPk(req.client.tenant_id),
    models.trip_slip_media.findAll({ where: { tenant_id: req.client.tenant_id, trip_id: trip.id }, order: [["id", "ASC"]] }),
  ]);
  const cells = await models.corporate_rate_cards.findAll({ where: cc(req) });
  const quote = billing.quoteTrip(cells, rules.tripQuoteInput(trip, {
    toll: trip.toll, parking: trip.parking, other_charges: trip.other_charges,
  }));
  const locations = {
    start: trip.start_address ? { address: trip.start_address } : geocode.mapLinks(trip.start_lat, trip.start_lng),
    end: trip.end_address ? { address: trip.end_address } : geocode.mapLinks(trip.end_lat, trip.end_lng),
  };
  const buf = tripDocs.dutySlip({
    trip, client: customer, tenant: tenant ? tenant.toJSON() : null,
    media: media.map((m) => ({ kind: m.kind, data_url: m.data_url, label: m.label, captured_at: m.captured_at })),
    quote, locations,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${trip.bill_no || trip.trip_code}-duty-slip.pdf"`);
  return res.end(buf);
});

/** The tax invoice cum duty slip: only once the trip is actually billed. */
router.get("/trips/:id/invoice.pdf", async (req, res) => {
  const trip = await clientTrip(req, req.params.id);
  if (!trip) return fail(res, 404, "Trip not found");
  if (!trip.bill_no) return fail(res, 400, "This trip has not been invoiced yet");
  const [customer, tenant, media] = await Promise.all([
    models.customers.findByPk(req.client.customer_id),
    models.tenants.findByPk(req.client.tenant_id),
    models.trip_slip_media.findAll({ where: { tenant_id: req.client.tenant_id, trip_id: trip.id }, order: [["id", "ASC"]] }),
  ]);
  const km = trip.distance_km ?? trip.est_distance_km ?? 0;
  // Only actuals actually in the billed total may be carved out / itemised: a
  // charge struck at billing for a missing receipt (snapshot dropped_charges) is
  // not part of final_client_billing. Subtracting it understated the ride line
  // and reprinted a struck toll. (Mirror of the admin invoice.pdf fix.)
  let snap = null;
  try { snap = trip.pricing_snapshot ? JSON.parse(trip.pricing_snapshot) : null; } catch { snap = null; }
  const dropped = new Set((snap?.dropped_charges || []).map((d) => String(d.label || "").toLowerCase()));
  const charged = (label, key) => (dropped.has(label) ? 0 : (Number(trip[key]) || 0));
  const chToll = charged("toll", "toll");
  const chParking = charged("parking", "parking");
  const chOther = charged("other charges", "other_charges");
  const base = (trip.final_client_billing || 0) - chToll - chParking - chOther;
  const hsn = tenant?.hsn_sac || "996423";
  const SERVICE_LINE = { airport: "Only pick & Drop", rental: "Local / Rental usage", outstation: "Outstation duty" };
  const lines = [{
    title: `Vehicle : ${trip.vehicle_class || "-"}`,
    mode: [SERVICE_LINE[String(trip.service_type || "").toLowerCase()] || trip.service_type, trip.rental_package].filter(Boolean).join(" · "),
    route: `${trip.pickup_address || "-"} to ${trip.drop_address || "-"} = ${km}Km.`,
    hsn, qty: "1.00", rate: base, amount: base,
  }];
  [["Toll (actuals)", chToll], ["Parking (actuals)", chParking], ["Other charges", chOther]]
    .forEach(([label, amt]) => { if (amt) lines.push({ title: label, hsn, qty: "1.00", rate: amt, amount: amt }); });
  const taxable = lines.reduce((s, l) => s + Number(l.amount || 0), 0);
  // QA-2026-11: GST on the fare only, the same rule as the bill (reimbursed
  // toll / parking carry none unless the company taxes them); RCM carries none
  const gr = { toll: !!tenant?.gst_on_toll, parking: !!tenant?.gst_on_parking, other: tenant?.gst_on_other != null ? !!tenant.gst_on_other : true };
  const gstBase = customer?.rcm ? 0 : Math.max(0, taxable - (gr.toll ? 0 : chToll) - (gr.parking ? 0 : chParking) - (gr.other ? 0 : chOther));
  const split = invoiceNo.gstSplit({
    taxable: gstBase, pct: trip.gst_pct ?? tenant?.gst_pct ?? 5,
    supplierState: tenant?.state, placeOfSupply: customer?.state || trip.state,
  });
  const total = Math.round((taxable + split.tax_total) * 100) / 100;
  const buf = invoiceDoc.invoiceCumDutySlip({
    tenant: tenant ? tenant.toJSON() : { name: "Zenia Fleets" },
    client: customer ? customer.toJSON() : null,
    trip: trip.toJSON(), lines,
    tax: { taxable, rows: split.rows, total, balance_due: Math.max(0, Math.round((total - (trip.client_received || 0)) * 100) / 100) },
    media: media.map((m) => ({ kind: m.kind, data_url: m.data_url, label: m.label, captured_at: m.captured_at })),
    locations: {
      start: trip.start_address ? { address: trip.start_address } : null,
      end: trip.end_address ? { address: trip.end_address } : null,
    },
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${trip.bill_no}-invoice.pdf"`);
  return res.end(buf);
});

/** Rating a completed trip: the one write a viewer is denied and a desk has. */
router.post("/trips/:id/rating", atLeast("desk"), async (req, res) => {
  const trip = await clientTrip(req, req.params.id);
  if (!trip) return fail(res, 404, "Trip not found");
  if (!["completed", "billed", "settled"].includes(trip.status)) {
    return fail(res, 400, "Rate the trip once it has completed");
  }
  const stars = parseInt(req.body?.rating, 10);
  if (!(stars >= 1 && stars <= 5)) return fail(res, 400, "Rating is 1 to 5 stars");
  await trip.update({
    guest_rating: stars,
    guest_feedback: String(req.body?.feedback || trip.guest_feedback || "").slice(0, 500),
    updated_at: new Date(),
  });
  return ok(res, { rating: stars });
});

/* ---------------------------------------------------------- book a cab ----- */
/**
 * A booking raised from the portal lands in the SAME pipeline the ops desk
 * already works: status assign_pending, flagged as portal-raised. The portal
 * never allots a driver: allotment is the fleet's decision, and the fake
 * "direct booking confirmed instantly" of the design would promise a cab that
 * nobody has assigned yet. Direct vs request differ only in the note.
 */
router.post("/bookings", atLeast("desk"), async (req, res) => {
  const b = req.body || {};
  if (!b.pickup_address || !b.trip_date) return fail(res, 400, "Pickup and date are required");
  // QA-2026-11: the desk's rules: a known service, a real date that is not in
  // the past, an end on or after the start, a 10-digit guest mobile, km a number
  const svc = rules.cleanServiceType(b.service_type || "airport");
  if (svc.error) return fail(res, 400, svc.error);
  const dates = rules.checkTripDates(b, { allowPast: false, required: true });
  if (dates.error) return fail(res, 400, dates.error.replace(" Tick Backdated entry if this trip already happened.", " Pick today or a later date."));
  let guestPhone = null;
  if (b.guest_phone != null && String(b.guest_phone).trim() !== "") {
    guestPhone = String(b.guest_phone).replace(/[\s-]/g, "").replace(/^(\+91|0)/, "");
    if (!/^[6-9]\d{9}$/.test(guestPhone)) return fail(res, 400, "Guest mobile must be a 10-digit number");
  }
  const estKm = rules.cleanKm(b.est_distance_km, "Estimated distance");
  if (estKm.error) return fail(res, 400, estKm.error);
  for (const k of ["guest_name", "drop_address", "pickup_address", "notes"]) if (b[k] != null) b[k] = String(b[k]).slice(0, 250);
  let costCentre = null;
  if (b.cost_centre) {
    const centre = await models.client_cost_centres.findOne({
      where: ccCustomer(req, { name: String(b.cost_centre), status: 1 }),
    });
    if (!centre) return fail(res, 400, "Unknown cost centre: pick one from your list");
    costCentre = centre.name;
  }
  const cells = await models.corporate_rate_cards.findAll({ where: cc(req) });
  // the same quote input the desk uses (package, dates)
  const draft = {
    service_type: svc.value, vehicle_class: b.vehicle_class, state: b.state, rental_package: b.rental_package || null,
    est_distance_km: estKm.value || 0, trip_date: dates.trip_date, trip_end_date: dates.trip_end_date || dates.trip_date,
  };
  const quote = billing.quoteTrip(cells, rules.tripQuoteInput(draft, {}));
  const tenant = await models.tenants.findByPk(req.client.tenant_id, { attributes: ["gst_pct"] });
  const trip = await models.corporate_trips.create({
    tenant_id: req.client.tenant_id, client_id: req.client.customer_id,
    // QA-2026-11: the desk's TRP series, never a random 4-digit code
    trip_code: await rules.nextTripCode(req.client.tenant_id),
    guest_name: b.guest_name || null, guest_phone: guestPhone,
    booker_name: req.client.name, booker_email: req.client.email,
    service_type: svc.value, rental_package: b.rental_package || null,
    vehicle_class: b.vehicle_class || null, state: b.state || null,
    pickup_address: b.pickup_address, drop_address: b.drop_address || null,
    trip_date: dates.trip_date, trip_time: b.trip_time || null,
    trip_end_date: dates.trip_end_date || dates.trip_date, trip_end_time: b.trip_end_time || null,
    est_distance_km: estKm.value || null,
    cost_centre: costCentre,
    booked_at: new Date(), gst_pct: tenant?.gst_pct ?? 5,
    rate_card_id: quote.cell?.id || null,
    pricing_snapshot: JSON.stringify({ phase: "booking", source: "portal", input: {}, ...quote }),
    // QA-2026-11: no rate card yet is not an error: the estimate is pending
    // (client_billing is NOT NULL, so 0 until the desk prices it)
    client_billing: quote.matched ? quote.total : 0,
    notes: [b.mode === "direct" ? "Portal · direct booking" : "Portal · booking request", b.notes].filter(Boolean).join(": "),
    status: "assign_pending", created_at: new Date(), updated_at: new Date(),
  });
  // tell the desk, the same way a desk booking does
  notify.emit({ tenantId: req.client.tenant_id, admin: { name: "client-portal" } }, "corp.trip_requested", {
    entity: { type: "corporate_trip", id: trip.id },
    hints: { customer_id: trip.client_id },
    direct: { travel_desk: { name: req.client.name, email: req.client.email } },
    vars: {
      client_name: (await models.customers.findByPk(req.client.customer_id))?.name || "", trip_code: trip.trip_code,
      guest_name: trip.guest_name, pickup_address: trip.pickup_address, drop_address: trip.drop_address,
      trip_date: trip.trip_date, trip_time: trip.trip_time, service_type: trip.service_type,
    },
  }).catch(() => undefined);
  return ok(res, { trip: tripView(trip), estimate: quote.matched ? quote : null, estimate_pending: !quote.matched });
});

/* ------------------------------------------------------------- rate card --- */
router.get("/rate-card", async (req, res) => {
  const cells = await models.corporate_rate_cards.findAll({ where: cc(req), order: [["state", "ASC"], ["vehicle_class", "ASC"]] });
  const byState = {};
  for (const c of cells) {
    (byState[c.state] = byState[c.state] || []).push(c);
  }
  return ok(res, { states: Object.keys(byState), cards: byState, read_only: true });
});

/* -------------------------------------------------------------- invoices --- */
/**
 * QA-2026-11: the client's invoices are DOCUMENTS (corporate_invoices), not
 * trip fields. Tax invoices / bills of supply are what the client owes;
 * per-trip bills and consolidated proformas are listed as proformas (a price,
 * not a demand); credit / debit notes adjust their invoice. Cancelled
 * documents are not shown.
 */
const DOC_LABEL = { tax_invoice: "Tax invoice", bill_of_supply: "Bill of supply", proforma: "Proforma", credit_note: "Credit note", debit_note: "Debit note" };
const isDemand = (d) => d.doc_type === "tax_invoice" || d.doc_type === "bill_of_supply";
async function clientDocuments(req) {
  const docs = await models.corporate_invoices.findAll({
    where: { tenant_id: req.client.tenant_id, client_id: req.client.customer_id, status: { [Op.notIn]: ["cancelled", "draft"] } },
    include: [{ model: models.corporate_invoice_lines, attributes: ["trip_id"] }],
    order: [["invoice_date", "DESC"], ["id", "DESC"]], limit: 500,
  });
  const tripIds = [...new Set(docs.flatMap((d) => (d.corporate_invoice_lines || []).map((l) => l.trip_id)).filter(Boolean))];
  const trips = tripIds.length
    ? await models.corporate_trips.findAll({ where: cc(req, { id: tripIds }), attributes: ["id", "trip_code", "guest_name", "pickup_address", "drop_address", "slip_submitted_at", "invoice_id"] })
    : [];
  const tripById = new Map(trips.map((t) => [t.id, t]));
  const noById = new Map(docs.map((d) => [d.id, d.invoice_no]));
  const noteNet = await require("../services/invoice-engine").noteNetFor(req.client.tenant_id, docs.filter(isDemand).map((d) => d.id)).catch(() => new Map());
  return docs.map((d) => {
    const ids = [...new Set((d.corporate_invoice_lines || []).map((l) => l.trip_id).filter(Boolean))];
    const one = ids.length === 1 ? tripById.get(ids[0]) : null;
    const total = Number(d.total) || 0;
    const balance = isDemand(d) ? require("../services/invoice-engine").balanceOf(d, noteNet.get(d.id) || 0) : 0;
    const status = !isDemand(d) ? (d.doc_type === "proforma" ? "proforma" : "note")
      : (balance <= 0.5 ? "paid" : (Number(d.amount_paid) || 0) > 0 ? "part_paid" : "outstanding");
    return {
      id: d.id, doc_type: d.doc_type, doc_label: DOC_LABEL[d.doc_type] || d.doc_type,
      bill_no: d.invoice_no, invoice_no: d.invoice_no, billed_at: d.invoice_date || d.issued_at, due_date: d.due_date,
      period: d.period_label, trip_count: d.trip_count || ids.length,
      trip_id: one ? one.id : null, trip_code: one ? one.trip_code : (ids.length > 1 ? `${ids.length} trips` : null),
      guest: one ? one.guest_name : null,
      route: one ? `${one.pickup_address || ""} → ${one.drop_address || ""}` : null,
      base: Number(d.subtotal) || 0, gst: Number(d.gst) || 0, total, amount_paid: Number(d.amount_paid) || 0, balance,
      status, has_slip: one ? Boolean(one.slip_submitted_at) : null,
      // a proforma whose trips are now on a tax invoice: point at that invoice
      invoiced_as: d.doc_type === "proforma" && ids.length && ids.every((i) => tripById.get(i)?.invoice_id)
        ? [...new Set(ids.map((i) => noById.get(tripById.get(i).invoice_id)).filter(Boolean))].join(", ") || null : null,
    };
  });
}

router.get("/invoices", async (req, res) => {
  const rows = await clientDocuments(req);
  const demands = rows.filter((r) => r.doc_type === "tax_invoice" || r.doc_type === "bill_of_supply");
  const fyStart = (() => { const n = new Date(); const y = n.getMonth() >= 3 ? n.getFullYear() : n.getFullYear() - 1; return `${y}-04-01`; })();
  return ok(res, {
    invoices: rows,
    outstanding: Math.round(demands.reduce((s, r) => s + r.balance, 0) * 100) / 100,
    paid_ytd: Math.round(demands.filter((r) => String(r.billed_at || "") >= fyStart).reduce((s, r) => s + r.amount_paid, 0) * 100) / 100,
  });
});

/** The document itself, the same PDF the fleet sends. */
router.get("/invoices/:id/pdf", async (req, res) => {
  const inv = await models.corporate_invoices.findOne({
    where: { id: req.params.id, tenant_id: req.client.tenant_id, client_id: req.client.customer_id, status: { [Op.notIn]: ["cancelled", "draft"] } },
    include: [{ model: models.customers }, { model: models.corporate_invoice_lines }],
  });
  if (!inv) return fail(res, 404, "Invoice not found");
  const tenant = await models.tenants.findByPk(req.client.tenant_id);
  const parent = inv.parent_invoice_id
    ? await models.corporate_invoices.findOne({ where: { id: inv.parent_invoice_id, tenant_id: req.client.tenant_id, client_id: req.client.customer_id } })
    : null;
  const letterhead = require("../services/letterhead");
  const buf = invoiceDoc.consolidatedInvoice({
    tenant: tenant ? await letterhead.withLogo(tenant.toJSON()) : { name: "Zenia Fleets" },
    client: inv.customer ? inv.customer.toJSON() : null,
    invoice: inv.toJSON(),
    lines: (inv.corporate_invoice_lines || []).map((l) => l.toJSON()),
    parent: parent ? parent.toJSON() : null,
    noteNet: (await require("../services/invoice-engine").noteNetFor(req.client.tenant_id, [inv.id])).get(inv.id) || 0,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${inv.invoice_no}.pdf"`);
  return res.end(buf);
});

/* ------------------------------------------------- users (client admin) ---- */
router.get("/users", atLeast("admin"), async (req, res) => {
  const users = await models.client_users.findAll({ where: ccCustomer(req), order: [["id", "ASC"]] });
  return ok(res, {
    users: users.map((u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, status: u.status, last_login_at: u.last_login_at })),
  });
});

/**
 * A client admin invites their OWN colleagues. customer_id comes from the
 * token, never the body: an admin of one company cannot mint a login into
 * another, whatever they post.
 */
router.post("/users", atLeast("admin"), async (req, res) => {
  const b = req.body || {};
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!b.name || !email) return fail(res, 400, "Name and email are required");
  if (password.length < 8) return fail(res, 400, "Password must be at least 8 characters");
  if (!["admin", "desk", "finance", "viewer"].includes(b.role || "desk")) return fail(res, 400, "Unknown role");
  const dup = await models.client_users.findOne({ where: { tenant_id: req.client.tenant_id, email } });
  if (dup) return fail(res, 409, "A user with this email already exists");
  const user = await models.client_users.create({
    tenant_id: req.client.tenant_id, customer_id: req.client.customer_id,
    name: b.name, email, phone: b.phone || null,
    password_hash: bcrypt.hashSync(password, 10),
    role: b.role || "desk", status: 1,
    created_by: `client:${req.client.email}`,
  });
  return ok(res, { user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});

router.patch("/users/:id", atLeast("admin"), async (req, res) => {
  const user = await models.client_users.findOne({ where: ccCustomer(req, { id: req.params.id }) });
  if (!user) return fail(res, 404, "User not found");
  if (user.id === req.client.id && req.body?.status === 0) return fail(res, 400, "You cannot disable your own login");
  const patch = {};
  if (req.body?.role && ["admin", "desk", "finance", "viewer"].includes(req.body.role)) patch.role = req.body.role;
  if (req.body?.status === 0 || req.body?.status === 1) patch.status = req.body.status;
  if (req.body?.password) {
    if (String(req.body.password).length < 8) return fail(res, 400, "Password must be at least 8 characters");
    patch.password_hash = bcrypt.hashSync(String(req.body.password), 10);
  }
  await user.update({ ...patch, updated_at: new Date() });
  return ok(res, {});
});

/* ------------------------------------------------------------ duty memos --- */
/** Every signed slip in one place: the finance user's screen at month end. */
router.get("/memos", async (req, res) => {
  const trips = await models.corporate_trips.findAll({
    where: cc(req), order: [["id", "DESC"]], limit: 300,
  });
  const rows = trips.filter((t) => t.slip_submitted_at || ["completed", "billed", "settled"].includes(t.status));
  return ok(res, {
    memos: rows.map((t) => ({
      trip_id: t.id, trip_code: t.trip_code, bill_no: t.bill_no,
      guest: t.guest_name, route: `${(t.pickup_address || "").split(",")[0]} → ${(t.drop_address || "").split(",")[0] || "-"}`,
      trip_date: t.trip_date, km: t.distance_km, signed_by: t.slip_signed_by,
      signed_at: t.slip_submitted_at, status: t.status,
      has_slip: Boolean(t.slip_submitted_at),
    })),
  });
});

/* -------------------------------------------------------------- feedback --- */
router.get("/feedback", async (req, res) => {
  const trips = await models.corporate_trips.findAll({ where: cc(req), order: [["id", "DESC"]] });
  const done = trips.filter((t) => ["completed", "billed", "settled"].includes(t.status));
  const rated = done.filter((t) => t.guest_rating);
  return ok(res, {
    avg: rated.length ? Math.round(rated.reduce((s, t) => s + t.guest_rating, 0) / rated.length * 10) / 10 : null,
    rated: rated.length, pending: done.length - rated.length,
    rows: done.slice(0, 100).map((t) => ({
      trip_id: t.id, trip_code: t.trip_code, guest: t.guest_name, trip_date: t.trip_date,
      driver: t.driver_name, rating: t.guest_rating, feedback: t.guest_feedback,
    })),
  });
});

/* ---------------------------------------------------------------- guests --- */
router.get("/guests", async (req, res) => {
  const [guests, trips] = await Promise.all([
    models.corporate_guests.findAll({ where: cc(req, { status: 1 }), order: [["name", "ASC"]] }),
    models.corporate_trips.findAll({ where: cc(req), attributes: ["guest_id", "guest_name", "guest_phone", "trip_date"] }),
  ]);
  const counts = {};
  for (const t of trips) {
    const key = t.guest_id || `p:${t.guest_phone || t.guest_name || ""}`;
    counts[key] = counts[key] || { trips: 0, last: null };
    counts[key].trips++;
    if (!counts[key].last || String(t.trip_date) > String(counts[key].last)) counts[key].last = t.trip_date;
  }
  return ok(res, {
    guests: guests.map((g) => {
      const c = counts[g.id] || counts[`p:${g.phone || g.name}`] || { trips: 0, last: null };
      return { id: g.id, name: g.name, phone: g.phone, email: g.email, trips: c.trips, last_trip: c.last };
    }),
  });
});

router.post("/guests", atLeast("desk"), async (req, res) => {
  const b = req.body || {};
  if (!b.name) return fail(res, 400, "Guest name is required");
  if (b.phone && !/^\d{10}$/.test(String(b.phone))) return fail(res, 400, "Mobile No · 10 DIGIT only");
  const g = await models.corporate_guests.create({
    tenant_id: req.client.tenant_id, client_id: req.client.customer_id,
    name: String(b.name).trim(), phone: b.phone || null, email: b.email || null, status: 1,
  });
  return ok(res, { guest: { id: g.id, name: g.name, phone: g.phone, email: g.email } });
});

/* ------------------------------------------------------------ ops cockpit --- */
/**
 * The live board. Exceptions are COMPUTED from real state: a trip past its
 * pickup time that hasn't started, a slip still unsigned: never seeded.
 */
router.get("/cockpit", async (req, res) => {
  const trips = await models.corporate_trips.findAll({
    where: cc(req, { status: ["assign_pending", "assigned", "on_trip", "awaiting_slip"] }),
    order: [["trip_date", "ASC"], ["trip_time", "ASC"]],
  });
  const view = (t) => ({
    trip_id: t.id, trip_code: t.trip_code, guest: t.guest_name,
    route: `${(t.pickup_address || "").split(",")[0]} → ${(t.drop_address || "").split(",")[0] || "-"}`,
    when: `${t.trip_date || ""}${t.trip_time ? " · " + String(t.trip_time).slice(0, 5) : ""}`,
    driver: t.driver_name || "Unassigned", cab: t.vehicle_label || "-", status: t.status,
  });
  const now = new Date();
  const pickupAt = (t) => t.trip_date ? new Date(`${t.trip_date}T${t.trip_time || "00:00:00"}`) : null;
  const exceptions = [];
  for (const t of trips) {
    const at = pickupAt(t);
    if (t.status === "assigned" && at && now - at > 15 * 60 * 1000) {
      exceptions.push({ kind: "Not started", trip_id: t.id, trip_code: t.trip_code,
        note: `${t.guest_name || t.trip_code} · pickup was ${String(t.trip_time || "").slice(0, 5)}, trip not started yet` });
    }
    if (t.status === "assign_pending" && at && at - now < 12 * 60 * 60 * 1000 && at > now) {
      exceptions.push({ kind: "No driver yet", trip_id: t.id, trip_code: t.trip_code,
        note: `${t.guest_name || t.trip_code} · pickup within 12h and no cab allotted` });
    }
    if (t.status === "awaiting_slip") {
      exceptions.push({ kind: "Slip pending", trip_id: t.id, trip_code: t.trip_code,
        note: `${t.guest_name || t.trip_code} · trip over, duty slip not signed yet` });
    }
  }
  return ok(res, {
    on_trip: trips.filter((t) => t.status === "on_trip").map(view),
    upcoming: trips.filter((t) => t.status === "assigned").map(view),
    awaiting: trips.filter((t) => ["assign_pending", "awaiting_slip"].includes(t.status)).map(view),
    exceptions,
  });
});

/* -------------------------------------------------------------- approvals --- */
/** Portal-raised requests the ops desk hasn't confirmed: cancellable here. */
router.get("/approvals", async (req, res) => {
  const rows = await models.corporate_trips.findAll({
    where: cc(req, { status: "assign_pending" }), order: [["id", "DESC"]],
  });
  return ok(res, {
    requests: rows.map((t) => ({
      trip_id: t.id, trip_code: t.trip_code, guest: t.guest_name, booker: t.booker_name,
      route: `${(t.pickup_address || "").split(",")[0]} → ${(t.drop_address || "").split(",")[0] || "-"}`,
      trip_date: t.trip_date, trip_time: t.trip_time, vehicle_class: t.vehicle_class,
      cost_centre: t.cost_centre, estimate: t.client_billing,
      portal_raised: /Portal ·/.test(t.notes || ""), raised_at: t.created_at,
    })),
  });
});

/** The one state a client may cancel: before a driver is allotted. */
router.post("/trips/:id/cancel", atLeast("desk"), async (req, res) => {
  const trip = await clientTrip(req, req.params.id);
  if (!trip) return fail(res, 404, "Trip not found");
  if (trip.status !== "assign_pending") {
    return fail(res, 400, "A driver is already on this: call the ops desk to cancel");
  }
  if ((Number(trip.client_received) || 0) > 0 || trip.bill_no || trip.invoice_id)
    return fail(res, 400, "Money or a bill is recorded against this trip: call the ops desk to cancel it");
  const reason = String(req.body?.reason || "").trim().slice(0, 200);
  // QA-2026-11: atomic, and with the same cancel trail the desk records
  const [n] = await models.corporate_trips.update({
    status: "cancelled",
    cancel_reason: reason || "Cancelled from the client portal",
    cancelled_at: new Date(), cancelled_by: `client:${req.client.email}`.slice(0, 120),
    notes: [trip.notes, `Cancelled from portal by ${req.client.name} (${req.client.email})`].filter(Boolean).join(" · "),
    updated_at: new Date(),
  }, { where: cc(req, { id: trip.id, status: "assign_pending" }) });
  if (!n) return fail(res, 409, "This trip changed a moment ago: reload and try again");
  notify.emit({ tenantId: req.client.tenant_id, admin: { name: "client-portal" } }, "corp.trip_cancelled", {
    entity: { type: "corporate_trip", id: trip.id },
    hints: { customer_id: trip.client_id },
    direct: { travel_desk: { name: req.client.name, email: req.client.email } },
    vars: { trip_code: trip.trip_code, guest_name: trip.guest_name, trip_date: trip.trip_date, pickup_address: trip.pickup_address, cancel_reason: reason || "Cancelled from the client portal", cancelled_by: req.client.name },
  }).catch(() => undefined);
  return ok(res, {});
});

/* ------------------------------------------------------------ cost centres --- */
router.get("/cost-centres", async (req, res) => {
  const [centres, trips] = await Promise.all([
    models.client_cost_centres.findAll({ where: ccCustomer(req), order: [["id", "ASC"]] }),
    models.corporate_trips.findAll({ where: cc(req), attributes: ["cost_centre", "final_client_billing", "gst_pct", "billed_at", "status"] }),
  ]);
  const now = new Date();
  const cycleStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const spend = {};
  for (const t of trips) {
    if (!t.cost_centre || !t.final_client_billing) continue;
    const total = Number(t.final_client_billing) + Math.round(Number(t.final_client_billing) * (Number(t.gst_pct ?? 5) / 100));
    const s = (spend[t.cost_centre] = spend[t.cost_centre] || { all_time: 0, cycle: 0, trips: 0 });
    s.all_time += total; s.trips++;
    if (t.billed_at && new Date(t.billed_at) >= cycleStart) s.cycle += total;
  }
  const untagged = trips.filter((t) => !t.cost_centre && t.final_client_billing).length;
  return ok(res, {
    centres: centres.map((c) => ({
      id: c.id, name: c.name, code: c.code, status: c.status, monthly_budget: c.monthly_budget,
      ...(spend[c.name] || { all_time: 0, cycle: 0, trips: 0 }),
    })),
    untagged_billed_trips: untagged,
  });
});

router.post("/cost-centres", atLeast("admin"), async (req, res) => {
  const b = req.body || {};
  if (!b.name) return fail(res, 400, "Name is required");
  const dup = await models.client_cost_centres.findOne({ where: ccCustomer(req, { name: String(b.name).trim() }) });
  if (dup) return fail(res, 409, "A cost centre with this name already exists");
  const c = await models.client_cost_centres.create({
    tenant_id: req.client.tenant_id, customer_id: req.client.customer_id,
    name: String(b.name).trim(), code: b.code || null,
    monthly_budget: parseInt(b.monthly_budget, 10) || null,
    status: 1, created_by: `client:${req.client.email}`,
  });
  return ok(res, { centre: { id: c.id, name: c.name, code: c.code } });
});

router.patch("/cost-centres/:id", atLeast("admin"), async (req, res) => {
  const c = await models.client_cost_centres.findOne({ where: ccCustomer(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Cost centre not found");
  const patch = {};
  if (req.body?.status === 0 || req.body?.status === 1) patch.status = req.body.status;
  if (req.body?.monthly_budget !== undefined) patch.monthly_budget = parseInt(req.body.monthly_budget, 10) || null;
  await c.update({ ...patch, updated_at: new Date() });
  return ok(res, {});
});

/* ---------------------------------------------------------- safety & kyc --- */
/**
 * Who actually drove this client's guests: verification STATUS only. The
 * licence itself, the vendor behind the driver, and every cost field stay on
 * the fleet's side of the wall.
 */
router.get("/safety", async (req, res) => {
  const trips = await models.corporate_trips.findAll({ where: cc(req) });
  const byDriver = {};
  for (const t of trips) {
    if (!t.driver_name) continue;
    const key = t.driver_id || `n:${t.driver_name}`;
    const d = (byDriver[key] = byDriver[key] || { driver_id: t.driver_id, name: t.driver_name, phone: t.driver_phone, cabs: new Set(), trips: 0, rated: [], last: null });
    d.trips++;
    if (t.vehicle_label) d.cabs.add(t.vehicle_label);
    if (t.guest_rating) d.rated.push(t.guest_rating);
    if (!d.last || String(t.trip_date) > String(d.last)) d.last = t.trip_date;
  }
  const ids = Object.values(byDriver).map((d) => d.driver_id).filter(Boolean);
  const masters = ids.length ? await models.drivers.findAll({ where: { tenant_id: req.client.tenant_id, id: ids } }) : [];
  const master = Object.fromEntries(masters.map((m) => [m.id, m]));
  const today = new Date().toISOString().slice(0, 10);
  return ok(res, {
    drivers: Object.values(byDriver).map((d) => {
      const m = d.driver_id ? master[d.driver_id] : null;
      return {
        name: d.name, phone: d.phone, trips: d.trips, cabs: [...d.cabs], last_trip: d.last,
        avg_rating: d.rated.length ? Math.round(d.rated.reduce((a, b) => a + b, 0) / d.rated.length * 10) / 10 : null,
        licence_on_file: Boolean(m?.licence_number),
        licence_valid: m?.dl_expiry ? String(m.dl_expiry) >= today : null,
        licence_expiry: m?.dl_expiry || null,
        psv_valid: m?.psv_expiry ? String(m.psv_expiry) >= today : null,
      };
    }).sort((a, b) => b.trips - a.trips),
  });
});

/* --------------------------------------------------------- reconciliation --- */
/** Billed km vs the signed slip's odometer, flagged beyond ±5 km. */
router.get("/reconciliation", async (req, res) => {
  const trips = await models.corporate_trips.findAll({
    where: cc(req, { status: ["completed", "billed", "settled"] }), order: [["id", "DESC"]], limit: 200,
  });
  const rows = trips.map((t) => {
    const odo = t.start_km != null && t.end_km != null ? Number(t.end_km) - Number(t.start_km) : null;
    const billedKm = t.distance_km != null ? Number(t.distance_km) : null;
    const estKm = t.est_distance_km != null ? Number(t.est_distance_km) : null;
    const delta = odo != null && billedKm != null ? Math.round((billedKm - odo) * 10) / 10 : null;
    return {
      trip_id: t.id, trip_code: t.trip_code, bill_no: t.bill_no, guest: t.guest_name, trip_date: t.trip_date,
      est_km: estKm, odo_km: odo, billed_km: billedKm, delta,
      flag: delta != null && Math.abs(delta) > 5,
      amount: t.final_client_billing,
    };
  });
  return ok(res, { rows, flagged: rows.filter((r) => r.flag).length });
});

/* -------------------------------------------------------------- scorecard --- */
/** The service scorecard: every number computed from this client's trips. */
router.get("/scorecard", async (req, res) => {
  const trips = await models.corporate_trips.findAll({ where: cc(req) });
  const done = trips.filter((t) => ["completed", "billed", "settled"].includes(t.status));
  const cancelled = trips.filter((t) => t.status === "cancelled");
  const rated = done.filter((t) => t.guest_rating);
  const timed = done.filter((t) => t.trip_time && t.started_at && t.trip_date);
  const onTime = timed.filter((t) => {
    const sched = new Date(`${t.trip_date}T${t.trip_time}`);
    return new Date(t.started_at) - sched <= 15 * 60 * 1000;
  });
  const months = {};
  for (const t of done) {
    const m = String(t.trip_date || "").slice(0, 7);
    if (!m) continue;
    const row = (months[m] = months[m] || { month: m, trips: 0, km: 0 });
    row.trips++; row.km += Number(t.distance_km || 0);
  }
  return ok(res, {
    total_trips: trips.length, completed: done.length, cancelled: cancelled.length,
    completion_pct: trips.length ? Math.round(done.length / (trips.length - 0) * 100) : null,
    avg_rating: rated.length ? Math.round(rated.reduce((s, t) => s + t.guest_rating, 0) / rated.length * 10) / 10 : null,
    rating_count: rated.length,
    on_time_pct: timed.length ? Math.round(onTime.length / timed.length * 100) : null,
    on_time_basis: timed.length,
    trend: Object.values(months).sort((a, b) => a.month.localeCompare(b.month)).slice(-6),
  });
});

/* --------------------------------------------------------------- MIS pack --- */
router.get("/mis", async (req, res) => {
  const trips = await models.corporate_trips.findAll({ where: cc(req) });
  const months = {};
  for (const t of trips) {
    const m = String(t.billed_at || t.trip_date || "").slice(0, 7);
    if (!m) continue;
    const row = (months[m] = months[m] || { month: m, trips: 0, km: 0, base: 0, gst: 0, total: 0, cancelled: 0, ratings: [] });
    if (t.status === "cancelled") { row.cancelled++; continue; }
    row.trips++;
    row.km += Number(t.distance_km || 0);
    if (t.final_client_billing) {
      const base = Number(t.final_client_billing);
      const gst = Math.round(base * (Number(t.gst_pct ?? 5) / 100));
      row.base += base; row.gst += gst; row.total += base + gst;
    }
    if (t.guest_rating) row.ratings.push(t.guest_rating);
  }
  const centres = {};
  for (const t of trips) {
    if (!t.cost_centre || !t.final_client_billing) continue;
    const base = Number(t.final_client_billing);
    centres[t.cost_centre] = (centres[t.cost_centre] || 0) + base + Math.round(base * (Number(t.gst_pct ?? 5) / 100));
  }
  return ok(res, {
    months: Object.values(months).sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12)
      .map((r) => ({ ...r, avg_rating: r.ratings.length ? Math.round(r.ratings.reduce((a, b) => a + b, 0) / r.ratings.length * 10) / 10 : null, ratings: undefined })),
    by_cost_centre: Object.entries(centres).map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total),
  });
});

/* --------------------------------------------------------------- messages --- */
/** One thread with the ops desk. Disputes and support queries live here too. */
router.get("/messages", async (req, res) => {
  const rows = await models.client_messages.findAll({
    where: ccCustomer(req), order: [["id", "ASC"]], limit: 500,
  });
  await models.client_messages.update(
    { read_by_client: 1 },
    { where: ccCustomer(req, { direction: "ops", read_by_client: 0 }) }
  );
  return ok(res, {
    messages: rows.map((m) => ({
      id: m.id, kind: m.kind, direction: m.direction, sender: m.sender,
      body: m.body, trip_id: m.trip_id, at: m.created_at,
    })),
  });
});

router.post("/messages", async (req, res) => {
  const b = req.body || {};
  const body = String(b.body || "").trim();
  if (!body) return fail(res, 400, "Write a message first");
  if (body.length > 2000) return fail(res, 400, "Keep it under 2000 characters");
  const kind = ["chat", "dispute", "support"].includes(b.kind) ? b.kind : "chat";
  let tripId = null;
  if (b.trip_id) {
    const trip = await clientTrip(req, b.trip_id);   // a foreign trip id dies here
    if (!trip) return fail(res, 404, "Trip not found");
    tripId = trip.id;
  }
  const m = await models.client_messages.create({
    tenant_id: req.client.tenant_id, customer_id: req.client.customer_id,
    trip_id: tripId, kind, direction: "client",
    sender: `${req.client.name} (${req.client.email})`,
    body, read_by_client: 1,
  });
  return ok(res, { message: { id: m.id, kind: m.kind, body: m.body, at: m.created_at } });
});

/* ---------------------------------------------------------------- support --- */
router.get("/support", async (req, res) => {
  const tenant = await models.tenants.findByPk(req.client.tenant_id);
  const unread = await models.client_messages.count({
    where: ccCustomer(req, { direction: "ops", read_by_client: 0 }),
  });
  return ok(res, {
    contact: {
      name: tenant?.name || "Your transport provider",
      phone: tenant?.support_phone || tenant?.billing_phone || null,
      email: tenant?.support_email || tenant?.billing_email || null,
    },
    unread_replies: unread,
  });
});

/* ================================================================
 * EMPLOYEE TRANSPORT (ETMS): client-scoped views for the travel desk.
 * The ETMS tables key on customer_id (cc() folds client_id, which they do
 * not have), so scope with ccE. Read-mostly; roster upload is the one write.
 * ================================================================ */
const { Op: EtmsOp } = require("sequelize");
const ccE = (req, where = {}) => ({ ...where, tenant_id: req.client.tenant_id, customer_id: req.client.customer_id });

router.get("/etms/dashboard", async (req, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const [employees, trips_today, upcoming] = await Promise.all([
      models.etms_employees.count({ where: ccE(req, { active: 1 }) }),
      models.etms_trips.count({ where: ccE(req, { ride_date: today }) }),
      models.etms_rosters.count({ where: ccE(req, { ride_date: { [EtmsOp.gte]: today }, status: { [EtmsOp.ne]: "cancelled" } }) }),
    ]);
    const myTrips = await models.etms_trips.findAll({ where: ccE(req, {}), attributes: ["id"], limit: 2000 });
    const tripIds = myTrips.map((t) => t.id);
    const sos_open = tripIds.length
      ? await models.etms_sos_events.count({ where: { tenant_id: req.client.tenant_id, trip_id: { [EtmsOp.in]: tripIds }, status: { [EtmsOp.in]: ["raised", "acknowledged", "dispatched"] } } })
      : 0;
    ok(res, { employees, trips_today, upcoming, sos_open });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/etms/employees", async (req, res) => {
  try {
    const where = ccE(req, {});
    if (req.query.q) {
      const q = `%${req.query.q}%`;
      where[EtmsOp.or] = [{ name: { [EtmsOp.like]: q } }, { emp_code: { [EtmsOp.like]: q } }];
    }
    const rows = await models.etms_employees.findAll({ where, order: [["name", "ASC"]], limit: 500 });
    ok(res, { employees: rows });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/etms/roster", async (req, res) => {
  try {
    const where = ccE(req, {});
    if (req.query.from && req.query.to) where.ride_date = { [EtmsOp.between]: [req.query.from, req.query.to] };
    const rows = await models.etms_rosters.findAll({
      where, order: [["ride_date", "ASC"]],
      include: [
        { model: models.etms_employees, attributes: ["id", "name", "emp_code", "gender"] },
        { model: models.etms_shifts, attributes: ["code", "name", "direction", "is_night"] },
      ],
    });
    ok(res, { roster: rows });
  } catch (e) { fail(res, 500, e.message); }
});

/** The travel desk uploads its own roster: rows of emp_code + shift + date. */
router.post("/etms/roster/upload", atLeast("desk"), async (req, res) => {
  try {
    const rows = Array.isArray((req.body || {}).rows) ? req.body.rows : null;
    if (!rows) return fail(res, 400, "rows[] is required");
    let created = 0, skipped = 0; const errors = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      if (!r.emp_code || !r.shift_id || !r.ride_date || !r.direction) { errors.push({ row: i + 1, error: "emp_code, shift_id, ride_date, direction required" }); continue; }
      const emp = await models.etms_employees.findOne({ where: ccE(req, { emp_code: String(r.emp_code) }) });
      if (!emp) { errors.push({ row: i + 1, error: `unknown employee ${r.emp_code}` }); continue; }
      const [, was] = await models.etms_rosters.findOrCreate({
        where: ccE(req, { employee_id: emp.id, ride_date: r.ride_date, direction: r.direction, shift_id: r.shift_id }),
        defaults: { tenant_id: req.client.tenant_id, customer_id: req.client.customer_id, site_id: emp.site_id, employee_id: emp.id, shift_id: r.shift_id, ride_date: r.ride_date, direction: r.direction, source: "import" },
      });
      if (was) created++; else skipped++;
    }
    ok(res, { created, skipped, errors });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/etms/trips", async (req, res) => {
  try {
    const where = ccE(req, {});
    if (req.query.ride_date) where.ride_date = req.query.ride_date;
    if (req.query.status) where.status = req.query.status;
    const rows = await models.etms_trips.findAll({ where, order: [["ride_date", "DESC"], ["id", "DESC"]], limit: 300 });
    ok(res, { trips: rows });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/etms/trips/:id", async (req, res) => {
  try {
    const trip = await models.etms_trips.findOne({
      where: ccE(req, { id: Number(req.params.id) }),
      include: [{ model: models.etms_trip_stops, attributes: ["seq", "kind", "point_addr", "boarding_status", "eta"] }],
    });
    if (!trip) return fail(res, 404, "Trip not found");
    // deliberately omit vendor/driver payout economics: the client never sees the buy side
    ok(res, { trip });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/etms/sos", async (req, res) => {
  try {
    const myTrips = await models.etms_trips.findAll({ where: ccE(req, {}), attributes: ["id"], limit: 3000 });
    const tripIds = myTrips.map((t) => t.id);
    const rows = tripIds.length
      ? await models.etms_sos_events.findAll({ where: { tenant_id: req.client.tenant_id, trip_id: { [EtmsOp.in]: tripIds } }, order: [["raised_at", "DESC"]], limit: 100 })
      : [];
    ok(res, { sos: rows });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/etms/billing/summary", async (req, res) => {
  try {
    if (!req.query.period) return fail(res, 400, "period (YYYY-MM) is required");
    const [y, m] = String(req.query.period).split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const range = [`${req.query.period}-01`, `${req.query.period}-${String(last).padStart(2, "0")}`];
    const trips = await models.etms_trips.findAll({ where: ccE(req, { status: "billed", ride_date: { [EtmsOp.between]: range } }) });
    const km = trips.reduce((s, t) => s + Number(t.distance_km || 0), 0);
    ok(res, { period: req.query.period, billed_trips: trips.length, total_km: Math.round(km * 100) / 100 });
  } catch (e) { fail(res, 500, e.message); }
});

module.exports = router;
