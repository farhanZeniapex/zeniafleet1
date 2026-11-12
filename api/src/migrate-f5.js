"use strict";
/**
 * ZENIA FINANCE F5: reconciliation columns on bank_txns + the banking module.
 *
 * Runs at the FRONT of the migrate chain (with migrate-f2): it adds columns to
 * a model that later migrations may SELECT through: the F1 incident taught us
 * that a model column missing from the DB kills every findAll after it.
 */
require("./env");
const { sequelize, models } = require("./db");

async function addColumn(table, col, ddl) {
  const [rows] = await sequelize.query(
    `SELECT COUNT(*) AS n FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
    { replacements: [table, col] });
  if (rows[0].n > 0) return false;
  await sequelize.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${ddl}`);
  console.log(`  + ${table}.${col}`);
  return true;
}

(async () => {
  console.log("[migrate-f5]");
  // bank_txns may not exist on a fresh install yet: sync first creates it
  // with all columns, making the ADDs below no-ops.
  await sequelize.sync();
  await addColumn("bank_txns", "recon_type", "VARCHAR(16) NULL");
  await addColumn("bank_txns", "recon_id", "INT NULL");
  await addColumn("bank_txns", "recon_note", "VARCHAR(160) NULL");
  await addColumn("bank_txns", "recon_by", "VARCHAR(120) NULL");
  await addColumn("bank_txns", "recon_at", "DATETIME NULL");

  for (const t of await models.tenants.findAll()) {
    const [, created] = await models.entitlements.findOrCreate({
      where: { tenant_id: t.id, module_key: "fin.banking" },
      defaults: { tenant_id: t.id, module_key: "fin.banking", enabled: 1 },
    });
    if (created) console.log(`  + tenant ${t.id}: fin.banking`);
  }
  console.log("[migrate-f5] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-f5] failed:", e.message); process.exit(1); });
