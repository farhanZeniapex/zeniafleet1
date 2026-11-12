"use strict";
/**
 * QA-2026-11: the corporate trip's rules in one place.
 *
 * Booking, assign, close and bill used to call the fare engine with different
 * facts (rental package at one step, hours at another, the dates at a third),
 * so the price moved between steps. The public duty slip, the desk and the
 * client portal also each had their own idea of what a valid date, service,
 * charge or status change is. Everything here is shared by routes/corporate.js,
 * routes/duty.js and routes/client.js.
 */
const crypto = require("crypto");
const { Op } = require("sequelize");
const { tripSpan } = require("./billing");

const models = () => require("../db").models;

/* ------------------------------------------------------------ service type */
const SERVICE_ALIASES = {
  airport: "airport", "airport transfer": "airport", "airport / transfer": "airport", transfer: "airport",
  rental: "rental", local: "rental", "local / rental": "rental", "local rental": "rental",
  outstation: "outstation",
};
/** "Rental" -> "rental"; unknown -> error. Empty stays empty (the desk fills it later). */
function cleanServiceType(v) {
  if (v === undefined) return { value: undefined };
  if (v === null || v === "") return { value: null };
  const s = SERVICE_ALIASES[String(v).trim().toLowerCase()];
  return s ? { value: s } : { error: `Unknown service type "${String(v).slice(0, 40)}": use airport, rental or outstation` };
}

/* ------------------------------------------------------------------- dates */
const YMD = /^\d{4}-\d{2}-\d{2}$/;
function cleanDate(v, label) {
  if (v === undefined) return { value: undefined };
  if (v === null || v === "") return { value: null };
  const s = String(v).trim().slice(0, 10);
  if (!YMD.test(s)) return { error: `${label} must be a date in YYYY-MM-DD form` };
  const d = new Date(`${s}T00:00:00Z`);
  if (isNaN(d) || d.toISOString().slice(0, 10) !== s) return { error: `${label} is not a real calendar date` };
  return { value: s };
}
/** Today in India (the fleet's working day), YYYY-MM-DD. */
const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

/**
 * Start / end date of a booking. End defaults to start. Past start dates are
 * refused unless the caller says the entry is backdated on purpose.
 */
function checkTripDates({ trip_date, trip_end_date }, { allowPast = false, required = false } = {}) {
  const a = cleanDate(trip_date, "Trip date");
  if (a.error) return { error: a.error };
  const z = cleanDate(trip_end_date, "Return date");
  if (z.error) return { error: z.error };
  if (required && !a.value) return { error: "Trip date is required" };
  if (a.value && !allowPast && a.value < todayIST())
    return { error: "The trip date is in the past. Tick Backdated entry if this trip already happened." };
  if (a.value && z.value && z.value < a.value) return { error: "The trip cannot end before it starts" };
  return { trip_date: a.value, trip_end_date: z.value };
}

/* ----------------------------------------------------------------- numbers */
/** A km reading or estimate: whole number, 0..max. */
function cleanKm(v, label, max = 20000) {
  if (v === undefined) return { value: undefined };
  if (v === null || v === "") return { value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) return { error: `${label} must be a number of km from 0 to ${max}` };
  return { value: Math.round(n) };
}
/** A toll / parking / other charge: a real number of rupees, 0..max. */
function cleanCharge(v, label, max = 50000) {
  if (v === undefined || v === null || v === "") return { value: 0 };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) return { error: `${label} must be an amount from 0 to ${max}` };
  return { value: Math.round(n * 100) / 100 };
}

/* ---------------------------------------------------------- phones, media */
/** "9876543210" -> "******3210": what an unauthenticated slip may show. */
function maskPhone(p) {
  const d = String(p || "").replace(/\D/g, "");
  if (!d) return p ? "****" : null;
  return `${"*".repeat(Math.max(0, d.length - 4))}${d.slice(-4)}`;
}
const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
/** A photo or signature posted to the public slip: an image data URL of at most 2 MB. */
function mediaError(dataUrl, label) {
  if (dataUrl === undefined || dataUrl === null || dataUrl === "") return null;
  if (typeof dataUrl !== "string") return `${label}: the photo must be an image`;
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,/i.exec(dataUrl);
  if (!m) return `${label}: the photo must be a JPEG, PNG or WebP image`;
  const bytes = Math.floor(((dataUrl.length - m[0].length) * 3) / 4);
  if (bytes > MAX_MEDIA_BYTES) return `${label}: the photo is larger than 2 MB, please take it again`;
  return null;
}

/* ---------------------------------------------------------------- codes */
// A slip link is a bearer key: random, never derived from the trip code.
const newSlipCode = () => "s" + crypto.randomBytes(7).toString("hex");
const isWeakSlipCode = (code, tripCode) =>
  !!code && (String(code).length < 12 || String(code).toLowerCase() === String(tripCode || "").toLowerCase());

/**
 * Next trip code in the company's TRP series: the highest number ever issued
 * plus one (never the row count, which reuses a deleted trip's code). Shared by
 * the desk and the client portal so both draw from one series.
 */
async function nextTripCode(tenantId) {
  const { sequelize } = require("../db");
  const M = models().corporate_trips;
  const [row] = await sequelize.query(
    "SELECT MAX(CAST(SUBSTRING(trip_code, 5) AS UNSIGNED)) AS n FROM corporate_trips WHERE tenant_id = ? AND trip_code REGEXP '^TRP-[0-9]+$'",
    { replacements: [tenantId], type: sequelize.QueryTypes.SELECT }
  );
  const n = Math.max(7100, Number(row?.n) || 0);
  for (let i = 1; i <= 20; i++) {
    const code = `TRP-${n + i}`;
    if (!(await M.count({ where: { tenant_id: tenantId, trip_code: code } }))) return code;
  }
  return `TRP-${n + 21}${crypto.randomInt(10, 99)}`;
}

/* ----------------------------------------------------- one quote input */
/** What the booking was priced on (hours, night, toll), kept in pricing_snapshot.input. */
function bookingInput(trip) {
  try {
    const s = typeof trip?.pricing_snapshot === "string" ? JSON.parse(trip.pricing_snapshot) : trip?.pricing_snapshot;
    return (s && s.input) || {};
  } catch {
    return {};
  }
}

/**
 * The ONE place a trip becomes fare-engine input. Booking, assign, close and
 * bill all call this, so the same trip prices the same way at every step;
 * a step only overrides what it actually measured (km, hours, charges, days).
 */
function tripQuoteInput(trip, o = {}) {
  const t = trip || {};
  const bi = bookingInput(t);
  const has = (k) => o[k] !== undefined && o[k] !== null && o[k] !== "";
  const out = {
    service_type: has("service_type") ? o.service_type : t.service_type,
    vehicle_class: has("vehicle_class") ? o.vehicle_class : t.vehicle_class,
    state: has("state") ? o.state : t.state,
    rental_package: has("rental_package") ? o.rental_package : t.rental_package,
    distance_km: has("distance_km") ? Number(o.distance_km) || 0 : Number(t.distance_km ?? t.est_distance_km ?? 0) || 0,
    hours: has("hours") ? Number(o.hours) || 0 : Number(t.actual_hours ?? bi.hours ?? 0) || 0,
    night: has("night") ? !!o.night && o.night !== "false" : !!bi.night,
    trip_date: has("trip_date") ? o.trip_date : t.trip_date,
    trip_end_date: has("trip_end_date") ? o.trip_end_date : t.trip_end_date,
  };
  for (const k of ["toll", "parking", "other_charges"]) if (o[k] !== undefined) out[k] = Number(o[k]) || 0;
  if (o.days) out.days = o.days;
  return out;
}

/* ------------------------------------------------------------------- legs */
/**
 * Days actually driven: the CLOSED legs, one per calendar date (a mid-day
 * driver swap closes one leg and opens a continuation on the same date, which
 * is still one day). A leg with no date counts on its own.
 */
function legDayCount(legs) {
  const keys = new Set();
  for (const l of legs || []) {
    if (l.end_km == null) continue;
    keys.add(l.leg_date ? String(l.leg_date).slice(0, 10) : `day${l.day_no}`);
  }
  return keys.size;
}
/** Every day on the slip so far (open ones included), same date rule. */
function legDaysAll(legs) {
  const keys = new Set();
  for (const l of legs || []) keys.add(l.leg_date ? String(l.leg_date).slice(0, 10) : `day${l.day_no}`);
  return keys.size;
}
/** Days the booking covers (inclusive date span). */
const bookedDays = (trip) => tripSpan({ trip_date: trip.trip_date, trip_end_date: trip.trip_end_date }).days;

/**
 * Days to bill: closed days only, never more than the booked span (a day the
 * driver added on the public link bills only after the office approves it,
 * which extends trip_end_date). null = no legs, price on the booked span.
 */
function billDays(trip, legs) {
  if (!legs || !legs.length) return null;
  const closed = legDayCount(legs);
  if (!closed) return null;
  return Math.max(1, Math.min(closed, bookedDays(trip)));
}

/** Keep the trip's start/end/distance a mirror of its legs (readers use the trip). */
async function rollUpLegs(trip, { transaction } = {}) {
  const legs = await models().corporate_trip_legs.findAll({
    where: { tenant_id: trip.tenant_id, trip_id: trip.id }, order: [["day_no", "ASC"]], transaction,
  });
  if (!legs.length) return legs;
  const closed = legs.filter((l) => l.end_km != null);
  const dist = closed.reduce((s, l) => s + (l.distance_km || 0), 0);
  const first = legs[0], last = legs[legs.length - 1];
  await trip.update({
    start_km: first.start_km ?? trip.start_km,
    started_at: first.started_at ?? trip.started_at,
    end_km: last.end_km ?? null,
    ended_at: last.ended_at ?? null,
    distance_km: closed.length ? dist : null,
    updated_at: new Date(),
  }, { transaction });
  return legs;
}

/* ----------------------------------------------------------- status flow */
const FLOW = ["assign_pending", "assigned", "on_trip", "awaiting_slip", "completed", "billed", "settled"];
const NEXT = {
  assign_pending: ["assigned", "cancelled"],
  assigned: ["on_trip", "cancelled"],
  on_trip: ["awaiting_slip", "cancelled"],
  awaiting_slip: ["completed", "cancelled"],
  completed: ["billed", "cancelled"],
  billed: ["settled"],
  settled: [],
  cancelled: [],
};
const LABEL = {
  assign_pending: "Assign pending", assigned: "Assigned", on_trip: "On trip", awaiting_slip: "Awaiting slip",
  completed: "Completed", billed: "Billed", settled: "Settled", cancelled: "Cancelled",
};

/** Why `trip` cannot move to `to`, or null when it can. */
function transitionError(trip, to) {
  const from = trip.status;
  if (!FLOW.includes(to) && to !== "cancelled") return "Invalid status";
  if (from === to) return null;
  if (!(NEXT[from] || []).includes(to))
    return `A trip that is ${LABEL[from] || from} cannot be moved to ${LABEL[to]}`;
  if (to === "cancelled") {
    if (trip.invoice_id) return "This trip is on an invoice: cancel the invoice or raise a credit note first";
    if (trip.bill_no) return `This trip has been billed (${trip.bill_no}): it cannot be cancelled`;
    if ((Number(trip.client_received) || 0) > 0) return "Money has been received against this trip: reverse the receipt first";
    return null;
  }
  if ((to === "assigned" || to === "on_trip") && !trip.driver_id) return "Assign a driver first";
  if (to === "completed" && trip.end_km == null && trip.distance_km == null)
    return "Close the trip from Close Trip: it records the km and the final billing";
  if (to === "billed" && !trip.bill_no && !trip.invoice_id) return "Raise the bill from Bill: it numbers the bill and fixes the amount";
  if (to === "settled") {
    const cost = Number(trip.vendor_cost) || 0;
    if (!trip.driver_id || cost <= 0 || (Number(trip.vendor_paid) || 0) < cost - 0.01)
      return "Record the driver payment from Pay Driver: the trip settles when the payout is complete";
  }
  return null;
}

/* ------------------------------------------------------ driver bookkeeping */
/**
 * Mark a driver on duty / free. Freeing only happens when no other live
 * corporate trip holds the driver; an inactive driver is never touched.
 */
async function setDriverAvailability(tenantId, driverId, availability, { exceptTripId = null, transaction } = {}) {
  if (!driverId) return;
  const m = models();
  if (availability === "available") {
    const busy = await m.corporate_trips.count({
      where: {
        tenant_id: tenantId, driver_id: driverId, status: { [Op.in]: ["assigned", "on_trip"] }, archived_at: null,
        ...(exceptTripId ? { id: { [Op.ne]: exceptTripId } } : {}),
      },
      transaction,
    });
    if (busy) return;
  }
  await m.drivers.update({ availability }, {
    where: { id: driverId, tenant_id: tenantId, availability: { [Op.in]: ["available", "on_trip"] } }, transaction,
  });
}

module.exports = {
  cleanServiceType, cleanDate, todayIST, checkTripDates, cleanKm, cleanCharge,
  maskPhone, mediaError, MAX_MEDIA_BYTES, newSlipCode, isWeakSlipCode, nextTripCode,
  bookingInput, tripQuoteInput, legDayCount, legDaysAll, bookedDays, billDays, rollUpLegs,
  FLOW, NEXT, transitionError, setDriverAvailability,
};
