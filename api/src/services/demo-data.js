"use strict";
/**
 * DEMO DATA for one tenant (Control Center > Customers > Demo data).
 *
 * A compact, realistic Indian operation per workspace, written into ONE tenant
 * so a prospect on a trial sees a working console on day one. Every row this
 * creates is recorded, per model, in a demo_batches row; removing the demo
 * deletes exactly those ids (and only within that tenant), in reverse
 * dependency order. A row the customer typed in is never touched, even if it
 * looks like demo data.
 *
 * Workspaces with a seeder: fleet_ops, corporate, vehicle_rental.
 * The rest are reported back as skipped with a plain reason.
 *
 * Demo people must never be messaged. Every phone this file invents comes from
 * the reserved block 5550000000 to 5550000999 (not a valid Indian mobile, and
 * refused by the notify recipient normaliser), and notify.emit skips any event
 * whose entity is a row recorded here (isDemoEntity, cached per tenant).
 *
 * Removal refuses, with a plain list, while rows the customer created still
 * point at demo rows (a real booking on a demo cab, a ledger entry for a demo
 * driver): deleting the demo then would leave those rows pointing at nothing.
 */
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { Op } = require("sequelize");
const { sequelize, models } = require("../db");
const { DEMO_PHONE_PREFIX } = require("./notify/recipients");

// Children before parents. Removal walks this list top to bottom.
const DELETE_ORDER = [
  // QA-2026-11 P1-18: the showcase (zenia_demo) rows, children first
  "corporate_invoice_lines", "corporate_invoices", "corporate_rate_cards", "client_users",
  "vendor_recons", "corporate_vendor_bills", "gov_invoices", "gov_cycles", "gov_contracts",
  "etms_rosters", "etms_employees", "etms_shifts", "etms_sites",
  "rental_booking_items", "rental_bookings", "rental_inquiries", "rental_customer_kyc",
  "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rider_users",
  "booking_history", "trip_bookings_offline", "trip_bookings_offline_visitor",
  "corporate_trips", "corporate_guests",
  "drivers", "fleet_vehicles", "customers", "vendors",
];

const SUPPORTED = {
  fleet_ops: "Fleet Ops: 3 vendors, 8 cabs, 8 drivers, 4 customers, 10 bookings, 2 enquiries and a duty slip",
  corporate: "Corporate: 2 corporate clients, 3 guests and 4 corporate trips",
  vehicle_rental: "Vehicle Rental: 2 owners, 6 cars with rate plans, 6 renters, 6 bookings and 2 enquiries",
};
// Not a workspace: the full showcase used by the Zenia demo tenant (A7 section D).
// Seeded together with fleet_ops; see api/src/repair/qa-2026-11-demo-tenant.js.
const SHOWCASE = {
  zenia_demo: "Showcase: rate cards and portal users for Narmada Textiles, 11 more corporate trips across every stage (3 billed on one tax invoice), 2 vendor bills and a reconciliation, a government contract with 3 cycles, an ETMS site with a roster and 2 rental bookings",
};
const NOT_YET = {
  corporate_live: "Employee Transport demo data is not available yet",
  gov_contracts: "Gov Contracts demo data is not available yet",
  finance: "Finance has no demo data of its own; it reads the bookings and trips seeded for the other workspaces",
  enterprise_core: "Enterprise Core masters (vehicles, drivers, vendors, customers) come with the Fleet Ops demo",
};

const pad = (n, w) => String(n).padStart(w, "0");
const day = (d) => new Date(Date.now() + d * 864e5);
const ymd = (d) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

/** Demo phones: the reserved block, from a random start so two batches differ. */
function phoneAllocator() {
  let n = crypto.randomInt(0, 1000);
  return () => `${DEMO_PHONE_PREFIX}${pad(n++ % 1000, 3)}`;
}

/** Create + record. Every demo row goes through here so none can escape the batch. */
function recorder(transaction) {
  const rows = {};
  const create = async (model, data) => {
    const row = await models[model].create(data, { transaction });
    (rows[model] = rows[model] || []).push(row.id);
    return row;
  };
  return { rows, create };
}

// ── fleet ops ───────────────────────────────────────────────────────────────
async function seedFleet(tid, tag, c, ctx) {
  const vt = await models.vehicle_types.findOne({ order: [["id", "ASC"]], transaction: c.transaction });
  const vtId = vt ? vt.id : 1;
  const vendorsData = [
    ["Shree Ganesh Travels", "Ahmedabad", "Gujarat"],
    ["Sai Krupa Cabs", "Pune", "Maharashtra"],
    ["Royal Tours and Travels", "Surat", "Gujarat"],
  ];
  const vendors = [];
  for (const [i, [name, city, state]] of vendorsData.entries()) {
    vendors.push(await c.create("vendors", {
      tenant_id: tid, vendor_code: `DEMO-V${tag}${i + 1}`, name, city, state, phone: c.phone(),
      vendor_type: "cab_supplier", rate_per_km: 11, min_km_day: 250, driver_allowance: 300, notes: "Demo data",
    }));
  }
  const cabs = [
    ["GJ01", "Toyota Innova Crysta", "Innova", "Diesel", 7], ["GJ01", "Maruti Dzire", "Sedan", "CNG", 5],
    ["GJ05", "Maruti Ertiga", "SUV", "CNG", 7], ["GJ05", "Honda Amaze", "Sedan", "Petrol", 5],
    ["MH12", "Toyota Etios", "Sedan", "Diesel", 5], ["MH12", "Mahindra Marazzo", "SUV", "Diesel", 7],
    ["GJ01", "Hyundai Aura", "Sedan", "CNG", 5], ["MH14", "Kia Carens", "SUV", "Diesel", 7],
  ];
  const drivers = [
    ["Ramesh Patel", "Ahmedabad", "Gujarat"], ["Imran Shaikh", "Ahmedabad", "Gujarat"],
    ["Vikram Solanki", "Surat", "Gujarat"], ["Alok Yadav", "Surat", "Gujarat"],
    ["Sunil Jadhav", "Pune", "Maharashtra"], ["Mahesh Pawar", "Pune", "Maharashtra"],
    ["Firoz Khan", "Ahmedabad", "Gujarat"], ["Deepak Shinde", "Pune", "Maharashtra"],
  ];
  const base = 1000 + crypto.randomInt(0, 8000);
  const vehs = [], drvs = [];
  for (let i = 0; i < cabs.length; i++) {
    const [st, model, cls, fuel, seats] = cabs[i];
    const series = String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + ((base + i) % 26));
    const reg = `${st}${series}${pad((base + i * 7) % 10000, 4)}`;
    const vendor = i % 3 === 2 ? vendors[i % vendors.length] : null;
    const v = await c.create("fleet_vehicles", {
      tenant_id: tid, registration_number: reg, vehicle_type_id: vtId, brand_model: model, vehicle_class: cls,
      fuel_type: fuel, seats, home_city: drivers[i][1], ownership: vendor ? "vendor" : "owned",
      vendor: vendor ? vendor.name : null, vendor_id: vendor ? vendor.id : null,
      veh_status: "active", availability: "available",
      insurance_expiry: ymd(day(200 + i * 20)), puc_expiry: ymd(day(90 + i * 10)), permit_expiry: ymd(day(300)),
    });
    const [name, city, state] = drivers[i];
    const d = await c.create("drivers", {
      tenant_id: tid, name, phone_number: c.phone(),
      licence_number: `${st.slice(0, 2)}${pad(10 + i, 2)}2018${pad(base * 3 + i, 7)}`,
      home_city: city, home_state: state, vehicle_label: `${reg} · ${model}`,
      driver_code: `DRV-D${pad(i + 1, 2)}`, dl_expiry: ymd(day(700)), vendor: vendor ? vendor.name : "In-house",
      vendor_id: vendor ? vendor.id : null, assigned_vehicle_id: v.id, rating: 4.5,
    });
    await v.update({ assigned_driver_id: d.id }, { transaction: c.transaction });
    vehs.push(v); drvs.push(d);
  }
  const customers = [];
  const deskPhone = c.phone();
  for (const cu of [
    { name: "Anita Sharma", segment: "retail", phone: c.phone(), email: "anita.demo@example.com", city: "Ahmedabad" },
    { name: "Rahul Mehta", segment: "retail", phone: c.phone(), email: "rahul.demo@example.com", city: "Surat" },
    { name: "Kavya Iyer", segment: "retail", phone: c.phone(), email: "kavya.demo@example.com", city: "Pune" },
    { name: "Narmada Textiles Pvt Ltd", segment: "corporate", phone: deskPhone, email: "travel.demo@example.com", city: "Ahmedabad", entity_type: "Pvt Ltd", home_state: "Gujarat", travel_desk_name: "Nikita Desai", travel_desk_phone: deskPhone },
  ]) customers.push(await c.create("customers", { tenant_id: tid, ...cu, address: `${cu.city}, India`, notes: undefined }));

  const routes = [
    ["Ahmedabad", "Mumbai", 3], ["Ahmedabad", "Udaipur", 3], ["Surat", "Ahmedabad", 3], ["Pune", "Mumbai", 3],
    ["Ahmedabad", "Ahmedabad Airport", 1], ["Pune", "Pune Airport", 1], ["Surat", "Vadodara", 3],
    ["Ahmedabad", "Local 8 hours", 2], ["Pune", "Lonavala", 3], ["Ahmedabad", "Dwarka", 3],
  ];
  const statuses = [1, 1, 2, 2, 2, 3, 3, 3, 3, 4];
  for (let i = 0; i < routes.length; i++) {
    const [from, to, type] = routes[i];
    const cu = customers[i % 3];
    const [first, ...rest] = cu.name.split(" ");
    const st = statuses[i];
    const when = st === 3 ? day(-(i + 2)) : day(i + 1);
    const fare = [3477, 2890, 2150, 3120, 980, 1050, 1890, 2200, 2650, 5400][i];
    const gst = Math.round(fare * 0.05);
    const drv = st >= 2 && st <= 3 ? drvs[i % drvs.length] : null;
    const bk = await c.create("trip_bookings_offline", {
      tenant_id: tid, order_id: `DEMO${tid}${tag}${pad(i + 1, 2)}`.slice(0, 32),
      trip_type: type, is_round_trip: 0, first_name: first, last_name: rest.join(" "),
      email: cu.email, phone_number: cu.phone,
      booked_date: ymd(when), booked_time: "08:30:00",
      pickup_address: `${from}, India`, drop_address: type === 2 ? null : `${to}, India`,
      pickup_city: from, drop_city: type === 2 ? null : to,
      vehicle_id: vehs[i % vehs.length].vehicle_type_id,
      grand_total: fare + gst, GST: 5, GSTCalculate: gst,
      payment_amount: st === 3 ? fare + gst : Math.round((fare + gst) * 0.2), payment_status: "PAID",
      advance_booking: 20, advance_booking_amount: Math.round((fare + gst) * 0.2),
      assign_driver_id: drv ? drv.id : null, assign_vehicle_id: drv ? drv.assigned_vehicle_id : null,
      assigned_mobile_number: drv ? drv.phone_number : null,
      source: ["Website", "WhatsApp", "Phone"][i % 3], status: st,
      reason: st === 4 ? "Customer changed plans (demo)" : null,
    });
    await c.create("booking_history", { tenant_id: tid, trip_id: bk.id, message: "Demo booking created", login_user: ctx.actor, type: 1 });
  }
  for (const [i, [name, from, to]] of [["Priya Nair", "Ahmedabad", "Mount Abu"], ["Karan Joshi", "Pune", "Shirdi"]].entries()) {
    const [first, last] = name.split(" ");
    await c.create("trip_bookings_offline_visitor", {
      tenant_id: tid, trip_type: 3, first_name: first, last_name: last, email: `${first.toLowerCase()}.demo@example.com`,
      phone_number: c.phone(), booked_date: ymd(day(5 + i)), booked_time: "07:00:00",
      pickup_address: `${from}, India`, drop_address: `${to}, India`, pickup_city: from, drop_city: to,
      source: "web", status: 1,
    });
  }
  c.fleet = { vendors, vehs, drvs, customers }; // QA-2026-11: the showcase seeder builds on these
  // the Digital Duty Slip: one assigned corporate trip with a live slip link
  const corp = customers[3];
  const d0 = drvs[0];
  await c.create("corporate_trips", {
    tenant_id: tid, trip_code: `DEMO-${tag}1`, slip_code: `demo-${crypto.randomBytes(5).toString("hex")}`,
    client_id: corp.id, guest_name: "Nikita Desai", guest_phone: c.phone(), booker_name: "Nikita Desai",
    service_type: "Airport", vehicle_class: "Innova", state: "Gujarat",
    pickup_address: "SVPI Airport, Ahmedabad", drop_address: "Narmada Textiles, Naroda",
    trip_date: ymd(day(1)), trip_time: "06:30:00", est_distance_km: 24,
    driver_id: d0.id, driver_name: d0.name, driver_phone: d0.phone_number, vehicle_label: d0.vehicle_label,
    vendor_name: "Own fleet", client_billing: 1450, vendor_cost: 980, gst_pct: 5, status: "assigned",
    notes: "Demo duty slip: open the slip link to try the driver flow",
  });
}

// ── corporate ───────────────────────────────────────────────────────────────
async function seedCorporate(tid, tag, c) {
  const clients = [];
  for (const cl of [
    { name: "Adani Ports Logistics Demo Ltd", entity_type: "Public Ltd", city: "Ahmedabad", home_state: "Gujarat", travel_desk_name: "Hetal Shah", travel_desk_phone: c.phone(), cost_centres: ["OPS", "SALES"] },
    { name: "Infosys Pune Demo Campus", entity_type: "Public Ltd", city: "Pune", home_state: "Maharashtra", travel_desk_name: "Sneha Kulkarni", travel_desk_phone: c.phone(), cost_centres: ["ENG", "HR"] },
  ]) {
    clients.push(await c.create("customers", {
      tenant_id: tid, ...cl, segment: "corporate", address: `${cl.city}, India`,
      service_types: ["Airport transfer", "Local duty", "Outstation"], billing_cycle: "monthly", credit_days: 30,
      contract_status: "live", contract_ref: `DEMO-CORP-${tag}`, travel_desk_role: "Travel Desk",
    }));
  }
  const guests = [];
  for (const [i, name] of ["Rakesh Menon", "Pooja Bhatt", "Arjun Rao"].entries()) {
    guests.push(await c.create("corporate_guests", { tenant_id: tid, client_id: clients[i % 2].id, name, phone: c.phone(), email: `${name.split(" ")[0].toLowerCase()}.demo@example.com` }));
  }
  const trips = [
    ["Airport", "SVPI Airport, Ahmedabad", "Adani House, Shantigram", "assign_pending", 1, 1850],
    ["Local", "Hinjewadi Phase 1, Pune", "Pune Station", "assigned", 2, 2400],
    ["Outstation", "Ahmedabad", "Mundra Port", "awaiting_slip", -1, 9800],
    ["Airport", "Pune Airport", "Hinjewadi Phase 2", "completed", -3, 1650],
  ];
  for (let i = 0; i < trips.length; i++) {
    const [svc, from, to, status, d, billing] = trips[i];
    const g = guests[i % guests.length];
    const cl = clients.find((x) => x.id === g.client_id);
    await c.create("corporate_trips", {
      tenant_id: tid, trip_code: `DEMO-C${tag}${i + 1}`,
      slip_code: status === "assign_pending" ? null : `demo-${crypto.randomBytes(5).toString("hex")}`,
      client_id: cl.id, guest_id: g.id, guest_name: g.name, guest_phone: g.phone, guest_email: g.email,
      booker_name: cl.travel_desk_name, booker_phone: cl.travel_desk_phone,
      service_type: svc, vehicle_class: i % 2 ? "Sedan" : "Innova", state: cl.home_state,
      pickup_address: from, drop_address: to, trip_date: ymd(day(d)), trip_time: "09:00:00",
      client_billing: billing, vendor_cost: Math.round(billing * 0.7), gst_pct: 5, status,
      slip_submitted_at: status === "completed" ? day(d) : null, slip_signed_by: status === "completed" ? g.name : null,
      start_km: status === "completed" ? 41200 : null, end_km: status === "completed" ? 41231 : null,
      distance_km: status === "completed" ? 31 : null,
      cost_centre: (cl.cost_centres || [])[0] || null,
    });
  }
}

// ── vehicle rental (compact seed-rental.js) ─────────────────────────────────
async function seedRental(tid, tag, c) {
  const vt = await models.vehicle_types.findOne({ order: [["id", "ASC"]], transaction: c.transaction });
  const vtId = vt ? vt.id : 1;
  const owners = [];
  for (const [i, name] of ["Aarav Shetty", "Meera Reddy"].entries()) {
    owners.push(await c.create("vendors", { tenant_id: tid, vendor_code: `DEMO-O${tag}${i + 1}`, name, phone: c.phone(), vendor_type: "owner", city: "Bengaluru", state: "Karnataka", notes: "Demo data" }));
  }
  const cars = [
    ["Maruti", "Swift", "Hatchback", 1500], ["Hyundai", "Creta", "SUV", 2800], ["Tata", "Nexon", "SUV", 2600],
    ["Honda", "City", "Sedan", 2400], ["Mahindra", "Thar", "SUV", 4000], ["Toyota", "Innova Crysta", "MUV", 4500],
  ];
  const base = 1000 + crypto.randomInt(0, 8000);
  const vehicles = [];
  for (let i = 0; i < cars.length; i++) {
    const [mk, md, cls, daily] = cars[i];
    const reg = `KA03R${String.fromCharCode(65 + (base % 26))}${pad((base + i * 13) % 10000, 4)}`;
    const deposit = cls === "SUV" || cls === "MUV" ? 8000 : 4000;
    const v = await c.create("fleet_vehicles", { tenant_id: tid, registration_number: reg, vehicle_type_id: vtId, brand_model: `${mk} ${md}`, vehicle_class: cls, fuel_type: i % 2 ? "Diesel" : "Petrol", seats: cls === "MUV" ? 7 : 5, veh_status: "active", availability: "available", insurance_expiry: ymd(day(300)), ownership: i < 2 ? "vendor" : "owned", vendor_id: i < 2 ? owners[i].id : null, vendor: i < 2 ? owners[i].name : null, home_city: "Bengaluru" });
    await c.create("rental_vehicle_config", { tenant_id: tid, vehicle_id: v.id, listed: 1, registration_type: "self_drive_rental", plate_category: "black_yellow", permit_number: `RC${base}${i}`, permit_state: "KA", permit_expiry: ymd(day(250)), fuel_policy: "full_to_full", allowed_km_day: 250, deposit_default: deposit, min_age: 21 });
    await c.create("rental_vehicle_state", { tenant_id: tid, vehicle_id: v.id, rental_status: i === 5 ? "maintenance" : "available", current_km: 12000 + i * 4100, fuel_level: 80 });
    await c.create("rental_rate_plans", { tenant_id: tid, name: `${md} Standard`, vehicle_id: v.id, daily_rate: daily, weekly_rate: daily * 6, monthly_rate: daily * 22, extra_km_rate: cls === "SUV" ? 15 : 10, extra_day_rate: Math.round(daily * 0.9), km_allowance_day: 250, deposit, sac_code: "9973", gst_pct: 18, active: 1 });
    vehicles.push({ v, daily, deposit });
  }
  const renters = [];
  const names = ["Vivaan Gupta", "Diya Verma", "Rohit Nair", "Isha Patel", "Karan Malhotra", "Zoya Khan"];
  for (let i = 0; i < names.length; i++) {
    const u = await c.create("rider_users", { tenant_id: tid, name: names[i], phone: c.phone(), email: `renter${i + 1}.${tag}@demo.zeniafleets.local`, password_hash: bcrypt.hashSync(crypto.randomBytes(12).toString("hex"), 8) });
    await c.create("rental_customer_kyc", { tenant_id: tid, customer_ref: u.id, dob: `199${i}-0${i + 1}-15`, city: "Bengaluru", dl_number: `KA0${i + 1}2019${pad(base * 7 + i, 7)}`, dl_class: "LMV", dl_expiry: ymd(day(1500)), dl_verified: i < 5 ? 1 : 0, kyc_status: i < 5 ? "verified" : "submitted", risk_status: "normal" });
    renters.push(u);
  }
  const plan = [["completed", -12, 3], ["completed", -6, 2], ["active", -1, 3], ["active", 0, 2], ["confirmed", 4, 2], ["confirmed", 9, 7]];
  for (let i = 0; i < plan.length; i++) {
    const [status, start, days] = plan[i];
    const { v, daily, deposit } = vehicles[i % 5];
    const pickup = day(start), ret = new Date(pickup.getTime() + days * 864e5);
    const subtotal = daily * days, tax = Math.round(subtotal * 0.18);
    const bk = await c.create("rental_bookings", { tenant_id: tid, booking_no: `DM${tag}-${pad(i + 1, 2)}`, customer_ref: renters[i].id, vehicle_id: v.id, pickup_at: pickup, return_at: ret, actual_return_at: status === "completed" ? ret : null, km_included: days * 250, deposit_amount: deposit, source: "instant", status, subtotal, tax, total: subtotal + tax, advance_paid: 0 });
    await c.create("rental_booking_items", { tenant_id: tid, booking_id: bk.id, kind: "base", description: `Rental ${days} day(s)`, qty: days, rate: daily, amount: subtotal });
  }
  for (const [i, [name, type]] of [["Neha Kapoor", "SUV"], ["Sai Kiran", "Hatchback"]].entries()) {
    await c.create("rental_inquiries", { tenant_id: tid, name, phone: c.phone(), vehicle_type: type, pickup_location: "Bengaluru Airport", pickup_at: day(3 + i), return_at: day(5 + i), duration_days: 2, notes: "Demo enquiry", lead_status: "new", source: "website" });
  }
}


// ── QA-2026-11 P1-18: the Zenia demo showcase (needs the fleet_ops rows) ────
async function seedShowcase(tid, tag, c, ctx) {
  const t = c.transaction;
  const f = c.fleet;
  if (!f) throw new Error("The showcase is seeded together with fleet_ops (it uses those drivers, cabs and the Narmada Textiles account)");
  const now = new Date();
  const ts = { created_at: now, updated_at: now };
  const corp = f.customers.find((x) => x.segment === "corporate");
  await corp.update({ gstin: "24AADCN0000D1Z5", has_rate_card: 1, rate_card_states: 1, billing_cycle: "monthly", credit_days: 30, contract_status: "live", contract_ref: `DEMO-NT-${tag}` }, { transaction: t });

  // rate cards: airport / rental / outstation x Sedan / SUV, Gujarat
  const cards = [
    ["airport", "Sedan", { slab1: 1200, slab2: 1400, slab3: 1600, extra_km: 14 }],
    ["airport", "SUV", { slab1: 2000, slab2: 2500, slab3: 3000, extra_km: 16 }],
    ["rental", "Sedan", { slab1: 2800, slab2: 3200, extra_km: 14, extra_hr: 150 }],
    ["rental", "SUV", { slab1: 3000, slab2: 3600, extra_km: 15, extra_hr: 150 }],
    ["outstation", "Sedan", { extra_km: 14, min_km_day: 300, driver_allow: 300 }],
    ["outstation", "SUV", { extra_km: 17, min_km_day: 300, driver_allow: 400 }],
  ];
  for (const [service, cls, r] of cards) {
    await c.create("corporate_rate_cards", { tenant_id: tid, client_id: corp.id, state: "Gujarat", state_code: "GJ", is_home_state: 1, service, vehicle_class: cls, ...r, effective_from: ymd(day(-60)), ...ts });
  }
  // client portal users: a travel desk that books and a viewer that only reads
  const pw = bcrypt.hashSync(ctx.clientPassword || crypto.randomBytes(12).toString("hex"), 10);
  for (const [name, role, email] of [["Nikita Desai", "desk", "desk@narmada-demo.example.com"], ["Rohan Trivedi", "viewer", "viewer@narmada-demo.example.com"]]) {
    await c.create("client_users", { tenant_id: tid, customer_id: corp.id, name, email, phone: c.phone(), password_hash: pw, role, status: 1, created_by: ctx.actor, ...ts });
  }
  // 11 more corporate trips, one per stage (the fleet seed already holds 1 assigned)
  const guests = [];
  for (const name of ["Hardik Shah", "Meghna Rao", "Sanjay Kulkarni"]) {
    guests.push(await c.create("corporate_guests", { tenant_id: tid, client_id: corp.id, name, phone: c.phone(), email: `${name.split(" ")[0].toLowerCase()}@narmada-demo.example.com` }));
  }
  const plan = [
    ["assign_pending", 2, "Airport", "SVPI Airport, Ahmedabad", "Narmada Textiles, Naroda", 1450],
    ["assigned", 1, "Local", "Narmada Textiles, Naroda", "GIFT City, Gandhinagar", 2800],
    ["on_trip", 0, "Outstation", "Ahmedabad", "Vadodara", 4200],
    ["awaiting_slip", -1, "Airport", "Narmada Textiles, Naroda", "SVPI Airport, Ahmedabad", 1450],
    ["completed", -2, "Local", "Narmada Textiles, Naroda", "Sanand GIDC", 2800],
    ["completed", -3, "Airport", "SVPI Airport, Ahmedabad", "Narmada Textiles, Naroda", 1450],
    ["billed", -9, "Airport", "SVPI Airport, Ahmedabad", "Narmada Textiles, Naroda", 1450],
    ["billed", -8, "Local", "Narmada Textiles, Naroda", "Kalol GIDC", 2800],
    ["billed", -7, "Outstation", "Ahmedabad", "Rajkot", 6200],
    ["settled", -20, "Airport", "Narmada Textiles, Naroda", "SVPI Airport, Ahmedabad", 1450],
    ["cancelled", 3, "Local", "Narmada Textiles, Naroda", "Mehsana", 2800],
  ];
  const trips = [];
  for (let i = 0; i < plan.length; i++) {
    const [status, d, svc, from, to, billing] = plan[i];
    const g = guests[i % guests.length];
    const drv = status === "assign_pending" || status === "cancelled" ? null : f.drvs[(i + 1) % f.drvs.length];
    const done = ["completed", "billed", "settled"].includes(status);
    const started = done || status === "on_trip" || status === "awaiting_slip";
    trips.push(await c.create("corporate_trips", {
      tenant_id: tid, trip_code: `DEMO-T${tag}${String(i + 2).padStart(2, "0")}`,
      slip_code: drv ? `s${crypto.randomBytes(7).toString("hex")}` : null,
      client_id: corp.id, guest_id: g.id, guest_name: g.name, guest_phone: g.phone, guest_email: g.email,
      booker_name: "Nikita Desai", service_type: svc, vehicle_class: i % 3 === 2 ? "SUV" : "Sedan", state: "Gujarat",
      pickup_address: from, drop_address: to, trip_date: ymd(day(d)), trip_time: "09:00:00",
      driver_id: drv ? drv.id : null, driver_name: drv ? drv.name : null, driver_phone: drv ? drv.phone_number : null,
      vehicle_label: drv ? drv.vehicle_label : null, vehicle_id: drv ? drv.assigned_vehicle_id : null, vendor_name: drv ? drv.vendor : null,
      client_billing: billing, final_client_billing: done ? billing : null, vendor_cost: Math.round(billing * 0.7),
      vendor_paid: status === "settled" ? Math.round(billing * 0.7) : 0, gst_pct: 5, status,
      started_at: started ? day(d) : null, ended_at: done ? day(d) : null,
      start_km: started ? 52000 + i * 140 : null, end_km: done ? 52000 + i * 140 + 38 : null, distance_km: done ? 38 : null,
      slip_submitted_at: done ? day(d) : null, slip_signed_by: done ? g.name : null,
      client_received: status === "settled" ? billing : 0,
      cancel_reason: status === "cancelled" ? "Meeting moved (demo)" : null, cancelled_at: status === "cancelled" ? now : null,
      notes: "Demo trip",
    }));
  }
  // the three billed trips sit on one issued tax invoice (PDF from Invoices)
  const billed = trips.filter((x) => x.status === "billed");
  const lines = billed.map((x) => ({ amount: Number(x.final_client_billing || x.client_billing), trip: x }));
  const sub = lines.reduce((a, l) => a + l.amount, 0);
  const gst = Math.round(sub * 5) / 100;
  const total = Math.round(sub + gst);
  const invNo = await require("./invoice-no").nextDocNo(tid, "tax_invoice", day(-5));
  const inv = await c.create("corporate_invoices", {
    tenant_id: tid, invoice_no: invNo.invoice_no, client_id: corp.id, period_label: day(-5).toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    trip_count: billed.length, subtotal: sub, gst, cgst: gst / 2, sgst: gst / 2, igst: 0, total, round_off: Math.round((total - sub - gst) * 100) / 100,
    amount_paid: 0, status: "issued", doc_type: "tax_invoice", sac: "9964", invoice_date: ymd(day(-5)), due_date: ymd(day(25)),
    place_of_supply: "Gujarat", buyer_gstin: corp.gstin, rcm: 0, locked: 1, locked_at: now, locked_by: ctx.actor,
    issued_at: now, segment: "corporate", source: "trips", ...ts,
  });
  for (const l of lines) {
    await c.create("corporate_invoice_lines", {
      tenant_id: tid, invoice_id: inv.id, trip_id: l.trip.id, description: `${l.trip.service_type}: ${l.trip.pickup_address} to ${l.trip.drop_address} (${l.trip.trip_code})`,
      sac: "9964", qty: 1, unit: "trip", rate: l.amount, amount: l.amount, gst_pct: 5, tax: Math.round(l.amount * 5) / 100,
      state: "Gujarat", service_type: l.trip.service_type, driver_id: l.trip.driver_id, vehicle_label: l.trip.vehicle_label, trip_date: l.trip.trip_date, created_at: now,
    });
    await l.trip.update({ invoice_id: inv.id, bill_no: inv.invoice_no, billed_at: day(-5) }, { transaction: t });
  }
  // vendor side: two bills and one reconciliation
  const [v1, , v3] = f.vendors;
  await c.create("corporate_vendor_bills", { tenant_id: tid, vendor_id: v1.id, vendor_name: v1.name, bill_no: `DEMO-VB-${tag}1`, vendor_invoice_no: "SGT/26/118", period_from: ymd(day(-40)), period_to: ymd(day(-10)), trip_count: 4, amount: 6820, claimed_amount: 6820, amount_paid: 0, status: "invoiced", pay_type: "vendor", tds_section: "194C", tds_pct: 1, tds_amount: 68.2, ...ts });
  await c.create("corporate_vendor_bills", { tenant_id: tid, vendor_id: v3.id, vendor_name: v3.name, bill_no: `DEMO-VB-${tag}2`, period_from: ymd(day(-30)), period_to: ymd(day(-1)), trip_count: 2, amount: 3010, claimed_amount: 3010, amount_paid: 0, status: "draft", pay_type: "vendor", ...ts });
  await c.create("vendor_recons", { tenant_id: tid, code: `DEMO-R${tag}`, client_id: corp.id, client_name: corp.name, client_invoice_ref: inv.invoice_no, received: 0, vendor_name: v1.name, vendor_id: v1.id, due: 3640, paid: 3640, payout_ref: "DEMO-UTR-0001", status: "matched", resolved_at: now, ...ts });

  // government: one contract with three monthly cycles
  const dept = await c.create("customers", { tenant_id: tid, name: "Gujarat Water Board (Demo)", segment: "government", entity_type: "Government", city: "Gandhinagar", home_state: "Gujarat", phone: c.phone(), email: "nodal@gwb-demo.example.com", address: "Gandhinagar, India", status: 1 });
  const gc = await c.create("gov_contracts", { tenant_id: tid, gemc_no: `GEMC-DEMO-${tag}`, name: "Monthly hire: 2 SUVs with driver", customer_id: dept.id, vendor_id: v1.id, city: "Gandhinagar", vehicle_spec: "SUV", km_included: 2500, monthly_rate: 65000, billing_cycle: "monthly", cycle_day: 1, start_date: ymd(day(-120)), end_date: ymd(day(245)), status: "Running", term_years: 1, ...ts });
  for (let k = 3; k >= 1; k--) {
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1));
    const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k + 1, 0));
    const label = from.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    const cyc = await c.create("gov_cycles", { tenant_id: tid, contract_id: gc.id, period_from: from.toISOString().slice(0, 10), period_to: to.toISOString().slice(0, 10), month_label: label, cycle_day: 1, status: "invoiced", source: "manual" });
    const gross = 136500, it = 2600, gt = 2600, net = gross - it - gt;
    await c.create("gov_invoices", { tenant_id: tid, contract_id: gc.id, cycle_id: cyc.id, invoice_no: `GWB/DEMO/${tag}/${4 - k}`, invoice_date: ymd(new Date(to.getTime() + 864e5)), gross, it_tds: it, gst_tds: gt, other_ded: 0, net, received: k > 1 ? net : 0, received_on: k > 1 ? ymd(new Date(to.getTime() + 20 * 864e5)) : null, status: k > 1 ? "received" : "raised", source: "manual", source_ref: `demo-${tag}-${k}` });
  }
  // employee transport: a site, a shift, four employees, tomorrow's roster
  const site = await c.create("etms_sites", { tenant_id: tid, customer_id: corp.id, name: "Narmada Textiles, Naroda plant", code: `NT-${tag}`, address: "Naroda GIDC, Ahmedabad", lat: 23.0711, lng: 72.6633, geofence_radius_m: 300, timezone: "Asia/Kolkata", status: 1, ...ts });
  const shift = await c.create("etms_shifts", { tenant_id: tid, customer_id: corp.id, site_id: site.id, code: "GEN-0900", name: "General 09:00", direction: "login", login_time: "09:00:00", logout_time: "18:00:00", week_pattern: "MON-SAT", is_night: 0, status: 1, ...ts });
  const emps = [["Asha Parmar", "F"], ["Bhavin Modi", "M"], ["Chirag Patel", "M"], ["Dhara Joshi", "F"]];
  for (let i = 0; i < emps.length; i++) {
    const [name, gender] = emps[i];
    const e = await c.create("etms_employees", { tenant_id: tid, customer_id: corp.id, site_id: site.id, emp_code: `NT${tag}${i + 1}`, name, phone: c.phone(), gender, department: "Production", pickup_point: ["Bapunagar", "Nikol", "Odhav", "Krishnanagar"][i], active: 1, ...ts });
    await c.create("etms_rosters", { tenant_id: tid, customer_id: corp.id, site_id: site.id, employee_id: e.id, shift_id: shift.id, ride_date: ymd(day(1)), direction: "login", pickup_point: e.pickup_point, status: "planned", source: "manual", ...ts });
  }
  // self-drive rental: two of the fleet's cabs listed, two bookings
  const vt = f.vehs.slice(6, 8);
  for (let i = 0; i < vt.length; i++) {
    const v = vt[i];
    await c.create("rental_vehicle_config", { tenant_id: tid, vehicle_id: v.id, listed: 1, registration_type: "self_drive_rental", plate_category: "black_yellow", fuel_policy: "full_to_full", allowed_km_day: 250, deposit_default: 5000, min_age: 21 });
    await c.create("rental_rate_plans", { tenant_id: tid, name: `${v.brand_model} Standard`, vehicle_id: v.id, daily_rate: 2200 + i * 600, weekly_rate: (2200 + i * 600) * 6, monthly_rate: (2200 + i * 600) * 22, extra_km_rate: 12, extra_day_rate: 2000, km_allowance_day: 250, deposit: 5000, sac_code: "9973", gst_pct: 18, active: 1 });
    const u = await c.create("rider_users", { tenant_id: tid, name: ["Parth Desai", "Riya Shah"][i], phone: c.phone(), email: `renter${i + 1}.${tag}@demo.zeniafleets.local`, password_hash: bcrypt.hashSync(crypto.randomBytes(12).toString("hex"), 8) });
    const [status, start, days] = [["completed", -6, 2], ["confirmed", 4, 3]][i];
    const daily = 2200 + i * 600, subtotal = daily * days, tax = Math.round(subtotal * 0.18);
    const pickup = day(start), ret = new Date(pickup.getTime() + days * 864e5);
    const bk = await c.create("rental_bookings", { tenant_id: tid, booking_no: `DZ${tag}-${i + 1}`, customer_ref: u.id, vehicle_id: v.id, pickup_at: pickup, return_at: ret, actual_return_at: status === "completed" ? ret : null, km_included: days * 250, deposit_amount: 5000, source: "instant", status, subtotal, tax, total: subtotal + tax, advance_paid: 0 });
    await c.create("rental_booking_items", { tenant_id: tid, booking_id: bk.id, kind: "base", description: `Rental ${days} day(s)`, qty: days, rate: daily, amount: subtotal });
  }
}

const SEEDERS = { fleet_ops: seedFleet, corporate: seedCorporate, vehicle_rental: seedRental, zenia_demo: seedShowcase };

/**
 * Seed demo rows for the chosen workspaces into one tenant.
 * → { ok, batch: {id, workspaces, counts, created_at, created_by}|null, skipped: [{workspace, reason}] }
 */
async function seedDemo({ tenantId, workspaces, actor = "platform_admin", options = {} }) {
  const tid = Number(tenantId);
  const want = [...new Set((workspaces || []).filter(Boolean))];
  // fleet_ops first: the showcase builds on its rows
  const run = want.filter((w) => SEEDERS[w]).sort((a, b) => (a === "fleet_ops" ? -1 : b === "fleet_ops" ? 1 : a === "zenia_demo" ? 1 : b === "zenia_demo" ? -1 : 0));
  const skipped = want.filter((w) => !SEEDERS[w]).map((w) => ({ workspace: w, reason: NOT_YET[w] || `No demo data for "${w}"` }));
  if (!run.length) return { ok: true, batch: null, skipped };

  const tag = crypto.randomBytes(2).toString("hex").toUpperCase();
  const batch = await sequelize.transaction(async (transaction) => {
    const c = { ...recorder(transaction), transaction, phone: phoneAllocator() };
    for (const w of run) await SEEDERS[w](tid, tag, c, { actor, ...options });
    const counts = Object.fromEntries(Object.entries(c.rows).map(([m, ids]) => [m, ids.length]));
    return models.demo_batches.create({
      tenant_id: tid, workspaces: run, rows: c.rows, counts, created_by: actor, created_at: new Date(),
    }, { transaction });
  });
  forgetDemoCache(tid);
  return { ok: true, batch: publicBatch(batch), skipped };
}

const asObj = (v) => { if (typeof v === "string") { try { return JSON.parse(v); } catch { return null; } } return v; };

function publicBatch(b) {
  return { id: b.id, workspaces: asObj(b.workspaces) || [], counts: asObj(b.counts) || {}, created_at: b.created_at, created_by: b.created_by };
}

async function listBatches(tenantId) {
  const rows = await models.demo_batches.findAll({ where: { tenant_id: Number(tenantId) }, order: [["id", "DESC"]] });
  return rows.map(publicBatch);
}

/** ids recorded per model across every batch of a tenant: { model: Set(ids) } */
async function recordedIds(tenantId) {
  const out = {};
  const rows = await models.demo_batches.findAll({ where: { tenant_id: Number(tenantId) }, attributes: ["rows"] });
  for (const b of rows) for (const [m, ids] of Object.entries(asObj(b.rows) || {})) {
    out[m] = out[m] || new Set();
    for (const id of ids || []) out[m].add(Number(id));
  }
  return out;
}

// ── is this entity demo data? (notify.emit asks, per event) ─────────────────
// Entity types notify.emit is given, mapped to the model demo batches record.
const ENTITY_MODEL = {
  booking: "trip_bookings_offline", visitor: "trip_bookings_offline_visitor",
  corporate_trip: "corporate_trips", corporate_guest: "corporate_guests",
  customer: "customers", vendor: "vendors", driver: "drivers", vehicle: "fleet_vehicles",
  rider_user: "rider_users", rental_booking: "rental_bookings", rental_inquiry: "rental_inquiries",
};
const DEMO_TTL_MS = 60_000;
const demoCache = new Map(); // tenant id -> { at, ids: { model: Set(ids) } }
const forgetDemoCache = (tenantId) => demoCache.delete(Number(tenantId));

/** true when (type, id) is a row recorded in this tenant's demo batches. Never throws. */
async function isDemoEntity(tenantId, type, id) {
  const model = ENTITY_MODEL[type];
  const n = Number(id), tid = Number(tenantId);
  if (!model || !Number.isInteger(n) || !Number.isInteger(tid)) return false;
  let hit = demoCache.get(tid);
  if (!hit || Date.now() - hit.at > DEMO_TTL_MS) {
    let ids = {};
    try { ids = await recordedIds(tid); } catch { ids = {}; }
    hit = { at: Date.now(), ids };
    if (demoCache.size > 2000) demoCache.clear();
    demoCache.set(tid, hit);
  }
  return !!(hit.ids[model] && hit.ids[model].has(n));
}

// ── who still points at demo rows? (removal refuses while anything does) ────
// Explicit, because a column name alone is not enough to know what it points
// at (trip_bookings_offline.vehicle_id is a vehicle TYPE, not a cab).
// [table, column, demo model it points at, what the rows are, in words]
const REFERENCES = [
  ["booking_history", "trip_id", "trip_bookings_offline", "booking history entries"],
  ["corporate_trip_legs", "trip_id", "corporate_trips", "trip legs"],
  ["corporate_trip_payments", "corporate_trip_id", "corporate_trips", "trip payments"],
  ["corporate_invoice_lines", "trip_id", "corporate_trips", "invoice lines"],
  ["trip_slip_media", "trip_id", "corporate_trips", "duty slip photos"],
  ["trip_notifications", "trip_id", "corporate_trips", "trip messages"],
  ["client_messages", "trip_id", "corporate_trips", "client portal messages"],

  ["trip_bookings_offline", "assign_driver_id", "drivers", "bookings"],
  ["corporate_trips", "driver_id", "drivers", "corporate trips"],
  ["fleet_vehicles", "assigned_driver_id", "drivers", "vehicles"],
  ["driver_wallet_txns", "driver_id", "drivers", "driver wallet entries"],
  ["money_ledger", "driver_id", "drivers", "money ledger entries"],
  ["bank_payouts", "driver_id", "drivers", "bank payouts"],
  ["fin_expenses", "driver_id", "drivers", "expenses"],
  ["fin_journal_lines", "driver_id", "drivers", "journal lines"],
  ["corporate_invoice_lines", "driver_id", "drivers", "invoice lines"],
  ["gov_driver_enrolments", "driver_id", "drivers", "contract driver enrolments"],
  ["gov_vehicle_deployments", "driver_id", "drivers", "contract deployments"],
  ["gov_payment_lines", "driver_id", "drivers", "contract payment lines"],
  ["etms_trips", "driver_id", "drivers", "employee transport trips"],

  ["trip_bookings_offline", "assign_vehicle_id", "fleet_vehicles", "bookings"],
  ["drivers", "assigned_vehicle_id", "fleet_vehicles", "drivers"],
  ["fin_expenses", "vehicle_id", "fleet_vehicles", "expenses"],
  ["fin_journal_lines", "vehicle_id", "fleet_vehicles", "journal lines"],
  ["gov_vehicle_deployments", "vehicle_id", "fleet_vehicles", "contract deployments"],
  ["gov_payment_lines", "vehicle_id", "fleet_vehicles", "contract payment lines"],
  ["etms_trips", "vehicle_id", "fleet_vehicles", "employee transport trips"],
  ["rental_bookings", "vehicle_id", "fleet_vehicles", "rental bookings"],
  ["rental_vehicle_config", "vehicle_id", "fleet_vehicles", "rental vehicle settings"],
  ["rental_vehicle_state", "vehicle_id", "fleet_vehicles", "rental vehicle status rows"],
  ["rental_rate_plans", "vehicle_id", "fleet_vehicles", "rate plans"],
  ["rental_maintenance", "vehicle_id", "fleet_vehicles", "maintenance records"],
  ["rental_gps_devices", "vehicle_id", "fleet_vehicles", "GPS devices"],
  ["rental_vehicle_ownership", "vehicle_id", "fleet_vehicles", "ownership records"],
  ["rental_onboarding", "vehicle_id", "fleet_vehicles", "onboarding records"],
  ["rental_inspections", "vehicle_id", "fleet_vehicles", "inspections"],
  ["rental_fuel_txns", "vehicle_id", "fleet_vehicles", "fuel entries"],
  ["rental_challans", "vehicle_id", "fleet_vehicles", "challans"],
  ["rental_incidents", "vehicle_id", "fleet_vehicles", "incidents"],

  ["fleet_vehicles", "vendor_id", "vendors", "vehicles"],
  ["drivers", "vendor_id", "vendors", "drivers"],
  ["corporate_trips", "vendor_id", "vendors", "corporate trips"],
  ["money_ledger", "vendor_id", "vendors", "money ledger entries"],
  ["bank_payouts", "vendor_id", "vendors", "bank payouts"],
  ["corporate_vendor_bills", "vendor_id", "vendors", "vendor bills"],
  ["fin_expenses", "vendor_id", "vendors", "expenses"],
  ["fin_journal_lines", "vendor_id", "vendors", "journal lines"],
  ["vendor_recons", "vendor_id", "vendors", "vendor reconciliations"],
  ["rental_vehicle_ownership", "owner_id", "vendors", "ownership records"],
  ["rental_owner_settlements", "owner_id", "vendors", "owner settlements"],
  ["rental_wallet_ledger", "vendor_id", "vendors", "wallet entries"],
  ["rental_vendor_wallet", "vendor_id", "vendors", "vendor wallets"],

  ["customer_contacts", "customer_id", "customers", "customer contacts"],
  ["corporate_trips", "client_id", "customers", "corporate trips"],
  ["corporate_guests", "client_id", "customers", "guests"],
  ["corporate_invoices", "client_id", "customers", "invoices"],
  ["corporate_rate_cards", "client_id", "customers", "rate cards"],
  ["corporate_receipts", "client_id", "customers", "receipts"],
  ["client_users", "customer_id", "customers", "client portal users"],
  ["money_ledger", "customer_id", "customers", "money ledger entries"],
  ["zoho_invoices", "customer_id", "customers", "Zoho invoices"],
  ["crm_quotations", "client_id", "customers", "quotations"],

  ["corporate_trips", "guest_id", "corporate_guests", "corporate trips"],
  ["trip_bookings_offline", "visitor_id", "trip_bookings_offline_visitor", "bookings"],

  ["trip_bookings_offline", "rider_user_id", "rider_users", "bookings"],
  ["rental_bookings", "customer_ref", "rider_users", "rental bookings"],
  ["rental_customer_kyc", "customer_ref", "rider_users", "KYC records"],
  ["rental_inquiries", "customer_ref", "rider_users", "rental enquiries"],
  ["rider_addresses", "rider_id", "rider_users", "saved addresses"],

  ["rental_booking_items", "booking_id", "rental_bookings", "booking items"],
  ["rental_booking_addons", "booking_id", "rental_bookings", "booking add-ons"],
  ["rental_payments", "booking_id", "rental_bookings", "payments"],
  ["rental_deposits", "booking_id", "rental_bookings", "deposits"],
  ["rental_invoices", "booking_id", "rental_bookings", "invoices"],
  ["rental_agreements", "booking_id", "rental_bookings", "agreements"],
  ["rental_extensions", "booking_id", "rental_bookings", "extensions"],
  ["rental_damages", "booking_id", "rental_bookings", "damage records"],
  ["rental_km_logs", "booking_id", "rental_bookings", "km logs"],
  ["rental_settlements", "booking_id", "rental_bookings", "settlements"],
  ["rental_owner_settlements", "booking_id", "rental_bookings", "owner settlements"],
  ["rental_wallet_ledger", "booking_id", "rental_bookings", "wallet entries"],
  ["rental_inspections", "booking_id", "rental_bookings", "inspections"],
  ["rental_vehicle_conditions", "booking_id", "rental_bookings", "condition reports"],

  ["rental_quotes", "inquiry_id", "rental_inquiries", "quotes"],
];
// documents.owner_type -> the demo model the document belongs to
const DOCUMENT_OWNERS = {
  core_vehicle: "fleet_vehicles", rental_photo: "fleet_vehicles", core_driver: "drivers",
  core_vendor: "vendors", corporate_client: "customers", corporate_trip: "corporate_trips",
  rental_trip_photo: "rental_bookings", rental_customer_doc: "rider_users",
};
const TARGET_WORDS = {
  trip_bookings_offline: "bookings", corporate_trips: "corporate trips", drivers: "drivers",
  fleet_vehicles: "vehicles", vendors: "vendors", customers: "customers", corporate_guests: "guests",
  trip_bookings_offline_visitor: "enquiries", rider_users: "renters", rental_bookings: "rental bookings",
  rental_inquiries: "rental enquiries",
};

/**
 * Rows OUTSIDE the demo batches that point at demo rows.
 * → [{ table, column, target, count, text }] (empty when removal is safe)
 */
async function demoReferences(tenantId, ids, transaction = null) {
  const tid = Number(tenantId);
  const out = [];
  const has = (m, col) => !!(models[m] && models[m].rawAttributes && models[m].rawAttributes[col]);
  const countOutside = async (table, where) => {
    const own = ids[table] && ids[table].length ? ids[table] : null;
    if (has(table, "tenant_id")) where.tenant_id = tid;
    if (own) where.id = { [Op.notIn]: own };      // a demo row pointing at a demo row is fine
    try { return await models[table].count({ where, transaction }); } catch { return 0; }  // table absent here
  };
  for (const [table, col, target, what] of REFERENCES) {
    if (!ids[target] || !ids[target].length || !has(table, col)) continue;
    const n = await countOutside(table, { [col]: ids[target] });
    if (n) out.push({ table, column: col, target, count: n, text: `${what} on demo ${TARGET_WORDS[target] || target} (${n})` });
  }
  if (has("documents", "owner_type") && has("documents", "owner_id")) {
    for (const [ownerType, target] of Object.entries(DOCUMENT_OWNERS)) {
      if (!ids[target] || !ids[target].length) continue;
      const n = await countOutside("documents", { owner_type: ownerType, owner_id: ids[target] });
      if (n) out.push({ table: "documents", column: `owner_id (${ownerType})`, target, count: n, text: `uploaded documents on demo ${TARGET_WORDS[target] || target} (${n})` });
    }
  }
  return out;
}

/**
 * Remove every row recorded in this tenant's demo batches, then the batches.
 * Refuses (error.status 409, plain list in the message, error.references)
 * while rows outside the batches still point at demo rows.
 *
 * One transaction: the batches are read with a row lock (FOR UPDATE, so two
 * removals of the same tenant run one after the other), the reference check
 * runs inside it, and the deletes follow straight after. Only this tenant's
 * demo_batches rows are locked; the tables that might point at demo rows are
 * read without locks, because a shared lock there could hold up other tenants'
 * writes (tenant 1 included). The window for a new reference is now the few
 * milliseconds between the check and the deletes, not a whole request.
 * → { removed: { model: n }, batches: n }
 */
async function removeDemo(tenantId) {
  const tid = Number(tenantId);
  const removed = {};
  let count = 0;
  await sequelize.transaction(async (transaction) => {
    const batches = await models.demo_batches.findAll({ where: { tenant_id: tid }, transaction, lock: transaction.LOCK.UPDATE });
    count = batches.length;
    const ids = {};
    for (const b of batches) for (const [m, list] of Object.entries(asObj(b.rows) || {})) ids[m] = [...(ids[m] || []), ...(list || []).map(Number)];
    const refs = await demoReferences(tid, ids, transaction);
    if (refs.length) {
      const e = new Error(`Demo data was not removed because your own records still use it: ${refs.map((r) => r.text).join("; ")}. Remove or reassign those records first, then remove the demo data.`);
      e.status = 409;
      e.references = refs;
      throw e; // rolls the transaction back: nothing is deleted
    }
    const order = [...DELETE_ORDER, ...Object.keys(ids).filter((m) => !DELETE_ORDER.includes(m))];
    for (const m of order) {
      if (!ids[m] || !ids[m].length || !models[m]) continue;
      // tenant_id in the WHERE as a second lock: a recorded id can only ever
      // remove a row of the tenant it was recorded for
      removed[m] = await models[m].destroy({ where: { id: ids[m], tenant_id: tid }, transaction });
    }
    if (batches.length) await models.demo_batches.destroy({ where: { id: batches.map((b) => b.id), tenant_id: tid }, transaction });
  });
  forgetDemoCache(tid);
  return { removed, batches: count };
}

module.exports = {
  seedDemo, removeDemo, listBatches, recordedIds, isDemoEntity, forgetDemoCache, demoReferences,
  SUPPORTED, NOT_YET, SHOWCASE, DELETE_ORDER, ENTITY_MODEL,
};
