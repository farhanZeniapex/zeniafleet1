"use strict";
/**
 * UNIFIED MONEY LEDGER: the single reconciliation model.
 *
 * One row per real money movement. It supersedes the three overlapping books:
 * sb_txns (Settlement Book), gov_payment_lines (Tender) and the vendor-payment
 * side of corporate. Everything the office reconciles lives here, once.
 *
 *   direction 'in'  = a client RECEIPT against OUR invoice
 *   direction 'out' = a vendor/driver PAYOUT funded by that invoice
 *
 * The invoice is the key: the per-invoice money map, both TDS registers and the
 * F1 double-entry ledger all DERIVE from this table: never a second book to
 * drift. Bank evidence (UTR) and the source document travel with each row.
 *
 *   gross = amount + every typed deduction below   (the tie-out identity)
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("money_ledger", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },

    direction: { type: DataTypes.STRING(3), allowNull: false },   // 'in' | 'out'
    entry_date: { type: DataTypes.DATEONLY, allowNull: true },     // value / transfer date
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // net cash moved
    gross: { type: DataTypes.DECIMAL(14, 2), allowNull: true },    // invoice/agreement amount for this movement

    // ---- the invoice this money is against (THE key) ----
    invoice_no: { type: DataTypes.STRING(60), allowNull: true },
    invoice_source: { type: DataTypes.STRING(10), allowNull: true }, // 'zoho' | 'own'
    zoho_invoice_id: { type: DataTypes.INTEGER, allowNull: true },
    corporate_invoice_id: { type: DataTypes.INTEGER, allowNull: true },
    contract_ref: { type: DataTypes.STRING(80), allowNull: true },   // GEMC… for tender rows
    contract_id: { type: DataTypes.INTEGER, allowNull: true },

    // ---- party ----
    party_name: { type: DataTypes.STRING(200), allowNull: true },    // customer (in) / vendor|driver (out)
    customer_id: { type: DataTypes.INTEGER, allowNull: true },
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },
    driver_id: { type: DataTypes.INTEGER, allowNull: true },
    vehicle_no: { type: DataTypes.STRING(40), allowNull: true },
    vendor_invoice_no: { type: DataTypes.STRING(60), allowNull: true }, // the vendor's own bill to us

    // ---- typed deductions / TDS (why gross != amount) ----
    // in  : withheld BY the client FROM us (recoverable, 26AS)
    // out : withheld BY us FROM the vendor (payable to govt)
    tds_itds: { type: DataTypes.DECIMAL(12, 2), allowNull: true },   // 194C income-tax TDS
    tds_gst: { type: DataTypes.DECIMAL(12, 2), allowNull: true },    // GST TDS (Sec 51 in / 2% out)
    ded_penalty: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    ded_sd: { type: DataTypes.DECIMAL(12, 2), allowNull: true },     // security deposit / retention
    ded_cess: { type: DataTypes.DECIMAL(12, 2), allowNull: true },   // water / cess / labour
    toll: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    outstation: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    ded_other: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    tds_section: { type: DataTypes.STRING(12), allowNull: true },    // 194C | 192 | 51
    pay_nature: { type: DataTypes.STRING(16), allowNull: true },     // out: contractor | salary | none

    // ---- bank evidence + reconciliation workflow ----
    bank_ref: { type: DataTypes.STRING(60), allowNull: true },       // UTR / bank txn id
    bank_matched: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    pay_kind: { type: DataTypes.STRING(12), allowNull: true },       // full | part | advance
    pay_period_from: { type: DataTypes.DATEONLY, allowNull: true },
    pay_period_to: { type: DataTypes.DATEONLY, allowNull: true },
    pay_month: { type: DataTypes.STRING(20), allowNull: true },      // "Jun 2026": the cycle, not the transfer date
    recon_status: { type: DataTypes.STRING(12), allowNull: true },   // null=open | query | hold | solved
    note: { type: DataTypes.STRING(255), allowNull: true },

    // ---- provenance (which source doc this came from) ----
    source: { type: DataTypes.STRING(16), allowNull: true },         // bank | tender_sheet | fy_book | corporate | manual
    source_file: { type: DataTypes.STRING(160), allowNull: true },
    source_ref: { type: DataTypes.STRING(80), allowNull: true },     // row id / txn id in the source, for dedup
    posted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // pushed to F1 ledger

    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "invoice_no"] },
      { fields: ["tenant_id", "direction", "entry_date"] },
      { fields: ["tenant_id", "vendor_id"] },
      { fields: ["tenant_id", "contract_id"] },
      // dedup guard for re-imports: one source doc's one row lands once
      { unique: true, fields: ["tenant_id", "source", "source_ref"] },
    ],
  });
  M.associate = (models) => { M.belongsTo(models.tenants, { foreignKey: "tenant_id" }); };
  return M;
};
