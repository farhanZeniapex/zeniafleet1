"use strict";
/** Rental partner network: a settlement run, payouts to positive wallets and demands on negative ones. */
module.exports = (sequelize, DataTypes) => sequelize.define("rental_settlement_runs", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  period_from: { type: DataTypes.DATEONLY, allowNull: true },
  period_to: { type: DataTypes.DATEONLY, allowNull: true },
  vendors_paid: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  total_paid: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  vendors_demand: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  total_demand: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "done" },
  created_by: { type: DataTypes.STRING(120), allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ fields: ["tenant_id", "created_at"] }] });
