"use strict";
/**
 * ZENIA FINANCE F1: switch the Finance workspace on.
 *
 * Tables (fin_accounts / fin_journals / fin_journal_lines) are created by
 * boot-time sync; what a NEW workspace needs by hand is the entitlement flow
 * from Phase C: the workspace key inside tenants.workspaces and an enabled
 * entitlements row per finance module. Idempotent: safe on every deploy.
 *
 * REPAIR (2026-07-31): tenants.workspaces is a JSON column, sequelize hands
 * back an ARRAY. The first cut of this file JSON.parse()d that array, threw,
 * fell back to [], and wrote back a STRINGIFIED list: wiping every tenant to
 * '"[\"finance\"]"' and hanging /me (which is why workspace switching died).
 * wsOf() below reads any of the three shapes this column has ever held, and
 * the corruption signature (exactly ["finance"]) restores the known defaults.
 */
require("./env");
const { sequelize, models } = require("./db");

const FIN_MODULES = ["fin.overview", "fin.coa", "fin.journal", "fin.ledger", "fin.statements"];
const PULPIT_WS = ["fleet_ops", "corporate", "corporate_live", "gov_contracts", "vehicle_rental", "enterprise_core"];
const DEFAULT_WS = ["fleet_ops", "enterprise_core"];

/** The column has held: a real array, a JSON string, a double-encoded string. */
function wsOf(v) {
  for (let i = 0; i < 3 && typeof v === "string"; i++) {
    try { v = JSON.parse(v); } catch { return []; }
  }
  return Array.isArray(v) ? v : [];
}

(async () => {
  console.log("[migrate-finance]");
  await sequelize.sync(); // ensure the fin_* tables exist before anything reads them
  const tenants = await models.tenants.findAll();
  for (const t of tenants) {
    let ws = wsOf(t.workspaces);
    // the corruption signature: everything except finance was wiped
    if (!ws.length || (ws.length === 1 && ws[0] === "finance")) {
      ws = [...(t.slug === "pulpit" ? PULPIT_WS : DEFAULT_WS)];
      console.log(`  ! tenant ${t.id}: workspaces restored to [${ws.join(", ")}]`);
    }
    if (!ws.includes("finance")) ws.push("finance");
    // JSON column: store the ARRAY itself, never a stringified copy
    if (JSON.stringify(wsOf(t.workspaces)) !== JSON.stringify(ws)) {
      await t.update({ workspaces: ws });
      console.log(`  + tenant ${t.id}: workspaces -> [${ws.join(", ")}]`);
    }
    for (const key of FIN_MODULES) {
      const [, created] = await models.entitlements.findOrCreate({
        where: { tenant_id: t.id, module_key: key },
        defaults: { tenant_id: t.id, module_key: key, enabled: 1 },
      });
      if (created) console.log(`  + tenant ${t.id}: ${key}`);
    }
  }
  console.log("[migrate-finance] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-finance] failed:", e.message); process.exit(1); });
