"use strict";
/**
 * ETMS: the raw location stream from the driver app during a live trip. High
 * volume and append-only; kept deliberately thin. Feeds the live map, geofence
 * entry/exit, and (Phase 2) deviation / overspeed detection.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_gps_pings", {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_id: { type: DataTypes.INTEGER, allowNull: false },
    driver_id: { type: DataTypes.INTEGER, allowNull: true },
    lat: { type: DataTypes.DECIMAL(10, 7), allowNull: false },
    lng: { type: DataTypes.DECIMAL(10, 7), allowNull: false },
    speed_kmph: { type: DataTypes.DECIMAL(6, 2), allowNull: true },
    heading: { type: DataTypes.SMALLINT, allowNull: true },
    recorded_at: { type: DataTypes.DATE, allowNull: false },
    received_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "trip_id", "recorded_at"] },
    ],
  });
  return M;
};
