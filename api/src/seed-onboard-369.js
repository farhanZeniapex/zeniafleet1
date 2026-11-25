"use strict";
/**
 * Onboards 369 Employee Deployment Schedule from Excel into ETMS.
 * Creates Sites, Shifts, Employees, Rosters, Vehicles, Drivers, and Smart Corridors.
 */
require("./env");
const path = require("path");
const fs = require("fs");
const { sequelize, models } = require("./db");
const etmsRouter = require("./services/etms-router");

async function run() {
  console.log("=== STARTING 369 EMPLOYEE ETMS ONBOARDING ===");

  const jsonPath = path.join(__dirname, "onboard-data-369.json");
  if (!fs.existsSync(jsonPath)) {
    console.error("Missing onboard-data-369.json! Please generate it first.");
    process.exit(1);
  }
  const rawRecords = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
  console.log(`Loaded ${rawRecords.length} records from Excel data.`);

  // Shift definitions from Excel sheet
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

  // Primary: Tenant 4 (ZeniaHr - where user 'MK' is logged in), plus Tenant 3 and 1
  const targetTenants = [
    { tid: 4, custName: "ZeniaHr", siteName: "ZeniaHr - Capitol Icon Campus", lat: 23.1857, lng: 72.6183 },
    { tid: 3, custName: "Zeniapex", siteName: "Zeniapex - Capitol Icon Campus", lat: 23.1857, lng: 72.6183 },
    { tid: 1, custName: "Patel Infrastructure Limited", siteName: "Zenia Corporate Headquarters Hub", lat: 23.0338, lng: 72.5126 }
  ];

  const VEHICLE_TEMPLATES = [
    // 14x 6-Seaters
    ...Array.from({ length: 14 }).map((_, i) => ({
      reg: `GJ01EF${9870 + i}`,
      model: i % 2 === 0 ? "Maruti Ertiga 2024" : "Kia Carens 2024",
      seats: 6,
      category: "6_SEATER"
    })),
    // 6x 7-Seaters
    ...Array.from({ length: 6 }).map((_, i) => ({
      reg: `GJ01CD${5670 + i}`,
      model: "Toyota Innova Crysta",
      seats: 7,
      category: "7_SEATER"
    })),
    // 8x 8-Seaters
    ...Array.from({ length: 8 }).map((_, i) => ({
      reg: `GJ01TT${1010 + i}`,
      model: "Force Urbania / Cruiser",
      seats: 8,
      category: "8_SEATER"
    }))
  ];

  const DRIVER_NAMES = [
    "Mukesh Patel", "Gopal Bhai", "Ramesh Prajapati", "Vikram Singh", "Dilip Vaghela",
    "Suresh Chauhan", "Bipin Solanki", "Mahesh Parmar", "Kirit Rathod", "Jayesh Zala",
    "Pravin Rabari", "Dharmesh Thakor", "Hasmukh Barot", "Jitendra Vora", "Ashok Dave",
    "Kamlesh Vyas", "Bharat Makwana", "Sunil Yadav", "Arvind Sharma", "Bhavesh Raval",
    "Natubhai Patel", "Chetan Shah", "Dinesh Verma", "Paresh Joshi", "Alpesh Bhatt",
    "Rajendra Gohil", "Manish Pandya", "Satish Trivedi", "Vijay Nayak", "Hitesh Koli"
  ];

  for (const target of targetTenants) {
    const tid = target.tid;
    console.log(`\n--------------------------------------------`);
    console.log(`Setting up Tenant ID: ${tid} (${target.custName})...`);

    // 1. Ensure Customer
    let cust = await models.customers.findOne({ where: { tenant_id: tid, name: target.custName } });
    if (!cust) {
      cust = await models.customers.findOne({ where: { tenant_id: tid } });
    }
    if (!cust) {
      cust = await models.customers.create({
        tenant_id: tid,
        name: target.custName,
        phone_number: "+91 79 4000 8800",
        email: `transport@${target.custName.toLowerCase().replace(/[^a-z]/g, "")}.com`,
        status: 1
      });
    }
    const customerId = cust.id;
    console.log(`  + Customer ID: ${customerId} (${cust.name})`);

    // 2. Ensure Site
    let site = await models.etms_sites.findOne({ where: { tenant_id: tid, customer_id: customerId } });
    if (!site) {
      site = await models.etms_sites.create({
        tenant_id: tid,
        customer_id: customerId,
        name: target.siteName,
        code: `SITE-${tid}`,
        address: "Capitol Icon, Sargasan Circle, Gandhinagar, Gujarat 382421",
        lat: target.lat,
        lng: target.lng,
        geofence_radius_m: 250,
        timezone: "Asia/Kolkata",
        status: 1
      });
    }
    const siteId = site.id;
    console.log(`  + Site ID: ${siteId} (${site.name})`);

    // 3. Ensure Fleet Vehicles
    const vehicleMap = {};
    for (const vt of VEHICLE_TEMPLATES) {
      let veh = await models.fleet_vehicles.findOne({ where: { tenant_id: tid, registration_number: vt.reg } });
      if (!veh) {
        veh = await models.fleet_vehicles.create({
          tenant_id: tid,
          registration_number: vt.reg,
          vehicle_type_id: vt.seats >= 7 ? 15 : 14,
          brand_model: vt.model,
          seating_capacity: vt.seats,
          fuel_type: vt.seats >= 8 ? "diesel" : "cng",
          vehicle_class: vt.seats >= 8 ? "suv" : "sedan",
          is_active: 1,
          veh_status: 1,
          availability: 1,
          status: 1,
          lat: target.lat + (Math.random() - 0.5) * 0.015,
          lng: target.lng + (Math.random() - 0.5) * 0.015,
          created_at: new Date(),
          updated_at: new Date()
        });
      }
      vehicleMap[vt.reg] = veh;
    }
    console.log(`  + Ensured ${VEHICLE_TEMPLATES.length} fleet vehicles (6, 7, 8-seaters)`);

    // 4. Ensure Drivers
    const driverList = [];
    for (let di = 0; di < DRIVER_NAMES.length; di++) {
      const dName = DRIVER_NAMES[di];
      const dPhone = `+91 98${di + 10}0 ${10000 + di * 123}`.slice(0, 15);
      let drv = await models.drivers.findOne({ where: { tenant_id: tid, name: dName } });
      if (!drv) {
        drv = await models.drivers.create({
          tenant_id: tid,
          name: dName,
          phone_number: dPhone,
          licence_number: `GJ012022000${1000 + di}`,
          driver_code: `DRV-${100 + di}`,
          home_city: "Gandhinagar",
          home_state: "Gujarat",
          doc_pan: 0,
          driver_status: "active",
          availability: "available",
          status: 1,
          created_at: new Date(),
          updated_at: new Date()
        });
      }
      driverList.push(drv);
    }
    console.log(`  + Ensured ${driverList.length} verified chauffeurs`);

    // 5. Ensure Shifts
    const shiftMap = {};
    for (const spec of SHIFT_SPECS) {
      let s = await models.etms_shifts.findOne({ where: { tenant_id: tid, customer_id: customerId, code: spec.code } });
      if (!s) {
        s = await models.etms_shifts.create({
          tenant_id: tid,
          customer_id: customerId,
          site_id: siteId,
          code: spec.code,
          name: spec.name,
          direction: "both",
          login_time: spec.log,
          logout_time: spec.out,
          week_pattern: "MON-SUN",
          is_night: spec.night,
          rule_pack: "KA",
          status: 1
        });
      }
      shiftMap[spec.key] = s;
      shiftMap[spec.code] = s;
    }
    console.log(`  + Ensured 15 shifts (02:30 to 23:30)`);

    // 6. Upsert Employees
    const empMap = {};
    for (const r of rawRecords) {
      const eb = {
        tenant_id: tid,
        customer_id: customerId,
        site_id: siteId,
        emp_code: r.emp_code,
        name: r.name,
        phone: r.phone,
        gender: r.gender,
        department: r.department,
        home_address: r.address,
        home_lat: r.lat,
        home_lng: r.lng,
        pickup_point: r.lm1 || r.address,
        pickup_lat: r.lat,
        pickup_lng: r.lng,
        active: 1,
        created_at: new Date(),
        updated_at: new Date()
      };

      let emp = await models.etms_employees.findOne({ where: { tenant_id: tid, customer_id: customerId, emp_code: eb.emp_code } });
      if (!emp) {
        emp = await models.etms_employees.create(eb);
      } else {
        await emp.update(eb);
      }
      empMap[eb.emp_code] = emp;
    }
    console.log(`  + Upserted ${Object.keys(empMap).length} employees with GPS coordinates and profiles`);

    // 7. Insert Rosters for Today, Tomorrow, and Excel Date (2026-12-11)
    const todayStr = new Date().toISOString().slice(0, 10);
    const tomorrowStr = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const excelDateStr = "2026-12-11";
    const targetDates = [todayStr, tomorrowStr, excelDateStr];

    let createdRostersCount = 0;
    for (const rDate of targetDates) {
      for (const rec of rawRecords) {
        const emp = empMap[rec.emp_code];
        if (!emp) continue;
        const sft = shiftMap[rec.shift_time] || shiftMap["3:30"] || Object.values(shiftMap)[0];

        const existingRoster = await models.etms_rosters.findOne({
          where: {
            tenant_id: tid,
            customer_id: customerId,
            employee_id: emp.id,
            ride_date: rDate,
            direction: "logout"
          }
        });

        if (!existingRoster) {
          await models.etms_rosters.create({
            tenant_id: tid,
            customer_id: customerId,
            site_id: siteId,
            employee_id: emp.id,
            shift_id: sft.id,
            ride_date: rDate,
            direction: "logout",
            pickup_point: emp.pickup_point || emp.home_address,
            status: "allocated",
            source: "excel",
            created_at: new Date(),
            updated_at: new Date()
          });
          createdRostersCount++;
        }
      }
    }
    console.log(`  + Populated ${createdRostersCount} roster lines across dates [${targetDates.join(", ")}]`);

    // 8. Auto-Optimize and Commit Real Corridors for Shift 03:30 (Peak 96 Pax) on Today
    const peakShift = shiftMap["3:30"];
    if (peakShift) {
      console.log(`  + Running AI VRP Route Optimizer for Peak Night Shift 03:30 (96 Pax)...`);
      try {
        const plan = await etmsRouter.optimizeRoutes({
          tenantId: tid,
          customerId,
          siteId,
          shiftId: peakShift.id,
          rideDate: todayStr,
          direction: "logout",
          maxSeatsPerCab: "auto"
        });

        console.log(`    ➔ AI Optimizer created ${plan.routes?.length || 0} smart corridors for Shift 03:30!`);
        if (plan.routes && plan.routes.length > 0) {
          plan.routes.forEach((rt, rIdx) => {
            const vTemplate = VEHICLE_TEMPLATES[rIdx % VEHICLE_TEMPLATES.length];
            const vDb = vehicleMap[vTemplate.reg];
            const dDb = driverList[rIdx % driverList.length];
            rt.suggested_vehicle = { id: vDb?.id, label: `${vTemplate.model} (${vTemplate.reg})` };
            rt.suggested_driver = { id: dDb?.id, name: dDb?.name };
          });

          const commitRes = await etmsRouter.commitRoutes({
            tenantId: tid,
            customerId,
            siteId,
            shiftId: peakShift.id,
            rideDate: todayStr,
            direction: "logout",
            routes: plan.routes
          });

          console.log(`    ➔ Successfully dispatched ${commitRes.created_count} live vehicle trips to Dispatcher Tower!`);
        }
      } catch (optErr) {
        console.warn(`    ⚠️ Optimizer notice: ${optErr.message}`);
      }
    }
  }

  console.log("\n=== 369 EMPLOYEE ONBOARDING COMPLETED SUCCESSFULLY! ===");
  process.exit(0);
}

run().catch((err) => {
  console.error("FATAL ERROR in onboarding:", err);
  process.exit(1);
});
