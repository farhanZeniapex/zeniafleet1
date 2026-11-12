"use strict";
/**
 * DISPATCH: the allotment board (services/dispatch.js).
 *   GET /dispatch/board                       needs a driver, needs attention, allotted plan
 *   GET /dispatch/counts                      the menu badge
 *   GET /dispatch/drivers?kind=&id=&q=        drivers for one booking / trip, with clashes
 *   GET /dispatch/vehicles?kind=&id=&q=&driver_id=   cabs for it, class and papers checked
 * kind = booking (website / phone / WhatsApp) | corporate_trip.
 * Allotting goes through the existing endpoints of each queue.
 */
const router = require("express").Router();
const D = require("../services/dispatch");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error("[dispatch]", req.method, req.path, e.message);
  return fail(res, 500, "Something went wrong: " + e.message);
});
const KINDS = ["booking", "corporate_trip"];

router.get("/board", wrap(async (req, res) => ok(res, await D.board(req.tenantId, { horizon: req.query.horizon }))));
router.get("/counts", wrap(async (req, res) => ok(res, await D.counts(req.tenantId))));

router.get("/drivers", wrap(async (req, res) => {
  const { kind, id, q } = req.query;
  if (!KINDS.includes(kind) || !Number(id)) return fail(res, 400, "kind (booking | corporate_trip) and id are required");
  const out = await D.driverOptions(req.tenantId, { kind, id: Number(id), q });
  if (!out) return fail(res, 404, "Booking not found");
  return ok(res, out);
}));

router.get("/vehicles", wrap(async (req, res) => {
  const { kind, id, q, driver_id, include } = req.query;
  if (!KINDS.includes(kind) || !Number(id)) return fail(res, 400, "kind (booking | corporate_trip) and id are required");
  const out = await D.vehicleOptions(req.tenantId, { kind, id: Number(id), q, driver_id: Number(driver_id) || null, include: Number(include) || null });
  if (!out) return fail(res, 404, "Booking not found");
  return ok(res, out);
}));

module.exports = router;
