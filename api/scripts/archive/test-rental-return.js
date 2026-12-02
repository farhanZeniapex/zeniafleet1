"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * P9 test: return + check-in. Full handover, then a return that reconciles KM
 * (extra distance), fuel (shortfall by policy) and NEW damage (return
 * condition-map vs handover). Real DB, stub admin auth, throwaway tenant.
 *
 *   node src/test-rental-return.js
 */
process.env.DOC_STORAGE = "local"; // photos go to api/uploads, never the live bucket
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");
const ev = require("./_test-evidence");

const TID = 999916;
const F = "2030-01-01";

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); });
  app.use("/rental", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/rental"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/rental`;

  const raw = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, json: await r.json() }; };
  const call = async (m, p, b) => { const r = await raw(m, p, b); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    // ---- seed + full handover ----
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0005", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", insurance_expiry: F, seats: 5 });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: veh.id, listed: 1, permit_expiry: F, fuel_policy: "full_to_full" });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: veh.id, rental_status: "available" });
    const V = veh.id;
    const plan = (await call("POST", "/rate-plans", { name: "Std", vehicle_id: V, daily_rate: 2000, extra_km_rate: 12, km_allowance_day: 100, gst_pct: 18, deposit: 5000 })).rate_plan;
    const cust = (await call("POST", "/customers", { name: "Sara", phone: "9813334444" })).customer;
    await call("POST", `/customers/${cust.id}/kyc`, { dob: "1994-02-02", dl_number: "KA0120200003", dl_class: "LMV", dl_expiry: F });
    await call("POST", `/customers/${cust.id}/kyc/verify`);

    const bk = (await raw("POST", "/bookings", { vehicle_id: V, rate_plan_id: plan.id, customer_ref: cust.id, pickup_at: "2028-08-01T10:00:00Z", return_at: "2028-08-04T10:00:00Z" })).json.booking;
    assert(Number(bk.km_included) === 300, `3-day booking includes 300 km (got ${bk.km_included})`);
    await call("POST", `/bookings/${bk.id}/transition`, { to: "ready" });
    await ev.signViaOtp(base, TID, bk.id);
    await ev.addTripPhotos(base, bk.id, "handover");
    await call("POST", `/bookings/${bk.id}/deposit`, { amount: 5000, method: "upi" });
    await call("POST", `/bookings/${bk.id}/handover`, { odo_km: 15000, fuel_level: 100, conditions: [{ part: "front_bumper", damage_type: "scratch", severity: "minor", est_cost: 500 }] });
    out.push("handover done: odo 15000, fuel 100, front_bumper pre-existing scratch");

    // ---- R7 return gates (Yug 9d94119): odometer, not below the start, fuel, 4 photos ----
    let g = await raw("POST", `/bookings/${bk.id}/return`, { fuel_level: 60 });
    assert(g.status === 422 && g.json.code === "ODO_REQUIRED", `return blocked without odometer (${g.json.code})`);
    g = await raw("POST", `/bookings/${bk.id}/return`, { odo_km: 14900, fuel_level: 60 });
    assert(g.status === 422 && g.json.code === "ODO_BELOW_START", `return odometer below handover refused (${g.json.code})`);
    g = await raw("POST", `/bookings/${bk.id}/return`, { odo_km: 15600 });
    assert(g.status === 422 && g.json.code === "FUEL_REQUIRED", `return blocked without fuel (${g.json.code})`);
    g = await raw("POST", `/bookings/${bk.id}/return`, { odo_km: 15600, fuel_level: 60 });
    assert(g.status === 422 && g.json.code === "PHOTOS_REQUIRED", `return blocked without photos (${g.json.code})`);
    const late = await ev.uploadPhoto(base, bk.id, "handover:interior");
    assert(late.status === 409 && late.json.code === "WRONG_STAGE", `handover photo refused once the car is out (${late.status})`);
    await ev.addTripPhotos(base, bk.id, "return");
    out.push("return blocked without odometer / below start / fuel / 4 photos; handover photos frozen once out");

    // ---- return: 600 km driven, 40% fuel short, 1 new dent, pre-existing bumper re-reported ----
    const ret = await call("POST", `/bookings/${bk.id}/return`, {
      odo_km: 15600, fuel_level: 60, fuel_capacity_l: 40, fuel_price_per_litre: 100,
      conditions: [
        { part: "left_door", damage_type: "dent", severity: "moderate", est_cost: 3000 },
        { part: "front_bumper", damage_type: "scratch", severity: "minor", est_cost: 500 },
      ],
    });

    // KM: 600 driven - 300 included = 300 extra x 12 = 3600
    assert(ret.km.total_km === 600 && ret.km.extra_km === 300 && Number(ret.km.extra_charge) === 3600, `extra KM (driven ${ret.km.total_km}, extra ${ret.km.extra_km}, charge ${ret.km.extra_charge})`);
    // Fuel: 40% of 40L = 16L x 100 = 1600
    assert(Number(ret.fuel.difference_l) === 16 && Number(ret.fuel.adjustment) === 1600, `fuel shortfall (${ret.fuel.difference_l}L, adj ${ret.fuel.adjustment})`);
    // Damage: only left_door is NEW; front_bumper pre-existing -> not charged
    assert(ret.damages.length === 1 && ret.damages[0].part === "left_door" && Number(ret.charges.damage_total) === 3000, `new damage only (count ${ret.damages.length}, total ${ret.charges.damage_total})`);
    assert(Number(ret.charges.total_return_charges) === 8200, `total return charges 3600+1600+3000 = 8200 (got ${ret.charges.total_return_charges})`);
    out.push("return reconciled: extra-KM 3600 + fuel 1600 + new-damage 3000 = 8200");

    // condition-map: return inspection flags left_door new, front_bumper not-new
    const insp = (await call("GET", `/bookings/${bk.id}/inspections`)).inspections;
    const rIns = insp.find((i) => i.kind === "return");
    const ld = rIns.conditions.find((c) => c.part === "left_door");
    const fb = rIns.conditions.find((c) => c.part === "front_bumper");
    assert(ld.is_new === 1 && fb.is_new === 0, "condition-map: left_door NEW, front_bumper pre-existing");
    out.push("condition-map diff: left_door flagged new, front_bumper pre-existing (no charge)");

    // booking + vehicle state
    const bAfter = (await call("GET", `/bookings/${bk.id}`)).booking;
    assert(bAfter.status === "inspection", "booking now in inspection");
    const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: TID, vehicle_id: V } });
    assert(st.rental_status === "inspection" && st.current_km === 15600, "vehicle -> inspection, current_km 15600");
    out.push("booking -> inspection; vehicle -> inspection, current_km 15600");

    console.log("\nP9 return test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    await ev.cleanupEvidence(TID);
    for (const m of ["rental_damages", "rental_km_logs", "rental_fuel_txns", "rental_vehicle_conditions", "rental_inspections", "rental_deposits", "rental_agreements", "rental_booking_items", "rental_bookings", "rental_customer_kyc", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rental_audit_log"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.rider_users.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP9 return test FAILED:", e.message); process.exit(1); });
