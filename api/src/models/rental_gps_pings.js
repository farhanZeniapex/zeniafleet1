"use strict";
/**
 * Self-Drive Rental (R2) - the normalized location stream. Append-only and
 * high volume, kept deliberately thin. Every provider payload is mapped into
 * THIS one shape by an adapter before it is written, so the live map, geofence
 * evaluation and trip playback never care which vendor a ping came from.
 * booking_id is stamped when the vehicle was on rent at the time of the ping.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_gps_pings", {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    device_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    booking_id: { type: DataTypes.INTEGER, allowNull: true },
    provider: { type: DataTypes.STRING(24), allowNull: true },
    lat: { type: DataTypes.DECIMAL(10, 7), allowNull: false },
    lng: { type: DataTypes.DECIMAL(10, 7), allowNull: false },
    speed_kmph: { type: DataTypes.DECIMAL(6, 2), allowNull: true },
    heading: { type: DataTypes.SMALLINT, allowNull: true },
    ignition: { type: DataTypes.TINYINT, allowNull: true },
    odometer_km: { type: DataTypes.INTEGER, allowNull: true },
    recorded_at: { type: DataTypes.DATE, allowNull: false },
    received_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "vehicle_id", "recorded_at"] },
      { fields: ["tenant_id", "device_id", "recorded_at"] },
    ],
  });
  return M;
};
