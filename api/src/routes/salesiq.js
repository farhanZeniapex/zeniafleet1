"use strict";
/**
 * SalesIQ bot bridge.
 *
 * The website chat bot (Zoho SalesIQ Zobot) calls these three endpoints from a
 * server-side SalesIQ Scripting `invokeurl`, so the bot can:
 *   · /quote        give a REAL fare from the same engine the website uses
 *   · /enquiry      capture the lead (a visitor row, source "salesiq") and fire
 *                   the notification engine, so the premium email/WhatsApp follow
 *                   up runs exactly like a web enquiry
 *   · /trip-status  answer "where is my cab" from the live booking
 *
 * Auth is a shared secret only the bot knows (SALESIQ_BOT_TOKEN). Everything here
 * is read-only or lead-capture: no money moves, no PII is dumped. If the token
 * is unset the bridge stays closed (503), so it can never be called by accident.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models } = require("../db");
const { outstationFare, localFare, rentalFare } = require("../services/fare");
const notify = require("../services/notify");
const { WEBSITE_TENANT_ID } = require("../services/website-tenant");

const ok = (res, extra) => res.status(200).json({ ok: true, ...extra });
const bad = (res, code, message) => res.status(code).json({ ok: false, message });

const TRIP_LABEL = { 1: "Local", 2: "Rental", 3: "Outstation" };
const TRIP_CODE = { local: 1, rental: 2, outstation: 3, oneway: 3, "one way": 3, "one-way": 3 };
const inr0 = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");
const last10 = (v) => String(v || "").replace(/\D/g, "").slice(-10);
// The bot sends trip_type as a label ("Outstation"); the website sends the code.
// Accept either.
const tripNum = (t) => {
  const n = Number(t);
  if (n === 1 || n === 2 || n === 3) return n;
  return TRIP_CODE[String(t || "").trim().toLowerCase()] || null;
};
// The SalesIQ webhook may deliver fields as a JSON body OR as query params
// depending on how the card is configured; read both so either works.
const paramsOf = (req) => ({ ...(req.query || {}), ...(req.body || {}) });

// A shared secret only the SalesIQ webhook knows. No token set => bridge closed.
router.use((req, res, next) => {
  const want = process.env.SALESIQ_BOT_TOKEN;
  if (!want) return bad(res, 503, "SalesIQ bridge is not configured yet.");
  const got = req.get("x-salesiq-token") || (req.query && req.query.token) || (req.body && req.body.token);
  if (got !== want) return bad(res, 401, "Invalid bridge token.");
  next();
});

/** One fare card -> a compact option the bot can read out. */
const optionOf = (c) => ({
  vehicle: c.vehicle_type || c.name || "Cab",
  fare: Math.round(Number(c.total ?? c.grand_total) || 0),
  fare_text: inr0(c.total ?? c.grand_total),
});

/* ------------------------------------------------------------------ quote */
router.post("/quote", async (req, res) => {
  try {
    const b = paramsOf(req);
    const trip_type = tripNum(b.trip_type);
    let fare;
    const fareInput = { ...b, tenant_id: Number(b.tenant_id) || WEBSITE_TENANT_ID };
    if (trip_type === 3) fare = await outstationFare(fareInput);
    else if (trip_type === 2) fare = await rentalFare(parseInt(b.package_type_in_hours, 10) || 8, fareInput);
    else if (trip_type === 1) fare = await localFare(fareInput);
    else return bad(res, 400, "trip_type must be 1 (Local), 2 (Rental) or 3 (Outstation).");

    const options = (fare.cards || []).map(optionOf).filter((o) => o.fare > 0);
    const cheapest = options.reduce((m, o) => (!m || o.fare < m.fare ? o : m), null);
    return ok(res, {
      quotable: true,
      trip_type: TRIP_LABEL[trip_type],
      distance_km: fare.distance || null,
      options,
      cheapest,
      summary: cheapest
        ? `${b.pickup_city || b.pickup || "Pickup"} to ${b.drop_city || b.drop || "Drop"}: fares from ${cheapest.fare_text}, ${options.length} vehicle option${options.length > 1 ? "s" : ""}.`
        : "Fare options are ready.",
    });
  } catch (err) {
    // Outstation needs a resolvable distance. Without coordinates or a server-side
    // maps key an arbitrary city pair cannot be measured: say so honestly so the
    // bot still captures the lead and promises a callback instead of erroring.
    if (/coordinates are required|distance/i.test(err.message || "")) {
      return ok(res, {
        quotable: false, reason: "distance_unavailable",
        message: "I could not auto-price this exact route. Leave your number and our team will confirm the best fare within minutes.",
      });
    }
    console.error("[salesiq/quote]", err.message);
    return bad(res, err.statusCode || 500, err.statusCode ? err.message : "Could not calculate the fare.");
  }
});

/* ---------------------------------------------------------------- enquiry */
// Capture the lead exactly like a website enquiry: a visitor row + the same
// notification event, so the premium email / WhatsApp follow-up fires for free.
router.post("/enquiry", async (req, res) => {
  try {
    const b = paramsOf(req);
    const trip_type = tripNum(b.trip_type) || 1;
    const phone = last10(b.phone || b.phone_number);
    const quoted = b.quoted_fare != null && b.quoted_fare !== "" ? Number(b.quoted_fare) : null;

    const visitor = await models.trip_bookings_offline_visitor.create({
      tenant_id: WEBSITE_TENANT_ID,
      trip_type,
      first_name: b.name || b.first_name || null,
      email: b.email || null,
      phone_number: phone,
      booked_date: b.trip_date || b.travel_date || null,
      pickup_address: b.pickup || b.pickup_city || "",
      drop_address: trip_type === 2 ? null : (b.drop || b.drop_city || null),
      pickup_city: b.pickup_city || null,
      drop_city: trip_type === 2 ? null : (b.drop_city || null),
      is_round_trip: trip_type === 3 ? (Number(b.round_trip) || 0) : 0,
      return_date: b.return_date || null,
      grand_total: quoted,
      estimate_fare: quoted,
      source: "salesiq",
      status: 1,
    });

    notify.emit(WEBSITE_TENANT_ID, "fleet.enquiry_created", {
      entity: { type: "visitor", id: visitor.id },
      direct: { customer: { name: b.name || "", phone, email: b.email || null } },
      vars: {
        customer_name: b.name || "there",
        customer_phone: phone,
        from_city: b.pickup_city || b.pickup,
        to_city: b.drop_city || b.drop,
        trip_type: `${TRIP_LABEL[trip_type] || "Trip"}${Number(b.round_trip) ? " Round Trip" : ""}`,
        travel_date: b.trip_date || b.travel_date,
        vehicle_type: b.vehicle_type || b.vehicle || "",
        quoted_fare: quoted != null ? inr0(quoted) : "",
        enquiry_id: visitor.id,
      },
    }).catch(() => undefined);

    return ok(res, { enquiry_id: visitor.id, message: "Enquiry captured. Our team will confirm shortly." });
  } catch (err) {
    console.error("[salesiq/enquiry]", err.message);
    return bad(res, 500, "Could not save the enquiry.");
  }
});

/* ------------------------------------------------------------ trip-status */
router.post("/trip-status", async (req, res) => {
  try {
    const b = paramsOf(req);
    const orderId = String(b.order_id || b.booking_id || "").trim();
    const phone = last10(b.phone);
    if (!orderId && !phone) return bad(res, 400, "order_id or phone is required.");

    const where = { tenant_id: WEBSITE_TENANT_ID };
    if (orderId) where.order_id = orderId;
    else where.phone_number = { [Op.like]: `%${phone}` };

    const bk = await models.trip_bookings_offline.findOne({
      where, include: [{ model: models.drivers }], order: [["id", "DESC"]],
    });
    if (!bk) return ok(res, { found: false, message: "No trip found for those details. Please check the booking ID." });

    const total = Number(bk.grand_total) || 0;
    const paid = Number(bk.payment_amount) || 0;
    return ok(res, {
      found: true,
      order_id: bk.order_id,
      status: bk.assign_driver_id ? "Driver assigned" : "Confirmed, driver being assigned",
      trip: `${bk.pickup_city || bk.pickup_address || ""} to ${bk.drop_city || bk.drop_address || ""}`.trim(),
      date: bk.booked_date,
      time: bk.booked_time,
      driver: bk.assign_driver_id
        ? { name: bk.driver?.name || null, phone: bk.driver?.phone_number || bk.assigned_mobile_number || null }
        : null,
      fare: total || null,
      paid,
      balance: total > paid ? total - paid : 0,
    });
  } catch (err) {
    console.error("[salesiq/trip-status]", err.message);
    return bad(res, 500, "Could not fetch the trip.");
  }
});

module.exports = router;
