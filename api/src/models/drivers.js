"use strict";
// Fleet Ops driver master (new admin). Kept lean: what dispatch actually needs.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("drivers", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    name: { type: DataTypes.STRING(120), allowNull: false },
    phone_number: { type: DataTypes.STRING(20), allowNull: false },
    licence_number: { type: DataTypes.STRING(45), allowNull: true },
    home_city: { type: DataTypes.STRING(120), allowNull: true },
    home_state: { type: DataTypes.STRING(60), allowNull: true },
    vehicle_label: { type: DataTypes.STRING(120), allowNull: true }, // "GJ-05-CD-5678 · Toyota Innova Crysta"
    // ---- Enterprise Core master fields ----
    driver_code: { type: DataTypes.STRING(12), allowNull: true }, // DRV-01
    dl_expiry: { type: DataTypes.DATEONLY, allowNull: true },
    psv_badge: { type: DataTypes.STRING(40), allowNull: true },
    psv_expiry: { type: DataTypes.DATEONLY, allowNull: true },
    vendor: { type: DataTypes.STRING(80), allowNull: true, defaultValue: "In-house" }, // display label: kept in sync from vendors.name
    vendor_id: { type: DataTypes.INTEGER, allowNull: true }, // → vendors.id (Vendor Master). null = in-house
    doc_pan: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 }, // master-level: a PAN is a PAN under every contract
    rating: { type: DataTypes.FLOAT, allowNull: true },      // follows the person, not the engagement
    // What an own-fleet driver is paid per running km, when it is the driver
    // and not a vendor being paid. Same four fields as the vendor so one payout
    // engine reads either supplier.
    rate_per_km: { type: DataTypes.FLOAT, allowNull: true },
    min_km_day: { type: DataTypes.INTEGER, allowNull: true },
    driver_allowance: { type: DataTypes.FLOAT, allowNull: true },
    night_charge: { type: DataTypes.FLOAT, allowNull: true },
    assigned_vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    fleet_id: { type: DataTypes.INTEGER, allowNull: true },
    // master status: active | on_leave | blocked
    driver_status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "active" },
    // dispatch availability: available | on_trip | inactive
    availability: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "available" },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.hasMany(models.trip_bookings_offline, { foreignKey: "assign_driver_id" });
    // constraints:false: cross-links between the masters are managed in code, not FKs
    // (avoids circular-FK ordering issues with sync({alter}))
    M.belongsTo(models.fleets, { foreignKey: "fleet_id", constraints: false });
    M.belongsTo(models.fleet_vehicles, { foreignKey: "assigned_vehicle_id", as: "assigned_vehicle", constraints: false });
  };
  return M;
};
