"use strict";
/**
 * Platform (infrastructure) module schema. Idempotent, additive only.
 *
 *   1. New table platform_db_connections (created once, from its model).
 *
 * Nothing else: the module's DNS, server and probe data lives in AWS and in
 * memory, and repoints are audited in the existing billing_audit table
 * (scope "infra"). Never sync({ alter: true }). See schema-sync.js for why.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema, report } = require("./schema-sync");

(async () => {
  console.log("[migrate-platform-infra] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, [models.platform_db_connections]);
  report("platform infra", r);
  const [[row]] = await sequelize.query("SELECT COUNT(*) AS n FROM platform_db_connections");
  console.log(`  ✓ platform_db_connections: ${row?.n ?? 0} saved connection(s)`);
  console.log("[migrate-platform-infra] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-platform-infra] FAILED", e); process.exit(1); });
