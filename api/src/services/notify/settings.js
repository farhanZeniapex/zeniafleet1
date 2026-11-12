"use strict";
/**
 * QA-2026-11: per-tenant Notification Center settings and the per-rule
 * fallback channel.
 *
 * Both live outside the Sequelize models on purpose. The model registry
 * (registry.js) and the deploy migration (migrate-notify.js) are shared files,
 * and a model attribute whose column does not exist yet breaks every SELECT on
 * that table. So the storage here is plain SQL that is created on first use
 * (CREATE TABLE IF NOT EXISTS / ADD COLUMN when missing), and every read is
 * guarded: a missing table or column reads as "not set", never as an error.
 *
 *   notif_settings          one row per tenant
 *     manual_approval       1 = hold customer, rider, driver and guest messages
 *                           for an operator to release (the old default)
 *   notif_rules.fallback_channel
 *                           when a delivery fails for good on the rule's
 *                           channel, a sibling message goes out on this one
 */
const { sequelize } = require("../../db");

let schemaReady = null;           // a promise, so concurrent callers share one run
let fallbackColumn = null;        // true / false once known

async function ensureSchema() {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    try {
      await sequelize.query(
        "CREATE TABLE IF NOT EXISTS notif_settings (" +
        " tenant_id INT NOT NULL PRIMARY KEY," +
        " manual_approval TINYINT NULL," +
        " updated_by VARCHAR(120) NULL," +
        " created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        " updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP" +
        ")"
      );
    } catch (e) { console.warn("[notify/settings] notif_settings:", e.message); }
    try {
      const qi = sequelize.getQueryInterface();
      const desc = await qi.describeTable("notif_rules").catch(() => null);
      if (desc && !desc.fallback_channel) {
        await qi.addColumn("notif_rules", "fallback_channel", {
          type: sequelize.Sequelize.STRING(12), allowNull: true,
        });
        console.log("[notify/settings] + notif_rules.fallback_channel");
      }
      fallbackColumn = !!desc;
    } catch (e) {
      console.warn("[notify/settings] notif_rules.fallback_channel:", e.message);
      fallbackColumn = false;
    }
    return true;
  })();
  return schemaReady;
}

/* ------------------------------------------------------------ tenant settings */
const CACHE_MS = 30_000;
const cache = new Map();          // tenantId -> { at, row }

async function tenantSettings(tenantId) {
  const tid = Number(tenantId);
  if (!tid) return {};
  const hit = cache.get(tid);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.row;
  let row = {};
  try {
    await ensureSchema();
    const [rows] = await sequelize.query(
      "SELECT tenant_id, manual_approval, updated_by, updated_at FROM notif_settings WHERE tenant_id = ?",
      { replacements: [tid] }
    );
    row = rows[0] || {};
  } catch { row = {}; }
  cache.set(tid, { at: Date.now(), row });
  return row;
}

async function setTenantSettings(tenantId, patch = {}, actor = null) {
  const tid = Number(tenantId);
  if (!tid) throw new Error("No tenant");
  await ensureSchema();
  const manual = patch.manual_approval == null ? null : (patch.manual_approval ? 1 : 0);
  await sequelize.query(
    "INSERT INTO notif_settings (tenant_id, manual_approval, updated_by, created_at, updated_at)" +
    " VALUES (?, ?, ?, NOW(), NOW())" +
    " ON DUPLICATE KEY UPDATE manual_approval = VALUES(manual_approval), updated_by = VALUES(updated_by), updated_at = NOW()",
    { replacements: [tid, manual, actor ? String(actor).slice(0, 120) : null] }
  );
  cache.delete(tid);
  return tenantSettings(tid);
}

/**
 * Is the manual hold gate on for this tenant?
 *
 * QA-2026-11: automatic is now the default. The gate is on only when the
 * server says so for everyone (NOTIF_MANUAL_APPROVAL=1) or the tenant turned
 * it on in Notification Center > Outbox. NOTIF_MANUAL_APPROVAL=0 still means
 * "never hold", so an existing env file keeps meaning what it meant.
 */
function envManualApproval() {
  const raw = String(process.env.NOTIF_MANUAL_APPROVAL == null ? "" : process.env.NOTIF_MANUAL_APPROVAL).replace(/["'\s]/g, "");
  if (raw === "1" || raw.toLowerCase() === "true") return true;
  if (raw === "0" || raw.toLowerCase() === "false") return false;
  return null;
}

async function manualApproval(tenantId) {
  const env = envManualApproval();
  if (env === true) return { on: true, source: "env" };
  if (env === false) return { on: false, source: "env" };
  const s = await tenantSettings(tenantId);
  if (Number(s.manual_approval) === 1) return { on: true, source: "tenant" };
  return { on: false, source: s.manual_approval == null ? "default" : "tenant" };
}

/* ------------------------------------------------------------ fallback channel */
/** The rule's fallback channel, or null. Never throws. */
async function fallbackChannel(tenantId, eventKey) {
  try {
    await ensureSchema();
    if (!fallbackColumn) return null;
    const [rows] = await sequelize.query(
      "SELECT fallback_channel FROM notif_rules WHERE tenant_id = ? AND event_key = ? LIMIT 1",
      { replacements: [Number(tenantId), String(eventKey)] }
    );
    return (rows[0] && rows[0].fallback_channel) || null;
  } catch { return null; }
}

/** event_key -> fallback channel for a tenant (for the rules list). */
async function fallbackMap(tenantId) {
  const out = new Map();
  try {
    await ensureSchema();
    if (!fallbackColumn) return out;
    const [rows] = await sequelize.query(
      "SELECT event_key, fallback_channel FROM notif_rules WHERE tenant_id = ? AND fallback_channel IS NOT NULL",
      { replacements: [Number(tenantId)] }
    );
    for (const r of rows) out.set(r.event_key, r.fallback_channel);
  } catch { /* not set anywhere */ }
  return out;
}

async function setFallbackChannel(tenantId, eventKey, channel) {
  await ensureSchema();
  if (!fallbackColumn) throw new Error("The fallback channel column is not available yet: restart the API once");
  await sequelize.query(
    "UPDATE notif_rules SET fallback_channel = ? WHERE tenant_id = ? AND event_key = ?",
    { replacements: [channel || null, Number(tenantId), String(eventKey)] }
  );
}

module.exports = {
  ensureSchema, tenantSettings, setTenantSettings, manualApproval, envManualApproval,
  fallbackChannel, fallbackMap, setFallbackChannel,
};
