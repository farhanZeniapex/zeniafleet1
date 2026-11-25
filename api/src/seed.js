"use strict";
/**
 * Seed: rate card values copied from LIVE quotes (verified 2026-07-23), plus
 * demo fleet data so every admin screen has content on first boot.
 * Idempotent: wipes and re-inserts seed tables. Run: npm run seed
 */
require("./env");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { sequelize, models } = require("./db");
const billing = require("./services/billing");
const { ensureAll } = require("./schema-sync");

const ADMIN_EMAIL = "admin@pulpitcabs.local";
const ADMIN_PASSWORD = "FleetOps@2026";

function backupBeforeDestructiveSeed() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = process.env.SEED_BACKUP_DIR || path.join(__dirname, "..", "backups");
  const file = path.join(dir, `pre-seed-${stamp}.sql`);
  fs.mkdirSync(dir, { recursive: true });
  const args = [
    `--host=${process.env.DB_HOST || "127.0.0.1"}`,
    `--port=${process.env.DB_PORT || "3307"}`,
    `--user=${process.env.DB_USER || "fleetops"}`,
    `--password=${process.env.DB_PASS || "fleetops_local"}`,
    "--single-transaction", "--routines", "--triggers", process.env.DB_NAME || "pulpit_fleet_ops",
  ];
  let fd;
  try {
    fd = fs.openSync(file, "w");
    execFileSync("mysqldump", args, { stdio: ["ignore", fd, "inherit"] });
    console.log(`[seed] safety backup created: ${file}`);
  } catch (e) {
    try { if (fd != null) fs.closeSync(fd); } catch {}
    try { fs.unlinkSync(file); } catch {}
    throw new Error(`Safety backup failed; seed was NOT run. ${e.message}`);
  } finally {
    try { if (fd != null) fs.closeSync(fd); } catch {}
  }
}

async function main() {
  // This script DELETES every operational row before re-inserting demo data.
  // On a server that is a data-loss event, so it refuses to run unless the
  // caller says so explicitly.
  if (process.env.ALLOW_DESTRUCTIVE_SEED !== "yes") {
    console.error(
      "[seed] REFUSED: this wipes all operational data.\n" +
      "       A safety backup is required. If you really mean it: " +
      "ALLOW_DESTRUCTIVE_SEED=yes npm run seed"
    );
    process.exit(1);
  }

  // Never allow a destructive seed to run without a recoverable snapshot,
  // including on local/dev machines where NODE_ENV is commonly unset.
  backupBeforeDestructiveSeed();

  await sequelize.authenticate();

  // Phase A rename: corporate_clients → customers. Do it BEFORE sync, otherwise
  // sync would create an empty `customers` beside the populated old table and every
  // client_id FK in corporate/CRM/duty would point at nothing.
  const [[oldTbl]] = await sequelize.query(
    "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'corporate_clients'"
  );
  if (oldTbl.n > 0) {
    const [[newTbl]] = await sequelize.query(
      "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'customers'"
    );
    if (newTbl.n > 0) await sequelize.query("DROP TABLE customers"); // empty shell from a half-run sync
    await sequelize.query("RENAME TABLE corporate_clients TO customers");
    console.log("· migrated corporate_clients → customers (ids preserved)");
  }

  // Phase B: Government's private copies of master data are gone. Drop the old
  // tables before sync, otherwise `alter` leaves them behind holding a second,
  // silently diverging answer for the same vehicle / driver / department.
  for (const t of ["gov_vehicles", "gov_drivers", "gov_departments", "gov_vendors"]) {
    await sequelize.query(`DROP TABLE IF EXISTS \`${t}\``);
  }

  // Reconcile schema non-destructively: create missing tables, add missing
  // (nullable) columns, and leave every index alone. The old sync({alter:true})
  // re-asserted UNIQUE indexes under suffixed names (slug_10, email_2, ...) and
  // dropped migration-owned generated columns like fleet_vehicles.registration_norm,
  // collapsing its (tenant_id, registration_norm) guard to tenant_id alone.
  await ensureAll(sequelize, models);

  const M = models;
  // alter:true adds FK constraints, so wipe with FK checks off to avoid ordering pain.
  await sequelize.query("SET FOREIGN_KEY_CHECKS = 0");
  await M.gov_logbook_entries.destroy({ where: {} });
  await M.gov_bills.destroy({ where: {} });
  await M.gov_bank_guarantees.destroy({ where: {} });
  await M.gov_driver_enrolments.destroy({ where: {} });
  await M.gov_vehicle_deployments.destroy({ where: {} });
  await M.gov_contracts.destroy({ where: {} });
  await M.gov_tenders.destroy({ where: {} });
  await M.vendor_recons.destroy({ where: {} });
  await M.crm_calls_visits.destroy({ where: {} });
  await M.crm_quotation_lines.destroy({ where: {} });
  await M.crm_quotations.destroy({ where: {} });
  await M.crm_state_rates.destroy({ where: {} });
  await M.crm_lead_activities.destroy({ where: {} });
  await M.crm_leads.destroy({ where: {} });
  await M.corporate_invoices.destroy({ where: {} });
  await M.trip_notifications.destroy({ where: {} });
  await M.trip_slip_media.destroy({ where: {} });
  await M.corporate_rate_cards.destroy({ where: {} });
  await M.corporate_trips.destroy({ where: {} });
  await M.role_grants.destroy({ where: {} });
  await M.roles.destroy({ where: {} });
  await M.entitlements.destroy({ where: {} });
  await M.corporate_guests.destroy({ where: {} });
  await M.customer_contacts.destroy({ where: {} });
  await M.customers.destroy({ where: {} });
  await M.vendors.destroy({ where: {} });
  await M.booking_history.destroy({ where: {} });
  await M.trip_bookings_offline_payment_settlement.destroy({ where: {} });
  await M.trip_bookings_offline.destroy({ where: {} });
  await M.trip_bookings_offline_visitor.destroy({ where: {} });
  for (const name of [
    "website_local_trip_fare_ranges", "website_local_trip_fare",
    "website_rental_trip_fare_ranges", "website_rental_trip_fare",
    "website_outstation_trip_fare", "website_outstation_trip_fare_cities",
    "website_outstation_trip_fare_fixed_cities", "vehicle_types",
    "coupon_code", "faqs_website", "fleets", "drivers", "fleet_vehicles", "admin_users", "tenants",
  ]) {
    await M[name].destroy({ where: {} });
  }
  // keep tenant + admin IDs stable across reseeds so existing JWT sessions (tid=1)
  // keep working: otherwise a reseed silently empties every logged-in browser.
  await sequelize.query("ALTER TABLE tenants AUTO_INCREMENT = 1");
  await sequelize.query("ALTER TABLE admin_users AUTO_INCREMENT = 1");
  // Government tables too: otherwise every reseed shifts the ids and any
  // bookmarked /gov/contracts/:id or /gov/logbook/:id 404s.
  for (const t of [
    "gov_tenders", "gov_contracts", "gov_vehicle_deployments", "gov_driver_enrolments",
    "gov_logbook_entries", "gov_bills", "gov_bank_guarantees",
    // masters: a bookmarked /core/vendors/:id or customer detail must survive a reseed
    "vendors", "customers", "customer_contacts", "entitlements", "roles", "role_grants",
  ]) {
    await sequelize.query(`ALTER TABLE ${t} AUTO_INCREMENT = 1`);
  }
  await sequelize.query("SET FOREIGN_KEY_CHECKS = 1");

  // ---- tenants (companies) ----
  // Pulpit is the launch tenant with every workspace; a second empty tenant proves isolation.
  const ALL_WS = ["fleet_ops", "corporate", "corporate_live", "gov_contracts", "vehicle_rental", "enterprise_core"];
  const pulpit = await M.tenants.create({
    name: "Pulpit Mobility", slug: "pulpit", plan: "growth",
    workspaces: ALL_WS, cabs_limit: 50, cabs_used: 45, status: 1,
  });
  const demoCo = await M.tenants.create({
    name: "Skyline Cabs (Demo)", slug: "skyline", plan: "starter",
    workspaces: ["fleet_ops", "enterprise_core"], cabs_limit: 20, cabs_used: 3, status: 1,
  });
  const TID = pulpit.id;

  // ---- vehicle classes (fare_per_km/local_base_fare feed the fixed-city tier) ----
  const [hatch, sedan, suv] = await M.vehicle_types.bulkCreate([
    { name: "Hatch Back", seat_capacity: "4", fare_per_km: 11, gst: 5, advance_booking: 20, local_base_fare: 90, display_price_factor: 1, info: "Wagon R, Celerio or similar", status: 1 },
    { name: "Sedan", seat_capacity: "4", fare_per_km: 13, gst: 5, advance_booking: 20, local_base_fare: 90, display_price_factor: 1, info: "Dzire, Aura or similar", status: 1 },
    { name: "SUV", seat_capacity: "6", fare_per_km: 14, gst: 5, advance_booking: 20, local_base_fare: 90, display_price_factor: 1, info: "Ertiga, Marazzo or similar", status: 1 },
  ], { returning: true });

  // ---- outstation default rate card (matches live quotes exactly) ----
  await M.website_outstation_trip_fare.bulkCreate([
    { vehicle_type_id: hatch.id, per_km: 11, local_driver_allowances: 230, driver_allowances: 280, local_base_km_per_day: 200, base_km_per_day: 250, gst: 5, advance_booking: 20, description: "Hatchback outstation", short_description: "AC hatchback", position: 1, status: 1 },
    { vehicle_type_id: sedan.id, per_km: 13, local_driver_allowances: 300, driver_allowances: 300, local_base_km_per_day: 200, base_km_per_day: 300, gst: 5, advance_booking: 20, description: "Sedan outstation", short_description: "AC sedan", position: 2, status: 1 },
    { vehicle_type_id: suv.id, per_km: 14, local_driver_allowances: 300, driver_allowances: 300, local_base_km_per_day: 300, base_km_per_day: 300, gst: 5, advance_booking: 20, description: "SUV outstation", short_description: "AC SUV", position: 3, status: 1 },
  ]);

  // ---- outstation city-pair overrides (exact from→to, per-vehicle price): feeds Enterprise Core › Outstation Cities ----
  const vd = (h, s, u) => JSON.stringify([
    { vehicle_type: "Hatch Back", prices: String(h) },
    { vehicle_type: "Sedan", prices: String(s) },
    { vehicle_type: "SUV", prices: String(u) },
  ]);
  await M.website_outstation_trip_fare_cities.bulkCreate([
    { from_city: "Ahmedabad", to_city: "Udaipur", KM: 262, vehicles_details: vd(4990, 5790, 6490), status: 1 },
    { from_city: "Ahmedabad", to_city: "Mount Abu", KM: 225, vehicles_details: vd(4290, 4990, 5590), status: 1 },
    { from_city: "Ahmedabad", to_city: "Statue of Unity", KM: 200, vehicles_details: vd(3790, 4390, 4990), status: 1 },
    { from_city: "Ahmedabad", to_city: "Dwarka", KM: 445, vehicles_details: vd(8290, 9490, 10490), status: 1 },
    { from_city: "Ahmedabad", to_city: "Mumbai", KM: 530, vehicles_details: vd(9990, 11490, 12990), status: 1 },
    { from_city: "Surat", to_city: "Mumbai", KM: 285, vehicles_details: vd(5490, 6290, 6990), status: 1 },
    { from_city: "Vadodara", to_city: "Ahmedabad", KM: 112, vehicles_details: vd(2290, 2690, 2990), status: 1 },
    { from_city: "Rajkot", to_city: "Somnath", KM: 192, vehicles_details: vd(3690, 4290, 4790), status: 0 },
  ]);

  // ---- fixed cities (pickup OR drop in list → distance × fare_per_km + local_base_fare) ----
  await M.website_outstation_trip_fare_fixed_cities.bulkCreate([
    { city_name: "Ahmedabad", status: 1 },
    { city_name: "Gandhinagar", status: 1 },
    { city_name: "Vadodara", status: 1 },
    { city_name: "Surat", status: 1 },
    { city_name: "Rajkot", status: 0 },
  ]);

  // ---- local fare: base 90 + band per_km (15.366 km @18 => 366.59, matches live) ----
  const localHatch = await M.website_local_trip_fare.create({
    vehicle_type_id: hatch.id, base_fare: 90, gst: 5, advance_booking: 20, status: 1,
  });
  await M.website_local_trip_fare_ranges.bulkCreate([
    { website_local_trip_fare_id: localHatch.id, from_km_range: 0, to_km_range: 80, per_km: 18, fare_per_km: 18, status: 1 },
  ]);

  // ---- rental packages (8h Sedan 2299 matches live) ----
  const rentalSedan = await M.website_rental_trip_fare.create({
    vehicle_type_id: sedan.id, gst: 5, advance_booking: 20, status: 1,
  });
  await M.website_rental_trip_fare_ranges.bulkCreate([
    { website_rental_trip_fare_id: rentalSedan.id, hours: 4, km_included: 40, prices: 1499, status: 1 },
    { website_rental_trip_fare_id: rentalSedan.id, hours: 8, km_included: 80, prices: 2299, status: 1 },
    { website_rental_trip_fare_id: rentalSedan.id, hours: 12, km_included: 120, prices: 3199, status: 1 },
  ]);

  // ---- coupons ----
  await M.coupon_code.bulkCreate([
    { code: "PULPIT10", coupon_for: "OutStation", discount: 10, start_date: "2026-01-01", end_date: "2027-12-31", status: 1 },
    { code: "PULPIT20", coupon_for: "OutStation", discount: 20, start_date: "2026-01-01", end_date: "2027-12-31", status: 1 },
  ]);

  // ---- FAQs ----
  await M.faqs_website.bulkCreate([
    { question: "Are toll and state taxes included in the fare?", answer: "Tolls, parking and state taxes are payable as per actuals and are not included in the quoted fare.", position: 1, status: 1 },
    { question: "How much do I pay to confirm a booking?", answer: "You can pay 20% in advance to confirm, and the balance directly to the driver.", position: 2, status: 1 },
  ]);

  // ===== Enterprise Core MASTER: vendors → fleets → drivers → vehicles (one master, every workspace) =====
  // Vendor Master first, because drivers and vehicles carry vendor_id FKs into it.
  // These are the union of what used to be three separate identities: the free-text
  // `drivers.vendor` / `fleet_vehicles.vendor` labels and the Government `gov_vendors` table.
  const vendorRows = await M.vendors.bulkCreate([
    { tenant_id: TID, vendor_code: "VND-001", name: "Shivam Travels", phone: "+91 98240 11002", city: "Surat", state: "Gujarat", vendor_type: "cab_supplier", language: "Gujarati", pay_day: 7, gstin: "24AABFS1420K1Z9", bank_name: "HDFC Bank", bank_ifsc: "HDFC0001234", vendor_status: "active", status: 1 },
    { tenant_id: TID, vendor_code: "VND-002", name: "Krishna Cabs", phone: "+91 99250 44781", city: "Vadodara", state: "Gujarat", vendor_type: "cab_supplier", language: "Gujarati", pay_day: 10, gstin: "24AAGCK9921L1ZP", bank_name: "ICICI Bank", bank_ifsc: "ICIC0004412", vendor_status: "active", status: 1 },
    { tenant_id: TID, vendor_code: "VND-003", name: "Metro Fleet Services", phone: "+91 97140 32109", city: "Ahmedabad", state: "Gujarat", vendor_type: "cab_supplier", language: "Hindi", pay_day: 15, vendor_status: "active", status: 1 },
    // ---- previously gov_vendors: same supply base, now visible to every workspace ----
    { tenant_id: TID, vendor_code: "VND-004", name: "Shakti Travels", phone: "+91 98795 22014", city: "Ahmedabad", state: "Gujarat", vendor_type: "cab_supplier", language: "Gujarati", pay_day: 7, vendor_status: "active", status: 1 },
    { tenant_id: TID, vendor_code: "VND-005", name: "Om Sai Tours & Travels", phone: "+91 99789 41102", city: "Vadodara", state: "Gujarat", vendor_type: "cab_supplier", language: "Hindi", pay_day: 15, vendor_status: "active", status: 1 },
    { tenant_id: TID, vendor_code: "VND-006", name: "Raj Travels", phone: "+91 98240 87345", city: "Gandhinagar", state: "Gujarat", vendor_type: "driver_supplier", language: "English", pay_day: 5, vendor_status: "active", status: 1 },
    { tenant_id: TID, vendor_code: "VND-007", name: "Kutch Cabs", phone: "+91 94270 66018", city: "Bhuj", state: "Gujarat", vendor_type: "cab_supplier", language: "Gujarati", pay_day: 10, vendor_status: "active", status: 1 },
    { tenant_id: TID, vendor_code: "VND-008", name: "A-One Car Rentals", phone: "+91 90999 12480", city: "Ahmedabad", state: "Gujarat", vendor_type: "driver_supplier", language: "Hindi", pay_day: 20, vendor_status: "active", status: 1 },
    // ---- non-cab supply, so Procurement / Maintenance have a real vendor to point at ----
    { tenant_id: TID, vendor_code: "VND-009", name: "Bosch Service, Naroda", phone: "+91 79400 21100", city: "Ahmedabad", state: "Gujarat", vendor_type: "garage", language: "Gujarati", pay_day: 30, vendor_status: "active", status: 1 },
    { tenant_id: TID, vendor_code: "VND-010", name: "MRF Tyres, Ahmedabad", phone: "+91 79400 55220", city: "Ahmedabad", state: "Gujarat", vendor_type: "parts", language: "Hindi", pay_day: 30, vendor_status: "active", status: 1 },
    // carried a reconciliation balance but existed only as a string in vendor_recons
    { tenant_id: TID, vendor_code: "VND-011", name: "City Cabs Vendor", phone: "+91 96870 44125", city: "Ahmedabad", state: "Gujarat", vendor_type: "cab_supplier", language: "Gujarati", pay_day: 25, vendor_status: "on_hold", status: 1 },
  ], { returning: true });
  const vendorByName = Object.fromEntries(vendorRows.map((v) => [v.name, v.id]));

  const [fl1, fl2, fl3, fl4] = await M.fleets.bulkCreate([
    { tenant_id: TID, fleet_code: "FL-01", name: "Ahmedabad Central Hub", city: "Ahmedabad", manager: "Rakesh Menon", ownership: "in_house", status: "active" },
    { tenant_id: TID, fleet_code: "FL-02", name: "Gandhinagar Hub", city: "Gandhinagar", manager: "Sunita Rao", ownership: "in_house", status: "active" },
    { tenant_id: TID, fleet_code: "FL-03", name: "Surat Vendor Pool", city: "Surat", manager: "Nilesh Shah", ownership: "vendor", status: "active" },
    { tenant_id: TID, fleet_code: "FL-04", name: "Vadodara Vendor Pool", city: "Vadodara", manager: "Alok Nair", ownership: "vendor", status: "active" },
  ], { returning: true });

  const mkDrv = (o) => ({ tenant_id: TID, home_state: "Gujarat", vendor: "In-house", driver_status: "active", availability: "available", status: 1, ...o });
  const [dRamesh, dImran, dVikram, dAlok, dSunil, dMahesh, dFiroz, dDeepak] = await M.drivers.bulkCreate([
    mkDrv({ driver_code: "DRV-01", name: "Ramesh Patel", phone_number: "+91 98250 41122", licence_number: "GJ0120180001234", dl_expiry: "2027-03-14", psv_badge: "PSV-AH-2201", psv_expiry: "2026-09-30", home_city: "Ahmedabad", fleet_id: fl1.id }),
    mkDrv({ driver_code: "DRV-02", name: "Imran Shaikh", phone_number: "+91 90999 12045", licence_number: "GJ0220190054321", dl_expiry: "2026-08-02", psv_badge: "PSV-AH-2118", psv_expiry: "2027-02-01", home_city: "Ahmedabad", fleet_id: fl1.id }),
    mkDrv({ driver_code: "DRV-03", name: "Vikram Singh", phone_number: "+91 98795 33001", licence_number: "GJ0320170011111", dl_expiry: "2026-07-20", psv_badge: "PSV-AH-1990", psv_expiry: "2026-07-10", home_city: "Ahmedabad", driver_status: "blocked", availability: "inactive" }),
    mkDrv({ driver_code: "DRV-04", name: "Alok Nair", phone_number: "+91 97250 88123", licence_number: "GJ0420160022222", dl_expiry: "2028-01-11", vendor: "Krishna Cabs", home_city: "Vadodara", fleet_id: fl4.id }),
    mkDrv({ driver_code: "DRV-05", name: "Sunil Yadav", phone_number: "+91 99048 77310", licence_number: "GJ0520150033333", dl_expiry: "2027-11-05", vendor: "Shivam Travels", home_city: "Surat", fleet_id: fl3.id }),
    mkDrv({ driver_code: "DRV-06", name: "Mahesh Solanki", phone_number: "+91 90160 55420", licence_number: "GJ1820180044444", dl_expiry: "2029-04-22", home_city: "Gandhinagar", fleet_id: fl2.id }),
    mkDrv({ driver_code: "DRV-07", name: "Firoz Khan", phone_number: "+91 98240 66550", licence_number: "GJ0120170055555", dl_expiry: "2027-06-30", home_city: "Ahmedabad", fleet_id: fl1.id }),
    mkDrv({ driver_code: "DRV-08", name: "Deepak Rao", phone_number: "+91 97270 41200", licence_number: "GJ0120160066666", dl_expiry: "2027-09-08", vendor: "Krishna Cabs", home_city: "Rajkot", driver_status: "on_leave", availability: "inactive" }),
  ], { returning: true });

  const mkVeh = (o) => ({ tenant_id: TID, ownership: "owned", veh_status: "active", availability: "available", status: 1, ...o });
  const [vAB, vCD, vEF, vGH, vIJ, vKL, vMN, vOP] = await M.fleet_vehicles.bulkCreate([
    mkVeh({ registration_number: "GJ01AB1234", vehicle_class: "Sedan", brand_model: "Maruti Swift Dzire", vehicle_type_id: sedan.id, fuel_type: "Petrol", home_city: "Ahmedabad", fleet_id: fl1.id, assigned_driver_id: dRamesh.id, rc_expiry: "2030-05-01", insurance_expiry: "2026-08-20", puc_expiry: "2026-07-25", permit_expiry: "2027-03-31", fitness_expiry: "2028-05-01" }),
    mkVeh({ registration_number: "GJ01CD5678", vehicle_class: "SUV", brand_model: "Toyota Innova Crysta", vehicle_type_id: suv.id, fuel_type: "Diesel", home_city: "Ahmedabad", fleet_id: fl1.id, assigned_driver_id: dImran.id, rc_expiry: "2029-02-01", insurance_expiry: "2027-01-15", puc_expiry: "2026-10-10", permit_expiry: "2027-06-01", fitness_expiry: "2028-02-01" }),
    mkVeh({ registration_number: "GJ05EF9012", vehicle_class: "Sedan", brand_model: "Toyota Etios", vehicle_type_id: sedan.id, ownership: "vendor", vendor: "Shivam Travels", fuel_type: "Diesel", home_city: "Surat", fleet_id: fl3.id, assigned_driver_id: dSunil.id, rc_expiry: "2029-06-01", insurance_expiry: "2026-07-18", puc_expiry: "2026-09-01", permit_expiry: "2027-01-01", fitness_expiry: "2027-12-01" }),
    mkVeh({ registration_number: "GJ06GH3456", vehicle_class: "SUV", brand_model: "Maruti Ertiga", vehicle_type_id: suv.id, ownership: "vendor", vendor: "Krishna Cabs", fuel_type: "CNG", home_city: "Vadodara", fleet_id: fl4.id, assigned_driver_id: dAlok.id, rc_expiry: "2029-09-01", insurance_expiry: "2027-03-01", puc_expiry: "2026-12-01", permit_expiry: "2027-08-01", fitness_expiry: "2028-03-01" }),
    mkVeh({ registration_number: "GJ18IJ7788", vehicle_class: "Hatchback", brand_model: "Maruti WagonR", vehicle_type_id: hatch.id, fuel_type: "CNG", home_city: "Gandhinagar", fleet_id: fl2.id, veh_status: "maintenance", availability: "maintenance", rc_expiry: "2028-11-01", insurance_expiry: "2026-11-10", puc_expiry: "2026-08-15", permit_expiry: "2027-05-01", fitness_expiry: "2027-10-01" }),
    mkVeh({ registration_number: "GJ01KL2233", vehicle_class: "Innova", brand_model: "Toyota Innova Crysta", vehicle_type_id: suv.id, fuel_type: "Diesel", home_city: "Ahmedabad", fleet_id: fl1.id, assigned_driver_id: dFiroz.id, rc_expiry: "2030-01-01", insurance_expiry: "2027-05-01", puc_expiry: "2026-11-20", permit_expiry: "2027-09-01", fitness_expiry: "2028-06-01" }),
    mkVeh({ registration_number: "GJ03MN4455", vehicle_class: "Sedan", brand_model: "Honda Amaze", vehicle_type_id: sedan.id, ownership: "vendor", vendor: "Krishna Cabs", fuel_type: "Petrol", home_city: "Vadodara", fleet_id: fl4.id, rc_expiry: "2029-04-01", insurance_expiry: "2027-02-10", puc_expiry: "2026-12-05", permit_expiry: "2027-07-01", fitness_expiry: "2028-01-15" }),
    mkVeh({ registration_number: "GJ05OP6677", vehicle_class: "SUV", brand_model: "Mahindra Marazzo", vehicle_type_id: suv.id, ownership: "vendor", vendor: "Shivam Travels", fuel_type: "Diesel", home_city: "Surat", fleet_id: fl3.id, veh_status: "retired", availability: "inactive", status: 0, rc_expiry: "2027-08-01", insurance_expiry: "2026-07-31", puc_expiry: "2026-08-20", permit_expiry: "2026-12-01", fitness_expiry: "2027-06-01" }),
  ], { returning: true });

  // Point the free-text vendor labels at the Vendor Master. "In-house" is not a vendor:
  // it stays vendor_id null, which is what `ownership: owned` means.
  for (const [name, id] of Object.entries(vendorByName)) {
    await M.drivers.update({ vendor_id: id }, { where: { tenant_id: TID, vendor: name } });
    await M.fleet_vehicles.update({ vendor_id: id }, { where: { tenant_id: TID, vendor: name } });
  }

  // seating capacity: Government contracts and Vehicle Rental both need it, so it is a master field
  const SEATS = { Hatchback: 4, Sedan: 4, SUV: 6, Innova: 7, "Tempo Traveller": 12 };
  for (const [cls, seats] of Object.entries(SEATS)) {
    await M.fleet_vehicles.update({ seats }, { where: { tenant_id: TID, vehicle_class: cls } });
  }

  // back-link drivers → assigned vehicle + label (feeds the Corporate assign picker + duty slip)
  const link = async (drv, veh) => drv.update({ assigned_vehicle_id: veh.id, vehicle_label: `${veh.registration_number} · ${veh.brand_model}` });
  await link(dRamesh, vAB); await link(dImran, vCD); await link(dSunil, vEF); await link(dAlok, vGH); await link(dFiroz, vKL);

  // aliases so the Corporate seed below references the SAME master drivers (one master)
  const d1 = dImran, d2 = dFiroz, d3 = dAlok;

  // ---- demo data in the LIVE shape: visitors (enquiries) + trip_bookings_offline ----
  const mk = (over) => ({
    tenant_id: TID,
    trip_type: 3, phone_number: "9998887770", booked_date: "2026-08-01", booked_time: "09:00:00",
    pickup_address: "Delhi, India", drop_address: "Agra, Uttar Pradesh, India",
    pickup_city: "Delhi", drop_city: "Agra", KM: 231.673, is_round_trip: 0,
    ip_address: "127.0.0.1", status: 1, ...over, // visitor.status = contact status (1 pending / 2 contacted)
  });
  await M.trip_bookings_offline_visitor.create(mk({ web_trip_unique_id: "DEMOenquiry1", estimate_fare_link: "cab/DEMOenquiry1" }));
  const v2 = await M.trip_bookings_offline_visitor.create(mk({
    web_trip_unique_id: "DEMObooked01", estimate_fare_link: "cab/DEMObooked01",
    first_name: "Hitesh", last_name: "Mudhra", email: "hitesh@example.com",
    vehicle_id: hatch.id, estimate_fare: 2778.4, GST: 5, GSTCalculate: 138.92,
    grand_total: 2917.32, advance_booking: 20, advance_booking_amount: 583.46,
    payment_status: "PENDING", status: 2, reason: "Asked to call after 6pm",
    pickup_address: "Ahmedabad, Gujarat, India", drop_address: "Delhi, India",
    pickup_city: "Ahmedabad", drop_city: "Delhi", KM: 947.2,
  }));
  const v3 = await M.trip_bookings_offline_visitor.create(mk({
    web_trip_unique_id: "DEMOassign01", estimate_fare_link: "cab/DEMOassign01",
    first_name: "Anita", last_name: "Sharma", email: "anita@example.com",
    vehicle_id: sedan.id, estimate_fare: 3311.75, GST: 5, GSTCalculate: 165.59,
    grand_total: 3477.34, advance_booking: 20, advance_booking_amount: 695.47,
    payment_status: "PAID", razorpay_order_id: "order_DEMO001", status: 2,
  }));

  // paid visitor -> confirmed booking (what the live webhook / is_sent=2 produces)
  const booking = await M.trip_bookings_offline.create({
    tenant_id: TID,
    order_id: "ORDDEMO0001",
    visitor_id: v3.id,
    trip_type: 3, is_round_trip: 0,
    first_name: "Anita", last_name: "Sharma", email: "anita@example.com",
    phone_number: "9998887770",
    booked_date: "2026-08-01", booked_time: "09:00:00",
    pickup_address: "Delhi, India", drop_address: "Agra, Uttar Pradesh, India",
    KM: 231.673, vehicle_id: sedan.id,
    grand_total: 3477.34, GST: 5, GSTCalculate: 165.59,
    advance_booking: 20, advance_booking_amount: 695.47,
    payment_amount: 695.47, payment_status: "PAID", status: 1,
  });
  await M.trip_bookings_offline_payment_settlement.create({
    tenant_id: TID, trip_bookings_offline_id: booking.id, payment_mode: "Online", amount: 695.47,
    paymemt_response: JSON.stringify({ demo: true, order_id: "order_DEMO001" }),
  });
  await M.booking_history.create({
    tenant_id: TID, trip_id: booking.id, message: "Demo booking created by seed (advance ₹695.47 online)", login_user: "seed", type: 1,
  });

  // ---- demo volume so the dashboard panels have content ----
  // These are REAL rows with REAL timestamps/cities/IPs; every dashboard number
  // is a genuine count/sum over them. Not fabricated aggregates.
  const DAY = 86400000;
  const nowMs = Date.now();
  const cities = [
    { city: "Ahmedabad", addr: "Ahmedabad, Gujarat, India", drop: "Mumbai, Maharashtra, India" },
    { city: "Surat", addr: "Surat, Gujarat, India", drop: "Ahmedabad, Gujarat, India" },
    { city: "Mumbai", addr: "Mumbai, Maharashtra, India", drop: "Pune, Maharashtra, India" },
    { city: "Vadodara", addr: "Vadodara, Gujarat, India", drop: "Ahmedabad, Gujarat, India" },
    { city: "Delhi", addr: "Delhi, India", drop: "Jaipur, Rajasthan, India" },
    { city: "Pune", addr: "Pune, Maharashtra, India", drop: "Mumbai, Maharashtra, India" },
  ];
  const sources = ["Website", "Website", "Website", "WhatsApp", "Phone", "Manual", "Referral"];
  const vehIds = [hatch.id, sedan.id, suv.id];
  const fares = [2917.32, 3477.34, 4725.0, 5645.65, 3009.5, 4200];
  const firstNames = ["Rahul", "Priya", "Amit", "Sneha", "Vikram", "Neha", "Karan", "Pooja", "Rohit", "Divya"];
  const lastNames = ["Shah", "Patel", "Mehta", "Joshi", "Desai", "Nair", "Rao", "Gupta", "Iyer", "Reddy"];

  const bookingRows = [];
  for (let i = 0; i < 40; i++) {
    const c = cities[i % cities.length];
    const daysAgo = i % 12; // spread across the last 12 days for the bar chart
    const created = new Date(nowMs - daysAgo * DAY - (i % 5) * 3600_000);
    const total = fares[i % fares.length];
    const st = [1, 2, 3, 3, 2, 1, 4][i % 7]; // mix of unassigned/assigned/completed/cancelled
    const paid = st === 3 ? total : Math.round(total * 0.2 * 100) / 100; // completed fully paid, else advance
    bookingRows.push({
      tenant_id: TID,
      order_id: "ORD" + (nowMs - i * 1000),
      trip_type: 3, is_round_trip: 0,
      first_name: firstNames[i % firstNames.length], last_name: lastNames[i % lastNames.length],
      phone_number: "90" + String(11111100 + i),
      booked_date: new Date(nowMs + (i % 7) * DAY).toISOString().slice(0, 10), booked_time: "09:00:00",
      pickup_address: c.addr, drop_address: c.drop, pickup_city: c.city, drop_city: c.drop.split(",")[0],
      KM: 200 + (i % 8) * 40, vehicle_id: vehIds[i % 3],
      // GST is 5% of the SUBTOTAL, not of the grand total: the grand total
      // already contains it. Seeding it the other way put rows on the demo
      // dashboard whose line items could not add up, which the booking
      // breakdown then correctly (and confusingly) reported as a defect.
      grand_total: total, GST: 5, GSTCalculate: Math.round((total - total / 1.05) * 100) / 100,
      advance_booking: 20, advance_booking_amount: Math.round(total * 0.2 * 100) / 100,
      payment_amount: paid, payment_status: "PAID",
      source: sources[i % sources.length], status: st,
      created_at: created, updated_at: created,
    });
  }
  const createdBookings = await M.trip_bookings_offline.bulkCreate(bookingRows, { returning: true });
  // settlements today for a few so "Revenue · Today" is non-zero and real
  const settleRows = [];
  createdBookings.forEach((bk, i) => {
    settleRows.push({
      tenant_id: TID,
      trip_bookings_offline_id: bk.id, payment_mode: bk.source === "Website" ? "Online" : "Cash",
      amount: bk.payment_amount, created_at: bk.created_at, updated_at: bk.created_at,
    });
  });
  await M.trip_bookings_offline_payment_settlement.bulkCreate(settleRows);

  // returning visitors: one IP with many repeat enquiries (real "same IP" panel)
  const repeatVisitor = { ip: "103.44.12.87", name: ["Nikhil", "Shah"], phone: "9726344569", city: "Ahmedabad" };
  const visitorRows = [];
  for (let i = 0; i < 14; i++) {
    visitorRows.push({
      tenant_id: TID,
      trip_type: 3, is_round_trip: 0,
      first_name: repeatVisitor.name[0], last_name: repeatVisitor.name[1],
      phone_number: repeatVisitor.phone,
      pickup_address: "Ahmedabad, Gujarat, India", drop_address: "Mumbai, Maharashtra, India",
      pickup_city: "Ahmedabad", drop_city: "Mumbai", KM: 530,
      ip_address: repeatVisitor.ip, grand_total: 5645.65,
      payment_status: i < 2 ? "PAID" : null, // 2 of 14 converted
      status: 1, booked_date: "2026-08-05", booked_time: "09:00:00",
      created_at: new Date(nowMs - i * 3600_000), updated_at: new Date(nowMs - i * 3600_000),
      web_trip_unique_id: "RV" + i + "z" + (nowMs % 100000),
    });
  }
  // a few more distinct returning IPs
  for (let ipn = 0; ipn < 4; ipn++) {
    const ip = `49.36.${20 + ipn}.${100 + ipn}`;
    const visits = 2 + ipn;
    for (let i = 0; i < visits; i++) {
      const c = cities[(ipn + i) % cities.length];
      visitorRows.push({
        tenant_id: TID,
        trip_type: 3, is_round_trip: 0,
        first_name: firstNames[(ipn + 3) % firstNames.length], last_name: lastNames[(ipn + 4) % lastNames.length],
        phone_number: "98" + String(22222200 + ipn * 10 + i),
        pickup_address: c.addr, drop_address: c.drop, pickup_city: c.city, drop_city: c.drop.split(",")[0], KM: 300,
        ip_address: ip, grand_total: fares[(ipn + i) % fares.length],
        payment_status: i === 0 && ipn % 2 === 0 ? "PAID" : null,
        status: 1, booked_date: "2026-08-06", booked_time: "10:00:00",
        created_at: new Date(nowMs - (ipn * DAY + i * 1800_000)), updated_at: new Date(nowMs - ipn * DAY),
        web_trip_unique_id: "RB" + ipn + "x" + i,
      });
    }
  }
  await M.trip_bookings_offline_visitor.bulkCreate(visitorRows);

  // ---- Corporate workspace demo data (design "Clients & Contracts") ----
  // PIL = signed contract (rate card live, 11 states). DevX & Neddle are live
  // clients whose contracts aren't ingested yet: they bill MANUALLY until a work
  // order + rate card are attached. PIL rates are never copied across clients.
  const [pil, devx, neddle] = await M.customers.bulkCreate([
    { tenant_id: TID, name: "Patel Infrastructure Limited", entity_type: "Public Ltd",
      gstin: "24AAMCP0448G1ZH", pan: "AAMCP0448G", address: "Palanpur, Gujarat", home_state: "Gujarat",
      service_types: ["Airport transfer", "Local duty", "Outstation", "Employee pickup & drop"],
      billing_cycle: "fortnightly", credit_days: 30, dispute_window_days: 7,
      travel_desk_name: "Jignesh Patel", travel_desk_role: "Travel Desk", travel_desk_phone: "+91 80520 80503",
      has_rate_card: 1, contract_status: "live", work_order_no: "PIL/HO/PULPIT/WO/1028/2026",
      contract_start: "2026-06-17", contract_end: "2027-06-16", rate_card_states: 11, rate_card_effective: "2026-04-01",
      docs: [{ kind: "service_agreement", name: "PIL-service-agreement.pdf" }, { kind: "work_order", name: "PIL-WO-1028.pdf" }, { kind: "gst", name: "PIL-GST-certificate.pdf" }, { kind: "pan", name: "PIL-PAN.pdf" }],
      account_code: "pil", segment: "corporate", cost_centres: ["ENG", "SAL", "FIN", "OPS", "ADMIN"], contract_ref: "CORP-2026-014", status: 1 },
    { tenant_id: TID, name: "DevX Ventures Pvt Ltd", entity_type: "Pvt Ltd",
      gstin: null, pan: null, address: "Ahmedabad, Gujarat", home_state: "Gujarat",
      service_types: ["Airport transfer", "Local duty"],
      billing_cycle: "monthly", credit_days: 30, dispute_window_days: 7,
      travel_desk_name: "DevX Travel Desk", travel_desk_role: "Travel Desk", travel_desk_phone: "+91 79000 11121",
      has_rate_card: 0, contract_status: "pending", rate_card_states: 0,
      account_code: "devx", segment: "corporate", cost_centres: ["ENG", "G&A"], contract_ref: "CORP-2026-019", status: 1 },
    { tenant_id: TID, name: "Neddle Technologies LLP", entity_type: "LLP",
      gstin: null, pan: null, address: "Mumbai, Maharashtra", home_state: "Maharashtra",
      service_types: ["Local duty", "Rental packages", "Ambulatory · NEMT"],
      billing_cycle: "monthly", credit_days: 30, dispute_window_days: 7,
      travel_desk_name: "Neddle Travel Desk", travel_desk_role: "Travel Desk", travel_desk_phone: "+91 22000 33410",
      has_rate_card: 0, contract_status: "pending", rate_card_states: 0,
      account_code: "neddle", segment: "corporate", cost_centres: ["RETAIL", "WH"], contract_ref: "CORP-2026-021", status: 1 },
    // Government departments are created ONCE, in the Government section below:
    // they are customers with segment="government", not a separate registry.
  ], { returning: true });

  // ---- RETAIL segment of the Customer Master ----
  // Before Phase A a repeat rider was a brand-new row in trip_bookings_offline_visitor
  // every single time, so "how many customers do we have?" had no answer. Collapse the
  // website enquiries by phone: one person, one master row, trip count derived.
  const visitors = await M.trip_bookings_offline_visitor.findAll({ where: { tenant_id: TID } });
  const byPhone = new Map();
  for (const v of visitors) {
    const phone = (v.phone_number || "").trim();
    if (!phone) continue;
    const name = [v.first_name, v.last_name].filter(Boolean).join(" ").trim();
    const prev = byPhone.get(phone);
    // keep the fullest name and the first email/city we have seen for this phone
    byPhone.set(phone, {
      name: name.length > (prev?.name || "").length ? name : (prev?.name || "Retail rider"),
      phone,
      email: prev?.email || v.email || null,
      city: prev?.city || v.pickup_city || null,
    });
  }
  const retailRows = [...byPhone.values()].map((r, i) => ({
    tenant_id: TID, name: r.name || "Retail rider", phone: r.phone, email: r.email, city: r.city,
    segment: "retail", account_code: `RTL-${String(i + 1).padStart(3, "0")}`,
    billing_cycle: "per_trip", credit_days: 0, contract_status: "pending", status: 1,
  }));
  if (retailRows.length) await M.customers.bulkCreate(retailRows);

  // ---- contacts: the travel desk / GeM nodal officer, out of the parent row ----
  const allCustomers = await M.customers.findAll({ where: { tenant_id: TID } });
  const contactRows = [];
  for (const c of allCustomers) {
    if (c.travel_desk_name) {
      contactRows.push({ tenant_id: TID, customer_id: c.id, name: c.travel_desk_name,
        designation: c.travel_desk_role || "Travel Desk", phone: c.travel_desk_phone,
        role: "travel_desk", is_primary: 1, status: 1 });
    }
  }
  if (contactRows.length) await M.customer_contacts.bulkCreate(contactRows);

  // ---- PIL contracted rate card: 11 states × {airport, rental, outstation} × 3 classes ----
  // Gujarat (home) uses the design's exact numbers; other states scale flat slabs by a
  // regional multiplier (rounded to ₹50) and carry inter-state levy at actuals.
  const RC_STATES = [
    { state: "Gujarat", code: "GJ", region: "Home state · base", mult: 1.0, home: 1, levy: "No border levy" },
    { state: "Maharashtra", code: "MH", region: "Mumbai · Pune · Nagpur", mult: 1.12, home: 0, levy: "Inter-state levy at actuals" },
    { state: "Karnataka", code: "KA", region: "Bengaluru metro", mult: 1.15, home: 0, levy: "Inter-state levy at actuals" },
    { state: "Delhi NCR", code: "DL", region: "Delhi · Gurugram · Noida", mult: 1.20, home: 0, levy: "Inter-state levy at actuals" },
    { state: "Hyderabad", code: "TG", region: "Telangana ops", mult: 1.10, home: 0, levy: "Inter-state levy at actuals" },
    { state: "Orissa", code: "OD", region: "Bhubaneswar · Cuttack", mult: 0.95, home: 0, levy: "Inter-state levy at actuals" },
    { state: "Punjab", code: "PB", region: "Chandigarh · Ludhiana", mult: 1.05, home: 0, levy: "Inter-state levy at actuals" },
    { state: "Tamil Nadu", code: "TN", region: "Chennai · Coimbatore", mult: 1.08, home: 0, levy: "Inter-state levy at actuals" },
    { state: "Rajasthan", code: "RJ", region: "Jaipur · Udaipur", mult: 1.02, home: 0, levy: "Inter-state levy at actuals" },
    { state: "Madhya Pradesh", code: "MP", region: "Indore · Bhopal", mult: 0.95, home: 0, levy: "Inter-state levy at actuals" },
    { state: "Uttar Pradesh", code: "UP", region: "Lucknow · Kanpur", mult: 1.0, home: 0, levy: "Inter-state levy at actuals" },
  ];
  const RC_BASE = {
    airport: {
      Sedan: { ex: "Dzire · Etios", slab1: 1200, slab2: 1400, slab3: 1600, extra_km: 14 },
      SUV: { ex: "Ertiga · Marazzo", slab1: 2000, slab2: 2500, slab3: 3000, extra_km: 16 },
      "Innova Crysta": { ex: "Innova · Crysta", slab1: 2500, slab2: 3000, slab3: 3500, extra_km: 22 },
    },
    rental: {
      Sedan: { ex: "Dzire · Etios", slab1: 2800, slab2: 4000, extra_km: 14, extra_hr: 250 },
      SUV: { ex: "Ertiga · Marazzo", slab1: 3500, slab2: 5000, extra_km: 15, extra_hr: 250 },
      "Innova Crysta": { ex: "Innova · Crysta", slab1: 4000, slab2: 5500, extra_km: 24, extra_hr: 300 },
    },
    outstation: {
      Sedan: { ex: "Dzire · Etios", extra_km: 14, min_km_day: 250, driver_allow: 300, night_charge: 300 },
      SUV: { ex: "Ertiga · Marazzo", extra_km: 16, min_km_day: 250, driver_allow: 400, night_charge: 300 },
      "Innova Crysta": { ex: "Innova · Crysta", extra_km: 22, min_km_day: 250, driver_allow: 500, night_charge: 300 },
    },
  };
  const r50 = (n) => Math.round((n) / 50) * 50;
  const rcRows = [];
  for (const st of RC_STATES) {
    for (const cls of ["Sedan", "SUV", "Innova Crysta"]) {
      const a = RC_BASE.airport[cls], r = RC_BASE.rental[cls], o = RC_BASE.outstation[cls];
      const common = { tenant_id: TID, client_id: pil.id, state: st.state, state_code: st.code, region_label: st.region, is_home_state: st.home, border_levy: st.levy, vehicle_class: cls, effective_from: "2026-04-01" };
      rcRows.push({ ...common, service: "airport", vehicle_examples: a.ex, slab1: r50(a.slab1 * st.mult), slab2: r50(a.slab2 * st.mult), slab3: r50(a.slab3 * st.mult), extra_km: a.extra_km });
      rcRows.push({ ...common, service: "rental", vehicle_examples: r.ex, slab1: r50(r.slab1 * st.mult), slab2: r50(r.slab2 * st.mult), extra_km: r.extra_km, extra_hr: r.extra_hr });
      rcRows.push({ ...common, service: "outstation", vehicle_examples: o.ex, extra_km: o.extra_km, min_km_day: o.min_km_day, driver_allow: o.driver_allow, night_charge: o.night_charge });
    }
  }
  await M.corporate_rate_cards.bulkCreate(rcRows);
  const pilCells = rcRows.filter((r) => r.client_id === pil.id);

  const guestRows = [
    { client: pil, name: "Rakesh Menon", phone: "+91 98240 55127", email: "rakeshmenon@patelinfra.com" },
    { client: pil, name: "Arjun Mehta", phone: "+91 98251 00001", email: "arjun.mehta@patelinfra.com" },
    { client: pil, name: "Kavya Rao", phone: "+91 98251 00002", email: "kavya.rao@patelinfra.com" },
    { client: devx, name: "Isha Kapoor", phone: "+91 98251 00004", email: "isha@devxventures.com" },
    { client: devx, name: "Manav Shah", phone: "+91 98251 00005", email: "manav@devxventures.com" },
    { client: neddle, name: "Rekha Pillai", phone: "+91 98251 00006", email: "rekha@neddle.in" },
  ];
  const guests = [];
  for (const g of guestRows) {
    guests.push(await M.corporate_guests.create({ tenant_id: TID, client_id: g.client.id, name: g.name, phone: g.phone, email: g.email }));
  }

  // background trips across the pipeline stages (real billing/vendor-cost/margin)
  const corpStages = ["assign_pending", "assigned", "on_trip", "awaiting_slip", "completed", "completed", "billed", "settled"];
  const services = ["Airport", "Rental", "Outstation"];
  const classes = ["Sedan", "SUV", "Innova Crysta"];
  const drv = [d1, d2, d3];
  const routes = [
    ["SVPI Airport, Ahmedabad", "Prahladnagar, Ahmedabad"],
    ["GIFT City, Gandhinagar", "SVPI Airport, Ahmedabad"],
    ["Ahmedabad", "Vadodara"],
    ["Prahladnagar", "SG Highway, Ahmedabad"],
    ["Ahmedabad", "Rajkot"],
  ];
  let corpTripCount = 0;
  for (let i = 0; i < 24; i++) {
    const guest = guests[i % guests.length];
    const client = guestRows[i % guestRows.length].client;
    const billing = [1850, 2400, 3200, 4100, 2750][i % 5];
    const vendorCost = Math.round(billing * 0.68);
    const status = corpStages[i % corpStages.length];
    const created = new Date(nowMs - (i % 20) * DAY - (i % 6) * 3600_000);
    const driver = drv[i % 3];
    corpTripCount++;
    await M.corporate_trips.create({
      tenant_id: TID,
      trip_code: "CB-" + String(2000 + corpTripCount),
      slip_code: status === "assign_pending" ? null : "cb-" + String(2000 + corpTripCount),
      client_id: client.id, guest_id: guest.id, guest_name: guest.name,
      guest_phone: guest.phone, guest_email: guest.email,
      booker_name: client.travel_desk_name, booker_phone: client.travel_desk_phone,
      service_type: services[i % 3], vehicle_class: classes[i % 3], state: client.home_state || "Gujarat",
      pickup_address: routes[i % 5][0], drop_address: routes[i % 5][1],
      trip_date: new Date(nowMs + (i % 5) * DAY).toISOString().slice(0, 10), trip_time: "08:30:00",
      driver_id: driver.id, driver_name: driver.name, driver_phone: driver.phone_number, vehicle_label: driver.vehicle_label,
      vendor_name: i % 3 === 0 ? "Skyline Sub-fleet" : "Own fleet",
      client_billing: billing, vendor_cost: vendorCost, gst_pct: 5,
      status, created_at: created, updated_at: created,
    });
  }

  // ---- Hero trip CB-2041 (matches the Digital Duty Slip design screenshots) ----
  // Airport · Innova Crysta · Gujarat · SVPI Airport → Palanpur. Billing computed
  // from PIL's contracted rate card (not hard-coded). Ready in "assigned" so the
  // driver duty-slip link /d/cb-2041 works out of the box.
  const heroQuote = billing.quoteTrip(pilCells, { service_type: "Airport", vehicle_class: "Innova Crysta", state: "Gujarat", distance_km: 133 });
  await M.corporate_trips.create({
    tenant_id: TID, trip_code: "CB-2041", slip_code: "cb-2041",
    client_id: pil.id, guest_id: guests[0].id, guest_name: "Rakesh Menon",
    guest_phone: "+91 98240 55127", guest_email: "rakeshmenon@patelinfra.com",
    booker_name: "Jignesh Patel", booker_phone: "+91 80520 80503", booker_email: "traveldesk@patelinfra.com",
    service_type: "Airport", vehicle_class: "Innova Crysta", state: "Gujarat",
    pickup_address: "SVPI Airport, Ahmedabad", drop_address: "Palanpur Site Office",
    trip_date: "2026-07-04", trip_time: "05:30:00", reporting_at: "04 Jul 2026 · 05:30 AM", est_distance_km: 133,
    driver_id: d1.id, driver_name: d1.name, driver_phone: d1.phone_number, vehicle_label: d1.vehicle_label,
    vendor_name: "Own fleet", client_billing: heroQuote.base_fare, vendor_cost: 2333, gst_pct: 5,
    status: "assigned", created_at: new Date(nowMs - 2 * 3600_000), updated_at: new Date(),
  });

  // one already-raised invoice for PIL (marks its billed trips)
  const pilBilled = await M.corporate_trips.findAll({ where: { tenant_id: TID, client_id: pil.id, status: "billed" } });
  if (pilBilled.length) {
    const sub = pilBilled.reduce((s, t) => s + t.client_billing, 0);
    const gst = Math.round(sub * 0.05 * 100) / 100;
    const inv = await M.corporate_invoices.create({
      tenant_id: TID, invoice_no: "INV-2601", client_id: pil.id, period_label: "Aug 2026",
      trip_count: pilBilled.length, subtotal: sub, gst, total: sub + gst, amount_paid: 0,
      status: "issued", zoho_ref: "ZB-9001", issued_at: new Date(),
    });
    await M.corporate_trips.update({ invoice_id: inv.id }, { where: { id: pilBilled.map((t) => t.id) } });
  }

  // ---- Sales engine: State Rate Master (from design SalesEngine.sampleCells) ----
  // T = per-service × vehicle-class sample rates (rupees), applied to each state
  // with a small per-state multiplier so states differ realistically.
  const T = {
    airport: { Sedan: { base: 1300, extra_km: 13 }, SUV: { base: 2100, extra_km: 16 }, "Innova Crysta": { base: 2700, extra_km: 22 } },
    rental_4_40: { Sedan: { base: 1600, incl_km: 40, incl_hr: 4, extra_km: 13, extra_hr: 130 }, SUV: { base: 2200, incl_km: 40, incl_hr: 4, extra_km: 16, extra_hr: 160 }, "Innova Crysta": { base: 2900, incl_km: 40, incl_hr: 4, extra_km: 22, extra_hr: 200 } },
    rental_8_80: { Sedan: { base: 2900, incl_km: 80, incl_hr: 8, extra_km: 13, extra_hr: 140 }, SUV: { base: 3300, incl_km: 80, incl_hr: 8, extra_km: 16, extra_hr: 160 }, "Innova Crysta": { base: 4200, incl_km: 80, incl_hr: 8, extra_km: 22, extra_hr: 200 } },
    outstation: { Sedan: { base: 13, driver: 300, night: 300, min_km_per_day: 250 }, SUV: { base: 16, driver: 400, night: 300, min_km_per_day: 250 }, "Innova Crysta": { base: 22, driver: 500, night: 300, min_km_per_day: 250 } },
  };
  const STATE_LIST = [
    { state: "Gujarat", code: "GJ", mult: 1.0 },
    { state: "Maharashtra", code: "MH", mult: 1.12 },
    { state: "Rajasthan", code: "RJ", mult: 1.05 },
    { state: "Karnataka", code: "KA", mult: 1.15 },
    { state: "Madhya Pradesh", code: "MP", mult: 0.95 },
    { state: "Delhi", code: "DL", mult: 1.2 },
  ];
  const VCLASSES = ["Sedan", "SUV", "Innova Crysta"];
  const rateRows = [];
  for (const st of STATE_LIST) {
    for (const svc of Object.keys(T)) {
      for (const vc of VCLASSES) {
        const c = T[svc][vc];
        const scaled = (v) => (typeof v === "number" ? Math.round(v * st.mult) : v);
        rateRows.push({
          tenant_id: TID, state: st.state, state_code: st.code, version_label: "v1",
          service: svc, vehicle_class: vc,
          base: scaled(c.base), incl_km: c.incl_km ?? null, incl_hr: c.incl_hr ?? null,
          extra_km: c.extra_km != null ? scaled(c.extra_km) : null,
          extra_hr: c.extra_hr != null ? scaled(c.extra_hr) : null,
          night: c.night != null ? c.night : null, driver: c.driver != null ? scaled(c.driver) : null,
          min_km_per_day: c.min_km_per_day ?? null, is_sample: 1, status: "active",
        });
      }
    }
  }
  await M.crm_state_rates.bulkCreate(rateRows);

  // ---- Leads (from design seedLeads) ----
  const leadSeed = [
    { code: "LD-0001", company: "PIL Industries", contact_name: "Rajesh Patel", designation: "Admin Head", phone: "+91 98240 11111", email: "rajesh@pilindustries.com", states: ["Gujarat"], services: ["Employee Transport", "Airport Transfers"], current_supplier: "Local vendor (2 cabs)", source: "Reference", requirement: "Daily employee pickup/drop, 4 Sedans + 1 Innova for management. ~₹2.5L/month.", expected_monthly_value: 250000, follow_up_date: "2026-07-08", owner: "Aditya Vora", status: "quoted", stage_detail: "negotiation" },
    { code: "LD-0002", company: "Aster Global Services", contact_name: "Neha Kulkarni", designation: "Travel Desk", phone: "+91 90040 33218", email: "neha.k@asterglobal.com", states: ["Maharashtra"], services: ["Airport Transfers"], current_supplier: "Ola Corporate", source: "Website", requirement: "Airport transfers for visiting clients, ~30/month.", expected_monthly_value: 90000, follow_up_date: "2026-07-09", owner: "Aditya Vora", status: "contacted", stage_detail: "requirement" },
    { code: "LD-0003", company: "Vertex Analytics", contact_name: "Sameer Rao", designation: "Ops Manager", phone: "+91 91500 77821", email: "sameer@vertex.io", states: ["Karnataka"], services: ["Employee Transport"], current_supplier: "In-house", source: "Cold call", requirement: "Night-shift cab for 20 staff, Bengaluru.", expected_monthly_value: 180000, follow_up_date: "2026-07-11", owner: "Priya Nair", status: "new", stage_detail: "conversation" },
  ];
  const leads = [];
  for (const l of leadSeed) leads.push(await M.crm_leads.create({ tenant_id: TID, ...l }));
  // lead activity trail on LD-0001 (from design)
  await M.crm_lead_activities.bulkCreate([
    { tenant_id: TID, lead_id: leads[0].id, kind: "call", text: "Intro call: shared company profile & fleet.", occurred_at: new Date("2026-06-28"), created_by: "Aditya Vora" },
    { tenant_id: TID, lead_id: leads[0].id, kind: "note", text: "Requirement received: 4 Sedan monthly + airport ad-hoc.", occurred_at: new Date("2026-07-01"), created_by: "Aditya Vora" },
    { tenant_id: TID, lead_id: leads[0].id, kind: "quote_shared", text: "Quotation shared, negotiating monthly rate.", occurred_at: new Date("2026-07-04"), created_by: "Aditya Vora" },
  ]);

  // ---- one quotation for LD-0001 priced from Gujarat state rates ----
  const gjRates = rateRows.filter((r) => r.state === "Gujarat");
  const qLineDefs = [
    { service: "rental_8_80", vehicle_class: "Sedan" },
    { service: "airport", vehicle_class: "Sedan" },
    { service: "airport", vehicle_class: "Innova Crysta" },
  ];
  const qLines = qLineDefs.map((d) => {
    const cell = gjRates.find((r) => r.service === d.service && r.vehicle_class === d.vehicle_class);
    return { state: "Gujarat", service: d.service, vehicle_class: d.vehicle_class, master_amount: cell.base, amount: cell.base, source_version_ref: "GJ-v1" };
  });
  const qSubtotal = qLines.reduce((s, l) => s + l.amount, 0);
  const quote = await M.crm_quotations.create({
    tenant_id: TID, number: "PMPL/QTN/2026-27/0001", revision_no: 0,
    lead_id: leads[0].id, client_id: null, for_whom: "PIL Industries",
    status: "sent", valid_until: "2026-07-31",
    subtotal: qSubtotal, discount_amount: 0, total: qSubtotal,
    terms_text: "• GST 5% extra as applicable\n• Toll, parking & state taxes at actuals\n• Night allowance applies after 22:00\n• Payment: within 15 days of invoice\n• Cancellation: free up to 4 hours before pickup",
    prepared_by: "Aditya Vora",
  });
  await M.crm_quotation_lines.bulkCreate(qLines.map((l, i) => ({ tenant_id: TID, quotation_id: quote.id, seq: i, ...l, is_custom: 0, overridden: 0 })));

  // ---- Calls & Visits (Mod 14): linked to leads, around the design's 2026-07-06 ----
  await M.crm_calls_visits.bulkCreate([
    { tenant_id: TID, code: "AC-0001", kind: "call", lead_id: leads[0].id, company: "PIL Industries", contact_name: "Rajesh Patel", phone: "+91 98240 11111", scheduled_date: "2026-07-08", scheduled_time: "11:00", duration_min: 30, note: "Negotiate monthly Sedan rate; share revised quote.", channel: "call", status: "planned", created_by: "Aditya Vora" },
    { tenant_id: TID, code: "AC-0002", kind: "visit", lead_id: leads[1].id, company: "Aster Global Services", contact_name: "Neha Kulkarni", phone: "+91 90040 33218", scheduled_date: "2026-07-09", scheduled_time: "16:00", duration_min: 60, location: "Aster Global, BKC, Mumbai", note: "On-site requirement walkthrough for airport transfers.", channel: "whatsapp", status: "planned", created_by: "Aditya Vora" },
    { tenant_id: TID, code: "AC-0003", kind: "call", lead_id: leads[0].id, company: "PIL Industries", contact_name: "Rajesh Patel", phone: "+91 98240 11111", scheduled_date: "2026-07-04", scheduled_time: "10:30", duration_min: 20, note: "Intro + fleet overview.", channel: "call", status: "done", outcome: "Positive; requested formal quote.", created_by: "Aditya Vora" },
    { tenant_id: TID, code: "AC-0004", kind: "call", lead_id: leads[2].id, company: "Vertex Analytics", contact_name: "Sameer Rao", phone: "+91 91500 77821", scheduled_date: "2026-07-11", scheduled_time: "15:00", duration_min: 20, note: "Night-shift cab requirement discovery.", channel: "call", status: "planned", created_by: "Priya Nair" },
  ]);

  // ---- Vendor Reconciliation (main-13): exact design seed values ----
  await M.vendor_recons.bulkCreate([
    { tenant_id: TID, code: "RC-01", client_id: pil.id, client_name: "PIL Industries", client_invoice_ref: "PC-INV-2026-000141", received: 64890, received_utr: "UTR 512684 · 18 Jun", vendor_name: "Shivam Travels", due: 51900, paid: 51900, payout_ref: "PAY-4471 · 20 Jun", status: "matched" },
    { tenant_id: TID, code: "RC-02", client_id: devx.id, client_name: "DevX Coworking", client_invoice_ref: "PC-INV-2026-000137", received: 19320, received_utr: "UTR 498220 · 30 Jun", vendor_name: "Krishna Cabs", due: 15450, paid: 0, payout_ref: null, status: "unmatched" },
    { tenant_id: TID, code: "RC-03", client_id: neddle.id, client_name: "Neddle Softwares", client_invoice_ref: "PC-INV-2026-000133", received: 0, received_utr: null, vendor_name: "City Cabs Vendor", due: 22400, paid: 0, payout_ref: null, status: "awaiting_receipt" },
    { tenant_id: TID, code: "RC-04", client_id: pil.id, client_name: "PIL Industries", client_invoice_ref: "PC-INV-2026-000129", received: 38200, received_utr: "UTR 471003 · 12 Jun", vendor_name: "Shivam Travels", due: 43900, paid: 43900, payout_ref: "PAY-4460 · 14 Jun", status: "disputed", dispute_note: "short ₹5,700 vs vendor invoice" },
  ]);

  // point the reconciliation ledger at the Vendor Master: it carried only a name,
  // which is why "what do we owe this vendor?" had no answer outside Corporate.
  for (const [name, id] of Object.entries(vendorByName)) {
    await M.vendor_recons.update({ vendor_id: id }, { where: { tenant_id: TID, vendor_name: name } });
  }

  // ================= GOVERNMENT CONTRACTS (GeM tender-to-payment) =================
  // Mirrors GovEngine in the design handoff, but normalised: statutory dates are real
  // DATEONLY columns so compliance/expiry is computed, never stored as prose.
  // Departments are CUSTOMERS (segment=government): one registry for every
  // account the company serves, corporate or government. Their nodal officers
  // are customer_contacts, not columns on a private table.
  const deptRows = [
    ["Western Railway", "Signal & Telecom", "Ahmedabad", "24AAAGM0289C1ZK", "wr", "Shri R. K. Meena", "Sr. DSTE", "+91 79268 55010"],
    ["Geological Survey of India", "Western Region", "Gandhinagar", "24AAAGG0142F1ZQ", "gsi", "Dr. S. Banerjee", "Director", "+91 79232 21140"],
    ["BSNL", "O&M Circle", "Vadodara", "24AABCB5576G1ZR", "bsnl", "Shri M. Prajapati", "SDE", "+91 26520 44118"],
    ["RITES Ltd", "Project Office", "Ahmedabad", "24AAACR0830Q1ZL", "rites", "Smt. K. Nair", "Project Mgr", "+91 79400 71200"],
    ["WAPCOS Ltd", "Field Survey", "Bhuj", "24AAACW0416H1ZC", "wapcos", "Shri A. Chaudhary", "Engineer", "+91 28322 61140"],
    ["MSTC Ltd", "Regional Office", "Ahmedabad", "24AABCM8482J1ZF", "mstc", "Shri P. Das", "Dy. Manager", "+91 79267 33015"],
  ];
  const govDepts = await M.customers.bulkCreate(deptRows.map(([name, sub, city, gstin, code]) => ({
    tenant_id: TID, name, sub_dept: sub, city, gstin, account_code: code,
    segment: "government", entity_type: "Govt Dept", home_state: "Gujarat",
    billing_cycle: "monthly", credit_days: 45, dispute_window_days: 15,
    contract_status: "live", status: 1,
  })), { returning: true });
  const dep = (n) => govDepts.find((d) => d.name.startsWith(n)).id;
  await M.customer_contacts.bulkCreate(deptRows.map(([name, , , , , oname, odesig, ophone]) => ({
    tenant_id: TID, customer_id: dep(name), name: oname, designation: odesig,
    phone: ophone, role: "officer", is_primary: 1, status: 1,
  })));

  // Vendors already exist in the Vendor Master (seeded above): Government just
  // points at them. There is no gov_vendors table any more.
  const ven = (n) => vendorRows.find((v) => v.name.startsWith(n)).id;

  await M.gov_tenders.bulkCreate([
    { tenant_id: TID, bid_id: "GEM/2026/B/507734", department_name: "ONGC · Mehsana", requirement: "Bolero ×3 · 3,500 km", est_value_yearly: 2160000, due_date: "2026-07-14", emd_amount: 43200, stage: "Submitted", doc_tender: 1, doc_rate_approval: 1, doc_emd_receipt: 1, doc_technical_bid: 1 },
    { tenant_id: TID, bid_id: "GEM/2026/B/512240", department_name: "CPWD · Gandhinagar", requirement: "SUV ×1 · 2,500 km", est_value_yearly: 740000, due_date: "2026-07-18", emd_amount: 14800, stage: "Under Preparation", doc_tender: 1, doc_rate_approval: 1, doc_emd_receipt: 0, doc_technical_bid: 0 },
    { tenant_id: TID, bid_id: "GEM/2026/B/509981", department_name: "Income Tax · Ahmedabad", requirement: "Sedan ×2 · 2,000 km", est_value_yearly: 1010000, due_date: "2026-07-22", emd_amount: 20200, stage: "Found", doc_tender: 1 },
    { tenant_id: TID, bid_id: "GEM/2026/B/501128", customer_id: dep("Western Railway"), department_name: "Western Railway · DRM Office", requirement: "MUV ×1 · 2,500 km", est_value_yearly: 820000, emd_amount: 16400, stage: "Won", doc_tender: 1, doc_rate_approval: 1, doc_emd_receipt: 1, doc_technical_bid: 1 },
    { tenant_id: TID, bid_id: "GEM/2026/B/498375", customer_id: dep("BSNL"), department_name: "BSNL · Rajkot", requirement: "Sedan ×1 · 2,000 km", est_value_yearly: 500000, emd_amount: 10000, stage: "Lost", doc_tender: 1, doc_rate_approval: 1, doc_emd_receipt: 1, doc_technical_bid: 1 },
    { tenant_id: TID, bid_id: "GEM/2026/B/495210", department_name: "GSI · Jaipur", requirement: "Camper ×1 · 3,500 km", est_value_yearly: 980000, emd_amount: 19600, stage: "Dropped", doc_tender: 1 },
  ]);

  const govContracts = await M.gov_contracts.bulkCreate([
    { tenant_id: TID, gemc_no: "GEMC-511687793465627", customer_id: dep("Western Railway"), vendor_id: ven("Shakti"), city: "Ahmedabad", vehicle_spec: "Sedan ×2", km_included: 2500, monthly_rate: 52000, billing_cycle: "17th to 17th", cycle_day: 17, start_date: "2024-08-17", end_date: "2026-08-16", status: "Running", billed_amount: 1144000, received_amount: 988000 },
    { tenant_id: TID, gemc_no: "GEMC-511687712344980", customer_id: dep("Geological"), vendor_id: ven("Raj"), city: "Gandhinagar", vehicle_spec: "SUV ×1", km_included: 3500, monthly_rate: 68900, billing_cycle: "1st to 1st", cycle_day: 1, start_date: "2025-02-01", end_date: "2027-01-31", status: "Running", billed_amount: 1171300, received_amount: 1033500 },
    { tenant_id: TID, gemc_no: "GEMC-511687733210455", customer_id: dep("BSNL"), vendor_id: ven("Om Sai"), city: "Vadodara", vehicle_spec: "Sedan ×1", km_included: 2000, monthly_rate: 43050, billing_cycle: "10th to 10th", cycle_day: 10, start_date: "2025-11-10", end_date: "2026-11-09", status: "Running", billed_amount: 344400, received_amount: 258300 },
    { tenant_id: TID, gemc_no: "GEMC-511687741100238", customer_id: dep("RITES"), vendor_id: ven("A-One"), city: "Ahmedabad", vehicle_spec: "MUV ×2", km_included: 2500, monthly_rate: 108000, billing_cycle: "17th to 17th", cycle_day: 17, start_date: "2025-03-17", end_date: "2027-03-16", status: "Running", billed_amount: 1728000, received_amount: 1512000 },
    { tenant_id: TID, gemc_no: "GEMC-511687755672019", customer_id: dep("WAPCOS"), vendor_id: ven("Kutch"), city: "Bhuj", vehicle_spec: "Bolero ×1", km_included: 3500, monthly_rate: 61400, billing_cycle: "5th to 5th", cycle_day: 5, start_date: "2026-01-05", end_date: "2027-01-04", status: "Running", billed_amount: 368400, received_amount: 245600 },
    { tenant_id: TID, gemc_no: "GEMC-511687760988341", customer_id: dep("MSTC"), vendor_id: ven("Shakti"), city: "Ahmedabad", vehicle_spec: "Sedan ×1", km_included: 2000, monthly_rate: 41800, billing_cycle: "1st to 1st", cycle_day: 1, start_date: "2026-04-01", end_date: "2027-03-31", status: "Running", billed_amount: 125400, received_amount: 41800 },
    { tenant_id: TID, gemc_no: "GEMC-511687590233417", customer_id: dep("Western Railway"), vendor_id: ven("Om Sai"), city: "Vadodara", vehicle_spec: "Sedan ×1", km_included: 2000, monthly_rate: 39500, billing_cycle: "17th to 17th", cycle_day: 17, start_date: "2023-05-17", end_date: "2025-05-16", status: "Completed", billed_amount: 948000, received_amount: 948000 },
    { tenant_id: TID, gemc_no: "GEMC-511687601445290", customer_id: dep("Geological"), vendor_id: ven("Kutch"), city: "Bhuj", vehicle_spec: "Camper ×1", km_included: 3500, monthly_rate: 57200, billing_cycle: "1st to 1st", cycle_day: 1, start_date: "2023-07-01", end_date: "2025-06-30", status: "Completed", billed_amount: 1372800, received_amount: 1372800 },
  ], { returning: true });
  const con = (n) => govContracts.find((c) => c.gemc_no === n).id;

  // Vehicles: the design's "Ins 02/27 · Fit 08/26 ⚠ · PUC expired ✗" prose becomes dates.
  // ---- Vehicles: real cars, so they belong in the VEHICLE MASTER ----
  // Statutory expiry dates live here and nowhere else. The Government workspace
  // gets a deployment row carrying only what the contract decides (km limit).
  const govVehRows = [
    // reg, class, model, vendor, contract, ownership, seats, kmLimit, ins, permit, fitness, puc
    ["GJ01-KT-2214", "Sedan", "Dzire 2023", "Shakti", "GEMC-511687793465627", "vendor", 4, 2500, "2027-02-28", "2026-09-30", "2026-08-31", "2026-08-31"],
    ["GJ01-KT-2287", "Sedan", "Dzire 2022", "Shakti", "GEMC-511687793465627", "vendor", 4, 2500, "2026-11-30", "2026-09-30", "2027-01-31", "2026-06-30"],
    ["GJ18-AC-5501", "SUV", "Safari 2024", "Raj", "GEMC-511687712344980", "vendor", 6, 3500, "2027-03-31", "2026-12-31", "2027-04-30", "2026-10-31"],
    ["GJ06-JC-8890", "Sedan", "Amaze 2023", "Om Sai", "GEMC-511687733210455", "vendor", 4, 2000, "2026-09-30", "2027-02-28", "2026-11-30", "2026-09-30"],
    ["GJ01-WB-3345", "MUV", "Innova 2023", "A-One", "GEMC-511687741100238", "owned", 7, 2500, "2027-01-31", "2027-03-31", "2027-05-31", "2026-11-30"],
    ["GJ01-WB-3391", "MUV", "Innova 2024", "A-One", "GEMC-511687741100238", "owned", 7, 2500, "2027-04-30", "2027-03-31", "2027-07-31", "2026-12-31"],
    ["GJ12-BZ-9668", "Bolero", "Bolero 2022", "Kutch", "GEMC-511687755672019", "vendor", 6, 3500, "2026-07-31", "2027-01-31", "2026-09-30", "2026-08-31"],
    ["GJ01-KT-2450", "Sedan", "Ciaz 2024", "Shakti", "GEMC-511687760988341", "owned", 4, 2000, "2027-05-31", "2027-03-31", "2027-06-30", "2027-01-31"],
  ];
  const govMasterVeh = await M.fleet_vehicles.bulkCreate(govVehRows.map(
    ([reg, cls, model, vn, , own, seats, , ins, permit, fitness, puc]) => ({
      tenant_id: TID, registration_number: reg, vehicle_class: cls, brand_model: model,
      vehicle_type_id: cls === "SUV" || cls === "MUV" || cls === "Bolero" ? suv.id : sedan.id,
      ownership: own, vendor: own === "vendor" ? vendorRows.find((v) => v.name.startsWith(vn)).name : null,
      vendor_id: own === "vendor" ? ven(vn) : null, seats,
      fuel_type: "Diesel", home_city: "Ahmedabad",
      insurance_expiry: ins, permit_expiry: permit, fitness_expiry: fitness, puc_expiry: puc,
      veh_status: "active",
      // real dispatch state on the master: Government reads it rather than
      // inventing Available/On-Trip from a trip-count modulo
      availability: ["GJ01-KT-2214", "GJ18-AC-5501", "GJ01-WB-3345"].includes(reg) ? "on_trip" : "available",
      status: 1,
    })), { returning: true });
  const masterVeh = (reg) => govMasterVeh.find((v) => v.registration_number === reg).id;

  const govVehicles = await M.gov_vehicle_deployments.bulkCreate(govVehRows.map(
    ([reg, , , , gemc, , , kmLimit]) => ({
      tenant_id: TID, vehicle_id: masterVeh(reg), contract_id: con(gemc),
      km_limit: kmLimit, deployed_from: "2026-04-01",
    })), { returning: true });
  const veh = (reg) => govVehicles.find((d) => d.vehicle_id === masterVeh(reg));

  // ---- Drivers: real people, so they belong in the DRIVER MASTER ----
  // PAN is a master document (true under every contract); agreement, police
  // verification and affidavit are contract-specific and live on the enrolment.
  const drvRows = [
    ["Bharat Solanki", "+91 98980 12234", "Shakti", "GJ01-KT-2214", "2028-03-31", [1, 1, 1, 1], 4.8],
    ["Mahesh Rathwa", "+91 97230 45511", "Shakti", "GJ01-KT-2287", "2027-11-30", [1, 1, 0, 1], 4.2],
    ["Jitendra Vaghela", "+91 99045 78802", "Raj", "GJ18-AC-5501", "2029-07-31", [1, 1, 1, 1], 4.7],
    ["Salim Mansuri", "+91 97250 18804", "Om Sai", "GJ06-JC-8890", "2027-01-31", [1, 0, 1, 0], 4.0],
    ["Prakash Ahir", "+91 94290 33170", "Kutch", "GJ12-BZ-9668", "2026-08-31", [1, 1, 1, 1], 4.6],
    ["Dinesh Chavda", "+91 98256 90417", "A-One", "GJ01-WB-3345", "2030-05-31", [1, 1, 1, 1], 4.9],
    ["Imran Shaikh", "+91 90992 25583", "A-One", "GJ01-WB-3391", "2029-02-28", [1, 1, 1, 1], 4.5],
    ["Kanji Bharwad", "+91 97129 60031", "Shakti", "GJ01-KT-2450", "2028-09-30", [1, 1, 1, 1], 4.4],
  ];
  const govMasterDrv = await M.drivers.bulkCreate(drvRows.map(([name, phone, vn, , lic, d, rating], i) => ({
    tenant_id: TID, driver_code: `GDR-${String(i + 1).padStart(2, "0")}`, name, phone_number: phone,
    dl_expiry: lic, doc_pan: d[0], rating,
    vendor: vendorRows.find((v) => v.name.startsWith(vn)).name, vendor_id: ven(vn),
    home_city: "Ahmedabad", home_state: "Gujarat",
    driver_status: "active", availability: "available", status: 1,
  })), { returning: true });

  await M.gov_driver_enrolments.bulkCreate(drvRows.map(([name, , vn, reg, , d], i) => ({
    tenant_id: TID, driver_id: govMasterDrv[i].id, vendor_id: ven(vn),
    deployment_id: veh(reg).id, contract_id: veh(reg).contract_id,
    doc_agreement: d[1], doc_police_verification: d[2], doc_affidavit: d[3],
    enrolled_on: "2026-04-01",
  })));
  // Digital logbook: 7 duty days per vehicle, reproducing GovEngine.lbOf():
  // odometer rolls forward from a per-vehicle base, first 4 days officer-signed.
  const lbBase = { "GJ01-KT-2214": 41230, "GJ01-KT-2287": 38870, "GJ18-AC-5501": 22410, "GJ06-JC-8890": 30125, "GJ01-WB-3345": 52780, "GJ01-WB-3391": 41890, "GJ12-BZ-9668": 61230, "GJ01-KT-2450": 8110 };
  const lbKms = [112, 116, 93, 139, 104, 125, 122];
  const lbDates = ["2026-07-05", "2026-07-06", "2026-07-07", "2026-07-08", "2026-07-09", "2026-07-10", "2026-07-11"];
  const lbEntries = [];
  for (const dep of govVehicles) {
    // the deployment knows its master vehicle; the registration comes from there
    const reg = govMasterVeh.find((m) => m.id === dep.vehicle_id).registration_number;
    let km = lbBase[reg] || 20000;
    lbDates.forEach((d, i) => {
      const t = lbKms[(i + reg.charCodeAt(5)) % 7];
      const end = km + t;
      lbEntries.push({
        tenant_id: TID, deployment_id: dep.id, contract_id: dep.contract_id, log_date: d,
        start_time: "08:02 AM", end_time: "09:01 PM", start_km: km, end_km: end,
        total_km: t, hours: "12h 59m",
        // Left at 0 deliberately. These flags are now a mirror of real uploaded
        // files, so seeding them to 1 would put the app in a state it cannot
        // reach honestly: an evidence pack reported complete with nothing in
        // the bucket behind it.
        photo_start: 0, photo_end: 0, officer_signed: 0,
      });
      km = end;
    });
  }
  await M.gov_logbook_entries.bulkCreate(lbEntries);

  await M.gov_bills.bulkCreate([
    { tenant_id: TID, bill_no: "PMPL/GEM/2606-14", contract_id: con("GEMC-511687793465627"), period_from: "2026-05-17", period_to: "2026-06-17", amount: 52000, pack_logbook: 1, pack_pf: 1, pack_salary: 1, pack_gst_invoice: 1, status: "Paid", paid_on: "2026-07-02" },
    { tenant_id: TID, bill_no: "PMPL/GEM/2606-15", contract_id: con("GEMC-511687741100238"), period_from: "2026-05-17", period_to: "2026-06-17", amount: 108000, pack_logbook: 1, pack_pf: 1, pack_salary: 1, pack_gst_invoice: 1, status: "Under Process" },
    { tenant_id: TID, bill_no: "PMPL/GEM/2606-16", contract_id: con("GEMC-511687712344980"), period_from: "2026-06-01", period_to: "2026-07-01", amount: 68900, pack_logbook: 1, pack_pf: 1, pack_salary: 1, pack_gst_invoice: 1, status: "Submitted" },
    { tenant_id: TID, bill_no: "PMPL/GEM/2606-17", contract_id: con("GEMC-511687755672019"), period_from: "2026-06-05", period_to: "2026-07-05", amount: 61400, pack_logbook: 1, pack_pf: 0, pack_salary: 1, pack_gst_invoice: 1, status: "Draft" },
    { tenant_id: TID, bill_no: "PMPL/GEM/2606-18", contract_id: con("GEMC-511687733210455"), period_from: "2026-06-10", period_to: "2026-07-10", amount: 43050, pack_logbook: 0, pack_pf: 0, pack_salary: 1, pack_gst_invoice: 0, pack_note: "2 logbook days unsigned", status: "Draft" },
    { tenant_id: TID, bill_no: "PMPL/GEM/2606-19", contract_id: con("GEMC-511687760988341"), period_from: "2026-06-01", period_to: "2026-07-01", amount: 41800, pack_logbook: 1, pack_pf: 1, pack_salary: 0, pack_gst_invoice: 1, status: "Ready" },
  ]);

  await M.gov_bank_guarantees.bulkCreate([
    { tenant_id: TID, bg_no: "0165NDDG00003523", bank: "Bank of Baroda", bg_type: "BG", contract_id: con("GEMC-511687793465627"), amount: 37440, pct_of_contract: 3, issued_date: "2024-08-12", expiry_date: "2026-08-12" },
    { tenant_id: TID, bg_no: "0221SBIG00008841", bank: "SBI", bg_type: "BG", contract_id: con("GEMC-511687712344980"), amount: 49610, pct_of_contract: 3, issued_date: "2025-01-28", expiry_date: "2027-02-28" },
    { tenant_id: TID, bg_no: "FDR-771204", bank: "HDFC", bg_type: "FDR", contract_id: con("GEMC-511687733210455"), amount: 15500, pct_of_contract: 3, issued_date: "2025-11-05", expiry_date: "2026-12-09" },
    { tenant_id: TID, bg_no: "0165NDDG00004102", bank: "Bank of Baroda", bg_type: "BG", contract_id: con("GEMC-511687741100238"), amount: 77760, pct_of_contract: 3, issued_date: "2025-03-11", expiry_date: "2027-04-16" },
    { tenant_id: TID, bg_no: "0310SBIG00009925", bank: "SBI", bg_type: "BG", contract_id: con("GEMC-511687755672019"), amount: 22100, pct_of_contract: 3, issued_date: "2025-12-30", expiry_date: "2027-02-04" },
    { tenant_id: TID, bg_no: "FDR-771389", bank: "HDFC", bg_type: "FDR", contract_id: con("GEMC-511687760988341"), amount: 12540, pct_of_contract: 3, issued_date: "2026-03-26", expiry_date: "2027-04-30" },
    { tenant_id: TID, bg_no: "0165NDDG00002901", bank: "Bank of Baroda", bg_type: "BG", contract_id: con("GEMC-511687590233417"), amount: 28440, pct_of_contract: 3, issued_date: "2023-05-10", released_on: "2025-06-28" },
  ]);

  // ---- entitlements + roles (Phase C) ----
  // What each tenant BOUGHT, one row per module. This is what the API checks.
  const { MODULES, modulesForWorkspaces } = require("./modules");
  for (const [tenant, wsList] of [[pulpit, ALL_WS], [demoCo, ["fleet_ops", "enterprise_core"]]]) {
    const keys = modulesForWorkspaces(wsList);
    await M.entitlements.bulkCreate(keys.map((module_key) => ({
      tenant_id: tenant.id, module_key, enabled: 1,
    })));
  }

  // Roles carrying REAL grants. `super` is is_admin: it bypasses the matrix and
  // is the way back in if a grant edit locks someone out of Roles & Access.
  const ROLE_DEFS = [
    { key: "super", label: "Super Admin", sub: "Full access to every purchased module", is_admin: 1, grants: null },
    { key: "fleetadmin", label: "Fleet Admin", sub: "Fleet Ops + the masters", grants: (m) => m.workspace === "fleet_ops" || (m.workspace === "enterprise_core" && (m.group === "Masters" || m.key === "core.overview" || m.key === "core.pricing")) },
    { key: "clientadmin", label: "Client Admin", sub: "Corporate & employee transport only", grants: (m) => m.workspace === "corporate" || m.workspace === "corporate_live" },
    { key: "govdesk", label: "Government Desk", sub: "GeM contracts, logbook & billing", grants: (m) => m.workspace === "gov_contracts" || m.key === "core.overview" },
    { key: "accounts", label: "Accounts", sub: "Finance, billing & reconciliation", grants: (m) => ["core_acc", "core_billing", "core_pay", "core_exp", "core.overview", "core.customers"].includes(m.key) || m.key === "corp.invoicing" || m.key === "corp.vendor_recon" || m.key === "gov.billing" || m.key === "gov.recon" || m.key === "fleet.settlements" },
  ];
  for (const tenant of [pulpit, demoCo]) {
    const owned = new Set(modulesForWorkspaces(tenant.workspaces || []));
    for (const def of ROLE_DEFS) {
      const role = await M.roles.create({
        tenant_id: tenant.id, key: def.key, label: def.label, sub: def.sub,
        is_admin: def.is_admin || 0, status: 1,
      });
      if (!def.grants) continue; // is_admin roles need no rows
      const keys = MODULES.filter((m) => owned.has(m.key) && def.grants(m)).map((m) => m.key);
      if (keys.length) {
        await M.role_grants.bulkCreate(keys.map((module_key) => ({
          tenant_id: tenant.id, role_id: role.id, module_key,
        })));
      }
    }
  }

  // ---- admin users ----
  // Pulpit org owner (tenant-scoped) + a platform_admin (Zenia staff, cross-tenant).
  await M.admin_users.create({
    tenant_id: TID,
    name: "Yogesh Sharma",
    email: ADMIN_EMAIL,
    password_hash: bcrypt.hashSync(ADMIN_PASSWORD, 10),
    role: "org_owner",
    role_key: "super",
    status: 1,
  });
  // One user per non-admin role, so the matrix can be proved rather than asserted.
  for (const [key, name] of [["fleetadmin", "Neha Patel"], ["clientadmin", "Priya Shah"], ["govdesk", "Vikas Rana"], ["accounts", "Amit Verma"]]) {
    await M.admin_users.create({
      tenant_id: TID, name, email: `${key}@pulpitcabs.local`,
      password_hash: bcrypt.hashSync(ADMIN_PASSWORD, 10),
      role: "ops_manager", role_key: key, status: 1,
    });
  }
  await M.admin_users.create({
    tenant_id: null,
    name: "Zenia Platform",
    email: "platform@zenia.local",
    password_hash: bcrypt.hashSync(ADMIN_PASSWORD, 10),
    role: "platform_admin",
    status: 1,
  });

  console.log("Seed complete.");
  console.log(`Admin login: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`);
  await sequelize.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
