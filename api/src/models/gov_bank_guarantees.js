"use strict";
// Performance security lodged per contract (Bank Guarantee or FDR).
// Status is derived from expiry_date at read time: 90/60/30-day alerts.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_bank_guarantees", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    bg_no: { type: DataTypes.STRING(48), allowNull: false }, // 0165NDDG00003523
    bank: { type: DataTypes.STRING(80), allowNull: true },   // Bank of Baroda
    bg_type: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "BG" }, // BG | FDR
    contract_id: { type: DataTypes.INTEGER, allowNull: true },
    amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    pct_of_contract: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 3 },
    issued_date: { type: DataTypes.DATEONLY, allowNull: true },
    expiry_date: { type: DataTypes.DATEONLY, allowNull: true },
    released_on: { type: DataTypes.DATEONLY, allowNull: true },
    // The terms the desk actually asks about. An FDR has a receipt number of
    // its own; money lodged as security still earns interest; and "what was it
    // given FOR" is the question every renewal starts with.
    fdr_no: { type: DataTypes.STRING(48), allowNull: true },
    interest_rate: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    bg_for: { type: DataTypes.STRING(160), allowNull: true },
    branch: { type: DataTypes.STRING(120), allowNull: true },
    // a BG usually stays claimable for a while after it expires
    claim_last_date: { type: DataTypes.DATEONLY, allowNull: true },
    // the copy stays in the contract's document pack; this points at it
    bg_doc_id: { type: DataTypes.INTEGER, allowNull: true },
    notes: { type: DataTypes.STRING(255), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.gov_contracts, { foreignKey: "contract_id", constraints: false });
  };
  return M;
};
