"use strict";
/**
 * Self-Drive Rental owner/host portal: /owner/v1. Identity tier aud:"own"
 * (phone-OTP, an owner is a vendors row). Owners see only their own vehicles,
 * the bookings on them, and their earnings/payouts. Same wall discipline: the
 * tenant + owner come from the token, and every read is scoped to owned vehicles.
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
const marketTenant = (req) => Number(req.headers["x-tenant-id"] || req.query.tenant_id || (req.body || {}).tenant_id) || null;

router.post("/auth/request-otp", async (req, res) => {
  try { const r = await ops.ownerRequestOtp({ tenantId: marketTenant(req), phone: cleanPhone((req.body || {}).phone), req }); ok(res, r); }
  catch (e) { res.status(e.status || 500).json({ ok: false, code: e.code, message: e.message }); }
});
router.post("/auth/verify-otp", async (req, res) => {
  try {
    const b = req.body || {};
    const r = await ops.ownerVerifyOtp({ tenantId: marketTenant(req), phone: cleanPhone(b.phone), otp: String(b.otp || "").trim(), req });
    ok(res, { token: r.token, owner: { id: r.owner.id, name: r.owner.name, phone: r.owner.phone } });
  } catch (e) {
    if (e instanceof ops.OpError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
    fail(res, 500, e.message);
  }
});

router.use(ops.ownerAuth);

router.get("/me", async (req, res) => {
  const v = await models.vendors.findOne({ where: { tenant_id: req.tenantId, id: req.ownerId } });
  ok(res, { owner: v ? { id: v.id, name: v.name, phone: v.phone, bank_account: v.bank_account, bank_ifsc: v.bank_ifsc } : null });
});

router.get("/vehicles", async (req, res) => {
  try {
    const ids = await ops.ownerVehicleIds(req.tenantId, req.ownerId);
    const vehicles = ids.length ? await models.fleet_vehicles.findAll({ where: { tenant_id: req.tenantId, id: { [Op.in]: ids } } }) : [];
    const own = await models.rental_vehicle_ownership.findAll({ where: { tenant_id: req.tenantId, owner_id: req.ownerId } });
    const termsBy = Object.fromEntries(own.map((o) => [o.vehicle_id, o]));
    ok(res, { vehicles: vehicles.map((v) => ({ id: v.id, registration_number: v.registration_number, brand_model: v.brand_model, ownership_pct: termsBy[v.id]?.ownership_pct, payout_type: termsBy[v.id]?.payout_type })) });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/bookings", async (req, res) => {
  try {
    const ids = await ops.ownerVehicleIds(req.tenantId, req.ownerId);
    const bookings = ids.length ? await models.rental_bookings.findAll({ where: { tenant_id: req.tenantId, vehicle_id: { [Op.in]: ids } }, order: [["id", "DESC"]], limit: 200 }) : [];
    ok(res, { bookings });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/earnings", async (req, res) => {
  try {
    const rows = await models.rental_owner_settlements.findAll({ where: { tenant_id: req.tenantId, owner_id: req.ownerId }, order: [["id", "DESC"]], limit: 500 });
    const total_payable = rows.filter((r) => r.payout_status === "pending").reduce((s, r) => s + Number(r.net_payable || 0), 0);
    const total_paid = rows.filter((r) => r.payout_status === "paid").reduce((s, r) => s + Number(r.net_payable || 0), 0);
    ok(res, { settlements: rows, total_payable: Math.round(total_payable * 100) / 100, total_paid: Math.round(total_paid * 100) / 100 });
  } catch (e) { fail(res, 500, e.message); }
});

module.exports = router;
