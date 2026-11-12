"use strict";
/**
 * Unified login - the auth_otps table for the one-number sign-in shared by both
 * apps. No existing table changes, so this can sit at the end of the migrate
 * chain. Uses ensureSchema (create-if-missing), never sync({alter:true}).
 *
 * Idempotent - safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

(async () => {
  console.log("[migrate-auth] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, [models.auth_otps]);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  if (!r.created.length && !r.columns.length) console.log("  (schema already current)");
  console.log("[migrate-auth] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-auth] FAILED", err); process.exit(1); });
