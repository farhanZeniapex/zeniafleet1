"use strict";
/**
 * Zenia Fleets: full-system QA suite.
 *
 * Run:  node src/qa/suite.js                 (against local)
 *       QA_BASE=http://65.2.146.64 node src/qa/suite.js   (against a deployed box)
 *
 * It exercises the PUBLIC website API, the admin API, the state rate cards, the
 * masters, and RBAC: as a black box over HTTP wherever it can, because that is
 * what a customer and an operator actually touch. Only the model/master audit
 * reaches into the database, since orphaned foreign keys are invisible from
 * outside.
 *
 * Every case is numbered and its expectation is written down before the run.
 */
require("../env");
const { testCase, expect, eq, warn, skip, section, report } = require("./runner");

const BASE = process.env.QA_BASE || "http://localhost:5055";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@pulpitcabs.local";
const ADMIN_PASS = process.env.QA_ADMIN_PASS || "FleetOps@2026";

let TOKEN = "";
const state = {}; // things one case hands to the next

async function http(method, path, { body, token, raw } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token === null ? {} : { Authorization: `Bearer ${token || TOKEN}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json: the case will say so */ }
  if (raw) return { status: res.status, json, text };
  return { status: res.status, json, text };
}
const GET = (p, o) => http("GET", p, o);
const POST = (p, body, o) => http("POST", p, { body, ...o });
const DELETE = (p, o) => http("DELETE", p, o);
const PATCH = (p, body, o) => http("PATCH", p, { body, ...o });

const ok200 = (r, what) => {
  expect(r.status === 200, `${what}: HTTP ${r.status}: ${String(r.text).slice(0, 160)}`, { status: r.status });
  expect(r.json, `${what}: response was not JSON`, { body: String(r.text).slice(0, 200) });
};

// QA-2026-11: travel dates are computed, 30 days ahead in IST, so the fixtures
// never go stale (a fixed date in the past is refused by get_trip_fare and drops
// out of the console's active enquiry queue).
const istDay = (offset) => new Date(Date.now() + 5.5 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
const TRIP_DATE = istDay(30);
const RETURN_DATE = istDay(32); // 3 days, outward day included

// A quote body that only differs by where the customer is standing.
const outstationFrom = (pickup, city, lat, lng, drop = "Surat", dLat = 21.17, dLng = 72.83) => ({
  trip_type: 3, round_trip: 0,
  pickup, pickup_city: city, pickup_lat: lat, pickup_long: lng,
  drop, drop_city: drop, drop_lat: dLat, drop_long: dLng,
  trip_date: TRIP_DATE, phone_number: "9999000011",
});

async function main() {
  console.log(`\nZenia Fleets QA: target ${BASE}\n${"=".repeat(60)}`);

  // ---------------------------------------------------------------- AUTH ---
  section("Authentication & session");

  await testCase({
    id: "AUTH-01", area: "Auth", title: "Admin can sign in and receives a token",
    expected: "200 with a JWT and the signed-in user's role",
    steps: ["POST /admin/v1/auth/login with the seeded owner credentials"],
  }, async (c) => {
    const r = await POST("/admin/v1/auth/login", { email: ADMIN_EMAIL, password: ADMIN_PASS }, { token: null });
    ok200(r, "login");
    expect(r.json.token, "no token in the response");
    TOKEN = r.json.token;
    state.me = r.json.user || r.json.admin || null;
    c.actual = `signed in as ${state.me?.email || ADMIN_EMAIL} (${state.me?.role || "?"})`;
    return { role: state.me?.role, tenant: state.me?.tenant_id };
  });

  await testCase({
    id: "AUTH-02", area: "Auth", title: "A wrong password is refused",
    expected: "Non-200, and no token issued",
    steps: ["POST /admin/v1/auth/login with a deliberately wrong password"],
  }, async (c) => {
    const r = await POST("/admin/v1/auth/login", { email: ADMIN_EMAIL, password: "not-the-password" }, { token: null });
    expect(r.status !== 200, `a wrong password was accepted (HTTP ${r.status})`);
    expect(!r.json?.token, "a token was issued for a wrong password");
    c.actual = `refused with HTTP ${r.status}`;
    return { status: r.status };
  });

  await testCase({
    id: "AUTH-03", area: "Auth", title: "Admin endpoints reject an unauthenticated caller",
    expected: "401/403 and no data leaked",
    steps: ["GET /admin/v1/bookings with no Authorization header"],
  }, async (c) => {
    const r = await GET("/admin/v1/bookings", { token: null });
    expect(r.status !== 200, `an unauthenticated caller received HTTP 200`);
    expect(!r.json?.bookings, "booking rows were returned without a token");
    c.actual = `refused with HTTP ${r.status}: ${r.json?.message || ""}`;
    return { status: r.status };
  });

  await testCase({
    id: "AUTH-04", area: "Auth", title: "A forged token is rejected",
    expected: "Non-200: the signature must be checked, not just the shape",
    steps: ["Call /admin/v1/bookings with a syntactically valid but unsigned JWT"],
  }, async (c) => {
    const forged = Buffer.from(JSON.stringify({ id: 1, role: "org_owner" })).toString("base64");
    const r = await GET("/admin/v1/bookings", { token: `eyJhbGciOiJIUzI1NiJ9.${forged}.notasignature` });
    expect(r.status !== 200, "a forged token was accepted");
    c.actual = `refused with HTTP ${r.status}`;
    return { status: r.status };
  });

  // ------------------------------------------------------- WEBSITE (PUBLIC) --
  section("Website API: what a real customer hits");

  await testCase({
    id: "WEB-01", area: "Website", title: "Outstation one-way quote returns priced vehicle cards",
    expected: "200, at least one card, every card with a positive total and the working attached",
    steps: ["POST /website/get_trip_fare for Ahmedabad → Surat, one way"],
  }, async (c) => {
    const r = await POST("/website/get_trip_fare", outstationFrom("Ahmedabad, Gujarat, India", "Ahmedabad", 23.0225, 72.5714), { token: null });
    ok200(r, "get_trip_fare");
    const cards = r.json.data || [];
    expect(cards.length > 0, "no vehicle cards returned");
    for (const card of cards) expect(Number(card.total) > 0, `card ${card.name} has total ${card.total}`);
    state.visitorId = r.json.visitorEntryId;
    state.visitorToken = r.json.web_trip_unique_id; // QA-2026-11: book_now carries the enquiry token
    state.gjTotal = Number(cards.find((x) => x.name === "Sedan")?.total);
    c.actual = `${cards.length} cards, ${r.json.fare_source} tier, state ${r.json.rate_state}`;
    return { cards: cards.map((x) => ({ name: x.name, total: x.total })), tier: r.json.fare_source, state: r.json.rate_state };
  });

  await testCase({
    id: "WEB-02", area: "Website", title: "Round trip applies the per-day minimum kilometres",
    expected: "Chargeable km = max(2 × road distance, 300 × days), and it is higher than the one-way distance",
    steps: [`Quote Delhi → Jaipur outbound ${TRIP_DATE}, return ${RETURN_DATE} (3 days)`],
  }, async (c) => {
    const r = await POST("/website/get_trip_fare", {
      trip_type: 3, round_trip: 1,
      pickup: "Delhi, India", pickup_city: "Delhi", pickup_lat: 28.6139, pickup_long: 77.209,
      drop: "Jaipur, Rajasthan", drop_city: "Jaipur", drop_lat: 26.9124, drop_long: 75.7873,
      trip_date: TRIP_DATE, return_date: RETURN_DATE, phone_number: "9999000012",
    }, { token: null });
    ok200(r, "round trip quote");
    const sedan = (r.json.data || []).find((x) => x.name === "Sedan");
    expect(sedan, "no Sedan card");
    expect(Number(sedan.chargeable_km) >= 900, `3 days should floor at 900 km, got ${sedan.chargeable_km}`, { sedan });
    c.actual = `chargeable ${sedan.chargeable_km} km (distance ${r.json.distance}), total ₹${sedan.total}`;
    return { chargeable_km: sedan.chargeable_km, distance: r.json.distance, total: sedan.total };
  });

  await testCase({
    id: "WEB-03", area: "Website", title: "Local trip prices off the distance band",
    expected: "200 with local_bands as the tier and a base fare plus per-km component",
    steps: ["Quote a 47 km local trip inside Ahmedabad"],
  }, async (c) => {
    const r = await POST("/website/get_trip_fare", {
      trip_type: 1, pickup: "Ahmedabad, Gujarat", pickup_city: "Ahmedabad", pickup_lat: 23.0225, pickup_long: 72.5714,
      drop: "Gandhinagar, Gujarat", drop_city: "Gandhinagar", drop_lat: 23.2156, drop_long: 72.6369,
      trip_date: TRIP_DATE, phone_number: "9999000013",
    }, { token: null });
    ok200(r, "local quote");
    eq(r.json.fare_source, "local_bands", "pricing tier");
    const card = (r.json.data || [])[0];
    expect(card && Number(card.base_fare) > 0, "no base fare on the local card", { card });
    c.actual = `${card.name}: base ₹${card.base_fare} + ${card.chargeable_km} km × ₹${card.fare_per_km} = ₹${card.total}`;
    return { card };
  });

  await testCase({
    id: "WEB-04", area: "Website", title: "Rental quote returns the hour package slab",
    expected: "200, rental_slab tier, a flat package price with hours and included km",
    steps: ["Quote an 8-hour rental package from Ahmedabad"],
  }, async (c) => {
    const r = await POST("/website/get_trip_fare", {
      trip_type: 2, package_type_in_hours: 8, pickup: "Ahmedabad, Gujarat", pickup_city: "Ahmedabad",
      trip_date: TRIP_DATE, phone_number: "9999000014",
    }, { token: null });
    ok200(r, "rental quote");
    eq(r.json.fare_source, "rental_slab", "pricing tier");
    const card = (r.json.data || [])[0];
    expect(card && Number(card.flat_price) > 0, "no package price", { card });
    c.actual = `${card.name}: ${card.package_hours}h / ${card.km_included} km = ₹${card.total}`;
    return { card };
  });

  await testCase({
    id: "WEB-05", area: "Website", title: "An invalid trip type is rejected, not defaulted",
    expected: "400 with a message: never a silent fallback to a priced quote",
    steps: ["POST /website/get_trip_fare with trip_type 9"],
  }, async (c) => {
    const r = await POST("/website/get_trip_fare", { trip_type: 9, pickup: "A", drop: "B" }, { token: null });
    expect(r.status !== 200, `an invalid trip type returned HTTP 200`);
    c.actual = `HTTP ${r.status}: ${r.json?.message}`;
    return { status: r.status, message: r.json?.message };
  });

  await testCase({
    id: "WEB-06", area: "Website", title: "Every quote is captured as an enquiry with its working",
    expected: "The visitor row exists and stores a v2 snapshot carrying per-km, allowance and chargeable km",
    steps: ["Take the visitor id from WEB-01", "Read it back through the admin API"],
  }, async (c) => {
    expect(state.visitorId, "WEB-01 did not yield a visitor id");
    const r = await GET(`/admin/v1/visitors?q=9999000011&limit=5`);
    ok200(r, "visitors");
    const v = (r.json.visitors || []).find((x) => x.id === state.visitorId);
    expect(v, `enquiry ${state.visitorId} not found in the console`, { got: (r.json.visitors || []).map((x) => x.id) });
    const snap = JSON.parse(v.quoted_fares || "null");
    expect(snap && snap.v === 2, "quote snapshot is not v2", { snap });
    const card = snap.cards.find((x) => x.name === "Sedan");
    expect(Number(card.fare_per_km) > 0, "snapshot has no per-km rate", { card });
    c.actual = `enquiry #${v.id}, v${snap.v} snapshot, ${snap.cards.length} cards, state ${snap.state_code}`;
    return { visitor: v.id, snapshot_version: snap.v, state: snap.state_code, sedan: card };
  });

  await testCase({
    id: "WEB-07", area: "Website", title: "Enquiry converts to a booking the desk can work",
    expected: "book_now then createOrder produce a trip_bookings_offline row with an order id, visible in the admin",
    steps: ["book_now on the WEB-01 enquiry", "createOrder", "read the booking back"],
  }, async (c) => {
    expect(state.visitorId, "no visitor id");
    const total = state.gjTotal || 3045;
    await POST("/website/book_now", {
      visitorEntryId: state.visitorId, web_trip_unique_id: state.visitorToken, vehicle_id: 50, grand_total: total,
      advance_booking: 20, advance_booking_amount: Math.round(total * 0.2), GST: 5,
      GSTCalculate: Math.round((total - total / 1.05) * 100) / 100,
    }, { token: null });
    // Against a deployed box, createOrder would open a REAL order on the live
    // payment gateway (it did once, 24 Jul 2026: order created, unpaid,
    // expired harmlessly). QA never touches a live gateway: on live the flow
    // is payment-gated anyway (verify_payment creates the booking), so the
    // enquiry→book_now leg is all that can be proven from outside.
    if (!/localhost|127\.0\.0\.1/.test(BASE)) {
      skip(c, "live payment gateway: createOrder is not probed from QA; booking creation is payment-gated on live");
      return;
    }
    const r = await POST("/website/createOrder", {
      visitorEntryId: state.visitorId, first_name: "QA", last_name: "Harness",
      email: "qa@example.com", phone_number: "9999000011",
      payment_amount: Math.round(total * 0.2), advance_booking: 20,
      advance_booking_amount: Math.round(total * 0.2) * 100, GST: 5, is_full_payment: 0,
    }, { token: null });
    // QA-2026-11 P0-10: the mock checkout now fails closed unless the server runs
    // with RAZORPAY_ALLOW_MOCK=1. A 503 here is the guard working, not a defect.
    if (r.status === 503) {
      skip(c, "mock checkout is disabled on this server (start it with RAZORPAY_ALLOW_MOCK=1 to exercise createOrder)");
      return;
    }
    expect(r.json?.booking_id, "createOrder did not create a booking", { body: r.json });
    state.orderId = r.json.booking_id;
    const list = await GET(`/admin/v1/bookings?q=${state.orderId}`);
    ok200(list, "bookings");
    const b = (list.json.bookings || [])[0];
    expect(b, `booking ${state.orderId} not visible in the console`);
    state.bookingId = b.id;
    c.actual = `${state.orderId} → booking #${b.id}, status ${b.status}, ₹${b.grand_total}`;
    return { order_id: state.orderId, booking_id: b.id, total: b.grand_total };
  });

  // --------------------------------------------------------- STATE RATES ----
  section("State rate cards: the new module");

  await testCase({
    id: "ST-01", area: "State rates", title: "Every state and union territory has a card",
    expected: "36 cards, each with a state code",
    steps: ["GET /admin/v1/rates/states"],
  }, async (c) => {
    const r = await GET("/admin/v1/rates/states");
    ok200(r, "rate states");
    eq(r.json.states.length, 36, "state card count");
    state.cards = r.json.states;
    c.actual = `36 cards: ${r.json.reviewed_count} reviewed, ${r.json.provisional_count} provisional`;
    return { reviewed: r.json.reviewed_count, provisional: r.json.provisional_count };
  });

  await testCase({
    id: "ST-02", area: "State rates", title: "Cloned cards are flagged provisional, not passed off as real",
    expected: "Gujarat reviewed; every other state either reviewed (with a name and date) or flagged cloned_from GJ with reviewed_at null: never a contradictory in-between",
    steps: ["Inspect the registry from ST-01"],
  }, async (c) => {
    const cards = state.cards || [];
    const gj = cards.find((x) => x.state_code === "GJ");
    expect(gj?.reviewed, "Gujarat is not marked reviewed", { gj });
    const others = cards.filter((x) => x.state_code !== "GJ");
    // A clone may graduate: an ops user reviews it and it becomes real. What
    // must never happen is a card claiming review with no audit trail, or an
    // unreviewed card missing its provenance flag.
    const contradictory = others.filter((x) =>
      x.reviewed ? !x.reviewed_at || !x.reviewed_by : x.cloned_from !== "GJ");
    expect(contradictory.length === 0,
      `${contradictory.length} cards are in a contradictory review state`,
      { contradictory: contradictory.map((x) => x.state_code) });
    const graduated = others.filter((x) => x.reviewed);
    c.actual = `Gujarat reviewed; ${graduated.length} clones since reviewed (${graduated.map((x) => x.state_code).join(", ") || "none"}), ${others.length - graduated.length} still provisional with cloned_from=GJ`;
    return { reviewed: ["GJ", ...graduated.map((x) => x.state_code)], provisional_count: others.length - graduated.length };
  });

  await testCase({
    id: "ST-03", area: "State rates", title: "A Mumbai customer is priced on Maharashtra's card",
    expected: "rate_state = Maharashtra, resolved from the pickup",
    steps: ["Quote an outstation trip with a Mumbai pickup"],
  }, async (c) => {
    const r = await POST("/website/get_trip_fare",
      outstationFrom("Mumbai, Maharashtra, India", "Mumbai", 19.076, 72.8777, "Pune", 18.5204, 73.8567), { token: null });
    ok200(r, "Mumbai quote");
    eq(r.json.rate_state, "Maharashtra", "pricing state");
    state.mhQuote = (r.json.data || []).find((x) => x.name === "Sedan");
    c.actual = `state ${r.json.rate_state} (${r.json.rate_state_code}), Sedan ₹${state.mhQuote?.total}`;
    return { state: r.json.rate_state, sedan_total: state.mhQuote?.total };
  });

  await testCase({
    id: "ST-04", area: "State rates", title: "An Ahmedabad customer is priced on Gujarat's card",
    expected: "rate_state = Gujarat",
    steps: ["Quote an outstation trip with an Ahmedabad pickup"],
  }, async (c) => {
    const r = await POST("/website/get_trip_fare",
      outstationFrom("Ahmedabad, Gujarat, India", "Ahmedabad", 23.0225, 72.5714, "Udaipur", 24.5854, 73.7125), { token: null });
    ok200(r, "Ahmedabad quote");
    eq(r.json.rate_state, "Gujarat", "pricing state");
    c.actual = `state ${r.json.rate_state} (${r.json.rate_state_code}), tier ${r.json.fare_source}`;
    return { state: r.json.rate_state, tier: r.json.fare_source };
  });

  await testCase({
    id: "ST-05", area: "State rates", title: "Editing one state's rate leaves every other state alone",
    expected: "Maharashtra changes; Gujarat, Rajasthan and the default card are untouched",
    steps: ["Read MH and GJ Sedan rates", "PATCH MH to a distinct value", "Re-read all", "Restore MH"],
  }, async (c) => {
    const before = {};
    for (const s of ["MH", "GJ", "RJ"]) {
      const r = await GET(`/admin/v1/rates/outstation?state=${s}`);
      before[s] = r.json.rates.find((x) => x.vehicle_type?.name === "Sedan");
    }
    const mhId = before.MH.id;
    const probe = Number(before.MH.per_km) + 7;
    await PATCH(`/admin/v1/rates/outstation/${mhId}`, { per_km: probe });
    const after = {};
    for (const s of ["MH", "GJ", "RJ"]) {
      const r = await GET(`/admin/v1/rates/outstation?state=${s}`);
      after[s] = Number(r.json.rates.find((x) => x.vehicle_type?.name === "Sedan").per_km);
    }
    await PATCH(`/admin/v1/rates/outstation/${mhId}`, { per_km: before.MH.per_km }); // restore
    eq(after.MH, probe, "Maharashtra per_km after edit");
    eq(after.GJ, Number(before.GJ.per_km), "Gujarat per_km must be unchanged");
    eq(after.RJ, Number(before.RJ.per_km), "Rajasthan per_km must be unchanged");
    c.actual = `MH ${before.MH.per_km}→${after.MH}; GJ stayed ${after.GJ}; RJ stayed ${after.RJ}; MH restored`;
    return { before: { MH: before.MH.per_km, GJ: before.GJ.per_km, RJ: before.RJ.per_km }, after };
  });

  await testCase({
    id: "ST-06", area: "State rates", title: "An unplaceable pickup still gets a price",
    expected: "A quote is returned: falling back to the default card rather than erroring",
    steps: ["Quote with a nonsense address and coordinates in the sea"],
  }, async (c) => {
    const r = await POST("/website/get_trip_fare", {
      trip_type: 3, round_trip: 0,
      pickup: "Zzzz", pickup_city: "Zzzz", pickup_lat: 8.0, pickup_long: 68.0,
      drop: "Yyyy", drop_city: "Yyyy", drop_lat: 8.5, drop_long: 68.5,
      trip_date: TRIP_DATE, phone_number: "9999000015",
    }, { token: null });
    ok200(r, "unplaceable quote");
    expect((r.json.data || []).length > 0, "no cards returned for an unplaceable pickup");
    c.actual = `priced anyway; state resolved to ${r.json.rate_state || "(default card)"}`;
    return { state: r.json.rate_state, cards: (r.json.data || []).length };
  });

  await testCase({
    id: "ST-07", area: "State rates", title: "Marking a state reviewed is recorded with who and when",
    expected: "reviewed flips true with a reviewed_by, and can be flipped back",
    steps: ["POST review on Kerala", "Read the registry", "Undo"],
  }, async (c) => {
    const r1 = await POST("/admin/v1/rates/states/KL/review", {});
    ok200(r1, "review KL");
    expect(r1.json.state.reviewed, "KL did not become reviewed", { state: r1.json.state });
    expect(r1.json.state.reviewed_by, "no reviewer recorded");
    const who = r1.json.state.reviewed_by;
    await POST("/admin/v1/rates/states/KL/review", { reviewed: false });
    const r3 = await GET("/admin/v1/rates/states");
    const kl = r3.json.states.find((x) => x.state_code === "KL");
    expect(!kl.reviewed, "KL did not revert to provisional");
    c.actual = `reviewed by "${who}", then reverted to provisional`;
    return { reviewed_by: who };
  });

  await testCase({
    id: "ST-08", area: "State rates", title: "Pickup state resolves from address, city, old city names and coordinates",
    expected: "Each input form lands on the right state",
    steps: ["Resolve a Google-style address, a bare city, a renamed city, and bare coordinates"],
  }, async (c) => {
    const resolver = require("../services/state-resolver");
    const checks = [
      [{ pickup_address: "Andheri East, Mumbai, Maharashtra 400069, India" }, "MH", "Google address"],
      [{ pickup_city: "Bangalore" }, "KA", "renamed city"],
      [{ pickup_city: "Goalpara" }, "AS", "city that contains another state's name"],
      [{ state: "Orissa" }, "OD", "former state name"],
    ];
    const got = [];
    for (const [input, want, label] of checks) {
      const out = await resolver.resolve(input);
      got.push({ label, want, got: out?.code || null, via: out?.via || null });
      eq(out?.code, want, label);
    }
    c.actual = got.map((g) => `${g.label}→${g.got}`).join(", ");
    return { checks: got };
  });

  // -------------------------------------------------------- FARE BREAKDOWN --
  section("Fare breakdown: what the desk reads out");

  await testCase({
    id: "FB-01", area: "Fare breakdown", title: "A booking made from a v2 quote shows its real line items",
    expected: "basis quote_snapshot, a per-km line, a driver allowance line, and it reconciles to the grand total",
    steps: ["Open the booking created in WEB-07"],
  }, async (c) => {
    if (!state.bookingId && !/localhost|127\.0\.0\.1/.test(BASE)) {
      skip(c, "no QA booking on live (payment-gated): FB-02 covers every existing booking's breakdown instead");
      return;
    }
    // QA-2026-11: mock checkout is off unless RAZORPAY_ALLOW_MOCK=1, so WEB-07
    // skips and there is no booking to open; WEB-07 itself reports any real failure.
    if (!state.bookingId && process.env.RAZORPAY_ALLOW_MOCK !== "1") {
      skip(c, "WEB-07 made no booking because mock checkout is disabled (set RAZORPAY_ALLOW_MOCK=1 on the API to run it)");
      return;
    }
    expect(state.bookingId, "WEB-07 produced no booking");
    const r = await GET(`/admin/v1/bookings/${state.bookingId}`);
    ok200(r, "booking detail");
    const b = r.json.breakdown;
    eq(b.basis, "quote_snapshot", "breakdown basis");
    expect(b.reconciles, "line items do not add up to the stored grand total", { breakdown: b });
    expect(b.lines.some((l) => /Distance/.test(l.label)), "no distance line", { lines: b.lines });
    c.actual = `${b.lines.length} lines, subtotal ₹${b.subtotal} + GST ₹${b.gst_amount} = ₹${b.grand_total}`;
    return { lines: b.lines.map((l) => `${l.label} = ${l.amount}`), reconciles: b.reconciles };
  });

  await testCase({
    id: "FB-02", area: "Fare breakdown", title: "Every booking's breakdown reconciles or says why not",
    expected: "No booking claims a breakdown that fails to add up to what was charged",
    steps: ["Walk every booking", "Check reconciles, or that it carries an explanatory note"],
  }, async (c) => {
    const list = await GET("/admin/v1/bookings?limit=200");
    ok200(list, "bookings");
    const bad = [];
    const byBasis = {};
    for (const row of list.json.bookings) {
      const d = await GET(`/admin/v1/bookings/${row.id}`);
      const b = d.json.breakdown;
      byBasis[b.basis] = (byBasis[b.basis] || 0) + 1;
      if (b.total_known && !b.reconciles && !b.notes.length) bad.push(row.order_id);
    }
    expect(bad.length === 0, `${bad.length} bookings show an unexplained mismatch`, { bad });
    c.actual = `${list.json.bookings.length} bookings: ${JSON.stringify(byBasis)}`;
    return { count: list.json.bookings.length, by_basis: byBasis };
  });

  await testCase({
    id: "FB-03", area: "Fare breakdown", title: "A wrong stored GST figure is reported, not hidden",
    expected: "Bookings whose GSTCalculate is not the stated % of the subtotal are flagged with a note",
    steps: ["Walk every booking", "Count gst_mismatch flags and confirm each carries an explanation"],
  }, async (c) => {
    const list = await GET("/admin/v1/bookings?limit=200");
    const flagged = [];
    for (const row of list.json.bookings) {
      const d = await GET(`/admin/v1/bookings/${row.id}`);
      const b = d.json.breakdown;
      if (b.gst_mismatch) {
        expect(b.notes.some((n) => /GST/.test(n)), `${row.order_id} flagged a GST mismatch with no note`);
        flagged.push({ order: row.order_id, stored: b.gst_stored, correct: b.gst_amount });
      }
    }
    if (flagged.length) warn(c, `${flagged.length} bookings carry a wrong stored GST figure (each is flagged in the UI)`);
    else c.actual = "no GST mismatches in the data";
    return { flagged };
  });

  // ------------------------------------------------------------ ADMIN API ---
  section("Admin modules: every screen's data source answers");

  const MODULES = [
    ["ADM-01", "Dashboard", "/admin/v1/dashboard"],
    ["ADM-02", "Enquiries", "/admin/v1/visitors?limit=5"],
    ["ADM-03", "Trip Bookings", "/admin/v1/bookings?limit=5"],
    ["ADM-04", "Settlements", "/admin/v1/settlements"],
    ["ADM-05", "Drivers", "/admin/v1/drivers?limit=5"],
    ["ADM-06", "Vehicles", "/admin/v1/vehicles?limit=5"],
    ["ADM-07", "Vehicle types", "/admin/v1/vehicle_types"],
    ["ADM-08", "Rate cards: outstation", "/admin/v1/rates/outstation"],
    ["ADM-09", "Rate cards: local", "/admin/v1/rates/local"],
    ["ADM-10", "Rate cards: rental", "/admin/v1/rates/rental"],
    ["ADM-11", "Route overrides", "/admin/v1/rates/route_overrides"],
    ["ADM-12", "Fixed cities", "/admin/v1/rates/fixed_cities"],
    ["ADM-13", "India geo directory", "/admin/v1/geo"],
    ["ADM-14", "Corporate clients", "/admin/v1/corporate/clients"],
    ["ADM-15", "Corporate trips", "/admin/v1/corporate/trips"],
    ["ADM-16", "Government contracts", "/admin/v1/gov/contracts"],
    ["ADM-17", "Government tenders", "/admin/v1/gov/tenders"],
    ["ADM-18", "Core masters: customers", "/admin/v1/core/customers?limit=5"],
    ["ADM-19", "Core masters: vendors", "/admin/v1/core/vendors?limit=5"],
    ["ADM-20", "Notification centre", "/admin/v1/notify/overview"],
    ["ADM-21", "Zoho invoices", "/admin/v1/zoho/invoices?limit=5"],
  ];
  for (const [id, name, path] of MODULES) {
    await testCase({
      id, area: "Admin modules", title: `${name} responds with data`,
      expected: "HTTP 200 and a JSON body with ok:true",
      steps: [`GET ${path}`],
    }, async (c) => {
      const r = await GET(path);
      ok200(r, name);
      expect(r.json.ok !== false, `${name} returned ok:false: ${r.json.message}`, { body: r.json });
      const keys = Object.keys(r.json).filter((k) => k !== "ok");
      const counts = {};
      for (const k of keys) if (Array.isArray(r.json[k])) counts[k] = r.json[k].length;
      c.actual = Object.keys(counts).length ? JSON.stringify(counts) : `keys: ${keys.slice(0, 6).join(", ")}`;
      return { path, counts };
    });
  }

  // Sweep the enquiry rows this run minted (99990000xx probes): a live QA
  // run must not leave "fake entries" in the ops queue behind it.
  await testCase({
    id: "CLN-01", area: "Cleanup", title: "Suite sweeps its own enquiry rows",
    expected: "every 99990000xx visitor row this run created is removed",
    steps: ["DELETE /admin/v1/visitors/qa-rows"],
  }, async (c) => {
    const r = await DELETE("/admin/v1/visitors/qa-rows");
    ok200(r, "qa sweep");
    c.actual = `${r.json.removed} QA rows removed`;
    return { removed: r.json.removed };
  });

  report({
    target: BASE,
    build: process.env.QA_BUILD || "working tree",
    suite: "full-system",
  });
}

main().catch((e) => { console.error("\nQA suite crashed:", e); process.exit(1); });
