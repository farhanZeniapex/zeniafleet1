"use strict";
/**
 * P5 test: pricing engine, inquiry -> quote -> accept -> booking, auto-priced
 * line items, the booking state machine (valid + invalid transitions), and
 * cancel-frees-the-vehicle. Real DB, stub admin auth, throwaway tenant.
 *
 *   node src/test-rental-lifecycle.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");

const TID = 999912;
const F = "2030-01-01";

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); });
  app.use("/rental", require("./routes/rental"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/rental`;

  const raw = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, json: await r.json() }; };
  const call = async (m, p, b) => { const r = await raw(m, p, b); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    // ---- seed vehicle + rate plan + addon ----
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0002", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", insurance_expiry: F, seats: 5 });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: veh.id, listed: 1, permit_expiry: F, registration_type: "self_drive_rental" });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: veh.id, rental_status: "available" });
    const V = veh.id;
    const plan = (await call("POST", "/rate-plans", { name: "Standard", vehicle_id: V, daily_rate: 2000, weekly_rate: 12000, monthly_rate: 40000, extra_km_rate: 12, km_allowance_day: 300, deposit: 5000, gst_pct: 18 })).rate_plan;
    const gps = (await call("POST", "/addons", { name: "GPS", price: 200, per: "day" })).addon;

    // 1) pricing: 10-day rental + GPS. base = 1 week (12000) + 3 days (6000) = 18000;
    //    GPS 200 x 10 = 2000; subtotal 20000; GST 18% = 3600; total 23600; km 3000
    const Wprice = { pickup_at: "2028-01-01T10:00:00Z", return_at: "2028-01-11T10:00:00Z" };
    const q0 = (await call("POST", "/quotes", { vehicle_id: V, rate_plan_id: plan.id, ...Wprice, addons: [{ addon_id: gps.id, qty: 1 }] })).priced;
    assert(q0.days === 10 && q0.base === 18000 && q0.total === 23600 && q0.km_included === 3000, `pricing math (days=${q0.days} base=${q0.base} total=${q0.total} km=${q0.km_included})`);
    out.push(`pricing: 10d = week+3d base 18000 + GPS 2000, GST 18% -> total 23600, km 3000`);

    // 2) inquiry -> quote -> accept -> booking (with the GPS addon carried through)
    const inq = (await call("POST", "/inquiries", { name: "Rahul", phone: "9800000009", vehicle_type: "SUV", ...Wprice })).inquiry;
    const q = (await call("POST", "/quotes", { inquiry_id: inq.id, vehicle_id: V, rate_plan_id: plan.id, ...Wprice, addons: [{ addon_id: gps.id, qty: 1 }] })).quote;
    const acc = await raw("POST", `/quotes/${q.id}/accept`);
    assert(acc.status === 201 && acc.json.booking.status === "confirmed" && Number(acc.json.booking.total) === 23600, `accept -> booking total matches quote (${acc.json.booking.total})`);
    const bId = acc.json.booking.id;
    out.push(`inquiry -> quote -> accept -> booking #${acc.json.booking.booking_no} (total 23600, matches quote)`);

    // 3) booking auto-priced line items present
    const detail = (await call("GET", `/bookings/${bId}`)).booking;
    assert(detail.rental_booking_items && detail.rental_booking_items.length === 2, `booking has base+addon line items (got ${detail.rental_booking_items?.length})`);
    const inqAfter = (await call("GET", "/inquiries", null)).inquiries.find((x) => x.id === inq.id);
    assert(inqAfter.lead_status === "won", "inquiry marked won");
    out.push("booking auto-priced with 2 line items; inquiry marked won");

    // 4) state machine: invalid jump rejected, valid chain walks
    let bad = await raw("POST", `/bookings/${bId}/transition`, { to: "completed" });
    assert(bad.status === 409 && bad.json.code === "BAD_TRANSITION", `invalid transition rejected (got ${bad.status})`);
    for (const to of ["ready", "handover", "active", "returned", "inspection", "settlement", "completed"]) {
      const r = await call("POST", `/bookings/${bId}/transition`, { to });
      assert(r.booking.status === to, `transition to ${to}`);
    }
    out.push("state machine: invalid jump 409, full valid chain confirmed->...->completed walked");

    // 5) cancel frees the vehicle
    const Wc = { pickup_at: "2028-02-01T10:00:00Z", return_at: "2028-02-03T10:00:00Z" };
    const c = await raw("POST", "/bookings", { vehicle_id: V, rate_plan_id: plan.id, ...Wc });
    assert(c.status === 201, "cancel-test booking confirmed");
    let av = await call("POST", "/availability", { vehicle_id: V, ...Wc });
    assert(av.available === false, "window unavailable while booked");
    await call("POST", `/bookings/${c.json.booking.id}/transition`, { to: "cancelled" });
    av = await call("POST", "/availability", { vehicle_id: V, ...Wc });
    assert(av.available === true, "window available again after cancel");
    out.push("cancel frees the vehicle: window bookable again");

    console.log("\nP5 lifecycle test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["rental_booking_items", "rental_bookings", "rental_quotes", "rental_inquiries", "rental_addons", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rental_audit_log"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP5 lifecycle test FAILED:", e.message); process.exit(1); });
