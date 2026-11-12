"use strict";
/**
 * Journal line WITH FLEET DIMENSIONS: the whole ERP design in one table.
 * Cab-wise profit, driver P&L, client revenue, state-wise GST: all of them
 * are filters over these columns, not separate features.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("fin_journal_lines", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    journal_id: { type: DataTypes.INTEGER, allowNull: false },
    account_code: { type: DataTypes.STRING(12), allowNull: false },
    debit: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    credit: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    memo: { type: DataTypes.STRING(255), allowNull: true },
    // ---- dimensions ----
    client_id: { type: DataTypes.INTEGER, allowNull: true },
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },
    driver_id: { type: DataTypes.INTEGER, allowNull: true },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    contract_id: { type: DataTypes.INTEGER, allowNull: true },
    trip_id: { type: DataTypes.INTEGER, allowNull: true },
    branch: { type: DataTypes.STRING(40), allowNull: true },
    state: { type: DataTypes.STRING(60), allowNull: true },
    service_type: { type: DataTypes.STRING(20), allowNull: true },
  }, { indexes: [{ fields: ["tenant_id", "account_code"] }, { fields: ["tenant_id", "journal_id"] }, { fields: ["tenant_id", "client_id"] }, { fields: ["tenant_id", "driver_id"] }] });
  M.associate = (models) => { M.belongsTo(models.fin_journals, { foreignKey: "journal_id" }); };
  return M;
};
