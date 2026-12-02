"use strict";
/**
 * Self-Drive Rental R4 - Finance 360. Creates the cancellation-rules table and
 * adds the maintenance cost columns:
 *   rental_cancellation_rules       tiered cancellation fee policy
 *   rental_maintenance.cost / completed_at   (new columns, feed vehicle P&L)
 * Everything else in R4 (customer ledger, per-rental / per-vehicle
 * profitability, the Rental File 360) is DERIVED at read time from existing
 * tables, so no new storage. END of chain, after migrate-rental-r3. Idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

const R4 = [
  models.rental_cancellation_rules,
  models.rental_maintenance, // for the new cost / completed_at columns
];

(async () => {
  console.log("[migrate-rental-r4] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, R4);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  if (!r.created.length && !r.columns.length) console.log("  (schema already current)");
  console.log("[migrate-rental-r4] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-rental-r4] FAILED", err); process.exit(1); });
