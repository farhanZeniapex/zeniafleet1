"use strict";
/**
 * P13 test: reports + analytics. Fleet status, revenue summary, revenue-by-
 * vehicle, and utilization, computed from seeded completed bookings +
 * settlements. Also checks the onboarding checklist. Real DB, throwaway tenant.
 *
 *   node src/test-rental-reports.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");

const TID = 999920;

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); });
  app.use("/rental", require("./routes/rental"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/rental`;

  const call = async (m, p) => { const r = await fetch(base + p, { method: m, headers: { "Content-Type": "application/json" } }); const j = await r.json(); if (!j.ok) throw new Error(`${m} ${p} -> ${r.status} ${j.message}`); return j; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  async function seedBooking(vehId, pickup, ret, gross) {
    const b = await models.rental_bookings.create({ tenant_id: TID, booking_no: "T" + Math.random().toString(36).slice(2, 8), vehicle_id: vehId, pickup_at: pickup, return_at: ret, actual_return_at: ret, status: "completed", total: gross });
    await models.rental_settlements.create({ tenant_id: TID, booking_id: b.id, gross, net_balance: gross, settle_status: "final" });
    return b;
  }

  try {
    const vt = await models.vehicle_types.findOne();
    const v1 = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0010", vehicle_type_id: vt ? vt.id : 1 });
    const v2 = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0011", vehicle_type_id: vt ? vt.id : 1 });
    for (const v of [v1, v2]) await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: v.id, listed: 1 });
    await models.rental_rate_plans.create({ tenant_id: TID, name: "P", vehicle_id: v1.id, daily_rate: 2000 });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: v1.id, rental_status: "on_rent" });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: v2.id, rental_status: "available" });
    // v1: two rentals (Dec 1-3, Dec 5-6) totalling 8000; v2: one rental (Dec 10-12) 4000
    await seedBooking(v1.id, "2028-12-01T10:00:00Z", "2028-12-03T10:00:00Z", 5000);
    await seedBooking(v1.id, "2028-12-05T10:00:00Z", "2028-12-06T10:00:00Z", 3000);
    await seedBooking(v2.id, "2028-12-10T10:00:00Z", "2028-12-12T10:00:00Z", 4000);

    // fleet status
    const fleet = await call("GET", "/analytics/fleet");
    assert(fleet.total === 2 && fleet.by_status.on_rent === 1 && fleet.by_status.available === 1, "fleet status counts");
    out.push("fleet analytics: 2 vehicles (1 on_rent, 1 available)");

    // revenue summary
    const sum = await call("GET", "/reports/summary");
    assert(sum.bookings === 3 && sum.completed === 3 && sum.revenue === 12000 && sum.avg_booking_value === 4000, `summary (rev ${sum.revenue}, avg ${sum.avg_booking_value})`);
    out.push("summary: 3 bookings, revenue 12000, avg 4000");

    // revenue by vehicle
    const rbv = (await call("GET", "/reports/revenue-by-vehicle")).by_vehicle;
    const r1 = rbv.find((x) => x.vehicle_id === v1.id), r2v = rbv.find((x) => x.vehicle_id === v2.id);
    assert(r1.revenue === 8000 && r1.bookings === 2 && r2v.revenue === 4000, "revenue-by-vehicle split");
    out.push("revenue-by-vehicle: v1 8000 (2), v2 4000 (1)");

    // utilization over December (31 days): v1 used 2+1 = 3 days
    const util = await call("GET", "/reports/utilization?from=2028-12-01T00:00:00Z&to=2029-01-01T00:00:00Z");
    const u1 = util.by_vehicle.find((x) => x.vehicle_id === v1.id);
    assert(u1.used_days === 3, `v1 utilization used_days 3 (got ${u1.used_days})`);
    out.push(`utilization: v1 used 3 days over ${util.span_days}-day window (${u1.utilization_pct}%)`);

    // onboarding checklist reflects real data
    const onb = await call("GET", "/onboarding");
    assert(onb.ready_to_go_live === true && onb.counts.listed === 2 && onb.counts.plans === 1, "onboarding ready + counts");
    out.push("onboarding checklist: ready to go live (2 listed, 1 rate plan)");

    console.log("\nP13 reports test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["rental_settlements", "rental_bookings", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP13 reports test FAILED:", e.message); process.exit(1); });
