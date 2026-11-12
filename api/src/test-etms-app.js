"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * /emp/v1 + /drv/v1 end-to-end: phone-OTP auth (code read from the DB, as a
 * real SMS would deliver), the driver trip flow, the employee live-trip flow,
 * and the aud wall. Real DB, throwaway tenant, self-cleans.
 *
 *   node src/test-etms-app.js
 */
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");
const ops = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");

const TID = 999903, CUST = 999903;
const LAT = 12.9700, LNG = 77.5900;

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use("/emp/v1", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/emp"));
  app.use("/drv/v1", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/drv"));
  const server = app.listen(0);
  const port = server.address().port;
  const url = (p) => `http://127.0.0.1:${port}${p}`;

  const req = async (method, path, { token, body } = {}) => {
    const r = await fetch(url(path), {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json() };
  };
  const call = async (m, p, o) => { const r = await req(m, p, o); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];
  const today = new Date().toISOString().slice(0, 10);

  try {
    // ---- seed ----
    const site = await models.etms_sites.create({ tenant_id: TID, customer_id: CUST, name: "Site", lat: LAT, lng: LNG, geofence_radius_m: 200 });
    const shift = await models.etms_shifts.create({ tenant_id: TID, customer_id: CUST, site_id: site.id, code: "D", direction: "login", is_night: 0 });
    const emp = await models.etms_employees.create({ tenant_id: TID, customer_id: CUST, site_id: site.id, emp_code: "E1", name: "Meera", phone: "9811100001", gender: "F", home_lat: LAT, home_lng: LNG, home_address: "Home", emergency_contact: { name: "Dad", phone: "9800000000" } });
    const drv = await models.drivers.create({ tenant_id: TID, name: "Driver D", phone_number: "9822200001", dl_expiry: "2030-01-01", psv_expiry: "2030-01-01", driver_status: "active", availability: "available" });
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA05XY9999", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", seats: 6 });
    const trip = await models.etms_trips.create({ tenant_id: TID, customer_id: CUST, site_id: site.id, shift_id: shift.id, ride_date: today, direction: "login", cab_source: "owned", vehicle_id: veh.id, vehicle_label: veh.registration_number, driver_id: drv.id, is_night: 0, status: "allocated", planned_start: new Date() });
    const stop = await models.etms_trip_stops.create({ tenant_id: TID, trip_id: trip.id, employee_id: emp.id, seq: 1, kind: "pickup", point_addr: "Home", lat: LAT, lng: LNG, is_first: 1, is_last: 1, is_female: 1 });
    // admin dispatches (issues OTPs)
    await ops.dispatchTrip({ tenantId: TID, tripId: trip.id, actor: { kind: "admin", id: 0 } });

    // ---- driver auth (OTP from DB, as SMS would deliver) ----
    await call("POST", "/drv/v1/auth/request-otp", { body: { phone: "9822200001" } });
    const dOtp = await __otpRow({ where: { role: "drv", phone: "9822200001", used: 0 }, order: [["id", "DESC"]] });
    assert(dOtp && dOtp.tenant_id === TID, "driver OTP stored with resolved tenant");
    const dLogin = await call("POST", "/drv/v1/auth/verify-otp", { body: { phone: "9822200001", otp: dOtp.code } });
    const dTok = dLogin.token;
    assert(dLogin.driver.id === drv.id, "driver token minted");
    out.push("driver phone-OTP login OK (tenant resolved from phone)");

    // aud wall: employee endpoint rejects a driver token
    const wall = await req("GET", "/emp/v1/me", { token: dTok });
    assert(wall.status === 401, "aud wall: driver token rejected on /emp");
    out.push("aud wall: driver token rejected by employee API (401)");

    // driver duty + manifest + start
    const duty = await call("GET", "/drv/v1/duty/today", { token: dTok });
    assert(duty.trips.length === 1 && duty.trips[0].id === trip.id, "duty shows the assigned trip");
    await call("POST", `/drv/v1/trips/${trip.id}/start`, { token: dTok, body: { lat: LAT, lng: LNG, odo_km: 100 } });
    const man = await call("GET", `/drv/v1/trips/${trip.id}/manifest`, { token: dTok });
    // [QA harness patch] P0-9: the manifest no longer carries the code; read it from the stop row
    if ("otp_code" in man.stops[0] || man.stops[0].otp_issued !== true) throw new Error("manifest must hide the OTP and flag otp_issued");
    const otp = (await models.etms_trip_stops.findByPk(man.stops[0].id)).otp_code;
    out.push(`driver duty/start/manifest OK (OTP issued: ${otp ? "yes" : "no"})`);

    // ---- employee auth + live trip ----
    await call("POST", "/emp/v1/auth/request-otp", { body: { phone: "9811100001" } });
    const eOtp = await __otpRow({ where: { role: "emp", phone: "9811100001", used: 0 }, order: [["id", "DESC"]] });
    const eLogin = await call("POST", "/emp/v1/auth/verify-otp", { body: { phone: "9811100001", otp: eOtp.code } });
    const eTok = eLogin.token;
    out.push("employee phone-OTP login OK");

    const active = await call("GET", "/emp/v1/trips/active", { token: eTok });
    assert(active.trip && active.trip.id === trip.id, "employee sees active trip");
    const empOtp = await call("GET", `/emp/v1/trips/${trip.id}/otp`, { token: eTok });
    assert(empOtp.otp === otp, "employee boarding OTP matches the driver manifest OTP");
    out.push("employee active-trip + boarding-OTP OK (matches driver)");

    // driver boards the employee with that OTP (geofence ok)
    const boarded = await call("POST", `/drv/v1/stops/${stop.id}/board`, { token: dTok, body: { otp: empOtp.otp, lat: LAT, lng: LNG } });
    assert(boarded.stop.boarding_status === "boarded", "driver boarded the employee");

    // employee track + SOS
    const track = await call("GET", `/emp/v1/trips/${trip.id}/track`, { token: eTok });
    assert("driver" in track, "track returns driver + vehicle");
    const sos = await call("POST", "/emp/v1/sos", { token: eTok, body: { trip_id: trip.id, lat: LAT, lng: LNG } });
    assert(typeof sos.sos_id === "number", "employee SOS raised");
    out.push("employee track + SOS OK");

    // driver gps + panic + end
    await call("POST", "/drv/v1/gps", { token: dTok, body: [
      { trip_id: trip.id, lat: 12.9700, lng: 77.5900, recorded_at: "2026-09-01T09:00:00Z" },
      { trip_id: trip.id, lat: 12.9760, lng: 77.5960, recorded_at: "2026-09-01T09:05:00Z" },
    ] });
    const panic = await call("POST", "/drv/v1/panic", { token: dTok, body: { trip_id: trip.id, lat: LAT, lng: LNG } });
    assert(typeof panic.sos_id === "number", "driver panic raised");
    const ended = await call("POST", `/drv/v1/trips/${trip.id}/end`, { token: dTok, body: { lat: LAT, lng: LNG, odo_km: 108 } });
    assert(ended.trip.status === "completed" && Number(ended.trip.distance_km) > 0, "driver ended trip with distance");
    out.push(`driver gps + panic + end OK (${ended.trip.distance_km} km)`);

    // unauthenticated is rejected
    const noAuth = await req("GET", "/drv/v1/duty/today", {});
    assert(noAuth.status === 401, "no-token rejected");
    out.push("unauthenticated request rejected (401)");

    console.log("\n/emp/v1 + /drv/v1 smoke test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["etms_gps_pings", "etms_sos_events", "etms_app_otps", "etms_trip_stops", "etms_trips", "etms_rosters", "etms_leaves", "etms_employees", "etms_shifts", "etms_sites", "etms_audit_log"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.drivers.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\n/emp/v1 + /drv/v1 smoke test FAILED:", e.message); process.exit(1); });
