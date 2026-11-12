"use strict";
/**
 * Self-Drive Rental shared operations (P4: the availability engine).
 *
 * The one correctness guarantee of the whole product: two users must never
 * successfully book the same vehicle for overlapping periods. This is enforced
 * at the DATABASE layer, not the UI:
 *   confirmBooking() opens a transaction, takes a row lock on the vehicle
 *   (SELECT ... FOR UPDATE), re-checks overlap UNDER the lock, and only then
 *   inserts the booking. A unique idempotency_key makes a retried/double-tapped
 *   confirm return the same booking rather than a second one.
 *
 * Functions throw OpError(status, code, message); routes translate to HTTP.
 * Every function is tenant-scoped by an explicit tenantId.
 */
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { Op } = require("sequelize");
const { sequelize, models } = require("../db");
const invoiceNo = require("./invoice-no");

const SECRET = process.env.JWT_SECRET || "change-me-local-only";

class OpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// Statuses in which a booking physically holds the vehicle and blocks a new one.
const BLOCKING = ["confirmed", "ready", "handover", "active", "extension_requested", "overdue", "inspection"];

const dOnly = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const ms = (d) => new Date(d).getTime();
const genCode = (n = 6) => {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = ""; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
};
/** Two intervals overlap when each starts before the other ends. */
const overlaps = (aS, aE, bS, bE) => aS < bE && bS < aE;

// Statuses in which the car has left the yard and is not back yet.
const OUT = ["handover", "active", "extension_requested", "overdue"];
/**
 * When a booking stops holding its car. A car still out after its return time
 * has not come back, so nobody can promise it to the next customer: it stays
 * held with no end until it is checked in (actual_return_at is set).
 */
const holdEnd = (b) => (OUT.includes(b.status) && !b.actual_return_at && ms(b.return_at) <= Date.now()
  ? Infinity
  : ms(b.return_at) + (b.buffer_min || 0) * 60000);

async function audit(tenantId, actor, entity, entity_id, action, before, after) {
  try {
    await models.rental_audit_log.create({
      tenant_id: tenantId, entity, entity_id: entity_id || null, action,
      actor_kind: actor?.kind || null, actor_id: actor?.id != null ? String(actor.id) : null,
      before_json: before || null, after_json: after || null,
    });
  } catch (_) { /* audit never breaks the operation */ }
}
/**
 * Emit a rental event into the Notification Center. Rental renters live in
 * rider_users, which the notify "customer" role (the B2B customers master)
 * cannot see, so when the payload names a booking or a customer the renter's
 * contact is handed over directly, and the standard booking variables the
 * rental templates use are filled in. Never throws into the caller.
 */
const inr = (n) => (n == null ? "" : Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 }));
const ist = (d) => (d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
async function fire(tenantId, eventKey, payload) {
  try {
    const notify = require("./notify");
    const p = { ...(payload || {}) };
    let ref = p.customer_ref || null;
    if (p.booking_id) {
      const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: p.booking_id } });
      if (b) {
        ref = ref || b.customer_ref;
        const v = await models.fleet_vehicles.findOne({ where: { tenant_id: tenantId, id: b.vehicle_id }, attributes: ["registration_number", "brand_model"] });
        p.vars = {
          reservation_no: b.booking_no, booking_no: b.booking_no, vehicle_model: v ? v.brand_model : "", vehicle_number: v ? v.registration_number : "",
          pickup_at: ist(b.pickup_at), return_at: ist(b.return_at), pickup_location: b.pickup_location || "", return_location: b.return_location || b.pickup_location || "",
          total_amount: inr(b.total), deposit: inr(b.deposit_amount), ...(p.vars || {}),
        };
        p.entity = p.entity || { type: "rental_booking", id: b.id };
      }
    }
    if (ref && !(p.direct && p.direct.customer)) {
      const u = await models.rider_users.findOne({ where: { tenant_id: tenantId, id: ref }, attributes: ["id", "name", "phone", "email"] });
      if (u) {
        p.direct = { ...(p.direct || {}), customer: { name: u.name, phone: u.phone, email: /@rental\.local$/.test(u.email || "") ? null : u.email, ref: `rider:${u.id}` } };
        p.vars = { customer_name: u.name, ...(p.vars || {}) };
      }
    }
    return await notify.emit({ tenantId }, eventKey, p);
  } catch (_) { return null; }
}

/**
 * Compliance + status gate for a vehicle on a ride window. Returns [] when
 * clear, else an array of reasons the vehicle cannot be rented.
 */
async function vehicleBlockers({ tenantId, vehicleId, onDate, opts = {} }) {
  const reasons = [];
  const cfg = await models.rental_vehicle_config.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId }, transaction: opts.transaction });
  if (!cfg) return ["vehicle is not configured for rental"];
  if (!cfg.listed) reasons.push("vehicle is not listed for rental");
  if (cfg.permit_expiry && dOnly(cfg.permit_expiry) < onDate) reasons.push("rental permit expired");
  const veh = await models.fleet_vehicles.findOne({ where: { tenant_id: tenantId, id: vehicleId }, transaction: opts.transaction });
  if (veh && veh.insurance_expiry && dOnly(veh.insurance_expiry) < onDate) reasons.push("insurance expired");
  const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId }, transaction: opts.transaction });
  if (st && ["maintenance", "blocked"].includes(st.rental_status)) reasons.push(`vehicle is ${st.rental_status}`);
  return reasons;
}

/** Blocking bookings that overlap [pickupAt, returnAt] (+ buffer), inside a txn if given. */
async function conflictingBookings({ tenantId, vehicleId, pickupAt, returnAt, bufferMin = 0, excludeBookingId, transaction }) {
  const where = { tenant_id: tenantId, vehicle_id: vehicleId, status: { [Op.in]: BLOCKING } };
  if (excludeBookingId) where.id = { [Op.ne]: excludeBookingId };
  const rows = await models.rental_bookings.findAll({ where, transaction });
  const bufMs = bufferMin * 60000;
  const nS = ms(pickupAt), nE = ms(returnAt) + bufMs;
  return rows.filter((b) => overlaps(ms(b.pickup_at), holdEnd(b), nS, nE));
}

/** Read-only availability check (no lock). */
async function checkAvailability({ tenantId, vehicleId, pickupAt, returnAt, bufferMin = 0, excludeBookingId }) {
  if (!vehicleId || !pickupAt || !returnAt) throw new OpError(400, "BAD_REQUEST", "vehicle, pickup_at and return_at are required");
  if (ms(returnAt) <= ms(pickupAt)) throw new OpError(400, "BAD_WINDOW", "return must be after pickup");
  const blockers = await vehicleBlockers({ tenantId, vehicleId, onDate: dOnly(pickupAt) });
  if (blockers.length) return { available: false, reason: blockers.join("; ") };
  const conflicts = await conflictingBookings({ tenantId, vehicleId, pickupAt, returnAt, bufferMin, excludeBookingId });
  if (conflicts.length) return { available: false, reason: "already booked for an overlapping period", conflict_booking_id: conflicts[0].id };
  return { available: true };
}

/**
 * Booking number. A tenant can set flags.booking_prefix (for example "YT-") to
 * get sequential numbers like YT-1011; otherwise a random REN-XXXXXX. The unique
 * (tenant_id, booking_no) index is the real guard: confirmBooking retries with
 * the next number if two confirms on different cars race for the same one.
 */
async function genBookingNo(tenantId, { transaction, bump = 0 } = {}) {
  let prefix = null;
  try { const cfg = await require("./rental-config").getConfig(tenantId); prefix = cfg.flags && cfg.flags.booking_prefix; } catch (_) { /* config never blocks a booking */ }
  if (prefix) {
    const [rows] = await sequelize.query(
      "SELECT MAX(CAST(SUBSTRING(booking_no, :len) AS UNSIGNED)) AS mx FROM rental_bookings WHERE tenant_id = :tid AND booking_no LIKE :pat",
      { replacements: { len: prefix.length + 1, tid: tenantId, pat: prefix.replace(/[%_]/g, "\\$&") + "%" }, transaction });
    const next = Math.max(1000, Number((rows && rows[0] && rows[0].mx) || 1000)) + 1 + bump;
    return prefix + next;
  }
  for (let i = 0; i < 6; i++) {
    const no = "REN-" + genCode(6);
    const exists = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, booking_no: no } });
    if (!exists) return no;
  }
  return "REN-" + genCode(8);
}
const isBookingNoClash = (e) => e && e.name === "SequelizeUniqueConstraintError"
  && /booking_no/i.test(String((e.parent && e.parent.sqlMessage) || e.message || "") + JSON.stringify(e.fields || {}));

/**
 * Concurrency-safe booking confirm. THE critical function.
 * Locks the vehicle row, re-checks overlap under the lock, inserts the booking.
 * Idempotent on idempotency_key.
 */
async function confirmBooking(input) {
  const {
    tenantId, vehicleId, customerRef = null, branchId = null, ratePlanId = null,
    pickupAt, returnAt, bufferMin = 0, kmIncluded = null, unlimitedKm = 0,
    depositAmount = null, source = "instant", total = null, subtotal = null,
    tax = null, discount = null, advancePaid = 0, idempotencyKey = null,
    pickupLocation = null, returnLocation = null, actor,
  } = input;

  if (!vehicleId || !pickupAt || !returnAt) throw new OpError(400, "BAD_REQUEST", "vehicle, pickup_at and return_at are required");
  if (!Number.isFinite(ms(pickupAt)) || !Number.isFinite(ms(returnAt))) throw new OpError(400, "BAD_DATE", "pickup_at and return_at must be valid date-times");
  if (ms(returnAt) <= ms(pickupAt)) throw new OpError(400, "BAD_WINDOW", "return must be after pickup");
  // QA-2026-11 R09: money and km fields are numbers of zero or more
  for (const [k, v] of [["total", total], ["subtotal", subtotal], ["tax", tax], ["discount", discount], ["deposit_amount", depositAmount], ["advance_paid", advancePaid], ["km_included", kmIncluded]]) {
    if (v == null || v === "") continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new OpError(400, "BAD_AMOUNT", `${k} must be a number of zero or more`);
  }

  // Lead time (ported from Yug P0, 4e84860). A booking never starts in the past
  // for a customer (one hour of slack for clock skew), and a CUSTOMER self-drive
  // booking must be made at least self_drive_lead_hours ahead (default 12).
  // Staff (office, supervisor, convert, partner accept) may still book last-minute.
  // Staff may record a backdated walk-in or a correction; a customer may not.
  const nowMs = Date.now();
  if (actor && actor.kind === "customer") {
    if (ms(pickupAt) < nowMs - 60 * 60000) throw new OpError(400, "PAST_PICKUP", "Pickup time is in the past.");
    let leadH = 12;
    try { const cfg = await require("./rental-config").getConfig(tenantId); if (cfg.self_drive_lead_hours != null) leadH = Number(cfg.self_drive_lead_hours); } catch (_) { /* config never blocks a booking */ }
    if (leadH > 0 && ms(pickupAt) < nowMs + leadH * 3600000) throw new OpError(422, "LEAD_TIME", `Please book at least ${leadH} hours before pickup. For a sooner car, call the office.`);
  }

  // Idempotent replay: a confirm already made under this key returns that booking.
  if (idempotencyKey) {
    // QA-2026-11 R37: the replay lookup is tenant-scoped; a key used elsewhere is a plain conflict
    const existing = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, idempotency_key: idempotencyKey } });
    if (existing) return { booking: existing, idempotent: true };
  }

  const t = await sequelize.transaction();
  try {
    // 1) Serialize concurrent confirms for THIS vehicle by locking its master row.
    const vehicle = await models.fleet_vehicles.findOne({
      where: { tenant_id: tenantId, id: vehicleId }, transaction: t, lock: t.LOCK.UPDATE,
    });
    if (!vehicle) throw new OpError(404, "NOT_FOUND", "Vehicle not found");

    // 2) Compliance + status gate, and overlap re-check UNDER the lock.
    const blockers = await vehicleBlockers({ tenantId, vehicleId, onDate: dOnly(pickupAt), opts: { transaction: t } });
    if (blockers.length) throw new OpError(409, "VEHICLE_UNAVAILABLE", blockers.join("; "));
    const conflicts = await conflictingBookings({ tenantId, vehicleId, pickupAt, returnAt, bufferMin, transaction: t });
    if (conflicts.length) throw new OpError(409, "VEHICLE_UNAVAILABLE", "Vehicle is already booked for an overlapping period");

    // 2b) One self-drive car per customer at a time, and no booking for a blocked
    //     customer (ported from Yug P0, 4e84860). The vehicle lock above stops a
    //     car being double-booked; this stops one customer holding two cars. The
    //     customer row is locked so two confirms on DIFFERENT cars cannot both
    //     pass. Every path (office, convert, app, partner accept) funnels here.
    //     Walk-ins with no customer_ref are exempt (the office is trusted).
    if (customerRef) {
      await models.rider_users.findOne({ where: { tenant_id: tenantId, id: customerRef }, transaction: t, lock: t.LOCK.UPDATE });
      const kyc = await models.rental_customer_kyc.findOne({ where: { tenant_id: tenantId, customer_ref: customerRef }, transaction: t });
      if (kyc && kyc.risk_status === "blocked") throw new OpError(409, "CUSTOMER_BLOCKED", "This customer is blocked and cannot be booked. Please contact the office.");
      const nS = ms(pickupAt), nE = ms(returnAt) + (bufferMin || 0) * 60000;
      const theirs = await models.rental_bookings.findAll({ where: { tenant_id: tenantId, customer_ref: customerRef, status: { [Op.in]: BLOCKING } }, transaction: t });
      const clash = theirs.find((x) => overlaps(ms(x.pickup_at), holdEnd(x), nS, nE));
      if (clash) throw new OpError(409, "CUSTOMER_HAS_BOOKING", `This customer already has a booking (${clash.booking_no}) for an overlapping time. One self-drive car at a time.`);
    }

    // 3) Price the rental off its rate plan when totals were not supplied.
    let priced = null;
    if (ratePlanId && total == null) {
      priced = await priceBooking({ tenantId, vehicleId, ratePlanId, pickupAt, returnAt, addons: input.addons || [], transaction: t });
    }

    // 4) Insert the booking (still inside the lock). A booking-number clash with a
    //    concurrent confirm on another car retries with the next number.
    let booking = null, bookingNo = null;
    for (let attempt = 0; attempt < 6 && !booking; attempt++) {
      bookingNo = await genBookingNo(tenantId, { transaction: t, bump: attempt });
      try {
    booking = await models.rental_bookings.create({
      tenant_id: tenantId, booking_no: bookingNo, customer_ref: customerRef, vehicle_id: vehicleId,
      branch_id: branchId, rate_plan_id: ratePlanId, pickup_location: pickupLocation, return_location: returnLocation,
      pickup_at: pickupAt, return_at: returnAt, buffer_min: bufferMin,
      km_included: kmIncluded != null ? kmIncluded : (priced ? priced.km_included : null),
      unlimited_km: priced ? priced.unlimited_km : (unlimitedKm ? 1 : 0),
      deposit_amount: depositAmount != null ? depositAmount : (priced ? priced.deposit : null),
      source,
      status: "confirmed",
      subtotal: priced ? priced.subtotal : subtotal,
      tax: priced ? priced.tax : tax,
      discount, total: priced ? priced.total : total, advance_paid: advancePaid,
      idempotency_key: idempotencyKey,
      created_by: actor?.id != null ? String(actor.id) : null,
    }, { transaction: t });
      } catch (e) { if (isBookingNoClash(e) && attempt < 5) continue; throw e; }
    }

    if (priced) {
      await models.rental_booking_items.bulkCreate(
        priced.items.map((it) => ({ tenant_id: tenantId, booking_id: booking.id, kind: it.kind, description: it.description, qty: it.qty, rate: it.rate, amount: it.amount })),
        { transaction: t }
      );
    }

    // 4) Reflect the hold on the vehicle's live state.
    const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId }, transaction: t });
    if (st) { st.rental_status = "booked"; st.last_booking_id = booking.id; st.updated_at = new Date(); await st.save({ transaction: t }); }
    else { await models.rental_vehicle_state.create({ tenant_id: tenantId, vehicle_id: vehicleId, rental_status: "booked", last_booking_id: booking.id }, { transaction: t }); }

    await t.commit();
    await audit(tenantId, actor, "booking", booking.id, "confirm", null, { vehicle_id: vehicleId, pickup_at: pickupAt, return_at: returnAt });
    await fire(tenantId, "rental.booking_confirmed", { booking_id: booking.id });
    return { booking, idempotent: false };
  } catch (e) {
    await t.rollback();
    // Two requests with the SAME idempotency key can race past the pre-check and
    // collide on the unique index: return the winner's booking, not an error.
    if (e.name === "SequelizeUniqueConstraintError" && idempotencyKey) {
      const winner = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, idempotency_key: idempotencyKey } });
      if (winner) return { booking: winner, idempotent: true };
      throw new OpError(409, "IDEMPOTENCY_CONFLICT", "This idempotency key has already been used. Send a new key.");
    }
    if (e instanceof OpError) throw e;
    throw new OpError(500, "CONFIRM_FAILED", e.message);
  }
}

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/**
 * Pricing engine. Prices a rental off a rate plan: a tiered base
 * (monthly/weekly/daily, largest unit first), dynamic pricing-rule modifiers,
 * add-ons, GST off the plan's SAC/rate, and the included-KM allowance. Returns
 * a breakdown plus the invoice line items.
 */
/**
 * Package pricing (tenant flag pricing_model = "packages", for slab rate cards):
 * whole 24 hr packages, then the remainder as up to 3 extra hours (only after
 * at least one day), a 12 hr package, or one more 24 hr package. The 12 hr
 * package is the plan's hourly_rate field (labelled "12 hr" on the rate card)
 * and carries two thirds of the daily KM allowance (for example 200 of 300 km).
 */
function packagePrice(plan, hours, { continuation = false } = {}) {
  const p24 = Number(plan.daily_rate || 0), p12 = Number(plan.hourly_rate || 0), xh = Number(plan.extra_hour_rate || 0);
  const km24 = plan.unlimited_km ? 0 : Number(plan.km_allowance_day || 0);
  const km12 = Math.round(km24 * 2 / 3);
  const monthly = Number(plan.monthly_rate || 0), weekly = Number(plan.weekly_rate || 0);
  let base = 0, km = 0, left = Math.max(0, hours); const parts = [];
  if (monthly > 0 && left >= 720) { const m = Math.floor(left / 720); base += m * monthly; km += m * 30 * km24; left -= m * 720; parts.push(`${m} x month`); }
  if (weekly > 0 && left >= 168) { const w = Math.floor(left / 168); base += w * weekly; km += w * 7 * km24; left -= w * 168; parts.push(`${w} x week`); }
  const days = Math.floor(left / 24); const rem = left - days * 24;
  if (days) { base += days * p24; km += days * km24; parts.push(`${days} x 24 hr`); }
  if (rem > 0.001) {
    if (!continuation && days === 0 && parts.length === 0 && rem <= 12 && p12 > 0) { base += p12; km += km12; parts.push("1 x 12 hr"); }
    else if ((days > 0 || parts.length || continuation) && rem <= 3 && xh > 0) { const h = Math.ceil(rem); base += h * xh; parts.push(`${h} extra hr`); }
    else if (rem <= 12 && p12 > 0) { base += p12; km += km12; parts.push("1 x 12 hr"); }
    else { base += p24; km += km24; parts.push("1 x 24 hr"); }
  }
  if (!parts.length) { base += p12 > 0 ? p12 : p24; km += p12 > 0 ? km12 : km24; parts.push(p12 > 0 ? "1 x 12 hr" : "1 x 24 hr"); }
  return { base: round2(base), km_included: plan.unlimited_km ? null : km, label: parts.join(" + ") };
}

async function priceBooking({ tenantId, vehicleId, ratePlanId, pickupAt, returnAt, addons = [], transaction }) {
  const plan = ratePlanId ? await models.rental_rate_plans.findOne({ where: { tenant_id: tenantId, id: ratePlanId }, transaction }) : null;
  if (!plan) throw new OpError(400, "NO_RATE_PLAN", "A rate plan is required to price the booking");
  const days = Math.max(1, Math.ceil((ms(returnAt) - ms(pickupAt)) / 86400000));
  let pkg = null;
  try { const cfg = await require("./rental-config").getConfig(tenantId); if (cfg.flags && cfg.flags.pricing_model === "packages") pkg = packagePrice(plan, (ms(returnAt) - ms(pickupAt)) / 3600000); } catch (_) { /* fall back to day pricing */ }

  let rem = days, base = 0;
  const monthly = Number(plan.monthly_rate || 0), weekly = Number(plan.weekly_rate || 0), daily = Number(plan.daily_rate || 0);
  if (pkg) base = pkg.base;
  else {
    if (monthly > 0) { const m = Math.floor(rem / 30); base += m * monthly; rem -= m * 30; }
    if (weekly > 0) { const w = Math.floor(rem / 7); base += w * weekly; rem -= w * 7; }
    base += rem * daily;
  }

  // dynamic modifiers: highest multiplier + summed flat adds over overlapping rules
  const rules = await models.rental_pricing_rules.findAll({ where: { tenant_id: tenantId, rate_plan_id: plan.id, active: 1 }, transaction });
  let mult = 1, flat = 0;
  for (const r of rules) {
    const rf = r.date_from ? ms(r.date_from) : -Infinity;
    const rt = r.date_to ? ms(r.date_to) + 86400000 : Infinity;
    if (overlaps(ms(pickupAt), ms(returnAt), rf, rt)) { mult = Math.max(mult, Number(r.multiplier || 1)); flat += Number(r.flat_add || 0); }
  }
  const baseAdj = round2(base * mult + flat);

  let addonsTotal = 0; const addonItems = [];
  for (const a of (addons || [])) {
    const row = await models.rental_addons.findOne({ where: { tenant_id: tenantId, id: a.addon_id }, transaction });
    if (!row) continue;
    const qty = a.qty || 1;
    const unit = round2(Number(row.price) * (row.per === "day" ? days : 1));
    const amt = round2(unit * qty);
    addonsTotal += amt;
    addonItems.push({ kind: "addon", description: row.name, qty, rate: unit, amount: amt });
  }

  const subtotal = round2(baseAdj + addonsTotal);
  const gstPct = Number(plan.gst_pct || 0);
  const tax = round2(subtotal * gstPct / 100);
  const total = round2(subtotal + tax);
  const deposit = plan.deposit != null ? Number(plan.deposit) : null;
  const kmIncluded = plan.unlimited_km ? null : (pkg ? pkg.km_included : (plan.km_allowance_day ? plan.km_allowance_day * days : null));
  const items = [{ kind: "base", description: pkg ? `Rental ${pkg.label}` : `Rental ${days} day(s)`, qty: pkg ? 1 : days, rate: pkg ? baseAdj : (daily || null), amount: baseAdj }, ...addonItems];
  return { days, base: baseAdj, addons_total: round2(addonsTotal), subtotal, gst_pct: gstPct, sac: plan.sac_code, tax, total, deposit, km_included: kmIncluded, unlimited_km: plan.unlimited_km ? 1 : 0, package: pkg ? pkg.label : null, items };
}

// The booking lifecycle. Each key lists the states it may move to.
const TRANSITIONS = {
  draft: ["pending_kyc", "pending_payment", "confirmed", "cancelled"],
  pending_kyc: ["pending_payment", "confirmed", "cancelled"],
  pending_payment: ["confirmed", "cancelled"],
  confirmed: ["ready", "cancelled", "no_show"],
  ready: ["handover", "cancelled", "no_show"],
  handover: ["active"],
  active: ["extension_requested", "overdue", "returned"],
  extension_requested: ["active", "overdue", "returned"],
  overdue: ["returned"],
  returned: ["inspection"],
  inspection: ["settlement"],
  settlement: ["completed"],
  completed: [],
  cancelled: [],
  no_show: [],
};

/** Guarded booking state transition. Frees the vehicle on cancel/no-show. */
async function transitionBooking({ tenantId, bookingId, to, actor }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new OpError(404, "NOT_FOUND", "Booking not found");
  const allowed = TRANSITIONS[b.status] || [];
  if (!allowed.includes(to)) throw new OpError(409, "BAD_TRANSITION", `Cannot move a ${b.status} booking to ${to}`);
  const from = b.status;
  b.status = to; b.updated_at = new Date();
  await b.save();
  if (to === "cancelled" || to === "no_show") {
    const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id } });
    if (st && st.last_booking_id === b.id) { st.rental_status = "available"; st.updated_at = new Date(); await st.save(); }
  }
  await audit(tenantId, actor, "booking", b.id, "transition", { status: from }, { status: to });
  if (to === "cancelled") await fire(tenantId, "rental.booking_cancelled", { booking_id: b.id, vars: { reason: "", cancelled_on: ist(new Date()) } }); // QA-2026-11
  if (to === "completed" && b.customer_ref) { try { await require("./rental-loyalty").issueLoyalty({ tenantId, customerRef: b.customer_ref, bookingId: b.id, actor }); } catch (_) { /* loyalty never blocks a transition */ } }
  return b;
}

/** Accept a quote: create the confirmed booking, mark the quote + inquiry won. */
async function acceptQuote({ tenantId, quoteId, actor }) {
  const q = await models.rental_quotes.findOne({ where: { tenant_id: tenantId, id: quoteId } });
  if (!q) throw new OpError(404, "NOT_FOUND", "Quote not found");
  if (q.quote_status === "accepted") throw new OpError(409, "ALREADY_ACCEPTED", "Quote already accepted");
  const w = (q.amounts && q.amounts.window) || {};
  if (!w.pickup_at || !w.return_at) throw new OpError(422, "NO_WINDOW", "Quote has no rental window");
  const inq = q.inquiry_id ? await models.rental_inquiries.findOne({ where: { tenant_id: tenantId, id: q.inquiry_id } }) : null;
  const { booking } = await confirmBooking({
    tenantId, vehicleId: q.vehicle_id, ratePlanId: q.rate_plan_id,
    pickupAt: w.pickup_at, returnAt: w.return_at, customerRef: inq ? inq.customer_ref : null,
    addons: (q.amounts && q.amounts.addons_input) || [], source: "inquiry", actor,
  });
  q.quote_status = "accepted"; q.updated_at = new Date(); await q.save();
  if (inq) { inq.lead_status = "won"; inq.updated_at = new Date(); await inq.save(); }
  return booking;
}

/**
 * Cancel a booking (frees the vehicle). QA-2026-11 R26 / P1-16: only before the
 * car leaves the yard. Once handed over, a rental ends through return + settle,
 * never a cancel (which would free a car that is still out and skip the money).
 */
const CANCELLABLE = ["draft", "pending_kyc", "pending_payment", "confirmed", "ready"];
async function cancelBooking({ tenantId, bookingId, reason, actor }) {
  const t = await sequelize.transaction();
  let b, from;
  try {
    b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId }, transaction: t, lock: t.LOCK.UPDATE });
    if (!b) throw new OpError(404, "NOT_FOUND", "Booking not found");
    if (!CANCELLABLE.includes(b.status)) {
      throw new OpError(409, "NOT_CANCELLABLE", `This booking is ${b.status} and cannot be cancelled. ${["handover", "active", "extension_requested", "overdue", "returned", "inspection", "settlement"].includes(b.status) ? "Check the vehicle in (return) and settle it instead." : ""}`.trim());
    }
    from = b.status;
    b.status = "cancelled"; b.notes = reason || b.notes; b.updated_at = new Date(); await b.save({ transaction: t });
    const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id }, transaction: t, lock: t.LOCK.UPDATE });
    if (st && st.last_booking_id === b.id) { st.rental_status = "available"; st.updated_at = new Date(); await st.save({ transaction: t }); }
    await t.commit();
  } catch (e) { await t.rollback(); throw e; }
  await audit(tenantId, actor, "booking", b.id, "cancel", { status: from }, { reason });
  // QA-2026-11: shared event contract (catalogue entry owned by the notifications agent)
  await fire(tenantId, "rental.booking_cancelled", { booking_id: b.id, vars: { reason: reason || "", cancelled_on: ist(new Date()) } });
  return b;
}

// ---------------------------------------------------------------- customer KYC
function ageAt(dob, onDate) {
  if (!dob) return null;
  const d = new Date(dob), o = new Date(onDate);
  let a = o.getFullYear() - d.getFullYear();
  const m = o.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && o.getDate() < d.getDate())) a--;
  return a;
}

/**
 * The handover gate for a customer on a ride date. Returns [] when the customer
 * may be handed a vehicle, else the reasons they cannot. Enforced at handover
 * (P7); also usable to decide when a B2C booking can move past pending_kyc.
 */
async function kycGate({ tenantId, customerRef, onDate, minAge }) {
  const reasons = [];
  const k = await models.rental_customer_kyc.findOne({ where: { tenant_id: tenantId, customer_ref: customerRef } });
  if (!k) return ["KYC not started"];
  if (k.risk_status === "blocked") reasons.push("customer is blocked");
  if (k.kyc_status !== "verified") reasons.push("KYC not verified");
  if (!k.dl_number) reasons.push("driving licence not on file");
  else if (!k.dl_verified) reasons.push("driving licence not verified");
  if (k.dl_expiry && dOnly(k.dl_expiry) < dOnly(onDate)) reasons.push("driving licence expired");
  if (minAge && k.dob) { const a = ageAt(k.dob, onDate); if (a != null && a < minAge) reasons.push(`customer below minimum age (${a} < ${minAge})`); }
  return reasons;
}

async function upsertKyc({ tenantId, customerRef, fields = {}, actor }) {
  const [k] = await models.rental_customer_kyc.findOrCreate({
    where: { tenant_id: tenantId, customer_ref: customerRef },
    defaults: { tenant_id: tenantId, customer_ref: customerRef, kyc_status: "pending" },
  });
  for (const f of ["dob", "address", "city", "state", "country", "pan", "dl_number", "dl_class", "dl_expiry", "risk_status"]) {
    if (f in fields && fields[f] !== undefined) k[f] = fields[f];
  }
  if (k.kyc_status === "pending") k.kyc_status = "submitted";
  k.updated_at = new Date();
  await k.save();
  await audit(tenantId, actor, "customer", customerRef, "kyc_upsert", null, { status: k.kyc_status });
  return k;
}

async function verifyKyc({ tenantId, customerRef, verified, reason, actor }) {
  const k = await models.rental_customer_kyc.findOne({ where: { tenant_id: tenantId, customer_ref: customerRef } });
  if (!k) throw new OpError(404, "NOT_FOUND", "KYC record not found");
  k.kyc_status = verified ? "verified" : "rejected";
  k.dl_verified = verified ? 1 : 0;
  k.verified_by = actor?.id != null ? String(actor.id) : null;
  k.verified_at = new Date();
  k.updated_at = new Date();
  await k.save();
  await audit(tenantId, actor, "customer", customerRef, verified ? "kyc_verify" : "kyc_reject", null, { reason: reason || null });
  return k;
}

// ---------------------------------------------------------------- handover (P7)
async function signAgreement({ tenantId, bookingId, signedBy, templateId, pdfDocId, actor }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new OpError(404, "NOT_FOUND", "Booking not found");
  const [ag] = await models.rental_agreements.findOrCreate({
    where: { tenant_id: tenantId, booking_id: bookingId },
    defaults: { tenant_id: tenantId, booking_id: bookingId, version: "v1.0" },
  });
  if (templateId != null) ag.template_id = templateId;
  if (pdfDocId != null) ag.pdf_doc_id = pdfDocId;
  ag.signed_by = signedBy || null; ag.signed_at = new Date(); ag.accepted = 1; ag.updated_at = new Date();
  await ag.save();
  await audit(tenantId, actor, "agreement", ag.id, "sign", null, { booking_id: bookingId });
  return ag;
}

const DEPOSIT_STATUSES = ["confirmed", "ready"];
async function holdDeposit({ tenantId, bookingId, amount, method, mode = "collect", actor }) {
  // QA-2026-11 R13 / R27 / P1-16: a positive amount, on a booking that is about to
  // go out (confirmed or ready), never on a cancelled or finished one. Locked.
  const t = await sequelize.transaction();
  let d, amt;
  try {
    const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId }, transaction: t, lock: t.LOCK.UPDATE });
    if (!b) throw new OpError(404, "NOT_FOUND", "Booking not found");
    if (!DEPOSIT_STATUSES.includes(b.status)) throw new OpError(409, "NOT_DEPOSITABLE", `A deposit can only be taken on a confirmed or ready booking (this one is ${b.status})`);
    amt = amount != null && amount !== "" ? Number(amount) : Number(b.deposit_amount || 0);
    if (!Number.isFinite(amt) || !(amt > 0)) throw new OpError(400, "BAD_AMOUNT", "Enter a deposit amount greater than zero");
    if (amt > 10000000) throw new OpError(400, "BAD_AMOUNT", "The deposit amount is too large");
    const existing = await models.rental_deposits.findOne({ where: { tenant_id: tenantId, booking_id: bookingId }, transaction: t, lock: t.LOCK.UPDATE });
    if (existing && ["adjusted", "partial", "refunded"].includes(existing.deposit_state)) throw new OpError(409, "DEPOSIT_CLOSED", "This deposit has already been settled");
    d = existing || await models.rental_deposits.create({ tenant_id: tenantId, booking_id: bookingId, amount: amt }, { transaction: t });
    d.amount = amt; d.method = method || d.method; d.mode = mode;
    d.held_amount = amt; d.deposit_state = "held"; d.updated_at = new Date();
    await d.save({ transaction: t });
    await t.commit();
  } catch (e) { await t.rollback(); throw e; }
  await audit(tenantId, actor, "deposit", d.id, "hold", null, { amount: amt, mode });
  return d;
}

/**
 * Vehicle handover. The gate where compliance converges: the booking must be
 * 'ready', the customer must pass the KYC/DL/age gate, the agreement must be
 * signed, and the deposit must be held. Records the starting inspection (odo,
 * fuel, condition-map with existing damage), moves the booking to 'active' and
 * the vehicle to 'on_rent'.
 */
async function handover({ tenantId, bookingId, odoKm, fuelLevel, checklist, conditions = [], signedBy, gpsLat, gpsLng, actor }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new OpError(404, "NOT_FOUND", "Booking not found");
  if (b.status !== "ready") throw new OpError(409, "NOT_READY", `Booking must be 'ready' to hand over (is '${b.status}')`);

  if (b.customer_ref) {
    const cfg = await models.rental_vehicle_config.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id } });
    const blockers = await kycGate({ tenantId, customerRef: b.customer_ref, onDate: dOnly(b.pickup_at), minAge: cfg?.min_age || undefined });
    if (blockers.length) throw new OpError(422, "KYC_GATE", blockers.join("; "));
  }
  const ag = await models.rental_agreements.findOne({ where: { tenant_id: tenantId, booking_id: bookingId } });
  if (!ag || !ag.accepted) throw new OpError(422, "AGREEMENT_REQUIRED", "A signed rental agreement is required before handover");
  const need = Number(b.deposit_amount || 0);
  if (need > 0) {
    const dep = await models.rental_deposits.findOne({ where: { tenant_id: tenantId, booking_id: bookingId } });
    if (!dep || Number(dep.held_amount || 0) < need) throw new OpError(422, "DEPOSIT_REQUIRED", "The security deposit must be held before handover");
  }
  // Evidence on EVERY door (ported from Yug P0, 9d94119): the office used to
  // hand a car over with no odometer, no fuel and no photos. Photos are uploaded
  // against the booking first (POST /rental/trip-photos/:bookingId, slot
  // "handover:<angle>"), so the return can be compared with them.
  if (odoKm == null || !(Number(odoKm) > 0)) throw new OpError(422, "ODO_REQUIRED", "The handover odometer reading is required.");
  if (fuelLevel == null || fuelLevel === "") throw new OpError(422, "FUEL_REQUIRED", "The handover fuel level is required.");
  let minHO = 4; try { const cfg = await require("./rental-config").getConfig(tenantId); if (cfg.handover_min_photos != null) minHO = Number(cfg.handover_min_photos); } catch (_) { /* default */ }
  if (minHO > 0) {
    const shots = await models.documents.count({ where: { tenant_id: tenantId, owner_type: "rental_trip_photo", owner_id: bookingId, slot: { [Op.like]: "handover:%" } } });
    if (shots < minHO) throw new OpError(422, "PHOTOS_REQUIRED", `At least ${minHO} handover photos are needed (front, back, both sides, odometer, fuel). ${shots} uploaded so far.`);
  }

  const insp = await models.rental_inspections.create({
    tenant_id: tenantId, booking_id: bookingId, vehicle_id: b.vehicle_id, kind: "handover",
    odo_km: odoKm ?? null, fuel_level: fuelLevel ?? null, checklist: checklist || null,
    signed_by: signedBy || null, signed_at: new Date(), gps_lat: gpsLat ?? null, gps_lng: gpsLng ?? null,
    inspector_id: actor?.id != null ? String(actor.id) : null,
  });
  for (const c of (conditions || [])) {
    await models.rental_vehicle_conditions.create({
      tenant_id: tenantId, inspection_id: insp.id, booking_id: bookingId, part: c.part,
      damage_type: c.damage_type || null, severity: c.severity || null, description: c.description || null,
      est_cost: c.est_cost ?? null, is_existing: 1, is_new: 0, photo_doc_id: c.photo_doc_id || null,
    });
  }

  b.status = "active"; b.updated_at = new Date(); await b.save();
  const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id } });
  if (st) {
    st.rental_status = "on_rent";
    if (odoKm != null) st.current_km = odoKm;
    if (fuelLevel != null) st.fuel_level = fuelLevel;
    st.updated_at = new Date(); await st.save();
  }
  await audit(tenantId, actor, "booking", b.id, "handover", null, { inspection_id: insp.id, odo_km: odoKm, fuel_level: fuelLevel, existing_damage: (conditions || []).length });
  await fire(tenantId, "rental.handover_done", { booking_id: b.id, vars: { handover_at: ist(new Date()), fuel_level: fuelLevel != null ? `${fuelLevel}%` : "", odometer: odoKm != null ? `${odoKm} km` : "" } });
  return { booking: b, inspection: insp };
}

// ---------------------------------------------------------------- extension (P8)
/**
 * Extend an active rental to a later return. Concurrency-safe: locks the vehicle
 * and re-checks that no other booking blocks the extension window (excluding
 * this one) before applying. Prices the extra days, adds a line item, and bumps
 * the booking's return, totals and included-KM.
 */
async function extendBooking({ tenantId, bookingId, newReturnAt, actor }) {
  const b0 = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b0) throw new OpError(404, "NOT_FOUND", "Booking not found");
  if (!["active", "extension_requested", "overdue"].includes(b0.status)) throw new OpError(409, "NOT_EXTENDABLE", `Cannot extend a ${b0.status} booking`);
  if (ms(newReturnAt) <= ms(b0.return_at)) throw new OpError(400, "BAD_WINDOW", "The new return must be after the current return");

  const t = await sequelize.transaction();
  try {
    await models.fleet_vehicles.findOne({ where: { tenant_id: tenantId, id: b0.vehicle_id }, transaction: t, lock: t.LOCK.UPDATE });
    const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId }, transaction: t });

    const conflicts = await conflictingBookings({ tenantId, vehicleId: b.vehicle_id, pickupAt: b.return_at, returnAt: newReturnAt, bufferMin: b.buffer_min || 0, excludeBookingId: b.id, transaction: t });
    if (conflicts.length) throw new OpError(409, "EXTENSION_CONFLICT", "Another booking blocks the extension window");

    const plan = b.rate_plan_id ? await models.rental_rate_plans.findOne({ where: { tenant_id: tenantId, id: b.rate_plan_id }, transaction: t }) : null;
    const extraDays = Math.max(1, Math.ceil((ms(newReturnAt) - ms(b.return_at)) / 86400000));
    let rate = Number((plan && (plan.extra_day_rate || plan.daily_rate)) || 0);
    let extraBase = round2(extraDays * rate), extraKm = null, extLabel = `Extension ${extraDays} day(s)`;
    try {
      const cfg = await require("./rental-config").getConfig(tenantId);
      if (plan && cfg.flags && cfg.flags.pricing_model === "packages") {
        const pk = packagePrice(plan, (ms(newReturnAt) - ms(b.return_at)) / 3600000, { continuation: true });
        extraBase = pk.base; rate = pk.base; extraKm = pk.km_included; extLabel = `Extension ${pk.label}`;
      }
    } catch (_) { /* day pricing */ }
    const gstPct = Number(plan?.gst_pct || 0);
    const extraTax = round2(extraBase * gstPct / 100);
    const extraTotal = round2(extraBase + extraTax);

    const ext = await models.rental_extensions.create({
      tenant_id: tenantId, booking_id: b.id, old_return_at: b.return_at, new_return_at: newReturnAt,
      extra_amount: extraTotal, ext_status: "applied", requested_by: actor?.id != null ? String(actor.id) : null,
    }, { transaction: t });
    await models.rental_booking_items.create({
      tenant_id: tenantId, booking_id: b.id, kind: "extra_day", description: extLabel,
      qty: extraKm != null ? 1 : extraDays, rate, amount: extraBase,
    }, { transaction: t });

    b.return_at = newReturnAt;
    b.subtotal = round2(Number(b.subtotal || 0) + extraBase);
    b.tax = round2(Number(b.tax || 0) + extraTax);
    b.total = round2(Number(b.total || 0) + extraTotal);
    if (!b.unlimited_km && extraKm != null) b.km_included = Number(b.km_included || 0) + extraKm;
    else if (!b.unlimited_km && plan?.km_allowance_day) b.km_included = Number(b.km_included || 0) + extraDays * plan.km_allowance_day;
    b.updated_at = new Date();
    await b.save({ transaction: t });

    await t.commit();
    await audit(tenantId, actor, "booking", b.id, "extend", { return_at: ext.old_return_at }, { return_at: newReturnAt, extra_total: extraTotal });
    return { booking: b, extension: ext, extra_days: extraDays, extra_amount: extraTotal };
  } catch (e) {
    await t.rollback();
    if (e instanceof OpError) throw e;
    throw new OpError(500, "EXTEND_FAILED", e.message);
  }
}

// ---------------------------------------------------------------- return (P9)
/**
 * Vehicle return + check-in. Records the ending inspection and reconciles it
 * against the handover inspection:
 *   extra KM   = max(0, driven - included) x extra_km_rate
 *   fuel diff  = shortfall percent x tank capacity x price/litre (by policy)
 *   new damage = return condition-map points on parts NOT damaged at handover
 * Persists the km log, fuel txn and new-damage rows, moves the booking to
 * 'inspection' (awaiting settlement) and the vehicle to 'inspection'.
 */
async function returnVehicle({ tenantId, bookingId, odoKm, fuelLevel, checklist, conditions = [], signedBy, gpsLat, gpsLng, fuelCapacityL, fuelPricePerLitre, actor }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new OpError(404, "NOT_FOUND", "Booking not found");
  if (!["active", "overdue", "extension_requested"].includes(b.status)) throw new OpError(409, "NOT_RETURNABLE", `Cannot return a ${b.status} booking`);
  const ho = await models.rental_inspections.findOne({ where: { tenant_id: tenantId, booking_id: bookingId, kind: "handover" } });
  if (!ho) throw new OpError(422, "NO_HANDOVER", "No handover inspection to compare against");
  // Evidence on EVERY door (ported from Yug P0, 9d94119): odometer required and
  // never below the handover reading, and a minimum of return photos on file.
  if (odoKm == null || odoKm === "") throw new OpError(422, "ODO_REQUIRED", "The return odometer reading is required.");
  if (ho.odo_km != null && Number(odoKm) < Number(ho.odo_km)) throw new OpError(422, "ODO_BELOW_START", `The return odometer (${odoKm} km) cannot be below the handover reading (${ho.odo_km} km).`);
  if (fuelLevel == null || fuelLevel === "") throw new OpError(422, "FUEL_REQUIRED", "The return fuel level is required.");
  let minRT = 4; try { const cfg = await require("./rental-config").getConfig(tenantId); if (cfg.return_min_photos != null) minRT = Number(cfg.return_min_photos); } catch (_) { /* default */ }
  if (minRT > 0) {
    const shots = await models.documents.count({ where: { tenant_id: tenantId, owner_type: "rental_trip_photo", owner_id: bookingId, slot: { [Op.like]: "return:%" } } });
    if (shots < minRT) throw new OpError(422, "PHOTOS_REQUIRED", `At least ${minRT} return photos are needed (the same angles as handover). ${shots} uploaded so far.`);
  }
  const plan = b.rate_plan_id ? await models.rental_rate_plans.findOne({ where: { tenant_id: tenantId, id: b.rate_plan_id } }) : null;

  const insp = await models.rental_inspections.create({
    tenant_id: tenantId, booking_id: bookingId, vehicle_id: b.vehicle_id, kind: "return",
    odo_km: odoKm ?? null, fuel_level: fuelLevel ?? null, checklist: checklist || null,
    signed_by: signedBy || null, signed_at: new Date(), gps_lat: gpsLat ?? null, gps_lng: gpsLng ?? null,
    inspector_id: actor?.id != null ? String(actor.id) : null,
  });

  // KM reconciliation
  const startKm = ho.odo_km != null ? Number(ho.odo_km) : null;
  const endKm = odoKm != null ? Number(odoKm) : null;
  const totalKm = (startKm != null && endKm != null) ? Math.max(0, endKm - startKm) : null;
  const included = b.unlimited_km ? null : Number(b.km_included || 0);
  const extraKm = (b.unlimited_km || totalKm == null) ? 0 : Math.max(0, totalKm - included);
  const extraKmRate = Number(plan?.extra_km_rate || 0);
  const extraKmCharge = round2(extraKm * extraKmRate);
  await models.rental_km_logs.create({ tenant_id: tenantId, booking_id: bookingId, start_km: startKm, end_km: endKm, total_km: totalKm, included_km: included, extra_km: extraKm, extra_charge: extraKmCharge });

  // Fuel reconciliation (by policy)
  const startFuel = ho.fuel_level != null ? Number(ho.fuel_level) : null;
  const endFuel = fuelLevel != null ? Number(fuelLevel) : null;
  const cfg = await models.rental_vehicle_config.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id } });
  const policy = cfg?.fuel_policy || "full_to_full";
  let fuelAdjustment = 0, diffL = 0;
  if (policy !== "included" && startFuel != null && endFuel != null && fuelCapacityL) {
    const shortfallPct = Math.max(0, startFuel - endFuel);
    diffL = round2(shortfallPct / 100 * Number(fuelCapacityL));
    fuelAdjustment = round2(diffL * Number(fuelPricePerLitre || 0));
  }
  await models.rental_fuel_txns.create({ tenant_id: tenantId, booking_id: bookingId, vehicle_id: b.vehicle_id, kind: "settlement", start_fuel: startFuel, end_fuel: endFuel, capacity_l: fuelCapacityL || null, price_per_litre: fuelPricePerLitre || null, difference_l: diffL, adjustment_amt: fuelAdjustment, odometer: endKm });

  // Damage comparison: new = parts not present at handover
  const hoConds = await models.rental_vehicle_conditions.findAll({ where: { tenant_id: tenantId, inspection_id: ho.id } });
  const existingParts = new Set(hoConds.map((c) => c.part));
  let damageTotal = 0; const newDamages = [];
  for (const c of (conditions || [])) {
    const isNew = !existingParts.has(c.part);
    await models.rental_vehicle_conditions.create({
      tenant_id: tenantId, inspection_id: insp.id, booking_id: bookingId, part: c.part,
      damage_type: c.damage_type || null, severity: c.severity || null, description: c.description || null,
      est_cost: c.est_cost ?? null, is_existing: isNew ? 0 : 1, is_new: isNew ? 1 : 0, photo_doc_id: c.photo_doc_id || null,
    });
    if (isNew) {
      const amt = c.est_cost != null ? Number(c.est_cost) : 0;
      damageTotal = round2(damageTotal + amt);
      const dmg = await models.rental_damages.create({
        tenant_id: tenantId, booking_id: bookingId, part: c.part, damage_type: c.damage_type || null,
        severity: c.severity || null, responsibility: "customer", charge_type: "estimated", amount: amt, claim_status: "open",
      });
      newDamages.push(dmg);
    }
  }

  const totalReturnCharges = round2(extraKmCharge + fuelAdjustment + damageTotal);
  b.status = "inspection"; b.actual_return_at = new Date(); b.updated_at = new Date(); await b.save();
  const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id } });
  if (st) { st.rental_status = "inspection"; if (endKm != null) st.current_km = endKm; if (endFuel != null) st.fuel_level = endFuel; st.last_booking_id = b.id; st.updated_at = new Date(); await st.save(); }
  await audit(tenantId, actor, "booking", b.id, "return", null, { extra_km: extraKm, extra_km_charge: extraKmCharge, fuel_adjustment: fuelAdjustment, damage_total: damageTotal });
  await fire(tenantId, "rental.return_charges", { booking_id: b.id, vars: { extra_km: String(extraKm), extra_km_charge: inr(extraKmCharge), fuel_charge: inr(fuelAdjustment), damage_charge: inr(damageTotal), late_charge: "", total_charge: inr(totalReturnCharges) } });
  return {
    inspection: insp,
    km: { total_km: totalKm, included, extra_km: extraKm, extra_charge: extraKmCharge },
    fuel: { start: startFuel, end: endFuel, difference_l: diffL, adjustment: fuelAdjustment },
    damages: newDamages,
    charges: { extra_km_charge: extraKmCharge, fuel_adjustment: fuelAdjustment, damage_total: damageTotal, total_return_charges: totalReturnCharges },
  };
}

// ---------------------------------------------------------------- settlement (P10)
/** Best-effort double-entry posting. Skips gracefully if the tenant's chart of
 *  accounts is not set up, so settlement never fails on a missing COA. */
async function postLedger({ tenantId, booking, taxableBase, gstAmount, damageTotal, discount, final, actor, transaction }) {
  try {
    // QA-2026-11: inside the settlement transaction, and never twice for one booking
    const dup = await models.fin_journals.findOne({ where: { tenant_id: tenantId, source_type: "rental_settled", source_id: String(booking.id) }, transaction });
    if (dup) return { posted: true, journal_id: dup.id, jrn_no: dup.jrn_no, reused: true };
    const accts = await models.fin_accounts.findAll({ where: { tenant_id: tenantId, status: 1 }, transaction });
    const byGrp = {}; for (const a of accts) (byGrp[a.grp] = byGrp[a.grp] || []).push(a);
    const pick = (grps) => { for (const g of grps) if (byGrp[g] && byGrp[g][0]) return byGrp[g][0].code; return null; };
    const revenue = pick(["revenue", "income"]);
    const gst = pick(["gst", "output_gst", "tax"]);
    const debit = pick(["receivable", "bank", "cash"]);
    if (!revenue || !gst || !debit) return { posted: false, reason: "chart of accounts not configured" };
    const jr = await models.fin_journals.create({
      tenant_id: tenantId, date: new Date().toISOString().slice(0, 10),
      narration: `Rental settlement ${booking.booking_no}`, source_type: "rental_settled",
      source_id: String(booking.id), total: round2(final + (discount || 0)), posted_by: actor?.id != null ? String(actor.id) : null,
    }, { transaction });
    const lines = [
      { account_code: debit, debit: round2(final), credit: 0, memo: "Rental receivable / collection" },
      { account_code: revenue, debit: 0, credit: round2(taxableBase + damageTotal), memo: "Rental + recovery income" },
      { account_code: gst, debit: 0, credit: round2(gstAmount), memo: "Output GST" },
    ];
    if (discount > 0) lines.push({ account_code: revenue, debit: round2(discount), credit: 0, memo: "Discount" });
    for (const l of lines) await models.fin_journal_lines.create({ tenant_id: tenantId, journal_id: jr.id, ...l, vehicle_id: booking.vehicle_id, service_type: "rental" }, { transaction });
    return { posted: true, journal_id: jr.id, jrn_no: jr.jrn_no };
  } catch (e) { return { posted: false, reason: e.message }; }
}

/** Per-booking owner/host revenue-share payouts (fixed/min-guarantee are period jobs, P12). */
async function ownerPayouts({ tenantId, booking, gross, transaction }) {
  // QA-2026-11: idempotent per booking (a retried settlement never pays the owner twice)
  const already = await models.rental_owner_settlements.findAll({ where: { tenant_id: tenantId, booking_id: booking.id }, transaction });
  if (already.length) return already;
  const rows = await models.rental_vehicle_ownership.findAll({ where: { tenant_id: tenantId, vehicle_id: booking.vehicle_id, active: 1 }, transaction });
  const out = [];
  for (const o of rows) {
    if (o.payout_type !== "revenue_share") continue;
    const pct = Number(o.share_pct ?? o.ownership_pct ?? 0);
    const ownerShare = round2(gross * pct / 100);
    const os = await models.rental_owner_settlements.create({
      tenant_id: tenantId, owner_id: o.owner_id, booking_id: booking.id, gross,
      platform_fee: round2(gross - ownerShare), owner_share: ownerShare, net_payable: ownerShare, payout_status: "pending",
    }, { transaction });
    out.push(os);
  }
  return out;
}

/**
 * Final settlement. Assembles the money worksheet (rental base + extensions +
 * return charges + GST - discount - advance), adjusts/refunds the deposit,
 * generates the GST invoice, posts the double-entry to fin_journals, computes
 * owner payouts, completes the booking and releases the vehicle.
 *
 * QA-2026-11 P0-7: ALL of it is one transaction (booking, deposit, invoice
 * serial, settlement, ledger, owner payouts, booking status, vehicle state), so
 * a failure leaves nothing half-written and no invoice serial is burnt. It is
 * idempotent: a retry reuses the booking's settlement row (never a second one),
 * and a booking already settled returns the same settlement and invoice.
 */
async function settleBooking({ tenantId, bookingId, cleaning = 0, late = 0, delivery = 0, discount = 0, refundRef, actor }) {
  const money = { cleaning, late, delivery, discount };
  for (const [k, v] of Object.entries(money)) {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n < 0) throw new OpError(400, "BAD_AMOUNT", `${k} must be a number of zero or more`);
    money[k] = round2(n);
  }
  ({ cleaning, late, delivery, discount } = money);

  const t = await sequelize.transaction();
  let out, b, held = 0, refund = 0, invNo = null, final = 0, depositAdj = 0, balanceDue = 0;
  try {
    b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId }, transaction: t, lock: t.LOCK.UPDATE });
    if (!b) throw new OpError(404, "NOT_FOUND", "Booking not found");
    const prior = await models.rental_settlements.findOne({ where: { tenant_id: tenantId, booking_id: bookingId }, transaction: t, lock: t.LOCK.UPDATE });
    const priorInv = await models.rental_invoices.findOne({ where: { tenant_id: tenantId, booking_id: bookingId, invoice_type: "final" }, transaction: t });

    // Already settled: hand back the same result, write nothing.
    if (b.status === "completed" && prior && priorInv) {
      const dep = await models.rental_deposits.findOne({ where: { tenant_id: tenantId, booking_id: bookingId }, transaction: t });
      await t.commit();
      return {
        idempotent: true, settlement: prior,
        invoice: { invoice_no: priorInv.invoice_no, taxable: Number(priorInv.taxable), gst: round2(Number(priorInv.cgst || 0) + Number(priorInv.sgst || 0) + Number(priorInv.igst || 0)), cgst: Number(priorInv.cgst || 0), sgst: Number(priorInv.sgst || 0), igst: Number(priorInv.igst || 0), total: Number(priorInv.total) },
        deposit: { held: Number(dep?.held_amount || 0), adjusted: Number(dep?.adjusted_amount || 0), refunded: Number(dep?.refunded_amount || 0) },
        balance_due: Number(prior.net_balance || 0), owner_settlements: [], ledger: { posted: null, reason: "already settled" },
      };
    }
    if (b.status !== "inspection") throw new OpError(409, "NOT_SETTLEABLE", `Booking must be in inspection to settle (is '${b.status}')`);

    const plan = b.rate_plan_id ? await models.rental_rate_plans.findOne({ where: { tenant_id: tenantId, id: b.rate_plan_id }, transaction: t }) : null;
    const gstPct = Number(plan?.gst_pct || 0);

    const km = await models.rental_km_logs.findOne({ where: { tenant_id: tenantId, booking_id: bookingId }, transaction: t });
    const fuel = await models.rental_fuel_txns.findOne({ where: { tenant_id: tenantId, booking_id: bookingId, kind: "settlement" }, transaction: t });
    const dmgs = await models.rental_damages.findAll({ where: { tenant_id: tenantId, booking_id: bookingId, responsibility: "customer", claim_status: { [Op.notIn]: ["waived", "written_off"] } }, transaction: t });
    const extraKm = round2(Number(km?.extra_charge || 0));
    const fuelAdj = round2(Number(fuel?.adjustment_amt || 0));
    const damageTotal = round2(dmgs.reduce((s, d) => s + Number(d.amount || 0), 0));

    // QA-2026-11 R29: an early return is re-priced on the actual return time and
    // the unused part of the rental is credited (base rental only; add-ons and
    // extensions already in the booking stay as charged).
    let earlyCredit = 0, earlyTaxCredit = 0;
    // (only for a return inside the booked window: a car back before its booked pickup time is not an early return)
    if (plan && b.actual_return_at && b.subtotal != null && ms(b.actual_return_at) > ms(b.pickup_at) && ms(b.actual_return_at) < ms(b.return_at) - 3600000) {
      try {
        const booked = await priceBooking({ tenantId, vehicleId: b.vehicle_id, ratePlanId: plan.id, pickupAt: b.pickup_at, returnAt: b.return_at, addons: [], transaction: t });
        const actual = await priceBooking({ tenantId, vehicleId: b.vehicle_id, ratePlanId: plan.id, pickupAt: b.pickup_at, returnAt: b.actual_return_at, addons: [], transaction: t });
        earlyCredit = round2(Math.max(0, Math.min(Number(b.subtotal || 0), booked.subtotal - actual.subtotal)));
        earlyTaxCredit = round2(Math.min(Number(b.tax || 0), earlyCredit * gstPct / 100));
      } catch (_) { earlyCredit = 0; earlyTaxCredit = 0; }
    }

    const returnServiceBase = round2(extraKm + fuelAdj + cleaning + late + delivery);
    const taxableBase = round2(Number(b.subtotal || 0) - earlyCredit + returnServiceBase);
    const gstAmount = round2(Number(b.tax || 0) - earlyTaxCredit + returnServiceBase * gstPct / 100);
    final = round2(taxableBase + gstAmount + damageTotal - discount);
    if (final < 0) throw new OpError(400, "BAD_DISCOUNT", "The discount is larger than the bill");
    const advance = Number(b.advance_paid || 0);
    const outstanding = round2(final - advance);

    const deposit = await models.rental_deposits.findOne({ where: { tenant_id: tenantId, booking_id: bookingId }, transaction: t, lock: t.LOCK.UPDATE });
    held = Number(deposit?.held_amount || 0);
    balanceDue = outstanding;
    if (outstanding > 0) { depositAdj = round2(Math.min(held, outstanding)); balanceDue = round2(outstanding - depositAdj); refund = round2(held - depositAdj); }
    else { depositAdj = 0; refund = held; balanceDue = outstanding; }

    const setFields = {
      gross: taxableBase, extra_km_amt: extraKm, fuel_amt: fuelAdj,
      damage_amt: damageTotal, cleaning_amt: cleaning, late_amt: late, delivery_amt: delivery, other_amt: earlyCredit ? -earlyCredit : null,
      tax: gstAmount, discount, advance_paid: advance, deposit_adj: depositAdj, net_balance: balanceDue, settle_status: "final", updated_at: new Date(),
    };
    // reuse the one settlement row a booking may have (a half-written retry), never a second
    const settlement = prior
      ? await prior.update(setFields, { transaction: t })
      : await models.rental_settlements.create({ tenant_id: tenantId, booking_id: bookingId, ...setFields }, { transaction: t });

    if (deposit) {
      deposit.adjusted_amount = depositAdj; deposit.refunded_amount = refund;
      deposit.refund_ref = refundRef || null; deposit.refund_at = new Date();
      deposit.deposit_state = depositAdj >= held ? "adjusted" : (depositAdj > 0 ? "partial" : "refunded");
      deposit.updated_at = new Date(); await deposit.save({ transaction: t });
    }

    // the invoice number is a STRING taken inside this transaction (was the whole {invoice_no, serial, fy} object)
    if (priorInv) invNo = priorInv.invoice_no;
    else {
      // a tenant with no tenants row (sandbox/test tenants) has no statutory series: keep the old RINV- fallback for it only
      const hasTenant = await models.tenants.findByPk(tenantId, { attributes: ["id"], transaction: t });
      invNo = hasTenant ? (await invoiceNo.nextInvoiceNo(tenantId, new Date(), { transaction: t })).invoice_no : "RINV-" + genCode(8);
    }
    const split = invoiceNo.gstSplit({ taxable: taxableBase, pct: gstPct });
    // the GST actually charged (gstAmount) is what the CGST/SGST rows must add up to
    const totalPaise = Math.round(gstAmount * 100);
    const sgst = split.intra ? Math.floor(totalPaise / 2) / 100 : 0;
    const cgst = split.intra ? round2(gstAmount - sgst) : 0;
    const igst = split.intra ? 0 : round2(gstAmount);
    const invFields = { sac_code: plan?.sac_code || null, gst_pct: gstPct, taxable: taxableBase, cgst, sgst, igst, total: final, locked: 0, updated_at: new Date() };
    if (priorInv) await priorInv.update(invFields, { transaction: t });
    else await models.rental_invoices.create({ tenant_id: tenantId, booking_id: bookingId, invoice_no: invNo, invoice_type: "final", ...invFields }, { transaction: t });

    const ledger = await postLedger({ tenantId, booking: b, taxableBase, gstAmount, damageTotal, discount, final, actor, transaction: t });
    const owners = await ownerPayouts({ tenantId, booking: b, gross: taxableBase, transaction: t });

    const [n] = await models.rental_bookings.update({ status: "completed", updated_at: new Date() }, { where: { tenant_id: tenantId, id: b.id, status: "inspection" }, transaction: t });
    if (!n) throw new OpError(409, "NOT_SETTLEABLE", "This booking changed while it was being settled. Refresh and try again.");
    const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id }, transaction: t, lock: t.LOCK.UPDATE });
    if (st && (!st.last_booking_id || st.last_booking_id === b.id)) { st.rental_status = "available"; st.updated_at = new Date(); await st.save({ transaction: t }); }
    await t.commit();
    b.status = "completed";
    out = {
      settlement, invoice: { invoice_no: invNo, taxable: taxableBase, gst: gstAmount, cgst, sgst, igst, total: final },
      deposit: { held, adjusted: depositAdj, refunded: refund }, balance_due: balanceDue,
      early_return_credit: earlyCredit ? { taxable: earlyCredit, gst: earlyTaxCredit } : null,
      owner_settlements: owners, ledger,
    };
  } catch (e) {
    try { await t.rollback(); } catch (_) { /* already finished */ }
    if (e instanceof OpError) throw e;
    if (e && e.name === "SequelizeUniqueConstraintError") throw new OpError(409, "SETTLE_CONFLICT", "This booking is being settled by someone else. Refresh and try again.");
    throw new OpError(500, "SETTLE_FAILED", e.message);
  }
  await audit(tenantId, actor, "booking", b.id, "settle", null, { final, deposit_adj: depositAdj, refund, balance_due: balanceDue, invoice_no: invNo });
  if (refund > 0) await fire(tenantId, "rental.deposit_refunded", { booking_id: b.id, vars: { deposit: inr(held), deductions: inr(depositAdj), refund_amount: inr(refund), utr: refundRef || "", refunded_on: ist(new Date()) } });
  return out;
}

// ---------------------------------------------------------------- customer app auth (P11)
const OTP_TTL_SECS = 300;
// QA-2026-11 P0-11: the rental customer + owner doors use the shared hashed,
// attempt-capped, rate-limited 6-digit OTP in services/etms-ops.
const appOtp = () => require("./etms-ops");
async function custRequestOtp({ tenantId, phone, name, email, req = null }) {
  if (!tenantId || !phone) throw new OpError(400, "BAD_REQUEST", "tenant and phone are required");
  if (!/^\d{10}$/.test(String(phone))) throw new OpError(400, "BAD_PHONE", "Enter a 10-digit mobile number");
  try { appOtp().otpRateGuard({ req, role: "cust", phone, phase: "request" }); } catch (e) { throw new OpError(e.status || 429, e.code || "RATE_LIMITED", e.message); }
  let u = await models.rider_users.findOne({ where: { tenant_id: tenantId, phone } });
  if (!u) {
    // marketplace self-signup: provision the customer on first OTP
    u = await models.rider_users.create({
      tenant_id: tenantId, name: name || `Guest ${String(phone).slice(-4)}`, phone,
      email: email || `${String(phone).replace(/\D/g, "")}@rental.local`,
      password_hash: bcrypt.hashSync("!" + Math.random().toString(36).slice(2), 8),
    });
    await upsertKyc({ tenantId, customerRef: u.id, fields: {}, actor: { kind: "customer", id: u.id } });
  }
  const code = await appOtp().issueAppOtp({ tenantId, role: "cust", phone, identityId: u.id, ttlSecs: OTP_TTL_SECS });
  await fire(tenantId, "auth.login_otp", { direct: { phone }, vars: { otp: code, valid_minutes: Math.round(OTP_TTL_SECS / 60) } });
  // Dev/demo affordance ONLY: with no SMS provider wired locally the storefront
  // could never complete sign-in, so echo the code back when RENTAL_DEV_OTP=1.
  // This env var is never set in production, so the code is never exposed there.
  const out = { ttl_secs: OTP_TTL_SECS, otp_length: 6 };
  if (process.env.RENTAL_DEV_OTP === "1") out.dev_otp = code;
  return out;
}
/** Re-throw an etms-ops OpError as this module's OpError (routes check instanceof). */
const asOp = async (fn) => { try { return await fn(); } catch (e) { if (e && e.status) throw new OpError(e.status, e.code, e.message); throw e; } };
async function custVerifyOtp({ tenantId, phone, otp, req = null }) {
  if (!tenantId) throw new OpError(400, "BAD_REQUEST", "tenant is required");
  await asOp(async () => { appOtp().otpRateGuard({ req, role: "cust", phone, phase: "verify" }); await appOtp().checkAppOtp({ tenantId, role: "cust", phone, otp }); });
  const u = await models.rider_users.findOne({ where: { tenant_id: tenantId, phone } });
  if (!u) throw new OpError(404, "NOT_FOUND", "No account for this number");
  const token = jwt.sign({ aud: "cust", cid: u.id, tid: tenantId }, SECRET, { expiresIn: "30d" });
  return { token, customer: u };
}
function custAuth(req, res, next) {
  const h = req.headers.authorization || "";
  const raw = h.startsWith("Bearer ") ? h.slice(7) : null;
  if (!raw) return res.status(401).json({ ok: false, message: "Missing token" });
  let d;
  try { d = jwt.verify(raw, SECRET); } catch { return res.status(401).json({ ok: false, message: "Session expired" }); }
  if (d.aud !== "cust") return res.status(401).json({ ok: false, message: "Wrong app for this sign-in" });
  req.tenantId = d.tid; req.customerId = d.cid;
  next();
}

/** Marketplace search: listed vehicles, each with a headline rate and (if a
 *  window is given) an availability flag. */
async function searchVehicles({ tenantId, pickupAt, returnAt, vehicleClass }) {
  const cfgs = await models.rental_vehicle_config.findAll({ where: { tenant_id: tenantId, listed: 1, status: 1 } });
  const vehIds = cfgs.map((c) => c.vehicle_id);
  if (!vehIds.length) return [];
  const vehicles = await models.fleet_vehicles.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: vehIds } } });
  const vById = Object.fromEntries(vehicles.map((v) => [v.id, v]));
  const plans = await models.rental_rate_plans.findAll({ where: { tenant_id: tenantId, active: 1, vehicle_id: { [Op.in]: vehIds } } });
  const planByVeh = {}; for (const p of plans) if (!planByVeh[p.vehicle_id]) planByVeh[p.vehicle_id] = p;
  const cards = [];
  for (const c of cfgs) {
    const v = vById[c.vehicle_id]; if (!v) continue;
    if (vehicleClass && v.vehicle_class !== vehicleClass) continue;
    const plan = planByVeh[c.vehicle_id];
    let available = null;
    if (pickupAt && returnAt) { const a = await checkAvailability({ tenantId, vehicleId: c.vehicle_id, pickupAt, returnAt }); available = a.available; }
    cards.push({
      vehicle_id: c.vehicle_id, registration_number: v.registration_number, brand_model: v.brand_model,
      vehicle_class: v.vehicle_class, seats: v.seats, fuel_type: v.fuel_type,
      daily_rate: plan ? Number(plan.daily_rate || 0) : null, deposit: plan ? Number(plan.deposit || c.deposit_default || 0) : Number(c.deposit_default || 0),
      rate_plan_id: plan ? plan.id : null, unlimited_km: c.unlimited_km, allowed_km_day: c.allowed_km_day, available,
    });
  }
  return cards;
}

// ---------------------------------------------------------------- owner/host portal (P12)
async function ownerRequestOtp({ tenantId, phone, req = null }) {
  if (!tenantId || !phone) throw new OpError(400, "BAD_REQUEST", "tenant and phone are required");
  await asOp(async () => appOtp().otpRateGuard({ req, role: "own", phone, phase: "request" }));
  const vs = await models.vendors.findAll({ where: { tenant_id: tenantId, phone }, limit: 2 });
  if (vs.length) {
    const code = await appOtp().issueAppOtp({ tenantId, role: "own", phone, identityId: vs.length === 1 ? vs[0].id : null, ttlSecs: OTP_TTL_SECS });
    await fire(tenantId, "auth.login_otp", { direct: { phone }, vars: { otp: code, valid_minutes: Math.round(OTP_TTL_SECS / 60) } });
  }
  return { ttl_secs: OTP_TTL_SECS, otp_length: 6 };
}
async function ownerVerifyOtp({ tenantId, phone, otp, req = null }) {
  if (!tenantId) throw new OpError(400, "BAD_REQUEST", "tenant is required");
  await asOp(async () => { appOtp().otpRateGuard({ req, role: "own", phone, phase: "verify" }); await appOtp().checkAppOtp({ tenantId, role: "own", phone, otp }); });
  const vs = await models.vendors.findAll({ where: { tenant_id: tenantId, phone }, limit: 2 });
  // QA-2026-11 A6-12: one phone on two vendor rows in one tenant is refused
  if (vs.length > 1) throw new OpError(409, "DUPLICATE_PHONE", "This mobile number is on more than one vendor in this company. Contact your admin to fix the duplicate phone.");
  const v = vs[0];
  if (!v) throw new OpError(404, "NOT_FOUND", "No owner account for this number");
  const token = jwt.sign({ aud: "own", oid: v.id, tid: tenantId }, SECRET, { expiresIn: "30d" });
  return { token, owner: v };
}
function ownerAuth(req, res, next) {
  const h = req.headers.authorization || "";
  const raw = h.startsWith("Bearer ") ? h.slice(7) : null;
  if (!raw) return res.status(401).json({ ok: false, message: "Missing token" });
  let d;
  try { d = jwt.verify(raw, SECRET); } catch { return res.status(401).json({ ok: false, message: "Session expired" }); }
  if (d.aud !== "own") return res.status(401).json({ ok: false, message: "Wrong app for this sign-in" });
  req.tenantId = d.tid; req.ownerId = d.oid;
  next();
}
/** An owner's vehicle ids (from co-ownership rows). */
async function ownerVehicleIds(tenantId, ownerId) {
  const rows = await models.rental_vehicle_ownership.findAll({ where: { tenant_id: tenantId, owner_id: ownerId, active: 1 } });
  return [...new Set(rows.map((r) => r.vehicle_id))];
}

/**
 * Period (monthly) owner payout for the non-per-booking payout types:
 * fixed_monthly pays the fixed amount; min_guarantee pays max(revenue share of
 * the period's completed bookings, the guarantee). revenue_share owners are paid
 * per booking at settlement (P10), so they are skipped here.
 */
async function ownerPeriodSettlement({ tenantId, ownerId, period, actor }) {
  const [y, m] = String(period).split("-").map(Number);
  const from = `${period}-01T00:00:00Z`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const to = `${period}-${String(last).padStart(2, "0")}T23:59:59Z`;
  const rules = await models.rental_vehicle_ownership.findAll({ where: { tenant_id: tenantId, owner_id: ownerId, active: 1 } });
  const out = [];
  for (const o of rules) {
    if (o.payout_type === "revenue_share") continue;
    const bookings = await models.rental_bookings.findAll({ where: { tenant_id: tenantId, vehicle_id: o.vehicle_id, status: "completed", actual_return_at: { [Op.between]: [from, to] } } });
    const ids = bookings.map((b) => b.id);
    const setls = ids.length ? await models.rental_settlements.findAll({ where: { tenant_id: tenantId, booking_id: { [Op.in]: ids } } }) : [];
    const gross = round2(setls.reduce((s, x) => s + Number(x.gross || 0), 0));
    let net;
    if (o.payout_type === "fixed_monthly") net = Number(o.fixed_amount || 0);
    else { const share = round2(gross * Number(o.share_pct ?? o.ownership_pct ?? 0) / 100); net = Math.max(share, Number(o.min_guarantee || 0)); }
    const os = await models.rental_owner_settlements.create({ tenant_id: tenantId, owner_id: ownerId, period, gross, platform_fee: round2(gross - net), owner_share: net, net_payable: net, payout_status: "pending" });
    out.push(os);
  }
  await audit(tenantId, actor, "owner", ownerId, "period_settlement", null, { period, count: out.length });
  return out;
}


// ================================================================
// R1 - Locations (City -> Hub -> Yard), location-aware pricing,
// the allocation engine, and location-scoped access. All helpers
// are tenant-scoped and read the rental_locations master.
// ================================================================

/** All location rows for a tenant, as a {id: row} map (one query, cached per call). */
async function loadLocations(tenantId, transaction) {
  const rows = await models.rental_locations.findAll({ where: { tenant_id: tenantId }, transaction });
  const byId = new Map();
  for (const r of rows) byId.set(r.id, r);
  return byId;
}

/** [self, parent, grandparent...] ids, most specific first. Guards against cycles. */
function ancestorChain(byId, locationId) {
  const chain = []; const seen = new Set();
  let cur = locationId ? byId.get(Number(locationId)) : null;
  while (cur && !seen.has(cur.id)) { seen.add(cur.id); chain.push(cur.id); cur = cur.parent_id ? byId.get(Number(cur.parent_id)) : null; }
  return chain;
}

/** Set of ids for a location and every location beneath it in the tree. */
function descendantSet(byId, locationId) {
  const out = new Set(); if (!locationId) return out;
  const root = Number(locationId); out.add(root);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of byId.values()) {
      if (r.parent_id != null && out.has(Number(r.parent_id)) && !out.has(r.id)) { out.add(r.id); grew = true; }
    }
  }
  return out;
}

/**
 * Resolve the effective rate plan for a vehicle at a location. Precedence,
 * most specific first: a vehicle-scoped plan, then a branch-scoped plan whose
 * branch_id is the booking location or an ancestor (yard -> hub -> city), then
 * a class-scoped plan for the vehicle's class. Returns the plan row or null.
 */
async function pickRatePlan({ tenantId, vehicleId, vehicleClass = null, locationId = null, transaction }) {
  const plans = await models.rental_rate_plans.findAll({ where: { tenant_id: tenantId, active: 1, status: 1 }, transaction });
  if (!plans.length) return null;
  const veh = plans.filter((p) => p.scope === "vehicle" && Number(p.vehicle_id) === Number(vehicleId));
  if (veh.length) return veh[0];
  let chain = [];
  if (locationId != null) { const byId = await loadLocations(tenantId, transaction); chain = ancestorChain(byId, locationId); }
  for (const locId of chain) {
    const hit = plans.find((p) => p.scope === "branch" && Number(p.branch_id) === Number(locId)
      && (!p.vehicle_class || !vehicleClass || p.vehicle_class === vehicleClass));
    if (hit) return hit;
  }
  if (vehicleClass) { const cls = plans.find((p) => p.scope === "class" && p.vehicle_class === vehicleClass); if (cls) return cls; }
  return null;
}

/**
 * Location-scoped access. Returns null when the user is unrestricted (owner or
 * platform_admin role, or no grants at all), otherwise a Set of allowed
 * location ids expanded to include every descendant of each grant.
 */
async function scopedLocationIds({ tenantId, adminUserId, role }) {
  if (!adminUserId) return null;
  if (role === "platform_admin" || role === "org_owner") return null;
  const grants = await models.rental_user_locations.findAll({ where: { tenant_id: tenantId, admin_user_id: adminUserId } });
  if (!grants.length) return null; // no grants = unrestricted, backward compatible
  const byId = await loadLocations(tenantId);
  const allowed = new Set();
  for (const g of grants) for (const id of descendantSet(byId, g.location_id)) allowed.add(id);
  return allowed;
}

/**
 * The allocation engine. Given a location + window (+ optional class), find
 * every rentable vehicle whose home location falls under that location, check
 * each for availability, and rank by a configurable priority.
 *
 * priority:
 *   same_location_first (default) - exact-location vehicles before descendants,
 *                                   then least utilised
 *   least_used  - fewest lifetime bookings first (spreads wear evenly)
 *   longest_idle - most recently idle vehicle last (rotate the fleet)
 *   owner_priority - fleet-owned vehicles before host/owner vehicles (a free
 *                    fleet car earns no host commission)
 *
 * Returns candidates ranked best-first; unavailable vehicles are included with
 * a reason and sorted after all available ones so the operator sees the whole
 * pool.
 */
async function allocateCandidates({ tenantId, locationId = null, pickupAt, returnAt, vehicleClass = null, priority = "same_location_first", limit = 50 }) {
  if (!pickupAt || !returnAt) throw new OpError(400, "BAD_REQUEST", "pickup_at and return_at are required");
  if (ms(returnAt) <= ms(pickupAt)) throw new OpError(400, "BAD_WINDOW", "return must be after pickup");

  const byId = await loadLocations(tenantId);
  const subtree = locationId != null ? descendantSet(byId, locationId) : null;

  const cfgs = await models.rental_vehicle_config.findAll({ where: { tenant_id: tenantId, listed: 1, status: 1 } });
  const inScope = cfgs.filter((c) => subtree ? (c.branch_id != null && subtree.has(Number(c.branch_id))) : true);
  const vehIds = inScope.map((c) => c.vehicle_id);
  if (!vehIds.length) return { location_id: locationId ? Number(locationId) : null, priority, candidates: [] };

  const [vehicles, ownerships, allBookings] = await Promise.all([
    models.fleet_vehicles.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: vehIds } } }),
    models.rental_vehicle_ownership.findAll({ where: { tenant_id: tenantId, vehicle_id: { [Op.in]: vehIds }, active: 1 } }),
    models.rental_bookings.findAll({ where: { tenant_id: tenantId, vehicle_id: { [Op.in]: vehIds } }, attributes: ["vehicle_id", "return_at", "actual_return_at"] }),
  ]);
  const vById = Object.fromEntries(vehicles.map((v) => [v.id, v]));
  const ownedVeh = new Set(ownerships.map((o) => Number(o.vehicle_id)));
  const useCount = {}; const lastReturn = {};
  for (const b of allBookings) {
    useCount[b.vehicle_id] = (useCount[b.vehicle_id] || 0) + 1;
    const t = ms(b.actual_return_at || b.return_at); if (!lastReturn[b.vehicle_id] || t > lastReturn[b.vehicle_id]) lastReturn[b.vehicle_id] = t;
  }

  const out = [];
  for (const c of inScope) {
    const v = vById[c.vehicle_id]; if (!v) continue;
    if (vehicleClass && v.vehicle_class !== vehicleClass) continue;
    const avail = await checkAvailability({ tenantId, vehicleId: c.vehicle_id, pickupAt, returnAt });
    const homeId = c.branch_id != null ? Number(c.branch_id) : null;
    const match = locationId == null ? "any" : (homeId === Number(locationId) ? "exact" : "descendant");
    const plan = await pickRatePlan({ tenantId, vehicleId: c.vehicle_id, vehicleClass: v.vehicle_class, locationId: homeId });
    out.push({
      vehicle_id: c.vehicle_id, registration_number: v.registration_number, brand_model: v.brand_model,
      vehicle_class: v.vehicle_class, seats: v.seats, fuel_type: v.fuel_type,
      home_location_id: homeId, home_location: homeId && byId.get(homeId) ? byId.get(homeId).name : (c.current_location || null),
      location_match: match, available: avail.available, reason: avail.available ? null : avail.reason,
      lifetime_bookings: useCount[c.vehicle_id] || 0, is_fleet_owned: !ownedVeh.has(Number(c.vehicle_id)),
      last_return_ms: lastReturn[c.vehicle_id] || 0,
      rate_plan_id: plan ? plan.id : null, daily_rate: plan ? Number(plan.daily_rate || 0) : null,
      deposit: plan ? Number(plan.deposit || c.deposit_default || 0) : Number(c.deposit_default || 0),
    });
  }

  const matchRank = { exact: 0, descendant: 1, any: 0 };
  out.sort((a, b) => {
    if (a.available !== b.available) return a.available ? -1 : 1;          // available first
    if (priority === "same_location_first" && matchRank[a.location_match] !== matchRank[b.location_match])
      return matchRank[a.location_match] - matchRank[b.location_match];
    if (priority === "owner_priority" && a.is_fleet_owned !== b.is_fleet_owned) return a.is_fleet_owned ? -1 : 1;
    if (priority === "longest_idle") return a.last_return_ms - b.last_return_ms;   // idle longest first
    return (a.lifetime_bookings - b.lifetime_bookings) || (a.vehicle_id - b.vehicle_id); // least used
  });

  return { location_id: locationId ? Number(locationId) : null, priority, count: out.length, candidates: out.slice(0, Math.min(200, limit)) };
}


module.exports = {
  OpError, BLOCKING, TRANSITIONS, checkAvailability, confirmBooking, cancelBooking,
  priceBooking, packagePrice, transitionBooking, acceptQuote,
  kycGate, upsertKyc, verifyKyc, ageAt,
  signAgreement, holdDeposit, handover, extendBooking, returnVehicle, settleBooking,
  custRequestOtp, custVerifyOtp, custAuth, searchVehicles,
  ownerRequestOtp, ownerVerifyOtp, ownerAuth, ownerVehicleIds, ownerPeriodSettlement,
  conflictingBookings, vehicleBlockers, audit, fire, overlaps, holdEnd, OUT,
  // R1 - locations + allocation
  loadLocations, ancestorChain, descendantSet, pickRatePlan, scopedLocationIds, allocateCandidates,
};
