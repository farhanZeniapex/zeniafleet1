"use strict";
/**
 * Premium HTML for customer-facing emails.
 *
 * The notification engine renders a plain-text body from notif_templates. For
 * the customer-facing events that have a designed template in the premium email
 * module (logo, vehicle icon, journey/fare cards), this bridge renders the HTML
 * from the SAME variables the plain-text body used, so the SMTP driver can send
 * a multipart email (plain text stays as the fallback part).
 *
 * If an event has no premium mapping, renderPremium returns null and the engine
 * keeps sending the plain-text body exactly as before. Nothing customer-facing
 * silently loses its email: worst case it stays plain.
 *
 * The premium design (premium-email/brand.js, templates.js, components.js)
 * carries the website tenant's own brand: its name, logo, phone, support
 * address and links. So it is rendered ONLY for the website tenant. Every
 * other company gets its plain body, which already signs with its own
 * {{tenant_name}}. A per-company premium brand is a later step.
 */
const premium = require("../premium-email/engine");
const { isWebsiteTenant } = require("../website-tenant");

// notify event_key  ->  premium event key
// Only genuinely customer-facing events map. Ops/internal copies stay plain.
const EVENT_MAP = {
  // enquiry / quote (the first touch)
  "fleet.enquiry_created": "ENQUIRY_RECEIVED",
  "rider.booking_received": "ENQUIRY_RECEIVED",
  "fleet.quote_sent": "PAYMENT_PENDING",
  "corp.quotation_sent": "PAYMENT_PENDING",
  // booking confirmed
  "fleet.booking_confirmed": "BOOKING_CONFIRMED",
  "rider.booking_confirmed": "BOOKING_CONFIRMED",
  // driver assigned
  "fleet.driver_assigned": "DRIVER_ASSIGNED",
  "rider.driver_assigned": "DRIVER_ASSIGNED",
  // pickup reminder
  "fleet.pickup_reminder": "BOOKING_REMINDER",
  // trip completed
  "rider.trip_completed": "TRIP_COMPLETED",
  // invoice
  "fleet.invoice_generated": "INVOICE",
  "rider.invoice_email": "INVOICE",
  // payment received
  "fleet.payment_received": "PAYMENT_RECEIPT",
  "rider.payment_received": "PAYMENT_RECEIPT",
  // refund
  "fleet.refund_processed": "REFUND_COMPLETED",
  "rider.refund_processed": "REFUND_COMPLETED",
  // cancellation
  "fleet.booking_cancelled": "BOOKING_CANCELLED",
  "rider.booking_cancelled": "BOOKING_CANCELLED",
  // email verification / welcome (OTP-style)
  "rider.verify_email": "OTP_VERIFICATION",
};

/** notify's flat merge variables -> the premium engine's raw booking shape. */
function varsToBooking(v = {}) {
  return {
    booking_id: v.booking_id || v.enquiry_id || v.order_id,
    booking_reference: v.booking_id || v.enquiry_id,
    customer_name: v.customer_name || v.rider_name,
    // journey: prefer the specific address, fall back to the city
    pickup: v.pickup_address || v.from_city,
    drop: v.drop_address || v.to_city,
    pickup_date: v.travel_date,
    pickup_time: v.pickup_time,
    trip_type: v.trip_type,
    // vehicle
    vehicle_type: v.vehicle_type,
    // fare / money
    total_fare: v.grand_total || v.invoice_total || v.quoted_fare,
    estimated_fare: v.quoted_fare || v.grand_total,
    amount_paid: v.amount_paid || v.advance_amount,
    amount_pending: v.balance_due,
    advance_amount: v.advance_amount || v.amount_paid,
    // invoice
    invoice_total: v.invoice_total,
    gst_amount: v.gst_amount,
    // driver (only present on driver-assigned events)
    driver_name: v.driver_name,
    driver_mobile: v.driver_mobile,
    // refund
    refund_amount: v.refund_amount,
    // verification
    otp: v.otp || v.code || v.verification_code,
    // links (only if the producer supplied them)
    payment_link: v.payment_link,
    booking_link: v.booking_link,
    invoice_link: v.invoice_link,
  };
}

/**
 * @param tenantId the company sending the email. Only the website tenant gets
 *                 the premium design; any other company (or no company) gets null,
 *                 so the plain body is sent.
 * @returns { subject, html } for a mapped customer-facing email, or null.
 * subject is the premium subject; the caller may keep the outbox subject instead.
 */
function renderPremium(eventKey, vars, tenantId) {
  if (!isWebsiteTenant(tenantId)) return null;
  const premiumKey = EVENT_MAP[eventKey];
  if (!premiumKey) return null;
  try {
    const r = premium.render(premiumKey, varsToBooking(vars || {}));
    return { subject: r.subject, html: r.html, premiumKey };
  } catch (e) {
    // A rendering error must never block the plain-text send.
    console.error(`[notify] premium render failed for ${eventKey} (${premiumKey}):`, e.message);
    return null;
  }
}

module.exports = { renderPremium, EVENT_MAP };
