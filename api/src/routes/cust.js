"use strict";
/**
 * Self-Drive Rental customer marketplace API: /cust/v1. Public identity tier
 * (aud:"cust", phone-OTP, reusing the rider_users identity). The tenant for the
 * public routes comes from the marketplace host; in dev it is passed as an
 * X-Tenant-Id header (or ?tenant_id). Authenticated routes take tenant + the
 * customer from the token. Every read/write is pinned to that customer.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models } = require("../db");
const ops = require("../services/rental-ops");
const { normalisePhone } = require("../phone");

// QA-2026-11 P0-11: a normalised 10-digit phone, or a clear 400
function cleanPhone(raw) {
  const n = normalisePhone(String(raw || "").trim());
  if (!n.ok || !n.value) throw new ops.OpError(400, "BAD_PHONE", n.ok ? "Enter a mobile number" : n.message);
  return n.value;
}

// QA-2026-11 P2: a non-numeric id in the path is a 400, never a database error
for (const k of ["id", "bookingId", "vehicleId"]) router.param(k, (req, res, next, v) => (/^\d+$/.test(String(v)) ? next() : res.status(400).json({ ok: false, code: "BAD_ID", message: "The id in the address is not valid" })));
const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
async function run(res, fn) {
  try { const r = await fn(); ok(res, r); }
  catch (e) {
    if (e instanceof ops.OpError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
    fail(res, 500, e.message);
  }
}
const marketTenant = (req) => Number(req.headers["x-tenant-id"] || req.query.tenant_id || (req.body || {}).tenant_id) || null;

// ---- public auth ----
router.post("/auth/request-otp", (req, res) => {
  const b = req.body || {};
  const tenantId = marketTenant(req);
  run(res, () => ops.custRequestOtp({ tenantId, phone: cleanPhone(b.phone), name: b.name, email: b.email, req }));
});
router.post("/auth/verify-otp", async (req, res) => {
  try {
    const b = req.body || {};
    const r = await ops.custVerifyOtp({ tenantId: marketTenant(req), phone: cleanPhone(b.phone), otp: String(b.otp || "").trim(), req });
    const c = r.customer;
    ok(res, { token: r.token, customer: { id: c.id, name: c.name, phone: c.phone, email: c.email } });
  } catch (e) {
    if (e instanceof ops.OpError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
    fail(res, 500, e.message);
  }
});

// ---- authenticated ----
router.use(ops.custAuth);

router.get("/me", async (req, res) => {
  const u = await models.rider_users.findOne({ where: { tenant_id: req.tenantId, id: req.customerId } });
  const kyc = await models.rental_customer_kyc.findOne({ where: { tenant_id: req.tenantId, customer_ref: req.customerId } });
  ok(res, { customer: u ? { id: u.id, name: u.name, phone: u.phone, email: u.email } : null, kyc: kyc || null });
});

router.post("/kyc", (req, res) => run(res, async () => ({ kyc: await ops.upsertKyc({ tenantId: req.tenantId, customerRef: req.customerId, fields: req.body || {}, actor: { kind: "customer", id: req.customerId } }) })));

// marketplace search + detail
router.get("/vehicles", (req, res) => run(res, async () => ({ vehicles: await ops.searchVehicles({ tenantId: req.tenantId, pickupAt: req.query.pickup_at, returnAt: req.query.return_at, vehicleClass: req.query.class }) })));

router.get("/vehicles/:id", (req, res) => run(res, async () => {
  const [card] = await ops.searchVehicles({ tenantId: req.tenantId, pickupAt: req.query.pickup_at, returnAt: req.query.return_at }).then((cs) => cs.filter((c) => c.vehicle_id === Number(req.params.id)));
  if (!card) throw new ops.OpError(404, "NOT_FOUND", "Vehicle not available");
  return { vehicle: card };
}));

// booking (pins customer from the token)
router.post("/bookings", (req, res) => {
  const b = req.body || {};
  run(res, async () => {
    const r = await ops.confirmBooking({
      tenantId: req.tenantId, vehicleId: b.vehicle_id, customerRef: req.customerId, ratePlanId: b.rate_plan_id,
      pickupAt: b.pickup_at, returnAt: b.return_at, addons: b.addons || [], source: "instant",
      idempotencyKey: b.idempotency_key || req.headers["idempotency-key"] || null,
      actor: { kind: "customer", id: req.customerId },
    });
    return { booking: r.booking, idempotent: r.idempotent };
  });
});

router.get("/bookings", async (req, res) => {
  const rows = await models.rental_bookings.findAll({ where: { tenant_id: req.tenantId, customer_ref: req.customerId }, order: [["id", "DESC"]], limit: 100 });
  ok(res, { bookings: rows });
});

router.get("/bookings/:id", async (req, res) => {
  const booking = await models.rental_bookings.findOne({ where: { tenant_id: req.tenantId, id: Number(req.params.id), customer_ref: req.customerId }, include: [{ model: models.rental_booking_items }] });
  if (!booking) return fail(res, 404, "Booking not found");
  ok(res, { booking });
});

module.exports = router;
