"use strict";
/**
 * Self-Drive Rental (R2) - control-tower alerts derived from the GPS stream and
 * the booking clock. One row per detected event, acknowledged from the tower.
 * kind: geofence_exit | geofence_enter | overspeed | offline | overdue |
 * ignition_unauthorized. Dedupe (open + same vehicle + same kind within a
 * window) is enforced by the engine, not a DB constraint, so a stationary
 * breach does not spawn one row per ping.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_alerts", {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    booking_id: { type: DataTypes.INTEGER, allowNull: true },
    device_id: { type: DataTypes.INTEGER, allowNull: true },
    geofence_id: { type: DataTypes.INTEGER, allowNull: true },
    kind: { type: DataTypes.STRING(24), allowNull: false },
    severity: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "warn" },
    detail: { type: DataTypes.STRING(240), allowNull: true },
    value: { type: DataTypes.DECIMAL(8, 2), allowNull: true },
    lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    acknowledged: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    ack_by: { type: DataTypes.STRING(120), allowNull: true },
    ack_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    indexes: [
      { fields: ["tenant_id", "acknowledged"] },
      { fields: ["tenant_id", "vehicle_id"] },
      { fields: ["tenant_id", "kind"] },
    ],
  });
  return M;
};
