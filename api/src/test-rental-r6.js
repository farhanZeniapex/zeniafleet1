"use strict";
/**
 * R6 test: the partner network on the SHARED Vendor Master, the booking desk
 * (inquiry -> booking, inquiry -> partner duty -> booking on the partner's car),
 * tenant-flagged pricing and numbering, loyalty on completion, the Team guard,
 * and the two public doors (inquiry intake, GPS webhook). Real DB, throwaway
 * tenant, self-cleaning.
 *
 *   node src/test-rental-r6.js
 */
require("./env");
const express = require("express");
const { Op } = require("sequelize");
const { sequelize, models } = require("./db");

const TID = 999936;
const SLUG = "r6-test-rentals";

async function wipe() {
  const pushes = await models.rental_duty_push.findAll({ where: { tenant_id: TID }, attributes: ["id"] });
  if (pushes.length) await models.rental_duty_offers.destroy({ where: { push_id: { [Op.in]: pushes.map((p) => p.id) } } });
  for (const m of ["rental_duty_offers", "rental_duty_push", "rental_wallet_ledger", "rental_vendor_wallet", "rental_settlement_runs", "rental_partners",
    "rental_loyalty_codes", "rental_referrals", "rental_identity_checks", "rental_booking_items", "rental_agreements", "rental_deposits",
    "rental_inspections", "rental_vehicle_conditions", "rental_km_logs", "rental_fuel_txns", "rental_damages", "rental_settlements", "rental_invoices",
    "rental_owner_settlements", "rental_payments", "rental_extensions", "rental_bookings", "rental_inquiries", "rental_customer_kyc",
    "rental_alerts", "rental_gps_pings", "rental_gps_devices", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config",
    "rental_onboarding", "rental_compliance_docs", "rental_locations", "rental_settings", "rental_audit_log", "rental_user_locations",
    "role_grants", "roles", "fleet_vehicles", "vendors", "rider_users", "etms_app_otps", "notif_outbox"]) {
    if (models[m]) await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
  }
  await models.admin_users.destroy({ where: { tenant_id: TID } }).catch(() => {});
  await models.tenants.destroy({ where: { id: TID } }).catch(() => {});
}

async function main() {
  await sequelize.authenticate();
  await wipe();
  await models.tenants.create({ id: TID, name: "R6 Test Rentals", slug: SLUG, workspaces: ["vehicle_rental"], plan: "growth", cabs_limit: 50, cabs_used: 0, status: 1 });
  const rcfg = require("./services/rental-config");
  const vend = require("./services/rental-vendor");
  const ops = require("./services/rental-ops");

  // the admin door with a switchable caller, so the Team guard can be tested
  let caller = { id: 1, email: "owner@test", role: "org_owner" };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = caller; next(); });
  app.use("/rental", require("./routes/rental"));
  app.use("/intake/v1", require("./routes/intake"));
  app.use("/gps/v1", require("./routes/gps"));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;
  const raw = async (m, p, body, headers = {}) => { const r = await fetch(root + p, { method: m, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  const call = async (m, p, body) => { const r = await raw(m, p, body); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    // ---- masters: a city + hub, two fleet cars, a rate plan per class, flags
    const city = await models.rental_locations.create({ tenant_id: TID, name: "Testpur", kind: "city", code: "TST" });
    const hub = await models.rental_locations.create({ tenant_id: TID, name: "Testpur Hub", kind: "hub", code: "TST-H", parent_id: city.id });
    const vt = await models.vehicle_types.findOne(); const vtId = vt ? vt.id : 1;
    const mkCar = async (reg, model, cls, extra = {}) => {
      const v = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: reg, vehicle_type_id: vtId, veh_status: "active", availability: "available", brand_model: model, vehicle_class: cls, seats: 5, fuel_type: "Petrol", ...extra });
      await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: v.id, branch_id: hub.id, listed: 1, status: 1, fuel_policy: "full_to_full" });
      await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: v.id, rental_status: "available" });
      return v;
    };
    const sedan = await mkCar("GJ01TS0001", "Maruti Dzire", "Sedan");
    await models.rental_rate_plans.create({ tenant_id: TID, name: "Sedan", scope: "class", vehicle_class: "Sedan", hourly_rate: 2000, daily_rate: 3000, extra_hour_rate: 300, extra_km_rate: 12, km_allowance_day: 300, deposit: 5000, gst_pct: 5, sac_code: "9966", active: 1, status: 1 });
    const suvPlan = await models.rental_rate_plans.create({ tenant_id: TID, name: "SUV", scope: "class", vehicle_class: "SUV", hourly_rate: 6000, daily_rate: 7000, extra_hour_rate: 700, extra_km_rate: 15, km_allowance_day: 300, deposit: 8000, gst_pct: 5, sac_code: "9966", active: 1, status: 1 });
    await rcfg.updateConfig({ tenantId: TID, fields: { flags: { booking_prefix: "TS-", pricing_model: "packages", gps_ingest_key: "k3y-r6-test" } }, actor: { kind: "test" } });

    // ---- 1. package pricing + sequential numbering are tenant flags
    const t0 = Date.now() + 3 * 86400000;
    const at = (h) => new Date(t0 + h * 3600000).toISOString();
    const p12 = await ops.priceBooking({ tenantId: TID, vehicleId: sedan.id, ratePlanId: (await models.rental_rate_plans.findOne({ where: { tenant_id: TID, name: "Sedan" } })).id, pickupAt: at(0), returnAt: at(10) });
    const p26 = await ops.priceBooking({ tenantId: TID, vehicleId: sedan.id, ratePlanId: (await models.rental_rate_plans.findOne({ where: { tenant_id: TID, name: "Sedan" } })).id, pickupAt: at(0), returnAt: at(26) });
    assert(p12.base === 2000 && p12.km_included === 200 && /12 hr/.test(p12.package), "10 hours prices as the 12 hr package (2000, 200 km)");
    assert(p26.base === 3600 && p26.km_included === 300 && /2 extra hr/.test(p26.package), "26 hours = 24 hr + 2 extra hours (3000 + 600)");
    out.push("pricing flag: 10h -> 12 hr package 2000/200 km; 26h -> 24 hr + 2 extra hr = 3600");

    // ---- 2. partner onboarding lands in the SHARED Vendor Master
    const existing = await models.vendors.create({ tenant_id: TID, vendor_code: "VND-001", name: "Shiv Corporate Cabs", phone: "9722000001", vendor_type: "cab_supplier", vendor_status: "active", status: 1, bank_name: "HDFC" });
    const newP = (await call("POST", "/rental/vendors", { name: "Asha Self Drive", owner_name: "Asha Patel", phone: "+91 97220 00002", city: "Testpur", num_cabs: 3, gstin: "24ABCDE1234F1Z5" })).vendor;
    const joined = (await call("POST", "/rental/vendors", { name: "Shiv Corporate Cabs", phone: "9722000001", city: "Testpur", num_cabs: 5 })).vendor;
    const masterRows = await models.vendors.count({ where: { tenant_id: TID } });
    const newMaster = await models.vendors.findByPk(newP.id);
    assert(masterRows === 2, "an existing master vendor joins without a duplicate row (2 master vendors, got " + masterRows + ")");
    assert(joined.id === existing.id && joined.reused_master === true, "joining vendor reuses its Vendor Master row");
    assert(/^VND-\d{3}$/.test(newMaster.vendor_code) && newMaster.vendor_status === "on_hold" && newMaster.phone === "9722000002", "new partner gets a VND code, normalised phone, on hold in the master");
    assert(joined.bank_name === "HDFC", "master data is never overwritten by a partner application");
    const dup = await raw("POST", "/rental/vendors", { name: "Asha again", phone: "9722000002" });
    assert(dup.status === 409, "the same business cannot join twice (409)");
    const joinable = (await call("GET", "/rental/vendors/joinable")).vendors;
    assert(joinable.length === 0, "no master vendor left to join once both are partners");
    out.push("partners live in the Vendor Master: new applicant VND code + on hold; existing supplier reused, bank data kept; duplicate 409");

    // ---- 3. approval activates the master vendor; the onboarding gate sees a partner car
    await call("POST", `/rental/vendors/${newP.id}/decide`, { approve: true });
    await call("POST", `/rental/vendors/${joined.id}/decide`, { approve: true });
    const activated = await models.vendors.findByPk(newP.id);
    assert(activated.vendor_status === "active", "approval moves the master vendor from on hold to active");
    const partnerSuv = await mkCar("GJ01TS0901", "Hyundai Creta", "SUV", { ownership: "vendor", vendor_id: newP.id, vendor: "Asha Self Drive" });
    await models.rental_vehicle_config.update({ listed: 0 }, { where: { tenant_id: TID, vehicle_id: partnerSuv.id } }); // a partner car starts unlisted until onboarding passes
    const comp = require("./services/rental-compliance");
    const chk = await comp.computeOnboarding({ tenantId: TID, vehicleId: partnerSuv.id });
    const ownerStep = chk.steps.find((s) => s.key === "owner");
    assert(ownerStep.done && /partner Asha/.test(ownerStep.detail), "an approved partner satisfies the onboarding owner step");
    const chkFleet = await comp.computeOnboarding({ tenantId: TID, vehicleId: sedan.id });
    assert(chkFleet.steps.find((s) => s.key === "owner").done, "a company-owned car needs no owner record");
    out.push("approval activates the master vendor; onboarding owner step accepts approved partner cars and company cars");

    // ---- 4. wallet economy on the master vendor id
    await call("POST", `/rental/vendors/${newP.id}/topup`, { amount: 5000, ref: "UPI-1" });
    await call("POST", `/rental/vendors/${newP.id}/close-duty`, { collected_by: "vendor", customer_bill: 6000, commission_pct: 20 });
    await call("POST", `/rental/vendors/${newP.id}/deduct`, { amount: 500, note: "challan" });
    const w1 = (await call("GET", `/rental/vendors/${newP.id}/wallet`)).wallet;
    assert(Number(w1.balance) === 3300, "5000 top-up - 1200 commission - 500 challan = 3300, got " + w1.balance);
    const run = (await call("POST", "/rental/settlements/run")).run;
    const w2 = (await call("GET", `/rental/vendors/${newP.id}/wallet`)).wallet;
    assert(Number(run.total_paid) >= 1800 && Number(w2.balance) === 1500, "settlement pays down to the 1500 minimum");
    out.push("wallet: 5000 - 1200 - 500 = 3300; settlement paid 1800 keeping the 1500 minimum");

    // ---- 5. inquiry -> booking on a fleet car, numbered from the tenant prefix
    const inqA = await models.rental_inquiries.create({ tenant_id: TID, name: "Ravi Desai", phone: "9812300001", vehicle_type: "Sedan", pickup_at: at(0), return_at: at(26), pickup_location: "Testpur Hub", source: "website", lead_status: "new" });
    const opts = (await call("GET", `/rental/inquiries/${inqA.id}/options`)).options;
    const pick = opts.find((o) => o.vehicle.id === sedan.id);
    assert(pick && pick.available && pick.price && pick.price.base === 3600, "desk options show the car with its rate-card price");
    const conv = await call("POST", `/rental/inquiries/${inqA.id}/convert`, { vehicle_id: sedan.id });
    assert(/^TS-\d+$/.test(conv.booking.booking_no), "booking number from the tenant prefix, got " + conv.booking.booking_no);
    const inqA2 = await models.rental_inquiries.findByPk(inqA.id);
    const bkA = await models.rental_bookings.findByPk(conv.booking.id);
    const renter = await models.rider_users.findOne({ where: { tenant_id: TID, phone: "9812300001" } });
    assert(inqA2.lead_status === "won" && inqA2.booking_id === bkA.id && renter && bkA.customer_ref === renter.id, "inquiry won, linked, renter created from the lead");
    assert(Number(bkA.total) === 3780 && bkA.km_included === 300, "3600 + 5% GST = 3780, 300 km included");
    const again = await raw("POST", `/rental/inquiries/${inqA.id}/convert`, { vehicle_id: sedan.id });
    assert(again.status === 409, "a converted inquiry cannot be booked twice");
    out.push(`inquiry -> ${conv.booking.booking_no} on the fleet sedan: 3600 + GST = 3780, renter created, inquiry won; second convert 409`);

    // ---- 6. inquiry -> partner duty -> the first partner to accept WITH a car wins
    const inqB = await models.rental_inquiries.create({ tenant_id: TID, name: "Meera Shah", phone: "9812300002", vehicle_type: "SUV", pickup_at: at(48), return_at: at(72), pickup_location: "Testpur Hub", source: "phone", lead_status: "new" });
    await call("POST", `/rental/vendors/${joined.id}/topup`, { amount: 2000 });
    const push = await call("POST", `/rental/inquiries/${inqB.id}/push`, { vehicle_class: "SUV", city: "Testpur", vendor_rate: 5500, rate_plan_id: suvPlan.id });
    assert(push.notified === 2 && push.eligible === 2, "both approved partners with the minimum balance are offered the duty");
    const cars = (await call("GET", `/rental/duty-push/${push.push_id}/cars?vendor_id=${newP.id}`)).cars;
    assert(cars.length === 1 && cars[0].can_serve === false, "an unlisted partner car cannot serve yet");
    await models.rental_vehicle_config.update({ listed: 1 }, { where: { tenant_id: TID, vehicle_id: partnerSuv.id } });
    const wrong = await raw("POST", `/rental/duty-push/${push.push_id}/accept`, { vendor_id: newP.id, vehicle_id: sedan.id });
    assert(wrong.status === 403, "a partner cannot accept with a car that is not theirs");
    const won = await call("POST", `/rental/duty-push/${push.push_id}/accept`, { vendor_id: newP.id, vehicle_id: partnerSuv.id });
    assert(won.booking && /^TS-/.test(won.booking.booking_no), "accepting creates the booking on the partner's car");
    const late = await raw("POST", `/rental/duty-push/${push.push_id}/accept`, { vendor_id: joined.id, vehicle_id: partnerSuv.id });
    assert(late.status === 409, "the second partner is too late (409)");
    const bkB = await models.rental_bookings.findByPk(won.booking.id);
    const inqB2 = await models.rental_inquiries.findByPk(inqB.id);
    assert(bkB.vehicle_id === partnerSuv.id && bkB.source === "vendor" && inqB2.lead_status === "won" && inqB2.booking_id === bkB.id, "partner booking linked back to the inquiry");
    out.push(`push -> 2 partners notified; wrong car 403; first accept with its car -> ${won.booking.booking_no}; second partner 409`);

    // ---- 7. completion issues ONE loyalty code, prefixed from the tenant slug
    await ops.transitionBooking({ tenantId: TID, bookingId: bkA.id, to: "ready", actor: { kind: "test" } });
    bkA.status = "settlement"; await bkA.save();
    await ops.transitionBooking({ tenantId: TID, bookingId: bkA.id, to: "completed", actor: { kind: "test" } });
    const loy = require("./services/rental-loyalty");
    await loy.issueLoyalty({ tenantId: TID, customerRef: renter.id, bookingId: bkA.id, actor: { kind: "test" } }); // a replay must not issue twice
    const codes = await models.rental_loyalty_codes.findAll({ where: { tenant_id: TID, customer_ref: renter.id, kind: "loyalty" } });
    assert(codes.length === 1 && /^R6T5-[A-Z0-9]{4}$/.test(codes[0].code), "one loyalty code per completed booking, tenant prefix, got " + codes.map((c) => c.code).join(","));
    out.push(`completion issued exactly one code ${codes[0].code} (tenant prefix, replay-safe)`);

    // ---- 8. renter messages resolve to the rider (the customers master cannot see them)
    // confirmBooking already emitted rental.booking_confirmed for bkA; read what the Notification Center planned
    const planned = await models.notif_outbox.findAll({ where: { tenant_id: TID, event_key: "rental.booking_confirmed", entity_id: bkA.id } });
    const wa = planned.find((r) => r.channel === "whatsapp");
    assert(wa && String(wa.recipient_contact).endsWith("9812300001") && wa.recipient_role === "customer", "rental customer events now reach the renter's mobile: " + JSON.stringify(planned.map((r) => [r.channel, r.status, r.recipient_contact])));
    const vars = typeof wa.variables === "string" ? JSON.parse(wa.variables) : (wa.variables || {});
    assert(vars.reservation_no === bkA.booking_no && vars.vehicle_model === "Maruti Dzire" && vars.customer_name === "Ravi Desai", "booking variables filled for the template: " + JSON.stringify(vars));
    out.push(`Notification Center: rental.booking_confirmed -> renter ${wa.recipient_contact} on WhatsApp (${wa.status}) with reservation ${vars.reservation_no}, ${vars.vehicle_model}`);

    // ---- 9. Team: admins only, rental roles only, roles seeded before the login exists
    caller = { id: 999999, email: "sup@test", role: "ops_manager" };
    const denied = await raw("POST", "/rental/team", { name: "Sneaky", email: "sneaky@r6.test", password: "password123" });
    assert(denied.status === 403, "a non-admin cannot add team members (403)");
    caller = { id: 1, email: "owner@test", role: "org_owner" };
    const badRole = await raw("POST", "/rental/team", { name: "Boss", email: "boss@r6.test", password: "password123", role_key: "super" });
    assert(badRole.status === 400, "only rental role templates can be granted (400 for super)");
    const made = await call("POST", "/rental/team", { name: "Hub Supervisor", email: "hub@r6.test", password: "password123", location_ids: [hub.id] });
    const role = await models.roles.findOne({ where: { tenant_id: TID, key: "rental_location_supervisor" } });
    assert(made.user.role_key === "rental_location_supervisor" && role && !role.is_admin, "supervisor created on a seeded, non-admin role");
    out.push("Team: non-admin 403, non-rental role 400, supervisor created on the seeded Location Supervisor role");

    // ---- 10. public doors: inquiry intake + GPS webhook
    const noTenant = await raw("POST", "/intake/v1/inquiry", { tenant: "nope-nope", name: "X", phone: "9812300009" });
    assert(noTenant.status === 404, "unknown tenant is refused at the intake");
    const in1 = await raw("POST", "/intake/v1/inquiry", { tenant: SLUG, name: "Web Lead", phone: "98123 00010", vehicle_type: "SUV" });
    const in2 = await raw("POST", "/intake/v1/inquiry", { tenant: SLUG, name: "Web Lead", phone: "9812300010" });
    assert(in1.json.ok && in2.json.duplicate === true && in2.json.inquiry_id === in1.json.inquiry_id, "website lead lands once; a repeat within 10 minutes is the same lead");
    const badPhone = await raw("POST", "/intake/v1/inquiry", { tenant: SLUG, name: "Bad", phone: "12345" });
    assert(badPhone.status === 400, "an invalid mobile is refused");
    const g0 = await raw("POST", `/gps/v1/${SLUG}/generic`, { device_uid: "TS-GPS-1", lat: 23.03, lng: 72.51, speed_kmph: 40 }, { "X-Device-Key": "wrong" });
    const g1 = await raw("POST", `/gps/v1/${SLUG}/generic`, [{ device_uid: "TS-GPS-1", lat: 23.03, lng: 72.51, speed_kmph: 40 }, { device_uid: "TS-GPS-1", lat: 23.04, lng: 72.52, speed_kmph: 42 }], { "X-Device-Key": "k3y-r6-test" });
    const dev = await models.rental_gps_devices.findOne({ where: { tenant_id: TID, device_uid: "TS-GPS-1" } });
    assert(g0.status === 401 && g1.status === 200 && g1.json.accepted === 2 && dev, "GPS webhook: wrong key 401; right key accepts a batch and registers the device");
    out.push("public doors: intake 404 unknown tenant / 400 bad mobile / dedupes repeats; GPS webhook 401 bad key, batch of 2 accepted");

    // ---- 11. a car still out after its return time is not promised to anyone
    const lateCar = await mkCar("GJ01TS0002", "Honda City", "Sedan");
    const H = 3600000;
    const stuck = await models.rental_bookings.create({ tenant_id: TID, vehicle_id: lateCar.id, booking_no: "TS-LATE", pickup_at: new Date(Date.now() - 72 * H), return_at: new Date(Date.now() - 24 * H), status: "overdue" });
    const later = { pickupAt: new Date(Date.now() + 7 * 24 * H).toISOString(), returnAt: new Date(Date.now() + 8 * 24 * H).toISOString() };
    const held = await ops.checkAvailability({ tenantId: TID, vehicleId: lateCar.id, ...later });
    assert(held.available === false && held.conflict_booking_id === stuck.id, "an overdue car that is not back stays blocked, even a week out");
    const inqC = await models.rental_inquiries.create({ tenant_id: TID, name: "Late Test", phone: "9812300011", vehicle_type: "Sedan", pickup_at: later.pickupAt, return_at: later.returnAt, source: "phone", lead_status: "new" });
    const optC = (await call("GET", `/rental/inquiries/${inqC.id}/options`)).options.find((o) => o.vehicle.id === lateCar.id);
    assert(optC && optC.available === false, "the booking desk does not offer the overdue car");
    stuck.status = "inspection"; stuck.actual_return_at = new Date(); await stuck.save();
    const back = await ops.checkAvailability({ tenantId: TID, vehicleId: lateCar.id, ...later });
    assert(back.available === true, "once checked in, the car is free for the next customer");
    out.push("overdue car not back: blocked a week out and hidden from desk options; free again once checked in");

    console.log("R6 PASS");
    for (const o of out) console.log("  - " + o);
  } finally {
    server.close();
    await wipe();
    await sequelize.close();
  }
}

main().catch(async (e) => { console.error("R6 FAIL:", e.message); try { await wipe(); await sequelize.close(); } catch (_) {} process.exit(1); });
