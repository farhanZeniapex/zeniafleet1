"use strict";
/**
 * migrate-whatsapp-rider: seed WhatsApp templates for the rider.* journey events.
 *
 * The rider journey (RP3) shipped email-only; this stages the matching WhatsApp
 * bodies so the channel is READY TO FIRE. Each row carries the human copy, the
 * POSITIONAL variable_map ({{1}},{{2}}…) Meta needs, a proposed template name,
 * and buttons: but provider_template_id is left NULL and approval_status
 * "pending" on purpose.
 *
 * Nothing reaches a real phone until three deliberate go-live steps:
 *   1. Notification Center › Providers › WhatsApp: paste the ZeniaChat API key,
 *      flip the provider from dry-run to Live.
 *   2. Bind each template's provider_template_id to the APPROVED ZeniaOne
 *      template on the +91 80520 80501 WABA (and align variable_map to its order).
 *   3. Add "whatsapp" to each event's rule channels (rules stay email-only here).
 *
 * Idempotent: only creates a whatsapp row where none exists for the event, so a
 * hand-edit in the console is never clobbered.
 */
require("./env");
const { sequelize, models } = require("./db");

const TENANT = 1;
const ROLES = JSON.stringify(["customer"]);

// name = proposed provider_template_name · vars = variable_map (positional)
const TPL = [
  { event: "rider.welcome", name: "rider_welcome", category: "utility",
    body: "Welcome to Pulpit Cabs, {{1}}! 🚕\n\nYour account is ready. Book outstation, local & rental cabs anytime.",
    vars: ["customer_name"], buttons: [{ type: "url", text: "Open Pulpit Cabs", url: "{{1}}" }] },

  { event: "rider.verify_email", name: "rider_verification_code", category: "authentication",
    body: "*{{1}}* is your Pulpit Cabs verification code. Valid for {{2}} minutes.\n\nDo not share this code with anyone.",
    vars: ["otp", "valid_minutes"] },

  { event: "rider.password_reset", name: "rider_password_reset", category: "utility",
    body: "We received a request to reset your Pulpit Cabs password. Use code *{{1}}* (valid {{2}} min). Ignore if this wasn't you.",
    vars: ["otp", "valid_minutes"] },

  { event: "rider.booking_received", name: "rider_booking_received", category: "utility",
    body: "✅ Booking received ({{1}})\n\nHi {{2}}, we've received your cab request. Our team will confirm your fare shortly.\n📍 {{3}} → {{4}}\n📅 {{5}}",
    vars: ["booking_ref", "customer_name", "pickup", "drop", "pickup_datetime"] },

  { event: "rider.booking_confirmed", name: "rider_booking_confirmed", category: "utility",
    body: "✅ Booking Confirmed ({{1}})\n\nHi {{2}}, your {{3}} is booked with Pulpit Cabs.\n📍 {{4}} → {{5}}\n📅 {{6}}\n💰 Total {{7}} · Paid {{8}} · Balance {{9}}",
    vars: ["booking_ref", "customer_name", "vehicle", "pickup", "drop", "pickup_datetime", "total", "paid", "balance"],
    buttons: [{ type: "url", text: "View booking", url: "{{1}}" }] },

  { event: "rider.driver_assigned", name: "rider_driver_assigned", category: "utility",
    body: "🚗 Driver Assigned ({{1}})\n\nHi {{2}}, your driver is assigned.\n👤 {{3}} ⭐{{4}}\n🚘 {{5}} · {{6}}\n📞 {{7}}",
    vars: ["booking_ref", "customer_name", "driver_name", "driver_rating", "vehicle_model", "vehicle_number", "driver_mobile"] },

  { event: "rider.trip_completed", name: "rider_trip_completed", category: "utility",
    body: "✅ Trip Completed ({{1}})\n\nThank you for riding with Pulpit Cabs, {{2}}.\n🛣️ {{3}} KM · 💰 {{4}}\n\nWe'd love your feedback!",
    vars: ["booking_ref", "customer_name", "km", "fare"],
    buttons: [{ type: "url", text: "Rate your trip", url: "{{1}}" }] },

  { event: "rider.payment_received", name: "rider_payment_received", category: "utility",
    body: "✅ Payment received ({{1}})\n\nHi {{2}}, we've received *{{3}}*.\n🧾 Txn: {{4}}\n💰 Balance {{5}}",
    vars: ["booking_ref", "customer_name", "amount_paid", "transaction_id", "balance"] },

  { event: "rider.refund_processed", name: "rider_refund_completed", category: "utility",
    body: "✅ Refund Completed ({{1}})\n\nHi {{2}}, your refund of *{{3}}* has been processed. It may take a few days to reflect.",
    vars: ["booking_ref", "customer_name", "refund_amount"] },

  { event: "rider.booking_cancelled", name: "rider_booking_cancelled", category: "utility",
    body: "❌ Booking Cancelled ({{1}})\n\nHi {{2}}, your booking has been cancelled.\n💰 Refund {{3}} ({{4}})",
    vars: ["booking_ref", "customer_name", "refund_amount", "refund_status"] },

  { event: "rider.invoice_email", name: "rider_invoice", category: "utility",
    body: "🧾 Invoice ready ({{1}})\n\nHi {{2}}, your invoice {{3}} is ready.\n💰 Total {{4}}",
    vars: ["booking_ref", "customer_name", "invoice_number", "total"],
    buttons: [{ type: "url", text: "Download invoice", url: "{{1}}" }] },

  { event: "rider.abandoned_quote", name: "rider_abandoned_quote", category: "marketing",
    body: "🔔 Your cab is waiting, {{1}}!\n\nYou were booking {{2}} → {{3}} but didn't finish. Complete your booking now:",
    vars: ["customer_name", "pickup_city", "drop_city"],
    buttons: [{ type: "url", text: "Complete booking", url: "{{1}}" }] },

  { event: "rider.abandoned_quote_24h", name: "rider_abandoned_quote_24h", category: "marketing",
    body: "🚕 Still planning your trip, {{1}}?\n\nYour Pulpit Cabs quote for {{2}} → {{3}} is still available. Book today:",
    vars: ["customer_name", "pickup_city", "drop_city"],
    buttons: [{ type: "url", text: "Book now", url: "{{1}}" }] },
];

(async () => {
  console.log("[migrate-whatsapp-rider] starting");
  await models.notif_templates.sync();

  let created = 0, existing = 0;
  for (const t of TPL) {
    const found = await models.notif_templates.findOne({
      where: { tenant_id: TENANT, event_key: t.event, channel: "whatsapp", locale: "en" },
    });
    if (found) { existing++; continue; }
    await models.notif_templates.create({
      tenant_id: TENANT,
      event_key: t.event,
      channel: "whatsapp",
      locale: "en",
      name: t.name,
      recipient_roles: ROLES,
      category: t.category,
      body: t.body,
      buttons: t.buttons ? JSON.stringify(t.buttons) : null,
      provider_template_name: t.name,
      provider_template_id: null,
      approval_status: "pending",
      variable_map: JSON.stringify(t.vars),
      status: 1,
      version: 1,
    });
    created++;
  }

  console.log(`[migrate-whatsapp-rider] done: ${created} created, ${existing} already present`);
  console.log("  ! go-live: add ZeniaChat key + flip provider live, bind provider_template_id to the approved WABA templates, then add \"whatsapp\" to the rider rule channels");
  await sequelize.close();
  process.exit(0);
})().catch((e) => { console.error("[migrate-whatsapp-rider]", e.message); process.exit(1); });
