"use strict";
/**
 * Self-Drive Rental R3 - Onboarding + Compliance. Creates four R3 tables and
 * adds the two body-map columns to rental_vehicle_conditions:
 *   rental_onboarding        gated 9-step vehicle onboarding record
 *   rental_compliance_docs   document register + 90/30/15/7 expiry policy
 *   rental_verifications     police / background / DL verification workflow
 *   rental_incidents         accident / theft / breakdown / fine register
 *   rental_vehicle_conditions.pos_x / pos_y   (new columns, visual damage map)
 * ensureSchema: creates missing tables AND adds missing columns to an existing
 * one, so listing rental_vehicle_conditions here backfills pos_x/pos_y safely.
 * END of the migrate chain, after migrate-rental-r2. Idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

const R3 = [
  models.rental_onboarding,
  models.rental_compliance_docs,
  models.rental_verifications,
  models.rental_incidents,
  models.rental_vehicle_conditions, // for the new pos_x/pos_y columns
];

(async () => {
  console.log("[migrate-rental-r3] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, R3);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  if (!r.created.length && !r.columns.length) console.log("  (schema already current)");
  console.log("[migrate-rental-r3] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-rental-r3] FAILED", err); process.exit(1); });
