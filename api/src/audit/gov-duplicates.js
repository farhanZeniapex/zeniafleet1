"use strict";
/**
 * QA-2026-11b: READ-ONLY duplicate audit of the Government Contracts workspace.
 *
 *   node src/audit/gov-duplicates.js              every tenant, grouped by tenant
 *   TENANT_ID=1 node src/audit/gov-duplicates.js  one tenant
 *   node src/audit/gov-duplicates.js --json       machine-readable (up to 10 examples per check)
 *   node src/audit/gov-duplicates.js --json --full   every duplicate group, for a person to work through
 *
 * Safe on production:
 *   - it opens ONE connection from the app's own database settings (api/.env),
 *     marks the session READ ONLY and works inside a read-only transaction, so
 *     the database itself refuses any write;
 *   - every statement is checked to be a SELECT (or the two session settings)
 *     before it is sent;
 *   - it creates nothing, changes nothing and writes no file.
 *
 * Fast on large masters: each check is one GROUP BY or one keyed self-join.
 *
 * What it prints, per tenant: each check with how many duplicate groups it found
 * and up to 10 examples (ids and names). The tag in front says what happens next:
 *   [AUTO]    the dedupe script (src/repair/qa-2026-11-gov-dedupe.js) merges the
 *             ones that are exact and conflict-free; the rest need a person
 *   [PERSON]  report only, somebody decides
 *   [INFO]    context, not a defect
 */
require("../env");
const mysql = require("mysql2/promise");
const { makeLib } = require("./gov-dup-lib");

const JSON_OUT = process.argv.includes("--json");
const FULL = process.argv.includes("--full");
const MAX_EXAMPLES = 10;

function tenantFromEnv() {
  const raw = process.env.TENANT_ID;
  if (raw == null || String(raw).trim() === "") return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`TENANT_ID must be a whole number, got "${raw}"`);
  return n;
}

const READ_ONLY = /^\s*(SELECT|SET SESSION group_concat_max_len|SET SESSION TRANSACTION READ ONLY|START TRANSACTION READ ONLY|ROLLBACK)\b/i;

async function main() {
  const tenantId = tenantFromEnv();
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3307),
    user: process.env.DB_USER || "fleetops",
    password: process.env.DB_PASS || "fleetops_local",
    database: process.env.DB_NAME || "pulpit_fleet_ops",
    dateStrings: true,
  });
  const run = async (sql) => {
    if (!READ_ONLY.test(sql)) throw new Error("gov-duplicates is read-only and refused to send: " + sql.slice(0, 80));
    const [rows] = await conn.query(sql);
    return rows;
  };
  const started = Date.now();
  try {
    await run("SET SESSION TRANSACTION READ ONLY");
    await run("START TRANSACTION READ ONLY");
    const lib = makeLib({ run, tenantId });
    await lib.init();
    const { checks, skipped } = await lib.runAll();

    // tenants worth a section: anyone with a finding
    const tenants = new Map();
    for (const c of checks) for (const g of c.groups) {
      if (!tenants.has(g.tenant_id)) tenants.set(g.tenant_id, []);
    }
    if (tenantId != null && !tenants.has(tenantId)) tenants.set(tenantId, []);
    const out = { generated_at: new Date().toISOString(), database: process.env.DB_NAME || "pulpit_fleet_ops", tenant_filter: tenantId, read_only: true, took_ms: 0, tenants: {}, skipped };
    for (const tid of [...tenants.keys()].sort((a, b) => a - b)) {
      out.tenants[tid] = checks.map((c) => {
        const mine = c.groups.filter((g) => g.tenant_id === tid);
        return {
          key: c.key, title: c.title, action: c.action,
          groups: mine.length, records: mine.reduce((s, g) => s + (g.n || 0), 0),
          examples: (FULL ? mine : mine.slice(0, MAX_EXAMPLES)).map((g) => (JSON_OUT ? { ids: g.ids, text: g.text, ...(g.detail ? { detail: g.detail } : {}) } : g.text)),
        };
      });
    }
    out.took_ms = Date.now() - started;

    if (JSON_OUT) { console.log(JSON.stringify(out, null, 2)); return; }

    console.log(`Government duplicates audit (read-only)   database ${out.database}   ${tenantId == null ? "all tenants" : "tenant " + tenantId}   ${out.took_ms} ms`);
    const TAG = { auto: "[AUTO]  ", person: "[PERSON]", info: "[INFO]  " };
    for (const [tid, list] of Object.entries(out.tenants)) {
      console.log(`\n================ TENANT ${tid} ================`);
      const hits = list.filter((c) => c.groups > 0);
      const defects = hits.filter((c) => c.action !== "info");
      console.log(`${defects.length} check(s) found duplicates, ${list.length - hits.length} clean, ${hits.length - defects.length} for context.`);
      for (const c of hits) {
        console.log(`\n${TAG[c.action]} ${c.title}`);
        console.log(`          ${c.groups} group(s), ${c.records} record(s)   (${c.key})`);
        for (const e of c.examples) console.log(`            - ${e}`);
        if (!FULL && c.groups > c.examples.length) console.log(`            ... and ${c.groups - c.examples.length} more (run with --json --full for all)`);
      }
      const clean = list.filter((c) => c.groups === 0);
      if (clean.length) console.log(`\nClean: ${clean.map((c) => c.key).join(", ")}`);
    }
    if (!Object.keys(out.tenants).length) console.log("\nNo duplicates found in any tenant.");
    if (skipped.length) {
      console.log("\nSkipped (this database does not have the table or column yet):");
      for (const s of skipped) console.log(`  - ${s.key}: ${s.reason}`);
    }
    console.log("\nNothing was written. [AUTO] items: run `node src/repair/qa-2026-11-gov-dedupe.js` (dry run) to see what would be merged.");
  } finally {
    await conn.query("ROLLBACK").catch(() => {});
    await conn.end().catch(() => {});
  }
}

main().catch((e) => { console.error("[gov-duplicates] failed:", e.message); process.exitCode = 1; });
