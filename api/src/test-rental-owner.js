"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * P12 test: owner/host portal (/owner/v1) + admin period settlement. Owner
 * phone-OTP login, own-vehicle + earnings scope, and a fixed-monthly period
 * payout run + mark-paid. Real DB, throwaway tenant.
 *
 *   node src/test-rental-owner.js
 */
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");

const TID = 999919;
const F = "2030-01-01";

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { if (req.path.startsWith("/rental")) { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; } next(); });
  app.use("/owner/v1", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/owner"));
  app.use("/rental", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/rental"));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;
  const H = { "Content-Type": "application/json", "X-Tenant-Id": String(TID) };

  const req = async (m, p, { body, token } = {}) => {
    const r = await fetch(root + p, { method: m, headers: { ...H, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const call = async (m, p, o) => { const r = await req(m, p, o); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    // seed: 2 vehicles owned by one host on a fixed-monthly payout of 10000 each
    const vt = await models.vehicle_types.findOne();
    const owner = await models.vendors.create({ tenant_id: TID, name: "Host Ravi", phone: "9700011122", vendor_type: "owner", bank_account: "1234", bank_ifsc: "HDFC0001" });
    const v1 = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0008", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", brand_model: "Hyundai i20" });
    const v2 = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0009", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", brand_model: "Tata Nexon" });
    for (const v of [v1, v2]) await models.rental_vehicle_ownership.create({ tenant_id: TID, vehicle_id: v.id, owner_id: owner.id, payout_type: "fixed_monthly", fixed_amount: 10000, ownership_pct: 100, active: 1 });

    // owner login
    await call("POST", "/owner/v1/auth/request-otp", { body: { phone: "9700011122" } });
    const otp = await __otpRow({ where: { role: "own", tenant_id: TID, phone: "9700011122", used: 0 }, order: [["id", "DESC"]] });
    const login = await call("POST", "/owner/v1/auth/verify-otp", { body: { phone: "9700011122", otp: otp.code } });
    const token = login.token;
    out.push("owner phone-OTP login (owner = vendors row)");

    // aud wall
    const wall = await req("GET", "/owner/v1/vehicles", {});
    assert(wall.status === 401, "unauthenticated owner rejected");

    // owner sees only their vehicles
    const vs = (await call("GET", "/owner/v1/vehicles", { token })).vehicles;
    assert(vs.length === 2 && vs.every((x) => x.payout_type === "fixed_monthly"), "owner sees their 2 vehicles");
    out.push("owner portal: own 2 vehicles scoped");

    // earnings empty before a period run
    let earn = await call("GET", "/owner/v1/earnings", { token });
    assert(earn.total_payable === 0, "no payouts yet");

    // admin runs the monthly period settlement
    const run = await call("POST", `/rental/owners/${owner.id}/settle-period`, { body: { period: "2028-11" } });
    assert(run.owner_settlements.length === 2 && Number(run.owner_settlements[0].net_payable) === 10000, "fixed-monthly payout per vehicle = 10000");
    out.push("admin period settlement: 2 x fixed-monthly 10000 payouts created");

    // owner now sees 20000 payable
    earn = await call("GET", "/owner/v1/earnings", { token });
    assert(earn.total_payable === 20000, `owner payable 20000 (got ${earn.total_payable})`);
    out.push("owner earnings: 20000 payable");

    // admin marks one paid
    await call("POST", `/rental/owner-settlements/${run.owner_settlements[0].id}/pay`);
    earn = await call("GET", "/owner/v1/earnings", { token });
    assert(earn.total_payable === 10000 && earn.total_paid === 10000, "after one payout: 10000 paid, 10000 payable");
    out.push("payout marked paid: 10000 paid / 10000 payable");

    console.log("\nP12 owner-portal test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["rental_owner_settlements", "rental_vehicle_ownership", "rental_audit_log", "etms_app_otps"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.vendors.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP12 owner-portal test FAILED:", e.message); process.exit(1); });
