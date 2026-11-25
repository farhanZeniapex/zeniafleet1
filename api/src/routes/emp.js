"use strict";
/**
 * ETMS Employee app API: /emp/v1. Identity tier aud:"emp": the tenant + the
 * employee come from the token, and every read/write is pinned to that
 * employee. Safety actions (SOS) delegate to services/etms-ops.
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
// QA-2026-11 P2: a non-numeric id in the path is a 400, never a database error
router.param("id", (req, res, next, v) => (/^\d+$/.test(String(v)) ? next() : res.status(400).json({ ok: false, code: "BAD_ID", message: "The id in the address is not valid" })));
const actor = (req) => ({ kind: "employee", id: req.employeeId });

// ---- auth (public) ----
// QA-2026-11 P0-11 / VN3: normalised phone, tenant from host/slug/id, IP + phone limiter
async function authArgs(req) {
  const b = req.body || {};
  const norm = normalisePhone(String(b.phone || "").trim());
  if (!norm.ok || !norm.value) throw new ops.OpError(400, "BAD_PHONE", norm.ok ? "Enter a mobile number" : norm.message);
  return { phone: norm.value, otp: String(b.otp || "").trim(), tenantId: await ops.tenantFromReq(req), req };
}
const empCard = (e) => ({ id: e.id, name: e.name, emp_code: e.emp_code, phone: e.phone, gender: e.gender, department: e.department });
router.post("/auth/request-otp", (req, res) =>
  run(res, async () => { const a = await authArgs(req); return ops.requestOtp({ role: "emp", ...a }); }));
router.post("/auth/verify-otp", async (req, res) => {
  try {
    const r = await ops.verifyOtp({ role: "emp", ...(await authArgs(req)) });
    if (r.choose_tenant) return ok(res, { choose_tenant: true, choices: r.choices.map((c) => ({ tenant_id: c.tenant_id, tenant_name: c.tenant_name, tenant_slug: c.tenant_slug, token: c.token, employee: empCard(c.identity) })) });
    ok(res, { token: r.token, employee: empCard(r.identity) });
  } catch (e) {
    if (e instanceof ops.OpError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
    fail(res, 500, e.message);
  }
});

// ---- everything below requires an employee token ----
router.use(ops.appAuth("emp"));

async function me(req) {
  const e = await models.etms_employees.findOne({ where: { tenant_id: req.tenantId, id: req.employeeId } });
  if (!e) throw new ops.OpError(404, "NOT_FOUND", "Employee not found");
  return e;
}

router.get("/me", (req, res) => run(res, async () => ({ employee: await me(req) })));

router.get("/roster", async (req, res) => {
  try {
    const where = { tenant_id: req.tenantId, employee_id: req.employeeId };
    if (req.query.from && req.query.to) where.ride_date = { [Op.between]: [req.query.from, req.query.to] };
    const roster = await models.etms_rosters.findAll({ where, order: [["ride_date", "ASC"]], include: [{ model: models.etms_shifts, attributes: ["code", "name", "direction", "is_night"] }] });
    ok(res, { roster });
  } catch (e) { fail(res, 500, e.message); }
});

router.post("/roster/book", (req, res) => run(res, async () => {
  const e = await me(req);
  const b = req.body || {};
  if (!b.ride_date || !b.shift_id || !b.direction) throw new ops.OpError(400, "BAD_REQUEST", "ride_date, shift_id and direction are required");
  // QA-2026-11: the shift must be this tenant's, and one ride per date + direction
  if (!["login", "logout"].includes(b.direction)) throw new ops.OpError(400, "BAD_REQUEST", "direction must be login or logout");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.ride_date))) throw new ops.OpError(400, "BAD_REQUEST", "ride_date must be YYYY-MM-DD");
  const shift = await models.etms_shifts.findOne({ where: { tenant_id: req.tenantId, id: Number(b.shift_id) } });
  if (!shift) throw new ops.OpError(404, "NOT_FOUND", "Shift not found");
  const other = await models.etms_rosters.findOne({ where: { tenant_id: req.tenantId, employee_id: e.id, ride_date: b.ride_date, direction: b.direction, shift_id: { [Op.ne]: shift.id }, status: { [Op.ne]: "cancelled" } } });
  if (other) throw new ops.OpError(409, "ALREADY_ROSTERED", "You already have a ride booked for this date and direction");
  const [line] = await models.etms_rosters.findOrCreate({
    where: { tenant_id: req.tenantId, employee_id: e.id, ride_date: b.ride_date, direction: b.direction, shift_id: b.shift_id },
    defaults: { tenant_id: req.tenantId, customer_id: e.customer_id, site_id: e.site_id, employee_id: e.id, shift_id: b.shift_id, ride_date: b.ride_date, direction: b.direction, pickup_point: b.pickup_point || e.pickup_point, source: "self" },
  });
  return { roster_line: line };
}));

router.post("/roster/cancel", (req, res) => run(res, async () => {
  const b = req.body || {};
  const line = await models.etms_rosters.findOne({ where: { tenant_id: req.tenantId, employee_id: req.employeeId, id: Number(b.roster_id) } });
  if (!line) throw new ops.OpError(404, "NOT_FOUND", "Roster line not found");
  line.status = "cancelled"; line.updated_at = new Date(); await line.save();
  return { roster_line: line };
}));

router.post("/leave", (req, res) => run(res, async () => {
  const e = await me(req);
  const b = req.body || {};
  if (!b.from_date || !b.to_date) throw new ops.OpError(400, "BAD_REQUEST", "from_date and to_date are required");
  if (String(b.from_date) > String(b.to_date)) throw new ops.OpError(400, "BAD_DATES", "The leave start date must be on or before the end date");
  const leave = await models.etms_leaves.create({ tenant_id: req.tenantId, customer_id: e.customer_id, employee_id: e.id, from_date: b.from_date, to_date: b.to_date, kind: b.kind || "leave", reason: b.reason || null, created_by: `emp:${e.id}` });
  return { leave };
}));

/** The employee's live trip: their stop on a dispatched/on-trip run. */
async function activeStopTrip(req) {
  const stop = await models.etms_trip_stops.findOne({
    where: { tenant_id: req.tenantId, employee_id: req.employeeId, boarding_status: { [Op.in]: ["pending", "boarded"] } },
    include: [{ model: models.etms_trips, where: { status: { [Op.in]: ["dispatched", "arriving", "on_trip"] } }, required: true }],
    order: [["id", "DESC"]],
  });
  return stop;
}

router.get("/trips/active", async (req, res) => {
  try {
    const stop = await activeStopTrip(req);
    ok(res, { trip: stop ? stop.etms_trip : null, stop_id: stop ? stop.id : null });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/trips/:id/track", (req, res) => run(res, async () => {
  // the employee must have a stop on this trip
  const stop = await models.etms_trip_stops.findOne({ where: { tenant_id: req.tenantId, trip_id: Number(req.params.id), employee_id: req.employeeId } });
  if (!stop) throw new ops.OpError(403, "NOT_YOURS", "Not your trip");
  const trip = await models.etms_trips.findByPk(Number(req.params.id));
  const last = await models.etms_gps_pings.findOne({ where: { tenant_id: req.tenantId, trip_id: Number(req.params.id) }, order: [["recorded_at", "DESC"]] });
  const driver = trip && trip.driver_id ? await models.drivers.findByPk(trip.driver_id) : null;
  return {
    vehicle: last ? { lat: last.lat, lng: last.lng, heading: last.heading } : null,
    eta: stop.eta,
    driver: driver ? { name: driver.name, phone_masked: (driver.phone_number || "").replace(/\d(?=\d{4})/g, "X"), vehicle_label: trip.vehicle_label || driver.vehicle_label } : null,
  };
}));

router.get("/trips/:id/otp", (req, res) => run(res, async () => {
  const stop = await models.etms_trip_stops.findOne({ where: { tenant_id: req.tenantId, trip_id: Number(req.params.id), employee_id: req.employeeId } });
  if (!stop) throw new ops.OpError(403, "NOT_YOURS", "Not your trip");
  if (!stop.otp_code) throw new ops.OpError(409, "NOT_READY", "Boarding OTP is issued at dispatch");
  return { otp: stop.otp_code };
}));

router.post("/trips/:id/not-coming", (req, res) => run(res, async () => {
  const b = req.body || {};
  if (!/^\d+$/.test(String(b.stop_id || ""))) throw new ops.OpError(400, "BAD_REQUEST", "stop_id is required");
  const stop = await models.etms_trip_stops.findOne({ where: { tenant_id: req.tenantId, id: Number(b.stop_id), trip_id: Number(req.params.id), employee_id: req.employeeId } });
  if (!stop) throw new ops.OpError(404, "NOT_FOUND", "Stop not found");
  // QA-2026-11 E42: "not coming" only before boarding, and only on a trip that has not finished
  if (stop.boarding_status !== "pending") throw new ops.OpError(409, "NOT_PENDING", `You are already marked ${stop.boarding_status} on this trip`);
  const trip = await models.etms_trips.findOne({ where: { tenant_id: req.tenantId, id: stop.trip_id }, attributes: ["id", "status"] });
  if (!trip || ["completed", "billed", "cancelled"].includes(trip.status)) throw new ops.OpError(409, "BAD_TRIP_STATUS", "This trip is already closed");
  stop.boarding_status = "no_show"; stop.no_show_reason = "employee cancelled"; stop.updated_at = new Date(); await stop.save();
  await ops.audit(req.tenantId, actor(req), "trip", stop.trip_id, "self_no_show", null, { stop_id: stop.id });
  return { stop };
}));

router.post("/trips/:id/feedback", (req, res) => run(res, async () => {
  await ops.audit(req.tenantId, actor(req), "trip", Number(req.params.id), "feedback", null, { rating: (req.body || {}).rating });
  return {};
}));

router.post("/trips/:id/safe-reach", (req, res) => run(res, async () => {
  await ops.ensureNoShowPhotoColumn();
  await models.etms_trip_stops.update(
    { safe_reach_confirmed_at: new Date(), updated_at: new Date() },
    { where: { tenant_id: req.tenantId, trip_id: Number(req.params.id), employee_id: req.employeeId } }
  );
  await ops.audit(req.tenantId, actor(req), "trip", Number(req.params.id), "safe_reach", null, { confirmed: true });
  return { confirmed: true };
}));

router.post("/sos", (req, res) => run(res, async () => {
  const b = req.body || {};
  const ev = await ops.raiseSos({ tenantId: req.tenantId, tripId: b.trip_id || null, kind: "employee", byId: req.employeeId, employeeId: req.employeeId, lat: b.lat, lng: b.lng, actor: actor(req) });
  return { sos_id: ev.id };
}));

router.post("/push/register", (req, res) => run(res, async () => {
  const b = req.body || {};
  if (!b.token) throw new ops.OpError(400, "BAD_REQUEST", "token is required");
  const [row] = await models.etms_push_tokens.findOrCreate({ where: { role: "emp", token: b.token }, defaults: { tenant_id: req.tenantId, role: "emp", identity_id: req.employeeId, token: b.token, platform: b.platform || null } });
  if (row) { row.tenant_id = req.tenantId; row.identity_id = req.employeeId; row.platform = b.platform || row.platform; row.updated_at = new Date(); await row.save(); }
  return {};
}));

module.exports = router;
