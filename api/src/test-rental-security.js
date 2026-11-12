"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * P14 hardening: tenant isolation + auth wall sweep. Two tenants with their own
 * vehicles, customers and bookings. Proves: a customer token only ever sees its
 * own tenant + its own rows; an admin view is scoped to its tenant; a cross-
 * tenant booking attempt fails; and every unauthenticated / wrong-aud request
 * is rejected. Real DB, throwaway tenants.
 *
 *   node src/test-rental-security.js
 */
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");

const A = 999930, B = 999931;
const F = "2030-01-01";

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  // admin routes: tenant from an X-Admin-Tenant header so we can test both views
  app.use("/rental", (req, _res, next) => { req.tenantId = Number(req.headers["x-admin-tenant"]) || A; req.admin = { id: 1, email: "t" }; next(); }, require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/rental"));
  app.use("/cust/v1", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/cust"));
  app.use("/owner/v1", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/owner"));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;

  const req = async (m, p, { body, token, tenant, adminTenant } = {}) => {
    const h = { "Content-Type": "application/json" };
    if (token) h.Authorization = `Bearer ${token}`;
    if (tenant) h["X-Tenant-Id"] = String(tenant);
    if (adminTenant) h["X-Admin-Tenant"] = String(adminTenant);
    const r = await fetch(root + p, { method: m, headers: h, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  async function seedTenant(TID, reg) {
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: reg, vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", insurance_expiry: F, seats: 5 });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: veh.id, listed: 1, permit_expiry: F });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: veh.id, rental_status: "available" });
    const plan = await models.rental_rate_plans.create({ tenant_id: TID, name: "P", vehicle_id: veh.id, daily_rate: 1500, deposit: 3000, gst_pct: 18, active: 1 });
    return { veh, plan };
  }

  try {
    const a = await seedTenant(A, "KA01AA1111");
    const b = await seedTenant(B, "MH02BB2222");

    // customer in tenant A signs up + books
    await req("POST", "/cust/v1/auth/request-otp", { tenant: A, body: { phone: "9800000031", name: "Aisha" } });
    const otpA = await __otpRow({ where: { role: "cust", tenant_id: A, phone: "9800000031", used: 0 }, order: [["id", "DESC"]] });
    const tokA = (await req("POST", "/cust/v1/auth/verify-otp", { tenant: A, body: { phone: "9800000031", otp: otpA.code } })).json.token;
    const bkA = (await req("POST", "/cust/v1/bookings", { token: tokA, body: { vehicle_id: a.veh.id, rate_plan_id: a.plan.id, pickup_at: "2029-01-01T10:00:00Z", return_at: "2029-01-03T10:00:00Z" } })).json.booking;
    // customer in tenant B signs up + books
    await req("POST", "/cust/v1/auth/request-otp", { tenant: B, body: { phone: "9800000032", name: "Bilal" } });
    const otpB = await __otpRow({ where: { role: "cust", tenant_id: B, phone: "9800000032", used: 0 }, order: [["id", "DESC"]] });
    const tokB = (await req("POST", "/cust/v1/auth/verify-otp", { tenant: B, body: { phone: "9800000032", otp: otpB.code } })).json.token;
    const bkB = (await req("POST", "/cust/v1/bookings", { token: tokB, body: { vehicle_id: b.veh.id, rate_plan_id: b.plan.id, pickup_at: "2029-01-01T10:00:00Z", return_at: "2029-01-03T10:00:00Z" } })).json.booking;
    out.push("two tenants seeded, each with a customer booking");

    // isolation 1: customer A sees only A's booking
    const mineA = (await req("GET", "/cust/v1/bookings", { token: tokA })).json.bookings;
    assert(mineA.length === 1 && mineA[0].id === bkA.id, "customer A sees only their own booking");

    // isolation 2: customer A cannot read tenant B's booking by id
    const cross = await req("GET", `/cust/v1/bookings/${bkB.id}`, { token: tokA });
    assert(cross.status === 404, "customer A cannot read tenant B's booking (404)");
    out.push("customer token is walled to its own tenant + own rows");

    // isolation 3: admin view is tenant-scoped
    const adminA = (await req("GET", "/rental/bookings", { adminTenant: A })).json.bookings;
    const adminB = (await req("GET", "/rental/bookings", { adminTenant: B })).json.bookings;
    assert(adminA.every((x) => x.id !== bkB.id) && adminB.every((x) => x.id !== bkA.id), "admin bookings never cross tenant");
    out.push("admin queries are tenant-scoped (no cross-tenant rows)");

    // isolation 4: cross-tenant booking attempt fails (admin A cannot book tenant B's vehicle)
    const xbook = await req("POST", "/rental/bookings", { adminTenant: A, body: { vehicle_id: b.veh.id, pickup_at: "2029-02-01T10:00:00Z", return_at: "2029-02-02T10:00:00Z" } });
    assert(xbook.status === 404 || xbook.json.ok === false, "cannot book another tenant's vehicle");
    out.push("cross-tenant booking blocked");

    // auth wall sweep
    const noAuth = await req("GET", "/cust/v1/me", {});
    assert(noAuth.status === 401, "no token -> 401");
    const wrongAud = await req("GET", "/owner/v1/vehicles", { token: tokA });
    assert(wrongAud.status === 401, "customer token on owner API -> 401");
    const badTok = await req("GET", "/cust/v1/me", { token: "garbage.token.value" });
    assert(badTok.status === 401, "malformed token -> 401");
    out.push("auth wall: no-token, wrong-aud and malformed-token all 401");

    console.log("\nP14 security/isolation test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const TID of [A, B]) {
      for (const m of ["rental_booking_items", "rental_bookings", "rental_customer_kyc", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rental_audit_log", "etms_app_otps"]) {
        await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
      }
      await models.rider_users.destroy({ where: { tenant_id: TID } }).catch(() => {});
      await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP14 security/isolation test FAILED:", e.message); process.exit(1); });
