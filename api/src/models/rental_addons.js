"use strict";
/**
 * Self-Drive Rental: a configurable add-on (child seat, GPS, additional
 * driver, cleaning package, damage waiver, delivery, fuel package). Priced per
 * day or per booking.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_addons", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    price: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    tax_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    per: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "booking" }, // day | booking
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id"] }],
  });
  return M;
};
