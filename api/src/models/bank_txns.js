"use strict";
/**
 * One line of the ICICI current-account statement (A/c 016505006005).
 *
 * Imported from the bank's own OpTransactionHistory export, balance-verified:
 * the import refuses a file whose running balance doesn't reconcile row by
 * row, so every row here is arithmetically anchored to its neighbours.
 *
 * gemc_no is extracted from the narration when the buyer's PFMS/GeM credit
 * carries it (e.g. "...GEMC51168774..."); contract_id is the resolved link.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("bank_txns", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },

    account_no: { type: DataTypes.STRING(24), allowNull: false },
    txn_ref: { type: DataTypes.STRING(24), allowNull: false },   // bank's own id, e.g. S68405809
    value_date: { type: DataTypes.DATEONLY, allowNull: true },
    posted_at: { type: DataTypes.DATE, allowNull: true },
    narration: { type: DataTypes.STRING(400), allowNull: true },
    crdr: { type: DataTypes.STRING(2), allowNull: false },       // CR | DR
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    balance: { type: DataTypes.DECIMAL(14, 2), allowNull: true }, // running balance from the statement

    // parsed from the narration: null when the narration doesn't say
    gemc_no: { type: DataTypes.STRING(60), allowNull: true },
    utr: { type: DataTypes.STRING(40), allowNull: true },
    counterparty: { type: DataTypes.STRING(160), allowNull: true },

    contract_id: { type: DataTypes.INTEGER, allowNull: true },   // → gov_contracts
    accounting_head: { type: DataTypes.STRING(80), allowNull: true },
    match_status: { type: DataTypes.STRING(30), allowNull: true },

    // ---- F5: general reconciliation (the gov contract match above predates it) ----
    // what this bank line turned out to BE in the books:
    //   receipt | trip_in | expense_pay | payout | wallet | gov | manual | ignored
    recon_type: { type: DataTypes.STRING(16), allowNull: true },
    recon_id: { type: DataTypes.INTEGER, allowNull: true },      // row id inside that table
    recon_note: { type: DataTypes.STRING(160), allowNull: true },
    recon_by: { type: DataTypes.STRING(120), allowNull: true },
    recon_at: { type: DataTypes.DATE, allowNull: true },

    source_file: { type: DataTypes.STRING(160), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "value_date"] },
      { fields: ["txn_ref"] },
      { fields: ["gemc_no"] },
      { fields: ["contract_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.gov_contracts, { foreignKey: "contract_id", constraints: false });
  };
  return M;
};
