"use strict";
/**
 * Self-Drive Rental R1 - Locations + Allocation. Creates the two R1 masters:
 *   rental_locations       City -> Hub -> Yard operating hierarchy
 *   rental_user_locations  location-scoped admin access grants
 * No existing table gains a column, so this sits at the END of the migrate
 * chain, after migrate-rental. Uses ensureSchema (create-if-missing), never
 * sync({alter:true}). Idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

const R1 = [
  models.rental_locations,
  models.rental_user_locations,
];

(async () => {
  console.log("[migrate-rental-r1] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, R1);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  if (!r.created.length && !r.columns.length) console.log("  (schema already current)");
  console.log("[migrate-rental-r1] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-rental-r1] FAILED", err); process.exit(1); });
