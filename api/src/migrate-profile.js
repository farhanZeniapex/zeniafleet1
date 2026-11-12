"use strict";
/**
 * Profile columns on admin_users. Boot-sync never ALTERs an existing table,
 * so the avatar column ships as an idempotent migration like every other.
 *
 *   avatar: small data-URL image (client resizes to ~160px before upload,
 *   so MEDIUMTEXT holds it with room to spare). No S3 round trip for a chip.
 */
require("./env");
const { sequelize } = require("./db");

async function hasColumn(table, col) {
  const [rows] = await sequelize.query(
    `SELECT COUNT(*) c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    { replacements: [table, col] }
  );
  return rows[0].c > 0;
}

(async () => {
  console.log("[migrate-profile] starting");
  let added = 0;
  if (!(await hasColumn("admin_users", "avatar"))) {
    await sequelize.query("ALTER TABLE admin_users ADD COLUMN avatar MEDIUMTEXT NULL");
    added++;
  }
  console.log(`[migrate-profile] done: ${added} column(s) added`);
  await sequelize.close();
})().catch((e) => { console.error("[migrate-profile] failed:", e.message); process.exit(1); });
