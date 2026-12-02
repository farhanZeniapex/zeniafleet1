"use strict";
const { sequelize, models } = require("./db");

async function main() {
  try {
    const tid = 3;
    const client = await models.customers.findOne({ where: { tenant_id: tid, name: "Narmada Textiles Pvt Ltd" } })
      || await models.customers.findOne({ where: { tenant_id: tid } });
    
    if (!client) {
      console.error("No client found for tenant", tid);
      process.exit(1);
    }
    const customerId = client.id;
    console.log("Using customer:", client.name, "ID:", customerId);

    // 1. Create Site
    let site = await models.etms_sites.findOne({ where: { tenant_id: tid, customer_id: customerId } });
    if (!site) {
      site = await models.etms_sites.create({
        tenant_id: tid,
        customer_id: customerId,
        name: "Narmada Textiles - Tech Campus",
        code: "NT-HQ",
        address: "SG Highway, Prahlad Nagar, Ahmedabad, Gujarat 380015",
        lat: 23.0131,
        lng: 72.5097,
        geofence_radius_m: 300,
        timezone: "Asia/Kolkata",
        status: 1
      });
      console.log("Created site:", site.name, site.id);
    }

    // 2. Create Shifts
    const shiftDefs = [
      { code: "MOR-0700", name: "Morning Login", direction: "login", login_time: "07:00:00", logout_time: "16:00:00", is_night: 0 },
      { code: "GEN-0900", name: "General Shift", direction: "both", login_time: "09:00:00", logout_time: "18:00:00", is_night: 0 },
      { code: "EVE-1800", name: "Evening Logout", direction: "logout", login_time: "18:00:00", logout_time: "02:00:00", is_night: 0 },
      { code: "NIGHT-2200", name: "Night Shift", direction: "login", login_time: "22:00:00", logout_time: "06:00:00", is_night: 1, rule_pack: "KA" }
    ];

    const shifts = [];
    for (const sd of shiftDefs) {
      let s = await models.etms_shifts.findOne({ where: { tenant_id: tid, customer_id: customerId, code: sd.code } });
      if (!s) {
        s = await models.etms_shifts.create({
          tenant_id: tid,
          customer_id: customerId,
          site_id: site.id,
          code: sd.code,
          name: sd.name,
          direction: sd.direction,
          login_time: sd.login_time,
          logout_time: sd.logout_time,
          week_pattern: "MON-SAT",
          is_night: sd.is_night,
          rule_pack: sd.rule_pack || "KA",
          status: 1
        });
        console.log("Created shift:", s.code);
      }
      shifts.push(s);
    }

    // 3. Create Employees
    const empDefs = [
      { emp_code: "EMP-101", name: "Aarav Shah", gender: "M", department: "IT & Systems", phone: "9876510001", home_address: "Satellite, Ahmedabad", lat: 23.029, lng: 72.528, pickup_point: "Satellite Cross Roads" },
      { emp_code: "EMP-102", name: "Priya Patel", gender: "F", department: "Human Resources", phone: "9876510002", home_address: "Vastrapur, Ahmedabad", lat: 23.036, lng: 72.531, pickup_point: "Vastrapur Lake" },
      { emp_code: "EMP-103", name: "Rohan Mehta", gender: "M", department: "Operations", phone: "9876510003", home_address: "South Bopal, Ahmedabad", lat: 23.033, lng: 72.464, pickup_point: "Bopal Circle" },
      { emp_code: "EMP-104", name: "Neha Sharma", gender: "F", department: "Finance & Accounts", phone: "9876510004", home_address: "Navrangpura, Ahmedabad", lat: 23.037, lng: 72.562, pickup_point: "Navrangpura Bus Stand" },
      { emp_code: "EMP-105", name: "Kunal Verma", gender: "M", department: "Customer Support", phone: "9876510005", home_address: "Bodakdev, Ahmedabad", lat: 23.042, lng: 72.518, pickup_point: "Pakwan Cross Road" }
    ];

    const employees = [];
    for (const ed of empDefs) {
      let e = await models.etms_employees.findOne({ where: { tenant_id: tid, customer_id: customerId, emp_code: ed.emp_code } });
      if (!e) {
        e = await models.etms_employees.create({
          tenant_id: tid,
          customer_id: customerId,
          site_id: site.id,
          emp_code: ed.emp_code,
          name: ed.name,
          phone: ed.phone,
          gender: ed.gender,
          department: ed.department,
          home_address: ed.home_address,
          home_lat: ed.lat,
          home_lng: ed.lng,
          pickup_point: ed.pickup_point,
          pickup_lat: ed.lat,
          pickup_lng: ed.lng,
          active: 1
        });
        console.log("Created employee:", e.name, e.emp_code);
      }
      employees.push(e);
    }

    // 4. Create Roster entries for Today and Tomorrow
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const genShift = shifts.find(s => s.code === "GEN-0900") || shifts[0];
    const nightShift = shifts.find(s => s.code === "NIGHT-2200") || shifts[1];

    for (const date of [today, tomorrow]) {
      for (let i = 0; i < employees.length; i++) {
        const emp = employees[i];
        const shiftToUse = (i === 1 || i === 3) ? nightShift : genShift; // Priya & Neha on night shift
        const existing = await models.etms_rosters.findOne({
          where: { tenant_id: tid, employee_id: emp.id, ride_date: date }
        });
        if (!existing) {
          await models.etms_rosters.create({
            tenant_id: tid,
            customer_id: customerId,
            site_id: site.id,
            employee_id: emp.id,
            shift_id: shiftToUse.id,
            ride_date: date,
            direction: shiftToUse.direction === "both" ? "login" : shiftToUse.direction,
            pickup_point: emp.pickup_point,
            status: "allocated",
            source: "manual"
          });
        }
      }
    }
    console.log("Roster entries ensured for", today, "and", tomorrow);

    // 5. Create a Live Trip for Today
    const veh = await models.fleet_vehicles.findOne({ where: { tenant_id: tid } });
    const driver = await models.drivers.findOne({ where: { tenant_id: tid } });

    let liveTrip = await models.etms_trips.findOne({ where: { tenant_id: tid, customer_id: customerId, ride_date: today } });
    if (!liveTrip) {
      liveTrip = await models.etms_trips.create({
        tenant_id: tid,
        customer_id: customerId,
        site_id: site.id,
        shift_id: genShift.id,
        ride_date: today,
        direction: "login",
        cab_source: "own",
        vehicle_id: veh?.id || null,
        vehicle_label: veh ? `${veh.brand_model} (${veh.registration_number})` : "Toyota Innova (GJ-01-AB-1234)",
        driver_id: driver?.id || null,
        seats_total: 4,
        seats_filled: 3,
        is_night: 0,
        status: "dispatched",
        planned_start: new Date(Date.now() - 30 * 60000),
        actual_start: new Date(Date.now() - 25 * 60000),
        distance_km: 18.5,
        slip_code: "ETMS-TRP-001",
        notes: "Morning Shift Login Cab #1"
      });
      console.log("Created live ETMS trip #", liveTrip.id);
    }

    // Stops
    const empsForTrip = employees.slice(0, 3);
    for (let i = 0; i < empsForTrip.length; i++) {
      const emp = empsForTrip[i];
      const existingStop = await models.etms_trip_stops.findOne({ where: { trip_id: liveTrip.id, employee_id: emp.id } });
      if (!existingStop) {
        await models.etms_trip_stops.create({
          tenant_id: tid,
          trip_id: liveTrip.id,
          employee_id: emp.id,
          seq: i + 1,
          kind: "pickup",
          point_addr: emp.home_address,
          lat: emp.home_lat,
          lng: emp.home_lng,
          eta: new Date(Date.now() + (i + 1) * 10 * 60000),
          boarding_status: i === 0 ? "boarded" : "pending",
          board_at: i === 0 ? new Date(Date.now() - 10 * 60000) : null,
          otp_code: String(1000 + (i + 1) * 234).slice(0, 4),
          is_first: i === 0 ? 1 : 0,
          is_last: i === empsForTrip.length - 1 ? 1 : 0,
          is_female: emp.gender === "F" ? 1 : 0
        });
      }
    }
    console.log("Created stops with OTPs for trip #", liveTrip.id);

    console.log("SUCCESSFULLY POPULATED COMPLETE ETMS DEMO DATA!");
  } catch (err) {
    console.error("Error in ETMS seed:", err);
  } finally {
    process.exit(0);
  }
}

main();
