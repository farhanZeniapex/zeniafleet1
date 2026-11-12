"use strict";
/**
 * Contracted-rate-card billing engine.
 * Turns a client's corporate_rate_cards cells + a trip's facts (service, class,
 * state, distance, hours) into a client-billing amount with a transparent
 * breakdown. This is the number shown on the Assign "confirm" step and the
 * Close-Trip "final client billing": computed, never fabricated.
 *
 * Distance bands (design):
 *   airport    : slab1 ≤15km · slab2 15-25km · slab3 25-50km · extra_km beyond 50
 *   rental     : slab1 8h/80km · slab2 12h/120km · extra_km · extra_hr beyond package
 *   outstation : extra_km ₹/km · min_km_day · driver_allow · night_charge
 */

// map a trip's free-text service to a rate-card service key
// QA-2026-11: an empty service still prices as airport (the historic default
// for a booking taken as "a cab to the airport"), but a service that is named
// and unknown ("helicopter") matches no card and is billed manually, instead
// of silently pricing as an airport slab. Routes whitelist the service anyway
// (services/corp-trip-rules.js cleanServiceType).
function normService(s) {
  const v = String(s || "").toLowerCase().trim();
  if (!v) return "airport";
  if (v.includes("air") || v.includes("transfer") || v.includes("pick")) return "airport";
  if (v.includes("out")) return "outstation";
  if (v.includes("rent") || v.includes("local")) return "rental";
  return null;
}

/**
 * Which rental package is the base: 8h/80km or 12h/120km.
 *
 * The booking records `rental_package` as a label or slot ("12h / 120 km",
 * "slab2", …). When it names the 12-hour package and the card actually holds a
 * slab2, that is the base and inclusions are 12h/120km per day; otherwise the
 * 8h/80km package. Shared by BOTH sides so the client bill and the payout agree
 * on which package they are pricing against.
 */
function rentalBase(card, rental_package) {
  const is12 = /12|120|slab2/i.test(String(rental_package || ""));
  if (is12 && Number(card?.slab2)) return { base: Number(card.slab2), inclKm: 120, inclHr: 12, label: "12h/120km" };
  return { base: Number(card?.slab1) || 0, inclKm: 80, inclHr: 8, label: "8h/80km" };
}

// pick the rate-card cell for a trip; prefer exact state, else home/first with the pair
function pickCell(cells, { service, vehicle_class, state }) {
  const svc = normService(service);
  const match = (c) => c.service === svc && c.vehicle_class === vehicle_class;
  return (
    cells.find((c) => match(c) && c.state === state) ||
    cells.find((c) => match(c) && c.is_home_state) ||
    cells.find((c) => match(c)) ||
    null
  );
}

/**
 * How many DAYS and NIGHTS a trip covers.
 *
 * A four-day outstation booking is not one trip priced once. The contract sells
 * a minimum km PER DAY and a driver allowance PER DAY, and the driver sleeps
 * away from home on the nights in between: bill it as a single day and we hand
 * the client three days of running for free.
 *
 * Inclusive: leave Monday, return Thursday = 4 days, 3 nights.
 */
function tripSpan({ trip_date, trip_end_date, night } = {}) {
  const start = trip_date ? new Date(`${String(trip_date).slice(0, 10)}T00:00:00`) : null;
  const end = trip_end_date ? new Date(`${String(trip_end_date).slice(0, 10)}T00:00:00`) : null;
  if (!start || !end || isNaN(start) || isNaN(end) || end < start) {
    // no range recorded: one day, and a night only if the desk ticked one
    return { days: 1, nights: night ? 1 : 0, multi: false };
  }
  const days = Math.round((end - start) / 86400000) + 1;
  // 4 days away = 3 nights out. A same-day trip has a night only if ticked.
  return { days, nights: days > 1 ? days - 1 : (night ? 1 : 0), multi: days > 1 };
}

// compute the base contracted fare (pre-GST, before toll/parking) + a breakdown
function computeFare(cell, { service, distance_km = 0, hours = 0, night = false, days = 1, nights = null, rental_package = null }) {
  const svc = normService(service);
  const km = Number(distance_km) || 0;
  const D = Math.max(1, Number(days) || 1);
  const N = nights == null ? (night ? 1 : 0) : Math.max(0, Number(nights) || 0);
  const breakdown = [];
  if (!cell) return { base_fare: 0, breakdown: [{ label: "No rate card: bill manually", amount: 0 }] };

  if (svc === "airport") {
    let base;
    if (km <= 15) { base = cell.slab1; breakdown.push({ label: `Airport ≤15 km slab`, amount: cell.slab1 }); }
    else if (km <= 25) { base = cell.slab2; breakdown.push({ label: `Airport 15-25 km slab`, amount: cell.slab2 }); }
    else if (km <= 50) { base = cell.slab3; breakdown.push({ label: `Airport 25-50 km slab`, amount: cell.slab3 }); }
    else {
      const extra = Math.round((km - 50) * (cell.extra_km || 0));
      base = (cell.slab3 || 0) + extra;
      breakdown.push({ label: `Airport 25-50 km slab`, amount: cell.slab3 });
      breakdown.push({ label: `${km - 50} km beyond 50 × ₹${cell.extra_km}`, amount: extra });
    }
    return { base_fare: Math.round(base || 0), breakdown };
  }

  if (svc === "rental") {
    // one package per day: a 3-day rental is three packages. The package is the
    // one that was BOOKED (8h/80km or 12h/120km), and the extra km / extra hours
    // are counted beyond that package's inclusions.
    const { base: pkg, inclKm, inclHr, label } = rentalBase(cell, rental_package);
    let base = pkg * D;
    breakdown.push({ label: D > 1 ? `Rental ${label} package × ${D} days` : `Rental ${label} package`, amount: base });
    const exKm = Math.max(0, km - inclKm * D);
    if (exKm > 0) { const a = Math.round(exKm * (cell.extra_km || 0)); base += a; breakdown.push({ label: `${exKm} extra km × ₹${cell.extra_km}`, amount: a }); }
    const exHr = Math.max(0, (Number(hours) || 0) - inclHr * D);
    if (exHr > 0) { const a = Math.round(exHr * (cell.extra_hr || 0)); base += a; breakdown.push({ label: `${exHr} extra hr × ₹${cell.extra_hr}`, amount: a }); }
    return { base_fare: Math.round(base), breakdown };
  }

  // outstation: the minimum km and the driver allowance are PER DAY
  const minKmDay = cell.min_km_day || 250;
  const minKm = minKmDay * D;
  const chargeableKm = Math.max(km, minKm);
  const kmFare = Math.round(chargeableKm * (cell.extra_km || 0));
  breakdown.push({
    label: `${chargeableKm} km${km < minKm ? ` (min ${minKmDay}/day × ${D} day${D > 1 ? "s" : ""})` : ""} × ₹${cell.extra_km}`,
    amount: kmFare,
  });
  let base = kmFare;
  if (cell.driver_allow) {
    const allow = cell.driver_allow * D;
    base += allow;
    breakdown.push({ label: D > 1 ? `Driver allowance × ${D} days` : `Driver allowance`, amount: allow });
  }
  if (N && cell.night_charge) {
    const nightFare = cell.night_charge * N;
    base += nightFare;
    breakdown.push({ label: N > 1 ? `Night charge × ${N} nights` : `Night charge`, amount: nightFare });
  }
  return { base_fare: Math.round(base), breakdown };
}

// full quote for a trip against a client's cells
function quoteTrip(cells, trip) {
  const cell = pickCell(cells, { service: trip.service_type || trip.service, vehicle_class: trip.vehicle_class, state: trip.state });
  const span = trip.days ? { days: trip.days, nights: trip.nights ?? (trip.days > 1 ? trip.days - 1 : (trip.night ? 1 : 0)), multi: trip.days > 1 } : tripSpan(trip);
  const { base_fare, breakdown } = computeFare(cell, {
    service: trip.service_type || trip.service,
    distance_km: trip.distance_km ?? trip.est_distance_km ?? 0,
    hours: trip.hours, night: trip.night, days: span.days, nights: span.nights,
    rental_package: trip.rental_package,
  });
  const toll = Number(trip.toll) || 0;
  const parking = Number(trip.parking) || 0;
  const other = Number(trip.other_charges) || 0;
  const extras = toll + parking + other;
  return {
    matched: !!cell,
    cell: cell || null,
    span,
    base_fare,
    extras,
    total: base_fare + extras,
    breakdown: [
      ...breakdown,
      ...(toll ? [{ label: "Toll (actuals)", amount: toll }] : []),
      ...(parking ? [{ label: "Parking (actuals)", amount: parking }] : []),
      ...(other ? [{ label: "Other (actuals)", amount: other }] : []),
    ],
  };
}

/**
 * THE COST SIDE, PRICED THE SAME WAY.
 *
 * The client's fare has been computed from a rate card since day one. What we
 * PAY for the cab was typed into the allot form by hand every single time: so
 * the margin on every trip rested on somebody remembering the vendor's rate,
 * and nothing on the trip recorded how the figure was reached.
 *
 * A supplier's rate card is simpler than a client's: cabs are bought per
 * running kilometre with a daily minimum, plus the driver's allowance and a
 * night charge. That is the outstation shape of computeFare, so this is the
 * same arithmetic against the supply-side numbers rather than a second engine.
 *
 * Garage km is included on purpose: the cab leaves the yard before the guest
 * sees it and returns after. We pay for that running; the duty slip never
 * covered it.
 *
 * @param rate  {rate_per_km, min_km_day, driver_allowance, night_charge} from
 *              the vendor or the driver: whoever is being paid.
 * @returns {matched, amount, breakdown, chargeable_km}
 */
function quotePayout(rate, trip = {}) {
  const span = trip.days ? { days: trip.days, nights: trip.nights ?? Math.max(0, trip.days - 1) } : tripSpan(trip);
  const D = Math.max(1, span.days);

  // A rental cab is bought as a package, not per km. Price it the same way the
  // client's rental fare is priced, against the supply-side card stamped on the
  // trip (payout_slab1/slab2 + payout_rate_per_km for extra km + extra_hr).
  if (normService(rate?.service || trip.service) === "rental") {
    const { base: pkg, inclKm, inclHr, label } = rentalBase(
      { slab1: rate?.slab1, slab2: rate?.slab2 }, trip.rental_package
    );
    if (!pkg) {
      return {
        matched: false, amount: 0, chargeable_km: 0,
        breakdown: [{ label: "No rental payout package on file for this supplier: enter it at allotment", amount: 0 }],
      };
    }
    const km = (Number(trip.distance_km) || 0) + (Number(trip.garage_km) || 0);
    let amount = pkg * D;
    const breakdown = [{ label: D > 1 ? `${label} package x ${D} days` : `${label} package`, amount }];
    const exKm = Math.max(0, km - inclKm * D);
    const perKm = Number(rate?.rate_per_km) || 0;
    if (exKm > 0 && perKm) { const a = Math.round(exKm * perKm); amount += a; breakdown.push({ label: `${exKm} extra km x Rs.${perKm}`, amount: a }); }
    const exHr = Math.max(0, (Number(trip.hours) || 0) - inclHr * D);
    const exHrRate = Number(rate?.extra_hr) || 0;
    if (exHr > 0 && exHrRate) { const a = Math.round(exHr * exHrRate); amount += a; breakdown.push({ label: `${exHr} extra hr x Rs.${exHrRate}`, amount: a }); }
    return { matched: true, amount, chargeable_km: Math.max(km, inclKm * D), days: D, nights: span.nights, breakdown };
  }

  const perKm = Number(rate?.rate_per_km) || 0;
  if (!perKm) {
    return {
      matched: false, amount: 0, chargeable_km: 0,
      breakdown: [{ label: "No Rs./km on file for this supplier: enter the payout by hand", amount: 0 }],
    };
  }
  const km = (Number(trip.distance_km) || 0) + (Number(trip.garage_km) || 0);
  const minKmDay = Number(rate.min_km_day) || 0;
  const minKm = minKmDay * D;
  const chargeable = Math.max(km, minKm);
  const kmAmount = Math.round(chargeable * perKm);
  const breakdown = [{
    label: `${chargeable} km${km < minKm ? ` (minimum ${minKmDay}/day x ${D})` : ""} x Rs.${perKm}` +
      (trip.garage_km ? ` · includes ${trip.garage_km} km garage` : ""),
    amount: kmAmount,
  }];
  let amount = kmAmount;
  const allow = (Number(rate.driver_allowance) || 0) * D;
  if (allow) { amount += allow; breakdown.push({ label: D > 1 ? `Driver allowance x ${D} days` : "Driver allowance", amount: allow }); }
  const nights = span.nights ?? (trip.night ? 1 : 0);
  const night = (Number(rate.night_charge) || 0) * nights;
  if (night) { amount += night; breakdown.push({ label: nights > 1 ? `Night charge x ${nights} nights` : "Night charge", amount: night }); }
  return { matched: true, amount, chargeable_km: chargeable, days: D, nights, breakdown };
}

module.exports = { normService, pickCell, computeFare, quoteTrip, quotePayout, tripSpan };
