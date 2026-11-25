"use strict";
// Mirrors production `website_outstation_trip_fare`.
// Semantics (from live engine):
//   per_km                 -> rate for BOTH one-way fallback and round trips
//   local_driver_allowances-> one-way driver allowance
//   driver_allowances      -> round-trip driver allowance
//   local_base_km_per_day  -> minimum billed km (one-way + round chargeable floor)
//   base_km_per_day        -> display-only field returned to the website
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("website_outstation_trip_fare", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    // Which state's card this row belongs to. NULL is the DEFAULT card: used
    // when a pickup cannot be placed in a state, and as the fallback for any
    // state that has no card of its own. Additive: production has no such
    // column, and a NULL-only table behaves exactly as it always did.
    state_code: { type: DataTypes.STRING(4), allowNull: true },
    vehicle_type_id: { type: DataTypes.INTEGER, allowNull: false },
    gst: { type: DataTypes.FLOAT, allowNull: false },
    advance_booking: { type: DataTypes.FLOAT, allowNull: false },
    driver_allowances: { type: DataTypes.INTEGER, allowNull: false },
    per_km: { type: DataTypes.FLOAT, allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false },
    base_km_per_day: { type: DataTypes.DECIMAL(10, 0), allowNull: false },
    round_per_km: { type: DataTypes.DECIMAL(10, 0), allowNull: false, defaultValue: 0 },
    local_base_km_per_day: { type: DataTypes.BIGINT, allowNull: false },
    local_driver_allowances: { type: DataTypes.BIGINT, allowNull: false },
    round_extra_per_km: { type: DataTypes.DECIMAL(10, 0), allowNull: false, defaultValue: 0 },
    one_way_extra_per_km: { type: DataTypes.DECIMAL(10, 0), allowNull: false, defaultValue: 0 },
    min_bid_percentage: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    max_bid_percentage: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    position: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    short_description: { type: DataTypes.TEXT, allowNull: false },
    display_on_trip_flag: { type: DataTypes.STRING(100), allowNull: false, defaultValue: "1" },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    status: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  });
  M.associate = (models) => {
    M.belongsTo(models.vehicle_types, { foreignKey: "vehicle_type_id" });
  };
  return M;
};
