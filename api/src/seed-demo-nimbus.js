"use strict";
/**
 * DEMO seed - makes customer 140 a believable corporate account ("Nimbus
 * Technologies") that shows BOTH services in one company: corporate on-call cab
 * booking AND employee transport with live tracking. Idempotent: re-running
 * clears the rows it created and rebuilds them.
 *
 * Run on the box:  DOC_STORAGE=local node src/seed-demo-nimbus.js
 * Safe to delete the demo later with:  node src/seed-demo-nimbus.js --wipe
 */
require("./env");
const { sequelize, models } = require("./db");
let bcrypt; try { bcrypt = require("bcryptjs"); } catch { bcrypt = require("bcrypt"); }

const T = 1, CUST = 140, TRIP = 1;
const DESK_EMAIL = "desk@nimbus.example";
const DESK_PASS = "demo1234";
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

async function wipe() {
  await models.corporate_trips.destroy({ where: { tenant_id: T, client_id: CUST, trip_code: { [require("sequelize").Op.like]: "NBDEMO%" } } });
  await models.corporate_invoices.destroy({ where: { tenant_id: T, client_id: CUST, invoice_no: "NB/2026/014" } });
  await models.client_users.destroy({ where: { tenant_id: T, email: DESK_EMAIL } });
}

(async () => {
  await sequelize.authenticate();
  if (process.argv.includes("--wipe")) { await wipe(); console.log("[demo] wiped"); await sequelize.close(); return; }
  await wipe();
  console.log("[demo] seeding Nimbus demo under customer", CUST);

  // 1) dress up the company
  const c = await models.customers.findByPk(CUST);
  await c.update({
    name: "Nimbus Technologies (Demo)", gstin: "29AABCN1234M1Z7",
    state: "Karnataka", home_state: "Karnataka", contract_status: "active", segment: "corporate",
  });
  console.log("  + company:", c.name);

  // 2) live ETMS trip -> today, started ~30 min ago
  const trip = await models.etms_trips.findByPk(TRIP);
  await trip.update({ ride_date: today, status: "on_trip", actual_start: new Date(Date.now() - 30 * 60e3) });
  console.log("  + live trip #%s dated %s (driver %s, vehicle %s)", trip.id, today, trip.driver_id, trip.vehicle_id);

  // 3) fresh GPS trail so the cab shows mid-route on the tower map and in the app
  await models.etms_gps_pings.destroy({ where: { tenant_id: T, trip_id: TRIP } });
  const A = { lat: 12.9760, lng: 77.6400 }, B = { lat: 12.9835, lng: 77.6455 }; // site -> next stop
  const N = 18, pings = [];
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1);
    const jitter = (Math.sin(i * 1.7) * 0.00035);
    pings.push({
      tenant_id: T, trip_id: TRIP, driver_id: trip.driver_id,
      lat: (A.lat + (B.lat - A.lat) * f + jitter).toFixed(6),
      lng: (A.lng + (B.lng - A.lng) * f + jitter * 0.6).toFixed(6),
      speed_kmph: i === 9 ? 82 : 28 + Math.round(Math.abs(Math.sin(i)) * 22),
      heading: 45, recorded_at: new Date(Date.now() - (N - 1 - i) * 60e3), // one/min ending now
    });
  }
  await models.etms_gps_pings.bulkCreate(pings);
  console.log("  + %s GPS pings (ending now, one overspeed)", pings.length);

  // 4) today's roster for all 5 employees (so the app roster is full)
  const emps = await models.etms_employees.findAll({ where: { tenant_id: T, customer_id: CUST } });
  for (const e of emps) {
    const has = await models.etms_rosters.findOne({ where: { tenant_id: T, employee_id: e.id, ride_date: today, direction: "logout" } });
    if (!has) await models.etms_rosters.create({
      tenant_id: T, customer_id: CUST, site_id: trip.site_id, employee_id: e.id, shift_id: trip.shift_id,
      ride_date: today, direction: "logout", status: "confirmed", source: "roster",
    }).catch(() => {});
  }
  console.log("  + roster ensured for", emps.length, "employees today");

  // 5) corporate on-call cab trips for this same company
  const base = { tenant_id: T, client_id: CUST, gst_pct: 5, parking: 0, toll: 0, other_charges: 0, vendor_paid: 0, client_received: 0, state: "Karnataka" };
  const trips = [
    { trip_code: "NBDEMO1", status: "completed", guest_name: "Priya Nair", service_type: "Airport", vehicle_class: "Sedan",
      pickup_address: "Nimbus HQ, Whitefield", drop_address: "Kempegowda Intl Airport (BLR)", trip_date: daysAgo(4), trip_time: "05:30",
      driver_name: "Suresh M", vehicle_label: "KA01 AB 1234 · Dzire", client_billing: 2400, vendor_cost: 1800 },
    { trip_code: "NBDEMO2", status: "billed", guest_name: "Arjun Rao", service_type: "Outstation", vehicle_class: "SUV",
      pickup_address: "Nimbus HQ, Whitefield", drop_address: "Mysuru", trip_date: daysAgo(2), trip_time: "07:00",
      driver_name: "Imtiaz K", vehicle_label: "KA05 CJ 8890 · Innova", client_billing: 5200, vendor_cost: 3900, bill_no: "NB/2026/014" },
    { trip_code: "NBDEMO3", status: "on_trip", guest_name: "Meera Shah", service_type: "Local", vehicle_class: "Sedan",
      pickup_address: "Nimbus HQ, Whitefield", drop_address: "UB City Mall", trip_date: today, trip_time: "14:10",
      driver_name: "Ganesh R", vehicle_label: "KA03 MN 4521 · Dzire", client_billing: 900, vendor_cost: 620, started_at: new Date(Date.now() - 20 * 60e3) },
    { trip_code: "NBDEMO4", status: "assign_pending", guest_name: "Vikram Singh", service_type: "Airport", vehicle_class: "Sedan",
      pickup_address: "Nimbus HQ, Whitefield", drop_address: "Kempegowda Intl Airport (BLR)", trip_date: today, trip_time: "18:45",
      booked_at: new Date(), client_billing: 0, vendor_cost: 0 },
  ];
  for (const t of trips) await models.corporate_trips.create({ ...base, ...t });
  console.log("  + %s corporate cab bookings (completed/billed/on_trip/assign_pending)", trips.length);

  // 6) one GST invoice for the billed trip
  await models.corporate_invoices.create({
    tenant_id: T, client_id: CUST, invoice_no: "NB/2026/014", period_label: "Aug 2026", trip_count: 1,
    subtotal: 4952.38, gst: 247.62, total: 5200, amount_paid: 0, status: "issued", doc_type: "tax_invoice",
    sac: "9964", invoice_date: daysAgo(1), place_of_supply: "Karnataka", buyer_gstin: "29AABCN1234M1Z7",
    rcm: 0, cgst: 123.81, sgst: 123.81, igst: 0, round_off: 0, locked: 0,
  });
  console.log("  + 1 GST invoice NB/2026/014 (Rs 5,200)");

  // 7) client-portal desk login for this company
  await models.client_users.create({
    tenant_id: T, customer_id: CUST, name: "Nimbus Travel Desk", email: DESK_EMAIL,
    phone: "9000000010", password_hash: bcrypt.hashSync(DESK_PASS, 10), role: "admin", status: 1,
  });
  console.log("  + client desk login:", DESK_EMAIL, "/", DESK_PASS);

  console.log("[demo] done");
  await sequelize.close();
})().catch((e) => { console.error("[demo] FAILED", e); process.exit(1); });
