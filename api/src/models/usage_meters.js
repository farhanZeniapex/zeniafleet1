"use strict";
/**
 * WHAT A TENANT ACTUALLY USED, per billing period.
 *
 * One row per (tenant, period, metric). `period` is 'YYYY-MM' in Asia/Kolkata:
 * a string, not a date, because a billing period is a label, not an instant, and
 * bucketing by UTC timestamp puts an 05:00 IST trip in the previous month.
 *
 * TWO NUMBERS, deliberately:
 *
 *   current_value  where the meter stands right now (cabs can go down)
 *   peak_value     the high-water mark, which NEVER decreases within a period
 *
 * Billing uses the peak. Otherwise an operator runs 60 cabs through the festival
 * rush, drops to 20 on the 30th, and is billed for 20: the platform carried the
 * cost of 60 all month. This is the single most important idea borrowed from the
 * HRMS model (`peakEmployeeCount`), and the reason a monthly invoice is stable
 * once issued rather than drifting with the fleet size.
 *
 * Counters like trips are cumulative, so current and peak converge.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("usage_meters", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    period: { type: DataTypes.STRING(7), allowNull: false }, // 'YYYY-MM' (IST)
    // cabs | drivers | trips | users | whatsapp | storage_mb | cities
    metric: { type: DataTypes.STRING(24), allowNull: false },
    current_value: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    peak_value: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    peak_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ unique: true, fields: ["tenant_id", "period", "metric"] }],
  });
  return M;
};
