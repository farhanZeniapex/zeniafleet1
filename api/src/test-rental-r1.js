"use strict";
/**
 * R1 test: Locations (City -> Hub -> Yard), location-aware rate-plan
 * resolution, the allocation engine (priority strategies) and location-scoped
 * admin access. Real DB, throwaway tenant.
 *
 *   node src/test-rental-r1.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");

const TID = 999931;
const F = "2030-03-01T10:00:00Z", T = "2030-03-04T10:00:00Z"; // 3-day window

async function wipe() {
  for (const m of ["rental_user_locations", "rental_locations", "rental_rate_plans", "rental_vehicle_config", "rental_vehicle_state", "rental_vehicle_ownership", "rental_bookings", "fleet_vehicles"])
    await models[m].destroy({ where: { tenant_id: TID } });
}

async function main() {
  await sequelize.authenticate();
  await wipe();
  const app = express();
  app.use(express.json());
  // test auth: X-Admin-Id / X-Admin-Role switch the acting admin per request
  app.use((req, _res, next) => {
    req.tenantId = TID;
    req.admin = { id: Number(req.headers["x-admin-id"] || 1), email: "smoke@test", role: req.headers["x-admin-role"] || "ops_manager" };
    next();
  });
  app.use("/rental", require("./routes/rental"));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;

  const req = async (m, p, { body, admin } = {}) => {
    const h = { "Content-Type": "application/json" };
    if (admin) { h["X-Admin-Id"] = String(admin.id); if (admin.role) h["X-Admin-Role"] = admin.role; }
    const r = await fetch(root + p, { method: m, headers: h, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const call = async (m, p, o) => { const r = await req(m, p, o); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    const vt = await models.vehicle_types.findOne();
    const vtId = vt ? vt.id : 1;

    // ---- 1. build the location tree: Ahmedabad -> {Satellite, Bopal} -> yards
    const city = (await call("POST", "/rental/locations", { body: { kind: "city", name: "Ahmedabad", code: "AMD", state: "Gujarat" } })).location;
    const satellite = (await call("POST", "/rental/locations", { body: { kind: "hub", name: "Satellite Hub", code: "AMD-SAT", parent_id: city.id } })).location;
    const bopal = (await call("POST", "/rental/locations", { body: { kind: "hub", name: "Bopal Hub", code: "AMD-BOP", parent_id: city.id } })).location;
    const yardSat = (await call("POST", "/rental/locations", { body: { kind: "yard", name: "Satellite Yard A", code: "AMD-SAT-Y1", parent_id: satellite.id } })).location;
    const yardBop = (await call("POST", "/rental/locations", { body: { kind: "yard", name: "Bopal Yard A", code: "AMD-BOP-Y1", parent_id: bopal.id } })).location;
    out.push("location tree: 1 city / 2 hubs / 2 yards created");

    // hierarchy validation: a yard cannot hang off a city
    const bad = await req("POST", "/rental/locations", { body: { kind: "yard", name: "Rogue", parent_id: city.id } });
    assert(bad.status === 400 && !bad.json.ok, "yard-under-city must be rejected");
    // duplicate code rejected
    const dup = await req("POST", "/rental/locations", { body: { kind: "hub", name: "Dup", code: "AMD-SAT", parent_id: city.id } });
    assert(dup.status === 409, "duplicate code must be 409");
    out.push("hierarchy + unique-code validation enforced");

    // ---- 2. seed vehicles at yards, listed + configured
    async function mkVehicle(reg, cls, branchId, owned) {
      const v = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: reg, vehicle_type_id: vtId, veh_status: "active", availability: "available", brand_model: cls === "SUV" ? "Hyundai Creta" : "Maruti Swift", vehicle_class: cls });
      await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: v.id, branch_id: branchId, listed: 1, status: 1, fuel_policy: "full_to_full", deposit_default: 5000 });
      await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: v.id, rental_status: "available" });
      if (!owned) await models.rental_vehicle_ownership.create({ tenant_id: TID, vehicle_id: v.id, owner_id: 1, payout_type: "revenue_share", share_pct: 30, active: 1 });
      return v;
    }
    const vSat1 = await mkVehicle("GJ01SD0001", "Hatchback", yardSat.id, true);  // fleet-owned, Satellite yard
    const vSat2 = await mkVehicle("GJ01SD0002", "SUV", yardSat.id, false);       // host-owned, Satellite yard
    const vBop1 = await mkVehicle("GJ01SD0003", "Hatchback", yardBop.id, true);  // fleet-owned, Bopal yard
    out.push("3 vehicles configured/listed across 2 yards");

    // ---- 3. rate plans: a city-level branch plan + a vehicle plan on vSat2
    await models.rental_rate_plans.create({ tenant_id: TID, name: "Ahmedabad city default", scope: "branch", branch_id: city.id, daily_rate: 1500, deposit: 5000, sac_code: "9973", gst_pct: 18, active: 1, status: 1 });
    await models.rental_rate_plans.create({ tenant_id: TID, name: "Creta special", scope: "vehicle", vehicle_id: vSat2.id, daily_rate: 2600, deposit: 8000, sac_code: "9973", gst_pct: 18, active: 1, status: 1 });

    // ---- 4. allocation at Satellite hub: should return both Satellite vehicles, not Bopal
    const allocSat = (await call("POST", "/rental/allocation", { body: { location_id: satellite.id, pickup_at: F, return_at: T, priority: "same_location_first" } }));
    const satIds = allocSat.candidates.map((c) => c.registration_number).sort();
    assert(satIds.join(",") === "GJ01SD0001,GJ01SD0002", "Satellite allocation must list only the 2 Satellite vehicles, got " + satIds.join(","));
    assert(allocSat.candidates.every((c) => c.available), "all Satellite candidates available in an empty calendar");
    // rate-plan resolution: vSat2 -> its own vehicle plan (2600); vSat1 -> city branch plan (1500)
    const bySat = Object.fromEntries(allocSat.candidates.map((c) => [c.registration_number, c]));
    assert(Number(bySat["GJ01SD0002"].daily_rate) === 2600, "vehicle-scoped plan must win for Creta, got " + bySat["GJ01SD0002"].daily_rate);
    assert(Number(bySat["GJ01SD0001"].daily_rate) === 1500, "city branch plan must resolve for Swift, got " + bySat["GJ01SD0001"].daily_rate);
    out.push("allocation subtree-filters to Satellite + resolves rate plans (vehicle > branch-walk)");

    // ---- 5. allocation at the CITY: all 3 vehicles across both hubs
    const allocCity = (await call("POST", "/rental/allocation", { body: { location_id: city.id, pickup_at: F, return_at: T } }));
    assert(allocCity.candidates.length === 3, "city allocation spans both hubs (3 vehicles), got " + allocCity.candidates.length);
    out.push("allocation at city level spans the whole subtree (3 vehicles)");

    // ---- 6. owner_priority: fleet-owned before host-owned
    const allocOwner = (await call("POST", "/rental/allocation", { body: { location_id: satellite.id, pickup_at: F, return_at: T, priority: "owner_priority" } }));
    assert(allocOwner.candidates[0].is_fleet_owned === true, "owner_priority must rank a fleet-owned vehicle first");
    out.push("owner_priority ranks fleet-owned vehicles first (saves host commission)");

    // ---- 7. availability: book vSat1, re-run allocation -> it drops to unavailable
    await models.rental_bookings.create({ tenant_id: TID, booking_no: "REN-R1TST1", vehicle_id: vSat1.id, branch_id: yardSat.id, pickup_at: F, return_at: T, status: "confirmed" });
    const allocAfter = (await call("POST", "/rental/allocation", { body: { location_id: satellite.id, pickup_at: F, return_at: T } }));
    const swift = allocAfter.candidates.find((c) => c.registration_number === "GJ01SD0001");
    assert(swift && swift.available === false && /overlapping/.test(swift.reason || ""), "booked Swift must show unavailable with a reason");
    assert(allocAfter.candidates[0].available === true, "available vehicles rank ahead of unavailable ones");
    out.push("allocation respects the availability engine (booked vehicle marked unavailable, ranked last)");

    // ---- 8. location-scoped access: restrict admin 77 to Bopal hub only
    const bopalAdmin = { id: 77, role: "ops_manager" };
    await call("POST", "/rental/user-locations", { body: { admin_user_id: 77, location_id: bopal.id } });
    const vehAll = (await call("GET", "/rental/vehicles", { admin: { id: 1, role: "org_owner" } })).vehicles;
    assert(vehAll.length === 3, "owner sees all 3 vehicles, got " + vehAll.length);
    const vehScoped = (await call("GET", "/rental/vehicles", { admin: bopalAdmin })).vehicles;
    assert(vehScoped.length === 1 && vehScoped[0].registration_number === "GJ01SD0003", "Bopal-scoped supervisor sees only the Bopal vehicle, got " + JSON.stringify(vehScoped.map((v) => v.registration_number)));
    // the locations list is scoped too (Bopal hub + its yard, not Satellite)
    const locsScoped = (await call("GET", "/rental/locations", { admin: bopalAdmin })).locations.map((l) => l.code).sort();
    assert(locsScoped.includes("AMD-BOP") && locsScoped.includes("AMD-BOP-Y1") && !locsScoped.includes("AMD-SAT"), "scoped locations = Bopal subtree only, got " + locsScoped.join(","));
    out.push("location-scoped access: Bopal supervisor sees only Bopal vehicles + locations");

    console.log("\nR1 OK");
    for (const l of out) console.log("  - " + l);
  } finally {
    await wipe();
    server.close();
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nR1 FAILED:", e.message); process.exit(1); });
