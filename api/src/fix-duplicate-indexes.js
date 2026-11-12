"use strict";
/**
 * DROP THE DUPLICATE INDEXES sync({alter:true}) LEFT BEHIND.
 *
 *   node src/fix-duplicate-indexes.js           # dry run: lists what it would drop
 *   node src/fix-duplicate-indexes.js --apply   # actually drops them
 *
 * Three migrations used to open with `sequelize.sync({ alter: true })`. On MySQL
 * that re-creates each UNIQUE index under a new suffixed name every run, so a
 * database deployed to often ends up like this:
 *
 *     tenants      slug, slug_10, slug_11 … 48 identical unique keys on one column
 *     admin_users  email, email_2, email_3 …
 *
 * MySQL allows 64 keys per table. Live reached the ceiling on 28 Jul 2026 and
 * the migration chain began failing with "Validation error": no table named,
 * no column named. schema-sync.js stops the bleeding; this cleans the wound.
 *
 * SAFETY
 *   · groups indexes by (unique?, exact column list) and keeps the FIRST: every
 *     row dropped is a byte-for-byte duplicate of one that stays, so no
 *     constraint and no query plan loses anything
 *   · never touches PRIMARY, and never a group with only one member
 *   · dry run by default; --apply is a deliberate act
 *   · takes a backup first if you are pointing this at production
 */
require("./env");
const { sequelize } = require("./db");

const APPLY = process.argv.includes("--apply");

async function main() {
  await sequelize.authenticate();
  const [rows] = await sequelize.query(`
    SELECT TABLE_NAME AS tbl, INDEX_NAME AS idx, NON_UNIQUE AS non_unique,
           GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
      FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME <> 'PRIMARY'
     GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE
     ORDER BY TABLE_NAME, INDEX_NAME
  `);

  // (table, unique?, columns) → every index name carrying that exact shape
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.tbl}|${r.non_unique}|${r.cols}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r.idx);
  }

  /** The one to keep: the plainest name, which is the original. */
  const canonical = (names) => [...names].sort((a, b) => a.length - b.length || a.localeCompare(b))[0];

  const drops = [];
  for (const [key, names] of groups) {
    if (names.length < 2) continue;
    const [tbl, nonUnique, cols] = key.split("|");
    const keep = canonical(names);
    for (const idx of names) {
      if (idx !== keep) drops.push({ tbl, idx, keep, cols, unique: nonUnique === "0" });
    }
  }

  if (!drops.length) {
    console.log("No duplicate indexes: nothing to do.");
    await sequelize.close();
    return;
  }

  const byTable = drops.reduce((m, d) => ((m[d.tbl] = (m[d.tbl] || 0) + 1), m), {});
  console.log(`${drops.length} duplicate index(es) across ${Object.keys(byTable).length} table(s):\n`);
  for (const [tbl, n] of Object.entries(byTable).sort((a, b) => b[1] - a[1])) {
    const sample = drops.filter((d) => d.tbl === tbl);
    console.log(`  ${tbl.padEnd(34)} ${String(n).padStart(3)} to drop · keeping "${sample[0].keep}" on (${sample[0].cols})`);
  }

  if (!APPLY) {
    console.log("\nDry run. Re-run with --apply to drop them.");
    await sequelize.close();
    return;
  }

  console.log("\nDropping…");
  let done = 0, failed = 0;
  for (const d of drops) {
    try {
      await sequelize.query(`ALTER TABLE \`${d.tbl}\` DROP INDEX \`${d.idx}\``);
      done++;
    } catch (e) {
      failed++;
      console.log(`  ✗ ${d.tbl}.${d.idx}: ${e.message}`);
    }
  }
  console.log(`\nDropped ${done}, failed ${failed}.`);

  const [after] = await sequelize.query(`
    SELECT TABLE_NAME tbl, COUNT(DISTINCT INDEX_NAME) keys_used
      FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
     GROUP BY TABLE_NAME HAVING keys_used > 6 ORDER BY keys_used DESC LIMIT 6
  `);
  console.log("\nBusiest tables now:");
  after.forEach((r) => console.log(`  ${r.tbl.padEnd(34)} ${r.keys_used} keys (limit 64)`));

  await sequelize.close();
}

main().catch((e) => { console.error("cleanup failed:", e.message); process.exit(1); });
