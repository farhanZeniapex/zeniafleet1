"use strict";
/**
 * The nine transactional templates. Each is { subject, preheader, render } and
 * reads ONLY the normalized booking object. Visual hierarchy is always:
 *   status → journey → vehicle → payment/fare → primary action → support.
 */
const B = require("./brand");
const { has, inr, esc } = require("./format");
const c = require("./components");

const REF = (bk) => (has(bk.bookingReference) ? ` (${bk.bookingReference})` : "");
const wrap = (bk, { title, preheader, badge, badgeLabel, heading, lead, cards, primary, secondary, secure, support = true }) =>
  c.EmailLayout({
    title, preheader,
    body: [
      c.Header(bk),
      `<tr><td class="px" style="padding-top:24px">${c.StatusBadge(badge, badgeLabel)}</td></tr>`,
      c.Intro({ heading, lead }),
      c.Gap(18),
      cards.filter(Boolean).join(c.Gap(14)),
      primary || "",
      secondary || "",
      secure || "",
      support ? c.SupportSection(bk) : "",
      c.Gap(10),
      c.Footer(),
    ].join(""),
  });

const hi = (bk) => (has(bk.customerName) ? `Hi ${esc(bk.customerName)}, ` : "");

/* 1 ────────────────────────────── Booking Confirmed */
/* 0 ────────────────────────────── Enquiry received / Fare quote */
const enquiryReceived = {
  subject: (bk) => `Your ${esc(bk.pickupLocation || "cab")} → ${esc(bk.dropLocation || "trip")} quote from Pulpit Cabs`,
  preheader: "Here is your fare quote. We will call you to confirm availability.",
  render: (bk) => wrap(bk, {
    title: "Fare Quote", preheader: "Here is your fare quote. We will call you to confirm availability.",
    badge: "enquiry", heading: "Here is your fare quote",
    lead: `${hi(bk)}thanks for checking fares with Pulpit Cabs. Here are the details of your enquiry. Our team will call you shortly to confirm availability.`,
    cards: [c.JourneyCard(bk), c.VehicleCard(bk), c.FareSummary(bk, { estimated: true })],
    primary: c.PrimaryButton("Book this cab now",
      bk.paymentLink || bk.bookingLink || B.company.website),
  }),
};

const bookingConfirmed = {
  subject: (bk) => `Your Pulpit Cabs booking is confirmed${REF(bk)}`,
  preheader: "Your cab booking has been successfully confirmed.",
  render: (bk) => wrap(bk, {
    title: "Booking Confirmed", preheader: "Your cab booking has been successfully confirmed.",
    badge: "confirmed", heading: "Your cab is booked",
    lead: `${hi(bk)}your cab has been successfully booked with Pulpit Cabs. Here are your journey details.`,
    cards: [c.JourneyCard(bk), c.VehicleCard(bk), c.FareSummary(bk, { estimated: !has(bk.totalFare) })],
    primary: c.PrimaryButton("View Booking", bk.bookingLink),
    secondary: has(bk.invoiceLink) ? c.SecondaryLink("Download Invoice", bk.invoiceLink) : "",
  }),
};

/* 2 ────────────────────────────── Payment Pending / Complete booking */
const paymentPending = {
  subject: (bk) => `Complete your Pulpit Cabs booking${REF(bk)}`,
  preheader: "A payment is pending to confirm your selected cab.",
  render: (bk) => {
    // Direct: show total / paid / remaining, then pay the remaining amount to book.
    const pay = has(bk.amountPending) ? bk.amountPending : bk.totalFare;
    return wrap(bk, {
      title: "Complete your booking",
      preheader: "A payment is pending to confirm your selected cab.",
      badge: "pending",
      heading: "Complete your booking",
      lead: `${hi(bk)}complete your payment to confirm your selected cab and driver.`,
      cards: [c.VehicleCard(bk), c.JourneyCard(bk), c.PaymentProgress(bk)],
      primary: c.PrimaryButton(has(pay) ? `Pay ${inr(pay)} & Confirm` : "Pay & Confirm", bk.paymentLink),
      secure: c.SecureNote(),
    });
  },
};

/* 3 ────────────────────────────── Booking Reminder (abandoned) */
const bookingReminder = {
  subject: () => `Your Pulpit Cabs booking is waiting for confirmation`,
  preheader: "Complete your payment to confirm your selected cab.",
  render: (bk) => wrap(bk, {
    title: "Complete your booking", preheader: "Complete your payment to confirm your selected cab.",
    badge: "reminder", heading: "Your booking isn't complete yet",
    lead: `${hi(bk)}you've selected a cab for your journey, but the booking hasn't been completed yet.`,
    cards: [c.VehicleCard(bk), c.JourneyCard(bk), c.FareSummary(bk, { title: "Amount", estimated: true })],
    primary: c.PrimaryButton("Complete Booking", bk.paymentLink),
    secure: c.SecureNote(),
  }),
};

/* 4 ────────────────────────────── Driver Assigned */
const driverAssigned = {
  subject: () => `Your Pulpit Cabs driver has been assigned`,
  preheader: "Your driver and vehicle details are now available.",
  render: (bk) => wrap(bk, {
    title: "Driver Assigned", preheader: "Your driver and vehicle details are now available.",
    badge: "assigned", heading: "Your driver is assigned",
    lead: `${hi(bk)}your driver has been assigned for your upcoming journey.`,
    cards: [c.DriverCard(bk, { showMobile: has(bk.driverMobile) }), c.JourneyCard(bk)],
    primary: has(bk.driverMobile) ? c.PrimaryButton("Call Driver", `tel:${String(bk.driverMobile).replace(/\s/g, "")}`) : c.PrimaryButton("View Booking", bk.bookingLink),
    secondary: has(bk.driverMobile) ? c.SecondaryLink("View Booking", bk.bookingLink) : "",
  }),
};

/* 5 ────────────────────────────── Driver Changed */
const driverChanged = {
  subject: () => `Your Pulpit Cabs driver details have been updated`,
  preheader: "Your driver for this booking has changed.",
  render: (bk) => wrap(bk, {
    title: "Driver Updated", preheader: "Your driver for this booking has changed.",
    badge: "driverchanged", heading: "Your driver has changed",
    lead: `${hi(bk)}the driver for your upcoming journey has been updated. Here are the new details.`,
    cards: [
      has(bk.previousDriverName) ? c.BeforeAfter([{ label: "Driver", from: bk.previousDriverName, to: bk.driverName }]) : "",
      c.DriverCard(bk, { showMobile: has(bk.driverMobile) }),
    ],
    primary: c.PrimaryButton("View Updated Booking", bk.bookingLink),
  }),
};

/* 6 ────────────────────────────── Booking Cancelled */
const bookingCancelled = {
  subject: (bk) => `Your Pulpit Cabs booking has been cancelled${REF(bk)}`,
  preheader: "Your booking cancellation has been processed.",
  render: (bk) => {
    const refund = [
      has(bk.cancellationReason) ? { l: "Reason", v: bk.cancellationReason } : null,
      has(bk.cancelledAt) ? { l: "Cancelled", v: bk.cancelledAt } : null,
    ].filter(Boolean);
    const refundCard = (has(bk.refundAmount) || has(bk.refundStatus))
      ? c.FareSummary({ totalFare: null, amountPaid: null, amountPending: null }) && cancelRefund(bk)
      : "";
    return wrap(bk, {
      title: "Booking Cancelled", preheader: "Your booking cancellation has been processed.",
      badge: "cancelled", heading: "Your booking has been cancelled",
      lead: `${hi(bk)}your booking has been successfully cancelled.`,
      cards: [c.JourneyCard(bk), c.VehicleCard(bk), refund.length ? detailCard("Cancellation Details", refund) : "", refundCard],
      primary: c.PrimaryButton("View Booking", bk.bookingLink),
      secondary: c.SecondaryLink("Contact Support", has(bk.supportLink) ? bk.supportLink : `mailto:${B.company.email}`),
    });
  },
};
function cancelRefund(bk) {
  const rows = [
    has(bk.refundAmount) ? { l: "Refund", v: inr(bk.refundAmount) } : null,
    has(bk.refundStatus) ? { l: "Refund Status", v: bk.refundStatus } : null,
  ].filter(Boolean);
  return rows.length ? detailCard("Refund", rows) : "";
}

/* 7 ────────────────────────────── Booking Updated (modification) */
const bookingUpdated = {
  subject: () => `Your Pulpit Cabs booking has been updated`,
  preheader: "Your booking details have changed.",
  render: (bk) => wrap(bk, {
    title: "Booking Updated", preheader: "Your booking details have changed.",
    badge: "updated", heading: "Your booking has been updated",
    lead: `${hi(bk)}here's what changed on your booking.`,
    cards: [c.BeforeAfter(bk.changes), c.JourneyCard(bk),
      (has(bk.amountPending) && bk.amountPending > 0) ? c.FareSummary(bk, { title: "Updated Fare" }) : ""],
    primary: c.PrimaryButton("View Updated Booking", bk.bookingLink),
  }),
};

/* 8 ────────────────────────────── Trip Completed */
const tripCompleted = {
  subject: () => `Thank you for travelling with Pulpit Cabs`,
  preheader: "Your trip has been completed successfully.",
  render: (bk) => wrap(bk, {
    title: "Trip Completed", preheader: "Your trip has been completed successfully.",
    badge: "completed", heading: "Thank you for riding with us",
    lead: `${hi(bk)}your trip has been completed. We hope you had a comfortable journey.`,
    cards: [c.VehicleCard(bk), c.JourneyCard(bk),
      c.FareSummary({ ...bk, totalFare: bk.finalFare || bk.totalFare }, { title: "Trip Summary" })],
    primary: c.PrimaryButton("View Trip Details", bk.bookingLink),
    secondary: has(bk.invoiceLink) ? c.SecondaryLink("Download Invoice", bk.invoiceLink) : "",
  }),
};

/* 9 ────────────────────────────── Invoice */
const invoice = {
  subject: (bk) => `Your Pulpit Cabs invoice${REF(bk)}`,
  preheader: "Your invoice for this trip is ready.",
  render: (bk) => wrap(bk, {
    title: "Invoice", preheader: "Your invoice for this trip is ready.",
    badge: bk.amountPending > 0 ? "pending" : "paid", badgeLabel: bk.amountPending > 0 ? "Payment Pending" : "Paid",
    heading: has(bk.invoiceNumber) ? `Invoice ${esc(bk.invoiceNumber)}` : "Your invoice",
    lead: `${hi(bk)}here's the invoice for your trip with Pulpit Cabs.`,
    cards: [detailCard("Invoice", [
      has(bk.invoiceNumber) ? { l: "Invoice No", v: bk.invoiceNumber } : null,
      has(bk.invoiceDate) ? { l: "Invoice Date", v: bk.invoiceDate } : null,
      has(bk.bookingReference) ? { l: "Booking Ref", v: bk.bookingReference } : null,
    ].filter(Boolean)),
      c.JourneyCard(bk), c.VehicleCard(bk), c.InvoiceTable(bk)],
    primary: c.PrimaryButton("Download Invoice PDF", bk.invoiceLink || bk.bookingLink),
  }),
};

/* 10 ─────────────────────────── OTP / login verification (minimal) */
const otpVerification = {
  subject: () => `Your Pulpit Cabs verification code`,
  preheader: "Use this code to sign in to Pulpit Cabs.",
  render: (bk) => c.EmailLayout({
    title: "Verification code", preheader: "Use this code to sign in to Pulpit Cabs.",
    body: [
      c.Header(bk),
      c.Intro({ heading: "Verify it's you", lead: `${hi(bk)}use the code below to continue. Please don't share it with anyone.` }),
      c.OtpBlock(bk.otp, { minutes: bk.otpMinutes }),
      c.Gap(8),
      `<tr><td class="px" align="center"><div style="font-family:${B.font.family};font-size:${B.font.tiny};color:${B.color.inkFaint}">Didn't request this? You can safely ignore this email.</div></td></tr>`,
      c.Gap(12), c.Footer(),
    ].join(""),
  }),
};

/* 11 ─────────────────────────── Payment receipt */
const paymentReceipt = {
  subject: (bk) => `Payment received: Pulpit Cabs${REF(bk)}`,
  preheader: "We've received your payment.",
  render: (bk) => wrap(bk, {
    title: "Payment received", preheader: "We've received your payment.",
    badge: "paid", badgeLabel: "Payment Received", heading: "Payment received",
    lead: `${hi(bk)}thank you: we've received your payment.`,
    cards: [
      detailCard("Payment", [
        has(bk.amountPaid) ? { l: "Amount Paid", v: inr(bk.amountPaid) } : null,
        has(bk.paymentMethod) ? { l: "Method", v: bk.paymentMethod } : null,
        has(bk.transactionId) ? { l: "Transaction ID", v: bk.transactionId } : null,
        has(bk.paidAt) ? { l: "Paid On", v: bk.paidAt } : null,
      ].filter(Boolean)),
      c.JourneyCard(bk), c.VehicleCard(bk),
      (has(bk.amountPending) && bk.amountPending > 0) ? c.FareSummary(bk, { title: "Balance" }) : "",
    ],
    primary: c.PrimaryButton("View Booking", bk.bookingLink),
    secondary: has(bk.invoiceLink) ? c.SecondaryLink("Download Invoice", bk.invoiceLink) : "",
  }),
};

/* 12 ─────────────────────────── Refund completed */
const refundCompleted = {
  subject: (bk) => `Your refund has been completed: Pulpit Cabs${REF(bk)}`,
  preheader: "Your refund has been processed.",
  render: (bk) => wrap(bk, {
    title: "Refund completed", preheader: "Your refund has been processed.",
    badge: "refunded", heading: "Your refund is complete",
    lead: `${hi(bk)}your refund has been processed. It may take a few days to reflect in your account.`,
    cards: [
      detailCard("Refund", [
        has(bk.refundAmount) ? { l: "Refund Amount", v: inr(bk.refundAmount) } : null,
        has(bk.refundMethod) ? { l: "Method", v: bk.refundMethod } : null,
        has(bk.refundReference) ? { l: "Reference", v: bk.refundReference } : null,
        has(bk.refundedAt) ? { l: "Refunded On", v: bk.refundedAt } : null,
      ].filter(Boolean)),
      c.JourneyCard(bk),
    ],
    primary: c.PrimaryButton("View Booking", bk.bookingLink),
  }),
};

/* 13 ─────────────────────────── Driver on the way */
const driverOnTheWay = {
  subject: () => `Your Pulpit Cabs driver is on the way`,
  preheader: "Your driver is heading to your pickup location.",
  render: (bk) => wrap(bk, {
    title: "Driver on the way", preheader: "Your driver is heading to your pickup location.",
    badge: "arriving", heading: "Your driver is on the way",
    lead: `${hi(bk)}your driver is heading to your pickup location${has(bk.eta) ? ` and is about <b>${esc(bk.eta)}</b> away` : ""}.`,
    cards: [
      c.DriverCard(bk, { showMobile: has(bk.driverMobile) }),
      has(bk.tripOtp) ? c.OtpBlock(bk.tripOtp, { label: "Share this OTP with your driver to start" }) : "",
      c.JourneyCard(bk),
    ],
    primary: has(bk.driverMobile) ? c.PrimaryButton("Call Driver", `tel:${String(bk.driverMobile).replace(/\s/g, "")}`) : c.PrimaryButton("View Booking", bk.bookingLink),
    secondary: has(bk.driverMobile) ? c.SecondaryLink("View Booking", bk.bookingLink) : "",
  }),
};

/* 14 ─────────────────────────── Rating request */
const ratingRequest = {
  subject: () => `How was your trip with Pulpit Cabs?`,
  preheader: "Tell us how your ride went.",
  render: (bk) => wrap(bk, {
    title: "Rate your trip", preheader: "Tell us how your ride went.",
    badge: "rating", heading: "How was your trip?",
    lead: `${hi(bk)}we'd love your feedback on your recent ride with Pulpit Cabs.`,
    cards: [c.JourneyCard(bk), c.VehicleCard(bk), c.RatingStars(bk.ratingLink)],
    primary: c.PrimaryButton("Rate Your Trip", bk.ratingLink || bk.bookingLink),
  }),
};

/* small shared detail card */
function detailCard(label, rows) {
  if (!rows || !rows.length) return "";
  const body = rows.map((r) => `<tr>
     <td style="font-family:${B.font.family};font-size:${B.font.small};color:${B.color.inkFaint};padding:5px 0">${esc(r.l)}</td>
     <td align="right" style="font-family:${B.font.family};font-size:${B.font.small};font-weight:700;color:${B.color.ink};padding:5px 0">${esc(r.v)}</td></tr>`).join("");
  return `<tr><td class="px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${B.color.cardAlt};border:1px solid ${B.color.line};border-radius:${B.radius}"><tr><td style="padding:16px 18px">
    <div style="font-family:${B.font.family};font-size:${B.font.tiny};font-weight:700;letter-spacing:.9px;text-transform:uppercase;color:${B.color.inkFaint};margin-bottom:8px">${esc(label)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${body}</table>
  </td></tr></table></td></tr>`;
}

module.exports = {
  enquiryReceived,
  bookingConfirmed, paymentPending, bookingReminder, driverAssigned,
  driverChanged, bookingCancelled, bookingUpdated, tripCompleted, invoice,
  otpVerification, paymentReceipt, refundCompleted, driverOnTheWay, ratingRequest,
};
