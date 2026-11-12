"use strict";
/**
 * Self-Drive Rental: fuel policy math for a booking (start vs end level,
 * difference, adjustment) plus any standalone refuel logged during the rental.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_fuel_txns", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    kind: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "settlement" }, // settlement | refuel
    start_fuel: { type: DataTypes.INTEGER, allowNull: true }, // 0-100 percent
    end_fuel: { type: DataTypes.INTEGER, allowNull: true },
    capacity_l: { type: DataTypes.DECIMAL(6, 2), allowNull: true },
    price_per_litre: { type: DataTypes.DECIMAL(8, 2), allowNull: true },
    difference_l: { type: DataTypes.DECIMAL(8, 2), allowNull: true },
    adjustment_amt: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    odometer: { type: DataTypes.INTEGER, allowNull: true },
    station: { type: DataTypes.STRING(120), allowNull: true },
    receipt_doc_id: { type: DataTypes.INTEGER, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "booking_id"] }],
  });
  return M;
};
