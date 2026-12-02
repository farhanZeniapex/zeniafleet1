"use strict";
/**
 * Vendor / partner deep onboarding (Phase 2).
 *
 * partner_leads already captures the quick Phase-1 lead. This adds the two
 * tables the full wizard needs: partner_otps (mobile verification) and
 * partner_onboarding (the full application: business, fleet, rate card,
 * documents, bank): plus a `state` column on partner_leads, since Phase 1 now
 * asks for it.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
const S = sequelize.Sequelize;
const q = sequelize.getQueryInterface();

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-partner-onboarding] starting");

  // Phase 1 now collects the applicant's state.
  await addColumnIfMissing("partner_leads", "state", { type: S.STRING(120), allowNull: true });

  // Phase 2 tables: sync() creates them if missing, no-op if present.
  await models.partner_otps.sync();
  console.log("  = partner_otps ready");
  await models.partner_onboarding.sync();
  console.log("  = partner_onboarding ready");

  console.log("[migrate-partner-onboarding] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-partner-onboarding] FAILED", err); process.exit(1); });
