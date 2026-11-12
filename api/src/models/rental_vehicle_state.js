"use strict";
/**
 * Self-Drive Rental: the live operational state of a rentable vehicle:
 * current odometer, fuel, location and rental status. Updated by handover,
 * return, maintenance and blocking actions; read by the availability engine
 * and the calendar.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_vehicle_state", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: false },
    current_km: { type: DataTypes.INTEGER, allowNull: true },
    fuel_level: { type: DataTypes.INTEGER, allowNull: true }, // 0-100 percent
    current_location: { type: DataTypes.STRING(160), allowNull: true },
    current_lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    current_lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    // available | booked | handover | on_rent | inspection | maintenance | blocked | overdue
    rental_status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "available" },
    last_booking_id: { type: DataTypes.INTEGER, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "vehicle_id"] },
      { fields: ["tenant_id", "rental_status"] },
    ],
  });
  return M;
};
