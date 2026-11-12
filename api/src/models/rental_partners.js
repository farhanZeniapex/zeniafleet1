"use strict";
/**
 * Rental partner network: a Vendor Master row's membership in the self-drive
 * partner network (car owners who supply cars for duties).
 *
 * The vendor itself (name, phone, GSTIN, PAN, bank, TDS) lives ONLY in the
 * shared `vendors` master, so a partner who also supplies corporate or ETMS
 * cabs is one vendor, one bank account, one TDS profile across the platform.
 * This row holds just what the rental network adds: approval, fleet size and
 * the reliability score the duty buzzer ranks by.
 */
module.exports = (sequelize, DataTypes) => sequelize.define("rental_partners", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  vendor_id: { type: DataTypes.INTEGER, allowNull: false }, // -> vendors.id
  owner_name: { type: DataTypes.STRING(120), allowNull: true },
  num_cabs: { type: DataTypes.INTEGER, allowNull: true },
  // pending | approved | rejected | suspended
  status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "pending" },
  reliability_score: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 100 },
  no_shows: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  approved_by: { type: DataTypes.STRING(120), allowNull: true },
  approved_at: { type: DataTypes.DATE, allowNull: true },
  notes: { type: DataTypes.STRING(300), allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ name: "ux_rpartner_vendor", unique: true, fields: ["tenant_id", "vendor_id"] }, { fields: ["tenant_id", "status"] }] });
