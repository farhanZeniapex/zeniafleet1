"use strict";
/**
 * SETTLEMENT BOOK: the FY bank statement as a workable ledger.
 *
 * One row per bank transaction, imported from the accountant's Excel book and
 * then worked IN the console: a CR row gets connected to a Zoho invoice number
 * and its deductions (ITDS / GST-TDS / penalty / SD / cess / other) until the
 * tie-out hits zero; a DR row gets its vendor, the agreed amount and the TDS
 * withheld. The green-sheet reconciliation and both TDS registers are DERIVED
 * from these rows: never a second book to drift.
 *
 * Invoice facts (basic / GST / balance / contract no) come from the
 * `zoho_invoices` mirror at link time: Zoho stays the source of truth.
 *
 * `imported_tds` is the Excel's single "Approx_TDS" figure, kept as-imported
 * and unsplit; settling the row in the console moves the money into the typed
 * ded_* columns so the registers stay honest about what is classified.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("sb_txns", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },

    sr_no: { type: DataTypes.INTEGER, allowNull: true },        // Excel S.No, kept for cross-checking
    value_date: { type: DataTypes.DATEONLY, allowNull: false },
    txn_id: { type: DataTypes.STRING(32), allowNull: false },   // bank's txn id: the dedup key
    crdr: { type: DataTypes.STRING(2), allowNull: false },      // CR | DR
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },

    head: { type: DataTypes.STRING(80), allowNull: true },      // accounting head (free text + suggestions)
    client_dept: { type: DataTypes.STRING(200), allowNull: true }, // Excel's free-text label, kept as imported

    // THE canonical party: stamped from the Zoho mirror when an invoice is
    // linked, so every report says "SR.DSC" the same way Zoho does, never five
    // spellings of one department. contract_no rides along (GEMC-…) so reports
    // can be pulled contract-wise too.
    customer_name: { type: DataTypes.STRING(200), allowNull: true },
    contract_no: { type: DataTypes.STRING(80), allowNull: true },

    // ---- invoice connection (CR side; DR vendor payments also carry it) ----
    invoice_no: { type: DataTypes.STRING(40), allowNull: true },
    invoice_amt: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    basic_amt: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    gst_amt: { type: DataTypes.DECIMAL(14, 2), allowNull: true },

    // Excel's unsplit approximation: display-only until re-classified
    imported_tds: { type: DataTypes.DECIMAL(14, 2), allowNull: true },

    // ---- typed deductions (why invoice_amt became amount) ----
    ded_itds: { type: DataTypes.DECIMAL(14, 2), allowNull: true },     // income-tax TDS (194C etc.)
    ded_gst_tds: { type: DataTypes.DECIMAL(14, 2), allowNull: true },  // GST TDS (sec 51, govt depts)
    ded_penalty: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    ded_sd: { type: DataTypes.DECIMAL(14, 2), allowNull: true },       // security deposit / retention withheld
    ded_cess: { type: DataTypes.DECIMAL(14, 2), allowNull: true },     // water / cess / labour charges
    ded_other: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    ded_note: { type: DataTypes.STRING(200), allowNull: true },

    // ---- reconciliation status (accounting workflow) ----
    // null = open · 'query' = under query, can't be settled yet ·
    // 'hold' = parked deliberately · 'solved' = query resolved
    recon_status: { type: DataTypes.STRING(12), allowNull: true },
    query_note: { type: DataTypes.STRING(200), allowNull: true },

    // ---- vendor side (DR rows) ----
    vendor_name: { type: DataTypes.STRING(160), allowNull: true },
    agreed_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    tds_pct: { type: DataTypes.FLOAT, allowNull: true },               // 1 | 2: what we withhold
    tds_payable: { type: DataTypes.DECIMAL(14, 2), allowNull: true },  // the withheld rupees (194C register)
    // How the money-out is treated for withholding: a contractor payment is
    // 194C (1-2% withheld), a salary run is 192 (no 194C), 'none' is below
    // threshold / reimbursement. Drives which register the row lands in.
    pay_nature: { type: DataTypes.STRING(16), allowNull: true },       // contractor | salary | none
    // The bank reference the vendor was actually paid by. txn_id is the bank's
    // own id; utr is the human-quotable UTR/NEFT/IMPS reference on the advice.
    utr: { type: DataTypes.STRING(60), allowNull: true },
    // A DR bank row is RECONCILED by matching it to the operational vendor
    // payment (corporate_vendor_payments) it settled. When set, that part is
    // the source of truth for vendor + amount + 194C: this row's own
    // pay_nature/tds_payable become legacy display only, and the TDS register
    // counts the operational part, never this row (no double count).
    vendor_payment_id: { type: DataTypes.INTEGER, allowNull: true },

    vehicle_no: { type: DataTypes.STRING(80), allowNull: true },
    particulars: { type: DataTypes.STRING(255), allowNull: true },
    bank_desc: { type: DataTypes.STRING(255), allowNull: true },

    source_file: { type: DataTypes.STRING(120), allowNull: true },
    linked_by: { type: DataTypes.STRING(120), allowNull: true },
    linked_at: { type: DataTypes.DATE, allowNull: true },

    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "txn_id"] },
      { fields: ["tenant_id", "invoice_no"] },
      { fields: ["tenant_id", "value_date"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.tenants, { foreignKey: "tenant_id" });
  };
  return M;
};
