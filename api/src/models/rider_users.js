"use strict";
/**
 * A RETAIL rider's own login on pulpitcabs.com: the third identity tier:
 *
 *   admin_users   → the fleet's staff (tenant-wide reach)
 *   client_users  → a corporate customer's travel desk (anchored to customer_id)
 *   rider_users   → one person who books cabs for themselves
 *
 * Deliberately its own table for the same blast-radius reason client_users is:
 * the /rider/v1 middleware folds rider id into every query, so a coding
 * mistake exposes one person's trips, never the tenant's.
 *
 * email_verified gates login (the OTP proves the inbox is theirs before any
 * booking data attaches to it). phone_verified stays 0 until an SMS gateway
 * exists: the column is here so Phase 2 doesn't need a migration.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rider_users", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    company_name: { type: DataTypes.STRING(160), allowNull: true },
    email: { type: DataTypes.STRING(120), allowNull: false },
    phone: { type: DataTypes.STRING(20), allowNull: false },
    password_hash: { type: DataTypes.STRING(100), allowNull: false },
    email_verified: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    phone_verified: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    gstin: { type: DataTypes.STRING(20), allowNull: true },        // for GST invoices in their company's name
    billing_address: { type: DataTypes.STRING(255), allowNull: true },
    // {email_booking:1, email_marketing:0, ...}: honoured by the notify engine
    notif_prefs: { type: DataTypes.JSON, allowNull: true },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    last_login_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "email"] },
      { fields: ["tenant_id", "phone"] },
    ],
  });
  return M;
};
