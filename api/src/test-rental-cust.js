"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * P11 test: customer marketplace API (/cust/v1). Phone-OTP self-signup, KYC,
 * marketplace search + availability, self-service booking (pinned to the
 * customer), and the aud wall. Real DB, throwaway tenant.
 *
 *   node src/test-rental-cust.js
 */
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");

const TID = 999918;
const F = "2030-01-01";

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use("/cust/v1", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/cust"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/cust/v1`;
  const H = { "Content-Type": "application/json", "X-Tenant-Id": String(TID) };

  const req = async (m, p, { body, token } = {}) => {
    const r = await fetch(base + p, { method: m, headers: { ...H, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const call = async (m, p, o) => { const r = await req(m, p, o); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    // seed a listed vehicle + rate plan
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0007", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", insurance_expiry: F, seats: 5, brand_model: "Maruti Swift", vehicle_class: "Hatchback", fuel_type: "Petrol" });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: veh.id, listed: 1, permit_expiry: F, deposit_default: 4000 });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: veh.id, rental_status: "available" });
    const plan = await models.rental_rate_plans.create({ tenant_id: TID, name: "Swift Daily", vehicle_id: veh.id, daily_rate: 1500, deposit: 4000, gst_pct: 18, km_allowance_day: 200, active: 1 });

    // 1) self-signup via OTP (customer provisioned on first request)
    await call("POST", "/auth/request-otp", { body: { phone: "9800012345", name: "Priya" } });
    const otp = await __otpRow({ where: { role: "cust", tenant_id: TID, phone: "9800012345", used: 0 }, order: [["id", "DESC"]] });
    assert(otp && otp.identity_id, "customer provisioned + OTP stored");
    const login = await call("POST", "/auth/verify-otp", { body: { phone: "9800012345", otp: otp.code } });
    const token = login.token;
    out.push("marketplace self-signup: phone-OTP login (customer auto-provisioned)");

    // aud wall: no token -> 401
    const wall = await req("GET", "/me", {});
    assert(wall.status === 401, "unauthenticated rejected");
    out.push("aud wall: unauthenticated -> 401");

    // 2) me + KYC
    const me = await call("GET", "/me", { token });
    assert(me.customer.name === "Priya" && me.kyc, "me returns customer + KYC shell");
    await call("POST", "/kyc", { token, body: { dob: "1997-07-07", dl_number: "KA0120200007", dl_class: "LMV", dl_expiry: F } });
    out.push("customer profile + KYC self-service");

    // 3) marketplace search with availability
    const W = { pickup_at: "2028-10-01T10:00:00Z", return_at: "2028-10-03T10:00:00Z" };
    const list = (await call("GET", `/vehicles?pickup_at=${W.pickup_at}&return_at=${W.return_at}`, { token })).vehicles;
    const card = list.find((c) => c.vehicle_id === veh.id);
    assert(card && card.available === true && card.daily_rate === 1500, `vehicle listed + available @ 1500/day`);
    out.push("marketplace search: vehicle listed, priced, available");

    // 4) self-service booking (pinned to this customer)
    const bk = (await req("POST", "/bookings", { token, body: { vehicle_id: veh.id, rate_plan_id: plan.id, ...W } })).json.booking;
    assert(bk.status === "confirmed" && bk.customer_ref === me.customer.id, "booking confirmed + pinned to the customer");
    out.push(`self-service booking ${bk.booking_no} confirmed`);

    // now that vehicle is booked, the same window is unavailable
    const list2 = (await call("GET", `/vehicles?pickup_at=${W.pickup_at}&return_at=${W.return_at}`, { token })).vehicles;
    assert(list2.find((c) => c.vehicle_id === veh.id).available === false, "vehicle now unavailable for that window");

    // 5) my bookings
    const mine = (await call("GET", "/bookings", { token })).bookings;
    assert(mine.length === 1 && mine[0].id === bk.id, "my-bookings shows only the customer's booking");
    out.push("my-bookings scoped to the customer");

    console.log("\nP11 marketplace test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["rental_booking_items", "rental_bookings", "rental_customer_kyc", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rental_audit_log", "etms_app_otps"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.rider_users.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP11 marketplace test FAILED:", e.message); process.exit(1); });
