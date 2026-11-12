"use strict";
/**
 * QA-2026-11 P1-13: ONE audit trail for money, access and master changes.
 *
 * Every mutation that moves money (expenses, payments, wallet, journals, bank
 * matches, invoices, receipts, payouts), changes who can do what (users, roles,
 * grants, settings) or edits a master (drivers, vehicles, vendors, customers,
 * fleets, documents) writes one append-only row here:
 *
 *   tenant_id, actor_id, actor_role, actor_name, action, entity_type, entity_id,
 *   before (JSON), after (JSON), ip, created_at
 *
 * Nothing updates or deletes this table. A correction is a new row.
 *
 * Usage from any route (other owners can call it the same way):
 *
 *   const audit = require("../services/audit");
 *   await audit.log(req, { action: "corp.pay_driver", entity_type: "corporate_trip",
 *                          entity_id: trip.id, before: { vendor_paid: 0 }, after: { vendor_paid: 800 } });
 *
 * Inside a transaction pass { transaction: t } so the row commits (or rolls
 * back) with the change it describes. log() never throws: a lost audit row must
 * not lose the change, so failures are logged to stderr and swallowed.
 *
 * The table is created on first use (CREATE TABLE IF NOT EXISTS), per database,
 * so tenant databases routed through services/tenancy get it too.
 */
const { sequelize } = require("../db");

const DDL = `CREATE TABLE IF NOT EXISTS audit_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NULL,
  actor_id INT NULL,
  actor_role VARCHAR(40) NULL,
  actor_name VARCHAR(160) NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(60) NULL,
  entity_id VARCHAR(64) NULL,
  \`before\` LONGTEXT NULL,
  \`after\` LONGTEXT NULL,
  ip VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_audit_tenant_time (tenant_id, created_at),
  KEY idx_audit_entity (tenant_id, entity_type, entity_id),
  KEY idx_audit_actor (tenant_id, actor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

// Run a statement; if this database has no audit_log yet, create it (outside
// any transaction: DDL would implicitly commit it) and run the statement again.
async function run(sql, opts = {}) {
  try {
    return await sequelize.query(sql, opts);
  } catch (e) {
    const code = (e.parent && e.parent.code) || (e.original && e.original.code) || "";
    if (code !== "ER_NO_SUCH_TABLE" && !/audit_log' doesn't exist/.test(String(e.message))) throw e;
    await sequelize.query(DDL);
    return sequelize.query(sql, opts);
  }
}
async function ensureTable() { await sequelize.query(DDL); }

// never write a secret into the trail
const SECRET = /pass(word)?|secret|token|api_?key|key_enc|otp|private/i;
function clean(v, depth = 0) {
  if (v == null) return v;
  if (typeof v.toJSON === "function" && !(v instanceof Date)) v = v.toJSON();
  if (Array.isArray(v)) return depth > 3 ? `[${v.length} items]` : v.slice(0, 50).map((x) => clean(x, depth + 1));
  if (typeof v === "object" && !(v instanceof Date)) {
    if (depth > 3) return "[object]";
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = SECRET.test(k) ? "[redacted]" : clean(x, depth + 1);
    return out;
  }
  return v;
}
function asJson(v) {
  if (v === undefined || v === null) return null;
  try {
    const s = JSON.stringify(clean(v));
    return s.length > 60000 ? s.slice(0, 60000) : s;
  } catch { return null; }
}

/** Pick just these fields off a row (model instance or plain object), for before/after. */
function snap(row, fields) {
  if (!row) return null;
  const o = typeof row.toJSON === "function" ? row.toJSON() : row;
  if (!fields) return o;
  const out = {};
  for (const f of fields) if (o[f] !== undefined) out[f] = o[f];
  return out;
}

/** Only the fields that actually changed between two snapshots. */
function diff(before, after) {
  const b = before || {}, a = after || {};
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  const ob = {}, oa = {};
  for (const k of keys) {
    const x = b[k] instanceof Date ? b[k].toISOString() : b[k];
    const y = a[k] instanceof Date ? a[k].toISOString() : a[k];
    if (String(x ?? "") !== String(y ?? "")) { ob[k] = b[k] ?? null; oa[k] = a[k] ?? null; }
  }
  return { before: ob, after: oa };
}

function ipOf(req) {
  if (!req) return null;
  const f = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  return (f || req.ip || req.socket?.remoteAddress || "").slice(0, 64) || null;
}

/**
 * Append one row. entry: { action, entity_type, entity_id, before, after,
 * tenant_id (defaults to req.tenantId), transaction }.
 */
async function log(req, entry = {}) {
  try {
    if (!entry.action) return null;
    const t = entry.transaction;
    const admin = req?.admin || {};
    const tenantId = entry.tenant_id !== undefined ? entry.tenant_id : (req?.tenantId ?? admin.tid ?? null);
    await run(
      "INSERT INTO audit_log (tenant_id, actor_id, actor_role, actor_name, action, entity_type, entity_id, `before`, `after`, ip, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,NOW())",
      {
        replacements: [
          tenantId == null ? null : Number(tenantId) || null,
          Number.isInteger(admin.id) ? admin.id : (entry.actor_id ?? null),
          String(entry.actor_role || admin.role || (admin.id ? "user" : "system")).slice(0, 40),
          String(entry.actor_name || admin.name || admin.email || (admin.id ? `#${admin.id}` : "system")).slice(0, 160),
          String(entry.action).slice(0, 80),
          entry.entity_type ? String(entry.entity_type).slice(0, 60) : null,
          entry.entity_id == null ? null : String(entry.entity_id).slice(0, 64),
          asJson(entry.before), asJson(entry.after), ipOf(req),
        ],
        ...(t ? { transaction: t } : {}),
      }
    );
    return true;
  } catch (e) {
    console.error("[audit_log]", entry && entry.action, e.message);
    return null;
  }
}

/**
 * Read the trail for one company: newest first, filtered by actor (id or name
 * fragment), entity type, entity id, action prefix and an inclusive date range.
 */
async function list(tenantId, f = {}) {
  const where = ["tenant_id = ?"];
  const args = [Number(tenantId)];
  if (f.actor) {
    if (/^\d+$/.test(String(f.actor))) { where.push("actor_id = ?"); args.push(Number(f.actor)); }
    else { where.push("actor_name LIKE ?"); args.push(`%${String(f.actor).replace(/[%_]/g, "")}%`); }
  }
  if (f.entity_type) { where.push("entity_type = ?"); args.push(String(f.entity_type)); }
  if (f.entity_id) { where.push("entity_id = ?"); args.push(String(f.entity_id)); }
  if (f.action) { where.push("action LIKE ?"); args.push(`${String(f.action).replace(/[%_]/g, "")}%`); }
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) { where.push("created_at >= ?"); args.push(`${f.from} 00:00:00`); }
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) { where.push("created_at <= ?"); args.push(`${f.to} 23:59:59`); }
  const limit = Math.min(500, Math.max(1, Number(f.limit) || 100));
  const offset = Math.max(0, Number(f.offset) || 0);
  const w = where.join(" AND ");
  const [rows] = await run(
    `SELECT id, tenant_id, actor_id, actor_role, actor_name, action, entity_type, entity_id, \`before\`, \`after\`, ip, created_at
       FROM audit_log WHERE ${w} ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`, { replacements: args });
  const [[cnt]] = await run(`SELECT COUNT(*) AS n FROM audit_log WHERE ${w}`, { replacements: args });
  const parse = (s) => { if (s == null) return null; try { return JSON.parse(s); } catch { return s; } };
  return {
    total: Number(cnt?.n || 0),
    rows: rows.map((r) => ({ ...r, before: parse(r.before), after: parse(r.after) })),
  };
}

/** Headline counts for the Audit Logs screen. */
async function stats(tenantId) {
  const [[r]] = await run(
    `SELECT
       SUM(created_at >= CURDATE()) AS today,
       COUNT(DISTINCT CASE WHEN created_at >= CURDATE() THEN actor_id END) AS actors_today,
       SUM(created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)) AS week,
       COUNT(DISTINCT entity_type) AS entity_types,
       COUNT(*) AS total
     FROM audit_log WHERE tenant_id = ?`, { replacements: [Number(tenantId)] });
  return {
    today: Number(r?.today || 0), actors_today: Number(r?.actors_today || 0),
    week: Number(r?.week || 0), entity_types: Number(r?.entity_types || 0), total: Number(r?.total || 0),
  };
}

module.exports = { log, list, stats, snap, diff, ensureTable };
