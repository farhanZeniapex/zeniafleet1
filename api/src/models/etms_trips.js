"use strict";
/**
 * ETMS: a vehicle run for one shift and direction, serving one or more
 * employees (the stops). `cab_source` marks owned vs vendor (hybrid model);
 * `slip_code` ties the run to the existing corporate duty-slip lifecycle so we
 * reuse GPS + odometer + OTP/signature capture rather than rebuilding it.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_trips", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    site_id: { type: DataTypes.INTEGER, allowNull: false },
    shift_id: { type: DataTypes.INTEGER, allowNull: false },
    ride_date: { type: DataTypes.DATEONLY, allowNull: false },
    // login | logout
    direction: { type: DataTypes.STRING(8), allowNull: false },
    // owned | vendor
    cab_source: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "owned" },
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    vehicle_label: { type: DataTypes.STRING(48), allowNull: true },
    driver_id: { type: DataTypes.INTEGER, allowNull: true },
    escort_id: { type: DataTypes.INTEGER, allowNull: true },
    seats_total: { type: DataTypes.INTEGER, allowNull: true },
    seats_filled: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    is_night: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    // planned | allocated | dispatched | arriving | on_trip | breakdown_halted | rescue_dispatched | completed | billed | cancelled
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "planned" },
    planned_start: { type: DataTypes.DATE, allowNull: true },
    actual_start: { type: DataTypes.DATE, allowNull: true },
    actual_end: { type: DataTypes.DATE, allowNull: true },
    distance_km: { type: DataTypes.DECIMAL(8, 2), allowNull: true },
    planned_geometry: { type: DataTypes.TEXT("long"), allowNull: true },
    slip_code: { type: DataTypes.STRING(24), allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "site_id", "ride_date"] },
      { fields: ["tenant_id", "status"] },
      { fields: ["tenant_id", "driver_id"] },
      { unique: true, fields: ["tenant_id", "slip_code"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id", constraints: false });
    M.belongsTo(models.etms_sites, { foreignKey: "site_id", constraints: false });
    M.belongsTo(models.etms_shifts, { foreignKey: "shift_id", constraints: false });
    M.belongsTo(models.drivers, { foreignKey: "driver_id", constraints: false });
    M.belongsTo(models.fleet_vehicles, { foreignKey: "vehicle_id", constraints: false });
    M.belongsTo(models.vendors, { foreignKey: "vendor_id", constraints: false });
    M.belongsTo(models.etms_escorts, { foreignKey: "escort_id", constraints: false });
    M.hasMany(models.etms_trip_stops, { foreignKey: "trip_id", constraints: false });
  };
  return M;
};
