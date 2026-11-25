const { sequelize, models } = require("./db");

async function main() {
  console.log("=== RESTORING ZENIAHR AS ACTIVE PRIMARY CORPORATE CLIENT ===");

  // 1. Rename Customer 39 to 'ZeniaHr' and activate
  await models.customers.update(
    { name: "ZeniaHr", status: 1 },
    { where: { id: 39 } }
  );
  console.log("✓ Customer 39 renamed to 'ZeniaHr' with status: 1");

  // 2. Hide / Inactive Customer 41 (YugTravel) as requested
  await models.customers.update(
    { status: 0 },
    { where: { id: 41 } }
  );
  console.log("✓ Customer 41 (YugTravel) status set to 0 (hidden from active view)");

  // 3. Recreate Site 4 for ZeniaHr
  let site4 = await models.etms_sites.findByPk(4);
  if (!site4) {
    site4 = await models.etms_sites.create({
      id: 4,
      tenant_id: 4,
      customer_id: 39,
      name: "ZeniaHr - Capitol Icon Campus",
      code: "ZHR-HQ",
      address: "Capitol Icon, Sargasan Cross Roads, Gandhinagar, Gujarat 382421",
      lat: 23.1924,
      lng: 72.6132,
      geofence_radius_m: 300,
      timezone: "Asia/Kolkata",
      status: 1
    });
    console.log("✓ Created Site 4: ZeniaHr - Capitol Icon Campus");
  } else {
    await site4.update({
      tenant_id: 4,
      customer_id: 39,
      name: "ZeniaHr - Capitol Icon Campus",
      code: "ZHR-HQ",
      status: 1
    });
    console.log("✓ Updated Site 4 to active for ZeniaHr");
  }

  // 4. Create Shifts for Site 4 (GEn-1 and NGT)
  let genShift = await models.etms_shifts.findOne({
    where: { tenant_id: 4, site_id: 4, code: "GEn-1" }
  });
  if (!genShift) {
    genShift = await models.etms_shifts.create({
      tenant_id: 4,
      customer_id: 39,
      site_id: 4,
      code: "GEn-1",
      name: "Morning Shift",
      direction: "both",
      login_time: "10:00:00",
      logout_time: "19:00:00",
      is_night: 0,
      week_pattern: "MON-SAT",
      status: 1
    });
    console.log("✓ Created Shift: GEn-1 (Morning Shift)", genShift.id);
  } else {
    await genShift.update({ status: 1, customer_id: 39 });
  }

  let ngtShift = await models.etms_shifts.findOne({
    where: { tenant_id: 4, site_id: 4, code: "NGT" }
  });
  if (!ngtShift) {
    ngtShift = await models.etms_shifts.create({
      tenant_id: 4,
      customer_id: 39,
      site_id: 4,
      code: "NGT",
      name: "Night Shift",
      direction: "both",
      login_time: "19:00:00",
      logout_time: "02:00:00",
      is_night: 1,
      rule_pack: "KA",
      week_pattern: "MON-SAT",
      status: 1
    });
    console.log("✓ Created Shift: NGT (Night Shift)", ngtShift.id);
  } else {
    await ngtShift.update({ status: 1, customer_id: 39 });
  }

  // 5. Update the 10 employees to Site 4
  const empCodes = [
    "EMP-101", "EMP-102", "EMP-103", "EMP-104", "EMP-105",
    "EMP-106", "EMP-107", "EMP-108", "EMP-109", "EMP-110"
  ];
  await models.etms_employees.update(
    { site_id: 4, status: "active" },
    { where: { tenant_id: 4, customer_id: 39, emp_code: empCodes } }
  );
  console.log("✓ Linked all 10 employees to Site 4 under ZeniaHr");

  const emps = await models.etms_employees.findAll({
    where: { tenant_id: 4, customer_id: 39, emp_code: empCodes },
    raw: true
  });
  console.log("✓ Found emps count in DB:", emps.length);

  // 6. Delete old stray trips (keep only Trips 8 & 9 or recreate)
  await models.etms_trips.destroy({
    where: { tenant_id: 4, id: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 49, 50, 51] }
  });
  console.log("✓ Purged old stray test trips");

  // Update Trip 8 and Trip 9 to link to site 4 and proper shifts
  await models.etms_trips.update(
    { site_id: 4, customer_id: 39, shift_id: genShift.id, ride_date: "2026-11-24" },
    { where: { id: 8 } }
  );
  await models.etms_trips.update(
    { site_id: 4, customer_id: 39, shift_id: ngtShift.id, ride_date: "2026-11-24" },
    { where: { id: 9 } }
  );
  console.log("✓ Updated Trip 8 and Trip 9 for ZeniaHr on 2026-11-24");

  // 7. Seed Rosters for ZeniaHr emps for Today (2026-11-24) and 2026-11-23
  const dates = ["2026-11-23", "2026-11-24", "2026-11-25"];
  for (const d of dates) {
    for (const e of emps) {
      // Login leg
      const exLogin = await models.etms_rosters.findOne({
        where: { tenant_id: 4, customer_id: 39, employee_id: e.id, ride_date: d, direction: "login" }
      });
      if (!exLogin) {
        await models.etms_rosters.create({
          tenant_id: 4,
          customer_id: 39,
          site_id: 4,
          shift_id: genShift.id,
          employee_id: e.id,
          ride_date: d,
          direction: "login",
          pickup_point: e.pickup_point || e.home_address,
          status: "booked",
          source: "weekly",
          trip_id: d === "2026-11-24" && e.id <= emps[4].id ? 8 : null
        });
      }

      // Logout leg
      const exLogout = await models.etms_rosters.findOne({
        where: { tenant_id: 4, customer_id: 39, employee_id: e.id, ride_date: d, direction: "logout" }
      });
      if (!exLogout) {
        await models.etms_rosters.create({
          tenant_id: 4,
          customer_id: 39,
          site_id: 4,
          shift_id: genShift.id,
          employee_id: e.id,
          ride_date: d,
          direction: "logout",
          pickup_point: e.pickup_point || e.home_address,
          status: "booked",
          source: "weekly",
          trip_id: d === "2026-11-24" && e.id <= emps[4].id ? 9 : null
        });
      }
    }
  }
  console.log("✓ Generated active rosters for ZeniaHr emps across", dates);

  const finalSites = await models.etms_sites.findAll({ where: { customer_id: 39 }, raw: true });
  const finalShifts = await models.etms_shifts.findAll({ where: { site_id: 4 }, raw: true });
  const finalEmps = await models.etms_employees.findAll({ where: { customer_id: 39 }, raw: true });
  const finalRosters = await models.etms_rosters.findAll({ where: { customer_id: 39 }, raw: true });
  const finalTrips = await models.etms_trips.findAll({ where: { customer_id: 39 }, raw: true });

  console.log("\n=== FINAL AUDIT FOR ZENIAHR (Customer 39) ===");
  console.log("Sites:", finalSites.length, finalSites.map(s => s.name));
  console.log("Shifts:", finalShifts.length, finalShifts.map(s => s.code));
  console.log("Employees:", finalEmps.length);
  console.log("Rosters:", finalRosters.length);
  console.log("Active Trips:", finalTrips.length, finalTrips.map(t => ({ id: t.id, status: t.status })));

  process.exit(0);
}

main().catch(err => {
  console.error("Setup error:", err);
  process.exit(1);
});
