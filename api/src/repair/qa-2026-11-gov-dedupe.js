"use strict";
/**
 * QA-2026-11b: merge the EXACT-SAFE duplicates of the Government Contracts
 * workspace. Everything else is listed for a person and left untouched.
 *
 *   node src/repair/qa-2026-11-gov-dedupe.js            dry run (default): shows what it would do, writes nothing
 *   node src/repair/qa-2026-11-gov-dedupe.js --apply    writes, in ONE transaction
 *   TENANT_ID=1 node src/repair/qa-2026-11-gov-dedupe.js   one tenant only
 *
 * What it merges, and nothing more:
 *   (a) billing cycles with the same month on one contract (also "Nov 2026" next
 *       to "November 2026"): invoices and payouts move to the oldest cycle, the
 *       emptied cycles are deleted. Run qa-2026-11-gov.js first on a database
 *       that has never had it; this picks up whatever appeared since.
 *   (b) a department, vendor, driver or vehicle that exists twice:
 *         department  same name (case, dots, spaces ignored), both government
 *         vendor      same name AND the same phone, PAN, GSTIN or bank account
 *         driver      same name AND the same phone or licence number
 *         vehicle     same registration (spaces and dashes ignored)
 *       and ONLY when no field has two different non-empty values. Every row in
 *       every table that points at the duplicate is re-pointed at the survivor
 *       (the list of pointing columns comes from the model associations and
 *       from information_schema, see REFS below), the survivor's empty fields
 *       are filled from the duplicate, the duplicate row is deleted and one line
 *       goes to audit_log with the full deleted row, so it can be rebuilt.
 *       A pair is left for a person when: a field conflicts, the duplicate is
 *       referenced from a column this script does not know to be safe, or the
 *       re-point would break a unique index.
 *   (c) the same vendor stint entered twice on a contract (same vendor, cab and
 *       start date, no conflicting field).
 *   (d) a logbook day entered twice with identical readings.
 *
 * What it never touches: near-names, conflicting fields, possible double
 * payouts, repeated invoices, overlapping deployments or enrolments, the sheet
 * section that was imported from two tabs. Those are money or judgement calls;
 * the run prints them with ids at the end.
 *
 * Guard: gross, received and payouts are summed per contract before and after.
 * If any contract's figure moves, or an invoice or payout row disappears, the
 * transaction is rolled back and the run fails.
 *
 * Idempotent: a second run finds nothing to merge.
 */
require("../env");
const { sequelize, base } = require("../db");
const audit = require("../services/audit");
const { makeLib, alnum, phone10, sqlAlnum } = require("../audit/gov-dup-lib");
const { normaliseMonthLabel, windowForLabel } = require("../services/gov-contract-reports").cycleHelpers;

const APPLY = process.argv.includes("--apply");
const MARK = "QA-2026-11b";
const TENANT = (() => {
  const raw = process.env.TENANT_ID;
  if (raw == null || String(raw).trim() === "") return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`TENANT_ID must be a whole number, got "${raw}"`);
  return n;
})();
const TW = (alias) => (TENANT == null ? "" : ` AND ${alias ? alias + "." : ""}tenant_id = ${TENANT}`);
const num = (v) => Number(v || 0);
const r2 = (v) => Math.round(num(v) * 100) / 100;

let T = null; // the one transaction
async function q(sql, replacements = {}) {
  const [rows] = await sequelize.query(sql, { replacements, transaction: T });
  return rows;
}
/** UPDATE / DELETE: returns the number of rows changed */
async function exec(sql, replacements = {}) {
  const [res] = await sequelize.query(sql, { replacements, transaction: T });
  return (res && (res.affectedRows ?? res.changedRows)) || 0;
}
const out = (s = "") => console.log(s);

// -----------------------------------------------------------------------------
// Where a master row is pointed at from.
//   REPOINT: columns known to hold this master's id, safe to move to the survivor.
//   BLOCK:   columns that hold it but carry their own balance or one-row-per-
//            owner state (wallets, rate cards, rental fleet state): a duplicate
//            that is used there is left for a person.
//   IGNORE:  columns whose name matches but hold something else.
// Any other column whose name matches PATTERN is treated as unknown: if the
// duplicate's id appears in it, the pair is not merged. Model associations
// (belongsTo the master) are added to REPOINT at run time.
// -----------------------------------------------------------------------------
const REFS = {
  customer: {
    table: "customers", pattern: /^(.*_)?(customer|client)_id$/, docOwner: "corporate_client", legacy: "customer",
    repoint: ["gov_contracts.customer_id", "gov_tenders.customer_id", "zoho_invoices.customer_id", "customer_contacts.customer_id",
      "customer_gst_registrations.customer_id", "corporate_invoices.client_id", "corporate_receipts.client_id", "corporate_trips.client_id",
      "corporate_guests.client_id", "crm_quotations.client_id", "crm_calls_visits.client_id", "crm_leads.converted_client_id",
      "vendor_recons.client_id", "money_ledger.customer_id", "fin_journal_lines.client_id", "client_users.customer_id",
      "client_cost_centres.customer_id", "client_messages.customer_id"],
    block: ["corporate_rate_cards.client_id", "etms_sites.customer_id", "etms_employees.customer_id", "etms_trips.customer_id", "etms_rosters.customer_id",
      "etms_shifts.customer_id", "etms_leaves.customer_id", "etms_escorts.customer_id", "etms_geofences.customer_id", "etms_incidents.customer_id", "etms_consents.customer_id"],
    ignore: ["zoho_invoices.zoho_customer_id", "trip_bookings_offline_visitor.ga_client_id"],
  },
  vendor: {
    table: "vendors", pattern: /^(.*_)?(vendor|owner)_id$/, docOwner: "core_vendor", legacy: "vendor",
    repoint: ["gov_contracts.vendor_id", "gov_contract_vendors.vendor_id", "gov_driver_enrolments.vendor_id", "gov_payouts.vendor_id",
      "drivers.vendor_id", "fleet_vehicles.vendor_id", "fin_expenses.vendor_id", "bank_payouts.vendor_id", "corporate_vendor_bills.vendor_id",
      "corporate_trips.vendor_id", "vendor_recons.vendor_id", "etms_trips.vendor_id", "etms_escorts.vendor_id", "fin_journal_lines.vendor_id",
      "money_ledger.vendor_id", "rental_owner_settlements.owner_id"],
    block: ["rental_vendor_wallet.vendor_id", "rental_wallet_ledger.vendor_id", "rental_partners.vendor_id", "rental_duty_offers.vendor_id",
      "rental_duty_push.assigned_vendor_id", "etms_vendor_availability.vendor_id", "rental_vehicle_ownership.owner_id"],
    ignore: ["documents.owner_id"],
  },
  driver: {
    table: "drivers", pattern: /^(.*_)?driver_id$/, docOwner: "core_driver", legacy: "driver",
    repoint: ["gov_driver_enrolments.driver_id", "gov_payment_lines.driver_id", "gov_payouts.driver_id", "gov_vehicle_deployments.driver_id",
      "corporate_trips.driver_id", "corporate_invoice_lines.driver_id", "bank_payouts.driver_id", "etms_trips.driver_id", "etms_gps_pings.driver_id",
      "fin_expenses.driver_id", "fin_journal_lines.driver_id", "money_ledger.driver_id", "fleet_vehicles.assigned_driver_id",
      "trip_bookings_offline.assign_driver_id", "vendors.default_driver_id", "vendors.driver_id"],
    block: ["driver_wallet_txns.driver_id"],
    ignore: [],
    // the driver app keeps its sign-in and push tokens by role + id
    polymorphicBlock: [{ table: "etms_app_otps", idCol: "identity_id", roleCol: "role", role: "drv" }, { table: "etms_push_tokens", idCol: "identity_id", roleCol: "role", role: "drv" }],
  },
  vehicle: {
    table: "fleet_vehicles", pattern: /^(.*_)?vehicle_id$/, docOwner: "core_vehicle", legacy: "vehicle",
    repoint: ["gov_vehicle_deployments.vehicle_id", "gov_payment_lines.vehicle_id", "gov_payouts.vehicle_id", "corporate_trips.vehicle_id",
      "etms_trips.vehicle_id", "fin_expenses.vehicle_id", "fin_journal_lines.vehicle_id", "drivers.assigned_vehicle_id",
      "trip_bookings_offline.assign_vehicle_id", "vendors.default_vehicle_id"],
    block: ["trip_bookings_offline.vehicle_id", "trip_bookings_offline_visitor.vehicle_id", "rental_bookings.vehicle_id", "rental_gps_devices.vehicle_id",
      "rental_vehicle_config.vehicle_id", "rental_vehicle_ownership.vehicle_id", "rental_vehicle_state.vehicle_id", "rental_alerts.vehicle_id",
      "rental_challans.vehicle_id", "rental_duty_push.vehicle_id", "rental_fuel_txns.vehicle_id", "rental_gps_pings.vehicle_id", "rental_incidents.vehicle_id",
      "rental_inquiries.vehicle_id", "rental_inspections.vehicle_id", "rental_maintenance.vehicle_id", "rental_onboarding.vehicle_id", "rental_quotes.vehicle_id",
      "rental_rate_plans.vehicle_id"],
    ignore: [],
  },
};

// What makes two master rows "the same one", and which fields are allowed to differ.
const ENTITIES = {
  customer: {
    label: "department", keySql: sqlAlnum("t.name"), where: "t.segment = 'government'", minLen: 3,
    strong: null, // an institution's name is its identity
    soft: ["name", "status", "contract_status"],
    show: (r) => `${r.name}${r.sub_dept ? " / " + r.sub_dept : ""}${r.city ? " / " + r.city : ""}`,
  },
  vendor: {
    label: "vendor", keySql: sqlAlnum("t.name"), where: "1=1", minLen: 3,
    strong: (r) => [phone10(r.phone), alnum(r.pan), alnum(r.gstin), alnum(r.bank_account)].filter((x) => x && x.length >= 6),
    soft: ["name", "vendor_code", "status", "vendor_status"],
    show: (r) => `${r.name}${r.phone ? " / " + r.phone : ""}`,
  },
  driver: {
    label: "driver", keySql: sqlAlnum("t.name"), where: "1=1", minLen: 3,
    strong: (r) => [phone10(r.phone_number), alnum(r.licence_number)].filter((x) => x && x.length >= 5),
    soft: ["name", "driver_code", "status", "driver_status", "availability"],
    show: (r) => `${r.name}${r.phone_number ? " / " + r.phone_number : ""}`,
  },
  vehicle: {
    label: "vehicle", keySql: sqlAlnum("t.registration_number"), where: "1=1", minLen: 4,
    strong: null, // the registration is the vehicle
    soft: ["registration_number", "registration_norm", "status", "veh_status", "availability"],
    show: (r) => r.registration_number,
  },
};
const ALWAYS_SOFT = ["id", "tenant_id", "created_at", "updated_at"];

/** a field value in a comparable form; "" means empty */
function normVal(col, v) {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 19);
  if (Buffer.isBuffer(v)) return v.toString("hex");
  if (typeof v === "object") { const s = JSON.stringify(v); return s === "[]" || s === "{}" || s === "null" ? "" : s; }
  const s = String(v).trim();
  if (s === "" || s === "[]" || s === "{}" || s === "null") return "";
  if (/phone|mobile/.test(col)) return phone10(s) || s;
  if (/gstin|^pan$|licence|registration|bank_account|ifsc/.test(col)) return alnum(s);
  if (/^-?\d+(\.\d+)?$/.test(s)) return String(Number(s));
  return s.replace(/\s+/g, " ").toUpperCase();
}
const isBlank = (v) => v == null || (typeof v === "string" && v.trim() === "");

function conflictsBetween(a, b, soft) {
  const bad = [];
  for (const col of Object.keys(a)) {
    if (ALWAYS_SOFT.includes(col) || soft.includes(col)) continue;
    const x = normVal(col, a[col]), y = normVal(col, b[col]);
    if (x !== "" && y !== "" && x !== y) bad.push(col);
  }
  return bad;
}

// ---------------- per-contract totals: the guard ----------------
async function contractTotals() {
  const inv = await q(`SELECT tenant_id, contract_id, COUNT(*) n, ROUND(SUM(IFNULL(gross,0)),2) gross, ROUND(SUM(IFNULL(received,0)),2) received FROM gov_invoices WHERE 1=1${TW("")} GROUP BY tenant_id, contract_id`);
  const pay = await q(`SELECT tenant_id, contract_id, COUNT(*) n, ROUND(SUM(IFNULL(amount,0)),2) paid FROM gov_payouts WHERE 1=1${TW("")} GROUP BY tenant_id, contract_id`);
  const m = new Map();
  const at = (r) => { const k = `${r.tenant_id}|${r.contract_id}`; if (!m.has(k)) m.set(k, { gross: 0, received: 0, paid: 0, invoices: 0, payouts: 0 }); return m.get(k); };
  for (const r of inv) { const x = at(r); x.gross = num(r.gross); x.received = num(r.received); x.invoices = Number(r.n); }
  for (const r of pay) { const x = at(r); x.paid = num(r.paid); x.payouts = Number(r.n); }
  return m;
}
function sumTotals(m) {
  const s = { contracts: m.size, gross: 0, received: 0, paid: 0, invoices: 0, payouts: 0 };
  for (const x of m.values()) { s.gross += x.gross; s.received += x.received; s.paid += x.paid; s.invoices += x.invoices; s.payouts += x.payouts; }
  s.gross = r2(s.gross); s.received = r2(s.received); s.paid = r2(s.paid);
  return s;
}
function compareTotals(before, after) {
  const bad = [];
  for (const k of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(k) || { gross: 0, received: 0, paid: 0, invoices: 0, payouts: 0 };
    const a = after.get(k) || { gross: 0, received: 0, paid: 0, invoices: 0, payouts: 0 };
    for (const f of ["gross", "received", "paid", "invoices", "payouts"]) {
      if (Math.abs(b[f] - a[f]) > 0.005) bad.push(`tenant|contract ${k}: ${f} ${b[f]} -> ${a[f]}`);
    }
  }
  return bad;
}

async function writeAudit(entry) {
  if (!APPLY) return; // a dry run writes nothing, not even a row that would be rolled back
  const okRow = await audit.log(null, { ...entry, actor_role: "system", actor_name: `repair ${MARK} gov-dedupe`, transaction: T });
  if (okRow !== true) throw new Error("could not write the merge line to audit_log: nothing is merged without its record");
}

// =============================================================================
// (a) duplicate cycles
// =============================================================================
async function mergeCycles(lib, log) {
  if (!lib.has("gov_cycles", "contract_id", "month_label")) { log.skipped.push("cycles: gov_cycles not in this database"); return; }
  const rows = await q(`SELECT id, tenant_id, contract_id, month_label, period_from, period_to FROM gov_cycles WHERE month_label IS NOT NULL AND month_label <> ''${TW("")} ORDER BY id FOR UPDATE`);
  const groups = new Map();
  for (const r of rows) {
    const norm = normaliseMonthLabel(r.month_label) || String(r.month_label).trim().toUpperCase();
    const k = `${r.tenant_id}|${r.contract_id}|${norm}`;
    if (!groups.has(k)) groups.set(k, { norm: normaliseMonthLabel(r.month_label), list: [] });
    groups.get(k).list.push(r);
  }
  // every government table that files rows under a cycle (gov_invoices, gov_payouts, and any later one)
  const schema = lib.schemaOf();
  const children = [...schema.entries()].filter(([t, cols]) => t !== "gov_cycles" && ((t.startsWith("gov_") && cols.has("cycle_id")) || cols.has("gov_cycle_id")))
    .map(([t, cols]) => ({ table: t, column: cols.has("gov_cycle_id") ? "gov_cycle_id" : "cycle_id" }));
  for (const g of groups.values()) {
    if (g.list.length < 2) continue;
    const [keep, ...drop] = g.list;
    const dropIds = drop.map((d) => d.id);
    const moved = {};
    for (const ch of children) {
      const n = await exec(`UPDATE \`${ch.table}\` SET \`${ch.column}\` = :keep WHERE \`${ch.column}\` IN (:ids)`, { keep: keep.id, ids: dropIds });
      if (n) moved[`${ch.table}.${ch.column}`] = n;
    }
    const patch = {};
    const win = drop.find((d) => d.period_from && d.period_to);
    if ((!keep.period_from || !keep.period_to) && win) { patch.period_from = win.period_from; patch.period_to = win.period_to; }
    if (g.norm && g.norm !== keep.month_label) patch.month_label = g.norm;
    if (Object.keys(patch).length) {
      await exec(`UPDATE gov_cycles SET ${Object.keys(patch).map((k) => `\`${k}\` = :${k}`).join(", ")} WHERE id = :id`, { ...patch, id: keep.id });
    }
    await exec("DELETE FROM gov_cycles WHERE id IN (:ids)", { ids: dropIds });
    log.cycles.push({ contract: keep.contract_id, label: g.norm || keep.month_label, keep: keep.id, deleted: dropIds, moved });
    await writeAudit({ tenant_id: keep.tenant_id, action: "gov.dedupe_cycles_merged", entity_type: "gov_cycle", entity_id: keep.id, before: { deleted_cycles: drop }, after: { kept: keep.id, moved, patch } });
  }
}

// =============================================================================
// (c) the same vendor stint twice
// =============================================================================
async function mergeStints(lib, log) {
  if (!lib.has("gov_contract_vendors", "contract_id", "name", "vehicle_no", "from_date")) { log.skipped.push("stints: gov_contract_vendors not in this database"); return; }
  const groups = await lib.groups("gov_contract_vendors", `CONCAT(t.contract_id, '#', ${sqlAlnum("t.name")}, '#', ${sqlAlnum("t.vehicle_no")}, '#', t.from_date)`, { label: "t.name" });
  for (const g of groups) {
    const ids = String(g.ids).split(",").map(Number);
    const rows = await q("SELECT * FROM gov_contract_vendors WHERE id IN (:ids) ORDER BY id FOR UPDATE", { ids });
    const [keep, ...drop] = rows;
    const bad = [...new Set(drop.flatMap((d) => conflictsBetween(keep, d, ["name", "vehicle_no"])))];
    if (bad.length) { log.person.push(`stints ${ids.join(", ")} on contract ${keep.contract_id} (${keep.name}): same vendor, cab and start date but different ${bad.join(", ")}`); continue; }
    const patch = {};
    for (const col of Object.keys(keep)) {
      if (ALWAYS_SOFT.includes(col) || !isBlank(keep[col])) continue;
      const donor = drop.find((d) => !isBlank(d[col]));
      if (donor) patch[col] = donor[col];
    }
    if (Object.keys(patch).length) await exec(`UPDATE gov_contract_vendors SET ${Object.keys(patch).map((k) => `\`${k}\` = :${k}`).join(", ")} WHERE id = :id`, { ...patch, id: keep.id });
    await exec("DELETE FROM gov_contract_vendors WHERE id IN (:ids)", { ids: drop.map((d) => d.id) });
    log.stints.push({ contract: keep.contract_id, vendor: keep.name, keep: keep.id, deleted: drop.map((d) => d.id), filled: Object.keys(patch) });
    await writeAudit({ tenant_id: keep.tenant_id, action: "gov.dedupe_stint_merged", entity_type: "gov_contract_vendor", entity_id: keep.id, before: { deleted: drop }, after: { kept: keep.id, filled: patch } });
  }
}

// =============================================================================
// (d) a logbook day entered twice with identical readings
// =============================================================================
async function mergeLogbook(lib, log) {
  if (!lib.has("gov_logbook_entries", "deployment_id", "log_date", "start_km", "end_km")) { log.skipped.push("logbook: gov_logbook_entries not in this database"); return; }
  const groups = (await lib.logbookGroups()).filter((g) => g.exact);
  const hasMedia = lib.has("gov_logbook_media", "entry_id");
  const hasDocs = lib.has("documents", "owner_type", "owner_id");
  for (const g of groups) {
    const rows = await q("SELECT * FROM gov_logbook_entries WHERE id IN (:ids) ORDER BY id FOR UPDATE", { ids: g.ids });
    // the row that already carries photos or the signed sheet keeps them; otherwise the first one typed
    let keep = rows[0];
    if (hasDocs) {
      const docs = await q("SELECT owner_id, COUNT(*) n FROM documents WHERE owner_type = 'gov_logbook_entry' AND owner_id IN (:ids) GROUP BY owner_id ORDER BY n DESC, owner_id", { ids: g.ids });
      if (docs.length) keep = rows.find((r) => r.id === Number(docs[0].owner_id)) || keep;
    }
    const drop = rows.filter((r) => r.id !== keep.id);
    const dropIds = drop.map((d) => d.id);
    const moved = {};
    if (hasMedia) { const n = await exec("UPDATE gov_logbook_media SET entry_id = :keep WHERE entry_id IN (:ids)", { keep: keep.id, ids: dropIds }); if (n) moved["gov_logbook_media.entry_id"] = n; }
    if (hasDocs) { const n = await exec("UPDATE documents SET owner_id = :keep WHERE owner_type = 'gov_logbook_entry' AND owner_id IN (:ids)", { keep: keep.id, ids: dropIds }); if (n) moved["documents.owner_id"] = n; }
    // a flag ticked on either copy stays ticked
    const flags = ["photo_start", "photo_end", "officer_signed", "user_signed", "driver_signed"].filter((f) => f in keep);
    const patch = {};
    for (const f of flags) if (!num(keep[f]) && drop.some((d) => num(d[f]))) patch[f] = 1;
    if (Object.keys(patch).length) await exec(`UPDATE gov_logbook_entries SET ${Object.keys(patch).map((k) => `\`${k}\` = :${k}`).join(", ")} WHERE id = :id`, { ...patch, id: keep.id });
    await exec("DELETE FROM gov_logbook_entries WHERE id IN (:ids)", { ids: dropIds });
    log.logbook.push({ deployment: g.deployment_id, date: g.log_date, keep: keep.id, deleted: dropIds, moved });
    await writeAudit({ tenant_id: keep.tenant_id, action: "gov.dedupe_logbook_merged", entity_type: "gov_logbook_entry", entity_id: keep.id, before: { deleted: drop }, after: { kept: keep.id, moved, patch } });
  }
}

// =============================================================================
// (b) masters
// =============================================================================
/** every column that may hold this master's id, classed repoint / block / unknown */
function discoverRefs(lib, kind) {
  const R = REFS[kind];
  const schema = lib.schemaOf();
  const repoint = new Set(R.repoint), block = new Set(R.block), ignore = new Set(R.ignore);
  // model associations: belongsTo this master is a confirmed pointer
  for (const m of Object.values(base.models)) {
    for (const a of Object.values(m.associations || {})) {
      if (a.associationType !== "BelongsTo" || a.target.getTableName() !== R.table) continue;
      const ref = `${m.getTableName()}.${a.foreignKey}`;
      if (!block.has(ref) && !ignore.has(ref)) repoint.add(ref);
    }
  }
  const refs = [];
  for (const [table, cols] of schema) {
    for (const col of cols) {
      const ref = `${table}.${col}`;
      const named = R.pattern.test(col);
      if (!named && !repoint.has(ref) && !block.has(ref)) continue;
      if (ignore.has(ref)) continue;
      if (table === R.table && col === "id") continue;
      refs.push({ table, column: col, ref, cls: repoint.has(ref) ? "repoint" : block.has(ref) ? "block" : "unknown", tenant: cols.has("tenant_id") });
    }
  }
  return refs;
}

async function uniqueIndexes(table, column) {
  const rows = await q(
    `SELECT INDEX_NAME AS name, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :table AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
      GROUP BY INDEX_NAME HAVING FIND_IN_SET(:column, GROUP_CONCAT(COLUMN_NAME)) > 0`, { table, column });
  return rows.map((r) => ({ name: r.name, cols: String(r.cols).split(",") }));
}

async function mergeMasters(lib, kind, log) {
  const E = ENTITIES[kind], R = REFS[kind];
  const schema = lib.schemaOf();
  if (!schema.has(R.table)) { log.skipped.push(`${E.label}s: ${R.table} not in this database`); return; }
  const groups = await lib.groups(R.table, E.keySql, { where: E.where, label: "t.id", minLen: E.minLen });
  if (!groups.length) return;
  const allIds = [...new Set(groups.flatMap((g) => String(g.ids).split(",").map(Number)))];
  const rowsById = new Map();
  for (let i = 0; i < allIds.length; i += 500) {
    for (const r of await q(`SELECT * FROM \`${R.table}\` WHERE id IN (:ids) FOR UPDATE`, { ids: allIds.slice(i, i + 500) })) rowsById.set(Number(r.id), r);
  }
  const refs = discoverRefs(lib, kind);
  // generated columns (fleet_vehicles.registration_norm ...) are computed by the database and cannot be written
  const generated = new Set((await q("SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND EXTRA LIKE '%GENERATED%'", { t: R.table })).map((r) => r.c));
  // how often each candidate is pointed at, one query per pointing column
  const uses = new Map(); // id -> [{ref, cls, n}]
  for (const ref of refs) {
    for (let i = 0; i < allIds.length; i += 500) {
      const part = allIds.slice(i, i + 500);
      const rows = await q(`SELECT \`${ref.column}\` AS id, ${ref.tenant ? "tenant_id" : "NULL"} AS tid, COUNT(*) AS n FROM \`${ref.table}\` WHERE \`${ref.column}\` IN (:ids) GROUP BY \`${ref.column}\`${ref.tenant ? ", tenant_id" : ""}`, { ids: part });
      for (const r of rows) {
        const row = rowsById.get(Number(r.id));
        if (!row || (r.tid != null && Number(r.tid) !== Number(row.tenant_id))) continue; // another tenant's row with the same number
        if (!uses.has(row.id)) uses.set(row.id, []);
        uses.get(row.id).push({ ...ref, n: Number(r.n) });
      }
    }
  }
  const poly = [];
  for (const p of R.polymorphicBlock || []) if (lib.has(p.table, p.idCol, p.roleCol)) poly.push(p);
  const hasDocs = R.docOwner && lib.has("documents", "owner_type", "owner_id");
  const hasLegacy = R.legacy && lib.has("legacy_id_map", "entity", "new_id");

  for (const g of groups) {
    const ids = String(g.ids).split(",").map(Number);
    const rows = ids.map((id) => rowsById.get(id)).filter(Boolean);
    if (rows.length < 2) continue;
    const refCount = (r) => (uses.get(r.id) || []).reduce((s, u) => s + u.n, 0);
    const active = (r) => (r.status === 0 || r.status === false || /inactive|blocked/i.test(String(r.vendor_status || r.driver_status || r.veh_status || "")) ? 0 : 1);
    // the survivor is the row the business already uses most
    const sorted = rows.slice().sort((a, b) => active(b) - active(a) || refCount(b) - refCount(a) || a.id - b.id);
    const keep = { ...sorted[0] };
    const names = rows.map((r) => `${r.id} ${E.show(r)}`).join(" | ");
    for (const lose of sorted.slice(1)) {
      const why = [];
      if (E.strong) {
        const a = new Set(E.strong(keep)), shared = E.strong(lose).some((x) => a.has(x));
        if (!shared) why.push(kind === "vendor" ? "same name but no shared phone, PAN, GSTIN or bank account" : "same name but no shared phone or licence");
      }
      const bad = conflictsBetween(keep, lose, E.soft);
      if (bad.length) why.push(`different ${bad.join(", ")}`);
      const mine = uses.get(lose.id) || [];
      const blockers = mine.filter((u) => u.cls !== "repoint");
      if (blockers.length) why.push(`used in ${blockers.map((u) => `${u.ref} (${u.n}${u.cls === "unknown" ? ", not a column this script knows" : ""})`).join(", ")}`);
      for (const p of poly) {
        const [x] = await q(`SELECT COUNT(*) n FROM \`${p.table}\` WHERE \`${p.idCol}\` = :id AND \`${p.roleCol}\` = :role`, { id: lose.id, role: p.role });
        if (Number(x.n)) why.push(`has ${x.n} row(s) in ${p.table}`);
      }
      // a re-point must not land two rows on one unique key
      if (!why.length) {
        for (const u of mine) {
          for (const ix of await uniqueIndexes(u.table, u.column)) {
            const others = ix.cols.filter((c) => c !== u.column);
            const on = others.map((c) => `a.\`${c}\` = b.\`${c}\``).join(" AND ") || "1=1";
            const [hit] = await q(`SELECT COUNT(*) n FROM \`${u.table}\` a JOIN \`${u.table}\` b ON ${on} WHERE a.\`${u.column}\` = :lose AND b.\`${u.column}\` = :keep`, { lose: lose.id, keep: keep.id });
            if (Number(hit.n)) why.push(`both are on the same ${u.table} row set (unique index ${ix.name})`);
          }
        }
      }
      if (why.length) { log.person.push(`${E.label} ${lose.id} and ${keep.id} (${names}): ${why.join("; ")}`); continue; }

      // ---- merge lose into keep ----
      const moved = {};
      for (const u of mine) {
        const n = await exec(`UPDATE \`${u.table}\` SET \`${u.column}\` = :keep WHERE \`${u.column}\` = :lose${u.tenant ? " AND tenant_id = :tid" : ""}`, { keep: keep.id, lose: lose.id, tid: lose.tenant_id });
        if (n) moved[u.ref] = n;
      }
      if (hasDocs) { const n = await exec("UPDATE documents SET owner_id = :keep WHERE owner_type = :ot AND owner_id = :lose AND tenant_id = :tid", { keep: keep.id, lose: lose.id, ot: R.docOwner, tid: lose.tenant_id }); if (n) moved["documents.owner_id"] = n; }
      if (hasLegacy) { const n = await exec("UPDATE legacy_id_map SET new_id = :keep WHERE entity = :e AND new_id = :lose", { keep: keep.id, lose: lose.id, e: R.legacy }); if (n) moved["legacy_id_map.new_id"] = n; }
      await exec(`DELETE FROM \`${R.table}\` WHERE id = :id AND tenant_id = :tid`, { id: lose.id, tid: lose.tenant_id });
      // the survivor takes what only the duplicate knew
      const fill = {};
      for (const col of Object.keys(keep)) {
        if (ALWAYS_SOFT.includes(col) || E.soft.includes(col) || generated.has(col)) continue;
        if (isBlank(keep[col]) && !isBlank(lose[col])) fill[col] = lose[col];
      }
      if (Object.keys(fill).length) {
        const vals = Object.fromEntries(Object.entries(fill).map(([k, v]) => [k, v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v]));
        await exec(`UPDATE \`${R.table}\` SET ${Object.keys(vals).map((k) => `\`${k}\` = :${k}`).join(", ")}${schema.get(R.table).has("updated_at") ? ", updated_at = NOW()" : ""} WHERE id = :__id`, { ...vals, __id: keep.id });
        Object.assign(keep, fill);
      }
      log.masters.push({ kind: E.label, keep: keep.id, deleted: lose.id, name: E.show(keep), moved, filled: Object.keys(fill) });
      await writeAudit({ tenant_id: lose.tenant_id, action: `gov.dedupe_${kind}_merged`, entity_type: kind, entity_id: keep.id, before: lose, after: { merged_into: keep.id, moved, filled: fill } });
    }
  }
}

// =============================================================================
async function main() {
  await sequelize.authenticate();
  out(`[${MARK} gov-dedupe] ${APPLY ? "APPLY" : "DRY RUN (pass --apply to write)"}   ${TENANT == null ? "all tenants" : "tenant " + TENANT}`);
  if (APPLY) await audit.ensureTable(); // before the transaction: creating a table would commit it
  T = await sequelize.transaction();
  const log = { cycles: [], stints: [], logbook: [], masters: [], person: [], skipped: [] };
  try {
    const lib = makeLib({ run: (sql) => q(sql), tenantId: TENANT });
    await lib.init();
    const before = await contractTotals();
    const b = sumTotals(before);
    out(`\n[before] contracts with money ${b.contracts}   invoices ${b.invoices}   gross ${b.gross.toFixed(2)}   received ${b.received.toFixed(2)}   payouts ${b.payouts}   paid out ${b.paid.toFixed(2)}`);

    await mergeCycles(lib, log);
    await mergeStints(lib, log);
    await mergeLogbook(lib, log);
    for (const kind of ["customer", "vendor", "driver", "vehicle"]) await mergeMasters(lib, kind, log);

    out(`\n(a) duplicate cycles merged: ${log.cycles.length}`);
    for (const c of log.cycles) out(`    contract ${c.contract} ${c.label}: kept cycle ${c.keep}, deleted ${c.deleted.join(", ")}, moved ${JSON.stringify(c.moved)}`);
    out(`(b) duplicate masters merged: ${log.masters.length}`);
    for (const m of log.masters) out(`    ${m.kind} ${m.deleted} into ${m.keep} (${m.name}): moved ${JSON.stringify(m.moved)}${m.filled.length ? ", filled " + m.filled.join(", ") : ""}`);
    out(`(c) duplicate vendor stints merged: ${log.stints.length}`);
    for (const s of log.stints) out(`    contract ${s.contract} ${s.vendor}: kept stint ${s.keep}, deleted ${s.deleted.join(", ")}`);
    out(`(d) identical logbook days merged: ${log.logbook.length}`);
    for (const l of log.logbook) out(`    deployment ${l.deployment} ${l.date}: kept entry ${l.keep}, deleted ${l.deleted.join(", ")}`);
    if (log.skipped.length) { out("\nSkipped:"); for (const s of log.skipped) out(`    ${s}`); }

    // ---- the guard ----
    const after = await contractTotals();
    const a = sumTotals(after);
    out(`\n[after]  contracts with money ${a.contracts}   invoices ${a.invoices}   gross ${a.gross.toFixed(2)}   received ${a.received.toFixed(2)}   payouts ${a.payouts}   paid out ${a.paid.toFixed(2)}`);
    const moved = compareTotals(before, after);
    if (moved.length) throw new Error(`contract totals changed, nothing is written:\n  ${moved.slice(0, 20).join("\n  ")}`);
    out("Guard passed: gross, received and payouts are unchanged on every contract.");

    // ---- everything that is NOT merged: for a person ----
    out("\n================ LEFT FOR A PERSON (nothing below was changed) ================");
    if (log.person.length) {
      out(`\nLooked like the same record but not safe to merge automatically: ${log.person.length}`);
      for (const p of log.person) out(`    - ${p}`);
    }
    const { checks } = await lib.runAll();
    for (const c of checks) {
      if (!c.groups.length || c.action === "info") continue;
      const records = c.groups.reduce((s, g) => s + (g.n || 0), 0);
      out(`\n${c.title}: ${c.groups.length} group(s), ${records} record(s)   (${c.key})`);
      for (const g of c.groups.slice(0, 5)) out(`    - ${String(g.text).slice(0, 400)}`);
      if (c.groups.length > 5) out(`    ... and ${c.groups.length - 5} more: node src/audit/gov-duplicates.js --json --full`);
    }

    const total = log.cycles.length + log.stints.length + log.logbook.length + log.masters.length;
    if (APPLY) { await T.commit(); out(`\n[${MARK} gov-dedupe] APPLIED: ${total} merge(s) written, each with a line in audit_log (action gov.dedupe_*).`); }
    else { await T.rollback(); out(`\n[${MARK} gov-dedupe] dry run: ${total} merge(s) would be made. Nothing was written. Re-run with --apply.`); }
  } catch (e) {
    await T.rollback().catch(() => {});
    console.error(`\n[${MARK} gov-dedupe] FAILED, rolled back:`, e.message);
    process.exitCode = 1;
  }
  await sequelize.close();
}

main().catch((e) => { console.error(`[${MARK} gov-dedupe] could not start:`, e.message); process.exitCode = 1; });
