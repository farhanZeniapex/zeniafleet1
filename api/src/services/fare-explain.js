"use strict";
/**
 * "Why is it this much?": the line items behind a booking's grand total, in the
 * order a customer on the phone will ask about them.
 *
 * THIS RECONSTRUCTS, IT DOES NOT RE-PRICE. Rate cards get edited; re-running the
 * fare engine would quietly explain a customer's July booking with August's
 * rates, and the desk would defend a number nobody was ever charged.
 *
 * Three sources of working, best first:
 *
 *   1. quote_snapshot v2: the per-km rate, allowance and minimum-km rule as
 *      they stood when the customer was quoted. Always right, because it is a
 *      copy of the arithmetic that produced the price.
 *   2. rate_card: for the years of bookings taken before v2 existed, the
 *      current rate card is asked whether it can reproduce the stored grand
 *      total. If it lands on the same rupee, the formula that produced this
 *      booking is known, and the working is shown. This is a PROOF, not a
 *      guess: a card that has moved since simply fails to match and is dropped.
 *   3. nothing: say so. A breakdown nobody can stand behind is worse than a
 *      blank, because the desk will read it out.
 *
 * `basis` says which of the three answered, so the UI never has to pretend a
 * reconstruction is a receipt.
 */
const { models } = require("../db");

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => (v == null || v === "" ? null : Number(v));
// km read nicely: 200 not 200.00, 147.9 not 147.91000000000001
const km2 = (n) => (n == null ? null : Math.round(Number(n) * 10) / 10);

const TIER_LABEL = {
  route_override: "Fixed price for this exact route",
  fixed_city: "Fixed-city rate card",
  default: "Standard outstation rate card",
  local_bands: "Local distance slab",
  rental_slab: "Rental package slab",
};

function parseJson(s) {
  if (!s) return null;
  try { return typeof s === "string" ? JSON.parse(s) : s; } catch { return null; }
}

/** v1 stored a bare array of cards; v2 stores the trip context around them. */
function parseSnapshot(raw) {
  const j = parseJson(raw);
  if (!j) return null;
  if (Array.isArray(j)) return { v: 1, cards: j };
  if (Array.isArray(j.cards)) return j;
  return null;
}

function cardFor(snap, vehicleId) {
  // Matched on vehicle_id rather than position: the cab list is ordered by
  // rate-card position, which can be reshuffled between the quote and this screen.
  if (!snap) return null;
  return snap.cards.find((c) => String(c.vehicle_id) === String(vehicleId)) || null;
}

/** A v1 card carries totals only: there is no working in it to show. */
const hasWorking = (c) => !!c && (num(c.fare_per_km) > 0 || num(c.flat_price) != null || num(c.base_fare) > 0);

// ---------------------------------------------------------------------------
// Verification: does a candidate set of components produce the money that was
// actually charged? The grand total is the anchor: it is the number the
// customer paid against, and the only one that cannot be quietly wrong.
// (GSTCalculate can be, and on some rows is: see the mismatch flag below.)
// ---------------------------------------------------------------------------
function totalOf(comp, discount) {
  const gst = comp.subtotal * ((comp.gst_pct || 0) / 100);
  return comp.subtotal + gst - discount;
}

/** Rate-card candidates that could have priced this booking, likeliest first. */
async function candidates(b) {
  const out = [];
  const tenantId = b.tenant_id ?? b.tenantId ?? null;
  const tenantWhere = (where = {}) => tenantId == null ? where : { ...where, tenant_id: tenantId };
  const km = Number(b.KM) || 0;
  const tripType = Number(b.trip_type);
  const rt = Number(b.is_round_trip) === 1;
  if (!b.vehicle_id) return out;

  if (tripType === 3) {
    const rate = await models.website_outstation_trip_fare.findOne({
      where: tenantWhere({ vehicle_type_id: b.vehicle_id, status: 1 }),
    });
    if (rate) {
      const per_km = Number(rate.per_km) || 0;
      const min_km = Number(rate.local_base_km_per_day) || 0;
      const chargeable_km = Math.max(km, min_km);
      // Both allowance rates are tried, the booking's own flag first: a row
      // whose is_round_trip was never set still gets explained correctly.
      for (const isRt of [rt, !rt]) {
        const driver_allowance = Number(isRt ? rate.driver_allowances : rate.local_driver_allowances) || 0;
        out.push({
          tier: "default", round_trip: isRt ? 1 : 0,
          per_km, min_km: min_km || null, chargeable_km, driver_allowance, base_fare: null,
          gst_pct: Number(rate.gst) || 0,
          subtotal: round2(chargeable_km * per_km + driver_allowance),
        });
      }
    }
    const vt = await models.vehicle_types.findByPk(b.vehicle_id);
    if (vt) {
      const per_km = Number(vt.fare_per_km) || 0;
      const base_fare = Number(vt.local_base_fare) || 0;
      out.push({
        tier: "fixed_city", per_km, min_km: null, chargeable_km: km, base_fare,
        driver_allowance: 0, gst_pct: Number(vt.gst) || 0,
        subtotal: round2(km * per_km + base_fare),
      });
      const flat = await routeOverridePrice(b, vt.name, tenantId);
      if (flat != null) {
        out.push({
          tier: "route_override", flat_price: flat, subtotal: round2(flat),
          gst_pct: Number(vt.gst) || 0,
        });
      }
    }
  } else if (tripType === 1) {
    const billable = Math.max(km, 10);
    const fare = await models.website_local_trip_fare.findOne({
      where: tenantWhere({ vehicle_type_id: b.vehicle_id, status: 1 }),
      include: [{ model: models.website_local_trip_fare_ranges, required: false }],
    });
    if (fare) {
      const base_fare = Number(fare.base_fare) || 0;
      const bands = fare.website_local_trip_fare_ranges || [];
      const band = bands.find(
        (r) => Number(r.status) === 1 && Number(r.from_km_range) <= billable && Number(r.to_km_range) >= billable
      );
      if (band) {
        const per_km = Number(band.per_km) || 0;
        out.push({
          tier: "local_bands", per_km, min_km: 10, chargeable_km: billable, base_fare,
          driver_allowance: 0, gst_pct: Number(fare.gst) || 0,
          band_from_km: Number(band.from_km_range), band_to_km: Number(band.to_km_range),
          subtotal: round2(base_fare + billable * per_km),
        });
      }
    }
  }
  return out;
}

/** The negotiated price for this exact city pair, if there is one. */
async function routeOverridePrice(b, vehicleName, tenantId = null) {
  const norm = (s) => String(s || "").split(",")[0].trim().toLowerCase();
  const from = norm(b.pickup_city || b.pickup_address);
  const to = norm(b.drop_city || b.drop_address);
  if (!from || !to || !vehicleName) return null;
  const where = tenantId == null ? { status: 1 } : { status: 1, tenant_id: tenantId };
  const rows = await models.website_outstation_trip_fare_cities.findAll({ where });
  const match = rows.find(
    (r) =>
      (norm(r.from_city) === from && norm(r.to_city) === to) ||
      (norm(r.from_city) === to && norm(r.to_city) === from)
  );
  const list = parseJson(match?.vehicles_details);
  if (!Array.isArray(list)) return null;
  const entry = list.find((v) => String(v.vehicle_type) === String(vehicleName));
  return entry ? Number(entry.prices) || 0 : null;
}

/** Components lifted straight out of a v2 quote snapshot. */
function fromSnapshot(card, snap, b) {
  return {
    tier: snap.source || null,
    round_trip: snap.round_trip ?? (Number(b.is_round_trip) === 1 ? 1 : 0),
    per_km: num(card.fare_per_km) || 0,
    min_km: num(card.min_km),
    chargeable_km: num(card.chargeable_km),
    base_fare: num(card.base_fare) || 0,
    driver_allowance: num(card.driver_allowance) || 0,
    flat_price: num(card.flat_price),
    package_hours: card.package_hours ?? null,
    km_included: card.km_included ?? null,
    gst_pct: num(card.gst_percentage) ?? (Number(b.GST) || 0),
    subtotal: round2(card.subtotal),
    one_way_km: num(snap.one_way_km),
    both_legs_km: num(snap.both_legs_km),
    days: num(snap.days),
    day_floor_km: num(snap.day_floor_km),
  };
}

// ---------------------------------------------------------------------------
// How the chargeable kilometres were arrived at. Its own strip above the money,
// because "we only drove 148 km, why am I paying for 200?" is a different
// question from "what is this ₹300?" and answering it inside a rupee column
// never lands.
// ---------------------------------------------------------------------------
function kmSteps(comp, b) {
  if (!(comp.per_km > 0) || !comp.chargeable_km) return [];
  const rt = Number(comp.round_trip ?? (Number(b.is_round_trip) === 1 ? 1 : 0)) === 1;
  const chargeable = km2(comp.chargeable_km);
  const steps = [];

  if (comp.one_way_km != null) {
    steps.push({ label: "Road distance, one way", km: km2(comp.one_way_km) });
    if (rt) steps.push({ label: "Both legs (× 2)", km: km2(comp.both_legs_km ?? comp.one_way_km * 2) });
  } else {
    steps.push({
      label: rt ? "Distance on record (both legs)" : "Road distance",
      km: km2(Number(b.KM) || 0),
    });
  }
  if (rt && comp.day_floor_km != null && comp.days) {
    steps.push({ label: `Minimum for ${comp.days} day${comp.days === 1 ? "" : "s"} (300 km/day)`, km: km2(comp.day_floor_km) });
  }
  if (comp.min_km != null && comp.min_km > 0) {
    steps.push({
      // The local floor is a rule of the product, not of the cab.
      label: comp.tier === "local_bands" ? "Minimum billed on a local trip" : "Minimum billed for this vehicle class",
      km: km2(comp.min_km),
    });
  }
  // Mark the one that won, so the desk can point at it.
  const applied = steps.reduce((best, s) => (s.km > (best?.km ?? -1) ? s : best), null);
  for (const s of steps) s.applied = s === applied && steps.length > 1;
  steps.push({ label: "Chargeable distance", km: chargeable, total: true });
  return steps;
}

function buildLines(comp, b) {
  const lines = [];
  const rt = Number(comp.round_trip ?? (Number(b.is_round_trip) === 1 ? 1 : 0)) === 1;

  if (comp.flat_price != null) {
    lines.push({
      label: comp.package_hours
        ? `Rental package · ${comp.package_hours} hrs${comp.km_included ? ` / ${comp.km_included} km` : ""}`
        : "Fixed route price",
      detail: comp.package_hours
        ? "Package price for the slab the customer chose"
        : "A negotiated price for this city pair: it is not built from a per-km rate",
      amount: round2(comp.flat_price),
    });
    return lines;
  }

  if (comp.base_fare > 0) {
    lines.push({
      label: "Base fare",
      detail: comp.tier === "local_bands"
        ? "Fixed starting charge before distance is counted"
        : "Fixed-city base charge for this vehicle class",
      amount: round2(comp.base_fare),
    });
  }
  if (comp.per_km > 0) {
    const chargeable = km2(comp.chargeable_km);
    // The road distance to compare against is BOTH LEGS on a round trip. On
    // those rows `KM` is already the floored figure, so comparing to it would
    // announce a minimum-free trip right under a strip saying a minimum won.
    const road = km2(
      comp.both_legs_km ?? (rt && comp.one_way_km != null ? comp.one_way_km * 2 : Number(b.KM) || 0)
    );
    lines.push({
      label: `Distance · ${chargeable} km × ₹${comp.per_km}/km`,
      detail:
        comp.band_from_km != null
          ? `Slab rate for ${km2(comp.band_from_km)}-${km2(comp.band_to_km)} km trips`
          : chargeable > road + 0.5
          ? `Charged at the minimum above: the road distance is ${road} km`
          : "Road distance at this vehicle class's per-km rate",
      amount: round2(comp.chargeable_km * comp.per_km),
      formula: `${chargeable} × ${comp.per_km}`,
    });
  }
  if (comp.driver_allowance > 0) {
    lines.push({
      label: "Driver allowance (bata)",
      detail: rt
        ? "Round-trip rate: the driver's meals and night halt away from base"
        : "One-way rate: the driver's meals and the empty return leg",
      amount: round2(comp.driver_allowance),
    });
  }
  return lines;
}

/**
 * @param booking trip_bookings_offline row (plain object)
 * @param visitor the originating enquiry, if any: carries the quote snapshot
 */
async function explain(booking, visitor) {
  const b = booking || {};
  const discount = round2(b.coupon_discount);
  const storedTotal = b.grand_total != null && b.grand_total !== "" ? round2(b.grand_total) : null;
  const notes = [];

  const snap = parseSnapshot(visitor?.quoted_fares);
  const card = cardFor(snap, b.vehicle_id);
  const rental = parseJson(b.website_rental_trip_fare_ranges_data);

  let comp = null;
  let basis = "booking";

  if (rental && Number(b.trip_type) === 2) {
    // The slab the customer picked is stored on the booking itself.
    comp = {
      tier: "rental_slab",
      flat_price: Number(rental.prices) || 0,
      subtotal: round2(rental.prices),
      package_hours: rental.hours ?? null,
      km_included: rental.km ?? null,
      gst_pct: Number(b.GST) || 0,
    };
    basis = "booking_package";
  } else if (hasWorking(card)) {
    comp = fromSnapshot(card, snap, b);
    basis = "quote_snapshot";
  }

  // No working stored: ask the rate card to prove it can produce this total.
  if (!comp && storedTotal != null) {
    for (const c of await candidates(b)) {
      if (Math.abs(totalOf(c, discount) - storedTotal) < 1) { comp = c; basis = "rate_card"; break; }
    }
  }

  let lines;
  let kmBasis = [];
  if (comp) {
    lines = buildLines(comp, b);
    kmBasis = kmSteps(comp, b);
  } else {
    // Manual quotes, pre-snapshot rows, and totals no rate card reproduces: the
    // fare is a number somebody typed, so there is genuinely nothing to break
    // down. Say that rather than invent line items.
    const gstAmt = Number(b.GSTCalculate) || 0;
    lines = [{
      label: "Trip fare",
      detail: b.source === "Manual"
        ? "Entered by the desk on a manual quote: no rate-card breakdown was captured"
        : "Only the total was stored with this booking",
      amount: round2((Number(b.grand_total) || 0) - gstAmt + discount),
    }];
    notes.push(
      storedTotal == null
        ? "No grand total was recorded on this booking, so there is nothing to break down."
        : "No stored breakdown, and today's rate card does not reproduce this total: the rates have changed since it was quoted. Only the stored totals below are from the record."
    );
  }

  const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const gstPct = comp?.gst_pct != null ? Number(comp.gst_pct) : Number(b.GST) || 0;
  const gstStored = b.GSTCalculate == null || b.GSTCalculate === "" ? null : round2(b.GSTCalculate);
  const gstDerived = round2(subtotal * (gstPct / 100));

  // When the working is known, GST is shown as it falls out of the arithmetic:
  // an invoice has to add up. A stored GSTCalculate that disagrees is a real
  // defect on the row (some were written as a percentage of the grand total
  // rather than of the subtotal), so it is named rather than silently replaced.
  const useDerived = !!comp;
  const gstAmount = useDerived ? gstDerived : gstStored ?? 0;
  const gstMismatch = useDerived && gstStored != null && Math.abs(gstStored - gstDerived) > 1;
  if (gstMismatch) {
    notes.push(
      `The GST stored on this booking (₹${gstStored}) is not ${gstPct}% of the subtotal: ₹${gstDerived} is. ` +
      `The grand total of ₹${storedTotal} is correct; the stored GST figure is not, so invoice from the line items above.`
    );
  }

  const received = round2(b.payment_amount);
  const balance = round2(Math.max(0, (storedTotal ?? 0) - received));
  const reconciles = storedTotal != null && Math.abs(subtotal - discount + gstAmount - storedTotal) < 1;

  return {
    basis,
    // What the desk may claim about these numbers, in one field.
    verified: basis === "rate_card" || (basis === "quote_snapshot" && reconciles),
    quote_source: comp?.tier || visitor?.quote_source || null,
    quote_source_label: TIER_LABEL[comp?.tier || visitor?.quote_source] || null,
    quoted_at: visitor?.quoted_at || null,
    distance_km: km2(Number(b.KM) || 0) || null,
    vehicle: b.vehicle_type?.name || card?.name || null,
    round_trip: Number(comp?.round_trip ?? (Number(b.is_round_trip) === 1 ? 1 : 0)) === 1,
    km_basis: kmBasis,
    per_km: comp?.per_km || null,
    chargeable_km: km2(comp?.chargeable_km) || null,
    driver_allowance: comp?.driver_allowance || null,
    lines,
    subtotal,
    discount,
    coupon_code: b.coupon_code || null,
    gst_pct: gstPct,
    gst_amount: gstAmount,
    gst_stored: gstStored,
    gst_mismatch: gstMismatch,
    grand_total: storedTotal,
    total_known: storedTotal != null,
    advance_pct: Number(b.advance_booking) || 0,
    advance_amount: round2(b.advance_booking_amount),
    received,
    balance,
    // subtotal - discount + gst should equal grand_total. When it doesn't, the
    // discrepancy is surfaced instead of smoothed over: a mismatch means the
    // stored total and the working disagree, and the desk needs to know that
    // before quoting either figure to a customer.
    reconciles,
    notes,
  };
}

module.exports = { explain, TIER_LABEL, parseSnapshot, cardFor };
