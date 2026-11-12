"use strict";
/**
 * WHOSE INVOICE IS THIS?
 *
 * The bill a client receives is the fleet's own legal document: their letterhead,
 * their GSTIN, their bank account, their invoice series. On a SaaS platform none
 * of that can live in code: Pulpit's GSTIN on a Skyline invoice is not a
 * cosmetic bug, it is a tax document naming the wrong entity.
 *
 * So the identity belongs to the TENANT, and the numbering is a per-tenant,
 * per-financial-year counter: INV·2627·C·061, prefix, FY, series letter,
 * serial. Two tenants issuing at the same moment cannot collide because the
 * counter is incremented inside a transaction on the tenant's own row.
 *
 * RUNS FIRST in the chain, deliberately. Sequelize selects the columns the
 * MODEL declares, so the moment `tenants` gained these fields, every later
 * migration that reads a tenant: migrate-docs-s3 does, on its second line:
 * died with "Unknown column 'legal_name' in 'field list'" until they existed.
 * A migration that adds columns to a table others read has to go before them.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
const S = sequelize.Sequelize;

const q = sequelize.getQueryInterface();

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}

const COLS = {
  legal_name: { type: S.STRING(160), allowNull: true },     // the registered entity, not the brand
  address_line1: { type: S.STRING(160), allowNull: true },
  address_line2: { type: S.STRING(160), allowNull: true },
  city: { type: S.STRING(80), allowNull: true },
  state: { type: S.STRING(60), allowNull: true },           // place of supply
  state_code: { type: S.STRING(4), allowNull: true },        // "24" for Gujarat
  pincode: { type: S.STRING(12), allowNull: true },
  country: { type: S.STRING(60), allowNull: true },
  gstin: { type: S.STRING(20), allowNull: true },
  pan: { type: S.STRING(12), allowNull: true },
  billing_phone: { type: S.STRING(24), allowNull: true },
  billing_email: { type: S.STRING(120), allowNull: true },
  bank_name: { type: S.STRING(120), allowNull: true },
  bank_account_name: { type: S.STRING(160), allowNull: true },
  bank_account_no: { type: S.STRING(32), allowNull: true },
  bank_branch: { type: S.STRING(120), allowNull: true },
  bank_ifsc: { type: S.STRING(16), allowNull: true },
  // numbering: INV + 2627 + C + 061
  invoice_prefix: { type: S.STRING(12), allowNull: true },
  invoice_series: { type: S.STRING(4), allowNull: true },
  invoice_counter: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
  invoice_fy: { type: S.STRING(8), allowNull: true },        // the FY the counter belongs to
  invoice_terms: { type: S.STRING(120), allowNull: true },
  invoice_notes: { type: S.STRING(255), allowNull: true },
  invoice_footer: { type: S.STRING(255), allowNull: true },
  hsn_sac: { type: S.STRING(12), allowNull: true },          // 996423: passenger road transport
  gst_pct: { type: S.FLOAT, allowNull: true },
};

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-invoice-identity] starting");
  for (const [col, spec] of Object.entries(COLS)) await addColumnIfMissing("tenants", col, spec);

  // Sensible platform defaults, applied only where a tenant has nothing.
  const [defaults] = await sequelize.query(`
    UPDATE tenants SET
      invoice_prefix = COALESCE(invoice_prefix, 'INV'),
      invoice_series = COALESCE(invoice_series, UPPER(LEFT(slug, 1))),
      hsn_sac        = COALESCE(hsn_sac, '996423'),
      gst_pct        = COALESCE(gst_pct, 5),
      country        = COALESCE(country, 'India'),
      invoice_terms  = COALESCE(invoice_terms, 'Due on Receipt'),
      invoice_notes  = COALESCE(invoice_notes, 'Thanks for your business.'),
      invoice_footer = COALESCE(invoice_footer, 'This is computer generated invoice and does not require Signature.')
  `);
  console.log(`  ~ invoice defaults applied to ${defaults?.affectedRows ?? 0} tenant(s)`);

  /**
   * The operating tenant's own registered details, taken from the tax invoices
   * they already issue (INV2627C060). Seeded ONLY where the field is still
   * blank: a tenant who has since corrected an address must not have it
   * overwritten by a deploy.
   */
  const pulpit = await models.tenants.findOne({ where: { slug: "pulpit" } });
  if (pulpit && !pulpit.gstin) {
    await pulpit.update({
      legal_name: "PULPIT MOBILITY PVT LTD",
      address_line1: "305 Capitol icon",
      address_line2: "Nr. Sargasan Cross Road",
      city: "Gandhinagar", state: "Gujarat", state_code: "24", pincode: "382421", country: "India",
      gstin: "24AAMCP0448G1ZH", billing_phone: "9712942210",
      bank_name: "ICICI BANK", bank_account_name: "PULPIT MOBILITY PVT LTD",
      bank_account_no: "016505006005", bank_branch: "GANDHINAGAR", bank_ifsc: "ICIC0000165",
      invoice_series: "C",
    });
    console.log("  ~ Pulpit Mobility: registered billing identity seeded from its own tax invoices");
  }

  const blank = await models.tenants.count({ where: { gstin: null } });
  if (blank) console.log(`  ! ${blank} tenant(s) still have no GSTIN: their invoices print without one until it is set`);

  console.log("[migrate-invoice-identity] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-invoice-identity] FAILED", err); process.exit(1); });
