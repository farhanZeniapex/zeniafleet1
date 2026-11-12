"use strict";
/**
 * Self-Drive Rental: a handover or return inspection: odometer, fuel, a
 * checklist, GPS and a signature. Photos are `documents` rows
 * (owner_type = rental_inspection); per-part damage is rental_vehicle_conditions.
 * Mirrors the proven duty-slip inspection pattern.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_inspections", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: false },
    kind: { type: DataTypes.STRING(10), allowNull: false }, // handover | return
    odo_km: { type: DataTypes.INTEGER, allowNull: true },
    fuel_level: { type: DataTypes.INTEGER, allowNull: true }, // 0-100 percent
    checklist: { type: DataTypes.JSON, allowNull: true },
    notes: { type: DataTypes.STRING(400), allowNull: true },
    signed_by: { type: DataTypes.STRING(160), allowNull: true },
    signed_at: { type: DataTypes.DATE, allowNull: true },
    gps_lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    gps_lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    inspector_id: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "booking_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.rental_bookings, { foreignKey: "booking_id", constraints: false });
  };
  return M;
};
