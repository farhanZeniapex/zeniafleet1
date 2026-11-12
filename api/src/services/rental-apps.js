"use strict";
/**
 * Rental booking desk: the shared read models and the cross-door operations
 * behind the customer app (/cust/v1), the partner app (/ven/v1 vendors and
 * /sup/v1 supervisors) and the admin console.
 *
 * One rule: every door builds "a booking as this person sees it" through the
 * functions here, from the same rows, so the customer, the vendor, the
 * supervisor and the office can never disagree about a trip.
 *
 * Nothing here re-implements the engine. Availability, pricing, the state
 * machine, handover, return and settlement stay in rental-ops; the vendor
 * wallet and buzzer stay in rental-vendor. This file composes them.
 */
const { Op } = require("sequelize");
const { sequelize, models } = require("../db");
const ops = require("./rental-ops");

const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const ms = (d) => (d ? new Date(d).getTime() : 0);
const num = (v) => (v == null ? null : Number(v));

const ON_RENT = ["handover", "active", "extension_requested", "overdue"];
const UPCOMING = ["draft", "pending_kyc", "pending_payment", "confirmed", "ready"];
const CLOSED = ["returned", "inspection", "settlement", "completed", "cancelled", "no_show"];
const LATE_GRACE_MIN = 30;
const FUEL_PRICE_DEFAULT = 100; // rupees per litre when the tenant has not set one

// ---------------------------------------------------------------- car classes
/** hatch | sedan | suv | muv | lux, from vehicle_class or the model name. */
function carClass(vehicleClass, brandModel) {
  const c = String(vehicleClass || "").toLowerCase();
  const m = String(brandModel || "").toLowerCase();
  if (/lux|premium|bmw|audi|merc|jaguar|volvo|lexus/.test(c + " " + m)) return "lux";
  if (/muv|innova|ertiga|xl6|carnival|hycross|marazzo|carens/.test(c + " " + m)) return "muv";
  if (/suv|creta|seltos|venue|brezza|nexon|harrier|safari|thar|xuv|scorpio|fortuner|gloster|sonet|kushaq|taigun|hector/.test(c + " " + m)) return "suv";
  if (/hatch|swift|baleno|i20|i10|alto|wagon|tiago|polo|glanza|celerio|altroz/.test(c + " " + m)) return "hatch";
  if (/sedan|dzire|city|verna|virtus|slavia|ciaz|amaze|aura|etios/.test(c + " " + m)) return "sedan";
  return c.includes("7") ? "muv" : "sedan";
}
const CLASS_LABEL = { hatch: "Hatchback", sedan: "Sedan", suv: "SUV", muv: "MUV 7 seat", lux: "Luxury" };
const TANK_L = { hatch: 37, sedan: 40, suv: 50, muv: 55, lux: 60 };

/** 12 hr | 24 hr | Multi-day | Weekly | Monthly, from the rental window (matches the admin). */
function bookingType(pickupAt, returnAt) {
  if (!pickupAt || !returnAt) return { key: "h24", label: "24 hr" };
  const hrs = (ms(returnAt) - ms(pickupAt)) / 36e5;
  if (hrs <= 14) return { key: "h12", label: "12 hr" };
  if (hrs <= 30) return { key: "h24", label: "24 hr" };
  if (hrs < 24 * 7) return { key: "multi", label: "Multi-day" };
  if (hrs < 24 * 30) return { key: "week", label: "Weekly" };
  return { key: "month", label: "Monthly lease" };
}

// Status words a customer understands, with a tone for the pill.
const CUSTOMER_STATUS = {
  draft: ["Awaiting confirmation", "warn"], pending_kyc: ["Awaiting KYC", "warn"], pending_payment: ["Awaiting payment", "warn"],
  confirmed: ["Confirmed", "info"], ready: ["Ready for pickup", "info"], handover: ["Handover in progress", "acc"],
  active: ["On trip", "ok"], extension_requested: ["Extension requested", "warn"], overdue: ["Overdue", "bad"],
  returned: ["Returned", "info"], inspection: ["Returned, bill in progress", "info"], settlement: ["Settling", "info"],
  completed: ["Completed", "ok"], cancelled: ["Cancelled", "bad"], no_show: ["No show", "bad"],
};
function stageOf(status) {
  if (ON_RENT.includes(status)) return "on_trip";
  if (UPCOMING.includes(status)) return "upcoming";
  return "past";
}

// ---------------------------------------------------------------- vehicles
/** Card data for a set of vehicle ids: model, class, seats, fuel, gearbox, home, photo, owner. */
async function vehicleMap(tenantId, ids) {
  const vids = [...new Set((ids || []).filter(Boolean).map(Number))];
  if (!vids.length) return {};
  const [vehs, cfgs, states, locs, photos] = await Promise.all([
    models.fleet_vehicles.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: vids } } }),
    models.rental_vehicle_config.findAll({ where: { tenant_id: tenantId, vehicle_id: { [Op.in]: vids } } }),
    models.rental_vehicle_state.findAll({ where: { tenant_id: tenantId, vehicle_id: { [Op.in]: vids } } }),
    models.rental_locations.findAll({ where: { tenant_id: tenantId } }),
    models.documents.findAll({ where: { tenant_id: tenantId, owner_type: "rental_photo", owner_id: { [Op.in]: vids }, slot: "front" }, attributes: ["id", "owner_id"] }),
  ]);
  const vendorIds = [...new Set(vehs.filter((v) => v.ownership === "vendor" && v.vendor_id).map((v) => v.vendor_id))];
  // partner cars belong to a Vendor Master row (the same vendor corporate and ETMS use)
  const vendors = vendorIds.length ? await models.vendors.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: vendorIds } }, attributes: ["id", "name", "phone", "vendor_code"] }) : [];
  const cBy = Object.fromEntries(cfgs.map((c) => [c.vehicle_id, c]));
  const sBy = Object.fromEntries(states.map((s) => [s.vehicle_id, s]));
  const lBy = Object.fromEntries(locs.map((l) => [l.id, l]));
  const pBy = Object.fromEntries(photos.map((p) => [p.owner_id, p.id]));
  const venBy = Object.fromEntries(vendors.map((v) => [v.id, v]));
  const out = {};
  for (const v of vehs) {
    const cfg = cBy[v.id] || {}; const st = sBy[v.id] || {}; const home = cfg.branch_id != null ? lBy[cfg.branch_id] : null;
    const cls = carClass(v.vehicle_class, v.brand_model);
    const vendor = v.ownership === "vendor" && v.vendor_id ? venBy[v.vendor_id] || null : null;
    out[v.id] = {
      id: v.id, registration_number: v.registration_number, brand_model: v.brand_model,
      vehicle_class: v.vehicle_class, class_key: cls, class_label: CLASS_LABEL[cls],
      seats: v.seats, fuel_type: v.fuel_type, transmission: cfg.transmission || "manual",
      home_location_id: cfg.branch_id ?? null, home_location: home ? home.name : null,
      home_lat: home && home.lat != null ? Number(home.lat) : null, home_lng: home && home.lng != null ? Number(home.lng) : null,
      rental_status: st.rental_status || "available", listed: !!cfg.listed,
      current_km: st.current_km != null ? Number(st.current_km) : null, fuel_level: st.fuel_level != null ? Number(st.fuel_level) : null,
      fuel_policy: cfg.fuel_policy || "full_to_full", allowed_km_day: cfg.allowed_km_day ?? null, unlimited_km: !!cfg.unlimited_km,
      photo_doc_id: pBy[v.id] || null,
      owner: vendor ? { kind: "partner", vendor_id: vendor.id, name: vendor.name, vendor_code: vendor.vendor_code } : { kind: "fleet" },
    };
  }
  return out;
}

// ---------------------------------------------------------------- booking views
function summary(b, veh) {
  const [label, tone] = CUSTOMER_STATUS[b.status] || [b.status, "ink"];
  return {
    id: b.id, booking_no: b.booking_no, status: b.status, status_label: label, tone, stage: stageOf(b.status),
    pickup_at: b.pickup_at, return_at: b.return_at, actual_return_at: b.actual_return_at || null,
    type: bookingType(b.pickup_at, b.return_at), source: b.source,
    pickup_location: b.pickup_location || (veh && veh.home_location) || null,
    total: num(b.total), deposit_amount: num(b.deposit_amount), km_included: b.km_included ?? null,
    vehicle: veh || null, customer_ref: b.customer_ref,
  };
}

async function bookingSummaries(tenantId, bookings) {
  const vm = await vehicleMap(tenantId, bookings.map((b) => b.vehicle_id));
  return bookings.map((b) => summary(b, vm[b.vehicle_id]));
}

/** Fuel tank size + fuel price used by the return auto calculation. */
async function fuelBasis(tenantId, veh) {
  let price = FUEL_PRICE_DEFAULT;
  try { const cfg = await require("./rental-config").getConfig(tenantId); if (cfg.flags && Number(cfg.flags.fuel_price_per_litre) > 0) price = Number(cfg.flags.fuel_price_per_litre); } catch (_) { /* default */ }
  return { capacity_l: TANK_L[(veh && veh.class_key) || "sedan"] || 40, price_per_litre: price };
}

/** Late return charge suggestion: hours past return_at beyond the 30 minute grace. */
async function lateCharge({ tenantId, booking, at = new Date() }) {
  const over = (ms(at) - ms(booking.return_at)) / 3600000 - LATE_GRACE_MIN / 60;
  if (!(over > 0)) return { hours: 0, amount: 0, label: null };
  const plan = booking.rate_plan_id ? await models.rental_rate_plans.findOne({ where: { tenant_id: tenantId, id: booking.rate_plan_id } }) : null;
  if (!plan) return { hours: Math.ceil(over), amount: 0, label: `${Math.ceil(over)} hr late` };
  let packages = false;
  try { const cfg = await require("./rental-config").getConfig(tenantId); packages = cfg.flags && cfg.flags.pricing_model === "packages"; } catch (_) { /* no */ }
  if (packages) { const pk = ops.packagePrice(plan, over, { continuation: true }); return { hours: Math.ceil(over), amount: pk.base, label: pk.label }; }
  const xh = Number(plan.extra_hour_rate || 0);
  return { hours: Math.ceil(over), amount: r2(Math.ceil(over) * xh), label: `${Math.ceil(over)} extra hr` };
}

/**
 * The full booking file. audience: "customer" | "supervisor" | "vendor".
 * Customers get their own trip; supervisors get the operator view with the
 * gates and allowed actions; vendors get the duty view (no customer PII).
 */
async function bookingFile({ tenantId, bookingId, audience = "customer" }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId }, include: [{ model: models.rental_booking_items }] });
  if (!b) throw new ops.OpError(404, "NOT_FOUND", "Booking not found");
  const vm = await vehicleMap(tenantId, [b.vehicle_id]);
  const veh = vm[b.vehicle_id] || null;
  const [agreement, deposit, inspections, kmLog, fuelTxn, damages, extensions, settlement, invoice, payments, alerts, kyc, plan, customer] = await Promise.all([
    models.rental_agreements.findOne({ where: { tenant_id: tenantId, booking_id: b.id } }),
    models.rental_deposits.findOne({ where: { tenant_id: tenantId, booking_id: b.id } }),
    models.rental_inspections.findAll({ where: { tenant_id: tenantId, booking_id: b.id }, order: [["id", "ASC"]] }),
    models.rental_km_logs.findOne({ where: { tenant_id: tenantId, booking_id: b.id } }),
    models.rental_fuel_txns.findOne({ where: { tenant_id: tenantId, booking_id: b.id, kind: "settlement" } }),
    models.rental_damages.findAll({ where: { tenant_id: tenantId, booking_id: b.id } }),
    models.rental_extensions.findAll({ where: { tenant_id: tenantId, booking_id: b.id }, order: [["id", "ASC"]] }),
    models.rental_settlements.findOne({ where: { tenant_id: tenantId, booking_id: b.id }, order: [["id", "DESC"]] }),
    models.rental_invoices.findOne({ where: { tenant_id: tenantId, booking_id: b.id }, order: [["id", "DESC"]] }),
    models.rental_payments.findAll({ where: { tenant_id: tenantId, booking_id: b.id }, order: [["id", "ASC"]] }),
    models.rental_alerts.findAll({ where: { tenant_id: tenantId, booking_id: b.id }, order: [["id", "DESC"]], limit: 20 }),
    b.customer_ref ? models.rental_customer_kyc.findOne({ where: { tenant_id: tenantId, customer_ref: b.customer_ref } }) : null,
    b.rate_plan_id ? models.rental_rate_plans.findOne({ where: { tenant_id: tenantId, id: b.rate_plan_id } }) : null,
    b.customer_ref ? models.rider_users.findOne({ where: { tenant_id: tenantId, id: b.customer_ref } }) : null,
  ]);
  const ho = inspections.find((i) => i.kind === "handover") || null;
  const rt = inspections.find((i) => i.kind === "return") || null;
  const photos = await models.documents.findAll({ where: { tenant_id: tenantId, owner_type: "rental_trip_photo", owner_id: b.id }, attributes: ["id", "slot", "created_at"], order: [["id", "ASC"]] });
  const kycGate = b.customer_ref ? await ops.kycGate({ tenantId, customerRef: b.customer_ref, onDate: b.pickup_at, minAge: null }) : [];
  const received = payments.filter((p) => !p.is_deposit && ["received", "captured", "paid", "success"].includes(String(p.pay_status || "").toLowerCase())).reduce((s, p) => s + Number(p.amount || 0), 0);
  const submitted = payments.filter((p) => !p.is_deposit && p.pay_status === "submitted").reduce((s, p) => s + Number(p.amount || 0), 0);
  const balanceDue = settlement ? r2(Math.max(0, Number(settlement.net_balance || 0) - received)) : null;
  const pendingExt = extensions.find((e) => e.ext_status === "requested") || null;

  // the customer journey, one list, done / now / todo
  const agreed = !!(agreement && agreement.accepted);
  const kycOk = kyc ? kyc.kyc_status === "verified" : false;
  const after = (st) => !UPCOMING.includes(st) && !["cancelled", "no_show"].includes(st);
  const steps = [
    { key: "confirmed", label: "Booking confirmed", detail: b.source === "vendor" ? "Car supplied by a partner" : "Rate agreed on call", done: !["draft", "pending_kyc", "pending_payment"].includes(b.status), at: b.created_at },
    { key: "kyc", label: "KYC documents", detail: kycOk ? "Driving licence verified" : (kyc && kyc.kyc_status === "submitted" ? "Submitted, being checked" : "Driving licence, Aadhaar (DigiLocker) and PAN"), done: kycOk, at: kyc && kyc.verified_at },
    { key: "agreement", label: "Digital agreement", detail: agreed ? `Signed by ${agreement.signed_by || "customer"}` : "Sign with a one time code", done: agreed, at: agreement && agreement.signed_at },
    { key: "handover", label: "Handover at hub", detail: ho ? `Odometer ${ho.odo_km ?? "-"} km, fuel ${ho.fuel_level ?? "-"}%` : "Odometer photo, fuel level, damage check", done: !!ho, at: ho && ho.created_at },
    { key: "on_rent", label: "On rent", detail: ON_RENT.includes(b.status) ? "Live support, extension on request" : (rt ? "Trip finished" : "Starts at handover"), done: !!rt || ["completed", "settlement", "inspection", "returned"].includes(b.status), at: ho && ho.created_at },
    { key: "return", label: "Return and bill", detail: rt ? `Odometer ${rt.odo_km ?? "-"} km, fuel ${rt.fuel_level ?? "-"}%` : "Extras calculated automatically", done: !!rt, at: rt && rt.created_at },
    { key: "settled", label: "Settled", detail: settlement ? `Deposit refund ${Number(deposit?.refunded_amount || 0) > 0 ? "processed" : "adjusted"}, loyalty code issued` : "Deposit refunded, loyalty code issued", done: b.status === "completed", at: settlement && settlement.created_at },
  ];
  if (["cancelled", "no_show"].includes(b.status)) steps.forEach((s) => { if (!s.done) s.skipped = true; });
  const nowIdx = steps.findIndex((s) => !s.done && !s.skipped);
  steps.forEach((s, i) => { s.state = s.done ? "done" : (i === nowIdx ? "now" : "todo"); });

  // what the customer should do next
  let nextStep = null;
  if (["confirmed", "ready"].includes(b.status)) {
    if (!kycOk) nextStep = { key: "kyc", label: "Complete KYC documents" };
    else if (!agreed) nextStep = { key: "agreement", label: "Sign the rental agreement" };
    else nextStep = { key: "pickup", label: `Pick up at ${b.pickup_location || veh?.home_location || "the hub"}` };
  } else if (ON_RENT.includes(b.status)) nextStep = { key: "trip", label: "Trip in progress" };
  else if (b.status === "completed" && balanceDue > 0) nextStep = { key: "pay", label: "Pay the balance" };

  const file = {
    booking: { ...summary(b, veh), subtotal: num(b.subtotal), tax: num(b.tax), discount: num(b.discount), notes: audience === "customer" ? null : b.notes, created_at: b.created_at },
    items: (b.rental_booking_items || []).map((i) => ({ kind: i.kind, description: i.description, qty: i.qty, amount: num(i.amount) })),
    plan: plan ? {
      name: plan.name, gst_pct: num(plan.gst_pct), extra_km_rate: num(plan.extra_km_rate), extra_hour_rate: num(plan.extra_hour_rate),
      km_allowance_day: plan.km_allowance_day, unlimited_km: !!plan.unlimited_km,
      ...(audience === "supervisor" ? { daily_rate: num(plan.daily_rate), twelve_hr_rate: num(plan.hourly_rate) } : {}),
    } : null,
    kyc: kyc ? { status: kyc.kyc_status, dl_verified: !!kyc.dl_verified, risk_status: kyc.risk_status } : { status: "none", dl_verified: false, risk_status: "normal" },
    kyc_gate: kycGate,
    agreement: { signed: agreed, signed_at: agreement ? agreement.signed_at : null, signed_by: agreement ? agreement.signed_by : null, number: `YT-AGR-${b.booking_no}` },
    deposit: { required: num(b.deposit_amount) || 0, held: deposit ? num(deposit.held_amount) : 0, method: deposit ? deposit.method : null, state: deposit ? deposit.deposit_state : "none", adjusted: deposit ? num(deposit.adjusted_amount) : 0, refunded: deposit ? num(deposit.refunded_amount) : 0 },
    handover: ho ? { odo_km: ho.odo_km, fuel_level: ho.fuel_level, at: ho.created_at, by: ho.inspector_id } : null,
    return: rt ? { odo_km: rt.odo_km, fuel_level: rt.fuel_level, at: rt.created_at, by: rt.inspector_id } : null,
    photos: photos.map((p) => ({ id: p.id, slot: p.slot })),
    charges: rt ? {
      km: kmLog ? { total_km: kmLog.total_km, included: kmLog.included_km, extra_km: kmLog.extra_km, amount: num(kmLog.extra_charge) } : null,
      fuel: fuelTxn ? { start: num(fuelTxn.start_fuel), end: num(fuelTxn.end_fuel), litres: num(fuelTxn.difference_l), amount: num(fuelTxn.adjustment_amt) } : null,
      damages: damages.map((d) => ({ part: d.part, severity: d.severity, amount: num(d.amount), status: d.claim_status })),
    } : null,
    settlement: settlement ? {
      rental: num(b.subtotal), extra_km: num(settlement.extra_km_amt), fuel: num(settlement.fuel_amt), damage: num(settlement.damage_amt),
      late: num(settlement.late_amt), cleaning: num(settlement.cleaning_amt), taxable: num(settlement.gross), gst: num(settlement.tax),
      discount: num(settlement.discount), total: invoice ? num(invoice.total) : null, advance_paid: num(settlement.advance_paid),
      deposit_adjusted: num(settlement.deposit_adj), balance_after_deposit: num(settlement.net_balance), at: settlement.created_at,
    } : null,
    invoice: invoice ? { invoice_no: invoice.invoice_no, taxable: num(invoice.taxable), cgst: num(invoice.cgst), sgst: num(invoice.sgst), igst: num(invoice.igst), total: num(invoice.total), sac: invoice.sac_code, at: invoice.created_at } : null,
    payments: payments.map((p) => ({ id: p.id, amount: num(p.amount), method: p.method, status: p.pay_status, ref: p.ref, deposit: !!p.is_deposit, at: p.created_at })),
    balance_due: balanceDue, paid: r2(received), submitted: r2(submitted),
    extension: pendingExt ? { id: pendingExt.id, new_return_at: pendingExt.new_return_at, status: pendingExt.ext_status, requested_at: pendingExt.created_at } : null,
    extensions: extensions.map((e) => ({ id: e.id, old_return_at: e.old_return_at, new_return_at: e.new_return_at, status: e.ext_status, amount: num(e.extra_amount) })),
    alerts: alerts.map((a) => ({ id: a.id, kind: a.kind, severity: a.severity, detail: a.detail, at: a.at || a.created_at, acknowledged: !!a.acknowledged })),
    timeline: steps, next_step: nextStep,
  };
  if (audience === "supervisor") {
    file.customer = customer ? { id: customer.id, name: customer.name, phone: customer.phone, email: customer.email } : null;
    file.actions = supervisorActions(b, { agreed, kycGate, deposit, ho, rt, settlement, pendingExt });
    if (rt && !settlement) file.late_suggestion = await lateCharge({ tenantId, booking: b, at: b.actual_return_at || new Date() });
    file.fuel_basis = await fuelBasis(tenantId, veh);
  } else if (audience === "vendor") {
    // A partner sees the DUTY only (ported from Yug P0, 5c5120b): the car, the
    // window, operational readings and photos, and a masked customer contact.
    // Never the renter's full name, notes, payments, or the customer's pricing,
    // deposit, invoice or balance, which would reveal the operator's margin over
    // the agreed partner rate. The partner's own payout comes from the wallet.
    file.customer = customer ? { name: String(customer.name || "").split(" ")[0], phone_last4: String(customer.phone || "").slice(-4) } : null;
    delete file.booking.customer_ref;
    delete file.booking.total; delete file.booking.subtotal; delete file.booking.tax; delete file.booking.discount; delete file.booking.deposit_amount;
    file.booking.notes = null;
    file.plan = plan ? { km_allowance_day: plan.km_allowance_day, unlimited_km: !!plan.unlimited_km } : null;
    delete file.items; delete file.deposit; delete file.settlement; delete file.invoice;
    delete file.balance_due; delete file.paid; delete file.submitted; delete file.kyc_gate;
    file.kyc = { status: (kyc ? kyc.kyc_status : "none") === "verified" ? "verified" : "pending" }; // done or not, no details
    file.agreement = { signed: agreed, number: file.agreement.number };
    const ag = steps.find((s) => s.key === "agreement"); if (ag) ag.detail = agreed ? "Signed by the customer" : "Customer to sign";
    const settled = steps.find((s) => s.key === "settled"); if (settled) settled.detail = settled.done ? "Trip settled" : "Settled after return";
    const conf = steps.find((s) => s.key === "confirmed"); if (conf) conf.detail = "Duty assigned to you";
    const ALERT_TEXT = { sos: "The customer raised an SOS; the control room is handling it", extension_request: "The customer asked for more time; the office decides", overdue: "The car is past its return time" };
    file.alerts = file.alerts.map((x) => ({ ...x, detail: ALERT_TEXT[x.kind] || String(x.kind || "alert").replace(/_/g, " ") }));
    file.payments = []; // a partner never sees the customer's payments
    if (file.charges) file.charges = { km: file.charges.km ? { total_km: file.charges.km.total_km, extra_km: file.charges.km.extra_km } : null, fuel: file.charges.fuel ? { start: file.charges.fuel.start, end: file.charges.fuel.end } : null, damages: (file.charges.damages || []).map((d) => ({ part: d.part, severity: d.severity })) };
    delete file.extensions;
  }
  return file;
}

/** What a supervisor may do next on this booking, in order. */
function supervisorActions(b, { agreed, kycGate, deposit, ho, rt, settlement, pendingExt }) {
  const acts = [];
  const need = Number(b.deposit_amount || 0);
  if (b.status === "confirmed") acts.push("mark_ready");
  if (["confirmed", "ready"].includes(b.status)) {
    if (kycGate.length) acts.push("verify_kyc");
    if (need > 0 && !(deposit && Number(deposit.held_amount || 0) >= need)) acts.push("collect_deposit");
    if (!agreed) acts.push("agreement_otp");
    if (b.status === "ready" && !kycGate.length && agreed && !(need > 0 && !(deposit && Number(deposit.held_amount || 0) >= need))) acts.push("handover");
    acts.push("cancel");
  }
  if (["active", "overdue", "extension_requested"].includes(b.status)) { acts.push("return"); acts.push("extend"); }
  if (pendingExt) acts.push("decide_extension");
  if (b.status === "inspection" && rt && !settlement) acts.push("settle");
  return acts;
}

// ---------------------------------------------------------------- customers
/** Find the customer for a phone, or create one (a website lead the office converts). */
async function findOrCreateCustomer({ tenantId, phone, name, email }) {
  phone = String(phone || "").replace(/\s/g, "");
  if (!phone) throw new ops.OpError(400, "NO_PHONE", "a phone number is needed to create the customer");
  let u = await models.rider_users.findOne({ where: { tenant_id: tenantId, phone } });
  if (!u) {
    const bcrypt = require("bcryptjs");
    u = await models.rider_users.create({
      tenant_id: tenantId, name: name || `Guest ${phone.slice(-4)}`, phone,
      email: email || `${phone.replace(/\D/g, "")}@rental.local`,
      password_hash: bcrypt.hashSync("!" + Math.random().toString(36).slice(2), 8),
    });
    await ops.upsertKyc({ tenantId, customerRef: u.id, fields: {}, actor: { kind: "system", id: "convert" } });
  }
  return u;
}

/** The tenant's home city: the first City node of the location tree (null if none). */
async function defaultCity(tenantId) {
  const c = await models.rental_locations.findOne({ where: { tenant_id: tenantId, kind: "city" }, order: [["id", "ASC"]] }).catch(() => null);
  return c ? c.name : null;
}

// ---------------------------------------------------------------- inquiries
const SLA_AMBER_MIN = 30, SLA_RED_MIN = 120;
function slaOf(inq) {
  if (!["new", "open"].includes(inq.lead_status)) return { state: "done", minutes: null };
  const mins = Math.floor((Date.now() - ms(inq.created_at)) / 60000);
  return { state: mins >= SLA_RED_MIN ? "red" : mins >= SLA_AMBER_MIN ? "amber" : "green", minutes: mins };
}
function inquiryView(inq) {
  return {
    id: inq.id, name: inq.name, phone: inq.phone, customer_ref: inq.customer_ref, vehicle_type: inq.vehicle_type, vehicle_id: inq.vehicle_id,
    pickup_location: inq.pickup_location, pickup_at: inq.pickup_at, return_at: inq.return_at, notes: inq.notes,
    lead_status: inq.lead_status, source: inq.source, booking_id: inq.booking_id, created_at: inq.created_at, contacted_at: inq.contacted_at,
    type: bookingType(inq.pickup_at, inq.return_at), sla: slaOf(inq),
  };
}

/** Rate-card price for a car on a window, as the office sees it before agreeing on the call. */
async function priceFor({ tenantId, vehicleId, pickupAt, returnAt, ratePlanId }) {
  const veh = (await vehicleMap(tenantId, [vehicleId]))[vehicleId];
  if (!veh) throw new ops.OpError(404, "NOT_FOUND", "vehicle not found");
  let planId = ratePlanId;
  if (!planId) { const p = await ops.pickRatePlan({ tenantId, vehicleId, vehicleClass: veh.vehicle_class, locationId: veh.home_location_id }); planId = p ? p.id : null; }
  if (!planId) throw new ops.OpError(422, "NO_RATE_PLAN", "no rate plan resolves for this car; add one on the rate card");
  const priced = await ops.priceBooking({ tenantId, vehicleId, ratePlanId: planId, pickupAt, returnAt });
  const plan = await models.rental_rate_plans.findOne({ where: { tenant_id: tenantId, id: planId } });
  return { rate_plan_id: planId, plan_name: plan.name, package: priced.package, base: priced.base, gst_pct: priced.gst_pct, tax: priced.tax, total: priced.total, deposit: priced.deposit, km_included: priced.km_included, extra_km_rate: num(plan.extra_km_rate), extra_hour_rate: num(plan.extra_hour_rate), vehicle: veh };
}

/**
 * Convert an inquiry into a confirmed booking on a fleet car. The rate agreed on
 * the call defaults to the rate card; the office may type a different base
 * (agreed_base). A loyalty or referral code is applied to the base fare.
 */
async function convertInquiry({ tenantId, inquiryId, vehicleId, ratePlanId, agreedBase, loyaltyCode, depositAmount, pickupAt, returnAt, pickupLocation, actor }) {
  const inq = await models.rental_inquiries.findOne({ where: { tenant_id: tenantId, id: inquiryId } });
  if (!inq) throw new ops.OpError(404, "NOT_FOUND", "inquiry not found");
  if (inq.lead_status === "won" && inq.booking_id) {
    const existing = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: inq.booking_id } });
    if (existing && !["cancelled", "no_show"].includes(existing.status)) throw new ops.OpError(409, "ALREADY_CONVERTED", `already booked as ${existing.booking_no}`);
  }
  if (!vehicleId) throw new ops.OpError(400, "NO_VEHICLE", "choose a car");
  const pAt = pickupAt || inq.pickup_at, rAt = returnAt || inq.return_at;
  if (!pAt || !rAt) throw new ops.OpError(400, "NO_WINDOW", "pickup and return time are required");
  const cust = inq.customer_ref ? await models.rider_users.findOne({ where: { tenant_id: tenantId, id: inq.customer_ref } }) : await findOrCreateCustomer({ tenantId, phone: inq.phone, name: inq.name, email: inq.email });
  if (!cust) throw new ops.OpError(404, "NOT_FOUND", "customer not found");

  const q = await priceFor({ tenantId, vehicleId, pickupAt: pAt, returnAt: rAt, ratePlanId });
  // a partner's car is only booked through a duty the partner accepts, never allotted directly
  if (q.vehicle.owner && q.vehicle.owner.kind === "partner") throw new ops.OpError(409, "PARTNER_CAR", "This car belongs to a partner. Send the duty to partners instead.");
  let base = agreedBase != null && agreedBase !== "" ? r2(agreedBase) : q.base;
  let codeApplied = null;
  if (loyaltyCode) {
    const loy = require("./rental-loyalty");
    codeApplied = await loy.previewCode({ tenantId, code: loyaltyCode, customerRef: cust.id, baseFare: base });
    base = r2(base - codeApplied.discount);
  }
  const tax = r2(base * (q.gst_pct || 0) / 100);
  const total = r2(base + tax);
  const deposit = depositAmount != null && depositAmount !== "" ? Number(depositAmount) : (q.deposit || 0);

  const { booking } = await ops.confirmBooking({
    tenantId, vehicleId, customerRef: cust.id, ratePlanId: q.rate_plan_id, pickupAt: pAt, returnAt: rAt,
    kmIncluded: q.km_included, depositAmount: deposit, subtotal: base, tax, total, source: "inquiry",
    pickupLocation: pickupLocation || inq.pickup_location || q.vehicle.home_location,
    idempotencyKey: `inq-${tenantId}-${inquiryId}-${vehicleId}-${ms(pAt)}`, actor,
  });
  const items = [{ kind: "base", description: `Rental ${q.package || ""}`.trim() + (agreedBase != null && agreedBase !== "" && r2(agreedBase) !== q.base ? " (agreed on call)" : ""), qty: 1, rate: codeApplied ? r2(base + codeApplied.discount) : base, amount: codeApplied ? r2(base + codeApplied.discount) : base }];
  if (codeApplied) items.push({ kind: "discount", description: `Code ${codeApplied.code} (${codeApplied.pct}%)`, qty: 1, rate: -codeApplied.discount, amount: -codeApplied.discount });
  const hasItems = await models.rental_booking_items.count({ where: { tenant_id: tenantId, booking_id: booking.id } });
  if (!hasItems) await models.rental_booking_items.bulkCreate(items.map((it) => ({ tenant_id: tenantId, booking_id: booking.id, ...it })));
  if (codeApplied) { try { await require("./rental-loyalty").redeem({ tenantId, code: codeApplied.code, customerRef: cust.id, bookingId: booking.id, baseFare: r2(base + codeApplied.discount), actor }); } catch (_) { /* already used on a retry */ } }

  inq.lead_status = "won"; inq.booking_id = booking.id; inq.customer_ref = cust.id; inq.vehicle_id = vehicleId;
  if (!inq.contacted_at) inq.contacted_at = new Date();
  inq.updated_at = new Date(); await inq.save();
  await ops.audit(tenantId, actor, "rental_inquiry", inq.id, "convert", null, { booking_id: booking.id, booking_no: booking.booking_no, vehicle_id: vehicleId, total });
  return { booking, quote: { ...q, agreed_base: base, tax, total, deposit, code: codeApplied } };
}

/**
 * No fleet car free (or the office prefers a partner): broadcast the duty. The
 * booking is created when a vendor accepts with one of their cars.
 */
async function pushInquiry({ tenantId, inquiryId, vehicleClass, city, vendorRate, customerBase, ratePlanId, pickupLocation, locationId, actor }) {
  const vend = require("./rental-vendor");
  const inq = await models.rental_inquiries.findOne({ where: { tenant_id: tenantId, id: inquiryId } });
  if (!inq) throw new ops.OpError(404, "NOT_FOUND", "inquiry not found");
  if (!inq.pickup_at || !inq.return_at) throw new ops.OpError(400, "NO_WINDOW", "the inquiry needs pickup and return times before a duty can go out");
  const cust = inq.customer_ref ? await models.rider_users.findOne({ where: { tenant_id: tenantId, id: inq.customer_ref } }) : await findOrCreateCustomer({ tenantId, phone: inq.phone, name: inq.name, email: inq.email });
  const cls = vehicleClass || inq.vehicle_type || null;
  const r = await vend.createPush({ tenantId, bookingId: null, locationId: locationId || null, city: city || await defaultCity(tenantId), vehicleClass: cls, pickupAt: inq.pickup_at, returnAt: inq.return_at, vendorRate: vendorRate || null, actor });
  r.push.inquiry_id = inq.id; r.push.customer_ref = cust.id; r.push.rate_plan_id = ratePlanId || null;
  r.push.customer_total = customerBase != null && customerBase !== "" ? r2(customerBase) : null;
  r.push.pickup_location = pickupLocation || inq.pickup_location || null; r.push.updated_at = new Date();
  await r.push.save();
  inq.lead_status = "booking_pending"; inq.customer_ref = cust.id; if (!inq.contacted_at) inq.contacted_at = new Date(); inq.updated_at = new Date(); await inq.save();
  await ops.audit(tenantId, actor, "rental_inquiry", inq.id, "push", null, { push_id: r.push.id, notified: r.notified, eligible: r.eligible });
  return r;
}

/** A vendor's cars that can serve a duty (listed, their own, class match, free for the window). */
async function vendorCarsFor({ tenantId, vendorId, push }) {
  const vehs = await models.fleet_vehicles.findAll({ where: { tenant_id: tenantId, ownership: "vendor", vendor_id: vendorId } });
  const vm = await vehicleMap(tenantId, vehs.map((v) => v.id));
  const want = push && push.vehicle_class ? carClass(push.vehicle_class, "") : null;
  const out = [];
  for (const v of vehs) {
    const card = vm[v.id]; if (!card) continue;
    let ok = card.listed, reason = card.listed ? null : "not approved for rental yet";
    if (ok && want && card.class_key !== want) { ok = false; reason = `duty needs ${CLASS_LABEL[want]}`; }
    if (ok && push && push.pickup_at && push.return_at) { const a = await ops.checkAvailability({ tenantId, vehicleId: v.id, pickupAt: push.pickup_at, returnAt: push.return_at }); if (!a.available) { ok = false; reason = a.reason; } }
    out.push({ ...card, can_serve: ok, reason });
  }
  return out;
}

/**
 * The vendor accepts a duty. For a customer deal (push carries inquiry_id) the
 * vendor must name one of their cars: first accept wins the duty (row lock in
 * acceptPush), then the booking is created on that car under the availability
 * lock. If the car was taken in between, the duty reopens for everyone else.
 */
async function vendorAcceptDuty({ tenantId, pushId, vendorId, vehicleId }) {
  const vend = require("./rental-vendor");
  const push = await models.rental_duty_push.findOne({ where: { tenant_id: tenantId, id: pushId } });
  if (!push) throw new ops.OpError(404, "NOT_FOUND", "duty not found");
  // a closed duty answers "taken" / "expired" before anything about the car
  if (push.status !== "open") throw new ops.OpError(409, "TAKEN", "this duty is no longer open");
  if (push.accept_deadline && new Date(push.accept_deadline) < new Date()) throw new ops.OpError(409, "EXPIRED", "the accept window has closed");
  if (!push.inquiry_id) { const r = await vend.acceptPush({ tenantId, pushId, vendorId }); return { push: r.push, booking: null }; }

  if (!vehicleId) throw new ops.OpError(400, "NO_VEHICLE", "choose which of your cars will do this duty");
  const cars = await vendorCarsFor({ tenantId, vendorId, push });
  const car = cars.find((c) => c.id === Number(vehicleId));
  if (!car) throw new ops.OpError(403, "NOT_YOUR_CAR", "that car is not registered to you");
  if (!car.can_serve) throw new ops.OpError(409, "CAR_CANNOT_SERVE", car.reason || "this car cannot take the duty");

  const acc = await vend.acceptPush({ tenantId, pushId, vendorId });
  try {
    const plan = push.rate_plan_id ? await models.rental_rate_plans.findOne({ where: { tenant_id: tenantId, id: push.rate_plan_id } }) : await ops.pickRatePlan({ tenantId, vehicleId: car.id, vehicleClass: car.vehicle_class, locationId: car.home_location_id });
    let base, tax, total, kmIncluded = null, deposit = 0, pkg = null;
    if (plan) {
      const priced = await ops.priceBooking({ tenantId, vehicleId: car.id, ratePlanId: plan.id, pickupAt: push.pickup_at, returnAt: push.return_at });
      base = push.customer_total != null ? r2(push.customer_total) : priced.base; kmIncluded = priced.km_included; deposit = priced.deposit || 0; pkg = priced.package;
      tax = r2(base * Number(plan.gst_pct || 0) / 100);
    } else { base = r2(push.customer_total || push.vendor_rate || 0); tax = 0; }
    total = r2(base + tax);
    const { booking } = await ops.confirmBooking({
      tenantId, vehicleId: car.id, customerRef: push.customer_ref, ratePlanId: plan ? plan.id : null,
      pickupAt: push.pickup_at, returnAt: push.return_at, kmIncluded, depositAmount: deposit,
      subtotal: base, tax, total, source: "vendor", pickupLocation: push.pickup_location || car.home_location,
      idempotencyKey: `push-${tenantId}-${pushId}`, actor: { kind: "vendor", id: vendorId },
    });
    const hasItems = await models.rental_booking_items.count({ where: { tenant_id: tenantId, booking_id: booking.id } });
    if (!hasItems) await models.rental_booking_items.create({ tenant_id: tenantId, booking_id: booking.id, kind: "base", description: `Rental ${pkg || ""} (partner car)`.replace("  ", " "), qty: 1, rate: base, amount: base });
    push.booking_id = booking.id; push.vehicle_id = car.id; push.updated_at = new Date(); await push.save();
    const inq = await models.rental_inquiries.findOne({ where: { tenant_id: tenantId, id: push.inquiry_id } });
    if (inq) { inq.lead_status = "won"; inq.booking_id = booking.id; inq.vehicle_id = car.id; inq.updated_at = new Date(); await inq.save(); }
    await ops.audit(tenantId, { kind: "vendor", id: vendorId }, "rental_duty_push", push.id, "fulfil", null, { booking_id: booking.id, vehicle_id: car.id });
    return { push, booking };
  } catch (e) {
    // the car was lost between the check and the lock: reopen the duty for the next vendor
    push.status = "open"; push.assigned_vendor_id = null; push.assigned_at = null; push.updated_at = new Date(); await push.save();
    await models.rental_duty_offers.update({ state: "notified" }, { where: { tenant_id: tenantId, push_id: pushId, state: { [Op.in]: ["accepted", "lost"] } } });
    throw e;
  }
}

// ---------------------------------------------------------------- live trip
/** Where the car is now, the path so far, km used against the allowance. */
async function liveTrip({ tenantId, bookingId }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new ops.OpError(404, "NOT_FOUND", "Booking not found");
  const device = await models.rental_gps_devices.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id, active: 1 } });
  const pings = await models.rental_gps_pings.findAll({ where: { tenant_id: tenantId, booking_id: b.id }, order: [["recorded_at", "ASC"], ["id", "ASC"]], limit: 600, attributes: ["lat", "lng", "speed_kmph", "odometer_km", "recorded_at"] });
  const gps = require("./rental-gps");
  let pathKm = 0;
  for (let i = 1; i < pings.length; i++) pathKm += gps.haversineM(Number(pings[i - 1].lat), Number(pings[i - 1].lng), Number(pings[i].lat), Number(pings[i].lng)) / 1000;
  const ho = await models.rental_inspections.findOne({ where: { tenant_id: tenantId, booking_id: b.id, kind: "handover" } });
  const lastOdo = pings.length ? pings[pings.length - 1].odometer_km : null;
  const odoKm = ho && ho.odo_km != null && lastOdo != null ? Math.max(0, Number(lastOdo) - Number(ho.odo_km)) : null;
  const kmUsed = Math.round(odoKm != null ? odoKm : pathKm);
  const last = pings.length ? pings[pings.length - 1] : null;
  const step = Math.max(1, Math.ceil(pings.length / 160));
  const trail = pings.filter((_, i) => i % step === 0 || i === pings.length - 1).map((p) => [Number(p.lat), Number(p.lng)]);
  const online = device && device.last_ping_at ? (Date.now() - ms(device.last_ping_at)) < 15 * 60000 : false;
  return {
    booking_id: b.id, status: b.status, return_at: b.return_at, time_left_min: Math.round((ms(b.return_at) - Date.now()) / 60000),
    position: device && device.last_lat != null ? { lat: Number(device.last_lat), lng: Number(device.last_lng), speed_kmph: num(device.last_speed_kmph), at: device.last_ping_at, online } : (last ? { lat: Number(last.lat), lng: Number(last.lng), speed_kmph: num(last.speed_kmph), at: last.recorded_at, online } : null),
    trail, km_used: kmUsed, km_included: b.unlimited_km ? null : (b.km_included ?? null),
    km_left: b.unlimited_km || b.km_included == null ? null : Math.max(0, Number(b.km_included) - kmUsed),
  };
}

/** Customer asks for more time. The office approves it (priced by the engine). */
async function requestExtension({ tenantId, bookingId, customerRef, newReturnAt, note }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId, customer_ref: customerRef } });
  if (!b) throw new ops.OpError(404, "NOT_FOUND", "Booking not found");
  if (!["active", "overdue", "extension_requested"].includes(b.status)) throw new ops.OpError(409, "NOT_ON_TRIP", "extensions can be requested during a trip");
  if (!(ms(newReturnAt) > ms(b.return_at))) throw new ops.OpError(400, "BAD_WINDOW", "the new return time must be after the current one");
  const open = await models.rental_extensions.findOne({ where: { tenant_id: tenantId, booking_id: b.id, ext_status: "requested" } });
  if (open) { open.new_return_at = newReturnAt; open.updated_at = new Date(); await open.save(); }
  const ext = open || await models.rental_extensions.create({ tenant_id: tenantId, booking_id: b.id, old_return_at: b.return_at, new_return_at: newReturnAt, ext_status: "requested", requested_by: `customer:${customerRef}` });
  if (b.status === "active") await ops.transitionBooking({ tenantId, bookingId: b.id, to: "extension_requested", actor: { kind: "customer", id: customerRef } });
  let estimate = null;
  const plan = b.rate_plan_id ? await models.rental_rate_plans.findOne({ where: { tenant_id: tenantId, id: b.rate_plan_id } }) : null;
  if (plan) { const pk = ops.packagePrice(plan, (ms(newReturnAt) - ms(b.return_at)) / 3600000, { continuation: true }); estimate = { label: pk.label, base: pk.base, total: r2(pk.base * (1 + Number(plan.gst_pct || 0) / 100)) }; ext.extra_amount = estimate.total; await ext.save(); }
  const gps = require("./rental-gps");
  await gps.raiseAlert({ tenantId, vehicleId: b.vehicle_id, bookingId: b.id, kind: "extension_request", severity: "info", detail: `${b.booking_no} asks to extend to ${new Date(newReturnAt).toISOString().slice(0, 16).replace("T", " ")}${note ? `: ${String(note).slice(0, 80)}` : ""}` });
  await ops.audit(tenantId, { kind: "customer", id: customerRef }, "booking", b.id, "extension_request", null, { new_return_at: newReturnAt, estimate });
  return { extension: ext, estimate };
}

/** Office decides a pending extension request. */
async function decideExtension({ tenantId, bookingId, approve, newReturnAt, actor }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new ops.OpError(404, "NOT_FOUND", "Booking not found");
  const req = await models.rental_extensions.findOne({ where: { tenant_id: tenantId, booking_id: b.id, ext_status: "requested" }, order: [["id", "DESC"]] });
  let result = null;
  if (approve) {
    const target = newReturnAt || (req && req.new_return_at);
    if (!target) throw new ops.OpError(400, "NO_WINDOW", "no new return time to apply");
    result = await ops.extendBooking({ tenantId, bookingId: b.id, newReturnAt: target, actor });
  }
  if (req) { req.ext_status = approve ? "approved" : "rejected"; req.updated_at = new Date(); await req.save(); }
  const fresh = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: b.id } });
  if (fresh.status === "extension_requested") await ops.transitionBooking({ tenantId, bookingId: b.id, to: "active", actor });
  await models.rental_alerts.update({ acknowledged: 1, ack_by: actor?.id != null ? String(actor.id) : null, ack_at: new Date() }, { where: { tenant_id: tenantId, booking_id: b.id, kind: "extension_request", acknowledged: 0 } });
  await ops.audit(tenantId, actor, "booking", b.id, approve ? "extension_approved" : "extension_rejected", null, { new_return_at: result ? result.booking.return_at : null });
  return { approved: !!approve, extension: result ? { extra_amount: result.extra_amount, new_return_at: result.booking.return_at } : null };
}

/** Customer SOS: a critical alert on the admin bell, TV wall and supervisor app. */
async function raiseSos({ tenantId, bookingId, customerRef, lat, lng, note }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId, customer_ref: customerRef } });
  if (!b) throw new ops.OpError(404, "NOT_FOUND", "Booking not found");
  const u = await models.rider_users.findOne({ where: { tenant_id: tenantId, id: customerRef } });
  let pos = { lat: lat ?? null, lng: lng ?? null };
  if (pos.lat == null) { const d = await models.rental_gps_devices.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id, active: 1 } }); if (d) pos = { lat: d.last_lat, lng: d.last_lng }; }
  const gps = require("./rental-gps");
  const a = await gps.raiseAlert({ tenantId, vehicleId: b.vehicle_id, bookingId: b.id, kind: "sos", severity: "critical", detail: `SOS from ${u ? u.name : "renter"} on ${b.booking_no}${note ? `: ${String(note).slice(0, 120)}` : ""}`, lat: pos.lat, lng: pos.lng });
  await ops.audit(tenantId, { kind: "customer", id: customerRef }, "booking", b.id, "sos", null, { lat: pos.lat, lng: pos.lng });
  return { raised: !!a, alert_id: a ? a.id : null, message: a ? "The control room has your location and will call you now." : "Your SOS is already with the control room. They will call you now." };
}

/** Record a payment against a booking. Customers submit a UPI reference; the office confirms receipt. */
async function recordPayment({ tenantId, bookingId, amount, method, ref, status = "submitted", isDeposit = false, actor }) {
  if (!(Number(amount) > 0)) throw new ops.OpError(400, "BAD_AMOUNT", "amount must be positive");
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new ops.OpError(404, "NOT_FOUND", "Booking not found");
  const p = await models.rental_payments.create({ tenant_id: tenantId, booking_id: b.id, amount: r2(amount), method: method || "upi", pay_status: status, gateway: "manual", is_deposit: isDeposit ? 1 : 0, ref: ref || null });
  await ops.audit(tenantId, actor, "booking", b.id, "payment", null, { amount: r2(amount), method: p.method, status });
  return p;
}

// ---------------------------------------------------------------- notifications
const BOOKING_EVENT = {
  confirm: (b) => ["Booking confirmed", `${b.booking_no} is confirmed. Complete KYC before pickup.`, "ok"],
  handover: (b) => ["Car handed over", `${b.booking_no} is on rent. Drive safe.`, "acc"],
  extend: (b, a) => ["Trip extended", `${b.booking_no} now returns ${a && a.return_at ? new Date(a.return_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "later"}.`, "info"],
  extension_request: (b) => ["Extension requested", `We have your request for ${b.booking_no}. The office will confirm.`, "warn"],
  extension_rejected: (b) => ["Extension not possible", `The car on ${b.booking_no} is booked after your trip. Please return on time.`, "bad"],
  return: (b) => ["Car returned", `${b.booking_no} is back. Your bill is being prepared.`, "info"],
  settle: (b, a) => ["Bill ready", `${b.booking_no} total ₹${Number((a && a.final) || 0).toLocaleString("en-IN")}. ${Number((a && a.refund) || 0) > 0 ? `Deposit refund ₹${Number(a.refund).toLocaleString("en-IN")}.` : ""}`.trim(), "ok"],
  cancel: (b) => ["Booking cancelled", `${b.booking_no} was cancelled.`, "bad"],
  sos: (b) => ["SOS sent", `The control room has your location for ${b.booking_no}.`, "bad"],
  transition: (b, a) => (a && a.status === "ready" ? ["Car ready", `${b.booking_no} is ready at the hub.`, "info"] : a && a.status === "overdue" ? ["Return overdue", `${b.booking_no} is past its return time.`, "bad"] : null),
  payment: (b, a) => ["Payment recorded", `₹${Number((a && a.amount) || 0).toLocaleString("en-IN")} by ${(a && a.method) || "UPI"} on ${b.booking_no}.`, "ok"],
};

async function customerFeed({ tenantId, customerRef, limit = 60 }) {
  const bookings = await models.rental_bookings.findAll({ where: { tenant_id: tenantId, customer_ref: customerRef }, attributes: ["id", "booking_no"] });
  const bBy = Object.fromEntries(bookings.map((b) => [b.id, b]));
  const ids = bookings.map((b) => b.id);
  const [rows, agr, kycRows, codes, inqs] = await Promise.all([
    ids.length ? models.rental_audit_log.findAll({ where: { tenant_id: tenantId, entity: "booking", entity_id: { [Op.in]: ids } }, order: [["id", "DESC"]], limit: 200 }) : [],
    ids.length ? models.rental_agreements.findAll({ where: { tenant_id: tenantId, booking_id: { [Op.in]: ids }, accepted: 1 } }) : [],
    models.rental_audit_log.findAll({ where: { tenant_id: tenantId, entity: "customer", entity_id: customerRef, action: { [Op.in]: ["kyc_verify", "kyc_reject"] } }, order: [["id", "DESC"]], limit: 10 }),
    models.rental_loyalty_codes.findAll({ where: { tenant_id: tenantId, customer_ref: customerRef }, order: [["id", "DESC"]], limit: 10 }),
    models.rental_inquiries.findAll({ where: { tenant_id: tenantId, customer_ref: customerRef }, order: [["id", "DESC"]], limit: 10 }),
  ]);
  const out = [];
  for (const r of rows) {
    const b = bBy[r.entity_id]; const f = BOOKING_EVENT[r.action]; if (!b || !f) continue;
    const m = f(b, r.after_json || {}); if (!m) continue;
    out.push({ id: `a${r.id}`, title: m[0], body: m[1], tone: m[2], at: r.at || r.created_at, booking_id: b.id });
  }
  for (const a of agr) { const b = bBy[a.booking_id]; if (b) out.push({ id: `g${a.id}`, title: "Agreement signed", body: `Rental agreement for ${b.booking_no} is signed.`, tone: "ok", at: a.signed_at, booking_id: b.id }); }
  for (const k of kycRows) out.push({ id: `k${k.id}`, title: k.action === "kyc_verify" ? "KYC verified" : "KYC needs attention", body: k.action === "kyc_verify" ? "Your driving licence is verified. You are ready to drive." : "Please re-upload your documents.", tone: k.action === "kyc_verify" ? "ok" : "bad", at: k.at || k.created_at });
  for (const c of codes) out.push({ id: `c${c.id}`, title: c.kind === "referral" ? "Referral code ready" : "You earned a reward", body: `${c.code} gives ${Number(c.pct)}% off your next booking.`, tone: "vio", at: c.created_at });
  for (const q of inqs) out.push({ id: `q${q.id}`, title: "Request received", body: `We will call you within 30 minutes about your ${q.vehicle_type || "car"} request.`, tone: "acc", at: q.created_at });
  out.sort((a, b) => ms(b.at) - ms(a.at));
  return out.slice(0, limit);
}

async function vendorFeed({ tenantId, vendorId, limit = 60 }) {
  const [offers, ledger, audits] = await Promise.all([
    models.rental_duty_offers.findAll({ where: { tenant_id: tenantId, vendor_id: vendorId }, order: [["id", "DESC"]], limit: 40 }),
    models.rental_wallet_ledger.findAll({ where: { tenant_id: tenantId, vendor_id: vendorId }, order: [["id", "DESC"]], limit: 40 }),
    models.rental_audit_log.findAll({ where: { tenant_id: tenantId, entity: "rental_partner", entity_id: vendorId }, order: [["id", "DESC"]], limit: 10 }),
  ]);
  const pids = offers.map((o) => o.push_id);
  const pushes = pids.length ? await models.rental_duty_push.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: pids } } }) : [];
  const pBy = Object.fromEntries(pushes.map((p) => [p.id, p]));
  const out = [];
  for (const o of offers) {
    const p = pBy[o.push_id] || {};
    const what = `${p.vehicle_class || "Car"} duty${p.vendor_rate ? `, ₹${Number(p.vendor_rate).toLocaleString("en-IN")}` : ""}`;
    const t = o.state === "accepted" ? ["Duty won", `${what} is yours.`, "ok"] : o.state === "lost" ? ["Duty taken", `${what} went to another partner.`, "ink"] : o.state === "expired" ? ["Duty expired", `${what} closed without a taker.`, "ink"] : ["New duty", `${what} in ${p.city || "your city"}. Accept within 10 minutes.`, "acc"];
    out.push({ id: `o${o.id}`, title: t[0], body: t[1], tone: t[2], at: o.responded_at || o.created_at, push_id: o.push_id });
  }
  const LEDGER = { top_up: ["Wallet topped up", "ok"], commission: ["Commission debited", "warn"], vendor_share: ["Trip earnings credited", "ok"], deduction: ["Deduction", "bad"], payout: ["Settlement paid", "ok"], adjustment: ["Adjustment", "info"] };
  for (const l of ledger) { const t = LEDGER[l.entry_type] || [l.entry_type, "info"]; out.push({ id: `l${l.id}`, title: t[0], body: `${l.direction === "credit" ? "+" : "-"}₹${Number(l.amount).toLocaleString("en-IN")}, balance ₹${Number(l.balance_after).toLocaleString("en-IN")}${l.note ? `. ${l.note}` : ""}`, tone: t[1], at: l.at || l.created_at }); }
  for (const a of audits) if (["approve", "reject"].includes(a.action)) out.push({ id: `v${a.id}`, title: a.action === "approve" ? "Account approved" : "Application not approved", body: a.action === "approve" ? "You can now accept duties. Keep the minimum balance in your wallet." : "Contact the office for details.", tone: a.action === "approve" ? "ok" : "bad", at: a.at || a.created_at });
  out.sort((a, b) => ms(b.at) - ms(a.at));
  return out.slice(0, limit);
}

// ---------------------------------------------------------------- supervisor scope
/** null = every location; else the set of location ids (with descendants) this supervisor covers. */
async function supScope({ tenantId, adminUserId, role }) {
  const allowed = await ops.scopedLocationIds({ tenantId, adminUserId, role });
  const locs = await models.rental_locations.findAll({ where: { tenant_id: tenantId } });
  return { allowed, locations: allowed ? locs.filter((l) => allowed.has(l.id)).map((l) => ({ id: l.id, name: l.name, kind: l.kind })) : locs.map((l) => ({ id: l.id, name: l.name, kind: l.kind })), all: !allowed };
}
/** Vehicle ids a scope covers (null = all). */
async function scopedVehicleIds(tenantId, scope) {
  if (!scope || !scope.allowed) return null;
  const cfgs = await models.rental_vehicle_config.findAll({ where: { tenant_id: tenantId }, attributes: ["vehicle_id", "branch_id"] });
  return cfgs.filter((c) => c.branch_id != null && scope.allowed.has(Number(c.branch_id))).map((c) => c.vehicle_id);
}

module.exports = {
  defaultCity,
  ON_RENT, UPCOMING, CLOSED, LATE_GRACE_MIN, CLASS_LABEL, TANK_L,
  carClass, bookingType, stageOf, CUSTOMER_STATUS,
  vehicleMap, summary, bookingSummaries, bookingFile, supervisorActions, fuelBasis, lateCharge,
  findOrCreateCustomer, slaOf, inquiryView, priceFor, convertInquiry, pushInquiry, vendorCarsFor, vendorAcceptDuty,
  liveTrip, requestExtension, decideExtension, raiseSos, recordPayment,
  customerFeed, vendorFeed, supScope, scopedVehicleIds,
};
