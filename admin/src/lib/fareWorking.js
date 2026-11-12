/**
 * "How was this price arrived at?": the arithmetic behind each quoted class,
 * in words, plus the mini rate card that produced it.
 *
 * Reads the v2 quote snapshot ONLY and never re-prices: the numbers shown are
 * the ones the customer saw, even if the rate card has been edited since. A v1
 * snapshot (totals only) is reported as "working not recorded", not guessed.
 */

const money = (n) =>
  "₹" + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const km1 = (n) => (n == null || n === "" ? null : Math.round(Number(n) * 10) / 10);
const num = (v) => (v == null || v === "" ? null : Number(v));

export const TIER_LABEL = {
  route_override: "Fixed route price",
  fixed_city: "Fixed-city rate",
  default: "Standard outstation rate card",
  local_bands: "Local distance slab",
  rental_slab: "Rental package",
};

export function parseSnapshot(raw) {
  if (!raw) return null;
  try {
    const j = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(j)) return { v: 1, cards: j };
    if (j && Array.isArray(j.cards)) return { v: 2, ...j };
  } catch (_) { /* unreadable snapshot: treated as none */ }
  return null;
}

/**
 * @returns {null | {
 *   head: { tier, tier_label, state, kind, distance, one_way_km, both_legs_km, days, day_floor_km, recorded },
 *   rows: [{ name, vehicle_id, rate, min_km, charged_km, allowance, allowance_label, flat, gst_pct, advance_pct, total, working }],
 *   warnings: string[]
 * }}
 */
export function fareWorking(snapshotRaw, visitor = {}) {
  const snap = parseSnapshot(snapshotRaw);
  if (!snap) return null;
  const tier = snap.source || visitor.quote_source || null;
  const roundTrip = Number(snap.round_trip ?? visitor.is_round_trip) === 1;
  const tripType = Number(visitor.trip_type);
  const head = {
    tier,
    tier_label: TIER_LABEL[tier] || tier || "rate card",
    state: snap.state || null,
    kind: tripType === 1 ? "local" : tripType === 2 ? "rental" : roundTrip ? "round trip" : "one-way",
    distance: km1(snap.distance ?? visitor.KM),
    one_way_km: km1(snap.one_way_km),
    both_legs_km: km1(snap.both_legs_km),
    days: num(snap.days),
    day_floor_km: num(snap.day_floor_km),
    recorded: snap.v === 2,
  };

  const rows = snap.cards.map((c) => {
    const rate = num(c.fare_per_km);
    const gstPct = num(c.gst_percentage);
    const advPct = num(c.advance_booking);
    const subtotal = num(c.subtotal) || 0;
    const gst = num(c.gst) || 0;
    const total = num(c.total) || 0;
    const flat = num(c.flat_price);
    const base = num(c.base_fare);
    const allowance = num(c.driver_allowance);
    const minKm = num(c.min_km);
    const charged = c.chargeable_km != null ? km1(c.chargeable_km) : null;
    const hasWorking = snap.v === 2 && (rate > 0 || flat != null || base != null);

    const tail =
      (gstPct != null ? ` · GST ${gstPct}% ${money(gst)}` : gst ? ` · GST ${money(gst)}` : "") +
      ` · total ${money(total)}` +
      (advPct ? ` · advance ${advPct}% ${money((total * advPct) / 100)}` : "");

    let working;
    if (!hasWorking) {
      working = "working not recorded for this enquiry (older quote)";
    } else if (tier === "route_override" || (flat != null && tier !== "rental_slab")) {
      working = `fixed price for this route ${money(flat ?? subtotal)}${tail}`;
    } else if (tier === "rental_slab") {
      const pkg = [c.package_hours ? `${c.package_hours} hr` : null, c.km_included ? `${c.km_included} km` : null]
        .filter(Boolean).join(" / ") || "package";
      working = `${pkg} package ${money(flat ?? subtotal)}` +
        (c.extra_per_km ? ` · extra km at ${money(c.extra_per_km)}/km` : "") + tail;
    } else {
      // Formula tiers: (km charged x rate) + allowance or base fare.
      const measured = roundTrip ? head.both_legs_km ?? head.distance : head.distance;
      const chargedKm = charged ?? measured ?? 0;
      let kmPart;
      if (roundTrip) {
        const legs = head.one_way_km != null && head.both_legs_km != null
          ? `${head.one_way_km} km each way × 2 = ${head.both_legs_km} km`
          : `${measured} km both ways`;
        const floored = measured != null && chargedKm > measured + 0.05;
        kmPart = floored
          ? `${legs} → ${head.days || 1} day${(head.days || 1) > 1 ? "s" : ""} × ${head.day_floor_km && head.days ? Math.round(head.day_floor_km / head.days) : 300} km/day minimum, so ${chargedKm} km charged`
          : `${legs} charged`;
      } else {
        const floored = measured != null && minKm != null && chargedKm > measured + 0.05;
        kmPart = floored
          ? `${measured} km measured → below the ${minKm} km minimum, so ${chargedKm} km charged`
          : `${chargedKm} km charged`;
      }
      const perKm = rate != null ? rate : 0;
      // The km line is derived from the recorded subtotal, so the words always
      // add up to the number in the table (the display km is rounded; the engine's was not).
      const preciseKm = c.chargeable_km != null ? Number(c.chargeable_km) : chargedKm;
      const kmMoney = subtotal ? subtotal - (allowance || 0) - (base || 0) : preciseKm * perKm;
      const adds = [];
      if (allowance) adds.push(`+ ${money(allowance)} driver allowance`);
      if (base) adds.push(`+ ${money(base)} base fare`);
      working = `${kmPart} · ${chargedKm} km × ${money(perKm)}/km = ${money(kmMoney)}` +
        (adds.length ? ` ${adds.join(" ")} = ${money(subtotal)}` : "") + tail;
    }

    // The same working as structured line items, for the receipt-style matrix.
    const items = [];
    const push = (key, label, o) => items.push({ key, label, ...o });
    if (hasWorking) {
      if (tier === "route_override" || (flat != null && tier !== "rental_slab")) {
        push("price", "Fixed route price", { amount: flat ?? subtotal, detail: "hand-set pair price" });
      } else if (tier === "rental_slab") {
        const pkg = [c.package_hours ? `${c.package_hours} hr` : null, c.km_included ? `${c.km_included} km` : null]
          .filter(Boolean).join(" / ") || "package";
        push("price", "Package", { amount: flat ?? subtotal, detail: pkg });
        if (c.extra_per_km) push("extra", "Extra km", { text: `${money(c.extra_per_km)}/km`, detail: "beyond the package" });
      } else {
        const measured = roundTrip ? head.both_legs_km ?? head.distance : head.distance;
        const chargedKm = charged ?? measured ?? 0;
        const floored = measured != null && chargedKm > measured + 0.05;
        const perDay = head.day_floor_km && head.days ? Math.round(head.day_floor_km / head.days) : 300;
        const perKm = rate != null ? rate : 0;
        const kmMoney = subtotal ? subtotal - (allowance || 0) - (base || 0) : chargedKm * perKm;
        push("rate", "Rate", { text: `${money(perKm)}/km`, detail: minKm ? `minimum ${minKm} km` : null });
        push("km", "Km charged", {
          text: `${chargedKm} km`,
          detail: floored
            ? roundTrip ? `${head.days || 1} day${(head.days || 1) > 1 ? "s" : ""} × ${perDay} km minimum` : `${minKm} km minimum applied`
            : roundTrip ? "both legs, as measured" : "as measured",
        });
        push("km_fare", "Distance fare", { amount: kmMoney, detail: `${chargedKm} km × ${money(perKm)}` });
        if (allowance) {
          // Round trips bill the allowance per DAY. Only quotes taken after that fix
          // carry the per-day working; older snapshots show the bare amount, which is
          // what was actually charged then, rather than a back-computed fiction.
          const aPer = num(c.driver_allowance_per_day);
          const aDays = num(c.allowance_days);
          push("allowance", "Driver allowance", {
            amount: allowance,
            detail: aPer && aDays > 1 ? `${aDays} days × ${money(aPer)}` : null,
          });
        }
        if (base) push("base", "Base fare", { amount: base });
        push("subtotal", "Subtotal", { amount: subtotal });
      }
      push("gst", gstPct != null ? `GST ${gstPct}%` : "GST", { amount: gst });
      push("total", "Total shown", { amount: total, strong: true });
      if (advPct) push("advance", `Advance ${advPct}%`, { amount: (total * advPct) / 100 });
    }

    return {
      name: c.name, vehicle_id: c.vehicle_id,
      rate, min_km: minKm, charged_km: charged, flat,
      allowance: allowance || base || null,
      allowance_label: allowance ? "driver allowance" : base ? "base fare" : null,
      gst_pct: gstPct, advance_pct: advPct, total, working, items,
    };
  });

  // Matrix for the UI: one line per item key (canonical order), one cell per class.
  const ORDER = ["rate", "km", "km_fare", "allowance", "base", "price", "extra", "subtotal", "gst", "total", "advance"];
  const matrix = ORDER
    .filter((k) => rows.some((r) => r.items.some((i) => i.key === k)))
    .map((k) => {
      const first = rows.map((r) => r.items.find((i) => i.key === k)).find(Boolean);
      return { key: k, label: first.label, strong: !!first.strong, cells: rows.map((r) => r.items.find((i) => i.key === k) || null) };
    });

  // Trip-level facts, shown once above the matrix.
  const facts = [];
  if (head.state) facts.push(`${head.state} card`);
  facts.push(head.tier_label);
  facts.push(head.kind === "round trip" ? `round trip${head.days ? ` · ${head.days} day${head.days > 1 ? "s" : ""}` : ""}` : head.kind);
  if (head.kind === "round trip" && head.one_way_km != null) {
    facts.push(`${head.one_way_km} km each way`);
    if (head.both_legs_km != null) facts.push(`${head.both_legs_km} km both legs`);
    if (head.day_floor_km) facts.push(`minimum ${head.day_floor_km} km`);
  } else if (head.distance != null) {
    facts.push(`${head.distance} km measured`);
  }

  // Sanity checks a desk should see without doing the maths: a smaller class
  // priced above a bigger one is almost always a rate-card typo.
  const warnings = [];
  const byName = (re) => rows.find((r) => re.test(String(r.name || "")));
  const hatch = byName(/hatch/i), sedan = byName(/sedan/i), suv = byName(/suv/i);
  if (hatch && sedan && hatch.total > sedan.total) warnings.push(`${hatch.name} (${money(hatch.total)}) is priced above ${sedan.name} (${money(sedan.total)}). Check the ${head.state ? head.state + " " : ""}rate card.`);
  if (sedan && suv && sedan.total > suv.total) warnings.push(`${sedan.name} (${money(sedan.total)}) is priced above ${suv.name} (${money(suv.total)}). Check the ${head.state ? head.state + " " : ""}rate card.`);

  return { head, rows, warnings, matrix, facts };
}
