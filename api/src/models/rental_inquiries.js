"use strict";
/**
 * Self-Drive Rental - an inquiry / lead. Rental staff convert it to a quote and
 * then a booking. Mirrors the crm_leads funnel but rental-specific (vehicle
 * type, pickup/return, duration, KM requirement).
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_inquiries", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_ref: { type: DataTypes.INTEGER, allowNull: true }, // -> rider_users.id if known
    name: { type: DataTypes.STRING(160), allowNull: true },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    email: { type: DataTypes.STRING(160), allowNull: true },
    vehicle_type: { type: DataTypes.STRING(40), allowNull: true },
    pickup_location: { type: DataTypes.STRING(200), allowNull: true },
    return_location: { type: DataTypes.STRING(200), allowNull: true },
    pickup_at: { type: DataTypes.DATE, allowNull: true },
    return_at: { type: DataTypes.DATE, allowNull: true },
    duration_days: { type: DataTypes.INTEGER, allowNull: true },
    budget: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    km_requirement: { type: DataTypes.INTEGER, allowNull: true },
    notes: { type: DataTypes.STRING(400), allowNull: true },
    // new | contacted | quoted | kyc_pending | booking_pending | won | lost | cancelled
    lead_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "new" },
    source: { type: DataTypes.STRING(24), allowNull: true },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    // the car the customer asked about, the booking it became, and when the office first called (SLA)
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    booking_id: { type: DataTypes.INTEGER, allowNull: true },
    contacted_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "lead_status"] }],
  });
  return M;
};
