"use strict";
/**
 * R7 test: the Yug P0 fixes ported into ZeniaFleets rental.
 *   - booking guards: lead time + past pickup for customers (office exempt),
 *     one live booking per customer, blacklisted customer refused
 *   - mock identity provider never marks a licence verified
 *   - the partner (vendor) view of a booking carries no renter PII or money
 *   - console sign-in lockout: 5 failures lock, 423, admin unlock, success resets
 * Signing, trip photos and odometer rules are covered in the handover / return
 * tests; ledger signs in r4. Real DB, stub admin auth, throwaway tenant.
 *
 *   node src/test-rental-r7.js
 */
process.env.DOC_STORAGE = "local";
require("./env");
const express = require("express");
const bcrypt = require("bcryptjs");
const { sequelize, models } = require("./db");

const TID = 999927;
const F = "2030-01-01";
const EMAIL = "lock.r7@test.local";

async function main() {
  await sequelize.authenticate();
  const ops = require("./services/rental-ops");
  const apps = require("./services/rental-apps");
  const app = express();
  app.use(express.json());
  app.use("/admin/v1", require("./routes/admin")); // the login doors, before any auth
  const stub = (req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test", role: "admin" }; req.user = req.admin; next(); };
  app.use("/rental", stub, require("./routes/rental"));
  app.use("/settings", stub, require("./routes/settings"));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;

  const raw = async (m, p, b) => { const r = await fetch(root + p, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, json: await r.json() }; };
  const call = async (m, p, b) => { const r = await raw(m, p, b); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const code = async (fn) => { try { await fn(); return "OK"; } catch (e) { return e.code || e.message; } };
  const hrs = (h) => new Date(Date.now() + h * 3600000).toISOString();
  const out = [];

  try {
    // ---- seed: two cars, one plan, one renter with verified KYC ----
    const vt = await models.vehicle_types.findOne();
    const mk = async (reg) => {
      const v = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: reg, vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", insurance_expiry: F, seats: 5 });
      await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: v.id, listed: 1, permit_expiry: F });
      await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: v.id, rental_status: "available" });
      return v.id;
    };
    const V1 = await mk("GJ01R70001"), V2 = await mk("GJ01R70002");
    const plan = (await call("POST", "/rental/rate-plans", { name: "Std", daily_rate: 2000, deposit: 5000, gst_pct: 18, km_allowance_day: 300 })).rate_plan;
    const cust = (await call("POST", "/rental/customers", { name: "Neha", phone: "9811122233" })).customer;
    await call("POST", `/rental/customers/${cust.id}/kyc`, { dob: "1995-01-01", dl_number: "GJ0120200077", dl_class: "LMV", dl_expiry: F });
    const asCust = (pickupAt, returnAt, vehicleId = V1) => ops.confirmBooking({ tenantId: TID, vehicleId, customerRef: cust.id, ratePlanId: plan.id, pickupAt, returnAt, source: "instant", actor: { kind: "customer", id: cust.id } });

    // ---- 1. lead time and past pickup: customers only ----
    assert(await code(() => asCust(hrs(-3), hrs(20))) === "PAST_PICKUP", "customer can't book a pickup in the past");
    assert(await code(() => asCust(hrs(2), hrs(30))) === "LEAD_TIME", "customer can't book a car 2 hours out (12h lead)");
    let r = await raw("POST", "/rental/bookings", { vehicle_id: V1, rate_plan_id: plan.id, customer_ref: cust.id, pickup_at: hrs(2), return_at: hrs(30) });
    assert(r.status === 201, `office may book last-minute (${r.status} ${r.json.code || ""})`);
    const first = r.json.booking;
    out.push("customer: past pickup 400 and 2h-ahead 422 LEAD_TIME; office books last-minute");

    // ---- 2. one live booking per customer, any car, any door ----
    r = await raw("POST", "/rental/bookings", { vehicle_id: V2, rate_plan_id: plan.id, customer_ref: cust.id, pickup_at: hrs(20), return_at: hrs(40) });
    assert(r.status === 409 && r.json.code === "CUSTOMER_HAS_BOOKING", `overlapping second booking refused (${r.status} ${r.json.code})`);
    assert(/REN-/.test(r.json.message) && r.json.message.includes(first.booking_no), "message names the clashing booking");
    assert(await code(() => asCust(hrs(24), hrs(48), V2)) === "CUSTOMER_HAS_BOOKING", "customer door refuses the overlap too");
    const later = await asCust(hrs(200), hrs(230), V2);
    assert(later.booking && later.booking.id, "a non-overlapping booking is fine");
    out.push("one live booking per customer: overlap refused 409 naming the clash; later dates fine");

    // ---- 3. blacklisted customer refused ----
    await call("POST", `/rental/customer-360/${cust.id}/blacklist`, { blocked: true, reason: "test" });
    r = await raw("POST", "/rental/bookings", { vehicle_id: V2, rate_plan_id: plan.id, customer_ref: cust.id, pickup_at: hrs(400), return_at: hrs(420) });
    assert(r.status === 409 && r.json.code === "CUSTOMER_BLOCKED", `blacklisted renter refused (${r.status} ${r.json.code})`);
    await call("POST", `/rental/customer-360/${cust.id}/blacklist`, { blocked: false });
    out.push("blacklisted renter can't be booked (409 CUSTOMER_BLOCKED)");

    // ---- 4. mock identity never verifies a licence ----
    delete process.env.IDENTITY_PROVIDER;
    const chk = await call("POST", "/rental/identity/check", { subject_type: "customer", subject_id: cust.id, kind: "dl", number: "GJ0120200077", dob: "1995-01-01" });
    assert(chk.provider === "mock", "provider is mock");
    const kyc = await models.rental_customer_kyc.findOne({ where: { tenant_id: TID, customer_ref: cust.id } });
    assert(!kyc.dl_verified, "mock DL check leaves dl_verified false");
    out.push("mock identity check recorded for audit but never marks the licence verified");

    // ---- 5. partner view strips renter PII and money ----
    await models.rental_payments.create({ tenant_id: TID, booking_id: first.id, amount: 1000, method: "upi", pay_status: "received", is_deposit: 0 });
    const vf = await apps.bookingFile({ tenantId: TID, bookingId: first.id, audience: "vendor" });
    const flat = JSON.stringify(vf);
    assert(!("customer_ref" in vf.booking) && vf.booking.total === undefined && vf.booking.deposit_amount === undefined, "no renter id, total or deposit on the booking");
    assert(Array.isArray(vf.payments) && vf.payments.length === 0, "no payments");
    assert(!flat.includes("9811122233") && !flat.includes("GJ0120200077"), "no phone or licence number anywhere");
    assert(vf.balance_due === undefined && vf.invoice === undefined, "no balance or invoice");
    const cf = await apps.bookingFile({ tenantId: TID, bookingId: first.id, audience: "customer" });
    assert(cf.payments.length === 1, "the renter's own file still shows their payment");
    out.push("partner booking file: no renter id, phone, licence, totals, payments or invoice");

    // ---- 6. sign-in lockout ----
    await models.tenants.findOrCreate({ where: { id: TID }, defaults: { id: TID, name: "R7 Test Co", slug: "r7-test-co", workspaces: ["rental"] } });
    await models.admin_users.create({ tenant_id: TID, name: "Lock Test", email: EMAIL, password_hash: bcrypt.hashSync("right-pass-r7", 8), role: "ops_manager", status: 1 });
    for (let i = 0; i < 5; i++) {
      r = await raw("POST", "/admin/v1/auth/login", { email: i % 2 ? EMAIL.toUpperCase() : EMAIL, password: "wrong" });
      assert(r.status === 401, `bad password ${i + 1} is 401 (${r.status})`);
    }
    r = await raw("POST", "/admin/v1/auth/login", { email: EMAIL, password: "right-pass-r7" });
    assert(r.status === 423 && r.json.code === "ACCOUNT_LOCKED", `6th try locked even with the right password (${r.status})`);
    for (let i = 0; i < 3; i++) await raw("POST", "/admin/v1/auth/login", { email: EMAIL, password: "right-pass-r7" });
    const sec = await call("GET", "/settings/security/logins");
    assert(sec.locked.includes(EMAIL) && sec.fails_by[EMAIL] === 5, `admin sees the lock with 5 real failures, retries not counted (${sec.fails_by[EMAIL]})`);
    assert(sec.attempts.some((a) => a.reason === "locked"), "refused attempts appear in the company log");
    r = await raw("POST", "/settings/security/unlock", { email: "someone@else.test" });
    assert(r.status === 404, "unlock is limited to this company's accounts");
    await call("POST", "/settings/security/unlock", { email: EMAIL });
    r = await raw("POST", "/admin/v1/auth/login", { email: EMAIL, password: "right-pass-r7" });
    assert(r.status === 200 && r.json.token, `signs in after unlock (${r.status})`);
    for (let i = 0; i < 4; i++) await raw("POST", "/admin/v1/auth/login", { email: EMAIL, password: "wrong" });
    r = await raw("POST", "/admin/v1/auth/login", { email: EMAIL, password: "right-pass-r7" });
    assert(r.status === 200, "4 failures after a success do not lock");
    out.push("lockout: 5 failures -> 423 (case-insensitive), retries don't extend it, admin unlock, success resets");

    console.log("\nR7 test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    await models.admin_login_attempts.destroy({ where: { email: EMAIL } }).catch(() => {});
    await models.admin_login_attempts.destroy({ where: { email: "someone@else.test" } }).catch(() => {});
    await models.admin_users.destroy({ where: { email: EMAIL } }).catch(() => {});
    for (const m of ["rental_payments", "rental_identity_checks", "rental_deposits", "rental_agreements", "rental_booking_items", "rental_bookings", "rental_customer_kyc", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rental_audit_log"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.rider_users.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.admin_login_attempts.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.tenants.destroy({ where: { id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nR7 test FAILED:", e.message); process.exit(1); });
