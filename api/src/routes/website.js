"use strict";
/**
 * Website-compatible endpoints: same paths and response shapes as
 * customerapi.pulpitcabs.com, so pulpit-website runs against this server by
 * changing REACT_APP_BACKEND_URL only. No auth, mirroring production.
 */
const router = require("express").Router();
const crypto = require("crypto");
const { Op } = require("sequelize");
const { nanoid } = require("nanoid");
const { models, sequelize } = require("../db");
const { outstationFare, localFare, rentalFare } = require("../services/fare");
const rzp = require("../services/razorpay");
const paymentSettings = require("../services/payment-settings");
const notify = require("../services/notify");
const { emailByPhone } = require("../services/notify/recipients");
const { WEBSITE_TENANT_ID, funnelTenantId } = require("../services/website-tenant");
const { normalisePhone } = require("../phone");
const { parseSnapshot, cardFor } = require("../services/fare-explain");

const ok = (res, extra) => res.status(200).json({ status: 200, ...extra });

// ── the price of a website booking, decided here ────────────────────────────
// The amount a customer pays comes from the quote THIS server made for the
// enquiry (quoted_fares), never from the browser. The rules follow the site's
// payment card: whole rupees; a round trip's headline leaves the driver
// allowance out; a coupon comes off that headline; part-payment is the card's
// advance % (20 when the card has none).
function quotedHeadline(visitor, vehicleId) {
  const card = cardFor(parseSnapshot(visitor?.quoted_fares), vehicleId ?? visitor?.vehicle_id);
  if (!card) return null;
  const total = Math.trunc(Number(card.total) || 0);
  const allowance = Math.trunc(Number(card.driver_allowance) || 0);
  const headline = Number(visitor.is_round_trip) === 1 ? Math.max(0, total - allowance) : total;
  const pct = Number(card.advance_booking) > 0 ? Number(card.advance_booking) : 20;
  return { card, headline, pct };
}
// A percent coupon reads `discount` as a percentage, capped at max_discount
// rupees when one is set ("10% up to ₹200"); a flat one is rupees straight.
// Never more than the fare. Used when the coupon is applied AND when the order
// is priced, so both always agree.
function couponDiscount(coupon, base) {
  let amt = String(coupon.discount_type) === "percent"
    ? Math.round((base * Number(coupon.discount)) / 100)
    : Number(coupon.discount) || 0;
  if (String(coupon.discount_type) === "percent" && coupon.max_discount) amt = Math.min(amt, Number(coupon.max_discount));
  return Math.max(0, Math.min(amt, base));
}
function payableFor(q, couponRupees, full) {
  const offer = Math.min(Math.trunc(Number(couponRupees) || 0), q.headline);
  const payable = Math.max(0, q.headline - offer);
  return full ? payable : Math.trunc((payable * q.pct) / 100);
}

// One booking per paid enquiry: the browser's verify_payment and Razorpay's
// webhook can arrive at the same moment, and both check-then-create. A MySQL
// named lock makes the second wait and then find the first one's booking.
async function withVisitorLock(visitorId, fn) {
  return sequelize.transaction(async (t) => {
    const name = `web-booking-${Number(visitorId)}`;
    const [[got]] = await sequelize.query("SELECT GET_LOCK(?, 15) AS ok", { replacements: [name], transaction: t });
    if (!got || Number(got.ok) !== 1) throw Object.assign(new Error("Busy confirming this payment, try again"), { statusCode: 409 });
    try { return await fn(); }
    finally { await sequelize.query("SELECT RELEASE_LOCK(?)", { replacements: [name], transaction: t }).catch(() => undefined); }
  });
}
const bad = (res, code, message) => res.status(code).json({ status: code, message });

// QA-2026-11: "today" for a travel date is an IST question, whatever the server clock.
const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

/**
 * QA-2026-11 P1-5 / P2-13: load the enquiry a PUBLIC call names and make sure it
 * belongs to this funnel's company. The token (web_trip_unique_id) is the only
 * secret the customer's browser holds. Returns { visitor, tokenOk } or null
 * when the enquiry is not this funnel's (callers answer 404, so a guessed id
 * from another company looks like no id at all). A token that does not match is
 * treated as no token (tokenOk false), not as a 404: the pulpitcabs.com mirror
 * forwards the legacy customerapi token, and the safe, server-priced steps must
 * keep working for it.
 */
async function funnelEnquiry(req, id, token, opts = {}) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  const visitor = await models.trip_bookings_offline_visitor.findByPk(n, opts);
  if (!visitor) return null;
  if (Number(visitor.tenant_id || WEBSITE_TENANT_ID) !== funnelTenantId(req)) return null;
  const sent = token == null || typeof token === "object" ? "" : String(token).trim();
  const own = String(visitor.web_trip_unique_id || "");
  return { visitor, tokenOk: !!sent && !!own && sent === own };
}
const tokenOf = (b) => b.web_trip_unique_id || b.visitor_unique_id || b.token || null;

// ── abuse guard ─────────────────────────────────────────────────────────────
// The legacy API shipped with its rate limiter commented out, and today's
// "14 fake enquiries" showed the hole from the inside: any client can mint
// unlimited visitor rows through these public, unauthenticated endpoints.
// Per-IP sliding windows, set far above any human browsing pattern: a family
// comparing five routes never notices; a script hammering fares gets a 429.
const HITS = new Map(); // "name:ip" -> [timestamps]
function underLimit(key, max, windowMs) {
  const now = Date.now();
  const arr = (HITS.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { HITS.set(key, arr); return false; }
  arr.push(now);
  HITS.set(key, arr);
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of HITS) {
    const live = arr.filter((t) => now - t < 3600000);
    if (live.length) HITS.set(k, live); else HITS.delete(k);
  }
}, 600000).unref();
const ipOf = (req) =>
  String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "")
    .split(",")[0].trim() || "unknown";
// Customers on one mobile network can share an address, so the per-address
// limits on searches and bookings are set with room to spare and can be tuned
// with WEBSITE_FARE_LIMIT (per 10 minutes) and WEBSITE_BOOK_LIMIT (per hour).
const limited = (name, max, windowMs) => (req, res, next) => {
  if (!underLimit(`${name}:${ipOf(req)}`, max, windowMs))
    return bad(res, 429, "Too many requests from this connection: please try again in a few minutes.");
  next();
};

// ── CMS passthrough ─────────────────────────────────────────────────────────
// The blog and city-page CONTENT still lives in the legacy CMS
// (customerapi.pulpitcabs.com). After pulpitcabs.com is pointed at this server,
// these endpoints proxy upstream so the 790+ SEO pages keep their exact
// content, while the BOOKING flow (fares, enquiries, payment) is served
// natively here and lands in the Fleet Ops admin. If the upstream is down or
// slow, fall through to the local handler rather than 502 a public page.
const CMS_UPSTREAM = process.env.WEBSITE_CMS_UPSTREAM || "https://customerapi.pulpitcabs.com";
const CMS_PATHS = [
  "/get_blogs", "/get_city_pages", "/get_city_details",
  "/get_cabs_json", "/get_cabs_json_details",
  "/get_home_screen_details", "/get_customer_faqs",
];
for (const p of CMS_PATHS) {
  router.post(p, async (req, res, next) => {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      const up = await fetch(`${CMS_UPSTREAM}/website${p}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body || {}),
        signal: ctl.signal,
      });
      clearTimeout(timer);
      if (!up.ok) return next(); // upstream unhappy → local handler answers
      const body = await up.json();
      return res.status(200).json(body);
    } catch {
      return next(); // upstream unreachable → local handler answers
    }
  });
  // get_customer_faqs is a GET on some site builds: proxy that verb too
  if (p === "/get_customer_faqs") {
    router.get(p, async (req, res, next) => {
      try {
        const up = await fetch(`${CMS_UPSTREAM}/website${p}`, { signal: AbortSignal.timeout(8000) });
        if (!up.ok) return next();
        return res.status(200).json(await up.json());
      } catch { return next(); }
    });
  }
}

// ── enquiry attribution ─────────────────────────────────────────────────────
// The WhatsApp automation deep-links into the site carrying its campaign tag
// (/find-vehicle?token=…&promo=…); the site forwards that here. Unknown values
// are dropped rather than stored: an attribution column full of free text is
// worse than one that is empty, because it looks like it can be counted.
const SOURCES = new Set(["web", "whatsapp", "link", "admin", "api"]);
const normSource = (s) => {
  const v = String(s || "").trim().toLowerCase();
  return SOURCES.has(v) ? v : null;
};
const campaignOf = (b) => (b.campaign || b.promo || null)?.toString().slice(0, 40) || null;

/**
 * Record the RETURN touch on an enquiry that already exists.
 * First touch is never overwritten: that's the whole point of keeping two.
 */
async function stampReturnTouch(visitor, body) {
  const via = normSource(body.source);
  const campaign = campaignOf(body);
  const patch = {};
  if (via) patch.reengaged_via = via;
  if (campaign && !visitor.source_campaign) patch.source_campaign = campaign;
  if (!Object.keys(patch).length) return;
  await models.trip_bookings_offline_visitor.update(patch, { where: { id: visitor.id } });
}

// ── ad-click attribution ────────────────────────────────────────────────────
// Only the browser knows the landing URL, so the site forwards what it captured
// there. Everything is length-clamped: these values arrive from a query string,
// which is to say from anyone, and an over-long gclid must not 500 a fare quote.
const CLICK_IDS = ["gclid", "gbraid", "wbraid", "fbclid", "msclkid"];
const clamp = (v, n) => (v === undefined || v === null || v === "" ? null : String(v).slice(0, n));

function attributionOf(b, req) {
  const a = b.attribution && typeof b.attribution === "object" ? b.attribution : b;
  const type = CLICK_IDS.find((k) => a[k]);
  return {
    click_id: type ? clamp(a[type], 128) : clamp(a.click_id, 128),
    click_id_type: type || (a.click_id ? clamp(a.click_id_type, 12) : null),
    utm_source: clamp(a.utm_source, 60),
    utm_medium: clamp(a.utm_medium, 60),
    utm_campaign: clamp(a.utm_campaign, 80),
    utm_term: clamp(a.utm_term, 80),
    utm_content: clamp(a.utm_content, 80),
    ga_client_id: clamp(a.ga_client_id, 40),
    landing_page: clamp(a.landing_page, 255),
    // trust the header over the body: the browser sets it, the caller can't lie
    // about it as cheaply, and it's the one signal we get for free
    referrer: clamp(a.referrer || req.get("referer"), 255),
  };
}

/**
 * The quote exactly as the website rendered it: every class, not just the one
 * they eventually picked. Stored on the enquiry so the follow-up call can open
 * with "you were quoted ₹2,551 for the hatchback" instead of a dash.
 *
 * v2 keeps the WORKING, not just the answer. Storing only the totals meant that
 * six months later "why is it ₹3,045?" could only be answered with "because it
 * says so": the rate card had moved on and the per-km rate, the driver
 * allowance and the minimum-km rule that produced the number were gone. The
 * arithmetic is cheap to store and impossible to recover, so it is stored.
 *
 * Shape is an object now; `explain()` still reads the v1 bare array so every
 * enquiry taken before this change keeps working.
 */
function quoteSnapshot(fare) {
  return JSON.stringify({
    v: 2,
    source: fare.source,
    // Which state's card priced this, and how that state was decided. Stored
    // because "why was this quoted at ₹13/km" is unanswerable six months later
    // if the card that produced it was never named.
    state_code: fare.state_code || null,
    state: fare.state || null,
    state_via: fare.state_via || null,
    distance: Number(fare.distance) || null,
    round_trip: fare.round_trip ?? 0,
    one_way_km: fare.one_way_km ?? null,
    both_legs_km: fare.both_legs_km ?? null,
    days: fare.days ?? null,
    day_floor_km: fare.day_floor_km ?? null,
    cards: (fare.cards || []).map((c) => ({
      name: c.name,
      vehicle_id: c.vehicle_id,
      subtotal: Number(c.subtotal),
      gst: Number(c.gst),
      total: Number(c.total),
      advance_booking: c.advance_booking,
      // the working
      fare_per_km: c.fare_per_km == null ? null : Number(c.fare_per_km),
      driver_allowance: c.driver_allowance == null ? null : Number(c.driver_allowance),
      // round trips bill the allowance per day; keep the working, not just the sum
      driver_allowance_per_day: c.driver_allowance_per_day == null ? null : Number(c.driver_allowance_per_day),
      allowance_days: c.allowance_days ?? null,
      gst_percentage: c.gst_percentage == null ? null : Number(c.gst_percentage),
      chargeable_km: c.chargeable_km,
      min_km: c.min_km,
      base_fare: c.base_fare,
      flat_price: c.flat_price,
      band_per_km: c.band_per_km ?? null,
      package_hours: c.package_hours ?? null,
      km_included: c.km_included ?? null,
      extra_per_km: c.extra_per_km ?? null,
      vehicle_day_floor_km: c.vehicle_day_floor_km ?? null,
    })),
  });
}

async function stampUniqueId(visitorId) {
  const web_trip_unique_id = nanoid(12);
  await models.trip_bookings_offline_visitor.update(
    { web_trip_unique_id, estimate_fare_link: "cab/" + web_trip_unique_id },
    { where: { id: visitorId } }
  );
  return web_trip_unique_id;
}

// ─── Personalised promo codes ────────────────────────────────────────────
// Every rider who gets the carousel also gets their OWN 10%-off code, derived
// from their phone so it is stable (one code per person, not table spam) and
// trackable (issued-vs-redeemed per campaign). Format:
//   PULPIT + last-4-of-phone + 2 stable chars   →  e.g. PULPIT2210K7
// The 2 chars hash the whole number, so two riders whose last four digits
// collide still get different codes.
const PROMO_PREFIX = "PULPIT";
const PROMO_PCT = 10; // 10% off, matches the carousel copy
const PROMO_MAX = 200; // ...but capped at ₹200 (10% up to ₹200)
const PROMO_DAYS = 7; // valid for a week from the search
const PROMO_SALT = process.env.COUPON_SALT || "pulpit-cab-2026";
// No I/L/O/0/1: unambiguous when a rider reads the code off their phone.
const PROMO_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function promoHash2(digits) {
  const h = crypto.createHash("sha256").update(`${PROMO_SALT}:${digits}`).digest();
  return PROMO_ALPHABET[h[0] % PROMO_ALPHABET.length] + PROMO_ALPHABET[h[1] % PROMO_ALPHABET.length];
}
// Canonicalise to the last 10 digits so the SAME rider always maps to the SAME
// code, whether their number arrives as 9712992210, 919712992210, +91 97129
// 92210 or 09712992210. Everything downstream hashes this canonical form.
function normPhone(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  return d.length > 10 ? d.slice(-10) : d;
}
function riderPromoCode(phone) {
  const core = normPhone(phone);
  if (core.length < 10) return null; // not a real Indian mobile → no personal code
  return PROMO_PREFIX + core.slice(-4) + promoHash2(core);
}
const ymd = (dt) => dt.toISOString().slice(0, 10);

// Mint (or refresh) the rider's personal coupon + its issuance row. Returns the
// code so the caller can put it in the message and, later, the book buttons.
// Fully guarded: any failure here must never stop the carousel or the quote.
async function issueRiderPromo({ tenantId, phone, visitorId, token, b }) {
  const code = riderPromoCode(phone);
  if (!code) return null;
  try {
    const now = new Date();
    const start = ymd(now);
    const end = ymd(new Date(now.getTime() + PROMO_DAYS * 86400000));

    // The redeemable coupon. coupon_for 'ALL' + percent type = works on any
    // trip category the rider ends up booking. Reuse-by-code so the same rider
    // searching twice keeps one coupon and just gets its window refreshed.
    // QA-2026-11 P0-12: codes are per company; look up this company's copy only.
    let coupon = await models.coupon_code.findOne({ where: { code, tenant_id: tenantId || WEBSITE_TENANT_ID } });
    if (!coupon) {
      coupon = await models.coupon_code.create({
        tenant_id: tenantId || WEBSITE_TENANT_ID, code, coupon_for: "ALL",
        discount: PROMO_PCT, discount_type: "percent", max_discount: PROMO_MAX,
        start_date: start, end_date: end, status: 1, created_at: now, updated_at: now,
      });
    } else {
      await coupon.update({ end_date: end, status: 1, max_discount: PROMO_MAX, updated_at: now });
    }

    // The issued→redeemed funnel row (one per code).
    const [iss, created] = await models.promo_issuance.findOrCreate({
      where: { code },
      defaults: {
        tenant_id: tenantId || WEBSITE_TENANT_ID, code, coupon_id: coupon.id,
        phone: String(phone || ""), channel: "whatsapp_carousel",
        source: normSource(b.source) || "whatsapp",
        campaign: campaignOf(b) || "cab_carousel",
        discount_type: "percent", discount: PROMO_PCT, max_discount: PROMO_MAX,
        first_visitor_id: visitorId || null, web_trip_unique_id: token || null,
        send_count: 1, issued_at: now, last_sent_at: now,
        status: 1, created_at: now, updated_at: now,
      },
    });
    if (!created) {
      await iss.update({
        coupon_id: coupon.id,
        send_count: (iss.send_count || 0) + 1,
        last_sent_at: now,
        web_trip_unique_id: token || iss.web_trip_unique_id,
        updated_at: now,
      });
    }
    return code;
  } catch (err) {
    console.error("[issueRiderPromo]", err.message);
    return null;
  }
}

// Stamp the redeemed side of the funnel when a personal code is applied. Flat
// codes (a citywide PULPIT10) have no issuance row and are silently skipped.
async function stampPromoRedemption({ code, visitorId, discountAmt, grandTotal }) {
  const iss = await models.promo_issuance.findOne({ where: { code } });
  if (!iss) return;
  const now = new Date();
  await iss.update({
    redeemed_count: (iss.redeemed_count || 0) + 1,
    redeemed_at: iss.redeemed_at || now,
    redeemed_visitor_id: visitorId || iss.redeemed_visitor_id || null,
    redeemed_amount: discountAmt, redeemed_grand_total: grandTotal, updated_at: now,
  });
}

// ─── Cab carousel on search (Phase 3) ────────────────────────────────────
// When a rider searches and leaves a number, send them a WhatsApp carousel of
// all three cabs, each card the cab image with its rate underneath, from the
// 501 rider number. ZeniaChat's plain /messages API refuses CAROUSEL templates,
// so this posts to its dedicated /messages/cab-carousel endpoint, reusing the
// SAME whatsapp provider the notify engine uses (one place for the key and the
// sender number). Only sends when the searcher left a phone number.
// The template, images and per-card vehicle mapping are admin-managed in the
// Notification Center (notif_carousels); the send contract lives in the shared
// carousel service (ZeniaChat's dedicated /messages/cab-carousel + the SAME
// whatsapp provider key and sender number the notify engine uses).
const carousel = require("../services/notify/carousel");

// Fire-and-forget: a carousel hiccup must never slow or fail a fare quote.
async function fireCabCarousel({ tenantId, phone, fare, b, promo, token }) {
  const tid = tenantId || WEBSITE_TENANT_ID;
  const cfg = await carousel.loadConfig(tid, "cab_search");
  if (cfg.status === 0 || cfg.fire_on_search === 0) return; // switched off in admin
  const cards = carousel.cabCardsFromFare(fare.cards, cfg, { promo, token });
  // body vars in template order: name, promo, pickup, drop, date, time. The
  // rider's OWN code goes in the promo slot so they see it in the message even
  // while the buttons are still static (pre-v3).
  const bodyParams = [
    "there",
    promo || campaignOf(b) || "PULPIT10",
    b.pickup || b.pickup_city || "",
    b.drop || b.drop_city || "",
    b.trip_date || "",
    b.trip_time || "",
  ];
  const result = await carousel.sendCarousel({ tenantId: tid, to: phone, config: cfg, bodyParams, cards });
  if (!result.ok && result.error) {
    console.error("[cab-carousel] send failed", result.status || "", String(result.error).slice(0, 300));
  }
}

// 10/10min per Yogesh (30 Jul 2026). The QA suite spends 8 of these per run:
// leave 10 minutes between live suite runs or the second run 429s.
router.post("/get_trip_fare", limited("fare", Number(process.env.WEBSITE_FARE_LIMIT || 30), 10 * 60 * 1000), async (req, res) => {
  try {
    const b = req.body || {};
    // Enquiry MIRROR from pulpitcabs.com (the live site primarily posts fares to
    // the legacy customerapi). With mirror=1 we still capture the lead and alert
    // ops, but send NO customer-facing WhatsApp: the customer already gets the
    // carousel/ack from the primary backend, so a second one would be a duplicate.
    const mirror = !!b.mirror;
    const attr = attributionOf(b, req);
    const trip_type = Number(b.trip_type);

    // A travel date is mandatory for an ENQUIRY. Without it the row lands in the
    // desk's queue with a blank date, the follow-up templates print an empty
    // travel_date, and the lead cannot be actioned. It used to save as NULL
    // silently. Rejected here, BEFORE pricing, so a dateless request never
    // reaches the lead-capture fallback in the catch either. NOTE: quote_only is
    // deliberately NOT guarded - it prices with no side effects and serves the
    // live site, which must keep quoting whether or not a date is supplied.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.trip_date || "").trim())) {
      return bad(res, 400, "A travel date is required (trip_date, format YYYY-MM-DD).");
    }
    // QA-2026-11 WF2: an enquiry for a day that has already gone cannot be served.
    if (String(b.trip_date).trim() < istToday()) {
      return bad(res, 400, "The travel date has already passed. Choose today or a later date.");
    }
    let fare;

    const fareInput = { ...b, tenant_id: funnelTenantId(req) };
    if (trip_type === 3) fare = await outstationFare(fareInput);
    else if (trip_type === 2) fare = await rentalFare(parseInt(b.package_type_in_hours, 10) || 8, fareInput);
    else if (trip_type === 1) fare = await localFare(fareInput);
    else return bad(res, 400, "Invalid trip type");

    // Every quote creates a visitor row (same as production; the admin's
    // enquiry queue is built from these).
    const visitor = await models.trip_bookings_offline_visitor.create({
      tenant_id: funnelTenantId(req), // QA-2026-11 P2-13: the host's company when routing is on
      trip_type,
      phone_number: b.phone_number || "",
      booked_date: b.trip_date || null,
      booked_time: b.trip_time || null,
      pickup_address: b.pickup || "",
      drop_address: trip_type === 2 ? null : b.drop || null,
      pickup_latitude: b.pickup_lat || null,
      pickup_longitude: b.pickup_long || null,
      drop_latitude: trip_type === 2 ? null : b.drop_lat || null,
      drop_longitude: trip_type === 2 ? null : b.drop_long || null,
      pickup_city: b.pickup_city || null,
      drop_city: trip_type === 2 ? null : b.drop_city || null,
      KM: fare.distance,
      is_round_trip: trip_type === 3 ? Number(b.round_trip) || 0 : 0,
      return_date: b.return_date || null,
      ip_address: b.ip_address || req.ip,
      source: normSource(b.source) || "web", // a quote that reaches this route came from a search
      ...attr,
      // the WhatsApp promo tag wins if present; otherwise the ad campaign is
      // the campaign, so the console's one campaign column stays meaningful
      source_campaign: campaignOf(b) || attr.utm_campaign,
      quoted_fares: quoteSnapshot(fare),
      quote_source: fare.source,
      quoted_at: new Date(),
      status: 1,
    });
    const web_trip_unique_id = await stampUniqueId(visitor.id);

    // The rider's message on a search is now the 3-cab carousel (image + rate per
    // cab) from the 501 number: it replaces the plain text quote. First mint the
    // rider's personal 10%-off code (and open its tracking row), then send the
    // carousel carrying that code. Both are off the response path so a slow
    // WhatsApp send never delays the fare quote.
    // Send the 3-cab carousel on EVERY search that left a number, mirror included.
    // (2026-09-08) customerapi no longer sends a real-time on-search carousel: it
    // only runs a delayed abandonment nudge: so this mirror carousel is the ONLY
    // real-time one and duplicates nothing. `mirror` still governs the ops alert /
    // lead capture elsewhere; here we always reach the customer on pulpitcabs.com.
    if (visitor.phone_number) {
      issueRiderPromo({
        tenantId: visitor.tenant_id || WEBSITE_TENANT_ID, phone: visitor.phone_number,
        visitorId: visitor.id, token: web_trip_unique_id, b,
      })
        .then((promo) =>
          fireCabCarousel({
            tenantId: visitor.tenant_id || WEBSITE_TENANT_ID, phone: visitor.phone_number,
            fare, b, promo, token: web_trip_unique_id,
          })
        )
        .catch(() => undefined);
    }

    // The enquiry exists: tell the ops desk, and acknowledge to the customer if
    // they left a number. Fired without await so a slow provider cannot make a
    // fare search feel slow; the outbox records whatever happens next.
    const CH_LABEL = { 1: "Local", 2: "Rental", 3: "Outstation" };
    // Ops "new customer is coming" alert (+ customer ack). Wrapped in an async
    // IIFE and NOT awaited: the repeat-count + email backfill are two small
    // queries that must never slow the fare quote.
    (async () => {
      const tenantId = visitor.tenant_id || WEBSITE_TENANT_ID;
      const phone = visitor.phone_number;
      let times_used = 0;
      let customer_email = visitor.email || "";
      try {
        const last10 = String(phone || "").replace(/\D/g, "").slice(-10);
        if (last10.length === 10) {
          // How many times this number has BOOKED with us before (real usage,
          // not enquiries): turns "someone searched" into "a returning customer
          // searched", which is what an ops desk actually wants to know.
          times_used = await models.trip_bookings_offline.count({
            where: { tenant_id: tenantId, phone_number: { [Op.like]: `%${last10}` } },
          }).catch(() => 0);
          // Search rarely captures an email; reuse any we have ever held for the
          // number so the alert can still show one.
          if (!customer_email) customer_email = (await emailByPhone(tenantId, phone).catch(() => null)) || "";
        }
      } catch { /* best-effort enrichment */ }
      // The 3-cab carousel (sent above) IS the customer's reply to a search, so
      // while it is switched on the plain "enquiry received" message would be a
      // second one: only the ops desk is told. With the carousel off, the
      // acknowledgement is the customer's only reply and goes out as before.
      let carouselReplies = false;
      if (phone) {
        const cc = await carousel.loadConfig(tenantId, "cab_search").catch(() => null);
        carouselReplies = !!cc && cc.status !== 0 && cc.fire_on_search !== 0;
      }
      notify.emit(tenantId, "fleet.enquiry_created", {
        entity: { type: "visitor", id: visitor.id },
        // mirror: alert ops only, never the customer; same when the carousel answered
        ...(mirror || carouselReplies ? { roles: ["ops"] } : {}),
        direct: { customer: { name: "", phone, email: customer_email || visitor.email } },
        vars: {
          customer_name: `${visitor.first_name || ""} ${visitor.last_name || ""}`.trim() || "there",
          customer_phone: phone,
          customer_email: customer_email || "not provided",
          from_city: visitor.pickup_city, to_city: visitor.drop_city,
          trip_type: `${CH_LABEL[Number(visitor.trip_type)] || "Trip"}${Number(visitor.is_round_trip) ? " Round Trip" : ""}`,
          travel_date: visitor.booked_date,
          vehicle_type: fare.cards?.[0]?.vehicle_type || fare.cards?.[0]?.name || "",
          quoted_fare: inr(fare.cards?.[0]?.total || fare.cards?.[0]?.grand_total),
          times_used: String(times_used),
          customer_status: times_used > 0
            ? `Returning customer · ${times_used} prior booking${times_used > 1 ? "s" : ""}`
            : "New customer",
          enquiry_id: visitor.id,
        },
      }).catch(() => undefined);
    })().catch(() => undefined);

    const data = fare.cards;
    data.visitorEntryId = visitor.id; // production sets props on the array; kept for shape parity
    data.web_trip_unique_id = web_trip_unique_id;

    return ok(res, {
      message: "Fare calculated successfully",
      data,
      visitorEntryId: visitor.id,
      web_trip_unique_id,
      distance: fare.distance, // FIX: always this request's own distance
      fare_source: fare.source, // new, additive: which tier priced this quote
      rate_state: fare.state || null, // and which state's rate card it came from
      rate_state_code: fare.state_code || null,
    });
  } catch (err) {
    if (!err.invalidInput) console.error("[get_trip_fare]", err); // QA-2026-11: bad input is not a server fault
    // LEAD CAPTURE: we could not PRICE this trip (most often the pickup/drop did
    // not geocode), but a rider who searched with a phone number is a lead we
    // must not lose. Save a minimal enquiry + alert ops, then still return the
    // error to the site. Best-effort: a capture hiccup must not mask the error.
    try {
      const b = req.body || {};
      const mirror = !!b.mirror;
      const phone = b.phone_number;
      // QA-2026-11: a request refused for bad input (past date, return before
      // travel, negative hours) is not a lost lead; only an unpriceable trip is.
      if (phone && !err.invalidInput) {
        const hhmm = /^\d{1,2}:\d{2}$/.test(String(b.trip_time || "")) ? b.trip_time : null;
        const ymd = /^\d{4}-\d{2}-\d{2}$/.test(String(b.trip_date || "")) ? b.trip_date : null;
        const tt = Number(b.trip_type) || null;
        const CH = { 1: "Local", 2: "Rental", 3: "Outstation" };
        const lead = await models.trip_bookings_offline_visitor.create({
          tenant_id: funnelTenantId(req), trip_type: tt, phone_number: phone,
          booked_date: ymd, booked_time: hhmm,
          pickup_address: b.pickup || null, drop_address: b.drop || null,
          pickup_city: b.pickup_city || null, drop_city: b.drop_city || null,
          ip_address: b.ip_address || req.ip,
          source: normSource(b.source) || "web",
          source_campaign: campaignOf(b) || null,
          status: 1,
        });
        notify.emit(lead.tenant_id, "fleet.enquiry_created", {
          entity: { type: "visitor", id: lead.id },
          ...(mirror ? { roles: ["ops"] } : {}), // mirror: alert ops only, never the customer
          direct: { customer: { name: "", phone, email: b.email || null } },
          vars: {
            customer_name: "there", customer_phone: phone, customer_email: b.email || "not provided",
            from_city: b.pickup_city || b.pickup || "", to_city: b.drop_city || b.drop || "",
            trip_type: CH[tt] || "Trip", travel_date: ymd || "",
            vehicle_type: "", quoted_fare: "fare not available",
            times_used: "0", customer_status: "New customer (fare could not be priced)",
            enquiry_id: lead.id,
          },
        }).catch(() => undefined);
      }
    } catch (e2) { console.error("[get_trip_fare lead-capture]", e2.message); }
    return bad(res, err.statusCode || 500, err.statusCode ? err.message : "Internal server error");
  }
});

// ── PURE PRICE (no side effects) ─────────────────────────────────────────────
// Same request body and `data`/`distance` shape as get_trip_fare, but this
// route creates NO visitor row, sends NO WhatsApp, and alerts NO ops desk. It
// exists so another front-end or backend (today: the legacy customerapi that
// pulpitcabs.com still books through) can make FLEETS the single rate authority
// (every quote priced by these state cards, city overrides and min-km rules)
// while keeping its own booking, payment and enquiry pipeline untouched. Safe
// to call on every quote and safe to retry, because it changes nothing here.
router.post("/quote_only", limited("quote_only", 600, 60 * 1000), async (req, res) => {
  try {
    const b = req.body || {};
    const trip_type = Number(b.trip_type);
    let fare;
    const fareInput = { ...b, tenant_id: funnelTenantId(req) };
    if (trip_type === 3) fare = await outstationFare(fareInput);
    else if (trip_type === 2) fare = await rentalFare(parseInt(b.package_type_in_hours, 10) || 8, fareInput);
    else if (trip_type === 1) fare = await localFare(fareInput);
    else return bad(res, 400, "Invalid trip type");

    return ok(res, {
      message: "Fare calculated successfully",
      data: fare.cards,
      distance: fare.distance,
      fare_source: fare.source,
      rate_state: fare.state || null,
      rate_state_code: fare.state_code || null,
    });
  } catch (err) {
    // Surface the reason (bad geocode, invalid dates) so the caller can decide
    // to fall back to its own pricing rather than fail the customer's quote.
    console.error("[quote_only]", err.message);
    return bad(res, err.statusCode || 500, err.message || "Could not price this trip");
  }
});

// ── JOURNEY MIRROR: later steps for a MIRRORED enquiry ───────────────────────
// pulpitcabs.com still books through the legacy customerapi, so fleets only hears
// about the quote (via mirror:1). The site now mirrors the later steps too; this
// route records them on the fleets enquiry so the console's "what the customer
// saw and did" shows the whole journey instead of "Left at Cab list". It sets
// ONLY the fields the funnel reads: never creates a Razorpay order, never sends.
router.post("/mirror_stage", limited("mirror_stage", 300, 60 * 60 * 1000), async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.visitorEntryId) return bad(res, 400, "visitorEntryId is required");
    const stage = String(b.stage || "").toLowerCase();
    // QA-2026-11 P1-5: only the payment gateway (verify_payment, the Razorpay
    // webhook) may mark an enquiry PAID. A public call that says "paid" is
    // refused outright, token or not: anyone could otherwise flip any enquiry.
    if (stage === "paid") {
      return bad(res, 400, "Payment status is set only when the payment gateway confirms the payment.");
    }
    // The enquiry token proves the caller is the customer's own browser; an id
    // alone is guessable. Without it nothing is written.
    if (!tokenOf(b)) return bad(res, 400, "web_trip_unique_id is required");
    const found = await funnelEnquiry(req, b.visitorEntryId, tokenOf(b));
    if (!found || !found.tokenOk) return bad(res, 404, "Enquiry not found");
    const visitor = found.visitor;
    const data = { updated_at: new Date() };
    for (const k of ["first_name", "last_name", "email", "phone_number"]) {
      if (b[k] != null && b[k] !== "" && typeof b[k] !== "object") data[k] = String(b[k]).slice(0, 120);
    }
    if (stage === "payment_started") {
      if (b.razorpay_order_id && !visitor.razorpay_order_id) data.razorpay_order_id = String(b.razorpay_order_id).slice(0, 64);
      // QA-2026-11: money figures (payment_amount, advance_booking_amount) are
      // never taken from the caller; the server's own order sets them.
      for (const k of ["advance_booking", "is_full_payment"]) {
        if (b[k] != null && Number.isFinite(Number(b[k]))) data[k] = Number(b[k]);
      }
      if (String(visitor.payment_status || "").toUpperCase() !== "PAID") data.payment_status = "PENDING";
    }
    await models.trip_bookings_offline_visitor.update(data, { where: { id: visitor.id } });
    return ok(res, { message: "Journey step recorded", stage: stage || null });
  } catch (err) {
    console.error("[mirror_stage]", err);
    return bad(res, 500, "Internal server error");
  }
});

router.post("/visitors_trip_fare", async (req, res) => {
  try {
    const { visitor_unique_id } = req.body || {};
    if (!visitor_unique_id) return bad(res, 400, "visitor_unique_id is required");
    const visitor = await models.trip_bookings_offline_visitor.findOne({
      where: { web_trip_unique_id: visitor_unique_id },
    });
    if (!visitor) return bad(res, 404, "No trip found for this link");
    // Reaching an enquiry by its token means the customer came BACK to it:
    // from a WhatsApp carousel, or from the estimate-fare link we mailed them.
    await stampReturnTouch(visitor, req.body || {});

    const p = {
      pickup: visitor.pickup_address,
      drop: visitor.drop_address,
      pickup_lat: visitor.pickup_latitude,
      pickup_long: visitor.pickup_longitude,
      drop_lat: visitor.drop_latitude,
      drop_long: visitor.drop_longitude,
      pickup_city: visitor.pickup_city,
      drop_city: visitor.drop_city,
      round_trip: visitor.is_round_trip,
      trip_date: visitor.booked_date,
      return_date: visitor.return_date,
    };
    const tripType = Number(visitor.trip_type);
    const fare =
      tripType === 3 ? await outstationFare({ ...p, tenant_id: funnelTenantId(req) })
      : tripType === 2 ? await rentalFare(Math.round(visitor.KM) || 8, { ...p, tenant_id: funnelTenantId(req) })
      : await localFare({ ...p, tenant_id: funnelTenantId(req) });

    // Returning to the quote re-prices it at today's rates, so the snapshot is
    // refreshed: the enquiry should show what they were last shown, not what
    // they were shown before a tariff change.
    await models.trip_bookings_offline_visitor.update(
      { quoted_fares: quoteSnapshot(fare), quote_source: fare.source, quoted_at: new Date() },
      { where: { id: visitor.id } }
    );

    // QA-2026-11 T72: the public link never returns the visitor's IP address.
    const { ip_address: _ip, ...visitor_details } = visitor.toJSON();
    return ok(res, {
      message: "Fare calculated successfully",
      data: fare.cards,
      visitor_details,
      visitorEntryId: visitor.id,
      web_trip_unique_id: visitor.web_trip_unique_id,
      distance: fare.distance,
    });
  } catch (err) {
    console.error("[visitors_trip_fare]", err);
    return bad(res, err.statusCode || 500, err.statusCode ? err.message : "Internal server error");
  }
});

router.post("/book_now", limited("book", Number(process.env.WEBSITE_BOOK_LIMIT || 20), 60 * 60 * 1000), async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.visitorEntryId) return bad(res, 400, "visitorEntryId is required");
    // QA-2026-11 P1-5: the enquiry must exist, belong to this funnel's company
    // and, when the browser sends its token, match it. 404 otherwise (a bogus
    // id used to answer "Trip booked successfully").
    const found = await funnelEnquiry(req, b.visitorEntryId, tokenOf(b));
    if (!found) return bad(res, 404, "Enquiry not found");
    const existing = found.visitor;
    // The WhatsApp path books straight from the deep link without a fresh
    // search, so this is the only touch that proves the automation converted.
    await stampReturnTouch(existing, b);
    // MIRRORED enquiries (site primary = customerapi) arrive with the legacy
    // customerapi vehicle id (1/2/3), which is not a fleets vehicle_types id
    // (49/50/51): the FK turned every mirrored "Cab selected" into a 500. Resolve
    // by name (or the legacy id map) against THIS instance's vehicle_types, and
    // fall back to null rather than fail the whole step.
    let vehicleId = b.vehicle_id != null && b.vehicle_id !== "" ? Number(b.vehicle_id) : null;
    if (vehicleId != null && !Number.isFinite(vehicleId)) vehicleId = null;
    if (vehicleId != null) {
      const known = await models.vehicle_types.findByPk(vehicleId);
      if (!known) {
        const LEGACY = { 1: "hatch back", 2: "sedan", 3: "suv" };
        const wanted = String(b.vehicle_name || b.name || LEGACY[vehicleId] || "").trim().toLowerCase();
        const types = wanted ? await models.vehicle_types.findAll({ where: { status: 1 } }) : [];
        const hit = types.find((t) => String(t.name).trim().toLowerCase() === wanted);
        vehicleId = hit ? hit.id : null;
      }
    }
    // The total the desk sees comes from this server's own quote for the chosen
    // cab. QA-2026-11: with no snapshot the browser's figure is NOT stored any
    // more (grand_total stays null and the desk prices it), and that path needs
    // the enquiry token, because it writes a booking with no server price.
    const q = vehicleId != null ? quotedHeadline(existing, vehicleId) : null;
    if (!q && !found.tokenOk) {
      return bad(res, 400, "web_trip_unique_id is required to book a trip this server has not priced");
    }
    const num = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
    const [updated] = await models.trip_bookings_offline_visitor.update(
      {
        vehicle_id: vehicleId,
        grand_total: q ? q.headline : null,
        advance_booking: num(b.advance_booking),
        // display figures only on a server-priced enquiry; createOrder re-prices
        // the amount actually charged from the server's quote
        advance_booking_amount: q ? num(b.advance_booking_amount) : 0,
        // QA-2026-11: GST is the percentage and GSTCalculate the rupees, both
        // from the server's card (the same pair createOrder and action_save store)
        GST: q ? (q.card.gst_percentage == null ? null : Number(q.card.gst_percentage)) : null,
        GSTCalculate: q ? Number(q.card.gst) || 0 : null,
        KM: num(b.KM ?? b.distance),
        estimate_fare: q ? num(b.estimate_fare) : undefined,
        status: 2,
        updated_at: new Date(),
      },
      { where: { id: existing.id } }
    );
    if (!updated) return bad(res, 404, "Enquiry not found");
    return ok(res, { message: "Trip booked successfully", data: updated, priced_by: q ? "server" : "desk" });
  } catch (err) {
    console.error("[book_now]", err);
    return bad(res, 500, "Internal server error");
  }
});

/**
 * "We also provide corporate cabs: interested?" on the confirmation page.
 *
 * Public, like the rest of /website, so it takes a reference the customer's own
 * browser already holds and nothing else: no free-text, no contact details.
 * Everything the sales desk needs is already on the booking it flags.
 */
router.post("/corporate_interest", async (req, res) => {
  try {
    const b = req.body || {};
    const where = b.booking_id
      ? { order_id: String(b.booking_id).slice(0, 64) }
      : b.visitorEntryId
      ? { visitor_id: parseInt(b.visitorEntryId, 10) || 0 }
      : null;
    if (!where) return bad(res, 400, "booking_id or visitorEntryId is required");

    const booking = await models.trip_bookings_offline.findOne({ where, order: [["id", "DESC"]] });
    if (!booking) return bad(res, 404, "No booking found for that reference");

    // Idempotent: tapping twice must not move the timestamp, or "when did they
    // ask" stops meaning anything.
    if (!booking.corporate_interest) {
      await booking.update({ corporate_interest: 1, corporate_interest_at: new Date(), updated_at: new Date() });
    }
    return ok(res, { message: "Noted: our corporate team will reach out", booking_id: booking.order_id });
  } catch (err) {
    console.error("[corporate_interest]", err);
    return bad(res, 500, "Internal server error");
  }
});

router.post("/apply_coupon", limited("coupon", 30, 10 * 60 * 1000), async (req, res) => {
  try {
    const { visitorEntryId, coupon_for, code } = req.body || {};
    // QA-2026-11 P2: a coupon is always applied TO an enquiry, and a code is text.
    // Both used to fall through to an update with no id (500).
    if (typeof code !== "string" || !code.trim()) return bad(res, 400, "Enter a coupon code");
    if (!visitorEntryId) return bad(res, 400, "visitorEntryId is required");
    const found = await funnelEnquiry(req, visitorEntryId, null);
    if (!found) return bad(res, 404, "Enquiry not found");
    const tenantId = Number(found.visitor.tenant_id || WEBSITE_TENANT_ID);
    // QA-2026-11 P0-12: the code must be the enquiry's own company's code.
    const coupon = await models.coupon_code.findOne({ where: { code: code.trim().slice(0, 45), status: 1, tenant_id: tenantId } });
    if (!coupon) return bad(res, 400, "Invalid coupon code");

    const today = istToday();
    if (String(coupon.start_date) > today || String(coupon.end_date) < today) {
      return bad(res, 400, "Coupon code is not valid at this time");
    }
    // 'ALL' = a personal code that works on any trip category; otherwise the
    // coupon is pinned to one category and must match the trip being booked.
    if (coupon.coupon_for !== "ALL" && coupon.coupon_for !== coupon_for) {
      return bad(res, 400, "Coupon code is not applicable for this category");
    }

    let result = null;
    await sequelize.transaction(async (t) => {
      // One coupon change per enquiry at a time: lock the enquiry row.
      const visitor = await models.trip_bookings_offline_visitor.findByPk(found.visitor.id, { transaction: t, lock: t.LOCK.UPDATE });
      // A personal carousel code works only for the phone it was sent to.
      const issued = await models.promo_issuance.findOne({ where: { code: coupon.code }, transaction: t });
      if (issued && issued.phone && normPhone(issued.phone) !== normPhone(visitor.phone_number)) {
        result = { code: 400, message: "This code belongs to another mobile number" };
        return;
      }
      // Same visitor re-applying the same code is NOT a new redemption: no usage
      // slot is burned and the usage limit does not apply to them.
      const sameCode = Number(visitor.coupon_id) === Number(coupon.id);
      if (!sameCode) {
        // Usage cap, taken atomically so two customers cannot both get the last slot.
        const [taken] = await sequelize.query(
          "UPDATE coupon_code SET used_count = COALESCE(used_count, 0) + 1 WHERE id = ? AND (usage_limit IS NULL OR COALESCE(used_count, 0) < usage_limit)",
          { replacements: [coupon.id], transaction: t }
        );
        if (!taken || !taken.affectedRows) {
          result = { code: 400, message: "This coupon has reached its usage limit" };
          return;
        }
        // Switching codes gives the previous one its slot back.
        if (visitor.coupon_id) {
          await sequelize.query(
            "UPDATE coupon_code SET used_count = used_count - 1 WHERE id = ? AND used_count > 0",
            { replacements: [visitor.coupon_id], transaction: t }
          );
        }
      }
      // The discount is worked out on this server's own total for the chosen cab
      // (the same headline the order is priced on). A mirrored enquiry priced
      // elsewhere uses the total this server holds for it, never the browser's.
      const q = quotedHeadline(visitor);
      const held = (Number(visitor.grand_total) || 0) + (visitor.coupon_id ? Number(visitor.coupon_discount) || 0 : 0);
      const rawTotal = q ? q.headline : Math.max(0, held);
      const discountAmt = couponDiscount(coupon, rawTotal);
      const grand_total_new = Math.max(0, rawTotal - discountAmt);
      await visitor.update({
        grand_total: grand_total_new,
        coupon_code: coupon.code, // canonical, not as typed
        coupon_discount: discountAmt,
        coupon_id: coupon.id,
        updated_at: new Date(),
      }, { transaction: t });
      result = { ok: true, discountAmt, grand_total_new, rawTotal, firstApply: !sameCode, visitorId: visitor.id };
    });
    if (!result.ok) return bad(res, result.code, result.message);

    if (result.firstApply) {
      // Close the loop on the marketing funnel: flat/citywide codes have no
      // issuance row and are skipped inside the helper.
      stampPromoRedemption({ code: coupon.code, visitorId: result.visitorId, discountAmt: result.discountAmt, grandTotal: result.rawTotal })
        .catch(() => undefined);
    }

    return ok(res, {
      message: "Coupon code is valid  & Disscount Applied", // exact production string
      discount: result.discountAmt,
      // The same rupee figure under a name that cannot be misread: the site reads a
      // bare `discount` of 100 or less as a percentage (the legacy API's flat codes),
      // which turned a ₹68 discount on a short trip into "68% off".
      discount_amount: result.discountAmt,
      grand_total_new: result.grand_total_new,
    });
  } catch (err) {
    console.error("[apply_coupon]", err);
    return bad(res, 500, "Internal server error");
  }
});

/**
 * Turn a paid enquiry into a booking the ops desk can work.
 *
 * Called from exactly two places: the mock gateway (staging) and, in live mode,
 * ONLY after Razorpay's signature has been verified. Nothing else may create a
 * PAID booking: that rule is the difference between "we took the money" and
 * "the browser told us we did".
 */
async function materialiseBooking(visitor, b, paidAmountInr, paymentRef) {
  const booking = await models.trip_bookings_offline.create({
    tenant_id: visitor.tenant_id || WEBSITE_TENANT_ID,
    order_id: "ORD" + Date.now(),
    visitor_id: visitor.id,
    trip_type: visitor.trip_type,
    is_round_trip: visitor.is_round_trip,
    first_name: b.first_name ?? visitor.first_name,
    last_name: b.last_name ?? visitor.last_name,
    email: b.email ?? visitor.email,
    phone_number: b.phone_number ?? visitor.phone_number,
    booked_date: visitor.booked_date,
    booked_time: visitor.booked_time,
    return_date: visitor.return_date,
    return_time: visitor.return_time,
    pickup_address: visitor.pickup_address,
    drop_address: visitor.drop_address,
    pickup_city: visitor.pickup_city,
    drop_city: visitor.drop_city,
    pickup_latitude: visitor.pickup_latitude,
    pickup_longitude: visitor.pickup_longitude,
    drop_latitude: visitor.drop_latitude,
    drop_longitude: visitor.drop_longitude,
    KM: visitor.KM,
    vehicle_id: visitor.vehicle_id,
    website_rental_trip_fare_ranges_data: visitor.website_rental_trip_fare_ranges_data,
    grand_total: visitor.grand_total,
    GST: b.GST ?? visitor.GST,
    GSTCalculate: b.GSTCalculate ?? visitor.GSTCalculate,
    advance_booking: b.advance_booking ?? visitor.advance_booking,
    advance_booking_amount: paidAmountInr,
    payment_amount: paidAmountInr,
    is_full_payment: b.is_full_payment ?? 0,
    payment_status: "PAID",
    coupon_id: visitor.coupon_id,
    coupon_code: visitor.coupon_code,
    coupon_discount: visitor.coupon_discount,
    source: "Website",
    status: 1, // unassigned
    is_read_admin: 0,
  });
  await models.trip_bookings_offline_payment_settlement.create({
    tenant_id: booking.tenant_id,
    trip_bookings_offline_id: booking.id,
    payment_mode: "Online",
    amount: paidAmountInr,
    paymemt_response: JSON.stringify(paymentRef),
  });
  await models.trip_bookings_offline_visitor.update(
    { payment_status: "PAID" },
    { where: { id: visitor.id } }
  );

  // Both paid paths (browser callback and the Razorpay webhook safety net) run
  // through here, so the confirmation is emitted once, from the one place a
  // booking can actually come into existence.
  const TRIP_LABEL = { 1: "Local", 2: "Rental", 3: "Outstation" };
  await notify.emit(booking.tenant_id, "fleet.booking_confirmed", {
    entity: { type: "booking", id: booking.id },
    direct: {
      customer: {
        name: `${booking.first_name || ""} ${booking.last_name || ""}`.trim(),
        phone: booking.phone_number, email: booking.email,
      },
    },
    vars: {
      customer_name: `${booking.first_name || ""} ${booking.last_name || ""}`.trim(),
      booking_id: booking.order_id, order_id: booking.order_id,
      from_city: booking.pickup_city, to_city: booking.drop_city,
      trip_type: `${TRIP_LABEL[Number(booking.trip_type)] || "Trip"}${Number(booking.is_round_trip) ? " Round Trip" : ""}`,
      travel_date: booking.booked_date, pickup_time: (booking.booked_time || "").slice(0, 5),
      pickup_address: booking.pickup_address,
      vehicle_type: (await vehicleLabel(booking.vehicle_id)) || "",
      grand_total: inr(booking.grand_total),
      amount_paid: inr(booking.payment_amount),
      balance_due: inr((booking.grand_total || 0) - (booking.payment_amount || 0)),
    },
  });
  // Rider journey (RP3): if the payer is a registered rider, they also get the
  // portal-aware confirmation, and the booking is linked to their account.
  await require("../services/rider-notify").journey("rider.booking_confirmed", booking, {
    trip_type: `${TRIP_LABEL[Number(booking.trip_type)] || "Trip"}${Number(booking.is_round_trip) ? " · Round trip" : ""}`,
    travel_date: booking.booked_date, pickup_time: (booking.booked_time || "").slice(0, 5) || "as agreed",
    pickup_address: booking.pickup_address, drop_address: booking.drop_address || "-",
    grand_total: inr(booking.grand_total), gst_amount: inr(booking.GSTCalculate || 0),
    amount_paid: inr(booking.payment_amount),
    balance_due: inr(Math.max(0, (booking.grand_total || 0) - (booking.payment_amount || 0))),
  });
  return booking;
}

const inr = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
async function vehicleLabel(id) {
  if (!id) return null;
  const v = await models.vehicle_types.findByPk(id);
  return v?.name || v?.vehicle_type || null;
}

/**
 * Live checkout callback: the ONLY route that may mint a paid booking in live
 * mode, and only after the HMAC matches. The browser is not trusted.
 * Idempotent: a refresh or a duplicate callback returns the existing booking
 * rather than creating a second one against the same payment.
 */
router.post("/verify_payment", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.visitorEntryId) return bad(res, 400, "visitorEntryId is required");

    const visitor = await models.trip_bookings_offline_visitor.findByPk(b.visitorEntryId);
    if (!visitor) return bad(res, 404, "Enquiry not found");
    // the keys of the company this enquiry belongs to (its own, or the server's for the website company)
    const creds = await paymentSettings.credsFor(visitor.tenant_id || WEBSITE_TENANT_ID);
    if (!creds) return bad(res, 400, "Online payment is not set up for this company");

    // the order must be the one WE created for this enquiry
    if (!visitor.razorpay_order_id || visitor.razorpay_order_id !== b.razorpay_order_id) {
      return bad(res, 400, "Order does not belong to this enquiry");
    }
    if (!rzp.verifySignature(b, creds)) {
      console.error("[verify_payment] signature mismatch for enquiry", visitor.id);
      return bad(res, 400, "Payment could not be verified");
    }

    // Record what Razorpay actually took, never what the browser says it paid.
    // If Razorpay cannot be reached, fall back to the amount WE put on the order
    // in /createOrder; the webhook later carries Razorpay's own figure too.
    let paise;
    try {
      const p = await rzp.getPayment(b.razorpay_payment_id, creds);
      if (p.order_id !== visitor.razorpay_order_id) return bad(res, 400, "Payment does not belong to this order");
      if (!["captured", "authorized"].includes(p.status)) return bad(res, 400, "Payment is not complete yet");
      paise = Number(p.amount);
    } catch (e) {
      console.error("[verify_payment] could not read the payment from Razorpay:", e.message);
      paise = Number(visitor.advance_booking_amount);
    }
    const paid = (paise || 0) / 100;
    const result = await withVisitorLock(visitor.id, async () => {
      const existing = await models.trip_bookings_offline.findOne({
        where: { visitor_id: visitor.id }, order: [["id", "DESC"]],
      });
      if (existing) return { message: "Already confirmed", booking_id: existing.order_id };
      const booking = await materialiseBooking(visitor, b, paid, {
        gateway: "razorpay",
        razorpay_order_id: b.razorpay_order_id,
        razorpay_payment_id: b.razorpay_payment_id,
        verified_at: new Date().toISOString(),
      });
      return { message: "Payment verified", booking_id: booking.order_id };
    });
    return ok(res, result);
  } catch (err) {
    console.error("[verify_payment]", err.message);
    return bad(res, err.statusCode || 500, err.statusCode ? err.message : "Internal server error");
  }
});

/**
 * Razorpay webhook: the safety net.
 *
 * `verify_payment` only fires if the customer's browser comes back from
 * checkout. Plenty don't: they close the tab, lose signal, or the redirect
 * fails. Razorpay still took the money, so without this the payment is real and
 * the booking never exists: the worst failure this system can have.
 *
 * Always answers 200 once the signature checks out, even if the work fails:
 * a non-200 makes Razorpay retry, and retries against a bug are just noise.
 * Configure at Razorpay › Webhooks with event `payment.captured`.
 */
// The website company's webhook keeps its original address; every other
// company's address names it (/razorpay_webhook/<slug>), so a company with its
// own database is answered from that database and one on the shared database
// by its tenant id. Each is checked with that company's own webhook secret.
router.post("/razorpay_webhook", (req, res) => razorpayWebhook(req, res, req.tenant?.id || WEBSITE_TENANT_ID));
router.post("/razorpay_webhook/:company", async (req, res) => {
  const slug = String(req.params.company || "").toLowerCase().slice(0, 40);
  try {
    if (process.env.TENANCY_ROUTING === "on") {
      const { Tenant } = require("../services/tenancy/control");
      const { dbForTenant } = require("../services/tenancy/router");
      const { runWith } = require("../services/tenancy/context");
      const own = await Tenant.findOne({ where: { slug, status: "active" } });
      if (own) {
        const db = dbForTenant(own);
        return runWith({ sequelize: db.sequelize, models: db.models, tenant: own }, () => razorpayWebhook(req, res, own.id));
      }
    }
    const shared = await models.tenants.findOne({ where: { slug }, attributes: ["id"] });
    if (!shared) return res.status(404).json({ ok: false });
    return razorpayWebhook(req, res, shared.id);
  } catch (err) {
    console.error("[razorpay_webhook] company lookup failed:", err.message);
    return res.status(500).json({ ok: false });
  }
});

async function razorpayWebhook(req, res, tenantId) {
  const secrets = await paymentSettings.webhookSecrets(tenantId).catch(() => []);
  if (!rzp.verifyWebhook(req.rawBody, req.get("x-razorpay-signature"), secrets)) {
    console.error("[razorpay_webhook] bad signature: ignored");
    paymentSettings.noteWebhook(tenantId, false);
    return res.status(400).json({ ok: false });
  }
  res.status(200).json({ ok: true }); // acknowledge first, then do the work
  paymentSettings.noteWebhook(tenantId, true, req.body?.event);

  try {
    const event = req.body?.event;
    const pay = req.body?.payload?.payment?.entity;
    if (event !== "payment.captured" || !pay?.order_id) return;

    const visitor = await models.trip_bookings_offline_visitor.findOne({
      where: { razorpay_order_id: pay.order_id },
    });
    if (!visitor) return console.error("[razorpay_webhook] no enquiry for order", pay.order_id);

    const booking = await withVisitorLock(visitor.id, async () => {
      const existing = await models.trip_bookings_offline.findOne({ where: { visitor_id: visitor.id } });
      if (existing) return null; // the browser already came back: nothing to do
      return materialiseBooking(visitor, {}, (Number(pay.amount) || 0) / 100, {
        gateway: "razorpay", via: "webhook",
        razorpay_order_id: pay.order_id, razorpay_payment_id: pay.id,
        verified_at: new Date().toISOString(),
      });
    });
    if (booking) console.log("[razorpay_webhook] booking created from webhook:", booking.order_id);
  } catch (err) {
    console.error("[razorpay_webhook]", err.message);
  }
}

/**
 * QA-2026-11 P0-10: the mock checkout (RAZORPAY_ALLOW_MOCK=1 only). Same booking
 * shape as before (LIVE-FLOW PARITY: production copies the visitor into
 * trip_bookings_offline with order_id ORD<time> and payment_status PAID), but:
 * inside withVisitorLock, idempotent per enquiry (a replay returns the booking
 * already made), and the amount is this server's quote for the enquiry.
 */
async function mockOrder(req, res, b, visitorId) {
  const result = await withVisitorLock(visitorId, async () => {
    const visitor = await models.trip_bookings_offline_visitor.findByPk(visitorId);
    if (!visitor) return { code: 404, message: "Enquiry not found" };
    const existing = await models.trip_bookings_offline.findOne({ where: { visitor_id: visitor.id }, order: [["id", "DESC"]] });
    if (existing) {
      return { order_id: visitor.razorpay_order_id || null, booking_id: existing.order_id, paise: Math.round((Number(existing.payment_amount) || 0) * 100), replay: true };
    }
    const q = quotedHeadline(visitor);
    if (!q) return { code: 409, message: "We could not confirm this fare online. Our team will call you to confirm your booking." };
    const full = Number(b.is_full_payment) === 1;
    const coupon = visitor.coupon_id ? await models.coupon_code.findByPk(visitor.coupon_id) : null;
    const offer = coupon ? couponDiscount(coupon, q.headline) : 0;
    const paidAmount = payableFor(q, offer, full); // whole rupees, server side
    if (!(paidAmount > 0)) return { code: 400, message: "Nothing to pay for this booking." };
    const order_id = "order_LOCAL" + nanoid(10);
    await models.trip_bookings_offline_visitor.update(
      {
        first_name: b.first_name ?? visitor.first_name, last_name: b.last_name ?? visitor.last_name,
        email: b.email ?? visitor.email, phone_number: b.phone_number ?? visitor.phone_number,
        payment_amount: paidAmount, advance_booking: full ? 0 : q.pct, advance_booking_amount: paidAmount * 100,
        is_full_payment: full ? 1 : 0, razorpay_order_id: order_id, payment_status: "PENDING", updated_at: new Date(),
      },
      { where: { id: visitor.id } }
    );
    const booking = await models.trip_bookings_offline.create({
      tenant_id: visitor.tenant_id || WEBSITE_TENANT_ID,
      order_id: "ORD" + Date.now(),
      visitor_id: visitor.id,
      trip_type: visitor.trip_type,
      is_round_trip: visitor.is_round_trip,
      first_name: b.first_name ?? visitor.first_name,
      last_name: b.last_name ?? visitor.last_name,
      email: b.email ?? visitor.email,
      phone_number: b.phone_number ?? visitor.phone_number,
      booked_date: visitor.booked_date,
      booked_time: visitor.booked_time,
      return_date: visitor.return_date,
      pickup_address: visitor.pickup_address,
      drop_address: visitor.drop_address,
      pickup_city: visitor.pickup_city,
      drop_city: visitor.drop_city,
      pickup_latitude: visitor.pickup_latitude,
      pickup_longitude: visitor.pickup_longitude,
      drop_latitude: visitor.drop_latitude,
      drop_longitude: visitor.drop_longitude,
      KM: visitor.KM,
      vehicle_id: visitor.vehicle_id,
      website_rental_trip_fare_ranges_data: visitor.website_rental_trip_fare_ranges_data,
      grand_total: Math.max(0, q.headline - offer),
      GST: q.card.gst_percentage == null ? visitor.GST : Number(q.card.gst_percentage),
      GSTCalculate: Number(q.card.gst) || 0,
      advance_booking: full ? 0 : q.pct,
      advance_booking_amount: paidAmount,
      payment_amount: paidAmount,
      is_full_payment: full ? 1 : 0,
      payment_status: "PAID",
      coupon_id: visitor.coupon_id,
      coupon_code: visitor.coupon_code,
      coupon_discount: offer || visitor.coupon_discount,
      source: "Website",
      status: 1, // unassigned
      is_read_admin: 0,
    });
    await models.trip_bookings_offline_payment_settlement.create({
      tenant_id: booking.tenant_id,
      trip_bookings_offline_id: booking.id,
      payment_mode: "Online",
      amount: paidAmount,
      paymemt_response: JSON.stringify({ mock: true, order_id }),
    });
    await models.trip_bookings_offline_visitor.update({ payment_status: "PAID" }, { where: { id: visitor.id } });
    return { order_id, booking_id: booking.order_id, paise: paidAmount * 100 };
  });
  if (result.code) return bad(res, result.code, result.message);
  return res.status(200).send({
    success: true,
    msg: result.replay ? "Already confirmed" : "Order Created",
    order_id: result.order_id,
    booking_id: result.booking_id, // the ORD… reference the admin's Trip Bookings screen shows
    amount: result.paise,
    key_id: "rzp_test_LOCALMOCK",
    product_name: b.name,
    description: "Pulpit Cab Booking (LOCAL MOCK)",
    contact: b.phone_number,
    name: `${b.first_name || ""} ${b.last_name || ""}`.trim(),
    email: b.email,
  });
}

router.post("/createOrder", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.visitorEntryId) return bad(res, 400, "visitorEntryId is required");

    // Charge with the keys of the company this enquiry belongs to: its own from
    // the console, or the server's for the website company. No keys = no online
    // payment for that company.
    const found = await funnelEnquiry(req, b.visitorEntryId, null, { attributes: ["id", "tenant_id", "web_trip_unique_id"] });
    if (!found) return bad(res, 404, "Enquiry not found");
    const enquiry = found.visitor;
    const creds = await paymentSettings.credsFor(enquiry.tenant_id || WEBSITE_TENANT_ID);
    const online = !!creds;

    // QA-2026-11 P0-10: the mock path below marks bookings PAID with no money
    // taken. It FAILS CLOSED: refused on every server unless RAZORPAY_ALLOW_MOCK=1
    // is set explicitly (local and staging only), whatever NODE_ENV says.
    if (!online && process.env.RAZORPAY_ALLOW_MOCK !== "1") {
      return bad(res, 503, "Online payment is not available right now. Please call us to confirm your booking.");
    }

    // ── the amount, decided here ─────────────────────────────────────────
    // In live mode the browser's figure is only accepted inside the range this
    // server's own quote allows: from the price with the recorded coupon to the
    // price without it (a customer who drops a coupon pays more, never less).
    let chargePaise = null;
    if (online) {
      const visitor = await models.trip_bookings_offline_visitor.findByPk(b.visitorEntryId);
      if (!visitor) return bad(res, 404, "Enquiry not found");
      const q = quotedHeadline(visitor);
      if (!q) {
        return bad(res, 409, "We could not confirm this fare online. Our team will call you to confirm your booking.");
      }
      const full = Number(b.is_full_payment) === 1;
      // the coupon is re-priced on the cab chosen NOW, in case the customer
      // went back and picked another cab after applying it
      const coupon = visitor.coupon_id ? await models.coupon_code.findByPk(visitor.coupon_id) : null;
      const offer = coupon ? couponDiscount(coupon, q.headline) : 0;
      const lowest = payableFor(q, offer, full) * 100;
      // A site build that still includes the driver allowance in a round
      // trip's headline asks for more; accepting more is never a risk, and the
      // booking records exactly what Razorpay took.
      const withAllowance = { ...q, headline: Math.trunc(Number(q.card.total) || 0) };
      const highest = Math.max(payableFor(q, 0, full), payableFor(withAllowance, 0, full)) * 100;
      const asked = Math.round(Number(b.advance_booking_amount) || 0);
      if (!(highest > 0)) return bad(res, 400, "Nothing to pay for this booking.");
      if (asked < lowest - 100 || asked > highest + 100) {
        console.error(`[createOrder] amount ${asked} outside ${lowest}..${highest} paise for enquiry ${visitor.id}`);
        return bad(res, 409, "The price was updated. Please refresh the page and try again.");
      }
      chargePaise = Math.min(Math.max(asked, lowest), highest);
    }

    // ── MOCK (local / staging with RAZORPAY_ALLOW_MOCK=1) ────────────────
    // QA-2026-11 P0-10: one booking per enquiry (same named lock as the paid
    // paths), priced from this server's own quote, never from the browser.
    if (!online) return mockOrder(req, res, b, enquiry.id);

    await models.trip_bookings_offline_visitor.update(
      {
        first_name: b.first_name,
        last_name: b.last_name,
        email: b.email,
        phone_number: b.phone_number,
        // QA-2026-11: the amounts are the server's figure, not the browser's
        payment_amount: chargePaise / 100,
        advance_booking: b.advance_booking,
        advance_booking_amount: chargePaise,
        GST: b.GST,
        GSTCalculate: b.GSTCalculate,
        payment_status: "PENDING",
        is_full_payment: b.is_full_payment,
        updated_at: new Date(),
      },
      { where: { id: enquiry.id } }
    );

    // ── LIVE ──────────────────────────────────────────────────────────────
    // Create a real Razorpay order and stop. The booking is NOT created here
    // and nothing is marked PAID, because at this point no money has moved:
    // the customer has not even seen the checkout yet. Only /verify_payment,
    // which checks Razorpay's signature, may turn this into a booking.
    if (online) {
      const order = await rzp.createOrder({
        amount: chargePaise,
        receipt: `visitor-${b.visitorEntryId}`,
        notes: { visitorEntryId: String(b.visitorEntryId), phone: String(b.phone_number || "") },
      }, creds);
      await models.trip_bookings_offline_visitor.update(
        { razorpay_order_id: order.id, advance_booking_amount: order.amount },
        { where: { id: b.visitorEntryId } }
      );
      return res.status(200).send({
        success: true,
        msg: "Order Created",
        order_id: order.id,
        booking_id: null, // no booking until payment is verified
        amount: order.amount,
        key_id: creds.keyId, // public key only: the secret never leaves the server
        product_name: b.name,
        description: "Pulpit Cab Booking",
        contact: b.phone_number,
        name: `${b.first_name || ""} ${b.last_name || ""}`.trim(),
        email: b.email,
      });
    }

    return bad(res, 503, "Online payment is not available right now. Please call us to confirm your booking.");
  } catch (err) {
    console.error("[createOrder]", err);
    return bad(res, err.statusCode || 500, err.statusCode ? err.message : "Internal server error");
  }
});

router.get("/get_customer_faqs", async (_req, res) => {
  const faqs = await models.faqs_website.findAll({
    where: { status: 1 },
    order: [["position", "ASC"]],
  });
  return ok(res, { message: "FAQs fetched successfully", data: faqs });
});

// Content endpoints the website calls on page load. Minimal but non-breaking:
// real CMS content lives in production; locally we return empty-but-valid shapes.
router.post("/get_home_screen_details", (_req, res) =>
  ok(res, { message: "success", data: { total_rides: "10000+", total_cities: "450+", rating: "4.9" } })
);
router.post("/get_city_details", (_req, res) => ok(res, { message: "success", data: null }));
router.post("/get_blogs", (_req, res) => ok(res, { message: "success", data: [] }));
router.post("/get_cabs_json", (_req, res) => ok(res, { message: "success", data: [] }));
router.post("/get_city_pages", (_req, res) => ok(res, { message: "success", data: [] }));

router.post("/subscribe_newsletter", async (req, res) => {
  const email = String(req.body?.email || "").trim();
  if (!email) return bad(res, 400, "Email is required");
  await models.newsletter_subscribers.create({ email });
  return ok(res, { message: "Subscribed successfully" });
});

// QA-2026-11 P2 (WF17/WF18, T28/T29): the two public lead forms need a name and
// a real 10-digit mobile, are limited per connection, and the same mobile sent
// again within 24 hours returns the lead already taken instead of a new row.
const LEAD_DEDUPE_MS = 24 * 3600 * 1000;
const leadLimit = limited("lead_form", Number(process.env.WEBSITE_LEAD_LIMIT || 10), 10 * 60 * 1000);
const textOf = (...vals) => {
  for (const v of vals) if (typeof v === "string" && v.trim()) return v.trim();
  return null;
};
function leadPhone(raw) {
  if (raw == null || raw === "" || typeof raw === "object") return { error: "Enter a 10-digit mobile number" };
  const r = normalisePhone(raw);
  if (!r.ok || !r.value) return { error: r.message || "Enter a 10-digit mobile number" };
  return { value: r.value };
}

router.post("/add_partner", leadLimit, async (req, res) => {
  const b = req.body || {};
  const name = textOf(b.name, b.full_name);
  if (!name) return bad(res, 400, "Enter your name");
  const p = leadPhone(b.phone_number ?? b.mobile ?? b.mobile_number);
  if (p.error) return bad(res, 400, p.error);
  const recent = await models.partner_leads.findOne({
    where: { phone_number: { [Op.like]: `%${p.value}` }, created_at: { [Op.gte]: new Date(Date.now() - LEAD_DEDUPE_MS) } },
    order: [["id", "DESC"]],
  });
  if (recent) return ok(res, { message: "Partner added successfully", partner_id: recent.id, duplicate: true });
  const lead = await models.partner_leads.create({
    name: name.slice(0, 120),
    phone_number: p.value,
    email: b.email || null,
    city: b.city || null,
    state: b.state || null,
    partner_type: b.partner_type || b.type || null,
    payload_json: b,
  });
  // partner_id lets the website carry the lead into the full onboarding wizard.
  return ok(res, { message: "Partner added successfully", partner_id: lead.id });
});

/**
 * A website corporate enquiry also opens a lead in the Corporate workspace
 * (2026-11-09), so it is worked through Leads, Quotation and Convert instead of
 * sitting only in the general enquiry queue. The same mobile asking again within
 * 30 days adds a note to its open lead rather than a duplicate lead.
 */
async function openCorporateLead({ company, contact, phone, email, services, note, visitorId, campaign, tenantId }) {
  const tenant_id = tenantId || WEBSITE_TENANT_ID;
  const digits = String(phone || "").replace(/\D/g, "").slice(-10);
  const what = `pulpitcabs.com corporate form, enquiry #${visitorId}${note ? `: ${note}` : ""}`;
  if (digits.length === 10) {
    const recent = await models.crm_leads.findAll({
      where: { tenant_id, status: { [Op.notIn]: ["won", "lost"] }, created_at: { [Op.gte]: new Date(Date.now() - 30 * 864e5) } },
      attributes: ["id", "phone"], order: [["id", "DESC"]], limit: 200,
    });
    const open = recent.find((l) => String(l.phone || "").replace(/\D/g, "").slice(-10) === digits);
    if (open) {
      await models.crm_lead_activities.create({ tenant_id, lead_id: open.id, kind: "note", text: `Asked again on the ${what}`, created_by: "pulpitcabs.com" });
      return open;
    }
  }
  const count = await models.crm_leads.count({ where: { tenant_id } });
  const lead = await models.crm_leads.create({
    tenant_id,
    code: "LD-" + String(count + 1).padStart(4, "0"),
    company: String(company || contact || "Website enquiry").slice(0, 160),
    contact_name: contact ? String(contact).slice(0, 120) : null,
    phone: phone ? String(phone).slice(0, 24) : null,
    email: email ? String(email).slice(0, 160) : null,
    services: services ? String(services).split(/\s*,\s*/).filter(Boolean) : [],
    states: [],
    source: "Website",
    requirement: note,
    status: "new", stage_detail: "conversation",
  });
  await models.crm_lead_activities.create({
    tenant_id, lead_id: lead.id, kind: "note",
    text: `Lead created from the ${what}${campaign ? ` (campaign ${campaign})` : ""}`, created_by: "pulpitcabs.com",
  });
  return lead;
}

router.post("/business_inquiry", leadLimit, async (req, res) => {
  const b = req.body || {};
  // The corporate form (pulpitcabs.com LeadCaptureForm) posts the number as
  // `phone`; older/other callers use phone_number/mobile/phoneNo. Read them all
  // so the queue always shows a number to call/WhatsApp back.
  const company = textOf(b.company_name, b.company);
  const contact = textOf(b.name, b.contact_name, b.fullName, b.firstName);
  if (!contact && !company) return bad(res, 400, "Enter your name");
  const p = leadPhone(b.phone_number ?? b.mobile ?? b.phone ?? b.phoneNo);
  if (p.error) return bad(res, 400, p.error);
  const phone = p.value;
  const tenantId = funnelTenantId(req);
  const dupe = await models.trip_bookings_offline_visitor.findOne({
    where: { tenant_id: tenantId, source: "corporate", phone_number: { [Op.like]: `%${phone}` }, created_at: { [Op.gte]: new Date(Date.now() - LEAD_DEDUPE_MS) } },
    order: [["id", "DESC"]],
  });
  const email = textOf(b.email, b.companyEmail);
  const services = Array.isArray(b.services) ? b.services.filter(Boolean).join(", ") : (b.services || "");
  if (dupe) {
    // QA-2026-11: a repeat within 24h makes no second queue row, but what the
    // customer wrote this time still lands as a note on their open lead.
    try {
      const again = [company && `Company: ${company}`, services && `Services: ${services}`, b.requirements, b.message].filter(Boolean).join(" · ") || null;
      await openCorporateLead({ company, contact, phone, email, services, note: again, visitorId: dupe.id, campaign: campaignOf(b) || null, tenantId });
    } catch (e) { console.warn("[business_inquiry] repeat note not added:", e.message); }
    return ok(res, { message: "Inquiry submitted successfully", duplicate: true });
  }
  // Everything the form collected beyond name/phone/email, kept as the row note
  // so nothing is lost when a corporate lead joins the general enquiry queue.
  const note = [company && `Company: ${company}`, services && `Services: ${services}`,
    b.location && `Location: ${b.location}`, b.employeeVolume && `Employees: ${b.employeeVolume}`,
    b.requirements, b.message].filter(Boolean).join(" · ") || null;

  // Corporate/B2B leads now share the SAME follow-up queue as every other
  // website enquiry (the Visitors screen): one inbox for the desk instead of a
  // separate page. They carry no route or fare, so they are tagged
  // source=corporate (trip_type 0), and the company name rides in the pickup
  // field so it reads in the Route column.
  const [first_name, ...rest] = String(contact || company || "").trim().split(/\s+/);
  const row = await models.trip_bookings_offline_visitor.create({
    tenant_id: tenantId,
    trip_type: "0",                          // sentinel: not a trip fare-search
    first_name: first_name || company || "Corporate lead",
    last_name: rest.join(" ") || null,
    email,
    phone_number: phone || "",
    pickup_address: company || "Corporate enquiry",
    drop_address: null,
    source: "corporate",
    source_campaign: campaignOf(b) || null,
    reason: note,
    ip_address: b.ip_address || req.ip,
    status: 1,
  });

  // the Corporate workspace lead; never allowed to fail the form
  try {
    await openCorporateLead({ company, contact, phone, email, services, note, visitorId: row.id, campaign: campaignOf(b) || null, tenantId });
  } catch (e) {
    console.warn("[business_inquiry] corporate lead not opened:", e.message);
  }

  // Alert the ops desk: a corporate lead used to be saved silently. Reuse
  // fleet.enquiry_created (its ops recipients, templates and bindings already
  // exist); ops-only so the lead doesn't get a trip-shaped customer ack. Not
  // awaited: a slow WhatsApp send must never delay the form response.
  notify.emit(tenantId, "fleet.enquiry_created", {
    entity: { type: "visitor", id: row.id },
    roles: ["ops"],
    vars: {
      customer_name: contact || company || "there",
      customer_phone: phone || "not provided",
      customer_email: email || "not provided",
      from_city: "", to_city: "",
      trip_type: "Corporate enquiry",
      travel_date: "",
      vehicle_type: services || "",
      quoted_fare: "on request",
      times_used: "0",
      customer_status: company ? `Corporate lead · ${company}` : "Corporate lead",
      enquiry_id: row.id,
    },
  }).catch(() => undefined);

  return ok(res, { message: "Inquiry submitted successfully" });
});

module.exports = router;
