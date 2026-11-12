"use strict";
/** Rental partner network: a duty broadcast to eligible partners; first accept wins. A customer deal (inquiry) is fulfilled by the car the winning partner names. */
module.exports = (sequelize, DataTypes) => sequelize.define("rental_duty_push", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  booking_id: { type: DataTypes.INTEGER, allowNull: true },
  location_id: { type: DataTypes.INTEGER, allowNull: true },
  city: { type: DataTypes.STRING(80), allowNull: true },
  vehicle_class: { type: DataTypes.STRING(24), allowNull: true },
  pickup_at: { type: DataTypes.DATE, allowNull: true },
  return_at: { type: DataTypes.DATE, allowNull: true },
  vendor_rate: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  // open | assigned | expired | cancelled
  status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "open" },
  assigned_vendor_id: { type: DataTypes.INTEGER, allowNull: true },
  assigned_at: { type: DataTypes.DATE, allowNull: true },
  accept_deadline: { type: DataTypes.DATE, allowNull: true },
  notified_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  created_by: { type: DataTypes.STRING(120), allowNull: true },
  // the customer deal a partner car fulfils; the booking is created when a partner accepts with a car
  inquiry_id: { type: DataTypes.INTEGER, allowNull: true },
  customer_ref: { type: DataTypes.INTEGER, allowNull: true },
  rate_plan_id: { type: DataTypes.INTEGER, allowNull: true },
  customer_total: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
  pickup_location: { type: DataTypes.STRING(200), allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ fields: ["tenant_id", "status"] }] });
