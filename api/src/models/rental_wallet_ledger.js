"use strict";
/** Rental partner network: every wallet movement, one row, with the running balance_after. */
module.exports = (sequelize, DataTypes) => sequelize.define("rental_wallet_ledger", {
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  vendor_id: { type: DataTypes.INTEGER, allowNull: false },
  booking_id: { type: DataTypes.INTEGER, allowNull: true },
  // top_up | vendor_share | commission | deduction | payout | adjustment
  entry_type: { type: DataTypes.STRING(14), allowNull: false },
  direction: { type: DataTypes.STRING(6), allowNull: false }, // credit | debit
  amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  balance_after: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  ref: { type: DataTypes.STRING(80), allowNull: true },
  note: { type: DataTypes.STRING(240), allowNull: true },
  run_id: { type: DataTypes.INTEGER, allowNull: true },
  created_by: { type: DataTypes.STRING(120), allowNull: true },
  at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ fields: ["tenant_id", "vendor_id", "at"] }, { fields: ["tenant_id", "run_id"] }] });
