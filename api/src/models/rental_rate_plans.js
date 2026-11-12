"use strict";
/**
 * Self-Drive Rental: a reusable price plan, scoped to a vehicle, a class or a
 * branch. Holds the time-unit rates, extra-KM/hour/day charges, the KM policy
 * and the deposit. SAC + GST live HERE (never hardcoded elsewhere): self-drive
 * without operator is typically SAC 9973 (leasing of goods); confirm the rate
 * with a CA before go-live.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_rate_plans", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    scope: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "vehicle" }, // vehicle | class | branch
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    vehicle_class: { type: DataTypes.STRING(24), allowNull: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: true },
    hourly_rate: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    daily_rate: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    weekend_rate: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    weekly_rate: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    monthly_rate: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    extra_km_rate: { type: DataTypes.DECIMAL(8, 2), allowNull: true },
    extra_hour_rate: { type: DataTypes.DECIMAL(8, 2), allowNull: true },
    extra_day_rate: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    km_allowance_day: { type: DataTypes.INTEGER, allowNull: true },
    unlimited_km: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    deposit: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    sac_code: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "9973" },
    gst_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "vehicle_id"] },
      { fields: ["tenant_id", "vehicle_class"] },
    ],
  });
  return M;
};
