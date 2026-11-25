"use strict";
require("./env");
const path = require("path");
const fs = require("fs");
const { sequelize, models } = require("./db");
const etmsRouter = require("./services/etms-router");

async function main() {
  console.log("=== SETUP YUGTRAVEL (CUSTOMER 41) FOR TODAY (2026-11-24) & 2026-12-11 ===");

  const tid = 4;
  const customerId = 41;
  const siteId = 6;
  const todayStr = "2026-11-24";
  const scheduleDateStr = "2026-12-11";

  // 1. Ensure Shifts for Customer 41 & Site 6
  const SHIFT_SPECS = [
    { key: "2:30",  code: "SFT-0230-OUT", name: "Night Shift 02:30",  out: "02:30:00", log: "17:30:00", night: 1 },
    { key: "3:30",  code: "SFT-0330-OUT", name: "Peak Night 03:30",   out: "03:30:00", log: "18:30:00", night: 1 },
    { key: "4:30",  code: "SFT-0430-OUT", name: "Early Morning 04:30",out: "04:30:00", log: "19:30:00", night: 1 },
    { key: "5:30",  code: "SFT-0530-OUT", name: "Morning Wave 05:30", out: "05:30:00", log: "20:30:00", night: 1 },
    { key: "6:30",  code: "SFT-0630-OUT", name: "Morning Shift 06:30",out: "06:30:00", log: "21:30:00", night: 0 },
    { key: "7:30",  code: "SFT-0730-OUT", name: "Morning Shift 07:30",out: "07:30:00", log: "22:30:00", night: 0 },
    { key: "8:30",  code: "SFT-0830-OUT", name: "Morning Shift 08:30",out: "08:30:00", log: "23:30:00", night: 0 },
    { key: "9:30",  code: "SFT-0930-OUT", name: "General Shift 09:30",out: "09:30:00", log: "00:30:00", night: 0 },
    { key: "10:30", code: "SFT-1030-OUT", name: "General Shift 10:30",out: "10:30:00", log: "01:30:00", night: 0 },
    { key: "11:30", code: "SFT-1130-OUT", name: "Mid-Day Shift 11:30",out: "11:30:00", log: "02:30:00", night: 0 },
    { key: "15:30", code: "SFT-1530-OUT", name: "Afternoon 15:30",    out: "15:30:00", log: "06:30:00", night: 0 },
    { key: "18:30", code: "SFT-1830-OUT", name: "Evening Shift 18:30",out: "18:30:00", log: "09:30:00", night: 0 },
    { key: "19:30", code: "SFT-1930-OUT", name: "Evening Shift 19:30",out: "19:30:00", log: "10:30:00", night: 0 },
    { key: "22:30", code: "SFT-2230-OUT", name: "Night Shift 22:30",  out: "22:30:00", log: "13:30:00", night: 1 },
    { key: "23:30", code: "SFT-2330-OUT", name: "Night Shift 23:30",  out: "23:30:00", log: "14:30:00", night: 1 }
  ];

  const shiftMap = {};
  for (const s of SHIFT_SPECS) {
    let [row] = await models.etms_shifts.findOrCreate({
      where: { tenant_id: tid, customer_id: customerId, site_id: siteId, code: s.code },
      defaults: {
        tenant_id: tid,
        customer_id: customerId,
        site_id: siteId,
        code: s.code,
        name: s.name,
        direction: "logout",
        login_time: s.log,
        logout_time: s.out,
        is_night: s.night,
        status: 1
      }
    });
    shiftMap[s.key] = row;
  }
  console.log("✓ Ensured", Object.keys(shiftMap).length, "shifts for YugTravel (Customer 41)");

  // 2. Load 369 Employee Records
  const jsonPath = path.join(__dirname, "onboard-data-369.json");
  const rawRecords = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));

  const emps = await models.etms_employees.findAll({
    where: { tenant_id: tid, customer_id: customerId }
  });
  const empMap = {};
  emps.forEach(e => { empMap[e.emp_code] = e; });
  console.log("✓ Loaded", Object.keys(empMap).length, "existing employees for Customer 41");

  // 3. Populate Rosters for Today (2026-11-24) and 2026-12-11
  const targetDates = [todayStr, scheduleDateStr];
  let createdCount = 0;

  for (const rDate of targetDates) {
    for (const rec of rawRecords) {
      const emp = empMap[rec.emp_code];
      if (!emp) continue;
      const sft = shiftMap[rec.shift_time] || shiftMap["3:30"] || Object.values(shiftMap)[0];

      const [roster, created] = await models.etms_rosters.findOrCreate({
        where: {
          tenant_id: tid,
          customer_id: customerId,
          employee_id: emp.id,
          ride_date: rDate,
          direction: "logout"
        },
        defaults: {
          tenant_id: tid,
          customer_id: customerId,
          site_id: siteId,
          employee_id: emp.id,
          shift_id: sft.id,
          ride_date: rDate,
          direction: "logout",
          pickup_point: emp.pickup_point || emp.home_address,
          status: "booked",
          source: "excel"
        }
      });
      if (created) createdCount++;
    }
  }
  console.log("✓ Created", createdCount, "rosters across [", targetDates.join(", "), "]");

  // 4. Fetch available vehicles and drivers for Tenant 4
  const vehicles = await models.fleet_vehicles.findAll({
    where: { tenant_id: tid, veh_status: "active", availability: "available" }
  });
  const drivers = await models.drivers.findAll({
    where: { tenant_id: tid, driver_status: "active" }
  });
  console.log(`✓ Active Fleet: ${vehicles.length} vehicles, ${drivers.length} drivers`);

  // 5. Auto-Optimize & Dispatch Real Trips for Peak Shift 03:30 (96 Pax) & Early Morning 04:30 (55 Pax) on Today
  const shiftsToOptimize = [shiftMap["3:30"], shiftMap["4:30"]].filter(Boolean);
  let totalCommittedTrips = 0;
  let vehCursor = 0;
  let drvCursor = 0;

  for (const sh of shiftsToOptimize) {
    try {
      console.log(`\nOptimizing Shift ${sh.code} (${sh.name}) for Today (${todayStr})...`);
      const plan = await etmsRouter.optimizeRoutes({
        tenantId: tid,
        customerId,
        siteId,
        shiftId: sh.id,
        rideDate: todayStr,
        direction: "logout",
        maxSeatsPerCab: "auto"
      });

      if (plan && plan.routes && plan.routes.length > 0) {
        console.log(`  ➔ AI created ${plan.routes.length} smart corridors!`);
        plan.routes.forEach((rt) => {
          if (vehicles.length > 0) {
            const v = vehicles[vehCursor % vehicles.length];
            vehCursor++;
            rt.suggested_vehicle = {
              id: v.id,
              registration_number: v.registration_number,
              brand_model: v.brand_model,
              seats: v.seats,
              label: `${v.registration_number} · ${v.brand_model}`
            };
          }
          if (drivers.length > 0) {
            const d = drivers[drvCursor % drivers.length];
            drvCursor++;
            rt.suggested_driver = { id: d.id, name: d.name, phone: d.phone_number };
          }
        });

        const commitRes = await etmsRouter.commitRoutes({
          tenantId: tid,
          customerId,
          siteId,
          shiftId: sh.id,
          rideDate: todayStr,
          direction: "logout",
          routes: plan.routes
        });

        totalCommittedTrips += commitRes.created_count || plan.routes.length;
        console.log(`  ➔ Committed ${commitRes.created_count || plan.routes.length} live trips for ${sh.code}!`);
      }
    } catch (e) {
      console.warn(`  ⚠️ Optimization notice for ${sh.code}:`, e.message);
    }
  }

  console.log(`\n=== SETUP COMPLETE: ${totalCommittedTrips} ACTIVE TRIPS READY FOR TODAY (${todayStr})! ===`);
  process.exit(0);
}

main().catch(err => {
  console.error("FATAL ERROR:", err);
  process.exit(1);
});
