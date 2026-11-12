"use strict";
/**
 * normalize(rawBooking) -> a single, safe, display-ready booking object.
 *
 * The backend hands us whatever the Booking API returns (field names vary across
 * endpoints). This is the ONE place that maps those to the canonical schema the
 * templates read, derives amounts (advance %, remaining, progress), and strips
 * anything unshowable so no template ever has to think about missing data.
 *
 * Templates read ONLY from the object this returns.
 */
const { has, firstOf } = require("./format");

const num = (v) => {
  if (!has(v)) return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[₹,\s]/g, ""));
  return Number.isNaN(n) ? null : n;
};

function normalize(raw = {}) {
  const b = raw || {};

  // ---- money (compute what the API didn't) ----
  const total = num(firstOf(b.totalFare, b.total_fare, b.bookingAmount, b.estimatedFare, b.estimated_fare));
  const estimated = num(firstOf(b.estimatedFare, b.estimated_fare, b.totalFare));
  let paid = num(firstOf(b.amountPaid, b.amount_paid, b.advanceAmount, b.advance_booking_amount));
  let pending = num(firstOf(b.amountPending, b.amount_pending, b.remainingAmount, b.balance));
  if (pending === null && total !== null && paid !== null) pending = Math.max(0, total - paid);
  if (paid === null && total !== null && pending !== null) paid = Math.max(0, total - pending);
  let advancePct = num(firstOf(b.advancePercentage, b.advance_percentage));
  if (advancePct === null && total && paid) advancePct = Math.round((paid / total) * 100);
  const progressPct = total && paid != null ? Math.max(0, Math.min(100, Math.round((paid / total) * 100))) : null;

  return {
    // identity
    bookingId: firstOf(b.bookingId, b.booking_id, b.id),
    bookingReference: firstOf(b.bookingReference, b.booking_reference, b.bookingRef, b.reference, b.bookingId),
    bookingStatus: firstOf(b.bookingStatus, b.booking_status, b.status),
    paymentStatus: firstOf(b.paymentStatus, b.payment_status),

    // customer
    customerName: firstOf(b.customerName, b.customer_name, b.name),
    customerEmail: firstOf(b.customerEmail, b.customer_email, b.email),
    customerMobile: firstOf(b.customerMobile, b.customer_mobile, b.mobile, b.phone),

    // journey
    pickupLocation: firstOf(b.pickupLocation, b.pickup_location, b.pickup, b.source, b.from),
    dropLocation: firstOf(b.dropLocation, b.drop_location, b.drop, b.destination, b.to),
    pickupDate: firstOf(b.pickupDate, b.pickup_date, b.journeyDate, b.date),
    pickupTime: firstOf(b.pickupTime, b.pickup_time, b.time),
    tripType: firstOf(b.tripType, b.trip_type),

    // vehicle
    vehicleType: firstOf(b.vehicleType, b.vehicle_type, b.cabType, b.name),
    vehicleModel: firstOf(b.vehicleModel, b.vehicle_model, b.model),
    vehicleNumber: firstOf(b.vehicleNumber, b.vehicle_number, b.vehicleNo),
    capacity: firstOf(b.capacity, b.seats, b.seating),
    ac: b.ac !== false, // default AC true unless explicitly false

    // distance
    totalKm: num(firstOf(b.totalKm, b.total_km, b.estimatedKm, b.actualKm)),
    actualKm: num(firstOf(b.actualKm, b.actual_km)),
    includedKm: num(firstOf(b.includedKm, b.included_km)),
    extraKm: num(firstOf(b.extraKm, b.extra_km)),
    extraKmRate: num(firstOf(b.extraKmRate, b.extra_km_rate)),

    // fare
    baseFare: num(firstOf(b.baseFare, b.base_fare)),
    kmRate: num(firstOf(b.kmRate, b.km_rate)),
    hourRate: num(firstOf(b.hourRate, b.hour_rate)),
    estimatedFare: estimated,
    totalFare: total,
    finalFare: num(firstOf(b.finalFare, b.final_fare, b.totalFare)),

    // payment (derived)
    amountPaid: paid,
    amountPending: pending,
    advanceAmount: num(firstOf(b.advanceAmount, b.advance_amount, b.amountPaid)),
    advancePercentage: advancePct,
    amountRequired: num(firstOf(b.amountRequired, b.amount_required, b.amountPending)),
    progressPct,

    // billing (invoice)
    invoiceNumber: firstOf(b.invoiceNumber, b.invoice_number),
    invoiceDate: firstOf(b.invoiceDate, b.invoice_date),
    otherCharges: num(b.otherCharges),
    extraKmCharges: num(b.extraKmCharges),
    subtotal: num(b.subtotal),
    cgst: num(b.cgst),
    sgst: num(b.sgst),

    // driver (only when business rules allow: caller decides to pass mobile)
    driverName: firstOf(b.driverName, b.driver_name),
    driverMobile: firstOf(b.driverMobile, b.driver_mobile),
    driverPhoto: firstOf(b.driverPhoto, b.driver_photo),
    driverRating: num(firstOf(b.driverRating, b.driver_rating)),
    driverAssignedAt: firstOf(b.driverAssignedAt, b.driver_assigned_at),

    // change / cancellation
    previousDriverName: firstOf(b.previousDriverName, b.previous_driver_name),
    cancellationReason: firstOf(b.cancellationReason, b.cancellation_reason),
    cancelledAt: firstOf(b.cancelledAt, b.cancelled_at),
    refundAmount: num(firstOf(b.refundAmount, b.refund_amount)),
    refundStatus: firstOf(b.refundStatus, b.refund_status),

    // modification (before/after)
    changes: Array.isArray(b.changes) ? b.changes : null,

    // ---- verification / receipt / refund / live-trip / rating ----
    otp: firstOf(b.otp, b.code, b.verificationCode, b.verification_code),
    otpMinutes: num(firstOf(b.otpMinutes, b.otp_minutes, b.expiryMinutes)),
    paymentMethod: firstOf(b.paymentMethod, b.payment_method),
    transactionId: firstOf(b.transactionId, b.transaction_id, b.paymentId, b.razorpay_payment_id),
    paidAt: firstOf(b.paidAt, b.paid_at, b.paymentDate),
    refundMethod: firstOf(b.refundMethod, b.refund_method),
    refundReference: firstOf(b.refundReference, b.refund_reference, b.refundId),
    refundedAt: firstOf(b.refundedAt, b.refunded_at),
    tripOtp: firstOf(b.tripOtp, b.trip_otp, b.startOtp, b.start_otp),
    eta: firstOf(b.eta, b.driverEta, b.driver_eta),

    // links: ALWAYS from the backend, never constructed here
    paymentLink: firstOf(b.paymentLink, b.payment_link),
    bookingLink: firstOf(b.bookingLink, b.booking_link),
    invoiceLink: firstOf(b.invoiceLink, b.invoice_link),
    supportLink: firstOf(b.supportLink, b.support_link),
    ratingLink: firstOf(b.ratingLink, b.rating_link, b.feedbackLink),
  };
}

module.exports = { normalize };
