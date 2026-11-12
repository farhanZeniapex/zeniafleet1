"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * P7 test: the handover gate (agreement + deposit + KYC all required) and the
 * starting inspection with the condition-map. Real DB, stub admin auth,
 * throwaway tenant.
 *
 *   node src/test-rental-handover.js
 */
process.env.DOC_STORAGE = "local"; // photos go to api/uploads, never the live bucket
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");
const ev = require("./_test-evidence");

const TID = 999914;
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
    // ---- seed vehicle + rate plan + customer + booking (confirmed -> ready) ----
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0003", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", insurance_expiry: F, seats: 5 });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: veh.id, listed: 1, permit_expiry: F, min_age: 21 });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: veh.id, rental_status: "available" });
    const V = veh.id;
    const plan = (await call("POST", "/rate-plans", { name: "Std", vehicle_id: V, daily_rate: 2000, deposit: 5000, gst_pct: 18, km_allowance_day: 300 })).rate_plan;
    const cust = (await call("POST", "/customers", { name: "Arjun", phone: "9812345678" })).customer;
    await call("POST", `/customers/${cust.id}/kyc`, { dob: "1996-04-10", dl_number: "KA0120200002", dl_class: "LMV", dl_expiry: F });

    const W = { pickup_at: "2028-06-01T10:00:00Z", return_at: "2028-06-04T10:00:00Z" };
    const bk = (await raw("POST", "/bookings", { vehicle_id: V, rate_plan_id: plan.id, customer_ref: cust.id, ...W })).json.booking;
    assert(Number(bk.deposit_amount) === 5000, "booking carries the plan deposit");
    await call("POST", `/bookings/${bk.id}/transition`, { to: "ready" });
    out.push(`booking #${bk.booking_no} ready (deposit due 5000)`);

    // gate 1: KYC not verified (checked first)
    let r = await raw("POST", `/bookings/${bk.id}/handover`, { odo_km: 15000, fuel_level: 100 });
    assert(r.status === 422 && r.json.code === "KYC_GATE", `handover blocked while KYC unverified (${r.json.code})`);
    out.push("handover blocked: KYC gate (422)");
    await call("POST", `/customers/${cust.id}/kyc/verify`);

    // gate 2: no agreement
    r = await raw("POST", `/bookings/${bk.id}/handover`, { odo_km: 15000, fuel_level: 100 });
    assert(r.status === 422 && r.json.code === "AGREEMENT_REQUIRED", `handover blocked without agreement (${r.json.code})`);
    out.push("handover blocked: agreement required (422)");
    // the office can't type the renter's signature (R7, Yug e528393)
    r = await raw("POST", `/bookings/${bk.id}/agreement`, { signed_by: "Arjun" });
    assert(r.status === 403 && r.json.code === "ADMIN_CANNOT_SIGN", `typed signature refused (${r.status} ${r.json.code})`);
    r = await raw("POST", `/agreements/${bk.id}/sign`, { otp: "0000" });
    assert(r.status === 422 && r.json.code === "BAD_OTP", `wrong code is 422 not 401 (${r.status})`);
    const sg = await ev.signViaOtp(base, TID, bk.id);
    assert(/^Arjun \(OTP to ••5678\)$/.test(sg.agreement.signed_by || ""), `signer is the renter's phone (${sg.agreement.signed_by})`);
    out.push("typed signature 403; renter signs with a one-time code to their phone");

    // gate 3: no deposit
    r = await raw("POST", `/bookings/${bk.id}/handover`, { odo_km: 15000, fuel_level: 100 });
    assert(r.status === 422 && r.json.code === "DEPOSIT_REQUIRED", `handover blocked without deposit (${r.json.code})`);
    out.push("handover blocked: deposit required (422)");
    await call("POST", `/bookings/${bk.id}/deposit`, { amount: 5000, method: "upi", mode: "collect" });

    // gate 4: evidence (R7, Yug 9d94119): odometer, fuel and at least 4 photos
    r = await raw("POST", `/bookings/${bk.id}/handover`, { fuel_level: 100 });
    assert(r.status === 422 && r.json.code === "ODO_REQUIRED", `handover blocked without odometer (${r.json.code})`);
    r = await raw("POST", `/bookings/${bk.id}/handover`, { odo_km: 15000 });
    assert(r.status === 422 && r.json.code === "FUEL_REQUIRED", `handover blocked without fuel (${r.json.code})`);
    await ev.addTripPhotos(base, bk.id, "handover", ["front", "back", "left"]);
    r = await raw("POST", `/bookings/${bk.id}/handover`, { odo_km: 15000, fuel_level: 100 });
    assert(r.status === 422 && r.json.code === "PHOTOS_REQUIRED", `handover blocked with 3 of 4 photos (${r.json.code})`);
    const pdf = await ev.uploadPhoto(base, bk.id, "handover:right", Buffer.from("%PDF-1.4 not a photo"), "car.jpg", "image/jpeg");
    assert(pdf.status === 400, `a PDF named .jpg is refused as a trip photo (${pdf.status})`);
    const ret = await ev.uploadPhoto(base, bk.id, "return:front");
    assert(ret.status === 409 && ret.json.code === "WRONG_STAGE", `return photo refused before handover (${ret.status})`);
    await ev.addTripPhotos(base, bk.id, "handover", ["right"]);
    await ev.addTripPhotos(base, bk.id, "handover", ["right"]); // a retake replaces, never adds
    const tp = await call("GET", `/trip-photos/${bk.id}`);
    assert(tp.photos.length === 4 && tp.min.handover === 4, `4 handover photos on file, retake replaced (${tp.photos.length})`);
    out.push("handover blocked without odometer / fuel / 4 photos; bytes-sniffed images only; retake replaces");

    // all gates clear -> hand over with existing-damage condition-map
    const ho = await call("POST", `/bookings/${bk.id}/handover`, {
      odo_km: 15000, fuel_level: 100, signed_by: "Arjun",
      checklist: { spare_tyre: true, tools: true, ac: true },
      conditions: [{ part: "front_bumper", damage_type: "scratch", severity: "minor", est_cost: 500 }],
    });
    assert(ho.booking.status === "active", "booking now active");
    out.push("all gates cleared -> handover done, booking ACTIVE");

    // inspection + condition-map recorded
    const insp = (await call("GET", `/bookings/${bk.id}/inspections`)).inspections;
    assert(insp.length === 1 && insp[0].kind === "handover" && insp[0].odo_km === 15000, "handover inspection recorded (odo 15000)");
    assert(insp[0].conditions.length === 1 && insp[0].conditions[0].is_existing === 1, "existing damage captured on the condition-map");
    out.push("starting inspection + condition-map: 1 existing-damage point recorded");

    // vehicle now on_rent with the starting odometer
    const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: TID, vehicle_id: V } });
    assert(st.rental_status === "on_rent" && st.current_km === 15000, "vehicle on_rent with starting odometer");
    out.push("vehicle state -> on_rent, current_km 15000");

    console.log("\nP7 handover test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    await ev.cleanupEvidence(TID);
    for (const m of ["rental_vehicle_conditions", "rental_inspections", "rental_deposits", "rental_agreements", "rental_booking_items", "rental_bookings", "rental_customer_kyc", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rental_audit_log"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.rider_users.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP7 handover test FAILED:", e.message); process.exit(1); });
