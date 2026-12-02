"use strict";
/**
 * P8 test: rental extension. Prices the extra days, re-validates availability
 * (a conflicting booking blocks the extension window; a clear window succeeds),
 * and bumps the booking's return, totals and included-KM. Real DB, stub auth.
 *
 *   node src/test-rental-extend.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");

const TID = 999915;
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
    // ---- seed vehicle + plan ----
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0004", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", insurance_expiry: F, seats: 5 });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: veh.id, listed: 1, permit_expiry: F });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: veh.id, rental_status: "available" });
    const V = veh.id;
    const plan = (await call("POST", "/rate-plans", { name: "Std", vehicle_id: V, daily_rate: 2000, extra_day_rate: 1800, gst_pct: 18, km_allowance_day: 300 })).rate_plan;

    // Booking A [Jul 1..Jul 3] = 2 days, base 4000, GST 720, total 4720, km 600
    const A = (await raw("POST", "/bookings", { vehicle_id: V, rate_plan_id: plan.id, pickup_at: "2028-07-01T10:00:00Z", return_at: "2028-07-03T10:00:00Z" })).json.booking;
    assert(Number(A.total) === 4720 && Number(A.km_included) === 600, `A priced (total ${A.total}, km ${A.km_included})`);
    // set A active (skip the full handover for this focused test)
    await models.rental_bookings.update({ status: "active" }, { where: { id: A.id } });
    // Booking B [Jul 5..Jul 7] blocks the far extension window
    await raw("POST", "/bookings", { vehicle_id: V, rate_plan_id: plan.id, pickup_at: "2028-07-05T10:00:00Z", return_at: "2028-07-07T10:00:00Z" });
    out.push("booking A active (2d, total 4720); booking B holds Jul 5-7");

    // extend A into B's window -> 409 conflict
    let r = await raw("POST", `/bookings/${A.id}/extend`, { new_return_at: "2028-07-06T10:00:00Z" });
    assert(r.status === 409 && r.json.code === "EXTENSION_CONFLICT", `extension into B blocked (${r.json.code})`);
    out.push("extend into a conflicting window -> 409 EXTENSION_CONFLICT");

    // invalid: earlier than current return
    r = await raw("POST", `/bookings/${A.id}/extend`, { new_return_at: "2028-07-02T10:00:00Z" });
    assert(r.status === 400 && r.json.code === "BAD_WINDOW", "earlier return rejected");
    out.push("extend to an earlier return -> 400 BAD_WINDOW");

    // extend A by 1 clear day (Jul 3 -> Jul 4), extra 1800 + 18% = 2124
    const ex = await call("POST", `/bookings/${A.id}/extend`, { new_return_at: "2028-07-04T10:00:00Z" });
    assert(ex.extra_days === 1 && Number(ex.extra_amount) === 2124, `extra priced (days ${ex.extra_days}, amount ${ex.extra_amount})`);
    assert(Number(ex.booking.total) === 6844 && Number(ex.booking.km_included) === 900, `booking bumped (total ${ex.booking.total}, km ${ex.booking.km_included})`);
    out.push("extend +1 day: extra 1800+GST = 2124, total 4720 -> 6844, km 600 -> 900");

    // extension record + line item persisted
    const exts = await models.rental_extensions.count({ where: { tenant_id: TID, booking_id: A.id } });
    const items = await models.rental_booking_items.count({ where: { tenant_id: TID, booking_id: A.id, kind: "extra_day" } });
    assert(exts === 1 && items === 1, "extension record + extra_day line item persisted");
    out.push("extension record + extra_day line item persisted");

    console.log("\nP8 extension test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["rental_extensions", "rental_booking_items", "rental_bookings", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rental_audit_log"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP8 extension test FAILED:", e.message); process.exit(1); });
