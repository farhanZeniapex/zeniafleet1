"use strict";
// Route-level price override: exact from/to pair with a JSON price list per vehicle type.
// vehicles_details example: [{"vehicle_type":"Sedan","prices":"4499"}, ...]
module.exports = (sequelize, DataTypes) =>
  sequelize.define("website_outstation_trip_fare_cities", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    // An exact city pair is already the most specific price there is, so these
    // stay global (NULL) by default. The column exists so a state CAN own a
    // route: two operators pricing Delhi→Agra differently is a real case.
    state_code: { type: DataTypes.STRING(4), allowNull: true },
    from_city: { type: DataTypes.STRING(191), allowNull: false },
    to_city: { type: DataTypes.STRING(191), allowNull: false },
    KM: { type: DataTypes.FLOAT, allowNull: false },
    vehicles_details: { type: DataTypes.TEXT("long"), allowNull: false },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
