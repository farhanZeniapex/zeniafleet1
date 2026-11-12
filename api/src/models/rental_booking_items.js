"use strict";
/**
 * Self-Drive Rental: an invoice line on a booking (base, extra_day, extra_hr,
 * extra_km, fuel, damage, cleaning, late, delivery, discount, tax). The
 * settlement engine writes these; the invoice renders them.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_booking_items", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    kind: { type: DataTypes.STRING(16), allowNull: false },
    description: { type: DataTypes.STRING(200), allowNull: true },
    qty: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 1 },
    rate: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    tax_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "booking_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.rental_bookings, { foreignKey: "booking_id", constraints: false });
  };
  return M;
};
