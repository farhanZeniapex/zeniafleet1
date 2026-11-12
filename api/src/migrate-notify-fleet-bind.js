"use strict";
/**
 * Bind the 3 Meta-APPROVED WhatsApp templates (created on ZeniaOne, approved
 * 2026-08-24, all UTILITY) to their fleet.* notif_templates: for the PULPIT
 * tenant (id 1) ONLY, because the provider ids are Pulpit-workspace specific and
 * must never be attached to another tenant's messages.
 *
 * Binding = set provider_template_id (ZeniaOne Template.id cuid, the send key) +
 * provider_phone_id (internal PhoneNumber.id = the sending WABA number) +
 * variable_map (the {{1..n}} order the Meta template expects, resolved from the
 * event's emit vars) + approval_status. After this, a matching emit sends the
 * real WhatsApp; before it, the row rendered but could not send.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");

const TENANT = 1;
const P501 = "cmt16ycml00cgpc016o49w44h"; // +91 80520 80501 internal PhoneNumber.id (customer / ops sender)
const P502 = "cmrs7bqqi000duh01337xrenf"; // +91 80520 80502 internal PhoneNumber.id (driver sender)

// variable_map order MUST match the Meta template body {{1}}..{{n}} AND every
// name must be a var the event's emit provides.
const BINDINGS = [
  {
    event_key: "fleet.enquiry_created", name: "New enquiry (ops)",
    provider_template_id: "cmnewcustops501a01", provider_template_name: "pulpit_new_customer_ops",
    provider_phone_id: P501,
    variable_map: ["customer_status", "customer_name", "customer_phone", "customer_email", "from_city", "to_city", "trip_type", "travel_date", "vehicle_type", "quoted_fare", "times_used", "enquiry_id"],
  },
  {
    event_key: "fleet.driver_assigned", name: "Trip allotted (driver)",
    provider_template_id: "cmdrvallot502a01", provider_template_name: "pulpit_driver_trip_allotted",
    provider_phone_id: P502,
    variable_map: ["booking_id", "customer_name", "customer_mobile", "trip_type", "travel_date", "pickup_time", "pickup_address", "drop_address", "vehicle_number", "grand_total"],
  },
  {
    event_key: "fleet.refund_processed", name: "Refund processed",
    provider_template_id: "cmrefundproc501a01", provider_template_name: "pulpit_refund_processed",
    provider_phone_id: P501,
    variable_map: ["refund_amount", "booking_id", "refunded_on", "utr", "payment_method"],
  },
];

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-notify-fleet-bind] starting");
  let bound = 0;
  for (const b of BINDINGS) {
    const [n] = await models.notif_templates.update(
      {
        provider_template_id: b.provider_template_id,
        provider_template_name: b.provider_template_name,
        provider_phone_id: b.provider_phone_id,
        variable_map: JSON.stringify(b.variable_map),
        approval_status: "approved",
        updated_at: new Date(),
      },
      { where: { tenant_id: TENANT, event_key: b.event_key, channel: "whatsapp", name: b.name } }
    );
    console.log(`  ${n ? "✓" : "·"} ${b.event_key} / ${b.name} -> ${b.provider_template_name} (${n} row)`);
    bound += n;
  }
  console.log(`[migrate-notify-fleet-bind] done - ${bound} template(s) bound`);
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-notify-fleet-bind] FAILED", e); process.exit(1); });
