"use strict";
/**
 * CP1: the client portal's identity table.
 *
 * Creates `client_users` only. No existing table gains a column, so this can
 * sit at the END of the migrate chain (unlike migrate-invoice-identity, which
 * must run first because later migrations READ the columns it adds).
 *
 * Uses ensureSchema: never sync({alter:true}), which re-creates UNIQUE
 * indexes under suffixed names on MySQL until the 64-key ceiling kills deploys.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

(async () => {
  console.log("[migrate-client-portal] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, [models.client_users]);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  console.log("[migrate-client-portal] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-client-portal] FAILED", err); process.exit(1); });
