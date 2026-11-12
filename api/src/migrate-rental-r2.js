"use strict";
/**
 * Self-Drive Rental R2 - GPS Integration Layer. Creates the four R2 tables:
 *   rental_gps_devices  provider-agnostic device registry (normalization anchor)
 *   rental_gps_pings    normalized location stream
 *   rental_geofences    allowed/restricted zones
 *   rental_alerts       control-tower alerts
 * No existing table gains a column, so this sits at the END of the migrate
 * chain, after migrate-rental-r1. ensureSchema (create-if-missing). Idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

const R2 = [
  models.rental_gps_devices,
  models.rental_gps_pings,
  models.rental_geofences,
  models.rental_alerts,
];

(async () => {
  console.log("[migrate-rental-r2] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, R2);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  if (!r.created.length && !r.columns.length) console.log("  (schema already current)");
  console.log("[migrate-rental-r2] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-rental-r2] FAILED", err); process.exit(1); });
