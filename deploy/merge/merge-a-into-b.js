#!/usr/bin/env node
"use strict";
/**
 * Merge the fleets server's database (A, zenia_fleets) INTO the admin server's
 * database (B, fleet_ops), which becomes the one ZeniaFleets platform.
 *
 * The one rule: nothing on B is changed or removed. The tool only INSERTS rows
 * from A that B does not have. Rows B already has (same primary key) are never
 * touched; when A's copy differs it is listed as a conflict for the owner.
 *
 *   SRC_DB=rh_a DST_DB=rh_b MODE=dry   node merge-a-into-b.js   # rehearse: runs, reports, rolls back
 *   SRC_DB=rh_a DST_DB=rh_b MODE=apply node merge-a-into-b.js   # same, then commits
 *
 * Both databases must be on the same MySQL server (on the platform server,
 * load A's dump into a scratch database first). Connection: DB_HOST, DB_PORT,
 * DB_USER, DB_PASS (or API_DIR=<api dir> to read them from its .env).
 * B's schema must already be up to date (deploy the code and run its migrate
 * chain on B before merging), so every A table and column exists on B.
 *
 * Proof printed at the end:
 *   1. every B table has at least as many rows as before;
 *   2. the tables that hold Pulpit's live prices, coupons and enquiries have
 *      the same CHECKSUM as before (B_WINS below);
 *   3. per table: rows added, rows already there, conflicts, skipped rows.
 * The report is also written as JSON (REPORT=<file>, default merge-report.json).
 */
const path = require("path");
const fs = require("fs");

const API_DIR = process.env.API_DIR || path.join(__dirname, "../../api");
if (fs.existsSync(path.join(API_DIR, "src/env.js"))) require(path.join(API_DIR, "src/env"));
const mysql = require(path.join(API_DIR, "node_modules/mysql2/promise"));

const SRC = process.env.SRC_DB;
const DST = process.env.DST_DB;
const MODE = process.env.MODE || "dry";
const REPORT = process.env.REPORT || "merge-report.json";
if (!SRC || !DST || SRC === DST) { console.error("Set SRC_DB (the fleets copy) and DST_DB (the admin server database), and they must differ."); process.exit(1); }
if (!["dry", "apply"].includes(MODE)) { console.error("MODE must be dry or apply."); process.exit(1); }

/* ------------------------------------------------------------------ rules ---
 * B_WINS: B is the live source for these. Nothing from A is added, not even
 * rows B lacks (A's unreleased local fare card must not go live by accident).
 * Their checksums are compared before and after as proof they were untouched. */
const B_WINS = [
  "website_outstation_trip_fare", "website_outstation_trip_fare_cities", "website_outstation_trip_fare_fixed_cities",
  "website_local_trip_fare", "website_local_trip_fare_ranges", "website_rental_trip_fare", "website_rental_trip_fare_ranges",
  "fare_state_cards", "vehicle_types", "driver_allowances",
  "coupon_code", "promo_issuance",
  "trip_bookings_offline_visitor", "trip_bookings_offline", "booking_history", "booking_refunds",
  "tenants", "tenant_subscriptions", "plans", "entitlements",
  "notif_providers", "notif_carousels",
];
/* SKIP: never copied. Box-sealed secrets, message logs, one-time codes and
 * login logs belong to the server that made them; the catalogue (events,
 * templates, rules) is re-seeded on B from code by its migrate chain. */
const SKIP = [
  "notif_outbox", "notif_events", "notif_templates", "notif_rules", "notif_optouts_log",
  "auth_otps", "rider_otps", "admin_login_attempts", "SequelizeMeta",
];
/* Rows the owner decided not to bring across, as "table:id,id". Example:
 * EXCLUDE="rider_users:5,6;drivers:392" */
const EXCLUDE = new Map();
for (const part of String(process.env.EXCLUDE || "").split(";").map((s) => s.trim()).filter(Boolean)) {
  const [t, ids] = part.split(":");
  EXCLUDE.set(t.trim(), new Set(String(ids || "").split(",").map((x) => x.trim()).filter(Boolean)));
}

const q = (id) => "`" + String(id).replace(/`/g, "``") + "`";

async function tablesOf(c, db) {
  const [r] = await c.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'", [db]);
  return new Set(r.map((x) => x.t || x.TABLE_NAME));
}
// Generated columns are computed by MySQL and cannot be inserted; they are left out.
async function columnsOf(c, db, t) {
  const [r] = await c.query("SELECT column_name AS c, extra AS e FROM information_schema.columns WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position", [db, t]);
  return r.filter((x) => !/GENERATED/i.test(String(x.e || x.EXTRA || ""))).map((x) => x.c || x.COLUMN_NAME);
}
async function primaryKeyOf(c, db, t) {
  const [r] = await c.query(
    "SELECT column_name AS c FROM information_schema.key_column_usage WHERE table_schema = ? AND table_name = ? AND constraint_name = 'PRIMARY' ORDER BY ordinal_position",
    [db, t],
  );
  return r.map((x) => x.c || x.COLUMN_NAME);
}
async function countOf(c, db, t) {
  const [[r]] = await c.query(`SELECT COUNT(*) AS n FROM ${q(db)}.${q(t)}`);
  return Number(r.n);
}
async function checksumOf(c, db, t) {
  const [[r]] = await c.query(`CHECKSUM TABLE ${q(db)}.${q(t)}`);
  return r.Checksum == null ? null : String(r.Checksum);
}

(async () => {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST || "127.0.0.1", port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASS, multipleStatements: false, dateStrings: true,
  });
  const report = { mode: MODE, src: SRC, dst: DST, started_at: new Date().toISOString(), tables: {}, problems: [] };

  const srcTables = await tablesOf(c, SRC);
  const dstTables = await tablesOf(c, DST);
  const missingOnB = [...srcTables].filter((t) => !dstTables.has(t) && !SKIP.includes(t));
  if (missingOnB.length) {
    console.error(`B is missing ${missingOnB.length} table(s) that A has: ${missingOnB.join(", ")}`);
    console.error("Deploy the current code to B and run its migrate chain first, then run this again.");
    process.exit(2);
  }

  // Before: counts of every B table, checksums of the B_WINS tables.
  const before = {};
  for (const t of dstTables) before[t] = await countOf(c, DST, t);
  const sumsBefore = {};
  for (const t of B_WINS) if (dstTables.has(t)) sumsBefore[t] = await checksumOf(c, DST, t);

  await c.query("SET SESSION foreign_key_checks = 0");
  await c.beginTransaction();
  try {
    for (const t of [...srcTables].sort()) {
      const row = { added: 0, already_there: 0, conflicts: [], excluded: 0, note: null };
      report.tables[t] = row;
      if (SKIP.includes(t)) { row.note = "skipped: belongs to the server that made it"; continue; }
      if (B_WINS.includes(t)) { row.note = "B is the live source: nothing added"; continue; }

      const pk = await primaryKeyOf(c, DST, t);
      if (!pk.length) { row.note = "no primary key on B: not merged, review by hand"; report.problems.push(`${t}: no primary key`); continue; }
      const srcCols = await columnsOf(c, SRC, t);
      const dstCols = new Set(await columnsOf(c, DST, t));
      const cols = srcCols.filter((x) => dstCols.has(x));
      const dropped = srcCols.filter((x) => !dstCols.has(x));
      if (dropped.length) row.note = `A columns not on B, not copied: ${dropped.join(", ")}`;
      if (pk.some((k) => !cols.includes(k))) { report.problems.push(`${t}: primary key column missing on A`); continue; }

      const pkEq = pk.map((k) => `a.${q(k)} = b.${q(k)}`).join(" AND ");
      // A rows B does not have: candidates to insert.
      const [fresh] = await c.query(
        `SELECT ${pk.map((k) => `a.${q(k)}`).join(", ")} FROM ${q(SRC)}.${q(t)} a LEFT JOIN ${q(DST)}.${q(t)} b ON ${pkEq} WHERE b.${q(pk[0])} IS NULL`,
      );
      // A rows B already has: count them, and list the ones whose content differs.
      const colsCmp = cols.filter((x) => !pk.includes(x) && x !== "updated_at");
      const [[shared]] = await c.query(`SELECT COUNT(*) AS n FROM ${q(SRC)}.${q(t)} a JOIN ${q(DST)}.${q(t)} b ON ${pkEq}`);
      row.already_there = Number(shared.n);
      if (row.already_there && colsCmp.length) {
        const diff = colsCmp.map((x) => `NOT (a.${q(x)} <=> b.${q(x)})`).join(" OR ");
        const [d] = await c.query(`SELECT ${pk.map((k) => `a.${q(k)}`).join(", ")} FROM ${q(SRC)}.${q(t)} a JOIN ${q(DST)}.${q(t)} b ON ${pkEq} WHERE ${diff} LIMIT 200`);
        row.conflicts = d.map((r) => pk.map((k) => r[k]).join("/"));
      }

      const ex = EXCLUDE.get(t);
      for (const r of fresh) {
        const key = pk.map((k) => r[k]).join("/");
        if (ex && ex.has(String(key))) { row.excluded++; continue; }
        const where = pk.map((k) => `${q(k)} = ?`).join(" AND ");
        try {
          await c.query(
            `INSERT INTO ${q(DST)}.${q(t)} (${cols.map(q).join(", ")}) SELECT ${cols.map(q).join(", ")} FROM ${q(SRC)}.${q(t)} WHERE ${where}`,
            pk.map((k) => r[k]),
          );
          row.added++;
        } catch (e) {
          // A unique key clash (same email, same code) is a conflict, never an overwrite.
          row.conflicts.push(`${key} (${e.code || "error"}: ${String(e.message).slice(0, 120)})`);
        }
      }
    }

    // Proof 1: no B table lost a row. Proof 2: Pulpit's live tables untouched.
    for (const t of dstTables) {
      const now = await countOf(c, DST, t);
      if (now < before[t]) report.problems.push(`${t}: rows went from ${before[t]} to ${now}`);
    }
    for (const t of Object.keys(sumsBefore)) {
      const now = await checksumOf(c, DST, t);
      if (now !== sumsBefore[t]) report.problems.push(`${t}: checksum changed (B_WINS table must be untouched)`);
    }

    if (MODE === "apply" && !report.problems.length) { await c.commit(); report.result = "committed"; }
    else { await c.rollback(); report.result = MODE === "apply" ? "rolled back: problems found" : "dry run: rolled back"; }
  } catch (e) {
    await c.rollback().catch(() => {});
    report.result = `failed and rolled back: ${e.message}`;
  }
  await c.query("SET SESSION foreign_key_checks = 1").catch(() => {});
  await c.end();

  report.finished_at = new Date().toISOString();
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));

  const rows = Object.entries(report.tables).filter(([, r]) => r.added || r.conflicts.length || r.excluded);
  console.log(`Merge ${SRC} into ${DST} (${MODE})`);
  console.log(`${"table".padEnd(44)}${"added".padStart(8)}${"there".padStart(8)}${"conflicts".padStart(11)}${"excluded".padStart(10)}`);
  for (const [t, r] of rows) console.log(`${t.padEnd(44)}${String(r.added).padStart(8)}${String(r.already_there).padStart(8)}${String(r.conflicts.length).padStart(11)}${String(r.excluded).padStart(10)}`);
  const added = Object.values(report.tables).reduce((a, r) => a + r.added, 0);
  const conflicts = Object.values(report.tables).reduce((a, r) => a + r.conflicts.length, 0);
  console.log(`Total: ${added} row(s) added, ${conflicts} conflict(s) listed in ${REPORT}.`);
  if (report.problems.length) { console.log("PROBLEMS:"); for (const p of report.problems) console.log(`  ${p}`); }
  console.log(`RESULT: ${report.result}`);
  process.exit(report.problems.length || /failed/.test(report.result) ? 2 : 0);
})().catch((e) => { console.error(`Merge could not run: ${e.message}`); process.exit(1); });
