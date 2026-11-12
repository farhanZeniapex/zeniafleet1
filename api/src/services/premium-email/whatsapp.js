"use strict";
/**
 * WhatsApp message templates: the SAME events as email, as short transactional
 * WhatsApp texts (the customer-facing rendered message).
 *
 * For production, each of these maps to a Meta-approved WhatsApp Business
 * template (variables {{1}}, {{2}}…). This module renders the human-readable
 * body so you can review copy + wire it to your provider (Interakt / Meta Cloud
 * API / the Zenia WhatsApp platform). Sending goes through that provider: this
 * module only builds the message + picks the recipient (customerMobile).
 */
const { normalize } = require("./normalize");
const { has, inr, prettyDate } = require("./format");
const B = require("./brand");

const hi = (bk) => (has(bk.customerName) ? `Hi ${bk.customerName}, ` : "");
const ref = (bk) => (has(bk.bookingReference) ? ` (${bk.bookingReference})` : "");
const clean = (s) => s.replace(/\n{3,}/g, "\n\n").trim();

function trip(bk) {
  const v = has(bk.vehicleType) ? `\n🚕 *${bk.vehicleType}*${has(bk.vehicleModel) ? ` · ${bk.vehicleModel}` : ""}` : "";
  const r = (has(bk.pickupLocation) || has(bk.dropLocation)) ? `\n📍 ${bk.pickupLocation || "-"} → ${bk.dropLocation || "-"}` : "";
  const w = [prettyDate(bk.pickupDate), bk.pickupTime].filter(has).join(", ");
  return v + r + (w ? `\n📅 ${w}` : "");
}
function money(bk) {
  const bits = [
    has(bk.totalFare) ? `Total ${inr(bk.totalFare)}` : null,
    has(bk.amountPaid) ? `Paid ${inr(bk.amountPaid)}` : null,
    (has(bk.amountPending) && bk.amountPending > 0) ? `Balance ${inr(bk.amountPending)}` : null,
  ].filter(Boolean);
  return bits.length ? `\n💰 ${bits.join(" · ")}` : "";
}
const cta = (label, url) => (has(url) ? `\n\n${label}: ${url}` : "");
const help = () => (has(B.company.phone) ? `\n\nNeed help? Call ${B.company.phone}` : "");

const WA = {
  OTP_VERIFICATION: (bk) => `*${has(bk.otp) ? bk.otp : "------"}* is your Pulpit Cabs verification code.${has(bk.otpMinutes) ? ` Valid for ${bk.otpMinutes} minutes.` : ""}\n\nDo not share this code with anyone.`,

  BOOKING_CONFIRMED: (bk) => `✅ *Booking Confirmed*${ref(bk)}\n\n${hi(bk)}your cab is booked with Pulpit Cabs.${trip(bk)}${money(bk)}${cta("View booking", bk.bookingLink)}${help()}`,

  PAYMENT_PENDING: (bk) => `⏳ *Complete your booking*${ref(bk)}\n\n${hi(bk)}a payment is pending to confirm your selected cab.${trip(bk)}${money(bk)}${cta(has(bk.amountPending) ? `Pay ${inr(bk.amountPending)} & confirm` : "Pay & confirm", bk.paymentLink)}`,

  BOOKING_REMINDER: (bk) => `🔔 *Booking not completed*${ref(bk)}\n\n${hi(bk)}you selected a cab but the booking isn't confirmed yet.${trip(bk)}${cta("Complete booking", bk.paymentLink)}`,

  PAYMENT_RECEIPT: (bk) => `✅ *Payment received*${ref(bk)}\n\n${hi(bk)}we've received ${has(bk.amountPaid) ? `*${inr(bk.amountPaid)}*` : "your payment"}.${has(bk.transactionId) ? `\n🧾 Txn: ${bk.transactionId}` : ""}${(has(bk.amountPending) && bk.amountPending > 0) ? `\n💰 Balance ${inr(bk.amountPending)}` : ""}${cta("View booking", bk.bookingLink)}`,

  DRIVER_ASSIGNED: (bk) => `🚗 *Driver Assigned*${ref(bk)}\n\n${hi(bk)}your driver is assigned.${has(bk.driverName) ? `\n👤 ${bk.driverName}${has(bk.driverRating) ? ` ⭐${bk.driverRating}` : ""}` : ""}${has(bk.vehicleNumber) ? `\n🚘 ${bk.vehicleModel || bk.vehicleType || "Cab"} · ${bk.vehicleNumber}` : ""}${has(bk.driverMobile) ? `\n📞 ${bk.driverMobile}` : ""}${cta("View booking", bk.bookingLink)}`,

  DRIVER_ON_THE_WAY: (bk) => `🚕 *Driver on the way*${ref(bk)}\n\n${hi(bk)}your driver is heading to your pickup${has(bk.eta) ? ` (~${bk.eta} away)` : ""}.${has(bk.driverName) ? `\n👤 ${bk.driverName}${has(bk.driverMobile) ? ` · 📞 ${bk.driverMobile}` : ""}` : ""}${has(bk.vehicleNumber) ? `\n🚘 ${bk.vehicleNumber}` : ""}${has(bk.tripOtp) ? `\n🔐 Start OTP: *${bk.tripOtp}*` : ""}`,

  DRIVER_CHANGED: (bk) => `🔄 *Driver Updated*${ref(bk)}\n\n${hi(bk)}your driver has changed.${has(bk.driverName) ? `\n👤 New driver: ${bk.driverName}${has(bk.driverMobile) ? ` · 📞 ${bk.driverMobile}` : ""}` : ""}${has(bk.vehicleNumber) ? `\n🚘 ${bk.vehicleNumber}` : ""}${cta("View booking", bk.bookingLink)}`,

  TRIP_COMPLETED: (bk) => `✅ *Trip Completed*${ref(bk)}\n\n${hi(bk)}thank you for riding with Pulpit Cabs.${has(bk.actualKm) ? `\n🛣️ ${bk.actualKm} KM` : ""}${has(bk.finalFare || bk.totalFare) ? `\n💰 Fare ${inr(bk.finalFare || bk.totalFare)}` : ""}${cta("View trip", bk.bookingLink)}`,

  RATING_REQUEST: (bk) => `⭐ *How was your trip?*\n\n${hi(bk)}we'd love your feedback on your recent Pulpit Cabs ride.${cta("Rate your trip", bk.ratingLink || bk.bookingLink)}`,

  INVOICE: (bk) => `🧾 *Invoice ready*${ref(bk)}\n\n${hi(bk)}your invoice${has(bk.invoiceNumber) ? ` ${bk.invoiceNumber}` : ""} is ready.${has(bk.totalFare) ? `\n💰 Total ${inr(bk.totalFare)}` : ""}${cta("Download invoice", bk.invoiceLink || bk.bookingLink)}`,

  BOOKING_UPDATED: (bk) => `🔄 *Booking Updated*${ref(bk)}\n\n${hi(bk)}your booking details have changed.${Array.isArray(bk.changes) ? "\n" + bk.changes.map((c) => `• ${c.label}: ${c.from} → ${c.to}`).join("\n") : ""}${cta("View booking", bk.bookingLink)}`,

  BOOKING_CANCELLED: (bk) => `❌ *Booking Cancelled*${ref(bk)}\n\n${hi(bk)}your booking has been cancelled.${has(bk.refundAmount) ? `\n💰 Refund ${inr(bk.refundAmount)}${has(bk.refundStatus) ? ` (${bk.refundStatus})` : ""}` : ""}${cta("View booking", bk.bookingLink)}`,

  REFUND_COMPLETED: (bk) => `✅ *Refund Completed*${ref(bk)}\n\n${hi(bk)}your refund of ${has(bk.refundAmount) ? `*${inr(bk.refundAmount)}*` : "your amount"} has been processed. It may take a few days to reflect.${cta("View booking", bk.bookingLink)}`,
};

/** Render the WhatsApp message text for an event. */
function renderWhatsapp(eventKey, rawBooking) {
  const fn = WA[eventKey];
  if (!fn) throw new Error(`No WhatsApp template for ${eventKey}`);
  const bk = normalize(rawBooking);
  return { text: clean(fn(bk)), to: bk.customerMobile, event: eventKey };
}

module.exports = { renderWhatsapp, WA_EVENTS: Object.keys(WA) };
