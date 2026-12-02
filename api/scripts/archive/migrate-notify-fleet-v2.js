"use strict";
/**
 * Enrich the fleet.enquiry_created OPS WhatsApp alert with the customer's email,
 * a New/Returning status line, and the times-used count.
 *
 * The seeder (migrate-notify.js) only INSERTS templates that don't exist yet, so
 * it adds the brand-new OPS EMAIL ("New customer enquiry (ops)") but cannot
 * update the existing ops WhatsApp body. This does that update: but ONLY for
 * rows still on the default (never bound to a Meta template, never approved), so
 * a real binding or a console edit is never clobbered.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
const renderer = require("./services/notify/render");
const S = sequelize.Sequelize;
const q = sequelize.getQueryInterface();

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}

const NEW_OPS_WA = `🔔 {{customer_status}}
Enquiry #{{enquiry_id}}
{{customer_name}} · {{customer_phone}}
{{customer_email}}
{{from_city}} → {{to_city}} · {{trip_type}} · {{travel_date}}
{{vehicle_type}}: ₹{{quoted_fare}}
Times used: {{times_used}}`;

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-notify-fleet-v2] starting");

  // The 501/502 sender-split column was added by a manual ALTER on prod and
  // never captured in a migration: so a fresh DB (and this dev box) lacks it,
  // which makes any notif_templates query fail. Add it idempotently here.
  await addColumnIfMissing("notif_templates", "provider_phone_id", { type: S.STRING(64), allowNull: true });

  const rows = await models.notif_templates.findAll({
    where: { event_key: "fleet.enquiry_created", channel: "whatsapp", name: "New enquiry (ops)" },
  });
  let updated = 0;
  for (const r of rows) {
    const bound = r.provider_template_id || (r.approval_status && r.approval_status !== "none");
    if (bound) continue; // bound to a Meta template or operator-edited: leave it
    await r.update({
      body: NEW_OPS_WA,
      variable_map: JSON.stringify(renderer.extractVars(NEW_OPS_WA)),
      updated_at: new Date(),
    });
    updated++;
  }
  console.log(`  = enriched ${updated} ops-enquiry WhatsApp template(s)`);
  console.log("[migrate-notify-fleet-v2] done");
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-notify-fleet-v2] FAILED", e); process.exit(1); });
