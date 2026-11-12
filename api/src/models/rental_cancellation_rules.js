"use strict";
/**
 * Self-Drive Rental (R4) - a tenant's cancellation fee policy, as tiers. A tier
 * applies when the cancellation happens within `within_hours` of pickup; the
 * tightest matching tier (smallest within_hours) wins, so a late cancel is
 * charged more. `no_show` marks the tier used when the customer never showed.
 * fee_type percent charges a share of the booking total; flat charges a fixed
 * amount. No tier matching = free cancellation.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_cancellation_rules", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    within_hours: { type: DataTypes.INTEGER, allowNull: true }, // null when no_show
    fee_type: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "percent" }, // percent | flat
    fee_value: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    no_show: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    sort: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "active"] }],
  });
  return M;
};
