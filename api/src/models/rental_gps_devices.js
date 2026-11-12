"use strict";
/**
 * Self-Drive Rental (R2) - the GPS device registry. THE normalization anchor:
 * one physical tracker (any provider) linked to one rentable vehicle. Whatever
 * hardware or vendor a tenant runs (generic HTTP tracker, Traccar, Wialon,
 * LocoNav, ...), it lands here keyed by (provider, device_uid). A device with
 * no vehicle_id is registered but unassigned, waiting to be linked. The engine
 * reads/writes last_ping_at + last_lat/last_lng so the live map is one cheap
 * read and does not scan the ping stream.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_gps_devices", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    provider: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "generic" },
    device_uid: { type: DataTypes.STRING(64), allowNull: false }, // provider id / IMEI
    sim_number: { type: DataTypes.STRING(24), allowNull: true },
    label: { type: DataTypes.STRING(120), allowNull: true },
    last_ping_at: { type: DataTypes.DATE, allowNull: true },
    last_lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    last_lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    last_speed_kmph: { type: DataTypes.DECIMAL(6, 2), allowNull: true },
    last_ignition: { type: DataTypes.TINYINT, allowNull: true },
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "provider", "device_uid"] },
      { fields: ["tenant_id", "vehicle_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.fleet_vehicles, { foreignKey: "vehicle_id", constraints: false });
  };
  return M;
};
