"use strict";
/**
 * Safe Migration (P0): Deduplicate etms_employees on (tenant_id, customer_id, emp_code)
 * and enforce strict UNIQUE composite index `ux_etms_employees_tenant_cust_code`.
 *
 * Usage:
 *   DRY_RUN=1 node src/migrate-employees-unique.js
 *   node src/migrate-employees-unique.js
 */
require("./env");
const { sequelize } = require("./db");

const DRY = process.env.DRY_RUN === "1";

async function main() {
  console.log("=== ETMS EMPLOYEES DEDUPLICATION & UNIQUE INDEX MIGRATION ===");
  if (DRY) console.log("[DRY_RUN=1] No changes will be written.");

  const [dupGroups] = await sequelize.query(`
    SELECT tenant_id, customer_id, emp_code, COUNT(*) AS cnt
    FROM etms_employees
    GROUP BY tenant_id, customer_id, emp_code
    HAVING cnt > 1
  `);

  console.log(`Found ${dupGroups.length} duplicate (tenant_id, customer_id, emp_code) group(s).`);

  let deletedCount = 0;
  for (const g of dupGroups) {
    const [rows] = await sequelize.query(
      `SELECT id, active, updated_at
       FROM etms_employees
       WHERE tenant_id = ? AND customer_id = ? AND emp_code = ?
       ORDER BY active DESC, updated_at DESC, id DESC`,
      { replacements: [g.tenant_id, g.customer_id, g.emp_code] }
    );
    const keep = rows[0];
    const toDelete = rows.slice(1).map((r) => r.id);
    if (toDelete.length > 0) {
      console.log(`  - Keeping employee id=${keep.id}, re-pointing & deleting ids=[${toDelete.join(",")}]`);
      if (!DRY) {
        await sequelize.query(`UPDATE etms_rosters SET employee_id = ? WHERE employee_id IN (?)`, { replacements: [keep.id, toDelete] });
        await sequelize.query(`UPDATE etms_trip_stops SET employee_id = ? WHERE employee_id IN (?)`, { replacements: [keep.id, toDelete] });
        await sequelize.query(`DELETE FROM etms_employees WHERE id IN (?)`, { replacements: [toDelete] });
      }
      deletedCount += toDelete.length;
    }
  }
  console.log(`Deduplication complete. ${DRY ? "Would delete" : "Deleted"} ${deletedCount} duplicate row(s).`);

  const [indexes] = await sequelize.query(`SHOW INDEX FROM etms_employees`);
  const newIdxName = "ux_etms_employees_tenant_cust_code";
  const hasNewIdx = indexes.some((i) => i.Key_name === newIdxName);

  if (!hasNewIdx) {
    console.log(`Creating strict UNIQUE index ${newIdxName} on (tenant_id, customer_id, emp_code)...`);
    if (!DRY) {
      await sequelize.query(
        `ALTER TABLE etms_employees ADD UNIQUE INDEX \`${newIdxName}\` (tenant_id, customer_id, emp_code)`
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
