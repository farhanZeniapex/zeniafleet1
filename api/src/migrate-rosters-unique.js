"use strict";
/**
 * Safe Migration: Deduplicate etms_rosters & enforce strict UNIQUE index
 * on (tenant_id, employee_id, ride_date, direction).
 *
 * Why: Previously the unique index included `shift_id`, allowing an employee
 * to be scheduled on multiple shifts for the same date & direction.
 *
 * Usage:
 *   node src/migrate-rosters-unique.js
 *   DRY_RUN=1 node src/migrate-rosters-unique.js
 */
require("./env");
const { sequelize } = require("./db");

const DRY = process.env.DRY_RUN === "1";

async function main() {
  console.log("=== ETMS ROSTERS DEDUPLICATION & UNIQUE INDEX MIGRATION ===");
  if (DRY) console.log("[DRY_RUN=1] No changes will be written.");

  // 1. Find duplicate groups on (tenant_id, employee_id, ride_date, direction)
  const [dupGroups] = await sequelize.query(`
    SELECT tenant_id, employee_id, ride_date, direction, COUNT(*) AS cnt
    FROM etms_rosters
    GROUP BY tenant_id, employee_id, ride_date, direction
    HAVING cnt > 1
  `);

  console.log(`Found ${dupGroups.length} duplicate (tenant_id, employee_id, ride_date, direction) group(s).`);

  let deletedCount = 0;
  for (const g of dupGroups) {
    // Keep the row that has a trip_id (if any), otherwise the latest updated_at / highest id
    const [rows] = await sequelize.query(
      `SELECT id, trip_id, status, shift_id, updated_at
       FROM etms_rosters
       WHERE tenant_id = ? AND employee_id = ? AND ride_date = ? AND direction = ?
       ORDER BY (trip_id IS NOT NULL) DESC, updated_at DESC, id DESC`,
      { replacements: [g.tenant_id, g.employee_id, g.ride_date, g.direction] }
    );

    const keep = rows[0];
    const toDelete = rows.slice(1).map((r) => r.id);
    if (toDelete.length > 0) {
      console.log(
        `  - Group (tenant=${g.tenant_id}, emp=${g.employee_id}, date=${g.ride_date}, dir=${g.direction}): keeping id=${keep.id} (trip_id=${keep.trip_id}), deleting ids=[${toDelete.join(",")}]`
      );
      if (!DRY) {
        await sequelize.query(`DELETE FROM etms_rosters WHERE id IN (?)`, {
          replacements: [toDelete],
        });
      }
      deletedCount += toDelete.length;
    }
  }
  console.log(`Deduplication complete. ${DRY ? "Would delete" : "Deleted"} ${deletedCount} duplicate row(s).`);

  // 2. Check existing indexes on etms_rosters
  const [indexes] = await sequelize.query(`SHOW INDEX FROM etms_rosters`);
  const oldIdxName = "etms_rosters_tenant_id_employee_id_ride_date_direction_shift_id";
  const newIdxName = "ux_etms_rosters_tenant_emp_date_dir";

  const hasOldIdx = indexes.some((i) => i.Key_name === oldIdxName);
  const hasNewIdx = indexes.some((i) => i.Key_name === newIdxName);

  if (hasOldIdx) {
    console.log(`Dropping old index ${oldIdxName} (which included shift_id)...`);
    if (!DRY) {
      await sequelize.query(`ALTER TABLE etms_rosters DROP INDEX \`${oldIdxName}\``);
    }
  }

  if (!hasNewIdx) {
    console.log(`Creating strict UNIQUE index ${newIdxName} on (tenant_id, employee_id, ride_date, direction)...`);
    if (!DRY) {
      await sequelize.query(
        `ALTER TABLE etms_rosters ADD UNIQUE INDEX \`${newIdxName}\` (tenant_id, employee_id, ride_date, direction)`
      );
    }
  } else {
    console.log(`Unique index ${newIdxName} already exists.`);
  }

  console.log("=== MIGRATION FINISHED ===");
  process.exit(0);
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
