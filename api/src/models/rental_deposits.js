"use strict";
/**
 * Self-Drive Rental: the security deposit as a distinct financial object,
 * separate from rental revenue. Lifecycle: held -> partially adjusted -> fully
 * adjusted / refunded. Supports both card pre-auth hold and collect-and-refund.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_deposits", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    method: { type: DataTypes.STRING(16), allowNull: true }, // cash | upi | card | bank | gateway
    mode: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "collect" }, // collect | preauth
    held_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    adjusted_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    refunded_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    refund_ref: { type: DataTypes.STRING(80), allowNull: true },
    refund_at: { type: DataTypes.DATE, allowNull: true },
    // held | partial | adjusted | refunded
    deposit_state: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "held" },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "booking_id"] }],
  });
  return M;
};
