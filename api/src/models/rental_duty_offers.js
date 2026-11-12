"use strict";
/** Rental partner network: per-partner offer state within a duty push (vendor_id -> vendors.id). */
module.exports = (sequelize, DataTypes) => sequelize.define("rental_duty_offers", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  push_id: { type: DataTypes.INTEGER, allowNull: false },
  vendor_id: { type: DataTypes.INTEGER, allowNull: false },
  // notified | accepted | declined | lost | expired
  state: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "notified" },
  eligible: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
  responded_at: { type: DataTypes.DATE, allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ unique: true, fields: ["push_id", "vendor_id"] }, { fields: ["tenant_id", "vendor_id"] }] });
