"use strict";
/**
 * One beneficiary payment from the ICICI bulk-payment report (Report_341403).
 *
 * This is the bank's own record of every NEFT/IMPS/FT the company pushed out:
 * beneficiary name, account, IFSC, amount, date, STATUS and UTR. It is the
 * proof leg for the pay sheet's "driver payment" column: a sheet line whose
 * payout matched here is bank-verified; one that didn't is just a claim.
 *
 * Failed/Reversed rows are kept: a failed payout that the sheet counts as
 * paid is exactly the discrepancy this table exists to surface.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("bank_payouts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },

    pay_mode: { type: DataTypes.STRING(12), allowNull: true },   // NEFT | FT | IMPS
    file_seq: { type: DataTypes.STRING(20), allowNull: true },   // bank batch number
    debit_account: { type: DataTypes.STRING(24), allowNull: true },

    bene_name: { type: DataTypes.STRING(160), allowNull: true },
    bene_account: { type: DataTypes.STRING(40), allowNull: true },
    ifsc: { type: DataTypes.STRING(16), allowNull: true },

    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    remark: { type: DataTypes.STRING(200), allowNull: true },
    pay_date: { type: DataTypes.DATEONLY, allowNull: true },
    status: { type: DataTypes.STRING(16), allowNull: true },     // Success | Failed | Pending | Reversed
    customer_ref: { type: DataTypes.STRING(40), allowNull: true },
    utr: { type: DataTypes.STRING(40), allowNull: true },

    // matches made afterwards: never guessed at import time
    driver_id: { type: DataTypes.INTEGER, allowNull: true },     // → drivers
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },     // → vendors
    payment_line_id: { type: DataTypes.INTEGER, allowNull: true }, // → gov_payment_lines
    bank_txn_id: { type: DataTypes.INTEGER, allowNull: true },   // → bank_txns (statement debit)
    match_notes: { type: DataTypes.JSON, allowNull: true },

    source_file: { type: DataTypes.STRING(160), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "pay_date"] },
      { fields: ["utr"] },
      { fields: ["bene_account"] },
      { fields: ["payment_line_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.drivers, { foreignKey: "driver_id", constraints: false });
    M.belongsTo(models.vendors, { foreignKey: "vendor_id", constraints: false });
    M.belongsTo(models.gov_payment_lines, { foreignKey: "payment_line_id", constraints: false });
    M.belongsTo(models.bank_txns, { foreignKey: "bank_txn_id", constraints: false });
  };
  return M;
};
