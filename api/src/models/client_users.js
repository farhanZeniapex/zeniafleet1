"use strict";
/**
 * A login that belongs to a CUSTOMER, not to the fleet.
 *
 * Deliberately not a row in admin_users. An admin user has tenant-wide reach,
 * so putting Patel Infra's travel desk in that table means one forgotten scope
 * on one route shows them Needle's trips. A client user is anchored to a
 * customer_id at the identity layer, and the /client/v1 middleware folds that
 * customer_id into every query: the blast radius of a coding mistake is one
 * company's own data.
 *
 * Creation is two-tier by policy: the fleet's ops desk creates the client's
 * first `admin`, and that client admin may invite further users of their own
 * company: never of any other.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("client_users", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    email: { type: DataTypes.STRING(120), allowNull: false },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    password_hash: { type: DataTypes.STRING(100), allowNull: false },
    // admin : manage users, approve, everything below
    // desk  : book, see trips/slips
    // finance: invoices, slips, rate card
    // viewer: read-only
    role: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "desk" },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    last_login_at: { type: DataTypes.DATE, allowNull: true },
    created_by: { type: DataTypes.STRING(120), allowNull: true }, // who issued the login
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "email"] },
      { fields: ["tenant_id", "customer_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id", constraints: false });
  };
  return M;
};
