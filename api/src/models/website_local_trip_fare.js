"use strict";
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("website_local_trip_fare", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    state_code: { type: DataTypes.STRING(4), allowNull: true }, // NULL = default card
    vehicle_type_id: { type: DataTypes.INTEGER, allowNull: false },
    base_fare: { type: DataTypes.FLOAT, allowNull: false },
    gst: { type: DataTypes.FLOAT, allowNull: false },
    advance_booking: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 20 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.vehicle_types, { foreignKey: "vehicle_type_id" });
    M.hasMany(models.website_local_trip_fare_ranges, { foreignKey: "website_local_trip_fare_id" });
  };
  return M;
};
