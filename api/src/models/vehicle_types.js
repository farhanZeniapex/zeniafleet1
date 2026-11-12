"use strict";
// Mirrors production `vehicle_types` (pulpit_rider_backend/src/models/vehicle_type.js),
// with fare_per_km widened to DECIMAL: production TINYINT caps at 127 and is a
// latent bug, not a behaviour the website depends on.
module.exports = (sequelize, DataTypes) =>
  sequelize.define("vehicle_types", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(45), defaultValue: null },
    img: { type: DataTypes.STRING(255), defaultValue: null },
    status: { type: DataTypes.TINYINT, defaultValue: 1 },
    seat_capacity: { type: DataTypes.STRING(45), defaultValue: null },
    fare_per_km: { type: DataTypes.DECIMAL(10, 2), defaultValue: null },
    gst: { type: DataTypes.DECIMAL(5, 2), defaultValue: null },
    advance_booking: { type: DataTypes.TINYINT, defaultValue: 0 },
    info: { type: DataTypes.TEXT, defaultValue: null },
    local_base_fare: { type: DataTypes.DECIMAL(10, 2), defaultValue: null },
    display_price_factor: { type: DataTypes.DECIMAL(10, 2), defaultValue: null },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
