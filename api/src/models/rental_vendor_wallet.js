"use strict";
/** Rental partner network: one running wallet per partner (vendor_id -> vendors.id). The balance drives duty eligibility. */
module.exports = (sequelize, DataTypes) => sequelize.define("rental_vendor_wallet", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  vendor_id: { type: DataTypes.INTEGER, allowNull: false },
  balance: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
  min_balance: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 1500 },
  updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ unique: true, fields: ["tenant_id", "vendor_id"] }] });
