"use strict";
/**
 * ZENIA FINANCE F2: the GST invoice engine's columns.
 *
 * corporate_invoice_lines (new table) comes from boot-time sync; existing
 * tables need their new columns added by hand. Idempotent: every ADD checks
 * the information schema first, so this runs safely on every deploy.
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
  console.log("[migrate-f2]");
  await sequelize.sync(); // corporate_invoice_lines

  // the client's RCM decision + note/proforma series counters
  await addColumn("customers", "rcm", "TINYINT NOT NULL DEFAULT 0");
  await addColumn("tenants", "doc_counters", "JSON NULL");

  // corporate_invoices becomes a real GST document
  const inv = [
    ["doc_type", "VARCHAR(20) NOT NULL DEFAULT 'tax_invoice'"],
    ["sac", "VARCHAR(10) NOT NULL DEFAULT '9964'"],
    ["invoice_date", "DATE NULL"],
    ["due_date", "DATE NULL"],
    ["place_of_supply", "VARCHAR(60) NULL"],
    ["supplier_gstin", "VARCHAR(20) NULL"],
    ["buyer_gstin", "VARCHAR(20) NULL"],
    ["rcm", "TINYINT NOT NULL DEFAULT 0"],
    ["cgst", "FLOAT NOT NULL DEFAULT 0"],
    ["sgst", "FLOAT NOT NULL DEFAULT 0"],
    ["igst", "FLOAT NOT NULL DEFAULT 0"],
    ["round_off", "FLOAT NOT NULL DEFAULT 0"],
    ["parent_invoice_id", "INT NULL"],
    ["reason", "VARCHAR(255) NULL"],
    ["notes", "VARCHAR(500) NULL"],
    ["locked", "TINYINT NOT NULL DEFAULT 0"],
    ["locked_at", "DATETIME NULL"],
    ["locked_by", "VARCHAR(120) NULL"],
    ["revisions", "JSON NULL"],
  ];
  for (const [col, ddl] of inv) await addColumn("corporate_invoices", col, ddl);

  // the invoices screen in the Finance workspace
  const tenants = await models.tenants.findAll();
  for (const t of tenants) {
    const [, created] = await models.entitlements.findOrCreate({
      where: { tenant_id: t.id, module_key: "fin.invoices" },
      defaults: { tenant_id: t.id, module_key: "fin.invoices", enabled: 1 },
    });
    if (created) console.log(`  + tenant ${t.id}: fin.invoices`);
  }
  console.log("[migrate-f2] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-f2] failed:", e.message); process.exit(1); });
