"use strict";
/**
 * Self-Drive Rental demo/seed data (P15). Creates a realistic Indian rental
 * operation for a demo tenant: owners, vehicles + rate plans, co-ownership,
 * customers + KYC, and bookings across the lifecycle (upcoming, active,
 * completed with settlements). No real personal data.
 *
 *   node src/seed-rental.js [tenantId] [--fresh]
 *
 * --fresh wipes the tenant's rental data first. Default tenant: 900001.
 */
require("./env");
const bcrypt = require("bcryptjs");
const { sequelize, models } = require("./db");

const TID = Number(process.argv.find((a) => /^\d+$/.test(a))) || 900001;
const FRESH = process.argv.includes("--fresh");

const rand = (a) => a[Math.floor(Math.random() * a.length)];
const ri = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
const pad = (n, w) => String(n).padStart(w, "0");
const daysFromNow = (d) => new Date(Date.now() + d * 86400000);
const iso = (dt) => dt.toISOString();

const MAKES = [
  ["Maruti", "Swift", "Hatchback", 1500], ["Maruti", "Baleno", "Hatchback", 1600], ["Hyundai", "i20", "Hatchback", 1700],
  ["Hyundai", "Creta", "SUV", 2800], ["Tata", "Nexon", "SUV", 2600], ["Tata", "Punch", "SUV", 2200],
  ["Kia", "Seltos", "SUV", 3000], ["Mahindra", "Thar", "SUV", 4000], ["Toyota", "Innova Crysta", "MUV", 4500],
  ["Honda", "City", "Sedan", 2400], ["Maruti", "Dzire", "Sedan", 1900], ["Hyundai", "Verna", "Sedan", 2500],
];
const STATES = ["KA", "MH", "DL", "TN", "TS"];
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Chennai", "Hyderabad", "Pune"];
const FIRST = ["Aarav", "Vivaan", "Aditya", "Vihaan", "Arjun", "Sai", "Reyansh", "Ananya", "Diya", "Aadhya", "Isha", "Kavya", "Priya", "Rohit", "Neha", "Sneha", "Rahul", "Karan", "Meera", "Zoya"];
const LAST = ["Sharma", "Verma", "Patel", "Reddy", "Nair", "Iyer", "Rao", "Gupta", "Mehta", "Shetty", "Khan", "Das"];

async function wipe() {
  const tables = [
    "rental_owner_settlements", "rental_settlements", "rental_invoices", "rental_payments", "rental_deposits",
    "rental_agreements", "rental_damages", "rental_km_logs", "rental_fuel_txns", "rental_vehicle_conditions",
    "rental_inspections", "rental_extensions", "rental_booking_addons", "rental_booking_items", "rental_bookings",
    "rental_quotes", "rental_inquiries", "rental_customer_kyc", "rental_vehicle_ownership", "rental_pricing_rules",
    "rental_addons", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rental_challans",
    "rental_maintenance", "rental_audit_log",
  ];
  for (const t of tables) await models[t].destroy({ where: { tenant_id: TID } }).catch(() => {});
  await models.rider_users.destroy({ where: { tenant_id: TID, email: { [require("sequelize").Op.like]: "%@rentaldemo.local" } } }).catch(() => {});
  await models.vendors.destroy({ where: { tenant_id: TID, vendor_code: { [require("sequelize").Op.like]: "ROWN-%" } } }).catch(() => {});
  await models.fleet_vehicles.destroy({ where: { tenant_id: TID, registration_number: { [require("sequelize").Op.like]: "RENT-%" } } }).catch(() => {});
}

async function main() {
  await sequelize.authenticate();
  const existing = await models.rental_vehicle_config.count({ where: { tenant_id: TID } });
  if (existing && !FRESH) { console.log(`[seed-rental] tenant ${TID} already has ${existing} rental vehicles. Use --fresh to reseed.`); await sequelize.close(); return; }
  if (FRESH) { console.log("[seed-rental] --fresh: wiping demo tenant"); await wipe(); }

  const vt = await models.vehicle_types.findOne();
  const vtId = vt ? vt.id : 1;

  // 5 owners/hosts + 5 vendors (all vendors rows)
  const owners = [];
  for (let i = 0; i < 5; i++) owners.push(await models.vendors.create({ tenant_id: TID, vendor_code: `ROWN-${pad(i + 1, 3)}`, name: `${rand(FIRST)} ${rand(LAST)}`, phone: `98${pad(ri(0, 99999999), 8)}`, vendor_type: "owner", bank_account: `${ri(10000000, 99999999)}`, bank_ifsc: "HDFC0001234" }));
  const vendors = [];
  for (let i = 0; i < 5; i++) vendors.push(await models.vendors.create({ tenant_id: TID, vendor_code: `RVEN-${pad(i + 1, 3)}`, name: `${rand(CITIES)} Fleet Partners ${i + 1}`, phone: `97${pad(ri(0, 99999999), 8)}`, vendor_type: "cab_supplier", gstin: `29ABCDE${ri(1000, 9999)}F1Z5` }));

  // 20 vehicles + config + state + rate plan; mix of ownership models
  const vehicles = [];
  for (let i = 0; i < 20; i++) {
    const [mk, md, cls, daily] = rand(MAKES);
    const reg = `RENT-${rand(STATES)}${pad(ri(1, 40), 2)}${String.fromCharCode(65 + ri(0, 25))}${String.fromCharCode(65 + ri(0, 25))}${pad(ri(1000, 9999), 4)}`;
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: reg, vehicle_type_id: vtId, brand_model: `${mk} ${md}`, vehicle_class: cls, fuel_type: rand(["Petrol", "Diesel"]), seats: cls === "MUV" ? 7 : 5, veh_status: "active", availability: "available", insurance_expiry: "2027-06-30", ownership: i % 3 === 0 ? "vendor" : "owned" });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: veh.id, listed: 1, registration_type: "self_drive_rental", plate_category: "black_yellow", permit_number: `RC${ri(100000, 999999)}`, permit_state: reg.slice(5, 7), permit_expiry: "2027-03-31", fuel_policy: "full_to_full", allowed_km_day: 250, deposit_default: cls === "SUV" || cls === "MUV" ? 8000 : 4000, min_age: 21 });
    // one of every ~4 vehicles is under maintenance/on_rent for a lively fleet view
    const state = i % 7 === 0 ? "maintenance" : (i % 4 === 0 ? "on_rent" : "available");
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: veh.id, rental_status: state, current_km: ri(5000, 60000), fuel_level: ri(30, 100) });
    await models.rental_rate_plans.create({ tenant_id: TID, name: `${md} Standard`, vehicle_id: veh.id, daily_rate: daily, weekly_rate: daily * 6, monthly_rate: daily * 22, extra_km_rate: cls === "SUV" ? 15 : 10, extra_day_rate: Math.round(daily * 0.9), km_allowance_day: 250, deposit: cls === "SUV" || cls === "MUV" ? 8000 : 4000, sac_code: "9973", gst_pct: 18, active: 1 });
    // ownership: some hosted (100% one owner), some co-owned, some fixed-monthly, rest company-owned
    if (i % 5 === 1) await models.rental_vehicle_ownership.create({ tenant_id: TID, vehicle_id: veh.id, owner_id: rand(owners).id, payout_type: "revenue_share", share_pct: 70, ownership_pct: 100, active: 1 });
    else if (i % 5 === 2) { const o1 = owners[0], o2 = owners[1]; await models.rental_vehicle_ownership.create({ tenant_id: TID, vehicle_id: veh.id, owner_id: o1.id, payout_type: "revenue_share", share_pct: 40, ownership_pct: 60, active: 1 }); await models.rental_vehicle_ownership.create({ tenant_id: TID, vehicle_id: veh.id, owner_id: o2.id, payout_type: "revenue_share", share_pct: 30, ownership_pct: 40, active: 1 }); }
    else if (i % 5 === 3) await models.rental_vehicle_ownership.create({ tenant_id: TID, vehicle_id: veh.id, owner_id: rand(owners).id, payout_type: "fixed_monthly", fixed_amount: 18000, ownership_pct: 100, active: 1 });
    vehicles.push({ veh, daily, cls });
  }

  // a few add-ons
  for (const [nm, pr, per] of [["GPS", 200, "day"], ["Additional Driver", 300, "booking"], ["Child Seat", 150, "day"], ["Damage Waiver", 500, "day"]]) await models.rental_addons.create({ tenant_id: TID, name: nm, price: pr, tax_pct: 18, per, active: 1 });

  // 50 customers + KYC (most verified)
  const customers = [];
  for (let i = 0; i < 50; i++) {
    const name = `${rand(FIRST)} ${rand(LAST)}`;
    const phone = `90${pad(ri(0, 99999999), 8)}`;
    const u = await models.rider_users.create({ tenant_id: TID, name, phone, email: `cust${i + 1}@rentaldemo.local`, password_hash: bcrypt.hashSync("!" + Math.random().toString(36).slice(2), 8) });
    const verified = i % 5 !== 0;
    await models.rental_customer_kyc.create({ tenant_id: TID, customer_ref: u.id, dob: `19${ri(80, 99)}-0${ri(1, 9)}-1${ri(0, 9)}`, city: rand(CITIES), dl_number: `${rand(STATES)}${ri(10, 99)}${ri(2015, 2023)}${ri(1000000, 9999999)}`, dl_class: "LMV", dl_expiry: "2029-12-31", dl_verified: verified ? 1 : 0, kyc_status: verified ? "verified" : "submitted", risk_status: "normal" });
    customers.push(u);
  }

  // 30 bookings across the lifecycle
  let completed = 0, active = 0, upcoming = 0;
  for (let i = 0; i < 30; i++) {
    const vw = rand(vehicles); const cust = rand(customers);
    const days = rand([1, 2, 2, 3, 3, 7]);
    let start, status;
    if (i < 10) { start = daysFromNow(-ri(10, 40)); status = "completed"; completed++; }
    else if (i < 20) { start = daysFromNow(-ri(0, 2)); status = "active"; active++; }
    else { start = daysFromNow(ri(1, 20)); status = "confirmed"; upcoming++; }
    const end = new Date(start.getTime() + days * 86400000);
    const base = vw.daily * days; const tax = Math.round(base * 0.18 * 100) / 100; const total = base + tax;
    const bk = await models.rental_bookings.create({ tenant_id: TID, booking_no: `REN-${pad(i + 1, 5)}`, customer_ref: cust.id, vehicle_id: vw.veh.id, pickup_at: iso(start), return_at: iso(end), actual_return_at: status === "completed" ? iso(end) : null, km_included: days * 250, deposit_amount: vw.cls === "SUV" || vw.cls === "MUV" ? 8000 : 4000, source: "instant", status, subtotal: base, tax, total, advance_paid: 0 });
    await models.rental_booking_items.create({ tenant_id: TID, booking_id: bk.id, kind: "base", description: `Rental ${days} day(s)`, qty: days, rate: vw.daily, amount: base });
    if (status === "completed") {
      const gross = base + ri(0, 3) * 300; // + a little extra-km/fuel on some
      await models.rental_settlements.create({ tenant_id: TID, booking_id: bk.id, gross, tax: Math.round(gross * 0.18 * 100) / 100, net_balance: 0, settle_status: "final" });
      await models.rental_inspections.create({ tenant_id: TID, booking_id: bk.id, vehicle_id: vw.veh.id, kind: "handover", odo_km: ri(5000, 60000), fuel_level: 100 });
    }
  }

  const summary = {
    tenant: TID, owners: owners.length, vendors: vendors.length, vehicles: vehicles.length,
    customers: customers.length, bookings: 30, completed, active, upcoming,
  };
  console.log("[seed-rental] done:", JSON.stringify(summary));
  await sequelize.close();
}
main().catch((e) => { console.error("[seed-rental] FAILED", e); process.exit(1); });
