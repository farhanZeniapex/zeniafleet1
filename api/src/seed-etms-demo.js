"use strict";
/**
 * Local demo data for the ETMS workspace under tenant 1, so the console pages
 * render populated for a click-through. Idempotent: skips if the demo client
 * already exists. Not part of the migrate/seed chain: run by hand:
 *   node src/seed-etms-demo.js
 */
require("./env");
const { sequelize, models } = require("./db");
const ops = require("./services/etms-ops");

const TID = 1;
const LAT = 12.9760, LNG = 77.6400; // Bengaluru tech corridor

async function main() {
  await sequelize.authenticate();
  const today = new Date().toISOString().slice(0, 10);

  let cust = await models.customers.findOne({ where: { tenant_id: TID, name: "Demo GCC (ETMS)" } });
  if (cust) { console.log("Demo ETMS data already present (customer #" + cust.id + "). Nothing to do."); await sequelize.close(); return; }

  cust = await models.customers.create({ tenant_id: TID, name: "Demo GCC (ETMS)", segment: "corporate", state: "Karnataka", contract_status: "live" });
  const site = await models.etms_sites.create({ tenant_id: TID, customer_id: cust.id, name: "Demo Tech Park, Bengaluru", code: "BLR-TP", lat: LAT, lng: LNG, geofence_radius_m: 250 });
  const shift = await models.etms_shifts.create({ tenant_id: TID, customer_id: cust.id, site_id: site.id, code: "N1", name: "Night Logout", direction: "logout", is_night: 1, rule_pack: "KA", logout_time: "22:00:00" });

  const people = [
    ["E1001", "Asha Rao", "F"], ["E1002", "Neha Iyer", "F"], ["E1003", "Ravi Kumar", "M"],
    ["E1004", "Imran Khan", "M"], ["E1005", "Sanjay Patel", "M"],
  ];
  const emps = [];
  for (let i = 0; i < people.length; i++) {
    const [code, name, gender] = people[i];
    emps.push(await models.etms_employees.create({
      tenant_id: TID, customer_id: cust.id, site_id: site.id, emp_code: code, name, gender,
      phone: "90000000" + (10 + i), department: i % 2 ? "Engineering" : "Support",
      home_lat: LAT + (i - 2) * 0.01, home_lng: LNG + (i - 2) * 0.008,
      home_address: `Sector ${i + 1}, Bengaluru`, emergency_contact: { name: "Family", phone: "9800000000" },
    }));
  }

  // roster for today (all five, logout)
  for (const e of emps) {
    await models.etms_rosters.create({ tenant_id: TID, customer_id: cust.id, site_id: site.id, employee_id: e.id, shift_id: shift.id, ride_date: today, direction: "logout", status: "booked", source: "recurring" });
  }

  // a compliant demo driver + vehicle + escort
  const vt = await models.vehicle_types.findOne();
  const driver = await models.drivers.create({ tenant_id: TID, name: "Demo Driver Suresh", phone_number: "9012340000", driver_code: "DEMO-D1", dl_expiry: "2030-01-01", psv_expiry: "2030-01-01", psv_badge: "KA-PSV-9001", driver_status: "active", availability: "available", vehicle_label: "KA01 AB 4321 · Toyota Innova" });
  const vehicle = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA01AB4321", vehicle_type_id: vt ? vt.id : 1, brand_model: "Toyota Innova", vehicle_class: "SUV", ownership: "owned", seats: 6, veh_status: "active", availability: "available", rc_expiry: "2030-01-01", insurance_expiry: "2030-01-01" });
  const escort = await models.etms_escorts.create({ tenant_id: TID, customer_id: cust.id, name: "Guard Lakshmi", gender: "F", phone: "9022220000" });

  // build a trip for three (a woman is last drop -> needs escort), assign, dispatch, run partway
  const trip = await models.etms_trips.create({ tenant_id: TID, customer_id: cust.id, site_id: site.id, shift_id: shift.id, ride_date: today, direction: "logout", cab_source: "owned", is_night: 1, status: "planned", vehicle_label: vehicle.registration_number });
  const stopEmps = [emps[2], emps[3], emps[0]]; // M, M, F(last)
  let seq = 0;
  for (const e of stopEmps) {
    seq++;
    await models.etms_trip_stops.create({ tenant_id: TID, trip_id: trip.id, employee_id: e.id, seq, kind: "drop", point_addr: e.home_address, lat: e.home_lat, lng: e.home_lng, is_first: seq === 1 ? 1 : 0, is_last: seq === stopEmps.length ? 1 : 0, is_female: e.gender === "F" ? 1 : 0 });
  }
  trip.driver_id = driver.id; trip.vehicle_id = vehicle.id; trip.escort_id = escort.id; trip.seats_filled = stopEmps.length; trip.status = "allocated";
  await trip.save();
  await models.etms_rosters.update({ trip_id: trip.id, status: "allocated" }, { where: { tenant_id: TID, employee_id: stopEmps.map((e) => e.id), ride_date: today } });

  await ops.dispatchTrip({ tenantId: TID, tripId: trip.id, actor: { kind: "system", id: 0 } });
  await ops.startTrip({ tenantId: TID, tripId: trip.id, actor: { kind: "system", id: 0 }, lat: LAT, lng: LNG });
  const stops = await models.etms_trip_stops.findAll({ where: { tenant_id: TID, trip_id: trip.id }, order: [["seq", "ASC"]] });
  await ops.boardStop({ tenantId: TID, stopId: stops[0].id, otp: stops[0].otp_code, lat: Number(stops[0].lat), lng: Number(stops[0].lng), actor: { kind: "system", id: 0 } });

  // GPS stream incl. an overspeed ping -> a control-tower alert
  await ops.ingestGps({ tenantId: TID, pings: [
    { trip_id: trip.id, driver_id: driver.id, lat: LAT, lng: LNG, speed_kmph: 34, recorded_at: new Date(Date.now() - 6 * 60000).toISOString() },
    { trip_id: trip.id, driver_id: driver.id, lat: LAT + 0.01, lng: LNG + 0.01, speed_kmph: 92, recorded_at: new Date(Date.now() - 3 * 60000).toISOString() },
  ] });

  // an open SOS from the female passenger
  await ops.raiseSos({ tenantId: TID, tripId: trip.id, kind: "employee", byId: emps[0].id, employeeId: emps[0].id, lat: LAT + 0.01, lng: LNG + 0.01, actor: { kind: "system", id: 0 } });

  console.log("Seeded demo ETMS data under tenant 1:");
  console.log("  client #" + cust.id + " · site #" + site.id + " · " + emps.length + " employees · trip #" + trip.id + " live (dispatched, 1 boarded)");
  console.log("  + 1 overspeed alert + 1 open SOS. Open the Employee Transport workspace.");
  await sequelize.close();
}
main().catch((e) => { console.error("seed-etms-demo FAILED:", e.message); process.exit(1); });
