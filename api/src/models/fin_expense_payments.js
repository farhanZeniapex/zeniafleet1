"use strict";
// One payment against a vendor bill. TDS never appears here: the deduction
// happened when the bill was recorded; this is only money leaving the bank.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("fin_expense_payments", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    expense_id: { type: DataTypes.INTEGER, allowNull: false },
    amount: { type: DataTypes.FLOAT, allowNull: false },
    mode: { type: DataTypes.STRING(24), allowNull: true },
    reference: { type: DataTypes.STRING(80), allowNull: true },
    paid_at: { type: DataTypes.DATEONLY, allowNull: true },
    recorded_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { indexes: [{ fields: ["expense_id"] }] });
  M.associate = (models) => {
    M.belongsTo(models.fin_expenses, { foreignKey: "expense_id" });
  };
  return M;
};
