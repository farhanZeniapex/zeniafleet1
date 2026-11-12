"use strict";
/**
 * Self-Drive Rental: THE core aggregate. One rental of one vehicle by one
 * customer for [pickup_at, return_at]. The availability engine holds the
 * vehicle for a booking in a blocking status; `idempotency_key` (unique) makes
 * confirm safe against retries and double-taps. The compound availability index
 * is named explicitly (auto name exceeds MySQL's 64-char identifier limit).
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_bookings", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_no: { type: DataTypes.STRING(24), allowNull: true },
    customer_ref: { type: DataTypes.INTEGER, allowNull: true }, // -> rider_users.id
    vehicle_id: { type: DataTypes.INTEGER, allowNull: false },
    branch_id: { type: DataTypes.INTEGER, allowNull: true },
    rate_plan_id: { type: DataTypes.INTEGER, allowNull: true },
    pickup_location: { type: DataTypes.STRING(200), allowNull: true },
    return_location: { type: DataTypes.STRING(200), allowNull: true },
    pickup_at: { type: DataTypes.DATE, allowNull: false },
    return_at: { type: DataTypes.DATE, allowNull: false },
    actual_return_at: { type: DataTypes.DATE, allowNull: true },
    buffer_min: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    km_included: { type: DataTypes.INTEGER, allowNull: true },
    unlimited_km: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    deposit_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    source: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "instant" }, // instant | inquiry
    // inquiry | draft | pending_kyc | pending_payment | confirmed | ready | handover |
    // active | extension_requested | overdue | returned | inspection | settlement |
    // completed | cancelled | no_show
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "draft" },
    subtotal: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    tax: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    discount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    total: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    advance_paid: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    idempotency_key: { type: DataTypes.STRING(64), allowNull: true },
    notes: { type: DataTypes.STRING(400), allowNull: true },
    created_by: { type: DataTypes.STRING(120), allowNull: true },
    updated_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "booking_no"] },
      { name: "ux_rbook_idem", unique: true, fields: ["idempotency_key"] },
      { name: "ix_rbook_avail", fields: ["tenant_id", "vehicle_id", "status", "pickup_at", "return_at"] },
      { fields: ["tenant_id", "customer_ref"] },
      { fields: ["tenant_id", "status"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.fleet_vehicles, { foreignKey: "vehicle_id", constraints: false });
    M.belongsTo(models.rider_users, { foreignKey: "customer_ref", constraints: false });
    M.hasMany(models.rental_booking_items, { foreignKey: "booking_id", constraints: false });
  };
  return M;
};
