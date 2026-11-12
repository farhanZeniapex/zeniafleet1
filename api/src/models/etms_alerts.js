"use strict";
/**
 * ETMS control-tower alerts. Derived from the GPS stream during a live trip:
 * overspeed and halt today; route-deviation and device-offline are Phase 2
 * (they need the planned-route geometry and a heartbeat sweep). One row per
 * detected event, acknowledged from the tower.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_alerts", {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_id: { type: DataTypes.INTEGER, allowNull: false },
    // overspeed | halt | deviation | offline
    kind: { type: DataTypes.STRING(12), allowNull: false },
    severity: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "warn" },
    detail: { type: DataTypes.STRING(200), allowNull: true },
    value: { type: DataTypes.DECIMAL(8, 2), allowNull: true }, // e.g. speed kmph, halt minutes
    lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    acknowledged: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    ack_by: { type: DataTypes.STRING(120), allowNull: true },
    ack_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    indexes: [
      { fields: ["tenant_id", "acknowledged"] },
      { fields: ["tenant_id", "trip_id"] },
    ],
  });
  return M;
};
