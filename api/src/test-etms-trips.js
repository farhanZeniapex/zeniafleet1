"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * WS-D smoke test: allocation, night-safety gate, dispatch/OTP, geofence
 * boarding, no-show wait-timer, GPS ingestion, trip-sheet. Real DB, stub auth,
 * throwaway tenant, self-cleans.
 *
 *   node src/test-etms-trips.js
 */
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");

const TID = 999902, CUST = 999902;
const SITE_LAT = 12.9700, SITE_LNG = 77.5900;

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); });
  app.use("/etms", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/etms"));
  const server = app.listen(0);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/etms`;

  const raw = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const call = async (m, p, b) => { const r = await raw(m, p, b); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  const today = new Date().toISOString().slice(0, 10);
  const future = "2030-01-01", past = "2020-01-01";

  try {
    await models.tenants.findOrCreate({ where: { id: TID }, defaults: { id: TID, name: "ETMS Test Co", slug: "etms-test-" + TID, workspaces: ["corporate_live"] } });
    await models.customers.findOrCreate({ where: { id: CUST }, defaults: { id: CUST, tenant_id: TID, name: "Acme GCC", segment: "corporate", state: "Karnataka" } });
    const site = (await call("POST", "/sites", { customer_id: CUST, name: "S", code: "S1", lat: SITE_LAT, lng: SITE_LNG, geofence_radius_m: 200 })).site;
    const shift = (await call("POST", "/shifts", { customer_id: CUST, site_id: site.id, code: "N", direction: "logout", is_night: 1, rule_pack: "KA" })).shift;
    // female employee (will be first stop) + male, both at the office coords so the geofence passes
    const eF = (await call("POST", "/employees", { customer_id: CUST, site_id: site.id, emp_code: "F1", name: "Asha", gender: "F", home_lat: SITE_LAT, home_lng: SITE_LNG, home_address: "Home A" })).employee;
    const eM = (await call("POST", "/employees", { customer_id: CUST, site_id: site.id, emp_code: "M1", name: "Ravi", gender: "M", home_lat: SITE_LAT, home_lng: SITE_LNG, home_address: "Home B" })).employee;

    // real driver + vehicle rows (one clean, one with an expired DL)
    const drvOk = await models.drivers.create({ tenant_id: TID, name: "Driver OK", phone_number: "9800000001", dl_expiry: future, psv_expiry: future, driver_status: "active", availability: "available" });
    const drvBad = await models.drivers.create({ tenant_id: TID, name: "Driver Expired", phone_number: "9800000002", dl_expiry: past, driver_status: "active", availability: "available" });
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA01AB1234", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", rc_expiry: future, insurance_expiry: future, seats: 6 });

    // build a night trip: female is first stop, male last
    const trip = (await call("POST", "/trips", { customer_id: CUST, site_id: site.id, shift_id: shift.id, ride_date: today, direction: "logout", employee_ids: [eF.id, eM.id] })).trip;
    assert(trip.is_night === 1, "trip flagged night");
    assert(trip.etms_trip_stops.length === 2, "2 stops");
    const femaleFirst = trip.etms_trip_stops.find((s) => s.employee_id === eF.id);
    assert(femaleFirst.is_female === 1 && femaleFirst.is_first === 1, "female is first stop");
    out.push(`trip #${trip.id} built (night, 2 stops, female first)`);

    // assign expired driver -> 422 compliance
    let r = await raw("PATCH", `/trips/${trip.id}/assign`, { cab_source: "owned", driver_id: drvBad.id, vehicle_id: veh.id });
    assert(r.status === 422 && r.json.code === "DRIVER_NOT_ELIGIBLE", `expired driver blocked (got ${r.status} ${r.json.code})`);
    out.push(`compliance gate: expired-DL driver blocked (422, ${r.json.issues.join("/")})`);

    // assign clean driver but NO escort on a night trip with female first -> 422 escort
    r = await raw("PATCH", `/trips/${trip.id}/assign`, { cab_source: "owned", driver_id: drvOk.id, vehicle_id: veh.id });
    assert(r.status === 422 && r.json.code === "ESCORT_REQUIRED", `escort required (got ${r.status} ${r.json.code})`);
    out.push("night-safety gate: escort required for female first-drop (422)");

    // add escort, assign again -> ok
    const escort = (await call("POST", "/escorts", { customer_id: CUST, name: "Guard G", gender: "F" })).escort;
    const assigned = (await call("PATCH", `/trips/${trip.id}/assign`, { cab_source: "owned", driver_id: drvOk.id, vehicle_id: veh.id, escort_id: escort.id })).trip;
    assert(assigned.status === "allocated" && assigned.driver_id === drvOk.id, "allocated with escort");
    out.push(`allocated with escort #${escort.id} + compliant driver`);

    // dispatch -> OTPs
    const disp = await call("POST", `/trips/${trip.id}/dispatch`);
    assert(disp.dispatched === 2, "2 OTPs generated");
    await call("POST", `/trips/${trip.id}/start`, { lat: SITE_LAT, lng: SITE_LNG });
    const detail = (await call("GET", `/trips/${trip.id}`)).trip;
    const stopM = detail.etms_trip_stops.find((s) => s.employee_id === eM.id);
    const stopF = detail.etms_trip_stops.find((s) => s.employee_id === eF.id);
    out.push(`dispatched + started; OTPs issued`);

    // board male: wrong OTP -> 422
    r = await raw("POST", `/stops/${stopM.id}/board`, { otp: "0000", lat: SITE_LAT, lng: SITE_LNG });
    assert(r.status === 422 && r.json.code === "BAD_OTP", "wrong OTP rejected");
    // board male: correct OTP but far away -> 422 geofence
    r = await raw("POST", `/stops/${stopM.id}/board`, { otp: (await models.etms_trip_stops.findByPk(stopM.id)).otp_code, lat: 13.20, lng: 77.80 });
    assert(r.status === 422 && r.json.code === "OUTSIDE_GEOFENCE", `geofence rejected (got ${r.json.code})`);
    // board male: correct OTP + at the point -> ok
    const boarded = (await call("POST", `/stops/${stopM.id}/board`, { otp: (await models.etms_trip_stops.findByPk(stopM.id)).otp_code, lat: SITE_LAT, lng: SITE_LNG })).stop;
    assert(boarded.boarding_status === "boarded", "male boarded");
    out.push("boarding: bad-OTP + out-of-geofence rejected, valid boarding accepted");

    // no-show female: first call starts the timer, second (after backdating) marks no_show
    r = await raw("POST", `/stops/${stopF.id}/no-show`, { reason: "not at pickup" });
    assert(r.json.waiting === true, "wait timer started");
    await models.etms_trip_stops.update({ wait_started_at: new Date(Date.now() - 5 * 60000) }, { where: { id: stopF.id } });
    const ns = (await call("POST", `/stops/${stopF.id}/no-show`, { reason: "not at pickup" })).stop;
    assert(ns.boarding_status === "no_show", "female marked no_show after wait");
    out.push("no-show: wait-timer enforced, then marked after window");

    // WS-H / WS-F1: SOS lifecycle + night board + drop (trip still live)
    const sos = await call("POST", "/sos", { trip_id: trip.id, raised_by_kind: "employee", employee_id: eF.id, lat: SITE_LAT, lng: SITE_LNG });
    await call("POST", `/sos/${sos.sos_id}/ack`);
    const resolved = (await call("POST", `/sos/${sos.sos_id}/resolve`, { note: "checked, false alarm", false_alarm: true })).sos;
    assert(resolved.status === "false_alarm" && resolved.ack_secs != null, "sos ack + resolve");
    const nb = (await call("GET", "/sos/night-board")).night_board;
    const nbRow = nb.find((x) => x.trip_id === trip.id);
    assert(nbRow && nbRow.female_first_or_last && nbRow.has_escort, "night board flags female first/last + escort");
    const dropped = (await call("POST", `/stops/${stopM.id}/drop`, { lat: SITE_LAT, lng: SITE_LNG })).stop;
    assert(dropped.boarding_status === "dropped", "drop confirmation");
    out.push("SOS raised/ack/resolve, night-board flags, drop confirmation all OK (emits fired dry-run)");

    // GPS ingestion + trip-sheet distance
    await call("POST", "/gps", [
      { trip_id: trip.id, driver_id: drvOk.id, lat: 12.9700, lng: 77.5900, recorded_at: "2026-09-01T12:00:00Z" },
      { trip_id: trip.id, driver_id: drvOk.id, lat: 12.9800, lng: 77.6000, recorded_at: "2026-09-01T12:05:00Z" },
      { trip_id: trip.id, driver_id: drvOk.id, lat: 12.9900, lng: 77.6100, recorded_at: "2026-09-01T12:10:00Z" },
    ]);
    const live = (await call("GET", "/tower/live")).live;
    assert(live.some((x) => x.trip.id === trip.id && x.last), "tower-live shows trip with last ping");

    const ended = (await call("POST", `/trips/${trip.id}/end`, {})).trip;
    assert(ended.status === "completed" && Number(ended.distance_km) > 0, `trip-sheet distance computed (${ended.distance_km} km)`);
    assert(ended.seats_filled === 1, `seats_filled = boarded count 1 (got ${ended.seats_filled})`);
    out.push(`trip closed: ${ended.distance_km} km from pings, 1 boarded / 1 no-show`);

    // WS-I: month-close billing for this client (1 completed trip)
    const period = today.slice(0, 7);
    const bill = await call("POST", "/billing/run", { customer_id: CUST, period, rate: { per_trip: 100, per_km: 10, gst_pct: 5 }, create_invoice: true });
    const expSub = 100 + 10 * Number(ended.distance_km);
    assert(bill.trip_count === 1, "billing found 1 completed trip");
    assert(Math.abs(bill.client.subtotal - expSub) < 0.02, `client subtotal ${bill.client.subtotal} ~= ${expSub}`);
    assert(bill.client.total > bill.client.subtotal, "GST added on top");
    assert(bill.invoice && bill.invoice.invoice_no, "real GST invoice raised");
    const invRow = await models.corporate_invoices.findByPk(bill.invoice.id);
    assert(invRow && invRow.sac === "9964" && Number(invRow.total) === bill.client.total, "corporate_invoices row written (SAC 9964)");
    const sum = await call("GET", `/billing/summary?customer_id=${CUST}&period=${period}`);
    assert(sum.billed_trips === 1, "trip marked billed");
    out.push(`billing: ₹${bill.client.subtotal} + GST ₹${bill.client.gst} = ₹${bill.client.total}, invoice ${bill.invoice.invoice_no} raised`);

    console.log("\nWS-D + WS-H + WS-I smoke test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["etms_gps_pings", "etms_sos_events", "etms_trip_stops", "etms_trips", "etms_rosters", "etms_employees", "etms_shifts", "etms_sites", "etms_escorts", "etms_audit_log", "corporate_invoice_lines", "corporate_invoices"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.drivers.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.customers.destroy({ where: { id: CUST } }).catch(() => {});
    await models.tenants.destroy({ where: { id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nWS-D smoke test FAILED:", e.message); process.exit(1); });
