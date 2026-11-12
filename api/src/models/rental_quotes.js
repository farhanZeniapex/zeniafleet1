"use strict";
/**
 * Self-Drive Rental: a priced quote against an inquiry for a specific vehicle
 * and rate plan. Accepting a quote creates a booking.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_quotes", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    inquiry_id: { type: DataTypes.INTEGER, allowNull: true },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    rate_plan_id: { type: DataTypes.INTEGER, allowNull: true },
    amounts: { type: DataTypes.JSON, allowNull: true },
    total: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    valid_until: { type: DataTypes.DATE, allowNull: true },
    // draft | sent | accepted | expired
    quote_status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "draft" },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "inquiry_id"] }],
  });
  return M;
};
