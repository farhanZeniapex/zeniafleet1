"use strict";
/**
 * Self-Drive Rental: dynamic pricing modifiers on a rate plan: weekend,
 * holiday, season or demand. A multiplier and/or a flat add, over a date range.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_pricing_rules", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    rate_plan_id: { type: DataTypes.INTEGER, allowNull: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: true },
    // weekend | holiday | season | demand
    rule_type: { type: DataTypes.STRING(10), allowNull: false },
    multiplier: { type: DataTypes.DECIMAL(5, 2), allowNull: true, defaultValue: 1 },
    flat_add: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    date_from: { type: DataTypes.DATEONLY, allowNull: true },
    date_to: { type: DataTypes.DATEONLY, allowNull: true },
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "rate_plan_id"] }],
  });
  return M;
};
