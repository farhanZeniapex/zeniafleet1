"use strict";
/**
 * Self-Drive Rental R5 - SaaS configuration. Creates the per-tenant settings
 * table. Role templates are seeded into the existing roles/role_grants tables
 * at runtime (no schema), notification prefs live in rental_settings.config.
 * END of chain, after migrate-rental-r4. ensureSchema, idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

(async () => {
  console.log("[migrate-rental-r5] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, [models.rental_settings]);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  if (!r.created.length && !r.columns.length) console.log("  (schema already current)");
  console.log("[migrate-rental-r5] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-rental-r5] FAILED", err); process.exit(1); });
