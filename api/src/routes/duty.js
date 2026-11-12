"use strict";
/**
 * PUBLIC Digital Duty Slip: /duty/:code  (NO admin auth).
 * This is the link that lands on the driver's phone (served at /d/<code> on the console host, e.g. admin.pulpitcabs.com/d/s1a2b3...).
 * Opening it captures location + time; the driver logs start/end odometer WITH a
 * live GPS + timestamped photo; the guest then verifies, rates, and authorises the
 * slip by on-screen signature OR an OTP. Everything syncs straight back to the
 * office trip. Looked up by slip_code (the public key), so it is tenant-agnostic.
 */
const router = require("express").Router();
const { models } = require("../db");
const geocode = require("../services/geocode");
const { logoDataUri } = require("../services/branding");
// QA-2026-11: shared trip rules (legs, charges, media, codes) and a per-IP limit
const rules = require("../services/corp-trip-rules");
const notify = require("../services/notify");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });

// ---- a per-IP limit like share.js: plenty for a driver's day, useless for
// guessing codes. Misses (unknown codes) have a much tighter budget. ----
const WINDOW_MS = 10 * 60 * 1000;
const MAX_HITS = 240;
const MAX_MISSES = 30;
const hits = new Map(); // ip -> { n, miss, start }
function hitFor(ip) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start > WINDOW_MS) hits.delete(k);
  const key = String(ip || "unknown");
  let h = hits.get(key);
  if (!h || now - h.start > WINDOW_MS) { h = { n: 0, miss: 0, start: now }; hits.set(key, h); }
  return h;
}
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("X-Robots-Tag", "noindex, nofollow");
  res.set("Referrer-Policy", "no-referrer");
  const h = hitFor(req.ip);
  h.n += 1;
  if (h.n > MAX_HITS || h.miss > MAX_MISSES)
    return fail(res, 429, "Too many requests from this connection. Please wait a few minutes and try again.");
  // count a 404 as a miss once the response is known
  res.on("finish", () => { if (res.statusCode === 404) h.miss += 1; });
  next();
});

const OPEN_STATUSES = ["assign_pending", "assigned", "on_trip"];

// Older links were the lower-cased trip code, and two trips could share one
// (trp-7101 belonged to a submitted trip AND a live one, so the live trip's
// driver was shown the finished slip). When a code matches several trips, the
// one still being driven wins; otherwise the newest. New links are random.
async function loadTrip(code) {
  const rows = await models.corporate_trips.findAll({
    where: { slip_code: String(code || "").toLowerCase() },
    include: [
      { model: models.customers, attributes: ["id", "name", "account_code"] },
      { model: models.tenants, attributes: ["name", "slug"] },
    ],
    order: [["id", "DESC"]],
  });
  const trip = rows.length <= 1
    ? rows[0] || null
    : rows.find((t) => !t.slip_submitted_at && OPEN_STATUSES.includes(t.status)) || rows[0];
  if (trip) Object.assign(trip, await slipBrand(trip.tenant_id));
  return trip;
}

// The company's own uploaded logo (Settings, Branding: tenant_settings.logo_path)
// as a data URI for the slip header, or null when it has none; the page then
// keeps using /brand/<slug>.png as before. Also its short name
// (extra.brand.short_name, e.g. "Pulpit") for "<name> office" on the slip.
async function slipBrand(tenantId) {
  const none = { brandLogo: null, brandShort: null };
  if (!tenantId) return none;
  try {
    const s = await models.tenant_settings.findOne({ where: { tenant_id: tenantId }, attributes: ["logo_path", "extra"] });
    if (!s) return none;
    let extra = s.extra;
    if (typeof extra === "string") { try { extra = JSON.parse(extra); } catch { extra = null; } }
    const short = extra && ((extra.brand && extra.brand.short_name) || extra.short_name);
    return { brandLogo: s.logo_path ? logoDataUri(s.logo_path) : null, brandShort: short ? String(short) : null };
  } catch {
    return none;
  }
}

// Once the guest has signed (or the office has closed or billed the trip) the
// public link is read-only: nothing on it can be changed or re-submitted.
const locked = (t) => !!t.slip_submitted_at || !OPEN_STATUSES.includes(t.status);
const LOCKED_MSG = "This duty slip has already been signed off. Contact the office if something needs correcting.";

// The slip is a client-facing document, so it shows a stable CLIENT REFERENCE,
// never the customer's registered company name. Prefer their account code
// (pil, devx…) upshifted; fall back to a zero-padded id.
function clientRef(t) {
  const code = t.customer?.account_code && String(t.customer.account_code).trim();
  if (code) return code.toUpperCase();
  return t.client_id ? `CL-${String(t.client_id).padStart(4, "0")}` : null;
}

// Guest OTP sign-off is OFF until codes are sent by SMS and kept server-side.
// The old code was a formula of the trip id and was shown on the driver's own
// screen, so a driver could "authorise" a slip without the guest. Every slip
// submitted in production so far was signed on screen.
const OTP_OFF_MSG = "Guest code is not available yet. Please ask the guest to sign on screen.";

// which screen the phone should show. `legs` (optional) makes it multi-day aware:
// when the current day is closed but more days remain, the phone shows "day_done"
// so the driver can Add day or hand off.
function stepOf(t, legs) {
  if (["completed", "billed", "settled"].includes(t.status) || t.slip_submitted_at) return "submitted";
  if (Array.isArray(legs) && legs.length) {
    const cur = legs[legs.length - 1];
    if (cur.started_at && cur.end_km == null) return "end";      // a day is running
    // QA-2026-11: a mid-day driver swap continues the same date, so count dates
    if (cur.end_km != null && rules.legDaysAll(legs) < expectedDays(t) && t.guest_rating == null && !t.slip_submitted_at)
      return "day_done";                                          // day closed, booked days remain -> nudge Add day
  }
  if (t.end_km != null && t.guest_rating == null && t.parking != null) return "handoff";
  if (t.start_km != null && t.end_km == null) return "end";
  if (t.started_at) return "running";
  return "start";
}

// QA-2026-11: phones are masked on every public read; the full numbers (for
// the call buttons) only go out on POST /open while the duty is still live.
const isLive = (t) => !t.slip_submitted_at && OPEN_STATUSES.includes(t.status);
function publicTrip(t, legs, { full = false } = {}) {
  const phone = (p) => (full && isLive(t) ? p : rules.maskPhone(p));
  const legRows = Array.isArray(legs) ? legs.map((l) => ({
    day_no: l.day_no, leg_date: l.leg_date, status: l.status,
    start_km: l.start_km, started_at: l.started_at, end_km: l.end_km, ended_at: l.ended_at,
    distance_km: l.distance_km,
  })) : undefined;
  const cur = Array.isArray(legs) && legs.length ? legs[legs.length - 1] : null;
  return {
    trip_code: t.trip_code, slip_code: t.slip_code, status: t.status,
    // multi-day: the legs captured so far, how many days the slip should run, and
    // whether the driver may open the next day right now.
    legs: legRows,
    days_expected: expectedDays(t),
    // the driver can always extend a slip whose current day is closed (a trip can
    // run longer than the desk booked); the day_done step is only a NUDGE when the
    // booked span still has days left.
    can_add_day: !t.slip_submitted_at && !!cur && cur.end_km != null,
    // the driver may hand the duty back before starting it
    can_decline: isLive(t) && !!t.driver_id && !t.started_at && !(Array.isArray(legs) && legs.some((l) => l.started_at)),
    // SaaS brand for the slip header (tenant, not Zenia). `logo` (a data URI) is
    // sent only when the company uploaded one; without it the page uses /brand/<slug>.png.
    brand: t.tenant
      ? { name: t.tenant.name, slug: (t.tenant.slug || "").toLowerCase(), ...(t.brandShort ? { short_name: t.brandShort } : {}), ...(t.brandLogo ? { logo: t.brandLogo } : {}) }
      : null,
    guest_name: t.guest_name, guest_phone: phone(t.guest_phone),
    // client-facing: reference + the client's UNIQUE DB id (customers.id),
    // never the registered company name
    client_ref: clientRef(t),
    client_no: t.client_id != null ? `#${String(t.client_id).padStart(5, "0")}` : null,
    pickup_address: t.pickup_address, drop_address: t.drop_address,
    reporting_at: t.reporting_at, trip_date: t.trip_date, trip_time: t.trip_time,
    service_type: t.service_type, vehicle_class: t.vehicle_class,
    driver_name: t.driver_name, driver_phone: phone(t.driver_phone), vehicle_label: t.vehicle_label,
    // the driver logged a day beyond the booking: the office has to approve it
    extra_day_requested: !!t.extra_day_requested,
    open_location: t.open_location, slip_opened_at: t.slip_opened_at,
    start_km: t.start_km, started_at: t.started_at, end_km: t.end_km, ended_at: t.ended_at,
    // where the duty actually started and ended, in words
    start_address: t.start_address, end_address: t.end_address,
    distance_km: t.distance_km, parking: t.parking, toll: t.toll, other_charges: t.other_charges,
    guest_rating: t.guest_rating, guest_feedback: t.guest_feedback,
    auth_method: t.auth_method, slip_signed_by: t.slip_signed_by, slip_submitted_at: t.slip_submitted_at,
  };
}

async function saveMedia(trip, kind, { data_url, lat, lng, label, leg_id } = {}) {
  if (!data_url) return null;
  return models.trip_slip_media.create({
    tenant_id: trip.tenant_id, trip_id: trip.id, leg_id: leg_id ?? null, kind, data_url,
    lat: lat ?? null, lng: lng ?? null, captured_at: new Date(), label: label || null,
  });
}

// ---- multi-day legs ----
// A slip is one trip; a trip out for N days is N legs. The trip's own
// start_km / end_km / distance_km stay a ROLLED-UP mirror of the legs so every
// existing reader (billing, the invoice, the pipeline) keeps working unchanged.
async function legsOf(trip) {
  return models.corporate_trip_legs.findAll({
    where: { tenant_id: trip.tenant_id, trip_id: trip.id }, order: [["day_no", "ASC"]],
  });
}
async function rollUp(trip) {
  await rules.rollUpLegs(trip);
}
// number of days the slip is meant to run (the date span), so we know when the
// last day has been captured and the driver should hand off rather than add more.
function expectedDays(trip) {
  if (!trip.trip_date || !trip.trip_end_date) return 1;
  const a = new Date(`${String(trip.trip_date).slice(0, 10)}T00:00:00`);
  const b = new Date(`${String(trip.trip_end_date).slice(0, 10)}T00:00:00`);
  if (isNaN(a) || isNaN(b) || b < a) return 1;
  return Math.round((b - a) / 86400000) + 1;
}

/**
 * Turn the fix we just stamped into an address the office can read.
 *
 * Best-effort by design: the driver is standing next to a car with one bar of
 * signal, and a slow geocoder must never be the reason a duty cannot start.
 */
async function addressFor(lat, lng) {
  if (lat == null || lng == null) return null;
  const r = await geocode.reverse(lat, lng).catch(() => null);
  return r?.address || null;
}

// ---- view ----
router.get("/:code", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  const legs = await legsOf(trip);
  return ok(res, { trip: publicTrip(trip, legs), step: stepOf(trip, legs), otp_available: false });
});

// ---- driver opens the link → capture GPS + time ----
router.post("/:code/open", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  const b = req.body || {};
  if (b.lat != null && !Number.isFinite(Number(b.lat))) b.lat = null;
  if (b.lng != null && !Number.isFinite(Number(b.lng))) b.lng = null;
  if (b.lat != null) { b.lat = Number(b.lat); b.lng = b.lng != null ? Number(b.lng) : null; }
  if (b.location != null) b.location = String(b.location).slice(0, 200);
  if (!trip.slip_opened_at && !locked(trip)) {
    await trip.update({
      slip_opened_at: new Date(), open_lat: b.lat ?? null, open_lng: b.lng ?? null,
      open_location: b.location || (b.lat != null ? `${b.lat.toFixed?.(4) ?? b.lat}, ${b.lng?.toFixed?.(4) ?? b.lng}` : null),
      updated_at: new Date(),
    });
  }
  const legs = await legsOf(trip);
  return ok(res, { trip: publicTrip(trip, legs, { full: true }), step: stepOf(trip, legs), otp_available: false });
});

// ---- Step 1 · start the day (odometer + live GPS/timestamp photo) ----
// Writes into the current OPEN leg (day 1 is created on the fly if none exists).
router.post("/:code/start", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  if (locked(trip)) return fail(res, 409, LOCKED_MSG);
  const b = req.body || {};
  if (!trip.driver_id) return fail(res, 400, "No driver is assigned to this duty yet");
  const km = parseInt(b.start_km, 10);
  if (!Number.isFinite(km) || km < 0 || km > 2000000) return fail(res, 400, "Start odometer is required");
  const perr = rules.mediaError(b.photo, "Start odometer");
  if (perr) return fail(res, 400, perr);
  let legs = await legsOf(trip);
  let leg = legs[legs.length - 1] || null;
  if (leg && leg.end_km != null) return fail(res, 400, "This day is closed: tap Add day to start the next day");
  // QA-2026-11: a running day is never restarted (that rewrote its start km)
  if (leg && leg.started_at && leg.end_km == null)
    return fail(res, 400, `Day ${leg.day_no} is already running from ${leg.start_km} km: end it before starting again`);
  if (!leg) {
    leg = await models.corporate_trip_legs.create({
      tenant_id: trip.tenant_id, trip_id: trip.id, day_no: 1, leg_date: trip.trip_date, status: "open",
    });
  }
  // odometer must not go backwards versus the previous day's close
  const prevClosed = legs.filter((l) => l.end_km != null).pop();
  if (prevClosed && km < prevClosed.end_km) return fail(res, 400, `Start odometer cannot be less than day ${prevClosed.day_no} end (${prevClosed.end_km})`);
  await leg.update({ start_km: km, started_at: new Date(), start_lat: b.lat ?? null, start_lng: b.lng ?? null, status: "running" });
  await saveMedia(trip, "start_odo", { data_url: b.photo, lat: b.lat, lng: b.lng, label: `Day ${leg.day_no} start ${km} km`, leg_id: leg.id });
  if (leg.day_no === 1) await trip.update({ start_address: await addressFor(b.lat, b.lng) });
  if (trip.status === "assigned") await trip.update({ status: "on_trip" });
  await rollUp(trip);
  legs = await legsOf(trip);
  return ok(res, { trip: publicTrip(trip, legs), step: stepOf(trip, legs) });
});

// ---- Step 2 · end the day (odometer + live GPS/timestamp photo) ----
router.post("/:code/end", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  if (locked(trip)) return fail(res, 409, LOCKED_MSG);
  const b = req.body || {};
  const km = parseInt(b.end_km, 10);
  if (!Number.isFinite(km) || km < 0 || km > 2000000) return fail(res, 400, "End odometer is required");
  const perr = rules.mediaError(b.photo, "End odometer");
  if (perr) return fail(res, 400, perr);
  let legs = await legsOf(trip);
  const leg = legs.filter((l) => l.started_at != null && l.end_km == null).pop();
  if (!leg) return fail(res, 400, "No running day to close: start the day first");
  if (leg.start_km != null && km < leg.start_km) return fail(res, 400, "End odometer cannot be less than start");
  const distance = leg.start_km != null ? Math.max(0, km - leg.start_km) : null;
  await leg.update({ end_km: km, ended_at: new Date(), end_lat: b.lat ?? null, end_lng: b.lng ?? null, distance_km: distance, status: "closed" });
  await saveMedia(trip, "end_odo", { data_url: b.photo, lat: b.lat, lng: b.lng, label: `Day ${leg.day_no} end ${km} km`, leg_id: leg.id });
  await trip.update({
    end_address: await addressFor(b.lat, b.lng),
    parking: trip.parking || 0, toll: trip.toll || 0, other_charges: trip.other_charges || 0, updated_at: new Date(),
  });
  await rollUp(trip);
  legs = await legsOf(trip);
  const totalDist = legs.filter((l) => l.end_km != null).reduce((s, l) => s + (l.distance_km || 0), 0);
  return ok(res, { trip: publicTrip(trip, legs), step: stepOf(trip, legs), distance_km: distance, total_distance_km: totalDist });
});

// ---- Add day · open the next leg on THIS SAME slip ----
// The "secondary on the same duty slip": no new slip, no new booking. The next
// day starts fresh (start -> end) and the bill folds it in automatically.
router.post("/:code/day", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  if (locked(trip)) return fail(res, 409, LOCKED_MSG);
  let legs = await legsOf(trip);
  const last = legs[legs.length - 1] || null;
  // QA-2026-11: day 1 starts with Start duty, not with Add day
  if (!last) return fail(res, 400, "Start day 1 first: Add day opens the next day after one is closed");
  if (last.end_km == null) return fail(res, 400, "Close the current day before adding the next");
  const dayNo = (last?.day_no || 0) + 1;
  const b = req.body || {};
  const ld = rules.cleanDate(b.leg_date, "Day date");
  if (ld.error) return fail(res, 400, ld.error);
  // the next calendar day after the last one, when the phone did not say
  const prevDate = last.leg_date ? String(last.leg_date).slice(0, 10) : (trip.trip_date ? String(trip.trip_date).slice(0, 10) : null);
  const nextOf = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const legDate = ld.value || (prevDate ? nextOf(prevDate) : null);
  if (legDate && prevDate && legDate < prevDate) return fail(res, 400, "A new day cannot be dated before the previous one");
  const leg = await models.corporate_trip_legs.create({
    tenant_id: trip.tenant_id, trip_id: trip.id, day_no: dayNo, leg_date: legDate, status: "open",
  });
  // QA-2026-11 (P0): this is a public bearer link, so it never stretches the
  // booking. A day beyond the booked end is flagged for the office to approve
  // (Corporate > trip > Approve extra day); until then the bill stays on the
  // booked days.
  legs = await legsOf(trip);
  const beyond = (legDate && trip.trip_end_date && legDate > String(trip.trip_end_date).slice(0, 10))
    || rules.legDaysAll(legs) > expectedDays(trip);
  if (beyond && !trip.extra_day_requested) await trip.update({ extra_day_requested: true, updated_at: new Date() });
  return ok(res, { trip: publicTrip(trip, legs), step: "start", day_no: leg.day_no, extra_day_requested: !!trip.extra_day_requested });
});

// ---- Remove a day that was added by mistake (never started) ----
router.post("/:code/day/remove", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  if (locked(trip)) return fail(res, 409, LOCKED_MSG);
  const legs = await legsOf(trip);
  const last = legs[legs.length - 1] || null;
  if (!last || last.day_no === 1 || last.started_at) return fail(res, 400, "Only a day that has not been started can be removed");
  await last.destroy();
  const rest = await legsOf(trip);
  if (trip.extra_day_requested && rules.legDaysAll(rest) <= expectedDays(trip)) await trip.update({ extra_day_requested: false, updated_at: new Date() });
  return ok(res, { trip: publicTrip(trip, rest), step: stepOf(trip, rest) });
});

/**
 * Step 3 · trip charges (parking / toll / others): WITH the receipts.
 *
 * A toll figure typed into a phone is a claim; the receipt photographed beside
 * it is the thing accounts can put in front of a client who queries the bill.
 * The driver is standing at the booth anyway: this is the only moment the
 * paper still exists.
 */
router.post("/:code/charges", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  if (locked(trip)) return fail(res, 409, LOCKED_MSG);
  const b = req.body || {};
  // QA-2026-11 (P0): real rupee amounts, 0 to 50,000, and image receipts only
  const ct = rules.cleanCharge(b.toll, "Toll");
  const cp = rules.cleanCharge(b.parking, "Parking");
  const co = rules.cleanCharge(b.other_charges, "Other charges");
  const bad = ct.error || cp.error || co.error
    || rules.mediaError(b.toll_photo, "Toll receipt") || rules.mediaError(b.parking_photo, "Parking receipt") || rules.mediaError(b.other_photo, "Other receipt");
  if (bad) return fail(res, 400, bad);
  const toll = ct.value, parking = cp.value, other = co.value;
  await Promise.all([
    saveMedia(trip, "toll_receipt", { data_url: b.toll_photo, lat: b.lat, lng: b.lng, label: `Toll Rs.${toll}` }),
    saveMedia(trip, "parking_receipt", { data_url: b.parking_photo, lat: b.lat, lng: b.lng, label: `Parking Rs.${parking}` }),
    saveMedia(trip, "other_receipt", { data_url: b.other_photo, lat: b.lat, lng: b.lng, label: `Other Rs.${other}` }),
  ]);
  await trip.update({ parking, toll, other_charges: other, updated_at: new Date() });
  return ok(res, { trip: publicTrip(trip), step: stepOf(trip) });
});

// ---- OTP: off until it is real (see OTP_OFF_MSG) ----
router.post("/:code/otp/send", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  return fail(res, 400, OTP_OFF_MSG);
});

// ---- guest hand-off: verify + rate + authorise (sign OR otp) → submit ----
router.post("/:code/submit", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  if (locked(trip)) return fail(res, 409, LOCKED_MSG);
  const b = req.body || {};
  if (b.auth_method === "otp") return fail(res, 400, OTP_OFF_MSG);
  const method = "sign";
  // QA-2026-11: every day on the slip is closed before the guest signs
  const legsNow = await legsOf(trip);
  const openLeg = legsNow.find((l) => l.end_km == null);
  if (openLeg) {
    return fail(res, 400, openLeg.started_at
      ? `Day ${openLeg.day_no} is still running: end it before the guest signs`
      : `Day ${openLeg.day_no} was added but never started: start and end it, or remove it, before the guest signs`);
  }
  if (!legsNow.length && trip.start_km != null && trip.end_km == null) return fail(res, 400, "End the duty before the guest signs");
  let rating = trip.guest_rating;
  if (b.rating != null && b.rating !== "") {
    rating = Number(b.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return fail(res, 400, "Rating is 1 to 5 stars");
  }
  const serr = rules.mediaError(b.signature, "Signature");
  if (serr) return fail(res, 400, serr);
  if (b.signature) {
    await saveMedia(trip, "signature", { data_url: b.signature, label: `Signed by ${trip.guest_name}` });
  } else {
    return fail(res, 400, "The guest's signature is required");
  }
  await trip.update({
    guest_rating: rating,
    guest_feedback: b.feedback != null ? String(b.feedback).slice(0, 1000) : trip.guest_feedback,
    auth_method: method, slip_signed_by: b.signed_by ? String(b.signed_by).slice(0, 120) : trip.guest_name,
    slip_submitted_at: new Date(), status: "awaiting_slip", updated_at: new Date(),
  });
  // QA-2026-11: the duty is over: the driver is free unless another trip holds him
  await rules.setDriverAvailability(trip.tenant_id, trip.driver_id, "available", { exceptTripId: trip.id }).catch(() => undefined);
  return ok(res, { trip: publicTrip(trip), step: "submitted" });
});

/**
 * QA-2026-11 (P2-15): the driver hands the duty back before starting it.
 *
 * Only before the first odometer reading: once the cab is on the road the
 * office re-assigns (with a handover reading) instead. The trip goes back to
 * the assign queue with no driver, the link the driver holds stops working,
 * and the desk hears about it at once.
 */
router.post("/:code/decline", async (req, res) => {
  const trip = await loadTrip(req.params.code);
  if (!trip) return fail(res, 404, "Duty slip not found");
  if (locked(trip)) return fail(res, 409, LOCKED_MSG);
  const legs = await legsOf(trip);
  if (trip.started_at || trip.start_km != null || legs.some((l) => l.started_at))
    return fail(res, 400, "The duty has started: call the office to hand it over");
  if (!trip.driver_id || !["assigned", "assign_pending"].includes(trip.status))
    return fail(res, 400, "This duty is not assigned to a driver");
  const reason = String((req.body || {}).reason || "").trim().slice(0, 200) || null;
  const prev = { driver_id: trip.driver_id, driver_name: trip.driver_name, driver_phone: trip.driver_phone, vehicle_label: trip.vehicle_label };
  // atomic: only the trip still in this state with this driver changes
  const [n] = await models.corporate_trips.update({
    status: "assign_pending", driver_id: null, driver_name: null, driver_phone: null,
    vehicle_id: null, vehicle_label: null, assigned_at: null, assigned_by: null, vendor_cost: 0,
    slip_code: rules.newSlipCode(), slip_opened_at: null, open_lat: null, open_lng: null, open_location: null,
    close_notes: [trip.close_notes, `Declined by driver ${prev.driver_name || ""}${reason ? `: ${reason}` : ""}`].filter(Boolean).join(" | "),
    updated_at: new Date(),
  }, { where: { id: trip.id, driver_id: prev.driver_id, status: trip.status, started_at: null, slip_submitted_at: null } });
  if (!n) return fail(res, 409, "This duty changed a moment ago: reload the page");
  await models.corporate_trip_legs.destroy({ where: { tenant_id: trip.tenant_id, trip_id: trip.id, started_at: null } });
  await rules.setDriverAvailability(trip.tenant_id, prev.driver_id, "available", { exceptTripId: trip.id });
  await notify.emit({ tenantId: trip.tenant_id }, "corp.trip_declined", {
    entity: { type: "corporate_trip", id: trip.id },
    hints: { customer_id: trip.client_id },
    direct: { travel_desk: { name: trip.booker_name, phone: trip.booker_phone, email: trip.booker_email } },
    vars: {
      trip_code: trip.trip_code, guest_name: trip.guest_name, driver_name: prev.driver_name || "",
      driver_phone: prev.driver_phone || "", vehicle_number: prev.vehicle_label || "", reason: reason || "",
      trip_date: trip.trip_date, pickup_address: trip.pickup_address,
    },
  }).catch(() => undefined);
  return ok(res, { declined: true, message: "Thank you. The office has been told and will assign another driver." });
});

// for tests: clear the per-IP counters
router.limiter = { reset: () => hits.clear(), MAX_HITS, MAX_MISSES, WINDOW_MS };

module.exports = router;
