"use strict";
/**
 * ETMS Vendor / transporter portal: /vendor/v1. Fourth identity tier
 * (aud:"ven"): the tenant + vendor come from the token. A transporter declares
 * daily cab capacity, sees the trips allocated to it, and its payout picture.
 * Never sees another vendor's data, and never the client's sell price.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models } = require("../db");
const ops = require("../services/etms-ops");
const { normalisePhone } = require("../phone");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
async function run(res, fn) {
  try { const r = await fn(); ok(res, r); }
  catch (e) {
    if (e instanceof ops.OpError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
    fail(res, 500, e.message);
  }
}
function monthRange(period) {
  const [y, m] = String(period).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${period}-01`, `${period}-${String(last).padStart(2, "0")}`];
}

// ---- auth (public) ----
// QA-2026-11 P0-11 / VN3: normalised phone, tenant from host/slug/id, IP + phone limiter
async function authArgs(req) {
  const b = req.body || {};
  const norm = normalisePhone(String(b.phone || "").trim());
  if (!norm.ok || !norm.value) throw new ops.OpError(400, "BAD_PHONE", norm.ok ? "Enter a mobile number" : norm.message);
  return { phone: norm.value, otp: String(b.otp || "").trim(), tenantId: await ops.tenantFromReq(req), req };
}
const venCard = (v) => ({ id: v.id, name: v.name, code: v.vendor_code });
router.post("/auth/request-otp", (req, res) =>
  run(res, async () => { const a = await authArgs(req); return ops.requestOtp({ role: "ven", ...a }); }));
router.post("/auth/verify-otp", async (req, res) => {
  try {
    const r = await ops.verifyOtp({ role: "ven", ...(await authArgs(req)) });
    // QA-2026-11 VN3: the same phone in several companies returns a chooser
    if (r.choose_tenant) return ok(res, { choose_tenant: true, choices: r.choices.map((c) => ({ tenant_id: c.tenant_id, tenant_name: c.tenant_name, tenant_slug: c.tenant_slug, token: c.token, vendor: venCard(c.identity) })) });
    ok(res, { token: r.token, vendor: venCard(r.identity) });
  } catch (e) {
    if (e instanceof ops.OpError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
    fail(res, 500, e.message);
  }
});

// ---- everything below requires a vendor token ----
router.use(ops.appAuth("ven"));

router.get("/availability", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId, vendor_id: req.vendorId };
    if (req.query.from && req.query.to) where.avail_date = { [Op.between]: [req.query.from, req.query.to] };
    const rows = await models.etms_vendor_availability.findAll({ where, order: [["avail_date", "ASC"]] });
    ok(res, { availability: rows });
  } catch (e) { fail(res, 500, e.message); }
});

/** Declare (or update) capacity for a day. */
router.post("/availability", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.avail_date) return fail(res, 400, "avail_date is required");
    const [row] = await models.etms_vendor_availability.findOrCreate({
      where: { tenant_id: req.tenantId, vendor_id: req.vendorId, site_id: b.site_id || null, avail_date: b.avail_date, vehicle_type: b.vehicle_type || null },
      defaults: { tenant_id: req.tenantId, vendor_id: req.vendorId, site_id: b.site_id || null, avail_date: b.avail_date, vehicle_type: b.vehicle_type || null, cabs_declared: b.cabs_declared || 0 },
    });
    if (row) { row.cabs_declared = b.cabs_declared != null ? b.cabs_declared : row.cabs_declared; row.note = b.note ?? row.note; row.updated_at = new Date(); await row.save(); }
    ok(res, { availability: row });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/trips", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId, vendor_id: req.vendorId, cab_source: "vendor" };
    if (req.query.ride_date) where.ride_date = req.query.ride_date;
    if (req.query.status) where.status = req.query.status;
    const rows = await models.etms_trips.findAll({
      where, order: [["ride_date", "DESC"], ["id", "DESC"]], limit: 300,
      // only operational fields: no client billing amounts
      attributes: ["id", "ride_date", "direction", "shift_id", "vehicle_label", "driver_id", "seats_filled", "is_night", "status", "distance_km"],
    });
    ok(res, { trips: rows });
  } catch (e) { fail(res, 500, e.message); }
});

/** Payout picture: this vendor's billed trips in a period + total distance.
 *  The rupee payout is computed at month-close (admin billing/run); shown here
 *  once the run has marked trips billed. */
router.get("/payouts", async (req, res) => {
  try {
    if (!req.query.period) return fail(res, 400, "period (YYYY-MM) is required");
    const [from, to] = monthRange(req.query.period);
    const trips = await models.etms_trips.findAll({ where: { tenant_id: req.tenantId, vendor_id: req.vendorId, cab_source: "vendor", status: "billed", ride_date: { [Op.between]: [from, to] } } });
    const km = trips.reduce((s, t) => s + Number(t.distance_km || 0), 0);
    ok(res, { period: req.query.period, billed_trips: trips.length, total_km: Math.round(km * 100) / 100 });
  } catch (e) { fail(res, 500, e.message); }
});

module.exports = router;
