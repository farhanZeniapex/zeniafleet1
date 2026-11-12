"use strict";
/**
 * Self-Drive Rental: a payment against a booking (rental or deposit), through a
 * provider-abstracted gateway. `idempotency_key` (unique when set) makes a
 * retried or double-submitted payment safe.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_payments", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    txn_id: { type: DataTypes.STRING(80), allowNull: true },
    gateway: { type: DataTypes.STRING(24), allowNull: true }, // razorpay | cash | upi | bank
    amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    tax: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    method: { type: DataTypes.STRING(16), allowNull: true },
    // pending | authorized | paid | partial | failed | refunded | partial_refund
    pay_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "pending" },
    is_deposit: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    idempotency_key: { type: DataTypes.STRING(64), allowNull: true },
    ref: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "booking_id"] },
      { name: "ux_rpay_idem", unique: true, fields: ["idempotency_key"] },
    ],
  });
  return M;
};
