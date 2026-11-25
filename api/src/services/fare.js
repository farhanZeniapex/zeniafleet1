"use strict";
/**
 * Fare engine: same algorithm as production (pulpit_rider_backend
 * src/controller/website/trip_booking.js), with deliberate fixes:
 *
 *  FIX 1  `distance` is request-scoped. Production keeps it in a module-level
 *         variable, so concurrent requests leak each other's distance and the
 *         API echoes a stale value.
 *  FIX 2  Route overrides match on pickup_city/drop_city in BOTH directions.
 *         Production compares full addresses ("Delhi, India") against city
 *         names stored in the table, so the override can never match.
 *  FIX 3  Local/rental loops return ALL matching vehicles. Production
 *         `return`s inside the first loop iteration.
 *
 * Formula semantics (verified against live quotes to the paisa on 2026-07-23):
 *  one-way    subtotal = max(km, local_base_km_per_day) * per_km + local_driver_allowances
 *  round trip km = 2*oneway; if days==1 floor 300; else floor 300*days;
 *             subtotal = max(km, local_base_km_per_day) * per_km + driver_allowances * days
 *  local      subtotal = base_fare + max(km,10) * band.per_km   (reject > 80 km)
 *  rental     subtotal = package slab price for the hour count
 *  everywhere gst = subtotal * gst%/100; total = subtotal + gst
 */
const { Op } = require("sequelize");
const { models } = require("../db");
const { getDistanceKm } = require("./distance");
const stateResolver = require("./state-resolver");

const round2 = (n) => (parseFloat(n) || 0).toFixed(2);
const tenantWhere = (tenantId, where = {}) => tenantId == null ? where : { ...where, tenant_id: Number(tenantId) };

/**
 * Rate rows for one state, falling back to the DEFAULT card.
 *
 * Every state has its own card, so the fallback is not the normal path: it is
 * what catches a pickup we could not place (an address Google could not
 * classify, a coordinate at sea) and any state whose card someone has
 * deliberately switched off. Falling back beats refusing to quote.
 */
async function forState(model, stateCode, opts = {}, tenantId = null) {
  const base = tenantWhere(tenantId, opts.where || {});
  if (stateCode) {
    const rows = await model.findAll({ ...opts, where: { ...base, state_code: stateCode } });
    if (rows.length) return rows;
  }
  return model.findAll({ ...opts, where: { ...base, state_code: null } });
}

/** The state that prices this trip, plus how we worked it out. */
async function pricingState(p) {
  const hit = await stateResolver.resolve(p);
  return hit || homeState();
}

/**
 * When the pickup cannot be placed (an address Google cannot classify, a
 * coordinate outside the directory), price on the operator's HOME state card
 * rather than a separate "default" card that nobody remembers to maintain.
 * HOME_STATE_CODE in the environment overrides the built-in home (Gujarat).
 */
function homeState() {
  const code = String(process.env.HOME_STATE_CODE || "GJ").toUpperCase();
  let name = null;
  try { name = require("../data/india-geo").findState(code)?.state || null; } catch (_) { /* name is cosmetic */ }
  return { code, state: name || (code === "GJ" ? "Gujarat" : code), via: "home_state" };
}

/**
 * Attach the pricing state to a tier's result so every caller: the website,
 * the enquiry snapshot, the admin's manual quote: can say which card was used
 * and how it was chosen, instead of the state being an invisible input.
 */
function withState(result, state) {
  return { ...result, state_code: state?.code || null, state: state?.state || null, state_via: state?.via || null };
}

function vehicleCard(type, fare, overrides = {}) {
  return {
    vehicle_id: type.id,
    name: type.name,
    fare_per_km: fare.perKm,
    seat_capacity: type.seat_capacity,
    image: type.img,
    base_km_per_day: fare.baseKmPerDay,
    driver_allowance: fare.driverAllowance,
    info: type.info,
    gst_percentage: fare.gstPct,
    advance_booking: fare.advanceBooking,
    local_base_fare: fare.localBaseFare,
    subtotal: round2(fare.subtotal),
    gst: round2(fare.gst),
    total: round2(fare.total),
    displayPrice: round2(fare.total * (parseFloat(type.display_price_factor) || 1)),
    // ---- how the subtotal was actually arrived at (additive) ----
    // The three fields above are production's, and two of them lie about their
    // own names: on the outstation card `local_base_fare` carries a KM figure.
    // These are the unambiguous ones, and they are what the booking's fare
    // breakdown reads months later, so it never has to guess the arithmetic.
    chargeable_km: fare.chargeableKm ?? null,   // km actually billed (after any minimum)
    min_km: fare.minKm ?? null,                 // the minimum that was applied, if any
    base_fare: fare.baseFare ?? null,           // flat component added before per-km
    flat_price: fare.flatPrice ?? null,         // set when the tier is a fixed price, not a formula
    ...overrides,
  };
}

function applyGst(subtotal, gstPct) {
  const gst = subtotal * (gstPct / 100);
  return { gst, total: subtotal + gst };
}

const normCity = (s) => String(s || "").split(",")[0].trim().toLowerCase();

/** Tier 1: exact route override (from/to pair, both directions). */
async function routeOverrideFare(pickupCity, dropCity, stateCode = null, tenantId = null) {
  const from = normCity(pickupCity);
  const to = normCity(dropCity);
  if (!from || !to) return null;

  // A route owned by this state wins over a route shared by all of them; an
  // operator who has priced Delhi→Agra for Delhi means that price, not the
  // national one.
  const rows = await models.website_outstation_trip_fare_cities.findAll({
    where: tenantWhere(tenantId, stateCode
      ? { status: 1, [Op.or]: [{ state_code: stateCode }, { state_code: null }] }
      : { status: 1, state_code: null }),
    order: [["state_code", "DESC"]], // non-NULL sorts before NULL in MySQL DESC
  });
  const match = rows.find(
    (r) =>
      (normCity(r.from_city) === from && normCity(r.to_city) === to) ||
      (normCity(r.from_city) === to && normCity(r.to_city) === from)
  );
  if (!match) return null;

  let priceList;
  try {
    priceList = JSON.parse(match.vehicles_details);
  } catch {
    return null;
  }
  const types = await models.vehicle_types.findAll({ where: { status: 1 } });
  const cards = [];
  for (const type of types) {
    const entry = priceList.find((v) => String(v.vehicle_type) === String(type.name));
    if (!entry) continue; // FIX: production reuses the previous vehicle's price here
    const subtotal = parseFloat(entry.prices) || 0;
    const gstPct = parseFloat(type.gst) || 0;
    const { gst, total } = applyGst(subtotal, gstPct);
    cards.push(
      vehicleCard(type, {
        perKm: type.fare_per_km,
        baseKmPerDay: null,
        driverAllowance: null,
        gstPct,
        advanceBooking: type.advance_booking,
        localBaseFare: type.local_base_fare,
        subtotal, gst, total,
        // A route override is a negotiated number, not a calculation: saying so
        // stops the breakdown inventing a per-km line out of the card's rate.
        flatPrice: subtotal,
      })
    );
  }
  return cards.length ? { cards, distance: match.KM, source: "route_override" } : null;
}

/**
 * Tier 2: fixed-city override, km * vehicle_types.fare_per_km + local_base_fare.
 *
 * NOTE: the city LIST is state-scoped, but the price still comes from the
 * global vehicle master, because that is where this tier has always read it.
 * Per-state pricing here would mean per-state vehicle rates, which is a
 * different change; until then a fixed-city quote is the same in every state.
 */
async function fixedCityFare(pickupCity, dropCity, distance, stateCode = null, tenantId = null) {
  const cities = await models.website_outstation_trip_fare_fixed_cities.findAll({
    where: tenantWhere(tenantId, stateCode
      ? { status: 1, [Op.or]: [{ state_code: stateCode }, { state_code: null }] }
      : { status: 1, state_code: null }),
  });
  const names = new Set(cities.map((c) => normCity(c.city_name)));
  const hit = names.has(normCity(pickupCity)) || names.has(normCity(dropCity));
  if (!hit) return null;

  const types = await models.vehicle_types.findAll({ where: { status: 1 } });
  const cards = types.map((type) => {
    const perKm = parseFloat(type.fare_per_km) || 0;
    const baseFare = parseFloat(type.local_base_fare) || 0;
    const subtotal = distance * perKm + baseFare;
    const gstPct = parseFloat(type.gst) || 0;
    const { gst, total } = applyGst(subtotal, gstPct);
    return vehicleCard(type, {
      perKm,
      baseKmPerDay: null,
      driverAllowance: null,
      gstPct,
      advanceBooking: type.advance_booking,
      localBaseFare: type.local_base_fare,
      subtotal, gst, total,
      chargeableKm: distance, minKm: null, baseFare,
    });
  });
  return { cards, distance, source: "fixed_city" };
}

/**
 * Tier 3: default rate card (what nearly every live quote uses today).
 *
 * Legacy-admin semantics (mirrors production's edit form exactly):
 *   ONE WAY   per_km · one_way_extra_per_km · local_base_km_per_day (min) · local_driver_allowances
 *   ROUND     round_per_km · round_extra_per_km · base_km_per_day (×days commitment floor) · driver_allowances (×days)
 *   display_on_trip_flag  "1"=quote one-way, "2"=quote round trip: a class
 *   unchecked for a trip kind is not shown for it, not shown at ₹0.
 *
 * For round trips `distance` is BOTH LEGS un-floored; each vehicle applies its
 * own base_km_per_day×days floor (all seeded 300, so quotes are unchanged
 * until an operator edits a card).
 */
async function defaultOutstationFare(distance, { roundTrip = false, stateCode = null, days = 1, tenantId = null } = {}) {
  const rates = await forState(models.website_outstation_trip_fare, stateCode, {
    where: { status: 1 },
    include: [{ model: models.vehicle_types, required: true, where: { status: 1 } }],
    order: [["position", "ASC"]],
  }, tenantId);
  const wants = roundTrip ? "2" : "1";
  const shown = rates.filter((rate) => {
    const flag = String(rate.display_on_trip_flag ?? "").trim();
    return !flag || flag.split(",").map((s) => s.trim()).includes(wants);
  });
  const cards = shown.map((rate) => {
    const type = rate.vehicle_type;
    const perKm = roundTrip
      ? parseFloat(rate.round_per_km) || parseFloat(rate.per_km) || 0
      : parseFloat(rate.per_km) || 0;
    const extraPerKm = roundTrip
      ? parseFloat(rate.round_extra_per_km) || perKm
      : parseFloat(rate.one_way_extra_per_km) || perKm;
    // Driver allowance is a PER-DAY charge on a round trip: a 2-day trip owes the
    // driver two days of allowance, exactly as the km floor is base_km_per_day x
    // days just below. It was previously added ONCE regardless of duration, which
    // undercharged every multi-day round trip by allowance x (days - 1).
    const allowanceDays = roundTrip ? Math.max(Number(days) || 1, 1) : 1;
    const driverAllowancePerDay = roundTrip
      ? parseFloat(rate.driver_allowances) || 0
      : parseFloat(rate.local_driver_allowances) || 0;
    const driverAllowance = driverAllowancePerDay * allowanceDays;
    const minKm = parseFloat(rate.local_base_km_per_day) || 0;
    let km = parseFloat(distance) || 0;
    let dayFloorKm = null;
    if (roundTrip) {
      dayFloorKm = (parseFloat(rate.base_km_per_day) || 300) * Math.max(Number(days) || 1, 1);
      km = Math.max(km, dayFloorKm);
    }
    const chargeableKm = Math.max(km, minKm);
    const subtotal = chargeableKm * perKm + driverAllowance;
    const gstPct = parseFloat(rate.gst) || 0;
    const { gst, total } = applyGst(subtotal, gstPct);
    return vehicleCard(type, {
      perKm,
      baseKmPerDay: rate.base_km_per_day,
      driverAllowance,
      gstPct,
      advanceBooking: rate.advance_booking,
      localBaseFare: rate.local_base_km_per_day,
      subtotal, gst, total,
      chargeableKm, minKm: minKm || null, baseFare: null,
    }, {
      extra_per_km: extraPerKm,
      vehicle_day_floor_km: dayFloorKm,
      // the working behind driver_allowance, so the receipt can show "2 days x 300"
      driver_allowance_per_day: driverAllowancePerDay,
      allowance_days: allowanceDays,
    });
  });
  return { cards, distance, source: "default", round_trip: roundTrip ? 1 : 0, state_code: stateCode };
}

/**
 * Outstation quote (trip_type 3).
 * @returns {cards, distance, source}
 */
async function outstationFare(p) {
  const tenantId = p.tenant_id ?? p.tenantId ?? null;
  const oneWayKm = await getDistanceKm(p);
  // Resolved once, from the PICKUP. A Mumbai customer travelling to Ahmedabad
  // is priced on Maharashtra's card, not Gujarat's: the cab starts at their
  // door and it is their local cost base that the trip is built on.
  const st = await pricingState(p);
  const stateCode = st?.code || null;

  if (Number(p.round_trip) === 1) {
    let days = 0;
    const tripDate = new Date(p.trip_date);
    const returnDate = new Date(p.return_date);
    tripDate.setUTCHours(0, 0, 0, 0);
    returnDate.setUTCHours(0, 0, 0, 0);
    if (Number.isNaN(+tripDate) || Number.isNaN(+returnDate)) {
      throw Object.assign(
        new Error("Invalid date input. trip_date and return_date are required for round trips."),
        { statusCode: 400, invalidInput: true }
      );
    }
    // QA-2026-11 T05: a return before the outward day used to price as a
    // negative day count with no floor at all. Refuse it.
    if (returnDate < tripDate) {
      throw Object.assign(new Error("The return date cannot be before the travel date."), { statusCode: 400, invalidInput: true });
    }
    days = Math.ceil((returnDate - tripDate) / 86400000) + 1;

    const bothLegs = oneWayKm * 2;
    let km = bothLegs;
    if (days === 1 && km < 300) km = 300;
    else if (days > 1) km = Math.max(km, 300 * days);

    // The floor is the single most-questioned number on a round trip ("we only
    // drove 240 km"), so the working is carried out with the quote rather than
    // being re-derived from a rounded total months later. Each vehicle now
    // applies its own base_km_per_day floor; `km` (the 300/day figure) stays as
    // the response's distance so the website shows what it always has.
    const fare = await defaultOutstationFare(bothLegs, { roundTrip: true, stateCode, days, tenantId });
    return withState(
      { ...fare, distance: km, one_way_km: oneWayKm, both_legs_km: bothLegs, days, day_floor_km: 300 * days },
      st
    );
  }

  // One-way cascade: route override -> fixed city -> default
  const override = await routeOverrideFare(p.pickup_city || p.pickup, p.drop_city || p.drop, stateCode, tenantId);
  if (override) return withState(override, st);

  const fixed = await fixedCityFare(p.pickup_city || p.pickup, p.drop_city || p.drop, oneWayKm, stateCode, tenantId);
  if (fixed) return withState(fixed, st);

  return withState(await defaultOutstationFare(oneWayKm, { roundTrip: false, stateCode, tenantId }), st);
}

/**
 * Local quote (trip_type 1): band-priced, min 10 km, max 80 km.
 *
 * `known_km` lets a caller that already has the distance skip the lookup: the
 * admin's manual quote works from a km the desk typed, because a phone booking
 * carries city names and no Google Places coordinates. Web traffic never sets
 * it, so the site's own pricing path is unchanged.
 */
async function localFare(p) {
  const tenantId = p.tenant_id ?? p.tenantId ?? null;
  let km = p.known_km != null && Number.isFinite(Number(p.known_km))
    ? Number(p.known_km)
    : await getDistanceKm(p);
  km = Math.max(km, 10);
  if (km > 80) {
    throw Object.assign(new Error("Distance is more than 80km"), { statusCode: 400 });
  }
  const st = await pricingState(p);
  const fares = await forState(models.website_local_trip_fare, st?.code || null, {
    where: { status: 1 },
    include: [
      {
        model: models.website_local_trip_fare_ranges,
        required: true,
        where: {
          status: 1,
          from_km_range: { [Op.lte]: km },
          to_km_range: { [Op.gte]: km },
        },
      },
      { model: models.vehicle_types, required: true, where: { status: 1 } },
    ],
  }, tenantId);
  const cards = fares.map((fare) => {
    const type = fare.vehicle_type;
    const band = fare.website_local_trip_fare_ranges[0];
    const baseFare = parseFloat(fare.base_fare) || 0;
    const subtotal = baseFare + km * (parseFloat(band.per_km) || 0);
    const gstPct = parseFloat(fare.gst) || 0;
    const { gst, total } = applyGst(subtotal, gstPct);
    return vehicleCard(type, {
      perKm: band.fare_per_km ?? band.per_km,
      baseKmPerDay: baseFare,
      driverAllowance: null,
      gstPct,
      advanceBooking: fare.advance_booking,
      localBaseFare: baseFare,
      subtotal, gst, total,
      // The band's own per_km is what priced it; `fare_per_km` on the band is a
      // display rate and is not always the same number.
      chargeableKm: km, minKm: 10, baseFare,
    }, { band_per_km: parseFloat(band.per_km) || 0, band_from_km: band.from_km_range, band_to_km: band.to_km_range });
  });
  return withState({ cards, distance: km, source: "local_bands" }, st);
}

/**
 * Rental quote (trip_type 2): hour-package slab.
 * `p` carries the pickup so the package is priced on the customer's own state;
 * it is optional so existing callers that only know the hour count still work.
 */
async function rentalFare(hours, p = {}) {
  const tenantId = p.tenant_id ?? p.tenantId ?? null;
  // QA-2026-11 WF3: a package is a positive number of hours.
  const h = Number(hours);
  if (!Number.isFinite(h) || h <= 0) {
    throw Object.assign(new Error("Choose a rental package with a positive number of hours."), { statusCode: 400, invalidInput: true });
  }
  const st = await pricingState(p);
  const pkgs = await forState(models.website_rental_trip_fare, st?.code || null, {
    where: { status: 1 },
    include: [
      {
        model: models.website_rental_trip_fare_ranges,
        required: true,
        where: { status: 1, hours },
      },
      { model: models.vehicle_types, required: true, where: { status: 1 } },
    ],
  }, tenantId);
  const cards = pkgs.map((pkg) => {
    const type = pkg.vehicle_type;
    const slab = pkg.website_rental_trip_fare_ranges[0];
    const subtotal = parseFloat(slab.prices) || 0;
    const gstPct = parseFloat(pkg.gst) || 0;
    const { gst, total } = applyGst(subtotal, gstPct);
    return vehicleCard(
      type,
      {
        perKm: type.fare_per_km,
        baseKmPerDay: type.base_km_per_day ?? null,
        driverAllowance: null,
        gstPct,
        advanceBooking: pkg.advance_booking,
        localBaseFare: null,
        subtotal, gst, total,
        flatPrice: subtotal, // a package slab is a price, not a formula
      },
      { package_hours: slab.hours, km_included: slab.km_included }
    );
  });
  return withState({ cards, distance: parseInt(hours, 10) || 0, source: "rental_slab" }, st);
}

// The individual tiers are exported so the admin's manual-quote screen can price
// a phone booking the same way the website does. It has city NAMES and no
// coordinates, so it cannot go through outstationFare(): that starts by
// resolving a distance. Reaching the tiers directly means a call booking is
// quoted off the same rate cards as a web booking rather than a parallel copy.
module.exports = { homeState,
  outstationFare, localFare, rentalFare,
  routeOverrideFare, fixedCityFare, defaultOutstationFare,
};
