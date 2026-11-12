"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * WS-E (control-tower alerts + replay) and the vendor portal (/vendor/v1).
 * Real DB, throwaway tenant, self-cleans.
 *
 *   node src/test-etms-wse-vendor.js
 */
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");

const TID = 999904, CUST = 999904;
const LAT = 12.9700, LNG = 77.5900;

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  // admin stub for /etms
  app.use("/etms", (req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); }, require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/etms"));
  app.use("/vendor/v1", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/vendor"));
  const server = app.listen(0);
  const port = server.address().port;
  const base = (p) => `http://127.0.0.1:${port}${p}`;
  const req = async (m, p, { token, body } = {}) => {
    const r = await fetch(base(p), { method: m, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const call = async (m, p, o) => { const r = await req(m, p, o); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];
  const today = new Date().toISOString().slice(0, 10);

  try {
    // seed a vendor-sourced trip
    const vt = await models.vehicle_types.findOne();
    const vendor = await models.vendors.create({ tenant_id: TID, name: "TransCo", vendor_code: "V1", phone: "9833300001" });
    const trip = await models.etms_trips.create({ tenant_id: TID, customer_id: CUST, site_id: 1, shift_id: 1, ride_date: today, direction: "logout", cab_source: "vendor", vendor_id: vendor.id, is_night: 0, status: "on_trip", distance_km: 5 });

    // ---- WS-E: GPS with an overspeed ping + a halt pair ----
    const gps = await call("POST", "/etms/gps", { body: [
      { trip_id: trip.id, lat: LAT, lng: LNG, speed_kmph: 30, recorded_at: "2026-09-01T09:00:00Z" },
      { trip_id: trip.id, lat: 12.9750, lng: 77.5950, speed_kmph: 95, recorded_at: "2026-09-01T09:03:00Z" }, // overspeed
      { trip_id: trip.id, lat: 12.9751, lng: 77.5951, speed_kmph: 0, recorded_at: "2026-09-01T09:12:00Z" },  // 9 min later, ~15m -> halt
    ] });
    assert(gps.accepted === 3 && gps.alerts >= 2, `gps ingest detected alerts (${gps.alerts})`);
    out.push(`WS-E: 3 pings ingested, ${gps.alerts} alerts raised (overspeed + halt)`);

    const alerts = await call("GET", "/etms/tower/alerts?unacked=1");
    const kinds = alerts.alerts.map((a) => a.kind);
    assert(kinds.includes("overspeed") && kinds.includes("halt"), "tower shows overspeed + halt");
    await call("POST", `/etms/tower/alerts/${alerts.alerts[0].id}/ack`);
    out.push(`tower/alerts lists ${alerts.alerts.length} unacked; ack works`);

    const replay = await call("GET", `/etms/trips/${trip.id}/replay`);
    assert(replay.path.length === 3 && replay.alerts.length >= 2, "replay returns path + alerts");
    out.push(`replay: ${replay.path.length}-point path + ${replay.alerts.length} alerts`);

    // ---- vendor portal ----
    await call("POST", "/vendor/v1/auth/request-otp", { body: { phone: "9833300001" } });
    const vOtp = await __otpRow({ where: { role: "ven", phone: "9833300001", used: 0 }, order: [["id", "DESC"]] });
    assert(vOtp && vOtp.tenant_id === TID, "vendor OTP stored with resolved tenant");
    const vLogin = await call("POST", "/vendor/v1/auth/verify-otp", { body: { phone: "9833300001", otp: vOtp.code } });
    const vTok = vLogin.token;
    assert(vLogin.vendor.id === vendor.id, "vendor token minted");
    out.push("vendor phone-OTP login OK");

    await call("POST", "/vendor/v1/availability", { token: vTok, body: { avail_date: today, vehicle_type: "sedan", cabs_declared: 8 } });
    const avail = await call("GET", `/vendor/v1/availability?from=${today}&to=${today}`, { token: vTok });
    assert(avail.availability.length === 1 && avail.availability[0].cabs_declared === 8, "vendor declared capacity");
    out.push("vendor availability declare + read OK (8 cabs)");

    const vtrips = await call("GET", `/vendor/v1/trips?ride_date=${today}`, { token: vTok });
    assert(vtrips.trips.length === 1 && vtrips.trips[0].id === trip.id, "vendor sees only its allocated trip");
    assert(!("customer_id" in vtrips.trips[0]), "vendor trip omits client billing fields");
    out.push("vendor trips OK (own trips only, no client sell price)");

    await models.etms_trips.update({ status: "billed" }, { where: { id: trip.id } });
    const pay = await call("GET", `/vendor/v1/payouts?period=${today.slice(0, 7)}`, { token: vTok });
    assert(pay.billed_trips === 1, "vendor payout shows billed trip");
    out.push(`vendor payouts OK (${pay.billed_trips} billed, ${pay.total_km} km)`);

    console.log("\nWS-E + vendor portal smoke test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["etms_alerts", "etms_gps_pings", "etms_app_otps", "etms_trips"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.vendors.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nWS-E + vendor smoke test FAILED:", e.message); process.exit(1); });
