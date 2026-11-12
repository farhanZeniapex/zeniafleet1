"use strict";
/**
 * Chart of accounts: Zenia Finance F1.
 *
 * `code` is the stable identity posting rules hang on (1200 = Accounts
 * Receivable for every tenant, forever); `is_system` marks the accounts the
 * posting engine requires: they can be renamed for display but never deleted.
 * `type` drives the statements: asset/expense carry debit balances, the rest
 * credit; P&L reads income+expense, the balance sheet the other three.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("fin_accounts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    code: { type: DataTypes.STRING(12), allowNull: false },   // "1200"
    name: { type: DataTypes.STRING(120), allowNull: false },
    type: { type: DataTypes.STRING(12), allowNull: false },   // asset|liability|equity|income|expense
    grp: { type: DataTypes.STRING(40), allowNull: true },     // bank|cash|receivable|payable|gst|tds|revenue|fleet_cost|admin…
    parent_code: { type: DataTypes.STRING(12), allowNull: true },
    is_system: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { indexes: [{ unique: true, fields: ["tenant_id", "code"] }] });
  return M;
};
