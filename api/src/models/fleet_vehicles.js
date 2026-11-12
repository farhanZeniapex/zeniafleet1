"use strict";
// Physical cabs in the fleet (distinct from vehicle_types, which are fare classes).
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("fleet_vehicles", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    registration_number: { type: DataTypes.STRING(20), allowNull: false },
    vehicle_type_id: { type: DataTypes.INTEGER, allowNull: false },
    brand_model: { type: DataTypes.STRING(120), allowNull: true },
    fuel_type: { type: DataTypes.STRING(20), allowNull: true },
    home_city: { type: DataTypes.STRING(120), allowNull: true },
    // ---- Enterprise Core master fields ----
    vehicle_class: { type: DataTypes.STRING(24), allowNull: true }, // Sedan | SUV | Hatchback | Innova
    ownership: { type: DataTypes.STRING(12), allowNull: true, defaultValue: "owned" }, // owned | vendor
    vendor: { type: DataTypes.STRING(80), allowNull: true }, // display label: kept in sync from vendors.name
    vendor_id: { type: DataTypes.INTEGER, allowNull: true }, // → vendors.id (Vendor Master). null = owned
    seats: { type: DataTypes.INTEGER, allowNull: true },     // seating capacity: Gov contracts and Rental both need it
    fleet_id: { type: DataTypes.INTEGER, allowNull: true },
    assigned_driver_id: { type: DataTypes.INTEGER, allowNull: true },
    // master status: active | maintenance | retired
    veh_status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "active" },
    rc_expiry: { type: DataTypes.DATEONLY, allowNull: true },
    insurance_expiry: { type: DataTypes.DATEONLY, allowNull: true },
    puc_expiry: { type: DataTypes.DATEONLY, allowNull: true },
    permit_expiry: { type: DataTypes.DATEONLY, allowNull: true },
    fitness_expiry: { type: DataTypes.DATEONLY, allowNull: true },
    // available | on_trip | maintenance
    availability: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "available" },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.vehicle_types, { foreignKey: "vehicle_type_id" });
    M.hasMany(models.trip_bookings_offline, { foreignKey: "assign_vehicle_id" });
    M.belongsTo(models.fleets, { foreignKey: "fleet_id", constraints: false });
    M.belongsTo(models.drivers, { foreignKey: "assigned_driver_id", as: "assigned_driver", constraints: false });
  };
  return M;
};
