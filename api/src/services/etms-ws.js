"use strict";
/**
 * ETMS Real-Time WebSocket Geo-Broadcasting Hub.
 *
 * Replaces 5-second HTTP polling storms with push-based telemetry on /ws/etms.
 * Only broadcasts when a vehicle moves > 20m or its status/speed changes.
 * Also runs a 7-minute telematics watchdog for active on_trip vehicles.
 */
const { WebSocketServer } = require("ws");
const { Op } = require("sequelize");
const { models } = require("../db");

const MOVE_THRESHOLD_M = 20;
const WATCHDOG_INTERVAL_MS = 60 * 1000;
const TELEMATICS_DEAD_MS = 7 * 60 * 1000;

let wss = null;
const lastBroadcastByTrip = new Map();
const watchdogAlertedTrips = new Map();
const safeReachAlertedStops = new Map();

function haversineM(aLat, aLng, bLat, bLng) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLa = toRad(bLat - aLat);
  const dLo = toRad(bLng - aLng);
  const h =
    Math.sin(dLa / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function sendToTenant(tenantId, msgObj) {
  if (!wss) return;
  const raw = JSON.stringify(msgObj);
  const targetTid = tenantId != null ? String(tenantId) : null;

  wss.clients.forEach((client) => {
    if (client.readyState !== 1) return; // WebSocket.OPEN
    if (targetTid && client.tenantId && client.tenantId !== targetTid) return;
    try {
      client.send(raw);
    } catch (_) {}
  });
}

/**
 * Broadcasts live GPS telemetry for a trip if moved > 20m or speed/status changed.
 */
function broadcastTelemetry(tenantId, ping) {
  if (!ping || !ping.trip_id || ping.lat == null || ping.lng == null) return;
  const tripId = Number(ping.trip_id);
  const lat = Number(ping.lat);
  const lng = Number(ping.lng);
  const speed = ping.speed_kmph != null ? Math.round(Number(ping.speed_kmph)) : 0;

  const prev = lastBroadcastByTrip.get(tripId);
  if (prev) {
    const movedM = haversineM(prev.lat, prev.lng, lat, lng);
    const speedChanged = Math.abs(prev.speed - speed) >= 5 || (prev.speed === 0) !== (speed === 0);
    if (movedM < MOVE_THRESHOLD_M && !speedChanged) {
      return;
    }
  }

  lastBroadcastByTrip.set(tripId, { lat, lng, speed, ts: Date.now() });
  watchdogAlertedTrips.delete(tripId);

  sendToTenant(tenantId, {
    type: "telemetry",
    trip_id: tripId,
    driver_id: ping.driver_id || null,
    lat,
    lng,
    speed_kmh: speed,
    heading: ping.heading != null ? Number(ping.heading) : 0,
    recorded_at: ping.recorded_at || new Date().toISOString(),
  });
}

/**
 * Broadcasts trip lifecycle / alert / SOS events so Control Tower & TV Wall refresh immediately.
 */
function broadcastEvent(tenantId, eventType, payload = {}) {
  sendToTenant(tenantId, {
    type: eventType,
    ...payload,
    at: new Date().toISOString(),
  });
}

/**
 * 7-Minute Telematics Watchdog: flags active on_trip vehicles silent for > 7 minutes.
 */
async function runTelematicsWatchdog() {
  try {
    const activeTrips = await models.etms_trips.findAll({
      where: { status: "on_trip" },
      attributes: ["id", "tenant_id", "vehicle_label"],
    });
    if (!activeTrips.length) return;

    const cutoff = Date.now() - TELEMATICS_DEAD_MS;
    for (const trip of activeTrips) {
      const lastAlertAt = watchdogAlertedTrips.get(trip.id) || 0;
      if (Date.now() - lastAlertAt < TELEMATICS_DEAD_MS) continue;

      const lastPing = await models.etms_gps_pings.findOne({
        where: { tenant_id: trip.tenant_id, trip_id: trip.id },
        order: [["recorded_at", "DESC"]],
        attributes: ["recorded_at", "lat", "lng"],
      });

      const lastTs = lastPing?.recorded_at ? new Date(lastPing.recorded_at).getTime() : 0;
      if (lastTs > 0 && lastTs < cutoff) {
        watchdogAlertedTrips.set(trip.id, Date.now());
        await models.etms_alerts.create({
          tenant_id: trip.tenant_id,
          trip_id: trip.id,
          kind: "telematics_lost",
          severity: "info",
          value: Math.round((Date.now() - lastTs) / 60000),
          detail: `Telematics Lost (>7 min silence) — ${trip.vehicle_label || `Trip #${trip.id}`}`,
          lat: lastPing.lat,
          lng: lastPing.lng,
          at: new Date(),
        }).catch(() => {});
        broadcastEvent(trip.tenant_id, "alert", {
          kind: "telematics_lost",
          trip_id: trip.id,
        });
      }
    }

    // 7-Minute Safe-Reach Escalation for Night Female Drops
    const etmsOps = require("./etms-ops");
    await etmsOps.ensureNoShowPhotoColumn();
    const unconfirmedDrops = await models.etms_trip_stops.findAll({
      where: {
        boarding_status: "dropped",
        is_female: 1,
        safe_reach_confirmed_at: null,
        updated_at: { [Op.lt]: new Date(cutoff) },
      },
      include: [
        { model: models.etms_trips, where: { is_night: 1 }, attributes: ["id", "tenant_id"] },
        { model: models.etms_employees, attributes: ["id", "name", "phone"] },
      ],
      limit: 50,
    });
    for (const st of unconfirmedDrops) {
      if (safeReachAlertedStops.has(st.id)) continue;
      safeReachAlertedStops.set(st.id, Date.now());
      await models.etms_alerts.create({
        tenant_id: st.tenant_id,
        trip_id: st.trip_id,
        kind: "safe_reach_unconfirmed",
        severity: "critical",
        value: 7,
        detail: `Safe-Reach Unconfirmed (>7 min after night drop): ${st.etms_employee?.name || `Stop #${st.id}`}`,
        lat: st.lat,
        lng: st.lng,
        at: new Date(),
      }).catch(() => {});
      etmsOps.triggerIvrCall({
        tenantId: st.tenant_id,
        phone: st.etms_employee?.phone || null,
        eventKey: "etms.ivr_safe_reach_check",
        vars: { employee_name: st.etms_employee?.name || "Employee" },
        tripId: st.trip_id,
        stopId: st.id,
      }).catch(() => {});
      broadcastEvent(st.tenant_id, "alert", { kind: "safe_reach_unconfirmed", trip_id: st.trip_id, stop_id: st.id });
    }
  } catch (_) {}
}

function attach(server) {
  if (wss) return wss;
  wss = new WebSocketServer({ server, path: "/ws/etms" });

  wss.on("connection", (ws, req) => {
    try {
      const url = new URL(req.url || "/ws/etms", "http://localhost");
      const tid = url.searchParams.get("tenantId");
      if (tid) ws.tenantId = String(tid);
    } catch (_) {}

    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg?.type === "subscribe" && msg.tenantId != null) {
          ws.tenantId = String(msg.tenantId);
        } else if (msg?.type === "ping") {
          ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
        }
      } catch (_) {}
    });

    ws.send(JSON.stringify({ type: "connected", ts: Date.now() }));
  });

  // Heartbeat to prune dead sockets
  const hb = setInterval(() => {
    if (!wss) return;
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      try { ws.ping(); } catch (_) {}
    });
  }, 30000);
  hb.unref();

  const wd = setInterval(runTelematicsWatchdog, WATCHDOG_INTERVAL_MS);
  wd.unref();

  console.log("[ws] ETMS telematics WebSocket hub attached at /ws/etms");
  return wss;
}

module.exports = {
  attach,
  broadcastTelemetry,
  broadcastEvent,
};
