"use strict";
/**
 * ETMS Driver app API: /drv/v1. Third identity tier (aud:"drv"), same wall
 * discipline as the rider/client portals: the tenant + driver come from the
 * token, never the URL, and every trip/stop is checked to belong to this
 * driver before an operation runs. Trip mutations delegate to services/etms-ops
 * so the logic is identical to the admin console.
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

// Idempotency cache for offline driver sync retries (bounded LRU, 24h TTL)
const _idempCache = new Map();
const IDEMP_TTL_MS = 24 * 60 * 60 * 1000;
async function withIdempotency(req, fn) {
  const key = req.headers["x-idempotency-key"] || req.body?.idempotencyKey;
  if (!key) return fn();
  const cacheKey = `${req.tenantId}:${req.driverId || 0}:${key}`;
  const hit = _idempCache.get(cacheKey);
  if (hit && Date.now() - hit.at < IDEMP_TTL_MS) {
    return { ...hit.result, idempotent_replay: true };
  }
  const result = await fn();
  if (_idempCache.size >= 5000) {
    _idempCache.delete(_idempCache.keys().next().value);
  }
  _idempCache.set(cacheKey, { result, at: Date.now() });
  return result;
}
// QA-2026-11 P2: a non-numeric id in the path is a 400, never a database error
router.param("id", (req, res, next, v) => (/^\d+$/.test(String(v)) ? next() : res.status(400).json({ ok: false, code: "BAD_ID", message: "The id in the address is not valid" })));
const actor = (req) => ({ kind: "driver", id: req.driverId });

// ---- auth (public) ----
// QA-2026-11 P0-11 / VN3: normalised phone, tenant from host/slug/id, IP + phone limiter
async function authArgs(req) {
  const b = req.body || {};
  const norm = normalisePhone(String(b.phone || "").trim());
  if (!norm.ok || !norm.value) throw new ops.OpError(400, "BAD_PHONE", norm.ok ? "Enter a mobile number" : norm.message);
  return { phone: norm.value, otp: String(b.otp || "").trim(), tenantId: await ops.tenantFromReq(req), req };
}
const drvCard = (d) => ({ id: d.id, name: d.name, phone: d.phone_number, vehicle_label: d.vehicle_label });
router.post("/auth/request-otp", (req, res) =>
  run(res, async () => { const a = await authArgs(req); return ops.requestOtp({ role: "drv", ...a }); }));
router.post("/auth/verify-otp", async (req, res) => {
  try {
    const r = await ops.verifyOtp({ role: "drv", ...(await authArgs(req)) });
    if (r.choose_tenant) return ok(res, { choose_tenant: true, choices: r.choices.map((c) => ({ tenant_id: c.tenant_id, tenant_name: c.tenant_name, tenant_slug: c.tenant_slug, token: c.token, driver: drvCard(c.identity) })) });
    ok(res, { token: r.token, driver: drvCard(r.identity) });
  } catch (e) {
    if (e instanceof ops.OpError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
    fail(res, 500, e.message);
  }
});

// ---- everything below requires a driver token ----
router.use(ops.appAuth("drv"));

/** A trip must belong to this driver in this tenant. */
async function ownTrip(req, tripId) {
  const trip = await models.etms_trips.findOne({ where: { tenant_id: req.tenantId, id: Number(tripId), driver_id: req.driverId } });
  if (!trip) throw new ops.OpError(404, "NOT_FOUND", "Trip not found for this driver");
  return trip;
}
async function ownStop(req, stopId) {
  const stop = await models.etms_trip_stops.findOne({ where: { tenant_id: req.tenantId, id: Number(stopId) } });
  if (!stop) throw new ops.OpError(404, "NOT_FOUND", "Stop not found");
  await ownTrip(req, stop.trip_id); // asserts ownership
  return stop;
}

router.get("/duty/today", async (req, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const trips = await models.etms_trips.findAll({
      where: { tenant_id: req.tenantId, driver_id: req.driverId, ride_date: today, status: { [Op.in]: ["allocated", "dispatched", "arriving", "on_trip"] } },
      order: [["planned_start", "ASC"], ["id", "ASC"]],
    });
    ok(res, { trips });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/trips/:id/manifest", (req, res) => run(res, async () => {
  const trip = await ownTrip(req, req.params.id);
  // QA-2026-11 P0-9: the driver never sees the boarding code; the passenger reads it out
  const stops = await models.etms_trip_stops.findAll({ where: { tenant_id: req.tenantId, trip_id: trip.id }, order: [["seq", "ASC"]] });
  return { trip, stops: stops.map((x) => { const j = x.toJSON(); j.otp_issued = !!j.otp_code; delete j.otp_code; return j; }) };
}));

router.post("/trips/:id/start", (req, res) => run(res, () => withIdempotency(req, async () => {
  await ownTrip(req, req.params.id);
  const b = req.body || {};
  const trip = await ops.startTrip({ tenantId: req.tenantId, tripId: Number(req.params.id), actor: actor(req), lat: b.lat, lng: b.lng });
  return { trip };
})));

router.post("/stops/:id/board", (req, res) => run(res, () => withIdempotency(req, async () => {
  await ownStop(req, req.params.id);
  const b = req.body || {};
  const stop = await ops.boardStop({ tenantId: req.tenantId, stopId: Number(req.params.id), otp: b.otp, lat: b.lat, lng: b.lng, actor: actor(req) });
  return { stop };
})));

router.post("/stops/:id/no-show", (req, res) => run(res, () => withIdempotency(req, async () => {
  await ownStop(req, req.params.id);
  const b = req.body || {};
  return ops.noShowStop({
    tenantId: req.tenantId,
    stopId: Number(req.params.id),
    lat: b.lat != null ? Number(b.lat) : null,
    lng: b.lng != null ? Number(b.lng) : null,
    reason: b.reason,
    photo_url: b.photo_url || null,
    actor: actor(req),
  });
})));

router.post("/trips/:id/end", (req, res) => run(res, () => withIdempotency(req, async () => {
  await ownTrip(req, req.params.id);
  const b = req.body || {};
  const trip = await ops.endTrip({ tenantId: req.tenantId, tripId: Number(req.params.id), distance_km: b.distance_km, reason: b.reason, pending_action: b.pending_action, actor: actor(req) });
  return { trip };
})));

router.post("/gps", (req, res) => run(res, () => withIdempotency(req, async () => {
  const b = req.body || {};
  const list = Array.isArray(b) ? b : (Array.isArray(b.pings) ? b.pings : (b.trip_id ? [b] : []));
  // Process in chronological sequenceNumber order
  list.sort((a, b) => (Number(a.sequenceNumber) || 0) - (Number(b.sequenceNumber) || 0));
  // stamp the authenticated driver on every ping
  const pings = list.map((p) => ({ ...p, driver_id: req.driverId }));
  return ops.ingestGps({ tenantId: req.tenantId, pings });
})));

router.post("/panic", (req, res) => run(res, async () => {
  const b = req.body || {};
  const ev = await ops.raiseSos({ tenantId: req.tenantId, tripId: b.trip_id || null, kind: "driver", byId: req.driverId, lat: b.lat, lng: b.lng, actor: actor(req) });
  return { sos_id: ev.id };
}));

router.post("/push/register", (req, res) => run(res, async () => {
  const b = req.body || {};
  if (!b.token) throw new ops.OpError(400, "BAD_REQUEST", "token is required");
  const [row] = await models.etms_push_tokens.findOrCreate({ where: { role: "drv", token: b.token }, defaults: { tenant_id: req.tenantId, role: "drv", identity_id: req.driverId, token: b.token, platform: b.platform || null } });
  if (row) { row.tenant_id = req.tenantId; row.identity_id = req.driverId; row.platform = b.platform || row.platform; row.updated_at = new Date(); await row.save(); }
  return {};
}));

router.get("/documents", async (req, res) => {
  try {
    const d = await models.drivers.findOne({ where: { tenant_id: req.tenantId, id: req.driverId } });
    if (!d) return fail(res, 404, "Driver not found");
    ok(res, { docs: [
      { type: "Driving Licence", number: d.licence_number, expiry: d.dl_expiry },
      { type: "PSV Badge", number: d.psv_badge, expiry: d.psv_expiry },
    ] });
  } catch (e) { fail(res, 500, e.message); }
});

module.exports = router;
