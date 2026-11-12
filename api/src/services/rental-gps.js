"use strict";
/**
 * Self-Drive Rental R2 - the GPS Integration Layer.
 *
 * ONE normalized stream, MANY providers. Every vendor speaks a different JSON
 * dialect; an adapter maps each into the single shape the rest of the system
 * reads. Adding a provider is adding one entry to ADAPTERS, nothing else in the
 * codebase changes. The engine then: writes the normalized ping, refreshes the
 * device + vehicle live state, and evaluates geofences, speed and unauthorized
 * ignition into deduped control-tower alerts. Two clocked sweeps (overdue,
 * offline) close the loop on things that are the ABSENCE of an event.
 */
const { Op } = require("sequelize");
const { models } = require("../db");
const ops = require("./rental-ops");
const rconfig = require("./rental-config");

const OVERSPEED_KMPH = 120;          // highway ceiling; a per-plan override can come later
const OFFLINE_MIN = 30;              // no ping for this long, while on rent = offline
const OVERDUE_GRACE_MIN = 30;        // minutes past return_at before a booking is flagged
const ALERT_DEDUPE_MIN = 30;         // suppress a repeat of the same open alert within this window
const ONLINE_MIN = 15;              // a device pinged within this window shows "online" on the map

class GpsError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }

const num = (v) => (v == null || v === "" ? null : Number(v));
const asDate = (v) => { const d = v ? new Date(v) : new Date(); return Number.isNaN(d.getTime()) ? new Date() : d; };
const ON_RENT = ["handover", "active", "extension_requested", "overdue"];

// ---------------------------------------------------------------- adapters
/**
 * Each adapter turns one provider payload into the normalized shape:
 *   { device_uid, lat, lng, speed_kmph, heading, ignition, odometer_km, recorded_at }
 * lat/lng are required; everything else may be null.
 */
const ADAPTERS = {
  // already-normalized passthrough (our own hardware / a gateway that pre-maps)
  generic(p) {
    return {
      device_uid: String(p.device_uid || p.imei || p.id || ""),
      lat: num(p.lat), lng: num(p.lng), speed_kmph: num(p.speed_kmph ?? p.speed),
      heading: num(p.heading ?? p.course), ignition: p.ignition == null ? null : (p.ignition ? 1 : 0),
      odometer_km: num(p.odometer_km ?? p.odometer), recorded_at: asDate(p.recorded_at || p.time),
    };
  },
  // Traccar OSMand/position shape
  traccar(p) {
    const a = p.attributes || {};
    return {
      device_uid: String(p.deviceId || p.uniqueId || p.id || ""),
      lat: num(p.latitude), lng: num(p.longitude), speed_kmph: p.speed != null ? Number(p.speed) * 1.852 : null, // knots -> kmph
      heading: num(p.course), ignition: a.ignition == null ? null : (a.ignition ? 1 : 0),
      odometer_km: a.odometer != null ? Math.round(Number(a.odometer) / 1000) : null, // metres -> km
      recorded_at: asDate(p.deviceTime || p.fixTime || p.serverTime),
    };
  },
  // Wialon short-data shape
  wialon(p) {
    return {
      device_uid: String(p.imei || p.i || ""),
      lat: num(p.lat ?? p.y), lng: num(p.lon ?? p.x), speed_kmph: num(p.speed ?? p.s),
      heading: num(p.course ?? p.c), ignition: p.ign == null ? null : (p.ign ? 1 : 0),
      odometer_km: num(p.mileage), recorded_at: asDate((p.t ? p.t * 1000 : null) || p.time),
    };
  },
  // LocoNav-style push
  loconav(p) {
    return {
      device_uid: String(p.imei || p.device_id || ""),
      lat: num(p.latitude ?? p.lat), lng: num(p.longitude ?? p.lng), speed_kmph: num(p.speed),
      heading: num(p.bearing ?? p.heading), ignition: p.ignition_status == null ? null : (p.ignition_status ? 1 : 0),
      odometer_km: num(p.odometer), recorded_at: asDate(p.timestamp || p.gps_time),
    };
  },
};

function normalize(provider, payload) {
  const adapter = ADAPTERS[provider] || ADAPTERS.generic;
  const n = adapter(payload || {});
  if (!n.device_uid) throw new GpsError(400, "NO_DEVICE_UID", "payload has no device identifier");
  if (n.lat == null || n.lng == null || Number.isNaN(n.lat) || Number.isNaN(n.lng)) throw new GpsError(400, "NO_FIX", "payload has no valid lat/lng");
  return n;
}

// ---------------------------------------------------------------- geometry
const R_EARTH = 6371000;
const toRad = (d) => (d * Math.PI) / 180;
function haversineM(aLat, aLng, bLat, bLng) {
  const dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}
/** ray-casting point in polygon; ring = [[lat,lng], ...] */
function pointInPolygon(lat, lng, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0], xi = ring[i][1], yj = ring[j][0], xj = ring[j][1];
    const hit = (yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}
function inFence(fence, lat, lng) {
  if (fence.polygon && Array.isArray(fence.polygon) && fence.polygon.length >= 3) return pointInPolygon(lat, lng, fence.polygon);
  if (fence.center_lat != null && fence.center_lng != null) return haversineM(lat, lng, Number(fence.center_lat), Number(fence.center_lng)) <= Number(fence.radius_m || 0);
  return false;
}

// ---------------------------------------------------------------- alerts
/** Raise an alert unless an unacknowledged twin exists within the dedupe window. */
async function raiseAlert({ tenantId, vehicleId, bookingId, deviceId, geofenceId, kind, severity = "warn", detail, value, lat, lng }) {
  const since = new Date(Date.now() - ALERT_DEDUPE_MIN * 60000);
  const dupWhere = { tenant_id: tenantId, kind, acknowledged: 0, at: { [Op.gte]: since } };
  if (vehicleId != null) dupWhere.vehicle_id = vehicleId;
  if (geofenceId != null) dupWhere.geofence_id = geofenceId;
  const dup = await models.rental_alerts.findOne({ where: dupWhere });
  if (dup) return null;
  const row = await models.rental_alerts.create({
    tenant_id: tenantId, vehicle_id: vehicleId ?? null, booking_id: bookingId ?? null, device_id: deviceId ?? null,
    geofence_id: geofenceId ?? null, kind, severity, detail: detail || null, value: value ?? null, lat: lat ?? null, lng: lng ?? null,
  });
  try {
    const veh = vehicleId ? await models.fleet_vehicles.findOne({ where: { tenant_id: tenantId, id: vehicleId }, attributes: ["registration_number"] }) : null;
    await ops.fire(tenantId, "rental.gps_alert", { booking_id: bookingId || undefined, vars: { alert_kind: String(kind).replace(/_/g, " "), vehicle_number: veh ? veh.registration_number : "", detail: detail || "", severity } });
  } catch (_) { /* the alert row is the record; messaging is best effort */ }
  return row;
}

async function ackAlert({ tenantId, alertId, actor }) {
  const a = await models.rental_alerts.findOne({ where: { tenant_id: tenantId, id: alertId } });
  if (!a) throw new GpsError(404, "NOT_FOUND", "alert not found");
  a.acknowledged = 1; a.ack_by = actor?.id != null ? String(actor.id) : null; a.ack_at = new Date();
  await a.save();
  return a;
}

// ---------------------------------------------------------------- ingest
/**
 * The single entry point every provider funnels through. Normalizes, persists,
 * refreshes live state, evaluates rules. Auto-registers an unknown device
 * (unassigned) so a freshly-fitted tracker surfaces in the console to be linked.
 */
async function ingest({ tenantId, provider = "generic", payload }) {
  const n = normalize(provider, payload);
  const cfg = await rconfig.getConfig(tenantId).catch(() => ({ overspeed_kmph: OVERSPEED_KMPH }));
  let device = await models.rental_gps_devices.findOne({ where: { tenant_id: tenantId, provider, device_uid: n.device_uid } });
  if (!device) device = await models.rental_gps_devices.create({ tenant_id: tenantId, provider, device_uid: n.device_uid, label: `${provider}:${n.device_uid}`, active: 1 });

  const prevLat = device.last_lat != null ? Number(device.last_lat) : null;
  const prevLng = device.last_lng != null ? Number(device.last_lng) : null;
  const vehicleId = device.vehicle_id || null;

  // resolve the active booking (if the vehicle is on rent right now)
  let bookingId = null, booking = null;
  if (vehicleId) {
    booking = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId, status: { [Op.in]: ON_RENT } }, order: [["id", "DESC"]] });
    bookingId = booking ? booking.id : null;
  }

  await models.rental_gps_pings.create({
    tenant_id: tenantId, device_id: device.id, vehicle_id: vehicleId, booking_id: bookingId, provider,
    lat: n.lat, lng: n.lng, speed_kmph: n.speed_kmph, heading: n.heading, ignition: n.ignition, odometer_km: n.odometer_km, recorded_at: n.recorded_at,
  });

  device.last_ping_at = n.recorded_at; device.last_lat = n.lat; device.last_lng = n.lng;
  device.last_speed_kmph = n.speed_kmph; device.last_ignition = n.ignition; device.updated_at = new Date();
  await device.save();

  const alerts = [];
  if (vehicleId) {
    const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId } });
    if (st) { st.current_lat = n.lat; st.current_lng = n.lng; st.updated_at = new Date(); await st.save(); }

    // overspeed
    if (n.speed_kmph != null && n.speed_kmph > (cfg.overspeed_kmph || OVERSPEED_KMPH)) {
      const a = await raiseAlert({ tenantId, vehicleId, bookingId, deviceId: device.id, kind: "overspeed", severity: "warn", detail: `${Math.round(n.speed_kmph)} km/h`, value: n.speed_kmph, lat: n.lat, lng: n.lng });
      if (a) alerts.push(a);
    }
    // ignition on with no active booking = movement the tower did not authorize
    if (n.ignition === 1 && !bookingId) {
      const a = await raiseAlert({ tenantId, vehicleId, deviceId: device.id, kind: "ignition_unauthorized", severity: "high", detail: "ignition on with no active booking", lat: n.lat, lng: n.lng });
      if (a) alerts.push(a);
    }
    // geofences: enter a restricted zone, or leave an allowed/yard zone
    const fences = await models.rental_geofences.findAll({ where: { tenant_id: tenantId, active: 1, status: 1 } });
    for (const f of fences) {
      const curIn = inFence(f, n.lat, n.lng);
      const prevIn = prevLat != null ? inFence(f, prevLat, prevLng) : null;
      const restricted = f.kind === "restricted";
      if (restricted && curIn && prevIn !== true) {
        const a = await raiseAlert({ tenantId, vehicleId, bookingId, deviceId: device.id, geofenceId: f.id, kind: "geofence_enter", severity: "high", detail: `entered restricted zone ${f.name}`, lat: n.lat, lng: n.lng });
        if (a) alerts.push(a);
      } else if (!restricted && prevIn === true && !curIn) {
        const a = await raiseAlert({ tenantId, vehicleId, bookingId, deviceId: device.id, geofenceId: f.id, kind: "geofence_exit", severity: "warn", detail: `left ${f.kind} zone ${f.name}`, lat: n.lat, lng: n.lng });
        if (a) alerts.push(a);
      }
    }
  }
  return { ok: true, device_id: device.id, vehicle_id: vehicleId, booking_id: bookingId, assigned: !!vehicleId, alerts };
}

// ---------------------------------------------------------------- live map
/** Latest position + state per assigned device, for the control-tower map. */
async function liveMap({ tenantId, locationId = null }) {
  const cfg = await rconfig.getConfig(tenantId).catch(() => ({ online_min: ONLINE_MIN }));
  const onlineMin = cfg.online_min || ONLINE_MIN;
  const devices = await models.rental_gps_devices.findAll({ where: { tenant_id: tenantId, active: 1, vehicle_id: { [Op.ne]: null } } });
  if (!devices.length) return { vehicles: [], bounds: null };
  const vehIds = devices.map((d) => d.vehicle_id);
  const [vehicles, states, cfgs, bookings, byLoc] = await Promise.all([
    models.fleet_vehicles.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: vehIds } } }),
    models.rental_vehicle_state.findAll({ where: { tenant_id: tenantId, vehicle_id: { [Op.in]: vehIds } } }),
    models.rental_vehicle_config.findAll({ where: { tenant_id: tenantId, vehicle_id: { [Op.in]: vehIds } } }),
    models.rental_bookings.findAll({ where: { tenant_id: tenantId, vehicle_id: { [Op.in]: vehIds }, status: { [Op.in]: ON_RENT } } }),
    models.rental_locations.findAll({ where: { tenant_id: tenantId } }),
  ]);
  const vBy = Object.fromEntries(vehicles.map((v) => [v.id, v]));
  const sBy = Object.fromEntries(states.map((s) => [s.vehicle_id, s]));
  const cBy = Object.fromEntries(cfgs.map((c) => [c.vehicle_id, c]));
  const bBy = {}; for (const b of bookings) bBy[b.vehicle_id] = b;
  const locBy = Object.fromEntries(byLoc.map((l) => [l.id, l]));

  // scope by location subtree if requested (uses config.branch_id like allocation)
  let subtree = null;
  if (locationId != null) subtree = ops.descendantSet ? ops.descendantSet(new Map(byLoc.map((l) => [l.id, l])), locationId) : null;

  const now = Date.now();
  const out = [];
  const lats = [], lngs = [];
  for (const d of devices) {
    const cfg = cBy[d.vehicle_id];
    if (subtree && !(cfg && cfg.branch_id != null && subtree.has(Number(cfg.branch_id)))) continue;
    if (d.last_lat == null || d.last_lng == null) continue;
    const v = vBy[d.vehicle_id] || {}; const s = sBy[d.vehicle_id] || {}; const b = bBy[d.vehicle_id];
    const lastMs = d.last_ping_at ? new Date(d.last_ping_at).getTime() : 0;
    const online = lastMs && (now - lastMs) <= onlineMin * 60000;
    lats.push(Number(d.last_lat)); lngs.push(Number(d.last_lng));
    out.push({
      vehicle_id: d.vehicle_id, device_id: d.id, provider: d.provider,
      registration_number: v.registration_number || null, brand_model: v.brand_model || null, vehicle_class: v.vehicle_class || null,
      lat: Number(d.last_lat), lng: Number(d.last_lng), speed_kmph: d.last_speed_kmph != null ? Number(d.last_speed_kmph) : null,
      ignition: d.last_ignition, last_ping_at: d.last_ping_at, online,
      rental_status: s.rental_status || "available", booking_id: b ? b.id : null, booking_no: b ? b.booking_no : null,
      home_location: cfg && cfg.branch_id != null && locBy[cfg.branch_id] ? locBy[cfg.branch_id].name : null,
    });
  }
  const bounds = lats.length ? { min_lat: Math.min(...lats), max_lat: Math.max(...lats), min_lng: Math.min(...lngs), max_lng: Math.max(...lngs) } : null;
  return { vehicles: out, bounds };
}

// ---------------------------------------------------------------- sweeps
/** Bookings on rent past return_at (+ grace) are flagged overdue, once. */
async function sweepOverdue({ tenantId, actor } = {}) {
  const cfg = await rconfig.getConfig(tenantId).catch(() => ({ overdue_grace_min: OVERDUE_GRACE_MIN }));
  const cutoff = new Date(Date.now() - (cfg.overdue_grace_min || OVERDUE_GRACE_MIN) * 60000);
  const due = await models.rental_bookings.findAll({ where: { tenant_id: tenantId, status: { [Op.in]: ["active", "extension_requested"] }, return_at: { [Op.lt]: cutoff } } });
  let flagged = 0;
  for (const b of due) {
    try {
      await ops.transitionBooking({ tenantId, bookingId: b.id, to: "overdue", actor: actor || { kind: "system", id: "gps-sweep" } });
      const mins = Math.round((Date.now() - new Date(b.return_at).getTime()) / 60000);
      await raiseAlert({ tenantId, vehicleId: b.vehicle_id, bookingId: b.id, kind: "overdue", severity: "high", detail: `${b.booking_no || "booking"} overdue by ${mins} min`, value: mins });
      flagged++;
    } catch (_) { /* a booking that moved on between query and write is fine to skip */ }
  }
  return { flagged, checked: due.length };
}

/** Devices on an on-rent vehicle that have gone silent are flagged offline. */
async function sweepOffline({ tenantId, thresholdMin } = {}) {
  const cfg = await rconfig.getConfig(tenantId).catch(() => ({ offline_min: OFFLINE_MIN }));
  if (thresholdMin == null) thresholdMin = cfg.offline_min || OFFLINE_MIN;
  const cutoff = new Date(Date.now() - thresholdMin * 60000);
  const onRent = await models.rental_bookings.findAll({ where: { tenant_id: tenantId, status: { [Op.in]: ON_RENT } }, attributes: ["vehicle_id", "id"] });
  const bkByVeh = {}; for (const b of onRent) bkByVeh[b.vehicle_id] = b.id;
  const vehIds = Object.keys(bkByVeh).map(Number);
  if (!vehIds.length) return { flagged: 0, checked: 0 };
  const devices = await models.rental_gps_devices.findAll({ where: { tenant_id: tenantId, active: 1, vehicle_id: { [Op.in]: vehIds } } });
  let flagged = 0;
  for (const d of devices) {
    const silent = !d.last_ping_at || new Date(d.last_ping_at) < cutoff;
    if (!silent) continue;
    const a = await raiseAlert({ tenantId, vehicleId: d.vehicle_id, bookingId: bkByVeh[d.vehicle_id], deviceId: d.id, kind: "offline", severity: "high", detail: d.last_ping_at ? `no ping since ${new Date(d.last_ping_at).toISOString()}` : "never reported" });
    if (a) flagged++;
  }
  return { flagged, checked: devices.length };
}

/** Run both sweeps for every tenant that has an assigned device (scheduler use). */
async function sweepAll() {
  const rows = await models.rental_gps_devices.findAll({ attributes: ["tenant_id"], group: ["tenant_id"], where: { active: 1 } });
  let overdue = 0, offline = 0;
  for (const r of rows) {
    try { overdue += (await sweepOverdue({ tenantId: r.tenant_id })).flagged; } catch (_) {}
    try { offline += (await sweepOffline({ tenantId: r.tenant_id })).flagged; } catch (_) {}
  }
  return { tenants: rows.length, overdue, offline };
}

module.exports = {
  GpsError, ADAPTERS, OVERSPEED_KMPH, OFFLINE_MIN, ONLINE_MIN,
  normalize, haversineM, pointInPolygon, inFence,
  ingest, raiseAlert, ackAlert, liveMap, sweepOverdue, sweepOffline, sweepAll,
};
