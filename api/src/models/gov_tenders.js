"use strict";
// GeM bid pipeline: Found → Under Preparation → Submitted → Won / Lost / Dropped.
// A Won bid converts into a gov_contracts row.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_tenders", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    bid_id: { type: DataTypes.STRING(60), allowNull: false }, // GEM/2026/B/507734
    customer_id: { type: DataTypes.INTEGER, allowNull: true }, // → customers.id once the department exists
    department_name: { type: DataTypes.STRING(160), allowNull: false }, // free text until a dept exists
    requirement: { type: DataTypes.STRING(160), allowNull: true }, // "Bolero ×3 · 3,500 km"
    est_value_yearly: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    due_date: { type: DataTypes.DATEONLY, allowNull: true },
    emd_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    stage: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "Found" },
    // the 4-item bid doc pack the design gates "Under Preparation" on
    doc_tender: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    doc_rate_approval: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    doc_emd_receipt: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    doc_technical_bid: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    converted_contract_id: { type: DataTypes.INTEGER, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id", constraints: false });
  };
  return M;
};
