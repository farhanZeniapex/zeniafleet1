"use strict";
/**
 * ETMS shared operations. One implementation of the trip lifecycle, called by
 * three surfaces: the admin console (/admin/v1/etms), the employee app
 * (/emp/v1) and the driver app (/drv/v1). Also holds the app phone-OTP auth.
 *
 * Functions throw OpError(status, code, message); routes translate that to HTTP.
 * Every function is tenant-scoped by an explicit tenantId argument.
 */
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { Op, DataTypes } = require("sequelize");
const { models } = require("../db");

const SECRET = process.env.JWT_SECRET || "change-me-local-only";
const GEOFENCE_DEFAULT_M = 200;
const NO_SHOW_WAIT_SECS = 120;
const OTP_TTL_SECS = 300;
// QA-2026-11 P0-11: app login OTPs are 6 digits, crypto-random, stored hashed,
// capped at 5 wrong tries per code, and rate-limited per IP + phone.
const OTP_LEN = 6;
const OTP_MAX_ATTEMPTS = 5;
const OTP_PEPPER = process.env.OTP_PEPPER || SECRET;
const OVERSPEED_KMPH = Number(process.env.ETMS_OVERSPEED_KMPH || 80);
const HALT_SECS = Number(process.env.ETMS_HALT_SECS || 300);
const HALT_RADIUS_M = 40;

class OpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const dOnly = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
// QA-2026-11: crypto randomness for every code (was Math.random).
const genCode = (n = 4) => String(crypto.randomInt(Math.pow(10, n - 1), Math.pow(10, n)));
const ALNUM = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** n random characters from an unambiguous alphabet (slip / trip codes). */
const randCode = (n = 12) => { let s = ""; for (let i = 0; i < n; i++) s += ALNUM[crypto.randomInt(0, ALNUM.length)]; return s; };
/** QA-2026-11: ETMS slip code, human prefix + 12 random chars (was 6 digits). */
const newSlipCode = () => "ETRP-" + randCode(12);
function haversineM(aLat, aLng, bLat, bLng) {
  const R = 6371000, t = (x) => (x * Math.PI) / 180;
  const dLa = t(bLat - aLat), dLo = t(bLng - aLng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(aLat)) * Math.cos(t(bLat)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function driverIssues(dr, onDate) {
  const i = [];
  if (!dr) return ["driver not found"];
  if (dr.driver_status && dr.driver_status !== "active") i.push(`driver is ${dr.driver_status}`);
  if (dr.availability && dr.availability !== "available") i.push(`driver is ${dr.availability}`);
  if (dr.dl_expiry && dOnly(dr.dl_expiry) < onDate) i.push("licence (DL) expired");
  if (dr.psv_expiry && dOnly(dr.psv_expiry) < onDate) i.push("PSV badge expired");
  return i;
}
function vehicleIssues(v, onDate) {
  const i = [];
  if (!v) return ["vehicle not found"];
  if (v.veh_status && v.veh_status !== "active") i.push(`vehicle is ${v.veh_status}`);
  if (v.availability && v.availability !== "available") i.push(`vehicle is ${v.availability}`);
  for (const f of ["rc_expiry", "insurance_expiry", "puc_expiry", "permit_expiry", "fitness_expiry"]) {
    if (v[f] && dOnly(v[f]) < onDate) i.push(`${f.replace("_expiry", "").toUpperCase()} expired`);
  }
  return i;
}

async function audit(tenantId, actor, entity, entity_id, action, before, after) {
  try {
    await models.etms_audit_log.create({
      tenant_id: tenantId, entity, entity_id: entity_id || null, action,
      actor_kind: actor?.kind || null, actor_id: actor?.id != null ? String(actor.id) : null,
      before_json: before || null, after_json: after || null,
    });
  } catch (_) { /* audit never breaks the operation */ }
}
async function fire(tenantId, eventKey, payload) {
  try { const notify = require("./notify"); return await notify.emit({ tenantId }, eventKey, payload || {}); }
  catch (_) { return null; }
}
function wsEmit(tenantId, eventType, data) {
  try { require("./etms-ws").broadcastEvent(tenantId, eventType, data); } catch (_) {}
}
/**
 * Outbound Auto-IVR Hook: Calls ETMS_IVR_WEBHOOK_URL if configured (Twilio/Exotel),
 * and falls back to notify.emit + audit log so every arrival/safe-reach trigger is recorded.
 */
async function triggerIvrCall({ tenantId, phone, eventKey, vars = {}, tripId = null, stopId = null }) {
  const webhook = process.env.ETMS_IVR_WEBHOOK_URL;
  let delivered = false;
  if (webhook && phone) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenant_id: tenantId, phone, event: eventKey, trip_id: tripId, stop_id: stopId, vars }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      delivered = res.ok;
    } catch (_) {}
  }
  await fire(tenantId, eventKey, {
    direct: phone ? { employee: { name: vars.employee_name || "Passenger", phone } } : {},
    vars,
  });
  await audit(tenantId, { kind: "system", id: "ivr" }, "stop", stopId || tripId, eventKey, null, { phone, delivered, vars });
  return { triggered: true, webhook_delivered: delivered };
}
const mapLink = (lat, lng) => (lat != null && lng != null ? `https://maps.google.com/?q=${lat},${lng}` : "");

// ---------------------------------------------------------------- trip ops
// QA-2026-11 P0-8 / P1-16: every lifecycle step names the statuses it may start
// from, and the status change is an atomic conditional UPDATE, so a billed or
// completed trip can never be pushed back into the billable set.
const DISPATCHABLE = ["planned", "allocated", "dispatched"];
const STARTABLE = ["dispatched", "arriving"];
const BOARDABLE = ["dispatched", "on_trip"];
const LIVE = ["dispatched", "arriving", "on_trip"];

/** Atomically move a trip from one of `from` to `to`; 409 when it is not in `from`. */
async function moveTrip(tenantId, trip, from, to, extra = {}) {
  const [n] = await models.etms_trips.update(
    { status: to, updated_at: new Date(), ...extra },
    { where: { tenant_id: tenantId, id: trip.id, status: { [Op.in]: from } } }
  );
  if (!n) {
    const now = await models.etms_trips.findOne({ where: { tenant_id: tenantId, id: trip.id }, attributes: ["status"] });
    throw new OpError(409, "BAD_TRIP_STATUS", `This trip is ${now ? now.status : trip.status}; it must be ${from.join(" or ")} first`);
  }
  return models.etms_trips.findOne({ where: { tenant_id: tenantId, id: trip.id } });
}

/** Night women-safety rule: a female first pickup or last drop on a night trip needs an escort. */
async function escortViolation(tenantId, trip) {
  if (!trip.is_night || trip.escort_id) return false;
  const flagged = await models.etms_trip_stops.findOne({
    where: { tenant_id: tenantId, trip_id: trip.id, is_female: 1, [Op.or]: [{ is_first: 1 }, { is_last: 1 }] },
  });
  return !!flagged;
}

async function dispatchTrip({ tenantId, tripId, actor }) {
  const trip = await models.etms_trips.findOne({ where: { tenant_id: tenantId, id: tripId } });
  if (!trip) throw new OpError(404, "NOT_FOUND", "Trip not found");
  if (!DISPATCHABLE.includes(trip.status)) throw new OpError(409, "BAD_TRIP_STATUS", `This trip is ${trip.status} and cannot be dispatched`);
  if (!trip.driver_id) throw new OpError(422, "NO_DRIVER", "Assign a driver before dispatch");
  if (await escortViolation(tenantId, trip)) throw new OpError(422, "ESCORT_REQUIRED", "Night-safety rule: a woman employee is first pickup or last drop. Assign an escort before dispatch.");

  // Hard Overcapacity Safety Gate: vehicle seats must accommodate all passengers
  if (trip.vehicle_id) {
    const vehicle = await models.fleet_vehicles.findOne({ where: { tenant_id: tenantId, id: trip.vehicle_id } });
    const paxCount = trip.seats_filled || (await models.etms_trip_stops.count({ where: { tenant_id: tenantId, trip_id: trip.id } }));
    const vSeats = Number(vehicle?.seats) || Number(trip.seats_total) || 4;
    if (paxCount > vSeats) {
      throw new OpError(422, "OVERCAPACITY_VIOLATION", `Cannot dispatch Trip #${trip.id}: Overcapacity overload! ${paxCount} passengers assigned exceeds vehicle capacity of ${vSeats} seats (${vehicle?.registration_number || "assigned cab"}). Please allocate an MPV or split route.`);
    }
  }

  const stops = await models.etms_trip_stops.findAll({ where: { tenant_id: tenantId, trip_id: trip.id } });
  for (const s of stops) { if (s.boarding_status === "pending") { s.otp_code = genCode(4); s.updated_at = new Date(); await s.save(); } }
  await moveTrip(tenantId, trip, DISPATCHABLE, "dispatched");
  await audit(tenantId, actor, "trip", trip.id, "dispatch", null, { stops: stops.length });
  await fire(tenantId, "etms.otp_boarding", { trip_id: trip.id });
  wsEmit(tenantId, "trip_update", { trip_id: trip.id, status: "dispatched" });
  return { dispatched: stops.length };
}

async function startTrip({ tenantId, tripId, actor, lat, lng }) {
  const trip = await models.etms_trips.findOne({ where: { tenant_id: tenantId, id: tripId } });
  if (!trip) throw new OpError(404, "NOT_FOUND", "Trip not found");
  // QA-2026-11 P1-16: no driver, no dispatch, no start; and the escort rule is re-checked here
  if (!trip.driver_id) throw new OpError(422, "NO_DRIVER", "Assign a driver and dispatch the trip before starting it");
  if (!STARTABLE.includes(trip.status)) throw new OpError(409, "BAD_TRIP_STATUS", `This trip is ${trip.status}; only a dispatched trip can be started`);
  if (await escortViolation(tenantId, trip)) throw new OpError(422, "ESCORT_REQUIRED", "Night-safety rule: a woman employee is first pickup or last drop. Assign an escort before the trip starts.");

  // Hard Overcapacity Safety Gate: vehicle seats must accommodate all passengers
  if (trip.vehicle_id) {
    const vehicle = await models.fleet_vehicles.findOne({ where: { tenant_id: tenantId, id: trip.vehicle_id } });
    const paxCount = trip.seats_filled || (await models.etms_trip_stops.count({ where: { tenant_id: tenantId, trip_id: trip.id } }));
    const vSeats = Number(vehicle?.seats) || Number(trip.seats_total) || 4;
    if (paxCount > vSeats) {
      throw new OpError(422, "OVERCAPACITY_VIOLATION", `Cannot start Trip #${trip.id}: Overload violation! ${paxCount} passengers exceeds vehicle capacity of ${vSeats} seats (${vehicle?.registration_number || "cab"}). Reassign vehicle at Cab Allocation Desk before starting trip.`);
    }
  }

  const extra = { actual_start: new Date() };
  if (!trip.slip_code) extra.slip_code = newSlipCode();
  const out = await moveTrip(tenantId, trip, STARTABLE, "on_trip", extra);
  await audit(tenantId, actor, "trip", trip.id, "start", null, { lat, lng });
  wsEmit(tenantId, "trip_update", { trip_id: trip.id, status: "on_trip" });
  return out;
}

async function boardStop({ tenantId, stopId, otp, lat, lng, actor }) {
  const stop = await models.etms_trip_stops.findOne({ where: { tenant_id: tenantId, id: stopId } });
  if (!stop) throw new OpError(404, "NOT_FOUND", "Stop not found");
  const trip = await models.etms_trips.findOne({ where: { tenant_id: tenantId, id: stop.trip_id } });
  // QA-2026-11 P0-9: the trip must be live, the stop must hold an issued code,
  // and the code must match exactly (a NULL code never matches the text "null").
  if (!trip || !BOARDABLE.includes(trip.status)) throw new OpError(409, "BAD_TRIP_STATUS", `Boarding opens once the trip is dispatched (trip is ${trip ? trip.status : "missing"})`);
  if (stop.boarding_status !== "pending") throw new OpError(409, "NOT_PENDING", `This passenger is already ${stop.boarding_status}`);
  if (!stop.otp_code) throw new OpError(409, "NO_OTP", "No boarding OTP has been issued for this stop; dispatch the trip first");
  const given = otp == null ? "" : String(otp).trim();
  if (!/^\d{4,8}$/.test(given)) throw new OpError(422, "BAD_OTP", "Boarding OTP does not match");
  if (!rateAllow(`board:${tenantId}:${stop.id}`, 10, 900e3)) throw new OpError(429, "RATE_LIMITED", "Too many wrong boarding codes for this passenger. Wait 15 minutes or call the control room.");
  const a = Buffer.from(given), b = Buffer.from(String(stop.otp_code));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new OpError(422, "BAD_OTP", "Boarding OTP does not match");
  if (stop.lat != null && stop.lng != null && lat != null && lng != null) {
    const site = await models.etms_sites.findOne({ where: { tenant_id: tenantId, id: trip.site_id } });
    const radius = (site && site.geofence_radius_m) || GEOFENCE_DEFAULT_M;
    const dist = haversineM(Number(stop.lat), Number(stop.lng), Number(lat), Number(lng));
    if (dist > radius) throw new OpError(422, "OUTSIDE_GEOFENCE", `Boarding rejected: ${Math.round(dist)}m from the pickup point (limit ${radius}m)`);
  }
  const [n] = await models.etms_trip_stops.update(
    { boarding_status: "boarded", board_at: new Date(), board_gps_lat: lat ?? null, board_gps_lng: lng ?? null, updated_at: new Date() },
    { where: { tenant_id: tenantId, id: stop.id, boarding_status: "pending" } }
  );
  if (!n) throw new OpError(409, "NOT_PENDING", "This passenger was updated by someone else; refresh the manifest");
  await stop.reload();
  await audit(tenantId, actor, "trip", stop.trip_id, "board", null, { stop_id: stop.id, employee_id: stop.employee_id });
  const emp = await models.etms_employees.findOne({ where: { tenant_id: tenantId, id: stop.employee_id } });
  await fire(tenantId, "etms.boarded", { direct: emp ? { employee: { name: emp.name, phone: emp.phone } } : {}, vars: { employee_name: emp?.name } });
  return stop;
}

const _noShowPhotoCols = new WeakMap();
function ensureNoShowPhotoColumn() {
  const M = models.etms_trip_stops;
  if (!M) return Promise.resolve();
  const seq = M.sequelize;
  if (!_noShowPhotoCols.has(seq)) {
    _noShowPhotoCols.set(
      seq,
      (async () => {
        const qi = seq.getQueryInterface();
        const desc = await qi.describeTable(M.getTableName());
        if (!desc.no_show_photo_url) {
          await qi.addColumn(M.getTableName(), "no_show_photo_url", {
            type: DataTypes.TEXT("long"),
            allowNull: true,
          });
        }
        if (!desc.safe_reach_confirmed_at) {
          await qi.addColumn(M.getTableName(), "safe_reach_confirmed_at", {
            type: DataTypes.DATE,
            allowNull: true,
          });
        }
      })().catch(() => {
        _noShowPhotoCols.delete(seq);
      })
    );
  }
  return _noShowPhotoCols.get(seq);
}

async function noShowStop({ tenantId, stopId, lat, lng, reason, photo_url, actor }) {
  await ensureNoShowPhotoColumn();
  const stop = await models.etms_trip_stops.findOne({ where: { tenant_id: tenantId, id: stopId } });
  if (!stop) throw new OpError(404, "NOT_FOUND", "Stop not found");
  // QA-2026-11: no-show only on a live trip and only for a passenger still pending
  const trip = await models.etms_trips.findOne({ where: { tenant_id: tenantId, id: stop.trip_id }, attributes: ["id", "status"] });
  if (!trip || !LIVE.includes(trip.status)) throw new OpError(409, "BAD_TRIP_STATUS", `A no-show can only be marked on a live trip (trip is ${trip ? trip.status : "missing"})`);
  if (stop.boarding_status !== "pending") throw new OpError(409, "NOT_PENDING", `This passenger is already ${stop.boarding_status}`);

  // Geofence check: driver must be within 350m of stop location if lat/lng available
  if (lat != null && lng != null && stop.lat != null && stop.lng != null) {
    const distM = haversineM(Number(lat), Number(lng), Number(stop.lat), Number(stop.lng));
    if (distM > 350) {
      throw new OpError(422, "GEOFENCE_VIOLATION", `Geofence Violation: You are ${(distM / 1000).toFixed(1)} km away from pickup spot. Move within 350m of pickup point to mark No-Show.`);
    }
  }

  if (!stop.wait_started_at) {
    stop.wait_started_at = new Date(); stop.updated_at = new Date(); await stop.save();
    return { waiting: true, wait_secs_required: NO_SHOW_WAIT_SECS };
  }
  const waited = (Date.now() - new Date(stop.wait_started_at).getTime()) / 1000;
  if (waited < NO_SHOW_WAIT_SECS) throw new OpError(422, "WAIT_NOT_ELAPSED", "Minimum 120s wait timer has not elapsed at pickup spot.");
  stop.boarding_status = "no_show";
  stop.no_show_reason = reason || "Passenger unreachable / not present after 120s wait";
  if (photo_url) stop.no_show_photo_url = String(photo_url).slice(0, 2_000_000);
  if (lat != null) stop.board_gps_lat = lat;
  if (lng != null) stop.board_gps_lng = lng;
  stop.updated_at = new Date();
  await stop.save();
  await audit(tenantId, actor, "trip", stop.trip_id, "no_show", null, { stop_id: stop.id, reason });
  await fire(tenantId, "etms.no_show", { trip_id: stop.trip_id });
  return { stop };
}

async function dropStop({ tenantId, stopId, lat, lng, actor }) {
  const stop = await models.etms_trip_stops.findOne({ where: { tenant_id: tenantId, id: stopId } });
  if (!stop) throw new OpError(404, "NOT_FOUND", "Stop not found");
  // QA-2026-11: only a boarded passenger can be dropped
  if (stop.boarding_status !== "boarded") throw new OpError(409, "NOT_BOARDED", `Only a boarded passenger can be dropped (this one is ${stop.boarding_status})`);
  stop.boarding_status = "dropped";
  if (lat != null) stop.board_gps_lat = stop.board_gps_lat ?? lat;
  if (lng != null) stop.board_gps_lng = stop.board_gps_lng ?? lng;
  stop.updated_at = new Date();
  await stop.save();
  await audit(tenantId, actor, "trip", stop.trip_id, "drop", null, { stop_id: stop.id });
  const emp = await models.etms_employees.findOne({ where: { tenant_id: tenantId, id: stop.employee_id } });
  await fire(tenantId, "etms.dropped", { direct: emp ? { employee: { name: emp.name, phone: emp.phone } } : {}, vars: { employee_name: emp?.name } });
  return stop;
}

async function endTrip({ tenantId, tripId, lat, lng, distance_km, reason, pending_action, actor }) {
  const trip = await models.etms_trips.findOne({ where: { tenant_id: tenantId, id: tripId } });
  if (!trip) throw new OpError(404, "NOT_FOUND", "Trip not found");
  // QA-2026-11 P0-8: only a running trip can end; completed/billed refuse (no distance overwrite)
  if (trip.status !== "on_trip") throw new OpError(409, "BAD_TRIP_STATUS", `This trip is ${trip.status}; only a running trip can be ended`);

  // Check for unresolved pending stops
  const pendingStops = await models.etms_trip_stops.findAll({
    where: { tenant_id: tenantId, trip_id: trip.id, boarding_status: "pending" },
    include: [{ model: models.etms_employees, attributes: ["id", "name"] }],
  });

  if (pendingStops.length > 0 && !pending_action) {
    const names = pendingStops.map((s) => s.etms_employee?.name || `Stop #${s.seq}`).join(", ");
    throw new OpError(
      400,
      "UNRESOLVED_PENDING_STOPS",
      `Cannot close trip: ${pendingStops.length} passenger(s) still pending (${names}). Resolve them with No-Show or specify an early termination reason.`
    );
  }

  // Get Site coordinates (Campus Hub) for geofence drop validation
  let siteLat = 23.1950;
  let siteLng = 72.6100;
  if (trip.site_id) {
    const site = await models.etms_sites.findByPk(trip.site_id);
    if (site && site.lat && site.lng) {
      siteLat = Number(site.lat);
      siteLng = Number(site.lng);
    }
  }

  // Determine current/end coordinates
  let endLat = lat != null ? Number(lat) : null;
  let endLng = lng != null ? Number(lng) : null;
  if (endLat == null || endLng == null) {
    const lastPing = await models.etms_gps_pings.findOne({
      where: { tenant_id: tenantId, trip_id: trip.id },
      order: [["recorded_at", "DESC"]],
    });
    if (lastPing) {
      endLat = Number(lastPing.lat);
      endLng = Number(lastPing.lng);
    }
  }

  const distToCampusM = (endLat != null && endLng != null)
    ? haversineM(endLat, endLng, siteLat, siteLng)
    : 9999;

  const isEnRouteHalt = pending_action === "early_termination" || distToCampusM > 400;

  // Handle pending stops if resolution action provided
  if (pendingStops.length > 0) {
    if (pending_action === "early_termination" || isEnRouteHalt) {
      // Pending passengers (e.g. Om) were never reached due to cab halt: NOT no_show!
      for (const ps of pendingStops) {
        await ps.update({
          boarding_status: "relief_awaited",
          board_gps_lat: endLat,
          board_gps_lng: endLng,
          no_show_reason: `🔄 Cab Failed En-Route: Trip aborted before reaching stop (${reason || "Early Termination"}). Relief cab required.`,
        });
      }
    } else if (pending_action === "mark_noshow") {
      for (const ps of pendingStops) {
        await ps.update({
          boarding_status: "no_show",
          no_show_reason: reason || "Auto-resolved No-Show by Chauffeur upon trip completion",
        });
      }
    }
  }

  // Transition boarded passengers:
  // If halted away from Campus Hub -> 'stranded' (Atul is stranded en-route, NOT safely dropped!)
  // If at Campus Hub (<= 400m) -> 'dropped' (Safely reached office!)
  const boardedStops = await models.etms_trip_stops.findAll({
    where: { tenant_id: tenantId, trip_id: trip.id, boarding_status: "boarded" },
  });

  for (const bs of boardedStops) {
    if (isEnRouteHalt) {
      const distKm = (distToCampusM / 1000).toFixed(1);
      await bs.update({
        boarding_status: "stranded",
        board_gps_lat: endLat,
        board_gps_lng: endLng,
        no_show_reason: `🚨 Stranded En-Route: Cab halted ${distKm} km away from Campus Hub (${reason || "Emergency / Breakdown Halt"}). Relief cab required.`,
      });
    } else {
      await bs.update({
        boarding_status: "dropped",
        board_gps_lat: endLat,
        board_gps_lng: endLng,
        no_show_reason: "✓ Safe drop confirmed at Campus Hub",
      });
    }
  }

  let km = distance_km != null && distance_km !== "" ? Number(distance_km) : null;
  if (km != null && (!Number.isFinite(km) || km < 0 || km > 2000)) throw new OpError(400, "BAD_DISTANCE", "Distance must be a number of km between 0 and 2000");
  if (km == null) {
    const pings = await models.etms_gps_pings.findAll({ where: { tenant_id: tenantId, trip_id: trip.id }, order: [["recorded_at", "ASC"]] });
    let m = 0;
    for (let k = 1; k < pings.length; k++) m += haversineM(Number(pings[k - 1].lat), Number(pings[k - 1].lng), Number(pings[k].lat), Number(pings[k].lng));
    km = pings.length > 1 ? Math.round((m / 1000) * 100) / 100 : null;
    // Ghost KM Billing Audit: if actual GPS exceeds planned KM by > 15%, clamp to Planned + 10%
    const plannedKm = trip.distance_km != null ? Number(trip.distance_km) : null;
    if (km != null && plannedKm != null && plannedKm > 0 && km > plannedKm * 1.15) {
      const clampedKm = Math.round(plannedKm * 1.1 * 100) / 100;
      await models.etms_alerts.create({
        tenant_id: tenantId,
        trip_id: trip.id,
        kind: "ghost_km_clamp",
        severity: "warn",
        value: Math.round(((km - plannedKm) / plannedKm) * 100),
        detail: `Ghost KM Clamp: GPS ${km} km exceeded Planned ${plannedKm} km (>15%). Clamped to ${clampedKm} km.`,
        lat: endLat,
        lng: endLng,
        at: new Date(),
      }).catch(() => {});
      km = clampedKm;
    }
  }
  const boarded = await models.etms_trip_stops.count({ where: { tenant_id: tenantId, trip_id: trip.id, boarding_status: { [Op.in]: ["boarded", "dropped", "stranded", "transferred_to_rescue"] } } });
  const out = await moveTrip(tenantId, trip, ["on_trip"], "completed", { actual_end: new Date(), distance_km: km, seats_filled: boarded });
  await audit(tenantId, actor, "trip", trip.id, "end", null, { distance_km: km, boarded, reason, pending_action, isEnRouteHalt, distToCampusM });
  wsEmit(tenantId, "trip_update", { trip_id: trip.id, status: "completed" });
  return out;
}

async function ingestGps({ tenantId, pings }) {
  const list = Array.isArray(pings) ? pings : (pings && pings.trip_id ? [pings] : []);
  const rows = list.filter((p) => p && p.trip_id && p.lat != null && p.lng != null).map((p) => ({
    tenant_id: tenantId, trip_id: p.trip_id, driver_id: p.driver_id || null,
    lat: p.lat, lng: p.lng, speed_kmph: p.speed_kmph ?? null, heading: p.heading ?? null,
    recorded_at: p.recorded_at ? new Date(p.recorded_at) : new Date(),
  }));
  if (rows.length) await models.etms_gps_pings.bulkCreate(rows);
  const alerts = await detectAlerts(tenantId, rows);
  try {
    const etmsWs = require("./etms-ws");
    // Broadcast latest coordinate per trip (hub filters out < 20m jitter)
    const latestByTrip = new Map();
    for (const r of rows) {
      const prev = latestByTrip.get(r.trip_id);
      if (!prev || new Date(r.recorded_at) >= new Date(prev.recorded_at)) {
        latestByTrip.set(r.trip_id, r);
      }
    }
    for (const ping of latestByTrip.values()) {
      etmsWs.broadcastTelemetry(tenantId, ping);
    }
    if (alerts > 0) etmsWs.broadcastEvent(tenantId, "alert", { count: alerts });
  } catch (_) {}
  return { accepted: rows.length, alerts };
}

/** Overspeed (per ping) + halt (consecutive pings far apart in time, close in
 *  space). Route-deviation needs the planned-route geometry (Phase 2). */
async function detectAlerts(tenantId, rows) {
  const out = [];
  const byTrip = {};
  for (const r of rows) (byTrip[r.trip_id] = byTrip[r.trip_id] || []).push(r);
  for (const [tripId, list] of Object.entries(byTrip)) {
    for (const r of list) {
      if (r.speed_kmph != null && Number(r.speed_kmph) > OVERSPEED_KMPH) {
        out.push({ tenant_id: tenantId, trip_id: Number(tripId), kind: "overspeed", severity: "warn", value: Number(r.speed_kmph), detail: `${r.speed_kmph} km/h (limit ${OVERSPEED_KMPH})`, lat: r.lat, lng: r.lng, at: r.recorded_at });
      }
    }
    const sorted = list.slice().sort((a, b) => new Date(a.recorded_at) - new Date(b.recorded_at));
    for (let k = 1; k < sorted.length; k++) {
      const gap = (new Date(sorted[k].recorded_at) - new Date(sorted[k - 1].recorded_at)) / 1000;
      const dist = haversineM(Number(sorted[k - 1].lat), Number(sorted[k - 1].lng), Number(sorted[k].lat), Number(sorted[k].lng));
      if (gap >= HALT_SECS && dist <= HALT_RADIUS_M) {
        out.push({ tenant_id: tenantId, trip_id: Number(tripId), kind: "halt", severity: "warn", value: Math.round(gap / 60), detail: `Stationary ~${Math.round(gap / 60)} min`, lat: sorted[k].lat, lng: sorted[k].lng, at: sorted[k].recorded_at });
      }
    }
  }
  if (out.length) await models.etms_alerts.bulkCreate(out);
  return out.length;
}

async function raiseSos({ tenantId, tripId, kind, byId, employeeId, lat, lng, actor }) {
  const ev = await models.etms_sos_events.create({
    tenant_id: tenantId, trip_id: tripId || null, raised_by_kind: kind === "driver" ? "driver" : "employee",
    raised_by_id: byId || null, employee_id: employeeId || null, lat: lat ?? null, lng: lng ?? null,
    status: "raised", raised_at: new Date(),
  });
  const emp = employeeId ? await models.etms_employees.findByPk(employeeId) : null;
  await audit(tenantId, actor, "sos", ev.id, "raise", null, ev.toJSON());
  await fire(tenantId, "etms.sos_raised", {
    direct: emp?.emergency_contact ? { emergency_contact: emp.emergency_contact } : {}, // QA-2026-11: keyed by role
    vars: { employee_name: emp?.name, employee_phone: emp?.phone, location_link: mapLink(lat, lng), raised_at: new Date().toISOString().slice(11, 16) },
  });
  wsEmit(tenantId, "sos", { sos_id: ev.id, trip_id: tripId || null, employee_id: employeeId || null });
  return ev;
}

// ---------------------------------------------------------------- app auth
/** QA-2026-11: the in-memory limiter lives in routes/auth.js; reuse it (lazy, no cycle). */
function rateAllow(key, max, windowMs) {
  try { return require("../routes/auth").allow(key, max, windowMs); } catch (_) { return true; }
}
const clientIp = (req) => String((req && req.headers && (req.headers["x-real-ip"] || req.headers["x-forwarded-for"])) || (req && req.ip) || "").split(",")[0].trim();

/**
 * QA-2026-11 P0-11: per IP + phone limiter for the app OTP doors.
 * request: 20 per IP per hour, 3 per phone per 15 min.
 * verify:  30 per IP per 15 min, 10 per phone per 15 min (the per-code cap of 5 sits on the row).
 */
function otpRateGuard({ req, role, phone, phase }) {
  const ip = clientIp(req) || "unknown";
  const p = String(phone || "");
  if (phase === "request") {
    if (!rateAllow(`app:${role}:req:ip:${ip}`, 20, 3600e3)) throw new OpError(429, "RATE_LIMITED", "Too many requests, try again later");
    if (p && !rateAllow(`app:${role}:req:ph:${p}`, 3, 900e3)) throw new OpError(429, "RATE_LIMITED", "Too many codes requested for this number, wait a few minutes");
  } else {
    if (!rateAllow(`app:${role}:ver:ip:${ip}`, 30, 900e3)) throw new OpError(429, "RATE_LIMITED", "Too many attempts, try again later");
    if (p && !rateAllow(`app:${role}:ver:ph:${p}`, 10, 900e3)) throw new OpError(429, "RATE_LIMITED", "Too many attempts for this number, wait a few minutes");
  }
}

/** sha256(pepper | scope | phone-or-subject | code). The pepper is JWT_SECRET unless OTP_PEPPER is set. */
function hashOtp(scope, subject, code) {
  return crypto.createHash("sha256").update(`${OTP_PEPPER}|${scope}|${subject}|${String(code)}`).digest("hex");
}
const sameHash = (a, b) => {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
};

/** Make sure etms_app_otps carries code_hash + attempts (added by QA-2026-11). Once per connection. */
const _otpCols = new WeakMap();
function ensureOtpColumns() {
  const M = models.etms_app_otps;
  const seq = M.sequelize;
  if (!_otpCols.has(seq)) {
    _otpCols.set(seq, (async () => {
      const qi = seq.getQueryInterface();
      const desc = await qi.describeTable(M.getTableName());
      if (!desc.code_hash) await qi.addColumn(M.getTableName(), "code_hash", { type: DataTypes.STRING(64), allowNull: true });
      if (!desc.attempts) await qi.addColumn(M.getTableName(), "attempts", { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 });
    })().catch((e) => { _otpCols.delete(seq); throw e; }));
  }
  return _otpCols.get(seq);
}

/**
 * Issue a one-time code into etms_app_otps (every app door uses this table:
 * emp, drv, ven, cust, own, rven, agr). Older live codes for the same
 * role + phone (+ tenant, + subject) are retired, the new code is stored only
 * as a hash, and the plaintext is returned for delivery. `subject` defaults to
 * the phone; the agreement OTP binds to the booking instead.
 */
async function issueAppOtp({ tenantId, role, phone, identityId = null, len = OTP_LEN, ttlSecs = OTP_TTL_SECS }) {
  await ensureOtpColumns();
  const code = genCode(len);
  const where = { role, phone, used: 0 };
  if (tenantId != null) where.tenant_id = tenantId;
  if (role === "agr" && identityId != null) where.identity_id = identityId;
  await models.etms_app_otps.update({ used: 1 }, { where });
  await models.etms_app_otps.create({
    tenant_id: tenantId, role, phone, code: "#", code_hash: hashOtp(role, role === "agr" ? `b${identityId}` : phone, code),
    identity_id: identityId, attempts: 0, expires_at: new Date(Date.now() + ttlSecs * 1000),
  });
  return code;
}

/**
 * Check a code. The newest live row for role + phone (+ tenant, + subject) is
 * the only candidate. A wrong code counts an attempt atomically; the 5th wrong
 * attempt retires the code. A right code is consumed with a conditional UPDATE,
 * so it can be used once even under a race. Throws OpError; returns the row.
 */
async function checkAppOtp({ tenantId, role, phone, identityId, otp, badStatus = 401 }) {
  await ensureOtpColumns();
  const where = { role, used: 0, expires_at: { [Op.gt]: new Date() } };
  if (phone != null) where.phone = phone;
  if (tenantId != null) where.tenant_id = tenantId;
  if (identityId != null) where.identity_id = identityId;
  const row = await models.etms_app_otps.findOne({ where, order: [["id", "DESC"]] });
  if (!row || !row.code_hash) throw new OpError(badStatus, "BAD_OTP", "Incorrect or expired OTP");
  if (Number(row.attempts || 0) >= OTP_MAX_ATTEMPTS) {
    await models.etms_app_otps.update({ used: 1 }, { where: { id: row.id } });
    throw new OpError(429, "TOO_MANY_ATTEMPTS", "Too many wrong attempts, request a new code");
  }
  const given = otp == null ? "" : String(otp).trim();
  const subject = role === "agr" ? `b${row.identity_id}` : row.phone;
  if (!sameHash(hashOtp(role, subject, given), row.code_hash)) {
    const seq = models.etms_app_otps.sequelize;
    await models.etms_app_otps.update(
      // MySQL applies SET left to right: `used` must read the OLD attempts value
      { used: seq.literal(`IF(attempts + 1 >= ${OTP_MAX_ATTEMPTS}, 1, used)`), attempts: seq.literal("attempts + 1") },
      { where: { id: row.id } }
    );
    const left = OTP_MAX_ATTEMPTS - (Number(row.attempts || 0) + 1);
    if (left <= 0) throw new OpError(429, "TOO_MANY_ATTEMPTS", "Too many wrong attempts, request a new code");
    throw new OpError(badStatus, "BAD_OTP", `Incorrect OTP (${left} ${left === 1 ? "try" : "tries"} left)`);
  }
  const [n] = await models.etms_app_otps.update({ used: 1 }, { where: { id: row.id, used: 0 } });
  if (!n) throw new OpError(badStatus, "BAD_OTP", "Incorrect or expired OTP");
  return row;
}

/**
 * QA-2026-11 VN3: the tenant a public app request is for. Taken from the host
 * mapping (TENANCY_ROUTING), else an explicit tenant slug or id in the body,
 * query or X-Tenant header. Null when the request names none.
 */
async function tenantFromReq(req) {
  if (req && req.tenant && req.tenant.id) return Number(req.tenant.id);
  const b = (req && req.body) || {}, q = (req && req.query) || {}, h = (req && req.headers) || {};
  const id = Number(b.tenant_id || q.tenant_id || h["x-tenant-id"]);
  if (Number.isFinite(id) && id > 0) return id;
  const slug = String(b.tenant || b.tenant_slug || q.tenant || q.tenant_slug || h["x-tenant"] || "").trim().toLowerCase();
  if (!slug) return null;
  const t = await models.tenants.findOne({ where: { slug }, attributes: ["id"] });
  if (!t) throw new OpError(404, "UNKNOWN_TENANT", "Company not found. Check the sign-in link.");
  return t.id;
}

/** Every identity a phone owns for a role, optionally inside one tenant. */
async function identitiesFor(role, phone, tenantId = null) {
  const scope = tenantId != null ? { tenant_id: tenantId } : {};
  // the shapes a clean 10-digit number is stored as across the masters
  const IN = { [Op.in]: [phone, "91" + phone, "+91" + phone, "0" + phone] };
  if (role === "drv") {
    const rows = await models.drivers.findAll({ where: { ...scope, phone_number: IN } });
    return rows.filter((d) => d.status === undefined || d.status === null || Number(d.status) === 1).map((d) => ({ tenantId: d.tenant_id, id: d.id, record: d }));
  }
  if (role === "ven") {
    const rows = await models.vendors.findAll({ where: { ...scope, phone: IN } });
    return rows.filter((v) => v.status === undefined || v.status === null || Number(v.status) === 1).map((v) => ({ tenantId: v.tenant_id, id: v.id, record: v }));
  }
  const rows = await models.etms_employees.findAll({ where: { ...scope, phone: IN } });
  return rows.filter((e) => e.active === undefined || e.active === null || Number(e.active) === 1).map((e) => ({ tenantId: e.tenant_id, id: e.id, record: e }));
}

/** Resolve the identity + tenant for a phone in a role (first match; kept for callers). */
async function identityFor(role, phone, tenantId = null) {
  const list = await identitiesFor(role, phone, tenantId);
  return list[0] || null;
}

const tokenFor = (role, who) => jwt.sign(
  role === "drv" ? { aud: "drv", did: who.id, tid: who.tenantId }
    : role === "ven" ? { aud: "ven", vid: who.id, tid: who.tenantId }
      : { aud: "emp", eid: who.id, tid: who.tenantId },
  SECRET, { expiresIn: "30d" });

async function requestOtp({ role, phone, tenantId = null, req = null }) {
  if (!/^\d{10}$/.test(String(phone || ""))) throw new OpError(400, "BAD_PHONE", "Enter a 10-digit mobile number");
  otpRateGuard({ req, role, phone, phase: "request" });
  const list = await identitiesFor(role, phone, tenantId);
  // Anti-enumeration: always report success. Only store when the phone is known.
  if (list.length) {
    const tid = tenantId != null ? tenantId : list[0].tenantId;
    const code = await issueAppOtp({ tenantId: tid, role, phone, identityId: list.length === 1 ? list[0].id : null });
    // send via the notification engine (dry_run until M4): the app never sees the code
    await fire(tid, "etms.otp_boarding", {
      direct: { phone }, vars: { otp: code, valid_minutes: Math.round(OTP_TTL_SECS / 60) },
    });
  }
  return { ttl_secs: OTP_TTL_SECS, otp_length: OTP_LEN };
}

/**
 * Verify, then mint. One identity: a token. The same phone on two records in
 * ONE tenant: refused (the admin must fix the duplicate). The phone in several
 * tenants and no tenant named: a chooser list, one token per company, the way
 * the unified login hands back profiles.
 */
async function verifyOtp({ role, phone, otp, tenantId = null, req = null }) {
  if (!/^\d{10}$/.test(String(phone || ""))) throw new OpError(400, "BAD_PHONE", "Enter a 10-digit mobile number");
  if (!/^\d{6}$/.test(String(otp || "").trim())) throw new OpError(400, "BAD_OTP_FORMAT", "Enter the 6-digit code");
  otpRateGuard({ req, role, phone, phase: "verify" });
  await checkAppOtp({ role, phone, tenantId, otp });
  const list = await identitiesFor(role, phone, tenantId);
  if (!list.length) throw new OpError(404, "NOT_FOUND", "No account for this number");
  const byTenant = new Map();
  for (const w of list) { if (!byTenant.has(w.tenantId)) byTenant.set(w.tenantId, []); byTenant.get(w.tenantId).push(w); }
  const clean = [...byTenant.values()].filter((g) => g.length === 1).map((g) => g[0]);
  const dupes = [...byTenant.entries()].filter(([, g]) => g.length > 1).map(([t]) => t);
  if (!clean.length) throw new OpError(409, "DUPLICATE_PHONE", "This mobile number is on more than one record in your company. Contact your admin to fix the duplicate phone.");
  if (clean.length === 1) {
    const who = clean[0];
    return { token: tokenFor(role, who), identity: who.record, duplicates_in_tenants: dupes };
  }
  const tenants = await models.tenants.findAll({ where: { id: { [Op.in]: clean.map((w) => w.tenantId) } }, attributes: ["id", "name", "slug"] });
  const tById = Object.fromEntries(tenants.map((t) => [t.id, t]));
  return {
    choose_tenant: true,
    choices: clean.map((w) => ({ tenant_id: w.tenantId, tenant_name: tById[w.tenantId]?.name || null, tenant_slug: tById[w.tenantId]?.slug || null, token: tokenFor(role, w), identity: w.record })),
    duplicates_in_tenants: dupes,
  };
}

/**
 * QA-2026-11 A7-12 (partial): app tokens stay stateless, but every request
 * re-checks that the identity still exists, is active and belongs to the
 * token's tenant, so deactivating a driver, vendor or employee ends their app
 * session at once instead of after 30 days.
 */
async function identityAlive(aud, d) {
  if (aud === "drv") { const r = await models.drivers.findOne({ where: { tenant_id: d.tid, id: d.did }, attributes: ["id", "status"] }); return !!r && Number(r.status) === 1; }
  if (aud === "ven") { const r = await models.vendors.findOne({ where: { tenant_id: d.tid, id: d.vid }, attributes: ["id", "status"] }); return !!r && Number(r.status) === 1; }
  if (aud === "emp") { const r = await models.etms_employees.findOne({ where: { tenant_id: d.tid, id: d.eid }, attributes: ["id", "active"] }); return !!r && Number(r.active) === 1; }
  return true;
}

/** Express middleware factory: verifies an app token of the given aud. */
function appAuth(aud) {
  return async (req, res, next) => {
    const h = req.headers.authorization || "";
    const raw = h.startsWith("Bearer ") ? h.slice(7) : null;
    if (!raw) return res.status(401).json({ ok: false, message: "Missing token" });
    let d;
    try { d = jwt.verify(raw, SECRET); } catch { return res.status(401).json({ ok: false, message: "Session expired" }); }
    if (d.aud !== aud) return res.status(401).json({ ok: false, message: "Wrong app for this sign-in" });
    try {
      if (!(await identityAlive(aud, d))) return res.status(401).json({ ok: false, code: "SESSION_REVOKED", message: "This account is no longer active. Contact your admin." });
    } catch (_) { return res.status(503).json({ ok: false, message: "Could not check your session, try again" }); }
    req.tenantId = d.tid;
    if (aud === "emp") req.employeeId = d.eid;
    if (aud === "drv") req.driverId = d.did;
    if (aud === "ven") req.vendorId = d.vid;
    next();
  };
}

module.exports = {
  OpError, GEOFENCE_DEFAULT_M, NO_SHOW_WAIT_SECS, ensureNoShowPhotoColumn, triggerIvrCall,
  dOnly, haversineM, genCode, randCode, newSlipCode, driverIssues, vehicleIssues, audit, fire, mapLink,
  dispatchTrip, startTrip, boardStop, noShowStop, dropStop, endTrip, ingestGps, raiseSos,
  requestOtp, verifyOtp, appAuth,
  // QA-2026-11: shared OTP + tenant helpers for every app door
  OTP_LEN, OTP_MAX_ATTEMPTS, issueAppOtp, checkAppOtp, hashOtp, ensureOtpColumns, otpRateGuard, rateAllow, clientIp,
  tenantFromReq, identitiesFor, identityFor, escortViolation, LIVE_TRIP_STATUSES: LIVE,
};
