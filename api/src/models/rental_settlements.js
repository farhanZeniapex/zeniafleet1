"use strict";
/**
 * Self-Drive Rental: the final settlement worksheet at return. Rolls base +
 * extras + fuel + damage + charges + tax - discount - advance into net_balance
 * (positive = due from customer, negative = refund), after deposit adjustment.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_settlements", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    gross: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    extra_days_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    extra_hours_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    extra_km_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    fuel_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    damage_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    cleaning_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    late_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    delivery_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    challan_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    other_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    tax: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    discount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    advance_paid: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    deposit_adj: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    net_balance: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    // draft | final
    settle_status: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "draft" },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ unique: true, fields: ["tenant_id", "booking_id"] }],
  });
  return M;
};
