"use strict";
/**
 * ETMS (Employee Transport, corporate_live): Phase 1 schema, WS-A.
 *
 * Creates the 15 ETMS tables (masters, roster, trips, live-tracking, safety,
 * audit). No existing table gains a column, so this can sit at the END of the
 * migrate chain. Uses ensureSchema (create-if-missing + add-missing-columns),
 * never sync({alter:true}) which re-creates UNIQUE indexes under suffixed names
 * on MySQL until the 64-key ceiling kills deploys.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

const ETMS = [
  models.etms_sites,
  models.etms_shifts,
  models.etms_employees,
  models.etms_rosters,
  models.etms_leaves,
  models.etms_vendor_availability,
  models.etms_geofences,
  models.etms_trips,
  models.etms_trip_stops,
  models.etms_gps_pings,
  models.etms_sos_events,
  models.etms_escorts,
  models.etms_consents,
  models.etms_incidents,
  models.etms_audit_log,
  models.etms_app_otps,
  models.etms_alerts,
  models.etms_push_tokens,
  models.tenant_settings,
];

(async () => {
  console.log("[migrate-etms] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, ETMS);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  if (!r.created.length && !r.columns.length) console.log("  (schema already current)");
  console.log("[migrate-etms] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-etms] FAILED", err); process.exit(1); });
