"use strict";
/**
 * A cycle bill against a GeM contract, through its whole life:
 *
 *   Created → Submitted → Query raised → Solved → Paid
 *
 * The 4 pack flags are the submission gate (signed logbook from the VENDOR,
 * PF challan, salary bank statement, GST invoice): the logbook upload on the
 * bill's doc pack ticks pack_logbook, which is how a vendor's logbook becomes
 * part of this invoice's submission.
 *
 * Billing cycles are NOT calendar months: 20th-to-20th and 26th-to-26th both
 * happen: so the bill carries its exact period AND a billing_month label.
 * Paid is only Paid with the UTR recorded; the bank_txn link is the proof leg.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_bills", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    bill_no: { type: DataTypes.STRING(48), allowNull: false }, // PMPL/GEM/2606-14
    contract_id: { type: DataTypes.INTEGER, allowNull: true },
    zoho_invoice_id: { type: DataTypes.INTEGER, allowNull: true }, // the GeM/Zoho invoice this bill submits
    period_from: { type: DataTypes.DATEONLY, allowNull: true },
    period_to: { type: DataTypes.DATEONLY, allowNull: true },
    billing_month: { type: DataTypes.STRING(20), allowNull: true }, // "Jul 2026": the month the cycle bills against
    amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    gst_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 5 }, // transport services
    pack_logbook: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    pack_pf: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    pack_salary: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    pack_gst_invoice: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    pack_note: { type: DataTypes.STRING(160), allowNull: true }, // "2 logbook days unsigned"
    status: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "Created" }, // Created|Submitted|Query raised|Solved|Paid
    submitted_on: { type: DataTypes.DATEONLY, allowNull: true },
    query_note: { type: DataTypes.STRING(240), allowNull: true },   // what the department asked
    query_raised_on: { type: DataTypes.DATEONLY, allowNull: true },
    solved_on: { type: DataTypes.DATEONLY, allowNull: true },
    paid_on: { type: DataTypes.DATEONLY, allowNull: true },
    utr: { type: DataTypes.STRING(40), allowNull: true },           // Paid is only Paid with this
    paid_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    bank_txn_id: { type: DataTypes.INTEGER, allowNull: true },      // → bank_txns, when the credit is found
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.gov_contracts, { foreignKey: "contract_id", constraints: false });
    M.belongsTo(models.zoho_invoices, { foreignKey: "zoho_invoice_id", constraints: false });
    M.belongsTo(models.bank_txns, { foreignKey: "bank_txn_id", constraints: false });
  };
  return M;
};
