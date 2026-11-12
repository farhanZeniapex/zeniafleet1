"use strict";
/**
 * RIDER PORTAL API: /rider/v1 (Phase 1: email automation, no WhatsApp).
 *
 * The third identity tier. admin_users run the fleet, client_users belong to a
 * corporate account, rider_users are ONE PERSON who books cabs for themselves
 * on pulpitcabs.com. The wall below folds the rider's id into every query:
 * a rider can only ever see bookings carrying their own rider id or their own
 * verified phone/email.
 *
 * Auth model (Phase 1):
 *   email + password, with the email proven by OTP before first login.
 *   Password reset by email OTP. Mobile OTP login exists as a stub that says
 *   so honestly: it turns on when an SMS gateway credential exists (Phase 2).
 *
 * Every account email goes through the Notification Center (SMTP driver), so
 * delivery status and failures land in the same outbox the admin already has.
 */
const router = require("express").Router();
router.use((req, _res, next) => { req.riderTenant = require("../services/website-tenant").funnelTenantId(req); next(); });
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { models, sequelize } = require("../db");
const { Op } = require("sequelize");
const notify = require("../services/notify");
const pdf = require("../services/pdf");
const letterhead = require("../services/letterhead");
const sms = require("../services/sms-2factor");
const { WEBSITE_TENANT_ID, funnelTenantId } = require("../services/website-tenant");
const { phoneTail } = require("../services/phone-match");

const SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
const TENANT = WEBSITE_TENANT_ID; // pulpitcabs.com riders belong to the website tenant (Pulpit)
// QA-2026-11 P2-13: the rider tenant is resolved per request (the host's tenant when
// TENANCY_ROUTING is on, else the website tenant), never a module constant.
const tenantOf = (req) => (req && req.riderTenant) || funnelTenantId(req) || TENANT;

/**
 * The name the rider portal goes by on documents: tenant_settings.extra.brand_name
 * of the website tenant, or null when it is not set (callers then keep today's
 * wording). Never throws.
 */
async function portalBrand(req) {
  try {
    const s = await models.tenant_settings.findOne({ where: { tenant_id: tenantOf(req) }, attributes: ["extra"] });
    let extra = s && s.extra;
    if (typeof extra === "string") { try { extra = JSON.parse(extra); } catch { extra = null; } }
    const name = extra && typeof extra.brand_name === "string" ? extra.brand_name.trim() : "";
    return name || null;
  } catch {
    return null;
  }
}

const ok = (res, body = {}) => res.json({ ok: true, ...body });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });

/* ------------------------------------------------- shared small helpers --- */
const normEmail = (v) => String(v || "").trim().toLowerCase();
const normPhone = (v) => String(v || "").replace(/\D/g, "").slice(-10);
const money = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });

/** Auth endpoints get a small in-memory rate gate (same shape as /client/v1). */
const HITS = new Map();
function gate(key, max, windowMs) {
  return (req, res, next) => {
    const ip = req.headers["x-real-ip"] || req.ip || "?";
    const k = `${key}:${ip}`;
    const now = Date.now();
    const h = HITS.get(k);
    if (!h || now - h.t0 > windowMs) HITS.set(k, { n: 1, t0: now });
    else if (++h.n > max) return fail(res, 429, "Too many attempts: try again in a few minutes");
    if (HITS.size > 5000) HITS.clear();
    next();
  };
}

/* ---- OTP machinery lives in services/rider-otp.js (shared with RP4 admin) --- */
const { OTP_TTL_MIN, issueOtp, checkOtp } = require("../services/rider-otp");

/** Account emails go out with a direct recipient: the rider IS the master row. */
function email(req, eventKey, rider, vars) {
  return notify.emit({ tenantId: tenantOf(req), admin: { name: "rider-portal" } }, eventKey, {
    entity: { type: "rider_user", id: rider.id },
    direct: { customer: { name: rider.name, email: rider.email, phone: rider.phone } },
    vars: { rider_name: rider.name, ...vars },
  }).catch((e) => console.warn(`[rider] ${eventKey} email failed:`, e.message));
}

/* ══════════════════════════════ AUTH ══════════════════════════════ */

router.post("/auth/register", gate("reg", 10, 15 * 60_000), async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || "").trim();
  const emailAddr = normEmail(b.email);
  const phone = normPhone(b.phone);
  if (name.length < 2) return fail(res, 400, "Your name is required");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailAddr)) return fail(res, 400, "That email doesn't look right");
  if (phone.length !== 10) return fail(res, 400, "Mobile number must be 10 digits");
  if (String(b.password || "").length < 8) return fail(res, 400, "Password needs at least 8 characters");

  const dupe = await models.rider_users.findOne({ where: { tenant_id: tenantOf(req), email: emailAddr } });
  if (dupe) return fail(res, 409, "An account with this email already exists: sign in instead");

  const rider = await models.rider_users.create({
    tenant_id: tenantOf(req), name, company_name: String(b.company_name || "").trim() || null,
    email: emailAddr, phone, password_hash: bcrypt.hashSync(String(b.password), 10),
    notif_prefs: { email_booking: 1, email_marketing: 0 },
  });
  const code = await issueOtp("verify_email", emailAddr, rider.id, tenantOf(req));
  email(req, "rider.verify_email", rider, { otp: code, valid_minutes: OTP_TTL_MIN });
  email(req, "rider.welcome", rider, {});
  return ok(res, { message: "Account created: we've emailed you a verification code", email: emailAddr });
});

router.post("/auth/verify-email", gate("verify", 20, 15 * 60_000), async (req, res) => {
  const emailAddr = normEmail(req.body?.email);
  const rider = await models.rider_users.findOne({ where: { tenant_id: tenantOf(req), email: emailAddr, status: 1 } });
  if (!rider) return fail(res, 404, "No account with that email");
  if (rider.email_verified) return ok(res, { message: "Already verified: you can sign in" });
  const r = await checkOtp("verify_email", emailAddr, req.body?.code, tenantOf(req));
  if (!r.ok) return fail(res, 400, r.why);
  await rider.update({ email_verified: 1, updated_at: new Date() });
  return ok(res, { message: "Email verified: you can sign in now" });
});

router.post("/auth/resend-verification", gate("resend", 5, 15 * 60_000), async (req, res) => {
  const emailAddr = normEmail(req.body?.email);
  const rider = await models.rider_users.findOne({ where: { tenant_id: tenantOf(req), email: emailAddr, status: 1 } });
  // deliberately quiet about whether the account exists
  if (rider && !rider.email_verified) {
    const code = await issueOtp("verify_email", emailAddr, rider.id, tenantOf(req));
    email(req, "rider.verify_email", rider, { otp: code, valid_minutes: OTP_TTL_MIN });
  }
  return ok(res, { message: "If that account needs verification, a fresh code is on its way" });
});

router.post("/auth/login", gate("login", 15, 15 * 60_000), async (req, res) => {
  const emailAddr = normEmail(req.body?.email);
  const rider = await models.rider_users.findOne({ where: { tenant_id: tenantOf(req), email: emailAddr, status: 1 } });
  if (!rider || !bcrypt.compareSync(String(req.body?.password || ""), rider.password_hash)) {
    return fail(res, 401, "Invalid email or password");
  }
  if (!rider.email_verified) {
    return res.status(403).json({ ok: false, code: "EMAIL_NOT_VERIFIED", message: "Verify your email first: we can resend the code" });
  }
  await rider.update({ last_login_at: new Date() });
  await models.rider_logins.create({
    tenant_id: tenantOf(req), rider_id: rider.id, method: "password",
    ip: String(req.headers["x-real-ip"] || req.ip || "").slice(0, 64),
    agent: String(req.headers["user-agent"] || "").slice(0, 255),
  });
  const token = jwt.sign({ aud: "rider", rid: rider.id, tid: tenantOf(req) }, SECRET, { expiresIn: "30d" });
  return ok(res, {
    token,
    rider: { id: rider.id, name: rider.name, email: rider.email, phone: rider.phone, company_name: rider.company_name },
  });
});

/* ---- mobile OTP login (2Factor, same DLT template the driver app uses) ----
 * 2Factor AUTOGEN generates and checks the code itself; we only hold the
 * opaque sessionId (in rider_otps.code_hash: nothing secret about it). */

router.post("/auth/otp-login/request", gate("otp-req", 6, 10 * 60_000), async (req, res) => {
  const phone = normPhone(req.body?.phone);
  if (phone.length !== 10) return fail(res, 400, "Enter your 10-digit mobile number");
  if (!sms.configured()) return fail(res, 501, "SMS OTP is not configured on this server yet: use email + password");
  const riders = await models.rider_users.findAll({ where: { tenant_id: tenantOf(req), phone, status: 1 } });
  if (!riders.length) return fail(res, 404, "No account with this mobile number: sign up first, or sign in with email");
  if (riders.length > 1) return fail(res, 409, "This number is on more than one account: sign in with your email instead");
  try {
    const { sessionId } = await sms.sendOtp(phone);
    await models.rider_otps.update({ used: 1 }, { where: { tenant_id: tenantOf(req), target: phone, purpose: "login_otp", used: 0 } });
    await models.rider_otps.create({
      tenant_id: tenantOf(req), rider_id: riders[0].id, purpose: "login_otp", target: phone,
      code_hash: sessionId, // 2Factor session reference, not a code
      expires_at: new Date(Date.now() + OTP_TTL_MIN * 60_000),
    });
    return ok(res, { message: `OTP sent to +91 ${phone}` });
  } catch (e) {
    return fail(res, e.retryable ? 502 : 400, e.message);
  }
});

router.post("/auth/otp-login/verify", gate("otp-ver", 12, 10 * 60_000), async (req, res) => {
  const phone = normPhone(req.body?.phone);
  const otp = String(req.body?.otp || "").trim();
  if (phone.length !== 10 || !/^\d{4,8}$/.test(otp)) return fail(res, 400, "Enter the mobile number and the OTP");
  const row = await models.rider_otps.findOne({
    where: { tenant_id: tenantOf(req), target: phone, purpose: "login_otp", used: 0 },
    order: [["id", "DESC"]],
  });
  if (!row) return fail(res, 400, "Ask for a fresh OTP first");
  if (new Date(row.expires_at) < new Date()) return fail(res, 400, "That OTP has expired: ask for a new one");
  if (row.attempts >= 5) return fail(res, 400, "Too many wrong tries: ask for a new OTP");
  const good = await sms.verifyOtp(row.code_hash, otp).catch(() => false);
  if (!good) {
    await row.update({ attempts: row.attempts + 1 });
    return fail(res, 400, "That OTP is not right");
  }
  await row.update({ used: 1 });
  const rider = await models.rider_users.findByPk(row.rider_id);
  if (!rider || rider.status !== 1) return fail(res, 401, "This account has been disabled");
  // possession of the phone proves the phone; it also stands in for email
  // verification so an OTP user is never dead-ended on an inbox they mistyped
  await rider.update({ phone_verified: 1, last_login_at: new Date(), updated_at: new Date() });
  await models.rider_logins.create({
    tenant_id: tenantOf(req), rider_id: rider.id, method: "otp",
    ip: String(req.headers["x-real-ip"] || req.ip || "").slice(0, 64),
    agent: String(req.headers["user-agent"] || "").slice(0, 255),
  });
  const token = jwt.sign({ aud: "rider", rid: rider.id, tid: tenantOf(req) }, SECRET, { expiresIn: "30d" });
  return ok(res, {
    token,
    rider: { id: rider.id, name: rider.name, email: rider.email, phone: rider.phone, company_name: rider.company_name },
  });
});

/** Old stub path kept as a pointer for any cached client. */
router.post("/auth/otp-login", (_req, res) =>
  fail(res, 400, "Use /auth/otp-login/request then /auth/otp-login/verify"));

router.post("/auth/forgot", gate("forgot", 5, 15 * 60_000), async (req, res) => {
  const emailAddr = normEmail(req.body?.email);
  const rider = await models.rider_users.findOne({ where: { tenant_id: tenantOf(req), email: emailAddr, status: 1 } });
  if (rider) {
    const code = await issueOtp("reset_password", emailAddr, rider.id, tenantOf(req));
    email(req, "rider.password_reset", rider, { otp: code, valid_minutes: OTP_TTL_MIN });
  }
  return ok(res, { message: "If that email has an account, a reset code is on its way" });
});

router.post("/auth/reset", gate("reset", 10, 15 * 60_000), async (req, res) => {
  const emailAddr = normEmail(req.body?.email);
  if (String(req.body?.password || "").length < 8) return fail(res, 400, "Password needs at least 8 characters");
  const rider = await models.rider_users.findOne({ where: { tenant_id: tenantOf(req), email: emailAddr, status: 1 } });
  if (!rider) return fail(res, 400, "That code is not right"); // same words as a bad code: no account probing
  const r = await checkOtp("reset_password", emailAddr, req.body?.code, tenantOf(req));
  if (!r.ok) return fail(res, 400, r.why);
  await rider.update({
    password_hash: bcrypt.hashSync(String(req.body.password), 10),
    email_verified: 1, // proving the reset code proves the inbox
    updated_at: new Date(),
  });
  await models.rider_logins.create({ tenant_id: tenantOf(req), rider_id: rider.id, method: "reset" });
  return ok(res, { message: "Password changed: sign in with the new one" });
});

/* ═══════════════════════════ THE WALL ═══════════════════════════ */

router.use(async (req, res, next) => {
  const h = String(req.headers.authorization || "");
  const raw = h.startsWith("Bearer ") ? h.slice(7) : null;
  if (!raw) return fail(res, 401, "Sign in to continue");
  let decoded;
  try { decoded = jwt.verify(raw, SECRET); } catch { return fail(res, 401, "Session expired: sign in again"); }
  if (decoded.aud !== "rider" || !decoded.rid) return fail(res, 401, "This sign-in does not work on the rider portal");
  if (Number(decoded.tid) !== Number(tenantOf(req))) return fail(res, 401, "This sign-in belongs to another company"); // QA-2026-11
  const rider = await models.rider_users.findByPk(decoded.rid);
  if (!rider || rider.status !== 1) return fail(res, 401, "This account has been disabled");
  req.rider = rider;
  next();
});

/** A rider sees bookings that carry their id, or that match their own phone/email.
 *  The email branch is left out when the rider has no email: `email: null`
 *  would match every booking without one. */
const mine = (req, extra = {}) => ({
  tenant_id: tenantOf(req),
  ...extra,
  [Op.or]: [
    { rider_user_id: req.rider.id },
    phoneTail("trip_bookings_offline", req.rider.phone),
    ...(req.rider.email ? [{ email: req.rider.email }] : []),
  ],
});

/** The enquiry (visitor) table has no rider_user_id: match on phone/email only.
 *  Phone is stored with or without the +91 prefix, so the match is on the last
 *  10 digits: "+919712992210" and "9712992210" both count (services/phone-match). */
const mineVisitor = (req, extra = {}) => ({
  tenant_id: tenantOf(req),
  ...extra,
  [Op.or]: [
    phoneTail("trip_bookings_offline_visitor", req.rider.phone),
    ...(req.rider.email ? [{ email: req.rider.email }] : []),
  ],
});

/** Website + admin both store trip_type as the legacy numeric code ("1"/"2"/"3").
 *  The portal filters and icons key off the label, so normalise here. Already a
 *  label (from an older row) passes straight through. */
const TRIP_LABEL = { 1: "Local", 2: "Rental", 3: "Outstation" };
const tripLabel = (t) => TRIP_LABEL[String(t)] || t || "Trip";

/** Joins every rider-visible booking query needs: driver + cab for the view. */
const WITH = () => [{ model: models.drivers }, { model: models.fleet_vehicles }];

/** What a rider is allowed to know about a booking: internal money never leaves. */
function bookingView(b) {
  const paid = Number(b.payment_amount) || 0;
  const total = Number(b.grand_total) || 0;
  const cab = b.fleet_vehicle
    ? [b.fleet_vehicle.brand_model, b.fleet_vehicle.registration_number].filter(Boolean).join(" · ")
    : null;
  return {
    id: b.id, order_id: b.order_id, trip_type: tripLabel(b.trip_type), is_round_trip: b.is_round_trip,
    booked_date: b.booked_date, booked_time: b.booked_time,
    return_date: b.return_date, return_time: b.return_time,
    pickup_address: b.pickup_address, drop_address: b.drop_address,
    pickup_city: b.pickup_city, drop_city: b.drop_city, km: b.KM,
    status: b.status, source: b.source,
    grand_total: total || null, gst_amount: b.GSTCalculate || null,
    amount_paid: paid, balance_due: total > 0 ? Math.max(0, total - paid) : null,
    payment_status: b.payment_status || (paid > 0 ? "PARTIAL" : "UNPAID"),
    driver: b.assign_driver_id
      ? { name: b.driver?.name || null, phone: b.driver?.phone_number || b.assigned_mobile_number || null }
      : null,
    vehicle: cab,
    invoice_available: total > 0,
    created_at: b.created_at,
  };
}

/** A website fare enquiry the rider raised but never converted into a booking.
 *  Shaped exactly like bookingView so the portal lists it in the same feed. It
 *  is always the "enquiry" bucket on the client (status 0 + no driver), its id
 *  is namespaced ("e123") so it never collides with, or links into, a real
 *  booking detail, and its fare is the quote we showed at enquiry time. */
function enquiryView(v) {
  const total = Number(v.grand_total) || Number(v.estimate_fare) || 0;
  return {
    id: `e${v.id}`,
    order_id: v.web_trip_unique_id || `ENQ${v.id}`,
    trip_type: tripLabel(v.trip_type), is_round_trip: v.is_round_trip,
    booked_date: v.booked_date, booked_time: v.booked_time,
    return_date: v.return_date, return_time: v.return_time,
    pickup_address: v.pickup_address, drop_address: v.drop_address,
    pickup_city: v.pickup_city, drop_city: v.drop_city, km: v.KM,
    status: 0, source: v.source,
    grand_total: total || null, gst_amount: v.GSTCalculate || null,
    amount_paid: 0, balance_due: null,
    payment_status: null, driver: null, vehicle: null,
    invoice_available: false, is_enquiry: true,
    created_at: v.created_at,
  };
}

/* -------------------------------------------------------------------- me --- */
router.get("/me", async (req, res) => {
  const r = req.rider;
  return ok(res, {
    rider: {
      id: r.id, name: r.name, company_name: r.company_name, email: r.email, phone: r.phone,
      email_verified: !!r.email_verified, phone_verified: !!r.phone_verified,
      gstin: r.gstin, billing_address: r.billing_address,
      notif_prefs: r.notif_prefs || { email_booking: 1, email_marketing: 0 },
      member_since: r.created_at,
    },
  });
});

router.patch("/me", async (req, res) => {
  const b = req.body || {};
  const patch = {};
  if (b.name !== undefined) {
    if (String(b.name).trim().length < 2) return fail(res, 400, "Name is required");
    patch.name = String(b.name).trim();
  }
  if (b.company_name !== undefined) patch.company_name = String(b.company_name || "").trim() || null;
  if (b.billing_address !== undefined) patch.billing_address = String(b.billing_address || "").slice(0, 255) || null;
  if (b.gstin !== undefined) {
    const g = String(b.gstin || "").trim().toUpperCase();
    if (g && !/^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/.test(g)) return fail(res, 400, "That does not look like a GSTIN");
    patch.gstin = g || null;
  }
  if (b.notif_prefs !== undefined && typeof b.notif_prefs === "object") {
    patch.notif_prefs = { ...(req.rider.notif_prefs || {}), ...b.notif_prefs };
  }
  if (b.phone !== undefined) {
    const p = normPhone(b.phone);
    if (p.length !== 10) return fail(res, 400, "Mobile number must be 10 digits");
    if (p !== req.rider.phone) { patch.phone = p; patch.phone_verified = 0; }
  }
  await req.rider.update({ ...patch, updated_at: new Date() });
  return ok(res, { message: "Profile updated" });
});

router.post("/me/password", async (req, res) => {
  const { current, password } = req.body || {};
  if (!bcrypt.compareSync(String(current || ""), req.rider.password_hash))
    return fail(res, 400, "Current password is not right");
  if (String(password || "").length < 8) return fail(res, 400, "New password needs at least 8 characters");
  await req.rider.update({ password_hash: bcrypt.hashSync(String(password), 10), updated_at: new Date() });
  return ok(res, { message: "Password changed" });
});

/* -------------------------------------------------------- saved addresses --- */
router.get("/addresses", async (req, res) =>
  ok(res, { addresses: await models.rider_addresses.findAll({ where: { tenant_id: tenantOf(req), rider_id: req.rider.id }, order: [["id", "ASC"]] }) }));

router.post("/addresses", async (req, res) => {
  const b = req.body || {};
  if (!b.label || !b.address) return fail(res, 400, "Label and address are required");
  const count = await models.rider_addresses.count({ where: { tenant_id: tenantOf(req), rider_id: req.rider.id } });
  if (count >= 12) return fail(res, 400, "That's plenty of saved places: remove one first");
  const a = await models.rider_addresses.create({
    tenant_id: tenantOf(req), rider_id: req.rider.id,
    label: String(b.label).slice(0, 60), address: String(b.address).slice(0, 255),
    city: b.city || null, latitude: b.latitude || null, longitude: b.longitude || null,
  });
  return ok(res, { address: a });
});

router.delete("/addresses/:id", async (req, res) => {
  const gone = await models.rider_addresses.destroy({ where: { tenant_id: tenantOf(req), rider_id: req.rider.id, id: req.params.id } });
  return gone ? ok(res, { removed: true }) : fail(res, 404, "Address not found");
});

/* --------------------------------------------------------------- dashboard --- */
router.get("/dashboard", async (req, res) => {
  const all = await models.trip_bookings_offline.findAll({ where: mine(req), include: WITH(), order: [["booked_date", "DESC"], ["id", "DESC"]], limit: 500 });
  const today = new Date().toISOString().slice(0, 10);
  const active = all.filter((b) => String(b.status) !== "0" && !/cancel/i.test(String(b.reason || "")));
  const upcoming = active.filter((b) => String(b.booked_date) >= today).sort((a, b2) => String(a.booked_date).localeCompare(String(b2.booked_date)))[0] || null;
  const completed = active.filter((b) => String(b.booked_date) < today);
  const spent = active.reduce((s, b) => s + (Number(b.payment_amount) || 0), 0);
  const pending = active.reduce((s, b) => {
    const t = Number(b.grand_total) || 0, p = Number(b.payment_amount) || 0;
    return s + (t > p ? t - p : 0);
  }, 0);
  const addresses = await models.rider_addresses.count({ where: { tenant_id: tenantOf(req), rider_id: req.rider.id } });
  return ok(res, {
    cards: {
      upcoming: upcoming ? bookingView(upcoming) : null,
      last_completed: completed[0] ? bookingView(completed[0]) : null,
      total_trips: active.length,
      total_spent: Math.round(spent),
      pending_payments: Math.round(pending),
      saved_addresses: addresses,
    },
  });
});

/* ---------------------------------------------------------------- bookings --- */
router.get("/bookings", async (req, res) => {
  const where = mine(req);
  if (req.query.from) where.booked_date = { ...(where.booked_date || {}), [Op.gte]: req.query.from };
  if (req.query.to) where.booked_date = { ...(where.booked_date || {}), [Op.lte]: req.query.to };
  if (req.query.payment === "paid") where.payment_status = "PAID";
  if (req.query.payment === "unpaid") where.payment_status = { [Op.or]: [{ [Op.ne]: "PAID" }, { [Op.is]: null }] };
  const rows = await models.trip_bookings_offline.findAll({ where, include: WITH(), order: [["id", "DESC"]], limit: 200 });
  let list = rows.map(bookingView);

  // Also surface the rider's own website fare enquiries (the trip_bookings_offline_visitor
  // table), which is where every pulpitcabs.com enquiry lands before the desk turns it
  // into a booking. Skip any enquiry that has already become a booking (linked by
  // visitor_id), and skip the whole set when a "paid only" filter is on since an enquiry
  // carries no payment.
  if (req.query.payment !== "paid") {
    const converted = new Set(rows.map((r) => r.visitor_id).filter((v) => v != null));
    const vWhere = mineVisitor(req);
    if (req.query.from) vWhere.booked_date = { ...(vWhere.booked_date || {}), [Op.gte]: req.query.from };
    if (req.query.to) vWhere.booked_date = { ...(vWhere.booked_date || {}), [Op.lte]: req.query.to };
    const enq = await models.trip_bookings_offline_visitor.findAll({ where: vWhere, order: [["id", "DESC"]], limit: 200 });
    list = list.concat(enq.filter((v) => !converted.has(v.id)).map(enquiryView));
  }

  if (req.query.trip_type) list = list.filter((b) => String(b.trip_type || "").toLowerCase() === String(req.query.trip_type).toLowerCase());
  // Newest first across both real bookings and enquiries.
  list.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  return ok(res, { bookings: list });
});

router.get("/bookings/:id", async (req, res) => {
  const b = await models.trip_bookings_offline.findOne({ where: mine(req, { id: req.params.id }), include: WITH() });
  if (!b) return fail(res, 404, "Booking not found");
  return ok(res, { booking: bookingView(b) });
});

/**
 * A new booking from the portal. It lands on the SAME desk queue every website
 * booking lands on (blinking unread, source "Rider Portal"); the desk confirms
 * fare and sends the payment link exactly as it does today. No fabricated
 * instant fare: the desk owns pricing.
 */
router.post("/bookings", gate("book", 10, 60 * 60_000), async (req, res) => {
  const b = req.body || {};
  const TYPES = ["Local", "Rental", "Airport", "Outstation"];
  const tripType = TYPES.find((t) => t.toLowerCase() === String(b.trip_type || "").toLowerCase());
  if (!tripType) return fail(res, 400, "trip_type must be Local, Rental, Airport or Outstation");
  if (!b.pickup_address) return fail(res, 400, "Pickup address is required");
  if (!b.booked_date || !/^\d{4}-\d{2}-\d{2}$/.test(b.booked_date)) return fail(res, 400, "Pick a travel date");
  if (String(b.booked_date) < new Date().toISOString().slice(0, 10)) return fail(res, 400, "That date is in the past");

  const stops = Array.isArray(b.stops) ? b.stops.filter(Boolean).map((s) => String(s).slice(0, 200)) : [];
  const remarks = [b.remarks ? String(b.remarks).slice(0, 300) : null, stops.length ? `Stops: ${stops.join(" → ")}` : null,
    b.vehicle_category ? `Vehicle: ${b.vehicle_category}` : null].filter(Boolean).join(" | ");

  const [first, ...restName] = req.rider.name.split(/\s+/);
  const booking = await models.trip_bookings_offline.create({
    tenant_id: tenantOf(req), order_id: "ORD" + Date.now(),
    rider_user_id: req.rider.id,
    trip_type: tripType, is_round_trip: b.is_round_trip ? 1 : 0,
    first_name: first, last_name: restName.join(" ") || "",
    email: req.rider.email, phone_number: req.rider.phone,
    booked_date: b.booked_date, booked_time: b.booked_time || null,
    return_date: b.is_round_trip ? (b.return_date || null) : null,
    return_time: b.is_round_trip ? (b.return_time || null) : null,
    pickup_address: String(b.pickup_address).slice(0, 255),
    drop_address: b.drop_address ? String(b.drop_address).slice(0, 255) : null,
    pickup_city: b.pickup_city || null, drop_city: b.drop_city || null,
    payment_status: "UNPAID", reason: remarks || null,
    source: "Rider Portal", status: 1, is_read_admin: 0,
  });

  email(req, "rider.booking_received", req.rider, {
    booking_id: booking.order_id, trip_type: tripType,
    pickup_address: booking.pickup_address, drop_address: booking.drop_address || "-",
    travel_date: booking.booked_date, pickup_time: booking.booked_time || "to be confirmed",
    vehicle_type: b.vehicle_category || "best available",
  });
  return ok(res, { booking: bookingView(booking), message: "Booking received: our team will confirm your fare shortly" });
});

/* ---------------------------------------------------------------- invoices --- */
router.get("/invoices", async (req, res) => {
  const rows = await models.trip_bookings_offline.findAll({
    where: mine(req, { grand_total: { [Op.gt]: 0 } }), order: [["id", "DESC"]], limit: 200,
  });
  return ok(res, {
    invoices: rows.map((b) => ({
      booking_id: b.order_id, id: b.id, date: b.booked_date, trip_type: b.trip_type,
      route: [b.pickup_city || b.pickup_address, b.drop_city || b.drop_address].filter(Boolean).join(" → "),
      taxable: Math.round((Number(b.grand_total) || 0) - (Number(b.GSTCalculate) || 0)),
      gst: Math.round(Number(b.GSTCalculate) || 0),
      total: Math.round(Number(b.grand_total) || 0),
      paid: Math.round(Number(b.payment_amount) || 0),
      payment_status: b.payment_status || "UNPAID",
    })),
  });
});

/** The rider's tax invoice for one booking: letterhead, GST split, totals. */
router.get("/invoices/:id.pdf", async (req, res) => {
  const b = await models.trip_bookings_offline.findOne({ where: mine(req, { id: req.params.id }) });
  if (!b) return fail(res, 404, "Booking not found");
  if (!(Number(b.grand_total) > 0)) return fail(res, 400, "This booking has no confirmed fare yet");
  const brand = await portalBrand(req);
  const tenant = await letterhead.withLogo(
    (await models.tenants.findByPk(tenantOf(req)))?.toJSON() || { name: brand || "Pulpit Mobility" });

  const d = pdf.create();
  const M = d.margin, W = d.width;
  const P = letterhead.palette(tenant);
  let y = letterhead.draw(d, { tenant, title: "TAX INVOICE", rule: false });
  y += 6;
  const total = Math.round(Number(b.grand_total) || 0);
  const gst = Math.round(Number(b.GSTCalculate) || 0);
  const taxable = total - gst;
  const paid = Math.round(Number(b.payment_amount) || 0);

  const kv = (label, value, x, yy) => {
    d.text(label, x, yy, { size: 8, color: "#8792a4" });
    d.text(String(value ?? "-"), x, yy + 11, { size: 10, bold: true, color: "#0b1220" });
  };
  kv("Invoice / Booking", b.order_id, M, y);
  kv("Date of travel", b.booked_date, M + W * 0.35, y);
  kv("Trip type", `${b.trip_type}${b.is_round_trip ? " · Round trip" : ""}`, M + W * 0.7, y);
  y += 34;
  kv("Billed to", `${req.rider.name}${req.rider.company_name ? ` · ${req.rider.company_name}` : ""}`, M, y);
  kv("GSTIN", req.rider.gstin || "-", M + W * 0.7, y);
  y += 34;
  d.para(`${b.pickup_address || ""}  →  ${b.drop_address || ""}`, M, y, W, { size: 9, color: "#0b1220" });
  y += 28;

  const row = (label, value, bold = false) => {
    d.text(label, M + W * 0.45, y, { size: bold ? 10 : 9, bold, color: "#0b1220" });
    d.text(`Rs. ${money(value)}`, M, y, { size: bold ? 10 : 9, bold, align: "right", width: W, color: "#0b1220" });
    y += bold ? 18 : 14;
  };
  d.line(M + W * 0.45, y - 4, M + W, y - 4, { color: "#dfe5ee" });
  row("Taxable value (SAC 9964)", taxable);
  row(`GST${b.GST ? ` @${b.GST}%` : ""}`, gst);
  row("Invoice total", total, true);
  row("Paid", paid);
  if (total - paid > 0) row("Balance due", total - paid, true);

  letterhead.footer(d, `Computer-generated invoice from the ${brand || "Pulpit"} Rider Portal: no signature required.`, { tenant });
  const buf = d.end();
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${b.order_id}-invoice.pdf"`);
  return res.send(Buffer.from(buf));
});

/** "Resend my invoice by email": same PDF, into their inbox, through the outbox. */
router.post("/invoices/:id/resend", gate("resend-inv", 10, 60 * 60_000), async (req, res) => {
  const b = await models.trip_bookings_offline.findOne({ where: mine(req, { id: req.params.id }) });
  if (!b) return fail(res, 404, "Booking not found");
  if (!(Number(b.grand_total) > 0)) return fail(res, 400, "This booking has no confirmed fare yet");
  email(req, "rider.invoice_email", req.rider, {
    booking_id: b.order_id, travel_date: b.booked_date,
    invoice_total: money(b.grand_total), gst_amount: money(b.GSTCalculate || 0),
    amount_paid: money(b.payment_amount || 0),
    balance_due: money(Math.max(0, (Number(b.grand_total) || 0) - (Number(b.payment_amount) || 0))),
  });
  return ok(res, { message: "Invoice email queued: check your inbox in a minute" });
});

module.exports = router;
