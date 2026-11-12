"use strict";
/**
 * ETMS: a client facility / office location that employees commute to.
 *
 * A customer (segment corporate) can run several sites; roster, shifts and
 * geofences all hang off a site. The office geofence here is what the boarding
 * gate and the "reached office" event read.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_sites", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(160), allowNull: false },
    code: { type: DataTypes.STRING(32), allowNull: true },
    address: { type: DataTypes.STRING(400), allowNull: true },
    lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    geofence_radius_m: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 200 },
    timezone: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "Asia/Kolkata" },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "customer_id", "code"] },
      { fields: ["tenant_id", "customer_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id", constraints: false });
  };
  return M;
};
