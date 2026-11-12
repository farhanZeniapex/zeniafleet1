"use strict";
/**
 * ETMS: a named zone. Office and pickup zones gate boarding and fire arrival
 * events; safe zones feed the night-safety board. A circle (center + radius) is
 * the default; an optional polygon supports irregular campuses.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_geofences", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    site_id: { type: DataTypes.INTEGER, allowNull: true },
    name: { type: DataTypes.STRING(160), allowNull: false },
    // office | safe_zone | pickup | city
    kind: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "pickup" },
    center_lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    center_lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    radius_m: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 200 },
    polygon: { type: DataTypes.JSON, allowNull: true },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "site_id"] },
    ],
  });
  return M;
};
