"use strict";
/**
 * SEC-4: vendor applications (partner_onboarding) gain tenant_id. Existing rows
 * all came from the website tenant's public partner form, so the column's
 * default (WEBSITE_TENANT_ID, else 1) backfills them. Idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

(async () => {
  console.log("[migrate-sec4] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, [models.partner_onboarding]);
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  else console.log("  (schema already current)");
  const [rows] = await sequelize.query("SELECT tenant_id, COUNT(*) n FROM partner_onboarding GROUP BY tenant_id");
  console.log("  rows by tenant:", JSON.stringify(rows));
  console.log("[migrate-sec4] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-sec4] FAILED", e); process.exit(1); });
