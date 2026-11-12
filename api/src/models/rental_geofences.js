"use strict";
/**
 * Self-Drive Rental (R2) - a named zone for the rental fleet. A circle
 * (center + radius) by default; an optional polygon supports irregular
 * boundaries. kind decides the rule the engine applies: a `restricted` zone
 * (e.g. state border, no-go area) alerts on ENTRY; an `allowed`/`yard` zone
 * alerts on EXIT (the vehicle left where it is meant to be). Optionally tied to
 * a rental_locations row so a yard fence follows its yard.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_geofences", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    location_id: { type: DataTypes.INTEGER, allowNull: true },
    name: { type: DataTypes.STRING(160), allowNull: false },
    // allowed | restricted | yard | service
    kind: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "allowed" },
    center_lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    center_lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    radius_m: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 500 },
    polygon: { type: DataTypes.JSON, allowNull: true },
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "active"] },
      { fields: ["tenant_id", "location_id"] },
    ],
  });
  return M;
};
