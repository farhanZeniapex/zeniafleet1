"use strict";
/**
 * Self-Drive Rental workspace API - mounted under /admin/v1/rental AFTER the
 * admin auth + requireModule middleware, so req.admin and req.tenantId are set
 * and every /rental/* path is gated to its module key (modules.js ROUTE_MAP).
 *
 * P4 ships the availability engine surface: a read-only availability check and
 * the concurrency-safe booking confirm. The rest of the lifecycle lands in P5+.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const bcrypt = require("bcryptjs");
const { models } = require("../db");
const ops = require("../services/rental-ops");

const ok = (res, data) => res.json({ ok: true, ...data });
const adminActor = (req) => ({ kind: "admin", id: req.admin?.email || req.admin?.id });
async function runOp(res, fn) {
  try { return await fn(); }
  catch (e) {
    if (e instanceof ops.OpError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; }
    res.status(500).json({ ok: false, message: e.message }); return null;
  }
}

// QA-2026-11 P2 (E03/R35): every numeric path id is validated up front, so
// /bookings/abc is a 400 instead of a 500 "Unknown column 'NaN'".
for (const k of ["id", "bookingId", "vehicleId", "inspectionId", "customerRef", "ref"]) {
  router.param(k, (req, res, next, v) => (/^\d+$/.test(String(v)) ? next() : res.status(400).json({ ok: false, code: "BAD_ID", message: "The id in the address is not valid" })));
}

// QA-2026-11 R02: rate-plan money and km fields are numbers of zero or more
const RATE_FIELDS = ["hourly_rate", "daily_rate", "weekend_rate", "weekly_rate", "monthly_rate", "extra_km_rate", "extra_hour_rate", "extra_day_rate", "km_allowance_day", "deposit", "gst_pct"];
function ratePlanProblem(b) {
  for (const k of RATE_FIELDS) {
    if (b[k] == null || b[k] === "") continue;
    const n = Number(b[k]);
    if (!Number.isFinite(n) || n < 0) return `${k} must be a number of zero or more`;
  }
  if (b.gst_pct != null && b.gst_pct !== "" && Number(b.gst_pct) > 28) return "gst_pct cannot be above 28";
  return null;
}

// QA-2026-11 R33: a document upload must ALSO be named and typed as a document
// (the byte sniff alone let a renamed .exe through as an image).
const DOC_EXTS = new Set(["pdf", "jpg", "jpeg", "png", "webp", "heic", "heif", "doc", "docx", "xls", "xlsx"]);
const DOC_MIMES = new Set(["application/pdf", "image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif",
  "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream"]);
function docTypeProblem(file) {
  if (!file) return "No file received";
  const ext = String(file.originalname || "").toLowerCase().split(".").pop();
  if (!DOC_EXTS.has(ext)) return "Only PDF, image (JPG, PNG, WEBP, HEIC) or Office documents can be uploaded";
  if (file.mimetype && !DOC_MIMES.has(String(file.mimetype).toLowerCase())) return `Files of type ${file.mimetype} cannot be uploaded`;
  return null;
}

/** Read-only availability check for a vehicle over a window. */
router.post("/availability", async (req, res) => {
  const b = req.body || {};
  const r = await runOp(res, () => ops.checkAvailability({
    tenantId: req.tenantId, vehicleId: b.vehicle_id, pickupAt: b.pickup_at, returnAt: b.return_at,
    bufferMin: b.buffer_min || 0, excludeBookingId: b.exclude_booking_id,
  }));
  if (r) ok(res, r);
});

/** Concurrency-safe booking confirm (idempotency via body or Idempotency-Key header). */
router.post("/bookings", async (req, res) => {
  const b = req.body || {};
  const idem = b.idempotency_key || req.headers["idempotency-key"] || null;
  const r = await runOp(res, () => ops.confirmBooking({
    tenantId: req.tenantId, vehicleId: b.vehicle_id, customerRef: b.customer_ref || null,
    branchId: b.branch_id || null, ratePlanId: b.rate_plan_id || null,
    pickupAt: b.pickup_at, returnAt: b.return_at, bufferMin: b.buffer_min || 0,
    kmIncluded: b.km_included, unlimitedKm: b.unlimited_km, depositAmount: b.deposit_amount,
    source: b.source || "instant", total: b.total, subtotal: b.subtotal, tax: b.tax,
    discount: b.discount, advancePaid: b.advance_paid || 0, idempotencyKey: idem,
    pickupLocation: b.pickup_location, returnLocation: b.return_location, actor: adminActor(req),
  }));
  if (r) res.status(r.idempotent ? 200 : 201).json({ ok: true, booking: r.booking, idempotent: r.idempotent });
});

router.get("/bookings", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    for (const k of ["vehicle_id", "customer_ref", "branch_id"]) if (req.query[k]) where[k] = Number(req.query[k]);
    if (req.query.status) where.status = req.query.status;
    const rows = await models.rental_bookings.findAll({ where, order: [["id", "DESC"]], limit: Math.min(500, Number(req.query.limit) || 200) });
    ok(res, { bookings: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.get("/bookings/:id", async (req, res) => {
  try {
    const booking = await models.rental_bookings.findOne({
      where: { tenant_id: req.tenantId, id: Number(req.params.id) },
      include: [{ model: models.rental_booking_items }],
    });
    if (!booking) return res.status(404).json({ ok: false, message: "Booking not found" });
    ok(res, { booking });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/bookings/:id/cancel", async (req, res) => {
  const booking = await runOp(res, () => ops.cancelBooking({ tenantId: req.tenantId, bookingId: Number(req.params.id), reason: (req.body || {}).reason, actor: adminActor(req) }));
  if (booking) ok(res, { booking });
});

/** Guarded lifecycle transition. */
router.post("/bookings/:id/transition", async (req, res) => {
  const b = await runOp(res, () => ops.transitionBooking({ tenantId: req.tenantId, bookingId: Number(req.params.id), to: (req.body || {}).to, actor: adminActor(req) }));
  if (b) ok(res, { booking: b });
});

// ---- rate plans (P5) ----
router.get("/rate-plans", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.vehicle_id) where.vehicle_id = Number(req.query.vehicle_id);
    ok(res, { rate_plans: await models.rental_rate_plans.findAll({ where, order: [["name", "ASC"]] }) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.post("/rate-plans", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.name) return res.status(400).json({ ok: false, message: "name is required" });
    const bad = ratePlanProblem(b);
    if (bad) return res.status(400).json({ ok: false, code: "BAD_RATE", message: bad });
    const row = await models.rental_rate_plans.create({
      tenant_id: req.tenantId, name: b.name, scope: b.scope || "vehicle", vehicle_id: b.vehicle_id || null,
      vehicle_class: b.vehicle_class || null, branch_id: b.branch_id || null,
      hourly_rate: b.hourly_rate, daily_rate: b.daily_rate, weekend_rate: b.weekend_rate,
      weekly_rate: b.weekly_rate, monthly_rate: b.monthly_rate, extra_km_rate: b.extra_km_rate,
      extra_hour_rate: b.extra_hour_rate, extra_day_rate: b.extra_day_rate, km_allowance_day: b.km_allowance_day,
      unlimited_km: b.unlimited_km ? 1 : 0, deposit: b.deposit, sac_code: b.sac_code || "9973", gst_pct: b.gst_pct,
    });
    ok(res, { rate_plan: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---- add-ons (P5) ----
router.get("/addons", async (req, res) => {
  try { ok(res, { addons: await models.rental_addons.findAll({ where: { tenant_id: req.tenantId }, order: [["name", "ASC"]] }) }); }
  catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.post("/addons", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.name) return res.status(400).json({ ok: false, message: "name is required" });
    ok(res, { addon: await models.rental_addons.create({ tenant_id: req.tenantId, name: b.name, price: b.price || 0, tax_pct: b.tax_pct, per: b.per || "booking" }) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---- inquiries -> quotes (P5) ----
router.get("/inquiries", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.lead_status) where.lead_status = req.query.lead_status;
    ok(res, { inquiries: await models.rental_inquiries.findAll({ where, order: [["id", "DESC"]], limit: 200 }) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.post("/inquiries", async (req, res) => {
  try {
    const b = req.body || {};
    const row = await models.rental_inquiries.create({
      tenant_id: req.tenantId, customer_ref: b.customer_ref || null, name: b.name, phone: b.phone, email: b.email,
      vehicle_type: b.vehicle_type, pickup_location: b.pickup_location, return_location: b.return_location,
      pickup_at: b.pickup_at, return_at: b.return_at, duration_days: b.duration_days, budget: b.budget,
      km_requirement: b.km_requirement, notes: b.notes, source: b.source || null,
    });
    ok(res, { inquiry: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.patch("/inquiries/:id", async (req, res) => {
  try {
    const row = await models.rental_inquiries.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!row) return res.status(404).json({ ok: false, message: "Inquiry not found" });
    const b = req.body || {};
    for (const k of ["lead_status", "vehicle_type", "notes", "pickup_at", "return_at", "budget", "pickup_location"]) if (k in b) row[k] = b[k];
    // the first time the office moves a lead past "new", that is when it was called: the SLA clock stops here
    if (!row.contacted_at && ["contacted", "quoted", "booking_pending", "won", "lost"].includes(row.lead_status)) row.contacted_at = new Date();
    row.updated_at = new Date(); await row.save();
    await ops.audit(req.tenantId, adminActor(req), "rental_inquiry", row.id, "update", null, { lead_status: row.lead_status });
    ok(res, { inquiry: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

/** Price a quote off a rate plan and persist it (window stored for accept). */
router.post("/quotes", async (req, res) => {
  const b = req.body || {};
  const priced = await runOp(res, () => ops.priceBooking({
    tenantId: req.tenantId, vehicleId: b.vehicle_id, ratePlanId: b.rate_plan_id,
    pickupAt: b.pickup_at, returnAt: b.return_at, addons: b.addons || [],
  }));
  if (!priced) return;
  const quote = await models.rental_quotes.create({
    tenant_id: req.tenantId, inquiry_id: b.inquiry_id || null, vehicle_id: b.vehicle_id, rate_plan_id: b.rate_plan_id,
    amounts: { ...priced, window: { pickup_at: b.pickup_at, return_at: b.return_at }, addons_input: b.addons || [] }, total: priced.total,
    valid_until: b.valid_until || null, quote_status: "sent",
  });
  ok(res, { quote, priced });
});

router.post("/quotes/:id/accept", async (req, res) => {
  const booking = await runOp(res, () => ops.acceptQuote({ tenantId: req.tenantId, quoteId: Number(req.params.id), actor: adminActor(req) }));
  if (booking) res.status(201).json({ ok: true, booking });
});

/** Self-serve onboarding checklist for a new rental operator (live from data). */
router.get("/onboarding", async (req, res) => {
  try {
    const tid = req.tenantId;
    const [vehicles, listed, plans, addons, customers, bookings] = await Promise.all([
      models.rental_vehicle_config.count({ where: { tenant_id: tid } }),
      models.rental_vehicle_config.count({ where: { tenant_id: tid, listed: 1 } }),
      models.rental_rate_plans.count({ where: { tenant_id: tid } }),
      models.rental_addons.count({ where: { tenant_id: tid } }),
      models.rider_users.count({ where: { tenant_id: tid } }),
      models.rental_bookings.count({ where: { tenant_id: tid } }),
    ]);
    const steps = [
      { key: "vehicles", label: "Add vehicles", done: vehicles > 0, count: vehicles },
      { key: "listed", label: "List a vehicle for rental", done: listed > 0, count: listed },
      { key: "rate_plans", label: "Create a rate plan", done: plans > 0, count: plans },
      { key: "addons", label: "Configure add-ons", done: addons > 0, count: addons, optional: true },
      { key: "first_booking", label: "Take your first booking", done: bookings > 0, count: bookings },
    ];
    ok(res, { steps, ready_to_go_live: vehicles > 0 && listed > 0 && plans > 0, counts: { vehicles, listed, plans, addons, customers, bookings } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---- customers + KYC (P6). Identity reuses rider_users; KYC is rental_customer_kyc. ----
async function customerWithKyc(tenantId, id) {
  const u = await models.rider_users.findOne({ where: { tenant_id: tenantId, id } });
  if (!u) return null;
  const kyc = await models.rental_customer_kyc.findOne({ where: { tenant_id: tenantId, customer_ref: id } });
  return { id: u.id, name: u.name, phone: u.phone, email: u.email, gstin: u.gstin, kyc: kyc || null };
}

router.get("/customers", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.q) {
      const q = `%${req.query.q}%`;
      where[Op.or] = [{ name: { [Op.like]: q } }, { phone: { [Op.like]: q } }, { email: { [Op.like]: q } }];
    }
    const users = await models.rider_users.findAll({ where, order: [["name", "ASC"]], limit: Math.min(200, Number(req.query.limit) || 50) });
    const kycs = await models.rental_customer_kyc.findAll({ where: { tenant_id: req.tenantId, customer_ref: { [Op.in]: users.map((u) => u.id) } } });
    const kycBy = Object.fromEntries(kycs.map((k) => [k.customer_ref, k]));
    ok(res, { customers: users.map((u) => ({ id: u.id, name: u.name, phone: u.phone, email: u.email, kyc_status: kycBy[u.id]?.kyc_status || "none" })) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/customers", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.name || !b.phone) return res.status(400).json({ ok: false, message: "name and phone are required" });
    // rider_users needs an email + a password_hash; the customer signs in later
    // via the portal's phone-OTP, so the password is an unusable placeholder.
    const email = b.email || `${String(b.phone).replace(/\D/g, "")}@rental.local`;
    const dup = await models.rider_users.findOne({ where: { tenant_id: req.tenantId, [Op.or]: [{ phone: b.phone }, { email }] } });
    if (dup) return res.status(409).json({ ok: false, message: "A customer with this phone or email already exists", id: dup.id });
    const user = await models.rider_users.create({
      tenant_id: req.tenantId, name: b.name, phone: b.phone, email,
      password_hash: bcrypt.hashSync("!" + Math.random().toString(36).slice(2), 8),
      gstin: b.gstin || null,
    });
    await ops.upsertKyc({ tenantId: req.tenantId, customerRef: user.id, fields: {}, actor: adminActor(req) });
    ok(res, { customer: await customerWithKyc(req.tenantId, user.id) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.get("/customers/:id", async (req, res) => {
  const c = await customerWithKyc(req.tenantId, Number(req.params.id));
  if (!c) return res.status(404).json({ ok: false, message: "Customer not found" });
  ok(res, { customer: c });
});

router.patch("/customers/:id", async (req, res) => {
  try {
    const u = await models.rider_users.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!u) return res.status(404).json({ ok: false, message: "Customer not found" });
    const b = req.body || {};
    for (const k of ["name", "email", "phone", "gstin"]) if (k in b) u[k] = b[k];
    u.updated_at = new Date(); await u.save();
    ok(res, { customer: await customerWithKyc(req.tenantId, u.id) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/customers/:id/kyc", async (req, res) => {
  const kyc = await runOp(res, () => ops.upsertKyc({ tenantId: req.tenantId, customerRef: Number(req.params.id), fields: req.body || {}, actor: adminActor(req) }));
  if (kyc) ok(res, { kyc });
});

router.post("/customers/:id/kyc/verify", async (req, res) => {
  const kyc = await runOp(res, () => ops.verifyKyc({ tenantId: req.tenantId, customerRef: Number(req.params.id), verified: true, actor: adminActor(req) }));
  if (kyc) ok(res, { kyc });
});

router.post("/customers/:id/kyc/reject", async (req, res) => {
  const kyc = await runOp(res, () => ops.verifyKyc({ tenantId: req.tenantId, customerRef: Number(req.params.id), verified: false, reason: (req.body || {}).reason, actor: adminActor(req) }));
  if (kyc) ok(res, { kyc });
});

/** Handover eligibility for a customer (KYC + DL + age gate). */
router.get("/customers/:id/eligibility", async (req, res) => {
  const blockers = await runOp(res, () => ops.kycGate({
    tenantId: req.tenantId, customerRef: Number(req.params.id),
    onDate: req.query.date || new Date().toISOString().slice(0, 10),
    minAge: req.query.min_age ? Number(req.query.min_age) : undefined,
  }));
  if (blockers) ok(res, { eligible: blockers.length === 0, blockers });
});

// ---- reports + analytics (P13) ----
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const RENTAL_HOLD = ["confirmed", "ready", "handover", "active", "extension_requested", "overdue", "inspection", "completed", "billed"];

router.get("/analytics/fleet", async (req, res) => {
  try {
    const states = await models.rental_vehicle_state.findAll({ where: { tenant_id: req.tenantId } });
    const by = {}; for (const s of states) by[s.rental_status] = (by[s.rental_status] || 0) + 1;
    ok(res, { total: states.length, by_status: by });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.get("/reports/summary", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.from && req.query.to) where.pickup_at = { [Op.between]: [req.query.from, req.query.to] };
    const bookings = await models.rental_bookings.findAll({ where });
    const completed = bookings.filter((b) => b.status === "completed");
    const ids = completed.map((b) => b.id);
    const setls = ids.length ? await models.rental_settlements.findAll({ where: { tenant_id: req.tenantId, booking_id: { [Op.in]: ids } } }) : [];
    const revenue = r2(setls.reduce((s, x) => s + Number(x.gross || 0), 0));
    ok(res, { bookings: bookings.length, completed: completed.length, revenue, avg_booking_value: completed.length ? r2(revenue / completed.length) : 0 });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.get("/reports/revenue-by-vehicle", async (req, res) => {
  try {
    const setls = await models.rental_settlements.findAll({ where: { tenant_id: req.tenantId } });
    const bIds = [...new Set(setls.map((s) => s.booking_id))];
    const bookings = bIds.length ? await models.rental_bookings.findAll({ where: { tenant_id: req.tenantId, id: { [Op.in]: bIds } } }) : [];
    const vehByB = Object.fromEntries(bookings.map((b) => [b.id, b.vehicle_id]));
    const agg = {};
    for (const s of setls) {
      const v = vehByB[s.booking_id]; if (!v) continue;
      agg[v] = agg[v] || { vehicle_id: v, bookings: 0, revenue: 0 };
      agg[v].bookings++; agg[v].revenue = r2(agg[v].revenue + Number(s.gross || 0));
    }
    const rows = Object.values(agg).sort((a, b) => b.revenue - a.revenue);
    ok(res, { by_vehicle: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.get("/reports/utilization", async (req, res) => {
  try {
    const { from, to } = req.query;
    if (!from || !to) return res.status(400).json({ ok: false, message: "from and to are required" });
    const fromMs = new Date(from).getTime(), toMs = new Date(to).getTime();
    const span = Math.max(1, (toMs - fromMs) / 86400000);
    const bookings = await models.rental_bookings.findAll({ where: { tenant_id: req.tenantId, status: { [Op.in]: RENTAL_HOLD } } });
    const used = {};
    for (const b of bookings) {
      const s = Math.max(fromMs, new Date(b.pickup_at).getTime());
      const e = Math.min(toMs, new Date(b.actual_return_at || b.return_at).getTime());
      if (e > s) used[b.vehicle_id] = (used[b.vehicle_id] || 0) + (e - s) / 86400000;
    }
    const rows = Object.entries(used).map(([v, days]) => ({ vehicle_id: Number(v), used_days: r2(days), utilization_pct: r2(days / span * 100) })).sort((a, b) => b.used_days - a.used_days);
    ok(res, { span_days: r2(span), by_vehicle: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---- owners + period settlement (P12) ----
router.get("/owners/:id/settlements", async (req, res) => {
  try {
    const rows = await models.rental_owner_settlements.findAll({ where: { tenant_id: req.tenantId, owner_id: Number(req.params.id) }, order: [["id", "DESC"]], limit: 500 });
    ok(res, { settlements: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.post("/owners/:id/settle-period", async (req, res) => {
  const rows = await runOp(res, () => ops.ownerPeriodSettlement({ tenantId: req.tenantId, ownerId: Number(req.params.id), period: (req.body || {}).period, actor: adminActor(req) }));
  if (rows) ok(res, { owner_settlements: rows });
});
router.post("/owner-settlements/:id/pay", async (req, res) => {
  try {
    const row = await models.rental_owner_settlements.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!row) return res.status(404).json({ ok: false, message: "Settlement not found" });
    row.payout_status = "paid"; row.paid_at = new Date(); row.already_paid = row.net_payable; row.updated_at = new Date(); await row.save();
    ok(res, { owner_settlement: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---- handover: agreement, deposit, inspection (P7) ----
// The office can never record a signature by typing a name (ported from Yug P0,
// e528393). A rental agreement is signed by the RENTER: a one-time code goes to
// the renter's own phone (POST /agreements/:bookingId/otp) and the renter reads
// it back (POST /agreements/:bookingId/sign). Until the supervisor and customer
// apps land, that OTP path is the only way to sign from the console.
router.post("/bookings/:id/agreement", (req, res) =>
  res.status(403).json({ ok: false, code: "ADMIN_CANNOT_SIGN", message: "The office cannot type a signature. Send the renter a one-time code and enter the code they read back." }));

router.post("/bookings/:id/deposit", async (req, res) => {
  const b = req.body || {};
  const d = await runOp(res, () => ops.holdDeposit({ tenantId: req.tenantId, bookingId: Number(req.params.id), amount: b.amount, method: b.method, mode: b.mode || "collect", actor: adminActor(req) }));
  if (d) ok(res, { deposit: d });
});

router.post("/bookings/:id/handover", async (req, res) => {
  const b = req.body || {};
  const r = await runOp(res, () => ops.handover({
    tenantId: req.tenantId, bookingId: Number(req.params.id),
    odoKm: b.odo_km, fuelLevel: b.fuel_level, checklist: b.checklist, conditions: b.conditions || [],
    signedBy: b.signed_by, gpsLat: b.gps_lat, gpsLng: b.gps_lng, actor: adminActor(req),
  }));
  if (r) ok(res, r);
});

/** Final settlement: worksheet + deposit + GST invoice + ledger + owner payouts. */
router.post("/bookings/:id/settle", async (req, res) => {
  const b = req.body || {};
  const r = await runOp(res, () => ops.settleBooking({
    tenantId: req.tenantId, bookingId: Number(req.params.id),
    cleaning: b.cleaning || 0, late: b.late || 0, delivery: b.delivery || 0, discount: b.discount || 0,
    refundRef: b.refund_ref, actor: adminActor(req),
  }));
  if (r) ok(res, r);
});

/** Return + check-in: ending inspection, KM/fuel/damage reconciliation. */
router.post("/bookings/:id/return", async (req, res) => {
  const b = req.body || {};
  const r = await runOp(res, () => ops.returnVehicle({
    tenantId: req.tenantId, bookingId: Number(req.params.id),
    odoKm: b.odo_km, fuelLevel: b.fuel_level, checklist: b.checklist, conditions: b.conditions || [],
    signedBy: b.signed_by, gpsLat: b.gps_lat, gpsLng: b.gps_lng,
    fuelCapacityL: b.fuel_capacity_l, fuelPricePerLitre: b.fuel_price_per_litre, actor: adminActor(req),
  }));
  if (r) ok(res, r);
});

/** Extend an active rental (revalidates availability). */
router.post("/bookings/:id/extend", async (req, res) => {
  const b = req.body || {};
  const r = await runOp(res, () => ops.extendBooking({ tenantId: req.tenantId, bookingId: Number(req.params.id), newReturnAt: b.new_return_at, actor: adminActor(req) }));
  if (r) ok(res, r);
});

router.get("/bookings/:id/inspections", async (req, res) => {
  try {
    const inspections = await models.rental_inspections.findAll({ where: { tenant_id: req.tenantId, booking_id: Number(req.params.id) }, order: [["id", "ASC"]] });
    const conditions = await models.rental_vehicle_conditions.findAll({ where: { tenant_id: req.tenantId, booking_id: Number(req.params.id) }, order: [["id", "ASC"]] });
    const byInsp = {};
    for (const c of conditions) (byInsp[c.inspection_id] = byInsp[c.inspection_id] || []).push(c);
    ok(res, { inspections: inspections.map((i) => ({ ...i.toJSON(), conditions: byInsp[i.id] || [] })) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---- fleet list for the console (config + vehicle + state + a rate) ----
// Powers the Availability Calendar grid and the id→registration lookups the
// reservation/handover/return screens use. Gated to rental.availability.
router.get("/vehicles", async (req, res) => {
  try {
    const tid = req.tenantId;
    let cfgs = await models.rental_vehicle_config.findAll({ where: { tenant_id: tid }, order: [["vehicle_id", "ASC"]] });
    const scope = await ops.scopedLocationIds({ tenantId: tid, adminUserId: req.admin?.id, role: req.admin?.role });
    if (scope) cfgs = cfgs.filter((c) => c.branch_id != null && scope.has(Number(c.branch_id)));
    const ids = cfgs.map((c) => c.vehicle_id);
    if (!ids.length) return ok(res, { vehicles: [] });
    const [vehs, states, plans] = await Promise.all([
      models.fleet_vehicles.findAll({ where: { tenant_id: tid, id: { [Op.in]: ids } } }),
      models.rental_vehicle_state.findAll({ where: { tenant_id: tid, vehicle_id: { [Op.in]: ids } } }),
      models.rental_rate_plans.findAll({ where: { tenant_id: tid, vehicle_id: { [Op.in]: ids }, active: 1 } }),
    ]);
    const vBy = Object.fromEntries(vehs.map((v) => [v.id, v]));
    const sBy = Object.fromEntries(states.map((s) => [s.vehicle_id, s]));
    const pBy = {}; for (const p of plans) if (!pBy[p.vehicle_id]) pBy[p.vehicle_id] = p; // first active plan
    const rows = cfgs.map((c) => {
      const v = vBy[c.vehicle_id] || {}; const s = sBy[c.vehicle_id] || {}; const p = pBy[c.vehicle_id] || {};
      return {
        vehicle_id: c.vehicle_id, listed: c.listed, home_location_id: c.branch_id != null ? Number(c.branch_id) : null,
        registration_number: v.registration_number || null, brand_model: v.brand_model || null,
        vehicle_class: v.vehicle_class || null, fuel_type: v.fuel_type || null, seats: v.seats || null,
        plate_category: c.plate_category, fuel_policy: c.fuel_policy, allowed_km_day: c.allowed_km_day,
        deposit_default: c.deposit_default, min_age: c.min_age,
        rental_status: s.rental_status || "available", current_km: s.current_km, fuel_level: s.fuel_level,
        daily_rate: p.daily_rate != null ? Number(p.daily_rate) : null, extra_km_rate: p.extra_km_rate != null ? Number(p.extra_km_rate) : null,
        rate_plan_id: p.id || null, deposit: p.deposit != null ? Number(p.deposit) : (c.deposit_default != null ? Number(c.deposit_default) : null),
      };
    });
    ok(res, { vehicles: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---- claims & recovery: open damages + pending challans. Gated to rental.claims. ----
router.get("/claims", async (req, res) => {
  try {
    const tid = req.tenantId;
    const damages = await models.rental_damages.findAll({
      where: { tenant_id: tid, claim_status: { [Op.notIn]: ["closed", "waived", "written_off", "recovered"] } },
      order: [["id", "DESC"]], limit: 300,
    });
    const challans = await models.rental_challans.findAll({
      where: { tenant_id: tid, recovery_status: { [Op.notIn]: ["recovered", "waived"] } },
      order: [["id", "DESC"]], limit: 300,
    });
    const damage_open = damages.reduce((s, d) => s + Number(d.amount || 0), 0);
    const challan_open = challans.reduce((s, c) => s + Number(c.amount || 0) + Number(c.admin_fee || 0), 0);
    ok(res, { damages, challans, totals: { damage_open: Math.round(damage_open * 100) / 100, challan_open: Math.round(challan_open * 100) / 100 } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// QA-2026-11 A4-18: claims are worked, not just listed. A damage claim can be
// closed (charged as assessed), waived (not charged) or recovered (collected,
// with the amount); a challan can be recovered or waived. Each is a one-way,
// atomic conditional update from an open state, audited.
const DAMAGE_OPEN = ["open", "assessed", "disputed"];
const DAMAGE_ACTIONS = { close: "closed", waive: "waived", recover: "recovered" };
router.post("/claims/damages/:id/action", async (req, res) => {
  try {
    const b = req.body || {};
    const to = DAMAGE_ACTIONS[b.action];
    if (!to) return res.status(400).json({ ok: false, message: "action must be close, waive or recover" });
    const d = await models.rental_damages.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!d) return res.status(404).json({ ok: false, message: "Damage claim not found" });
    let amount = d.amount;
    if (b.action === "recover" && b.amount != null && b.amount !== "") {
      amount = Number(b.amount);
      if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ ok: false, message: "amount must be a number of zero or more" });
    }
    const note = String(b.note || "").slice(0, 160);
    const notes = `${to} ${new Date().toISOString().slice(0, 10)}${b.action === "recover" ? ` Rs ${amount}` : ""}${note ? `: ${note}` : ""}`.slice(0, 240);
    const [n] = await models.rental_damages.update(
      { claim_status: to, amount, notes, updated_at: new Date() },
      { where: { tenant_id: req.tenantId, id: d.id, claim_status: { [Op.in]: DAMAGE_OPEN } } }
    );
    if (!n) return res.status(409).json({ ok: false, code: "CLAIM_CLOSED", message: `This claim is already ${d.claim_status}` });
    await ops.audit(req.tenantId, adminActor(req), "damage", d.id, `claim_${b.action}`, { claim_status: d.claim_status, amount: d.amount }, { claim_status: to, amount, note });
    ok(res, { damage: await models.rental_damages.findOne({ where: { tenant_id: req.tenantId, id: d.id } }) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
const CHALLAN_ACTIONS = { recover: "recovered", waive: "waived" };
router.post("/claims/challans/:id/action", async (req, res) => {
  try {
    const b = req.body || {};
    const to = CHALLAN_ACTIONS[b.action];
    if (!to) return res.status(400).json({ ok: false, message: "action must be recover or waive" });
    const c = await models.rental_challans.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!c) return res.status(404).json({ ok: false, message: "Challan not found" });
    const [n] = await models.rental_challans.update(
      { recovery_status: to, recovery_method: String(b.method || (b.action === "waive" ? "waived" : "manual")).slice(0, 24), updated_at: new Date() },
      { where: { tenant_id: req.tenantId, id: c.id, recovery_status: { [Op.notIn]: ["recovered", "waived"] } } }
    );
    if (!n) return res.status(409).json({ ok: false, code: "CLAIM_CLOSED", message: `This challan is already ${c.recovery_status}` });
    await ops.audit(req.tenantId, adminActor(req), "challan", c.id, `challan_${b.action}`, { recovery_status: c.recovery_status }, { recovery_status: to, method: b.method || null });
    ok(res, { challan: await models.rental_challans.findOne({ where: { tenant_id: req.tenantId, id: c.id } }) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---- owners list for the leasing/payout screen (vendors that host vehicles) ----
router.get("/owners", async (req, res) => {
  try {
    const tid = req.tenantId;
    const own = await models.rental_vehicle_ownership.findAll({ where: { tenant_id: tid, active: 1 } });
    const ids = [...new Set(own.map((o) => o.owner_id))];
    const vendors = ids.length ? await models.vendors.findAll({ where: { tenant_id: tid, id: { [Op.in]: ids } } }) : [];
    const vBy = Object.fromEntries(vendors.map((v) => [v.id, v]));
    const byOwner = {};
    for (const o of own) {
      const row = byOwner[o.owner_id] || (byOwner[o.owner_id] = {
        owner_id: o.owner_id, name: vBy[o.owner_id]?.name || `Owner ${o.owner_id}`,
        phone: vBy[o.owner_id]?.phone || null, vehicles: 0, payout_type: o.payout_type,
      });
      row.vehicles += 1;
    }
    ok(res, { owners: Object.values(byOwner).sort((a, b) => b.vehicles - a.vehicles) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});


// ================================================================
// R1 - Locations (City -> Hub -> Yard), allocation, scoped access
// ================================================================

const KIND_PARENT = { city: null, hub: "city", yard: "hub" };

/** Location ids the acting admin may see, or null when unrestricted. */
function actingScope(req) {
  return ops.scopedLocationIds({ tenantId: req.tenantId, adminUserId: req.admin?.id, role: req.admin?.role });
}

router.get("/locations", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.kind) where.kind = req.query.kind;
    if (req.query.parent_id) where.parent_id = Number(req.query.parent_id);
    if (req.query.active != null) where.active = Number(req.query.active) ? 1 : 0;
    let rows = await models.rental_locations.findAll({ where, order: [["kind", "ASC"], ["name", "ASC"]] });
    const scope = await actingScope(req);
    if (scope) rows = rows.filter((r) => scope.has(r.id));
    ok(res, { locations: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.get("/locations/tree", async (req, res) => {
  try {
    const rows = await models.rental_locations.findAll({ where: { tenant_id: req.tenantId }, order: [["name", "ASC"]] });
    const scope = await actingScope(req);
    const node = (r) => ({ id: r.id, kind: r.kind, code: r.code, name: r.name, active: r.active, lat: r.lat, lng: r.lng, children: [] });
    const byId = new Map(rows.map((r) => [r.id, node(r)]));
    const roots = [];
    for (const r of rows) {
      const n = byId.get(r.id);
      if (r.parent_id && byId.has(r.parent_id)) byId.get(r.parent_id).children.push(n);
      else roots.push(n);
    }
    const prune = (n) => { n.children = n.children.filter((c) => !scope || scope.has(c.id) || (prune(c), c.children.length)); return n; };
    let tree = roots;
    if (scope) tree = roots.filter((n) => scope.has(n.id) || (prune(n), n.children.length));
    ok(res, { tree });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.get("/locations/:id", async (req, res) => {
  try {
    const row = await models.rental_locations.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!row) return res.status(404).json({ ok: false, message: "Location not found" });
    ok(res, { location: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/locations", async (req, res) => {
  try {
    const b = req.body || {};
    const kind = String(b.kind || "hub").toLowerCase();
    if (!(kind in KIND_PARENT)) return res.status(400).json({ ok: false, message: "kind must be city, hub or yard" });
    if (!b.name) return res.status(400).json({ ok: false, message: "name is required" });
    const needParent = KIND_PARENT[kind];
    let parent_id = b.parent_id ? Number(b.parent_id) : null;
    if (needParent) {
      if (!parent_id) return res.status(400).json({ ok: false, message: `a ${kind} needs a ${needParent} as its parent` });
      const p = await models.rental_locations.findOne({ where: { tenant_id: req.tenantId, id: parent_id } });
      if (!p) return res.status(400).json({ ok: false, message: "parent location not found" });
      if (p.kind !== needParent) return res.status(400).json({ ok: false, message: `a ${kind}'s parent must be a ${needParent}, not a ${p.kind}` });
    } else { parent_id = null; }
    if (b.code) {
      const dup = await models.rental_locations.findOne({ where: { tenant_id: req.tenantId, code: b.code } });
      if (dup) return res.status(409).json({ ok: false, message: "code already in use" });
    }
    const row = await models.rental_locations.create({
      tenant_id: req.tenantId, parent_id, kind, code: b.code || null, name: b.name,
      address: b.address || null, city: b.city || null, state: b.state || null, pincode: b.pincode || null,
      lat: b.lat != null ? b.lat : null, lng: b.lng != null ? b.lng : null,
      contact_name: b.contact_name || null, contact_phone: b.contact_phone || null,
      is_pickup_point: b.is_pickup_point != null ? (b.is_pickup_point ? 1 : 0) : 1,
      active: b.active != null ? (b.active ? 1 : 0) : 1,
    });
    await ops.audit(req.tenantId, adminActor(req), "rental_location", row.id, "create", null, row.toJSON());
    ok(res, { location: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.patch("/locations/:id", async (req, res) => {
  try {
    const row = await models.rental_locations.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!row) return res.status(404).json({ ok: false, message: "Location not found" });
    const b = req.body || {}; const before = row.toJSON();
    for (const f of ["name", "address", "city", "state", "pincode", "lat", "lng", "contact_name", "contact_phone"]) if (b[f] !== undefined) row[f] = b[f];
    if (b.code !== undefined && b.code !== row.code) {
      if (b.code) { const dup = await models.rental_locations.findOne({ where: { tenant_id: req.tenantId, code: b.code, id: { [Op.ne]: row.id } } }); if (dup) return res.status(409).json({ ok: false, message: "code already in use" }); }
      row.code = b.code || null;
    }
    if (b.is_pickup_point !== undefined) row.is_pickup_point = b.is_pickup_point ? 1 : 0;
    if (b.active !== undefined) row.active = b.active ? 1 : 0;
    row.updated_at = new Date();
    await row.save();
    await ops.audit(req.tenantId, adminActor(req), "rental_location", row.id, "update", before, row.toJSON());
    ok(res, { location: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

/** The allocation engine: ranked candidate vehicles for a location + window. */
router.post("/allocation", async (req, res) => {
  const b = req.body || {};
  const r = await runOp(res, () => ops.allocateCandidates({
    tenantId: req.tenantId, locationId: b.location_id || null,
    pickupAt: b.pickup_at, returnAt: b.return_at, vehicleClass: b.vehicle_class || null,
    priority: b.priority || "same_location_first", limit: b.limit || 50,
  }));
  if (r) ok(res, r);
});

// ---- location-scoped access grants (Ahmedabad-supervisor control) ----
router.get("/user-locations", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.admin_user_id) where.admin_user_id = Number(req.query.admin_user_id);
    const grants = await models.rental_user_locations.findAll({ where, order: [["admin_user_id", "ASC"]] });
    ok(res, { grants });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/user-locations", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.admin_user_id || !b.location_id) return res.status(400).json({ ok: false, message: "admin_user_id and location_id are required" });
    const loc = await models.rental_locations.findOne({ where: { tenant_id: req.tenantId, id: Number(b.location_id) } });
    if (!loc) return res.status(400).json({ ok: false, message: "location not found" });
    const [grant] = await models.rental_user_locations.findOrCreate({
      where: { tenant_id: req.tenantId, admin_user_id: Number(b.admin_user_id), location_id: Number(b.location_id) },
      defaults: { access_level: b.access_level || "operate" },
    });
    if (b.access_level && grant.access_level !== b.access_level) { grant.access_level = b.access_level; await grant.save(); }
    await ops.audit(req.tenantId, adminActor(req), "rental_user_location", grant.id, "grant", null, grant.toJSON());
    ok(res, { grant });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.delete("/user-locations/:id", async (req, res) => {
  try {
    const g = await models.rental_user_locations.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!g) return res.status(404).json({ ok: false, message: "grant not found" });
    const before = g.toJSON(); await g.destroy();
    await ops.audit(req.tenantId, adminActor(req), "rental_user_location", before.id, "revoke", before, null);
    ok(res, { revoked: before.id });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});



// ================================================================
// R2 - GPS Integration Layer: ingest, devices, live map, geofences,
// alerts, sweeps. Provider-agnostic: /gps/ingest funnels every vendor.
// ================================================================
const gps = require("../services/rental-gps");

async function runGps(res, fn) {
  try { return await fn(); }
  catch (e) {
    if (e instanceof gps.GpsError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; }
    if (e instanceof ops.OpError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; }
    res.status(500).json({ ok: false, message: e.message }); return null;
  }
}

/** Provider-agnostic ping ingest. Body: {provider, payload} or a raw payload. */
router.post("/gps/ingest", async (req, res) => {
  const b = req.body || {};
  const provider = b.provider || req.query.provider || "generic";
  const payload = b.payload || b;
  const r = await runGps(res, () => gps.ingest({ tenantId: req.tenantId, provider, payload }));
  if (r) ok(res, r);
});

router.get("/gps/devices", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.unassigned === "1") where.vehicle_id = null;
    const devices = await models.rental_gps_devices.findAll({ where, order: [["id", "DESC"]] });
    ok(res, { devices });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/gps/devices", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.device_uid) return res.status(400).json({ ok: false, message: "device_uid is required" });
    const provider = b.provider || "generic";
    const dup = await models.rental_gps_devices.findOne({ where: { tenant_id: req.tenantId, provider, device_uid: String(b.device_uid) } });
    if (dup) return res.status(409).json({ ok: false, message: "device already registered" });
    const row = await models.rental_gps_devices.create({
      tenant_id: req.tenantId, provider, device_uid: String(b.device_uid), sim_number: b.sim_number || null,
      label: b.label || `${provider}:${b.device_uid}`, vehicle_id: b.vehicle_id || null, active: b.active != null ? (b.active ? 1 : 0) : 1,
    });
    await ops.audit(req.tenantId, adminActor(req), "rental_gps_device", row.id, "register", null, row.toJSON());
    ok(res, { device: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.patch("/gps/devices/:id", async (req, res) => {
  try {
    const row = await models.rental_gps_devices.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!row) return res.status(404).json({ ok: false, message: "device not found" });
    const b = req.body || {}; const before = row.toJSON();
    if (b.vehicle_id !== undefined) row.vehicle_id = b.vehicle_id || null;
    if (b.label !== undefined) row.label = b.label;
    if (b.sim_number !== undefined) row.sim_number = b.sim_number;
    if (b.active !== undefined) row.active = b.active ? 1 : 0;
    row.updated_at = new Date(); await row.save();
    await ops.audit(req.tenantId, adminActor(req), "rental_gps_device", row.id, "update", before, row.toJSON());
    ok(res, { device: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

/** Live control-tower map: latest position + state per assigned device. */
router.get("/gps/live", async (req, res) => {
  const r = await runGps(res, () => gps.liveMap({ tenantId: req.tenantId, locationId: req.query.location_id ? Number(req.query.location_id) : null }));
  if (r) ok(res, r);
});

/** Run the overdue + offline sweeps now (also runs on a background clock). */
router.post("/gps/sweep", async (req, res) => {
  const r = await runGps(res, async () => ({
    overdue: await gps.sweepOverdue({ tenantId: req.tenantId, actor: adminActor(req) }),
    offline: await gps.sweepOffline({ tenantId: req.tenantId }),
  }));
  if (r) ok(res, r);
});

// ---- geofences ----
router.get("/geofences", async (req, res) => {
  try { ok(res, { geofences: await models.rental_geofences.findAll({ where: { tenant_id: req.tenantId }, order: [["id", "DESC"]] }) }); }
  catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/geofences", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.name) return res.status(400).json({ ok: false, message: "name is required" });
    const kind = String(b.kind || "allowed").toLowerCase();
    const hasCircle = b.center_lat != null && b.center_lng != null;
    const hasPoly = Array.isArray(b.polygon) && b.polygon.length >= 3;
    if (!hasCircle && !hasPoly) return res.status(400).json({ ok: false, message: "a geofence needs a center+radius or a polygon" });
    const row = await models.rental_geofences.create({
      tenant_id: req.tenantId, location_id: b.location_id || null, name: b.name, kind,
      center_lat: hasCircle ? b.center_lat : null, center_lng: hasCircle ? b.center_lng : null,
      radius_m: b.radius_m != null ? Number(b.radius_m) : 500, polygon: hasPoly ? b.polygon : null,
      active: b.active != null ? (b.active ? 1 : 0) : 1,
    });
    await ops.audit(req.tenantId, adminActor(req), "rental_geofence", row.id, "create", null, row.toJSON());
    ok(res, { geofence: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.patch("/geofences/:id", async (req, res) => {
  try {
    const row = await models.rental_geofences.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!row) return res.status(404).json({ ok: false, message: "geofence not found" });
    const b = req.body || {}; const before = row.toJSON();
    for (const f of ["name", "kind", "center_lat", "center_lng", "radius_m", "location_id"]) if (b[f] !== undefined) row[f] = b[f];
    if (b.polygon !== undefined) row.polygon = b.polygon;
    if (b.active !== undefined) row.active = b.active ? 1 : 0;
    row.updated_at = new Date(); await row.save();
    await ops.audit(req.tenantId, adminActor(req), "rental_geofence", row.id, "update", before, row.toJSON());
    ok(res, { geofence: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---- alerts ----
router.get("/alerts", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.open === "1") where.acknowledged = 0;
    if (req.query.kind) where.kind = req.query.kind;
    if (req.query.vehicle_id) where.vehicle_id = Number(req.query.vehicle_id);
    const alerts = await models.rental_alerts.findAll({ where, order: [["id", "DESC"]], limit: Math.min(500, Number(req.query.limit) || 200) });
    ok(res, { alerts });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/alerts/:id/ack", async (req, res) => {
  const r = await runGps(res, () => gps.ackAlert({ tenantId: req.tenantId, alertId: Number(req.params.id), actor: adminActor(req) }));
  if (r) ok(res, { alert: r });
});



// ================================================================
// R3 - Onboarding + Compliance: the gated 9-step onboarding, the
// document expiry register, police/background verification, incidents,
// and the visual damage body map.
// ================================================================
const comp = require("../services/rental-compliance");

async function runComp(res, fn) {
  try { return await fn(); }
  catch (e) {
    if (e instanceof ops.OpError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; }
    res.status(500).json({ ok: false, message: e.message }); return null;
  }
}

// ---- onboarding ----
router.get("/vehicle-onboarding", async (req, res) => {
  try {
    // every rental-configured vehicle is an onboarding subject; join its record + a light readiness count
    const cfgs = await models.rental_vehicle_config.findAll({ where: { tenant_id: req.tenantId }, order: [["vehicle_id", "ASC"]] });
    const scope = await ops.scopedLocationIds({ tenantId: req.tenantId, adminUserId: req.admin?.id, role: req.admin?.role });
    const inScope = scope ? cfgs.filter((c) => c.branch_id != null && scope.has(Number(c.branch_id))) : cfgs;
    const ids = inScope.map((c) => c.vehicle_id);
    const [rows, vehs] = await Promise.all([
      models.rental_onboarding.findAll({ where: { tenant_id: req.tenantId, vehicle_id: { [Op.in]: ids.length ? ids : [0] } } }),
      models.fleet_vehicles.findAll({ where: { tenant_id: req.tenantId, id: { [Op.in]: ids.length ? ids : [0] } } }),
    ]);
    const obBy = Object.fromEntries(rows.map((r) => [r.vehicle_id, r]));
    const vBy = Object.fromEntries(vehs.map((v) => [v.id, v]));
    const list = inScope.map((c) => {
      const v = vBy[c.vehicle_id] || {}; const ob = obBy[c.vehicle_id];
      return {
        vehicle_id: c.vehicle_id, registration_number: v.registration_number || null, brand_model: v.brand_model || null, vehicle_class: v.vehicle_class || null,
        listed: c.listed, status: ob ? ob.status : (c.listed ? "listed" : "draft"),
        submitted_at: ob ? ob.submitted_at : null,
      };
    });
    ok(res, { onboarding: list });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.get("/vehicle-onboarding/:vehicleId", async (req, res) => {
  const r = await runComp(res, () => comp.computeOnboarding({ tenantId: req.tenantId, vehicleId: Number(req.params.vehicleId) }));
  if (r) { const ob = await comp.getOrCreateOnboarding({ tenantId: req.tenantId, vehicleId: Number(req.params.vehicleId) }); ok(res, { check: r, onboarding: ob }); }
});

router.post("/vehicle-onboarding/:vehicleId/submit", async (req, res) => {
  const r = await runComp(res, () => comp.submitOnboarding({ tenantId: req.tenantId, vehicleId: Number(req.params.vehicleId), actor: adminActor(req) }));
  if (r) ok(res, r);
});

router.post("/vehicle-onboarding/:vehicleId/list", async (req, res) => {
  const r = await runComp(res, () => comp.listVehicle({ tenantId: req.tenantId, vehicleId: Number(req.params.vehicleId), actor: adminActor(req) }));
  if (r) ok(res, r);
});

router.post("/vehicle-onboarding/:vehicleId/decide", async (req, res) => {
  const b = req.body || {};
  const r = await runComp(res, () => comp.decideOnboarding({ tenantId: req.tenantId, vehicleId: Number(req.params.vehicleId), approve: !!b.approve, reason: b.reason, actor: adminActor(req) }));
  if (r) ok(res, { onboarding: r });
});

// ---- compliance documents ----
router.get("/compliance/docs", async (req, res) => {
  const st = req.query.subject_type, sid = Number(req.query.subject_id);
  if (!st || !sid) return res.status(400).json({ ok: false, message: "subject_type and subject_id are required" });
  const r = await runComp(res, () => comp.docsForSubject({ tenantId: req.tenantId, subjectType: st, subjectId: sid }));
  if (r) ok(res, { subject_type: st, subject_id: sid, docs: r });
});

router.post("/compliance/docs", async (req, res) => {
  const b = req.body || {};
  if (!b.subject_type || !b.subject_id || !b.doc_type) return res.status(400).json({ ok: false, message: "subject_type, subject_id and doc_type are required" });
  const r = await runComp(res, () => comp.upsertComplianceDoc({ tenantId: req.tenantId, subjectType: b.subject_type, subjectId: Number(b.subject_id), docType: b.doc_type, fields: b, actor: adminActor(req) }));
  if (r) ok(res, { doc: r });
});

router.post("/compliance/docs/:id/verify", async (req, res) => {
  const b = req.body || {};
  const r = await runComp(res, () => comp.verifyComplianceDoc({ tenantId: req.tenantId, id: Number(req.params.id), verified: b.verified !== false, reason: b.reason, actor: adminActor(req) }));
  if (r) ok(res, { doc: r });
});

router.post("/compliance/sweep", async (req, res) => {
  const r = await runComp(res, () => comp.sweepDocExpiry({ tenantId: req.tenantId }));
  if (r) ok(res, r);
});

// ---- verifications ----
router.get("/verifications", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    for (const k of ["subject_type", "kind", "status"]) if (req.query[k]) where[k] = req.query[k];
    if (req.query.subject_id) where.subject_id = Number(req.query.subject_id);
    const rows = await models.rental_verifications.findAll({ where, order: [["id", "DESC"]], limit: Math.min(500, Number(req.query.limit) || 200) });
    ok(res, { verifications: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/verifications", async (req, res) => {
  const b = req.body || {};
  if (!b.subject_type || !b.subject_id) return res.status(400).json({ ok: false, message: "subject_type and subject_id are required" });
  const r = await runComp(res, () => comp.createVerification({ tenantId: req.tenantId, subjectType: b.subject_type, subjectId: Number(b.subject_id), kind: b.kind, refNo: b.ref_no, provider: b.provider, notes: b.notes, actor: adminActor(req) }));
  if (r) ok(res, { verification: r });
});

router.patch("/verifications/:id", async (req, res) => {
  const b = req.body || {};
  const r = await runComp(res, () => comp.updateVerification({ tenantId: req.tenantId, id: Number(req.params.id), status: b.status, notes: b.notes, actor: adminActor(req) }));
  if (r) ok(res, { verification: r });
});

// ---- incidents ----
router.get("/incidents", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.status) where.status = req.query.status;
    if (req.query.vehicle_id) where.vehicle_id = Number(req.query.vehicle_id);
    if (req.query.booking_id) where.booking_id = Number(req.query.booking_id);
    const rows = await models.rental_incidents.findAll({ where, order: [["id", "DESC"]], limit: Math.min(500, Number(req.query.limit) || 200) });
    ok(res, { incidents: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/incidents", async (req, res) => {
  const r = await runComp(res, () => comp.createIncident({ tenantId: req.tenantId, fields: req.body || {}, actor: adminActor(req) }));
  if (r) ok(res, { incident: r });
});

router.patch("/incidents/:id", async (req, res) => {
  const r = await runComp(res, () => comp.updateIncident({ tenantId: req.tenantId, id: Number(req.params.id), fields: req.body || {}, actor: adminActor(req) }));
  if (r) ok(res, { incident: r });
});

// ---- damage body map ----
router.get("/damage-map/:bookingId", async (req, res) => {
  const r = await runComp(res, () => comp.bookingDamageMap({ tenantId: req.tenantId, bookingId: Number(req.params.bookingId) }));
  if (r) ok(res, r);
});

router.post("/inspections/:inspectionId/conditions", async (req, res) => {
  const r = await runComp(res, () => comp.addCondition({ tenantId: req.tenantId, inspectionId: Number(req.params.inspectionId), fields: req.body || {}, actor: adminActor(req) }));
  if (r) ok(res, { condition: r });
});



// ================================================================
// R4 - Finance 360: customer ledger, per-rental / per-vehicle / fleet
// profitability, cancellation fee policy, and the Rental File 360.
// ================================================================
const fin = require("../services/rental-finance");

async function runFin(res, fn) {
  try { return await fn(); }
  catch (e) {
    if (e instanceof ops.OpError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; }
    res.status(500).json({ ok: false, message: e.message }); return null;
  }
}

router.get("/finance/customer-ledger/:customerRef", async (req, res) => {
  const r = await runFin(res, () => fin.customerLedger({ tenantId: req.tenantId, customerRef: Number(req.params.customerRef) }));
  if (r) ok(res, r);
});

router.get("/finance/profitability/booking/:bookingId", async (req, res) => {
  const r = await runFin(res, () => fin.bookingProfitability({ tenantId: req.tenantId, bookingId: Number(req.params.bookingId) }));
  if (r) ok(res, r);
});

router.get("/finance/profitability/vehicle/:vehicleId", async (req, res) => {
  const r = await runFin(res, () => fin.vehicleProfitability({ tenantId: req.tenantId, vehicleId: Number(req.params.vehicleId), from: req.query.from, to: req.query.to }));
  if (r) ok(res, r);
});

router.get("/finance/profitability/fleet", async (req, res) => {
  const r = await runFin(res, () => fin.fleetProfitability({ tenantId: req.tenantId, from: req.query.from, to: req.query.to }));
  if (r) ok(res, r);
});

// ---- cancellation policy ----
router.get("/finance/cancellation-rules", async (req, res) => {
  const r = await runFin(res, () => fin.listRules({ tenantId: req.tenantId }));
  if (r) ok(res, { rules: r });
});

router.post("/finance/cancellation-rules", async (req, res) => {
  const b = req.body || {};
  const r = await runFin(res, () => fin.upsertRule({ tenantId: req.tenantId, id: b.id || null, fields: b, actor: adminActor(req) }));
  if (r) ok(res, { rule: r });
});

router.get("/finance/cancellation-quote/:bookingId", async (req, res) => {
  const r = await runFin(res, () => fin.quoteCancellation({ tenantId: req.tenantId, bookingId: Number(req.params.bookingId), noShow: req.query.no_show === "1" }));
  if (r) ok(res, r);
});

router.post("/finance/cancellation-apply/:bookingId", async (req, res) => {
  const b = req.body || {};
  const r = await runFin(res, () => fin.applyCancellation({ tenantId: req.tenantId, bookingId: Number(req.params.bookingId), noShow: !!b.no_show, reason: b.reason, actor: adminActor(req) }));
  if (r) ok(res, r);
});

// ---- Rental File 360 ----
router.get("/finance/file360/:bookingId", async (req, res) => {
  const r = await runFin(res, () => fin.rentalFile360({ tenantId: req.tenantId, bookingId: Number(req.params.bookingId) }));
  if (r) ok(res, r);
});



// ================================================================
// R5 - SaaS configuration: tenant-tunable rules (wired into the
// engines), role templates + RBAC, and notification channels.
// ================================================================
const rcfg = require("../services/rental-config");

async function runCfg(res, fn) {
  try { return await fn(); }
  catch (e) {
    if (e instanceof ops.OpError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; }
    res.status(500).json({ ok: false, message: e.message }); return null;
  }
}

router.get("/config", async (req, res) => {
  const r = await runCfg(res, () => rcfg.getConfig(req.tenantId));
  if (r) ok(res, { config: r, defaults: rcfg.DEFAULTS });
});

router.patch("/config", async (req, res) => {
  const r = await runCfg(res, () => rcfg.updateConfig({ tenantId: req.tenantId, fields: req.body || {}, actor: adminActor(req) }));
  if (r) ok(res, { config: r });
});

router.get("/config/roles", async (req, res) => {
  const r = await runCfg(res, () => rcfg.listRentalRoles({ tenantId: req.tenantId }));
  if (r) ok(res, r);
});

router.post("/config/seed-roles", async (req, res) => {
  const r = await runCfg(res, () => rcfg.seedRoleTemplates({ tenantId: req.tenantId, actor: adminActor(req) }));
  if (r) ok(res, r);
});

router.get("/config/notifications", async (req, res) => {
  const r = await runCfg(res, () => rcfg.getNotifications({ tenantId: req.tenantId }));
  if (r) ok(res, r);
});

router.put("/config/notifications", async (req, res) => {
  const b = req.body || {};
  const r = await runCfg(res, () => rcfg.updateConfig({ tenantId: req.tenantId, fields: { notifications: b.notifications || {} }, actor: adminActor(req) }));
  if (r) ok(res, { config: r });
});



// ================================================================
// R3 uploads - vehicle photos + compliance-doc scans, through the
// shared storage layer (S3 in prod, disk locally). Photos are
// `documents` rows (owner_type rental_photo); a doc scan attaches to
// the compliance register (doc_id link).
// ================================================================
const multer = require("multer");
const store = require("../services/docstore");
const rUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: store.MAX_BYTES, files: 1 } });
const _slugCache = new Map();
async function rTenantSlug(tenantId) {
  // Never guess a company: a request with none must not file into tenant 1's folders.
  const id = Number(tenantId);
  if (!id) throw new Error("Choose a company first. Add tenant_id to the request.");
  if (_slugCache.has(id)) return _slugCache.get(id);
  const t = await models.tenants.findByPk(id);
  const slug = t ? t.slug : `tenant-${id}`;
  _slugCache.set(id, slug);
  return slug;
}
const PHOTO_SLOTS = ["front", "back", "left", "right", "interior", "odometer"];
const fileUrl = (id) => `/admin/v1/docs/${id}/file`;

/** List a vehicle's onboarding photos, one per slot, with a viewable URL. */
router.get("/vehicles/:vehicleId/photos", async (req, res) => {
  try {
    const rows = await models.documents.findAll({ where: { tenant_id: req.tenantId, owner_type: "rental_photo", owner_id: Number(req.params.vehicleId) }, order: [["id", "ASC"]] });
    ok(res, { slots: PHOTO_SLOTS, photos: rows.map((d) => ({ id: d.id, slot: d.slot, original_name: d.original_name, url: fileUrl(d.id), uploaded_at: d.created_at })) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

/** Upload one stamped photo for a vehicle into a named slot (supersedes prior). */
router.post("/vehicles/:vehicleId/photos", (req, res) => {
  rUpload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ ok: false, message: err.code === "LIMIT_FILE_SIZE" ? "File exceeds the 10 MB limit" : err.message });
    try {
      const vehicleId = Number(req.params.vehicleId);
      const slot = String((req.body || {}).slot || "").toLowerCase();
      if (!PHOTO_SLOTS.includes(slot)) return res.status(400).json({ ok: false, message: "slot must be one of: " + PHOTO_SLOTS.join(", ") });
      const problem = docTypeProblem(req.file) || store.validate(req.file);
      if (problem) return res.status(400).json({ ok: false, message: problem });
      const veh = await models.fleet_vehicles.findOne({ where: { tenant_id: req.tenantId, id: vehicleId } });
      if (!veh) return res.status(404).json({ ok: false, message: "vehicle not found" });
      const slug = await rTenantSlug(req.tenantId);
      const written = await store.write({ tenantSlug: slug, ownerType: "rental_photo", ownerId: vehicleId, file: req.file });
      // one row per slot: supersede any previous photo in this slot
      await models.documents.destroy({ where: { tenant_id: req.tenantId, owner_type: "rental_photo", owner_id: vehicleId, slot } });
      const row = await models.documents.create({
        tenant_id: req.tenantId, owner_type: "rental_photo", owner_id: vehicleId, slot,
        original_name: req.file.originalname, stored_name: written.stored_name, rel_path: written.rel_path,
        storage: written.storage, ext: written.ext, mime: written.mime, size_bytes: written.size_bytes,
        checksum_sha256: written.checksum_sha256, uploaded_by: req.admin?.email || String(req.admin?.id || ""),
      });
      await ops.audit(req.tenantId, adminActor(req), "rental_photo", row.id, "upload", null, { vehicle_id: vehicleId, slot });
      ok(res, { photo: { id: row.id, slot, url: fileUrl(row.id) } });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });
});

// ---- trip evidence: handover + return photos on a booking (ported from Yug P0) ----
// One photo per slot, "<stage>:<angle>". Handover and return both refuse to run
// until the minimum (rental-config handover_min_photos / return_min_photos) is on
// file, so the office can no longer hand a car over or take it back blind.
const TRIP_ANGLES = ["front", "back", "left", "right", "interior", "odometer", "fuel", "damage1", "damage2", "damage3"];
const TRIP_STAGES = { handover: ["confirmed", "ready"], return: ["active", "overdue", "extension_requested"] };

router.get("/trip-photos/:bookingId", async (req, res) => {
  try {
    const bookingId = Number(req.params.bookingId);
    const bk = await models.rental_bookings.findOne({ where: { tenant_id: req.tenantId, id: bookingId }, attributes: ["id"] });
    if (!bk) return res.status(404).json({ ok: false, message: "booking not found" });
    const rows = await models.documents.findAll({ where: { tenant_id: req.tenantId, owner_type: "rental_trip_photo", owner_id: bookingId }, order: [["id", "ASC"]] });
    let cfg = {}; try { cfg = await require("../services/rental-config").getConfig(req.tenantId); } catch (_) { /* defaults */ }
    ok(res, {
      angles: TRIP_ANGLES,
      min: { handover: Number(cfg.handover_min_photos ?? 4), return: Number(cfg.return_min_photos ?? 4) },
      photos: rows.map((d) => ({ id: d.id, slot: d.slot, url: fileUrl(d.id), uploaded_at: d.created_at, by: d.uploaded_by })),
    });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

router.post("/trip-photos/:bookingId", (req, res) => {
  rUpload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ ok: false, message: err.code === "LIMIT_FILE_SIZE" ? "File exceeds the 10 MB limit" : err.message });
    try {
      const bookingId = Number(req.params.bookingId);
      const [stage, angle] = String((req.body || {}).slot || "").toLowerCase().split(":");
      if (!TRIP_STAGES[stage] || !TRIP_ANGLES.includes(angle)) return res.status(400).json({ ok: false, message: `slot must be handover:<angle> or return:<angle>, angle one of: ${TRIP_ANGLES.join(", ")}` });
      const problem = docTypeProblem(req.file) || store.validate(req.file);
      if (problem) return res.status(400).json({ ok: false, message: problem });
      // judged from the bytes, not the browser's claim: a PDF renamed .jpg is refused
      const kind = store.sniff(req.file.buffer, req.file.originalname);
      if (!kind || !/^image\//.test(kind.mime)) return res.status(400).json({ ok: false, message: "Trip photos must be images (JPG, PNG, WEBP or HEIC)." });
      const bk = await models.rental_bookings.findOne({ where: { tenant_id: req.tenantId, id: bookingId } });
      if (!bk) return res.status(404).json({ ok: false, message: "booking not found" });
      // evidence is taken at the moment it describes: handover photos before the car leaves, return photos while it is out
      if (!TRIP_STAGES[stage].includes(bk.status)) return res.status(409).json({ ok: false, code: "WRONG_STAGE", message: `${stage === "handover" ? "Handover" : "Return"} photos can't be added to a ${bk.status} booking.` });
      const slot = `${stage}:${angle}`;
      const slug = await rTenantSlug(req.tenantId);
      const written = await store.write({ tenantSlug: slug, ownerType: "rental_trip_photo", ownerId: bookingId, file: req.file });
      // one photo per slot: a retake replaces the earlier one, bytes included
      const prev = await models.documents.findAll({ where: { tenant_id: req.tenantId, owner_type: "rental_trip_photo", owner_id: bookingId, slot } });
      for (const d of prev) { await store.remove(d).catch(() => {}); await d.destroy(); }
      const row = await models.documents.create({
        tenant_id: req.tenantId, owner_type: "rental_trip_photo", owner_id: bookingId, slot,
        original_name: req.file.originalname, stored_name: written.stored_name, rel_path: written.rel_path,
        storage: written.storage, ext: written.ext, mime: written.mime, size_bytes: written.size_bytes,
        checksum_sha256: written.checksum_sha256, uploaded_by: req.admin?.email || String(req.admin?.id || ""),
      });
      await ops.audit(req.tenantId, adminActor(req), "rental_trip_photo", row.id, "upload", null, { booking_id: bookingId, slot });
      ok(res, { photo: { id: row.id, slot, url: fileUrl(row.id) } });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });
});

/** Upload a compliance-document scan and attach it to the compliance register. */
router.post("/compliance/upload", (req, res) => {
  rUpload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ ok: false, message: err.code === "LIMIT_FILE_SIZE" ? "File exceeds the 10 MB limit" : err.message });
    try {
      const b = req.body || {};
      const subjectType = b.subject_type, subjectId = Number(b.subject_id), docType = b.doc_type;
      if (!subjectType || !subjectId || !docType) return res.status(400).json({ ok: false, message: "subject_type, subject_id and doc_type are required" });
      const problem = docTypeProblem(req.file) || store.validate(req.file);
      if (problem) return res.status(400).json({ ok: false, message: problem });
      const slug = await rTenantSlug(req.tenantId);
      const ownerType = `rental_${subjectType}_doc`;
      const written = await store.write({ tenantSlug: slug, ownerType, ownerId: subjectId, file: req.file });
      const doc = await models.documents.create({
        tenant_id: req.tenantId, owner_type: ownerType, owner_id: subjectId, slot: docType,
        original_name: req.file.originalname, stored_name: written.stored_name, rel_path: written.rel_path,
        storage: written.storage, ext: written.ext, mime: written.mime, size_bytes: written.size_bytes,
        checksum_sha256: written.checksum_sha256, doc_no: b.doc_no || null, expires_on: b.expires_on || null,
        uploaded_by: req.admin?.email || String(req.admin?.id || ""),
      });
      const cd = await comp.upsertComplianceDoc({ tenantId: req.tenantId, subjectType, subjectId, docType, fields: { doc_no: b.doc_no, expires_on: b.expires_on, doc_id: doc.id, status: "pending" }, actor: adminActor(req) });
      ok(res, { doc_id: doc.id, url: fileUrl(doc.id), compliance: cd });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });
});



// ================================================================
// R3 onboarding step 0 - bring a fleet vehicle INTO the rental module
// (create its rental_vehicle_config). Without this the onboarding
// checklist has nothing to attach to.
// ================================================================

/** Fleet vehicles not yet configured for rental (candidates to onboard). */
router.get("/fleet-available", async (req, res) => {
  try {
    const cfgs = await models.rental_vehicle_config.findAll({ where: { tenant_id: req.tenantId }, attributes: ["vehicle_id"] });
    const taken = new Set(cfgs.map((c) => c.vehicle_id));
    const vehs = await models.fleet_vehicles.findAll({ where: { tenant_id: req.tenantId }, order: [["id", "ASC"]] });
    const available = vehs.filter((v) => !taken.has(v.id)).map((v) => ({
      vehicle_id: v.id, registration_number: v.registration_number, brand_model: v.brand_model, vehicle_class: v.vehicle_class, fuel_type: v.fuel_type, seats: v.seats,
    }));
    ok(res, { available });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

/** Add a fleet vehicle to the rental fleet: create (or update) its config + state. */
router.post("/vehicles", async (req, res) => {
  try {
    const b = req.body || {};
    const vehicleId = Number(b.vehicle_id);
    if (!vehicleId) return res.status(400).json({ ok: false, message: "vehicle_id is required" });
    const veh = await models.fleet_vehicles.findOne({ where: { tenant_id: req.tenantId, id: vehicleId } });
    if (!veh) return res.status(404).json({ ok: false, message: "fleet vehicle not found" });
    const fields = {
      branch_id: b.branch_id || null,
      fuel_policy: b.fuel_policy || "full_to_full",
      deposit_default: b.deposit_default != null ? b.deposit_default : null,
      allowed_km_day: b.allowed_km_day != null ? b.allowed_km_day : null,
      registration_type: "self_drive_rental",
      listed: 0, status: 1,
    };
    let cfg = await models.rental_vehicle_config.findOne({ where: { tenant_id: req.tenantId, vehicle_id: vehicleId } });
    if (cfg) { Object.assign(cfg, fields); cfg.updated_at = new Date(); await cfg.save(); }
    else cfg = await models.rental_vehicle_config.create({ tenant_id: req.tenantId, vehicle_id: vehicleId, ...fields });
    const [state] = await models.rental_vehicle_state.findOrCreate({ where: { tenant_id: req.tenantId, vehicle_id: vehicleId }, defaults: { tenant_id: req.tenantId, vehicle_id: vehicleId, rental_status: "available" } });
    await ops.audit(req.tenantId, adminActor(req), "rental_vehicle_config", cfg.id, "onboard", null, cfg.toJSON());
    ok(res, { config: cfg, state });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});


// ================================================================
// R6 - Operations board: today's counts + a 30-day calendar of cars
// out. One read powers the ops dashboard (Dashboard B).
// ================================================================
router.get("/ops-board", async (req, res) => {
  try {
    const tid = req.tenantId;
    const OUT = ["confirmed", "ready", "handover", "active", "extension_requested", "overdue"];
    const ONTRIP = ["handover", "active", "extension_requested"];
    const PENDING = ["draft", "pending_kyc", "pending_payment", "inquiry"];
    const now = Date.now();
    const day0 = new Date(); day0.setHours(0, 0, 0, 0);
    const startMs = day0.getTime(), dayMs = 86400000;
    const windowEnd = startMs + 30 * dayMs;

    const rows = await models.rental_bookings.findAll({
      where: { tenant_id: tid },
      attributes: ["id", "booking_no", "vehicle_id", "customer_ref", "pickup_at", "return_at", "actual_return_at", "status", "total"],
      order: [["pickup_at", "ASC"]], limit: 2000,
    });
    let openInquiries = 0;
    try { openInquiries = await models.rental_inquiries.count({ where: { tenant_id: tid, lead_status: { [Op.in]: ["new", "open", "contacted", "quoted"] } } }); } catch (_) {}

    const ms = (d) => (d ? new Date(d).getTime() : 0);
    const sameDay = (a, b) => Math.floor((a - startMs) / dayMs) === b;

    const counts = { upcoming: 0, pending: 0, on_trip: 0, returning_today: 0, overdue: 0, cancelled_30d: 0, completed_30d: 0, inquiries: openInquiries, revenue_30d: 0 };
    for (const b of rows) {
      const st = b.status, p = ms(b.pickup_at), r = ms(b.return_at);
      if (st === "cancelled" || st === "no_show") { if (ms(b.actual_return_at || b.return_at) >= now - 30 * dayMs) counts.cancelled_30d++; continue; }
      if (st === "completed") { if (ms(b.actual_return_at || b.return_at) >= now - 30 * dayMs) { counts.completed_30d++; counts.revenue_30d += Number(b.total || 0); } continue; }
      if (PENDING.includes(st)) counts.pending++;
      if ((st === "confirmed" || st === "ready") && p >= startMs) counts.upcoming++;
      if (ONTRIP.includes(st)) counts.on_trip++;
      if (st === "overdue" || (ONTRIP.includes(st) && r < now)) counts.overdue++;
      if (OUT.includes(st) && r >= startMs && r < startMs + dayMs) counts.returning_today++;
    }

    // 30-day calendar: cars out, pickups, returns per day
    const localDate = (mv) => { const dt = new Date(mv); return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`; };
    const cal = [];
    for (let i = 0; i < 30; i++) {
      const dStart = startMs + i * dayMs, dEnd = dStart + dayMs;
      let out = 0, pick = 0, ret = 0;
      for (const b of rows) {
        if (!OUT.includes(b.status)) continue;
        const p = ms(b.pickup_at), r = ms(b.return_at);
        if (p < dEnd && r >= dStart) out++;
        if (p >= dStart && p < dEnd) pick++;
        if (r >= dStart && r < dEnd) ret++;
      }
      cal.push({ date: localDate(dStart), cars_out: out, pickups: pick, returns: ret });
    }

    // lightweight bookings in the window for day-detail on the client
    const win = rows.filter((b) => OUT.includes(b.status) && ms(b.pickup_at) < windowEnd && ms(b.return_at) >= startMs)
      .map((b) => ({ id: b.id, booking_no: b.booking_no, vehicle_id: b.vehicle_id, customer_ref: b.customer_ref, pickup_at: b.pickup_at, return_at: b.return_at, status: b.status }));

    ok(res, { as_of: new Date().toISOString(), counts, calendar: cal, window_bookings: win });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});



// ================================================================
// R6 - Partner network (vendor economy) on the shared Vendor Master:
// onboarding, wallet, duty push, settlement. vendor_id = vendors.id.
// ================================================================
const vend = require("../services/rental-vendor");
async function runV(res, fn) {
  try { return await fn(); }
  catch (e) { if (e instanceof ops.OpError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; } res.status(500).json({ ok: false, message: e.message }); return null; }
}

/** Vendor Master rows that are not in the partner network yet (join an existing supplier). */
router.get("/vendors/joinable", async (req, res) => {
  const r = await runV(res, () => vend.joinableVendors({ tenantId: req.tenantId, q: req.query.q }));
  if (r) ok(res, { vendors: r });
});
router.get("/vendors", async (req, res) => {
  const r = await runV(res, () => vend.listVendors({ tenantId: req.tenantId, status: req.query.status, city: req.query.city }));
  if (r) ok(res, { vendors: r });
});
router.post("/vendors", async (req, res) => {
  const r = await runV(res, () => vend.onboardVendor({ tenantId: req.tenantId, fields: req.body || {}, actor: adminActor(req) }));
  if (r) ok(res, { vendor: r });
});
router.post("/vendors/:id/decide", async (req, res) => {
  const b = req.body || {};
  const r = await runV(res, () => vend.decideVendor({ tenantId: req.tenantId, vendorId: Number(req.params.id), approve: !!b.approve, reason: b.reason, actor: adminActor(req) }));
  if (r) ok(res, { vendor: r });
});
router.get("/vendors/:id/wallet", async (req, res) => {
  const r = await runV(res, () => vend.walletLedger({ tenantId: req.tenantId, vendorId: Number(req.params.id) }));
  if (r) ok(res, r);
});
router.post("/vendors/:id/topup", async (req, res) => {
  const b = req.body || {};
  const r = await runV(res, () => vend.topUp({ tenantId: req.tenantId, vendorId: Number(req.params.id), amount: b.amount, ref: b.ref, actor: adminActor(req) }));
  if (r) ok(res, r);
});
router.post("/vendors/:id/adjust", async (req, res) => {
  const b = req.body || {};
  const r = await runV(res, () => vend.adjust({ tenantId: req.tenantId, vendorId: Number(req.params.id), amount: b.amount, direction: b.direction || "debit", note: b.note, actor: adminActor(req) }));
  if (r) ok(res, r);
});
router.post("/vendors/:id/deduct", async (req, res) => {
  const b = req.body || {};
  const r = await runV(res, () => vend.deductFromVendor({ tenantId: req.tenantId, vendorId: Number(req.params.id), bookingId: b.booking_id, amount: b.amount, note: b.note, actor: adminActor(req) }));
  if (r) ok(res, r);
});
router.post("/vendors/:id/close-duty", async (req, res) => {
  const b = req.body || {};
  const r = await runV(res, () => vend.closeDutyWallet({ tenantId: req.tenantId, vendorId: Number(req.params.id), bookingId: b.booking_id, collectedBy: b.collected_by || "vendor", customerBill: b.customer_bill, commissionPct: b.commission_pct, actor: adminActor(req) }));
  if (r) ok(res, r);
});

// trip push
router.get("/duty-push", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId };
    if (req.query.status) where.status = req.query.status;
    const rows = await models.rental_duty_push.findAll({ where, order: [["id", "DESC"]], limit: 200 });
    const vIds = [...new Set(rows.map((r) => r.assigned_vendor_id).filter(Boolean))];
    const bIds = [...new Set(rows.map((r) => r.booking_id).filter(Boolean))];
    const cIds = [...new Set(rows.map((r) => r.customer_ref).filter(Boolean))];
    const [vs, bs, cs] = await Promise.all([
      vIds.length ? models.vendors.findAll({ where: { tenant_id: req.tenantId, id: { [Op.in]: vIds } }, attributes: ["id", "name"] }) : [],
      bIds.length ? models.rental_bookings.findAll({ where: { tenant_id: req.tenantId, id: { [Op.in]: bIds } }, attributes: ["id", "booking_no", "status"] }) : [],
      cIds.length ? models.rider_users.findAll({ where: { tenant_id: req.tenantId, id: { [Op.in]: cIds } }, attributes: ["id", "name"] }) : [],
    ]);
    const vN = Object.fromEntries(vs.map((v) => [v.id, v.name])), bN = Object.fromEntries(bs.map((b) => [b.id, b])), cN = Object.fromEntries(cs.map((c) => [c.id, c.name]));
    ok(res, { pushes: rows.map((r) => ({ ...r.toJSON(), assigned_vendor_name: vN[r.assigned_vendor_id] || null, booking_no: bN[r.booking_id]?.booking_no || null, booking_status: bN[r.booking_id]?.status || null, customer_name: cN[r.customer_ref] || null })) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.post("/duty-push", async (req, res) => {
  const b = req.body || {};
  const r = await runV(res, () => vend.createPush({ tenantId: req.tenantId, bookingId: b.booking_id, locationId: b.location_id, city: b.city, vehicleClass: b.vehicle_class, pickupAt: b.pickup_at, returnAt: b.return_at, vendorRate: b.vendor_rate, actor: adminActor(req) }));
  if (r) ok(res, r);
});
router.get("/duty-push/:id/offers", async (req, res) => {
  try {
    const offers = await models.rental_duty_offers.findAll({ where: { tenant_id: req.tenantId, push_id: Number(req.params.id) } });
    const vids = offers.map((o) => o.vendor_id);
    const vendors = vids.length ? await models.vendors.findAll({ where: { tenant_id: req.tenantId, id: { [Op.in]: vids } } }) : [];
    const vBy = Object.fromEntries(vendors.map((v) => [v.id, v.name]));
    ok(res, { offers: offers.map((o) => ({ ...o.toJSON(), vendor_name: vBy[o.vendor_id] || ("#" + o.vendor_id) })) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.post("/duty-push/:id/accept", async (req, res) => {
  const b = req.body || {};
  const r = await runV(res, () => require("../services/rental-apps").vendorAcceptDuty({ tenantId: req.tenantId, pushId: Number(req.params.id), vendorId: Number(b.vendor_id), vehicleId: b.vehicle_id ? Number(b.vehicle_id) : null }));
  if (r) ok(res, { push: r.push, booking: r.booking ? { id: r.booking.id, booking_no: r.booking.booking_no, status: r.booking.status, total: Number(r.booking.total) } : null });
});
/** A partner's cars and whether each can serve this duty (class, listed, free for the window). */
router.get("/duty-push/:id/cars", async (req, res) => {
  const r = await runV(res, async () => {
    const push = await models.rental_duty_push.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!push) throw new ops.OpError(404, "NOT_FOUND", "duty not found");
    return require("../services/rental-apps").vendorCarsFor({ tenantId: req.tenantId, vendorId: Number(req.query.vendor_id), push });
  });
  if (r) ok(res, { cars: r });
});
router.post("/duty-push/expire", async (req, res) => {
  const r = await runV(res, () => vend.expirePushes({ tenantId: req.tenantId }));
  if (r) ok(res, r);
});

// settlement
router.post("/settlements/run", async (req, res) => {
  const r = await runV(res, () => vend.settlementRun({ tenantId: req.tenantId, actor: adminActor(req) }));
  if (r) ok(res, { run: r });
});
router.get("/settlements/runs", async (req, res) => {
  const r = await runV(res, () => vend.listRuns({ tenantId: req.tenantId }));
  if (r) ok(res, { runs: r });
});



// ================================================================
// R6 - Identity adapter layer, customer 360, agreement OTP sign.
// ================================================================
const ident = require("../services/rental-identity");
const jwtLib = require("jsonwebtoken");
async function runI(res, fn) { try { return await fn(); } catch (e) { if (e instanceof ops.OpError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; } res.status(500).json({ ok: false, message: e.message }); return null; } }

router.post("/identity/check", async (req, res) => {
  const b = req.body || {};
  if (!b.subject_type || !b.subject_id || !b.kind) return res.status(400).json({ ok: false, message: "subject_type, subject_id and kind required" });
  const r = await runI(res, () => ident.runCheck({ tenantId: req.tenantId, subjectType: b.subject_type, subjectId: Number(b.subject_id), kind: b.kind, input: { number: b.number, dob: b.dob, name: b.name }, actor: adminActor(req) }));
  if (r) ok(res, { check: r, provider: ident.provider() });
});
router.get("/identity/:subjectType/:subjectId", async (req, res) => {
  const r = await runI(res, () => ident.checksFor({ tenantId: req.tenantId, subjectType: req.params.subjectType, subjectId: Number(req.params.subjectId) }));
  if (r) ok(res, { checks: r });
});
router.get("/customer-search", async (req, res) => {
  const r = await runI(res, () => ident.searchCustomers({ tenantId: req.tenantId, q: req.query.q }));
  if (r) ok(res, { results: r });
});
router.get("/customer-360/:ref", async (req, res) => {
  const r = await runI(res, () => ident.customer360({ tenantId: req.tenantId, customerRef: Number(req.params.ref) }));
  if (r) ok(res, r);
});
router.post("/customer-360/:ref/blacklist", async (req, res) => {
  const b = req.body || {};
  const r = await runI(res, () => ident.setBlacklist({ tenantId: req.tenantId, customerRef: Number(req.params.ref), blocked: b.blocked !== false, reason: b.reason, actor: adminActor(req) }));
  if (r) ok(res, r);
});

// agreement OTP sign (normal OTP mode; Aadhaar eSign is a provider swap)
router.post("/agreements/:bookingId/otp", async (req, res) => {
  try {
    const bk = await models.rental_bookings.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.bookingId) } });
    if (!bk) return res.status(404).json({ ok: false, message: "booking not found" });
    const cust = bk.customer_ref ? await models.rider_users.findOne({ where: { tenant_id: req.tenantId, id: bk.customer_ref } }) : null;
    if (!cust || !cust.phone) return res.status(422).json({ ok: false, code: "NO_PHONE", message: "the renter has no mobile number on file" });
    // QA-2026-11 P0-11: 6-digit crypto code, stored hashed and bound to this booking
    const code = await require("../services/etms-ops").issueAppOtp({ tenantId: req.tenantId, role: "agr", phone: cust.phone, identityId: bk.id, ttlSecs: 300 });
    // the tenant's own SMS / WhatsApp provider delivers the code (Notification Center, event rental.agreement_otp)
    const sent = await ops.fire(req.tenantId, "rental.agreement_otp", { booking_id: bk.id, vars: { otp: code, valid_minutes: "5" } });
    // emit() returns outbox ids plus a count per final status; read the rows to
    // know which channels really carried the code. "dry_run" means a provider is
    // in test mode: rendered, not delivered, so it is not counted as sent.
    const ids = (sent && Array.isArray(sent.rows)) ? sent.rows.filter((x) => Number.isFinite(Number(x))) : [];
    const outRows = ids.length ? await models.notif_outbox.findAll({ where: { id: { [Op.in]: ids } }, attributes: ["id", "channel", "status"] }) : [];
    const LIVE = ["sent", "queued", "sending", "scheduled"];
    const live = outRows.filter((x) => LIVE.includes(String(x.status)));
    const statuses = (sent && sent.counts) || {};
    const why = statuses.skipped_no_template ? "no_template" : statuses.dry_run ? "test_mode" : statuses.skipped_no_contact ? "no_contact" : statuses.failed ? "failed" : (sent && sent.ok === false) ? "error" : outRows.length ? "not_sent" : "no_rule";
    const out = { ttl_secs: 300, phone_last4: String(cust.phone).slice(-4), delivery: { queued: live.length, channels: [...new Set(live.map((x) => x.channel).filter(Boolean))], reason: live.length ? null : why, statuses } };
    if (process.env.RENTAL_DEV_OTP === "1") out.dev_otp = code;
    ok(res, out);
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.post("/agreements/:bookingId/sign", async (req, res) => {
  const b = req.body || {};
  try {
    const bk = await models.rental_bookings.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.bookingId) } });
    if (!bk) return res.status(404).json({ ok: false, message: "booking not found" });
    // 422, not 401: a 401 would sign the office user out of the console
    let row;
    try { row = await require("../services/etms-ops").checkAppOtp({ tenantId: req.tenantId, role: "agr", identityId: bk.id, otp: b.otp, badStatus: 422 }); }
    catch (e) { return res.status(e.status === 429 ? 429 : 422).json({ ok: false, code: e.code || "BAD_OTP", message: e.status === 429 ? e.message : "That code is wrong or has expired. Send a new code to the renter." }); }
    // the signer is the renter who holds the phone, never a name typed by the office
    const cust = bk.customer_ref ? await models.rider_users.findOne({ where: { tenant_id: req.tenantId, id: bk.customer_ref } }) : null;
    const signedBy = `${(cust && cust.name) || "Renter"} (OTP to ••${String(row.phone || "").slice(-4)})`;
    const r = await runI(res, () => ops.signAgreement({ tenantId: req.tenantId, bookingId: bk.id, signedBy, actor: adminActor(req) }));
    if (r) ok(res, { agreement: r, signed: true, mode: "otp" });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});



// ================================================================
// R6 - Loyalty and referral codes, report, growth alerts.
// ================================================================
const loy = require("../services/rental-loyalty");
async function runL(res, fn) { try { return await fn(); } catch (e) { if (e instanceof ops.OpError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; } res.status(500).json({ ok: false, message: e.message }); return null; } }

router.get("/loyalty/report", async (req, res) => { const r = await runL(res, () => loy.report({ tenantId: req.tenantId })); if (r) ok(res, r); });
router.get("/loyalty/referral/:ref", async (req, res) => { const r = await runL(res, () => loy.getOrCreateReferral({ tenantId: req.tenantId, customerRef: Number(req.params.ref) })); if (r) ok(res, { referral: r }); });
router.post("/loyalty/apply-referral", async (req, res) => { const b = req.body || {}; const r = await runL(res, () => loy.applyReferralAtSignup({ tenantId: req.tenantId, customerRef: Number(b.customer_ref), code: b.code, actor: adminActor(req) })); if (r) ok(res, r); });
router.post("/loyalty/issue", async (req, res) => { const b = req.body || {}; const r = await runL(res, () => loy.issueLoyalty({ tenantId: req.tenantId, customerRef: Number(b.customer_ref), bookingId: b.booking_id, actor: adminActor(req) })); if (r) ok(res, { code: r }); });
router.get("/loyalty/preview", async (req, res) => { const r = await runL(res, () => loy.previewCode({ tenantId: req.tenantId, code: req.query.code, customerRef: req.query.customer_ref ? Number(req.query.customer_ref) : null, baseFare: Number(req.query.base_fare || 0) })); if (r) ok(res, r); });
router.post("/loyalty/redeem", async (req, res) => { const b = req.body || {}; const r = await runL(res, () => loy.redeem({ tenantId: req.tenantId, code: b.code, customerRef: b.customer_ref ? Number(b.customer_ref) : null, bookingId: b.booking_id, baseFare: Number(b.base_fare || 0), actor: adminActor(req) })); if (r) ok(res, r); });
router.post("/loyalty/void", async (req, res) => { const b = req.body || {}; const r = await runL(res, () => loy.voidCode({ tenantId: req.tenantId, code: b.code, actor: adminActor(req) })); if (r) ok(res, { code: r }); });
router.post("/duty-push/:id/no-show", async (req, res) => { const r = await runL(res, () => loy.vendorNoShow({ tenantId: req.tenantId, pushId: Number(req.params.id), actor: adminActor(req) })); if (r) ok(res, r); });
router.post("/loyalty/check-duplicate", async (req, res) => { const b = req.body || {}; const r = await runL(res, () => loy.checkDuplicateBooking({ tenantId: req.tenantId, customerRef: b.customer_ref, vehicleId: b.vehicle_id, pickupAt: b.pickup_at, returnAt: b.return_at, actor: adminActor(req) })); if (r) ok(res, r); });



// ================================================================
// R6 - Rate-plan edit, follow-up SLA on inquiries, team.
// ================================================================
const bcryptY = require("bcryptjs");
const rconfigT = require("../services/rental-config");
/** Only an admin may create logins or change scopes (trust the DB role, never the token alone). */
async function requireAdmin(req, res) {
  if (["platform_admin", "org_owner", "org_admin"].includes(req.admin?.role)) return true;
  const u = await models.admin_users.findByPk(req.admin?.id, { attributes: ["role_key"] });
  const role = u?.role_key ? await models.roles.findOne({ where: { tenant_id: req.tenantId, key: u.role_key, status: 1 } }) : null;
  if (role && role.is_admin) return true;
  res.status(403).json({ ok: false, code: "ADMIN_ONLY", message: "Only an administrator can add team members or change their locations" });
  return false;
}

router.patch("/rate-plans/:id", async (req, res) => {
  try {
    const row = await models.rental_rate_plans.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
    if (!row) return res.status(404).json({ ok: false, message: "rate plan not found" });
    const b = req.body || {};
    const bad = ratePlanProblem(b);
    if (bad) return res.status(400).json({ ok: false, code: "BAD_RATE", message: bad });
    for (const k of ["name", "scope", "vehicle_id", "vehicle_class", "branch_id", "hourly_rate", "daily_rate", "weekend_rate", "weekly_rate", "monthly_rate", "extra_km_rate", "extra_hour_rate", "extra_day_rate", "km_allowance_day", "unlimited_km", "deposit", "sac_code", "gst_pct", "active"]) if (k in b) row[k] = b[k];
    row.updated_at = new Date(); await row.save();
    ok(res, { rate_plan: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// inquiry queue with follow-up SLA (age -> ok/amber/red for uncalled leads)
router.get("/inquiry-queue", async (req, res) => {
  try {
    const rows = await models.rental_inquiries.findAll({ where: { tenant_id: req.tenantId }, order: [["id", "DESC"]], limit: 300 });
    const AMBER = 30, RED = 120; // minutes
    const now = Date.now();
    const OPEN = ["new", "open", "contacted", "quoted", "booking_pending"]; // pushed to partners = still open until one accepts
    const list = rows.map((r) => {
      const ageMin = Math.round((now - new Date(r.created_at).getTime()) / 60000);
      const open = OPEN.includes(r.lead_status || "new");
      let sla = "ok";
      if (open && (r.lead_status === "new" || r.lead_status === "open")) sla = ageMin >= RED ? "red" : ageMin >= AMBER ? "amber" : "ok";
      return { ...r.toJSON(), age_min: ageMin, open, sla };
    });
    // won leads show the booking they became
    const bIds = [...new Set(list.map((x) => x.booking_id).filter(Boolean))];
    const bks = bIds.length ? await models.rental_bookings.findAll({ where: { tenant_id: req.tenantId, id: { [Op.in]: bIds } }, attributes: ["id", "booking_no", "status"] }) : [];
    const bBy = Object.fromEntries(bks.map((b) => [b.id, b]));
    for (const x of list) if (x.booking_id && bBy[x.booking_id]) { x.booking_no = bBy[x.booking_id].booking_no; x.booking_status = bBy[x.booking_id].status; }
    const counts = { total: list.length, open: list.filter((x) => x.open).length, uncalled_amber: list.filter((x) => x.sla === "amber").length, uncalled_red: list.filter((x) => x.sla === "red").length, won: list.filter((x) => x.lead_status === "won").length };
    ok(res, { inquiries: list, counts });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// team: supervisors + their location scope
router.get("/team", async (req, res) => {
  try {
    const users = await models.admin_users.findAll({ where: { tenant_id: req.tenantId }, attributes: ["id", "name", "email", "phone", "role", "role_key", "status"], order: [["id", "ASC"]] });
    const ids = users.map((u) => u.id);
    const grants = ids.length ? await models.rental_user_locations.findAll({ where: { tenant_id: req.tenantId, admin_user_id: { [Op.in]: ids } } }) : [];
    const locs = await models.rental_locations.findAll({ where: { tenant_id: req.tenantId } });
    const locName = Object.fromEntries(locs.map((l) => [l.id, l.name]));
    const gBy = {}; for (const g of grants) (gBy[g.admin_user_id] ||= []).push({ id: g.location_id, name: locName[g.location_id] || ("#" + g.location_id) });
    ok(res, { team: users.map((u) => ({ ...u.toJSON(), locations: gBy[u.id] || [] })) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.post("/team", async (req, res) => {
  try {
    const b = req.body || {};
    if (!(await requireAdmin(req, res))) return;
    if (!b.name || !b.email || !b.password) return res.status(400).json({ ok: false, message: "name, email and password required" });
    if (String(b.password).length < 8) return res.status(400).json({ ok: false, message: "the password needs at least 8 characters" });
    // only rental role templates; seeding them first means the new login gets exactly its role's modules,
    // never "everything the tenant bought" (which is what a missing role row would fall back to)
    const roleKey = b.role_key || "rental_location_supervisor";
    const allowed = new Set((rconfigT.ROLE_TEMPLATES || []).map((t) => t.key));
    if (!allowed.has(roleKey)) return res.status(400).json({ ok: false, message: "choose one of the rental roles" });
    let roleRow = await models.roles.findOne({ where: { tenant_id: req.tenantId, key: roleKey } });
    if (!roleRow) { await rconfigT.seedRoleTemplates({ tenantId: req.tenantId, actor: adminActor(req) }); roleRow = await models.roles.findOne({ where: { tenant_id: req.tenantId, key: roleKey } }); }
    if (!roleRow) return res.status(500).json({ ok: false, message: "could not set up the rental roles" });
    const dup = await models.admin_users.findOne({ where: { email: b.email } });
    if (dup) return res.status(409).json({ ok: false, message: "a user with this email exists" });
    const u = await models.admin_users.create({ tenant_id: req.tenantId, name: b.name, email: b.email, phone: b.phone || null, role: "ops_manager", role_key: roleKey, status: 1, password_hash: bcryptY.hashSync(String(b.password), 10) });
    if (Array.isArray(b.location_ids)) for (const lid of b.location_ids) await models.rental_user_locations.findOrCreate({ where: { tenant_id: req.tenantId, admin_user_id: u.id, location_id: Number(lid) }, defaults: { tenant_id: req.tenantId, admin_user_id: u.id, location_id: Number(lid), access_level: "operate" } });
    await ops.audit(req.tenantId, adminActor(req), "admin_user", u.id, "create_supervisor", null, { email: b.email, role_key: u.role_key });
    ok(res, { user: { id: u.id, name: u.name, email: u.email, role_key: u.role_key } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});
router.post("/team/:id/locations", async (req, res) => {
  try {
    if (!(await requireAdmin(req, res))) return;
    const uid = Number(req.params.id); const b = req.body || {};
    const target = await models.admin_users.findOne({ where: { tenant_id: req.tenantId, id: uid } });
    if (!target) return res.status(404).json({ ok: false, message: "team member not found" });
    await models.rental_user_locations.destroy({ where: { tenant_id: req.tenantId, admin_user_id: uid } });
    for (const lid of (b.location_ids || [])) await models.rental_user_locations.create({ tenant_id: req.tenantId, admin_user_id: uid, location_id: Number(lid), access_level: "operate" });
    ok(res, { admin_user_id: uid, locations: b.location_ids || [] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});


// ================================================================
// R6 - Booking desk: an inquiry (website, phone or app) becomes a
// booking here, or a partner duty; KYC documents are reviewed here; and
// the booking file (timeline, gates, allowed actions) feeds Reservations.
// ================================================================
const apps = require("../services/rental-apps");
async function runA(res, fn) { try { const r = await fn(); if (r !== undefined && !res.headersSent) ok(res, r); } catch (e) { if (res.headersSent) return; res.status(e.status || 500).json({ ok: false, code: e.code, message: e.message }); } }

router.get("/inquiries/:id/options", (req, res) => runA(res, async () => {
  const q = await models.rental_inquiries.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
  if (!q) throw new ops.OpError(404, "NOT_FOUND", "Inquiry not found");
  const pAt = req.query.pickup_at || q.pickup_at, rAt = req.query.return_at || q.return_at;
  if (!pAt || !rAt) throw new ops.OpError(400, "NO_WINDOW", "Set pickup and return time first");
  const al = await ops.allocateCandidates({ tenantId: req.tenantId, locationId: req.query.location_id ? Number(req.query.location_id) : null, pickupAt: pAt, returnAt: rAt, priority: "owner_priority", limit: 80 });
  const want = q.vehicle_type ? apps.carClass(q.vehicle_type, "") : null;
  const vm = await apps.vehicleMap(req.tenantId, al.candidates.map((c) => c.vehicle_id));
  const options = [];
  for (const c of al.candidates) {
    const v = vm[c.vehicle_id]; if (!v) continue;
    const partner = v.owner && v.owner.kind === "partner";
    if (partner) { c.available = false; c.reason = `Partner car (${v.owner.name}): send a duty instead`; }
    let price = null;
    if (c.available && c.rate_plan_id) { try { price = await apps.priceFor({ tenantId: req.tenantId, vehicleId: c.vehicle_id, pickupAt: pAt, returnAt: rAt, ratePlanId: c.rate_plan_id }); } catch (_) { price = null; } }
    options.push({ vehicle: v, available: c.available, reason: c.reason, match: want ? v.class_key === want : true, requested: q.vehicle_id === c.vehicle_id, price: price ? { package: price.package, base: price.base, tax: price.tax, total: price.total, deposit: price.deposit, km_included: price.km_included, rate_plan_id: price.rate_plan_id, gst_pct: price.gst_pct } : null });
  }
  options.sort((a, b) => (b.requested - a.requested) || (b.available - a.available) || (b.match - a.match));
  return { inquiry: apps.inquiryView(q), window: { pickup_at: pAt, return_at: rAt }, options };
}));
router.post("/inquiries/:id/convert", (req, res) => runA(res, async () => {
  const x = req.body || {};
  const r = await apps.convertInquiry({ tenantId: req.tenantId, inquiryId: Number(req.params.id), vehicleId: Number(x.vehicle_id), ratePlanId: x.rate_plan_id || null, agreedBase: x.agreed_base, loyaltyCode: x.loyalty_code || null, depositAmount: x.deposit, pickupAt: x.pickup_at, returnAt: x.return_at, pickupLocation: x.pickup_location, actor: adminActor(req) });
  return { booking: { id: r.booking.id, booking_no: r.booking.booking_no, status: r.booking.status, total: Number(r.booking.total) }, quote: r.quote };
}));
router.post("/inquiries/:id/push", (req, res) => runA(res, async () => {
  const x = req.body || {};
  const r = await apps.pushInquiry({ tenantId: req.tenantId, inquiryId: Number(req.params.id), vehicleClass: x.vehicle_class, city: x.city, vendorRate: x.vendor_rate, customerBase: x.customer_base, ratePlanId: x.rate_plan_id, pickupLocation: x.pickup_location, actor: adminActor(req) });
  return { push_id: r.push.id, notified: r.notified, eligible: r.eligible, accept_deadline: r.push.accept_deadline };
}));
/** KYC documents a customer uploaded from the app, newest per type, for the office to review. */
router.get("/customers/:id/kyc-docs", (req, res) => runA(res, async () => {
  const ref = Number(req.params.id);
  const docs = await models.documents.findAll({ where: { tenant_id: req.tenantId, owner_type: "rental_customer_doc", owner_id: ref }, order: [["id", "DESC"]] });
  const seen = new Set();
  const latest = docs.filter((d) => (seen.has(d.slot) ? false : seen.add(d.slot)));
  const kyc = await models.rental_customer_kyc.findOne({ where: { tenant_id: req.tenantId, customer_ref: ref } });
  const aad = await models.rental_identity_checks.findOne({ where: { tenant_id: req.tenantId, subject_type: "customer", subject_id: ref, kind: "aadhaar", status: "verified" }, order: [["id", "DESC"]] });
  return { kyc, aadhaar: aad ? { masked: aad.masked_id, ref_no: aad.ref_no, at: aad.at } : null, documents: latest.map((d) => ({ id: d.id, type: d.slot, doc_no: d.doc_no, expires_on: d.expires_on, mime: d.mime, url: `/admin/v1/docs/${d.id}/file`, uploaded_at: d.created_at })) };
}));
/** The same booking file the apps read (agreement, deposit, photos, charges, payments, extension). */
router.get("/bookings/:id/desk", (req, res) => runA(res, () => apps.bookingFile({ tenantId: req.tenantId, bookingId: Number(req.params.id), audience: "supervisor" })));
router.post("/bookings/:id/extension", (req, res) => runA(res, () => apps.decideExtension({ tenantId: req.tenantId, bookingId: Number(req.params.id), approve: (req.body || {}).approve !== false, newReturnAt: (req.body || {}).new_return_at || null, actor: adminActor(req) })));
/** Confirm a UPI reference a customer submitted from the app. */
router.post("/payments/:id/confirm", (req, res) => runA(res, async () => {
  const p = await models.rental_payments.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id) } });
  if (!p) throw new ops.OpError(404, "NOT_FOUND", "Payment not found");
  if (p.pay_status !== "submitted") throw new ops.OpError(409, "NOT_PENDING", `payment is ${p.pay_status}`);
  p.pay_status = (req.body || {}).reject ? "rejected" : "received"; p.updated_at = new Date(); await p.save();
  await ops.audit(req.tenantId, adminActor(req), "booking", p.booking_id, "payment_" + p.pay_status, null, { payment_id: p.id, amount: Number(p.amount) });
  return { payment: { id: p.id, status: p.pay_status } };
}));


module.exports = router;
