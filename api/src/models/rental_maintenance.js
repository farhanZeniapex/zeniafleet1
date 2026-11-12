"use strict";
/**
 * Self-Drive Rental: a maintenance trigger/record for a vehicle. A return can
 * auto-raise one (every N km, after damage/accident, after X cycles); when a
 * service is due/overdue the vehicle becomes unavailable via the availability
 * gate.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_maintenance", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: true },
    // km | cycles | damage | accident | scheduled
    trigger_type: { type: DataTypes.STRING(12), allowNull: true },
    due_km: { type: DataTypes.INTEGER, allowNull: true },
    due_date: { type: DataTypes.DATEONLY, allowNull: true },
    // healthy | due | overdue | under
    maint_status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "healthy" },
    workshop: { type: DataTypes.STRING(120), allowNull: true },
    notes: { type: DataTypes.STRING(240), allowNull: true },
    cost: { type: DataTypes.DECIMAL(10, 2), allowNull: true }, // R4: parts + labour, feeds vehicle P&L
    completed_at: { type: DataTypes.DATE, allowNull: true },

    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "vehicle_id"] }],
  });
  return M;
};
