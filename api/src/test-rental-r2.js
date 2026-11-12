"use strict";
/**
 * R2 test: GPS Integration Layer. Provider adapters (generic + traccar) both
 * normalize into one stream, device auto-register + assign, live map, geofence
 * enter(restricted)/exit(allowed) alerts, overspeed, unauthorized ignition,
 * overdue + offline sweeps, alert ack. Real DB, throwaway tenant.
 *
 *   node src/test-rental-r2.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");
const gps = require("./services/rental-gps");

const TID = 999932;

async function wipe() {
  for (const m of ["rental_alerts", "rental_gps_pings", "rental_gps_devices", "rental_geofences", "rental_locations", "rental_vehicle_state", "rental_vehicle_config", "rental_bookings", "fleet_vehicles"])
    await models[m].destroy({ where: { tenant_id: TID } });
}

async function main() {
  await sequelize.authenticate();
  await wipe();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test", role: "org_owner" }; next(); });
  app.use("/rental", require("./routes/rental"));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, body) => {
    const r = await fetch(root + p, { method: m, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json(); if (!j.ok) throw new Error(`${m} ${p} -> ${r.status} ${JSON.stringify(j)}`); return j;
  };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    const vt = await models.vehicle_types.findOne(); const vtId = vt ? vt.id : 1;
    // two vehicles, both listed + on rent (a live booking each)
    async function mkVehicle(reg) {
      const v = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: reg, vehicle_type_id: vtId, veh_status: "active", availability: "available", brand_model: "Hyundai Creta", vehicle_class: "SUV" });
      await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: v.id, listed: 1, status: 1 });
      await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: v.id, rental_status: "active" });
      return v;
    }
    const v1 = await mkVehicle("GJ01GPS001"); // in Ahmedabad, will drive out of an allowed zone
    const v2 = await mkVehicle("GJ01GPS002"); // will enter a restricted zone + overspeed
    const past = new Date(Date.now() - 4 * 3600000).toISOString();
    const soon = new Date(Date.now() + 6 * 3600000).toISOString();
    const bk1 = await models.rental_bookings.create({ tenant_id: TID, booking_no: "REN-GPS001", vehicle_id: v1.id, pickup_at: past, return_at: soon, status: "active" });
    // an OVERDUE-eligible booking on v2: return was 3h ago
    const overdueRet = new Date(Date.now() - 3 * 3600000).toISOString();
    const bk2 = await models.rental_bookings.create({ tenant_id: TID, booking_no: "REN-GPS002", vehicle_id: v2.id, pickup_at: past, return_at: overdueRet, status: "active" });

    // ---- 1. register + assign devices on two different providers
    const d1 = (await call("POST", "/rental/gps/devices", { provider: "generic", device_uid: "GEN-1001", label: "Tracker A", vehicle_id: v1.id })).device;
    const d2 = (await call("POST", "/rental/gps/devices", { provider: "traccar", device_uid: "88001", label: "Tracker B", vehicle_id: v2.id })).device;
    out.push("registered 2 devices on 2 providers (generic + traccar), assigned to vehicles");

    // ---- 2. geofences: an allowed yard zone around v1's start, a restricted zone v2 will enter
    const AHM = { lat: 23.0300, lng: 72.5100 };
    const allowed = (await call("POST", "/rental/geofences", { name: "Ahmedabad operating area", kind: "allowed", center_lat: AHM.lat, center_lng: AHM.lng, radius_m: 3000 })).geofence;
    const restricted = (await call("POST", "/rental/geofences", { name: "Rajasthan border no-go", kind: "restricted", center_lat: 24.5000, center_lng: 72.7000, radius_m: 5000 })).geofence;
    out.push("created 2 geofences (allowed operating area + restricted no-go)");

    // ---- 3. generic adapter: v1 pings INSIDE the allowed zone (establishes prev-inside)
    let r = await call("POST", "/rental/gps/ingest", { provider: "generic", payload: { device_uid: "GEN-1001", lat: AHM.lat, lng: AHM.lng, speed_kmph: 40, ignition: 1, recorded_at: new Date().toISOString() } });
    assert(r.assigned && r.booking_id === bk1.id, "generic ping resolves the active booking");
    assert(r.alerts.length === 0, "first in-zone ping raises no alert");
    // v1 now DRIVES OUT of the allowed zone -> geofence_exit
    r = await call("POST", "/rental/gps/ingest", { provider: "generic", payload: { device_uid: "GEN-1001", lat: 23.4000, lng: 73.2000, speed_kmph: 60, ignition: 1 } });
    assert(r.alerts.some((a) => a.kind === "geofence_exit"), "leaving the allowed zone raises geofence_exit");
    out.push("generic adapter normalized; geofence_exit fired when v1 left the operating area");

    // ---- 4. traccar adapter: raw provider shape (knots, deviceId, attributes.ignition)
    // ping 1: inside nothing special, high speed -> overspeed (65 knots ~ 120.4 kmph > 120)
    r = await call("POST", "/rental/gps/ingest", { provider: "traccar", payload: { deviceId: "88001", latitude: 23.10, longitude: 72.60, speed: 70, course: 90, attributes: { ignition: true }, deviceTime: new Date().toISOString() } });
    assert(r.alerts.some((a) => a.kind === "overspeed"), "traccar knots converted to kmph and overspeed fired");
    // ping 2: enters the restricted Rajasthan zone -> geofence_enter
    r = await call("POST", "/rental/gps/ingest", { provider: "traccar", payload: { deviceId: "88001", latitude: 24.50, longitude: 72.70, speed: 30, attributes: { ignition: true } } });
    assert(r.alerts.some((a) => a.kind === "geofence_enter"), "entering the restricted zone raises geofence_enter");
    out.push("traccar adapter normalized (knots->kmph, nested ignition); overspeed + restricted-entry fired");

    // ---- 5. unauthorized ignition: a device on a vehicle with no active booking
    const v3 = await mkVehicle("GJ01GPS003"); await models.rental_vehicle_state.update({ rental_status: "available" }, { where: { tenant_id: TID, vehicle_id: v3.id } });
    const d3 = (await call("POST", "/rental/gps/devices", { provider: "generic", device_uid: "GEN-1003", vehicle_id: v3.id })).device;
    r = await call("POST", "/rental/gps/ingest", { provider: "generic", payload: { device_uid: "GEN-1003", lat: 23.03, lng: 72.51, ignition: 1, speed_kmph: 5 } });
    assert(r.alerts.some((a) => a.kind === "ignition_unauthorized"), "ignition on with no booking raises ignition_unauthorized");
    out.push("ignition_unauthorized fired (engine on, no active booking)");

    // ---- 6. auto-register unknown device
    r = await call("POST", "/rental/gps/ingest", { provider: "wialon", payload: { imei: "WIA-777", y: 23.05, x: 72.55, s: 20, t: Math.floor(Date.now() / 1000) } });
    assert(r.device_id && r.assigned === false, "unknown wialon device auto-registers as unassigned");
    const unassigned = (await call("GET", "/rental/gps/devices?unassigned=1")).devices;
    assert(unassigned.some((d) => d.device_uid === "WIA-777"), "auto-registered device shows in the unassigned list");
    out.push("unknown provider device auto-registered (wialon), surfaced for linking");

    // ---- 7. live map: assigned + positioned vehicles, with bounds
    const live = await call("GET", "/rental/gps/live");
    assert(live.vehicles.length === 3, "live map returns the 3 assigned+positioned vehicles, got " + live.vehicles.length);
    assert(live.bounds && live.bounds.min_lat < live.bounds.max_lat, "live map computes a bounding box");
    const mv1 = live.vehicles.find((x) => x.registration_number === "GJ01GPS001");
    assert(mv1 && mv1.online === true && mv1.booking_no === "REN-GPS001", "v1 shows online + its booking on the map");
    out.push("live map returns 3 positioned vehicles with online flag, booking + bounds");

    // ---- 8. overdue sweep: v2's booking (return 3h ago) flips active -> overdue + alert
    const sweep = await call("POST", "/rental/gps/sweep");
    assert(sweep.overdue.flagged >= 1, "overdue sweep flags the past-due booking");
    const bk2r = await models.rental_bookings.findByPk(bk2.id);
    assert(bk2r.status === "overdue", "booking status transitioned to overdue, got " + bk2r.status);
    const openAlerts = (await call("GET", "/rental/alerts?open=1")).alerts;
    assert(openAlerts.some((a) => a.kind === "overdue"), "an overdue alert was raised");
    out.push("overdue sweep flipped booking to overdue + raised alert");

    // ---- 9. dedupe: re-run the exact overspeed ping, no second open overspeed alert
    const before = (await call("GET", "/rental/alerts?kind=overspeed&open=1")).alerts.length;
    await call("POST", "/rental/gps/ingest", { provider: "traccar", payload: { deviceId: "88001", latitude: 23.10, longitude: 72.60, speed: 70, attributes: { ignition: true } } });
    const after = (await call("GET", "/rental/alerts?kind=overspeed&open=1")).alerts.length;
    assert(after === before, "overspeed alert deduped within the window (no duplicate), before=" + before + " after=" + after);
    out.push("alert dedupe holds (repeat overspeed did not create a second open alert)");

    // ---- 10. ack an alert
    const anAlert = openAlerts[0];
    const acked = (await call("POST", `/rental/alerts/${anAlert.id}/ack`)).alert;
    assert(acked.acknowledged === 1, "alert acknowledged");
    out.push("alert acknowledged from the tower");

    console.log("\nR2 OK");
    for (const l of out) console.log("  - " + l);
  } finally {
    await wipe(); server.close(); await sequelize.close();
  }
}
main().catch((e) => { console.error("\nR2 FAILED:", e.message); process.exit(1); });
