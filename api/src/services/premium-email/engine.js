"use strict";
/**
 * The API-driven email engine.
 *
 * Backend calls e.g. `engine.sendBookingConfirmation(bookingApiResponse)`. The
 * engine normalizes the payload, renders the right template, enforces
 * idempotency (never send the same transactional event twice), and hands the
 * finished { to, subject, html } to a pluggable transport (nodemailer, SES,
 * your existing notification engine: anything with a `send()` method).
 *
 * Nothing here talks to a specific provider, so it drops into any backend.
 */
const { normalize } = require("./normalize");
const T = require("./templates");
const { has } = require("./format");

// event key -> template
const EVENTS = {
  ENQUIRY_RECEIVED: T.enquiryReceived,
  BOOKING_CONFIRMED: T.bookingConfirmed,
  PAYMENT_PENDING: T.paymentPending,
  BOOKING_REMINDER: T.bookingReminder,
  DRIVER_ASSIGNED: T.driverAssigned,
  DRIVER_CHANGED: T.driverChanged,
  BOOKING_CANCELLED: T.bookingCancelled,
  BOOKING_UPDATED: T.bookingUpdated,
  TRIP_COMPLETED: T.tripCompleted,
  INVOICE: T.invoice,
  OTP_VERIFICATION: T.otpVerification,
  PAYMENT_RECEIPT: T.paymentReceipt,
  REFUND_COMPLETED: T.refundCompleted,
  DRIVER_ON_THE_WAY: T.driverOnTheWay,
  RATING_REQUEST: T.ratingRequest,
};

// Booking state -> the event to fire on entering that state (state machine).
const STATE_EVENT = {
  PAYMENT_PENDING: "PAYMENT_PENDING",
  CONFIRMED: "BOOKING_CONFIRMED",
  DRIVER_ASSIGNED: "DRIVER_ASSIGNED",
  TRIP_COMPLETED: "TRIP_COMPLETED",
  CANCELLED: "BOOKING_CANCELLED",
  EXPIRED: "BOOKING_REMINDER",
};

/** Render only (no send): used by the preview page and for testing. */
function render(eventKey, rawBooking) {
  const tpl = EVENTS[eventKey];
  if (!tpl) throw new Error(`Unknown email event: ${eventKey}`);
  const bk = normalize(rawBooking);
  return { subject: tpl.subject(bk), preheader: tpl.preheader, html: tpl.render(bk), event: eventKey, booking: bk };
}

/**
 * Create an engine bound to a transport (+ optional idempotency store).
 *   transport.send({ to, subject, html, event, bookingId }) -> Promise<{messageId}>
 *   store.wasSent(bookingId, event) -> Promise<bool>   (optional)
 *   store.record({ bookingId, event, recipient, messageId, status }) -> Promise (optional)
 */
function createEngine({ transport, store } = {}) {
  if (!transport || typeof transport.send !== "function") {
    throw new Error("createEngine requires a transport with a send({to,subject,html}) method");
  }

  async function fire(eventKey, rawBooking, opts = {}) {
    const r = render(eventKey, rawBooking);
    const to = opts.to || r.booking.customerEmail;
    if (!has(to)) return { skipped: true, reason: "no recipient email" };

    // idempotency: never send the same transactional event twice for a booking
    const bookingId = r.booking.bookingId || r.booking.bookingReference;
    if (store && !opts.force && bookingId && (await store.wasSent(bookingId, eventKey))) {
      return { skipped: true, reason: "already sent", event: eventKey, bookingId };
    }

    let res;
    try {
      res = await transport.send({ to, subject: r.subject, html: r.html, event: eventKey, bookingId });
    } catch (err) {
      if (store) await store.record({ bookingId, event: eventKey, recipient: to, status: "failed", error: String(err.message || err) });
      throw err;
    }
    if (store) await store.record({ bookingId, event: eventKey, recipient: to, messageId: res && res.messageId, status: "sent" });
    return { sent: true, event: eventKey, to, subject: r.subject, messageId: res && res.messageId };
  }

  // named, backend-friendly send functions
  const api = {
    render,
    fire,
    sendBookingConfirmation: (b, o) => fire("BOOKING_CONFIRMED", b, o),
    sendPaymentPending: (b, o) => fire("PAYMENT_PENDING", b, o),
    sendBookingReminder: (b, o) => fire("BOOKING_REMINDER", b, o),
    sendDriverAssigned: (b, o) => fire("DRIVER_ASSIGNED", b, o),
    sendDriverChanged: (b, o) => fire("DRIVER_CHANGED", b, o),
    sendBookingCancelled: (b, o) => fire("BOOKING_CANCELLED", b, o),
    sendBookingUpdated: (b, o) => fire("BOOKING_UPDATED", b, o),
    sendTripCompleted: (b, o) => fire("TRIP_COMPLETED", b, o),
    sendInvoice: (b, o) => fire("INVOICE", b, o),
    sendOtp: (b, o) => fire("OTP_VERIFICATION", b, { force: true, ...o }), // OTP is never deduped
    sendPaymentReceipt: (b, o) => fire("PAYMENT_RECEIPT", b, o),
    sendRefundCompleted: (b, o) => fire("REFUND_COMPLETED", b, o),
    sendDriverOnTheWay: (b, o) => fire("DRIVER_ON_THE_WAY", b, o),
    sendRatingRequest: (b, o) => fire("RATING_REQUEST", b, o),
    /** Drive the whole thing off a state transition. Returns skipped if no email maps. */
    onStateChange: (state, b, o) => {
      const ev = STATE_EVENT[String(state || "").toUpperCase()];
      return ev ? fire(ev, b, o) : Promise.resolve({ skipped: true, reason: `no email for state ${state}` });
    },
  };
  return api;
}

module.exports = { render, createEngine, EVENTS: Object.keys(EVENTS), STATE_EVENT };
