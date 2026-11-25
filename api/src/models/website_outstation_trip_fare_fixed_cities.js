"use strict";
// City-level override: if pickup OR drop city matches, fare = distance x vehicle_types.fare_per_km
// + vehicle_types.local_base_fare (no minimum-km floor). Mirrors production table.
module.exports = (sequelize, DataTypes) =>
  sequelize.define("website_outstation_trip_fare_fixed_cities", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    state_code: { type: DataTypes.STRING(4), allowNull: true }, // NULL = applies in every state
    city_name: { type: DataTypes.STRING(191), allowNull: false },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
