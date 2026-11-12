"use strict";
/** Rental growth: a discount code. loyalty = issued to a customer on a completed booking (single use, base fare only); referral = off a new customer's first booking. Every redemption is a bill line, so give-away is auditable. */
module.exports = (sequelize, DataTypes) => sequelize.define("rental_loyalty_codes", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  code: { type: DataTypes.STRING(24), allowNull: false },
  kind: { type: DataTypes.STRING(10), allowNull: false }, // loyalty | referral
  customer_ref: { type: DataTypes.INTEGER, allowNull: true }, // who may use it
  pct: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 5 },
  status: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "active" }, // active | used | void | expired
  issued_for_booking: { type: DataTypes.INTEGER, allowNull: true },
  used_booking: { type: DataTypes.INTEGER, allowNull: true },
  used_at: { type: DataTypes.DATE, allowNull: true },
  valid_till: { type: DataTypes.DATEONLY, allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ unique: true, fields: ["tenant_id", "code"] }, { fields: ["tenant_id", "customer_ref"] }, { fields: ["tenant_id", "status"] }] });
