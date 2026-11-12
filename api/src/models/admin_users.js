"use strict";
// role per conventions §3: platform_admin (cross-tenant Zenia staff) | org_owner |
// org_admin | ops_manager | dispatcher | accountant | fleet_admin | sales_exec
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("admin_users", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    role_key: { type: DataTypes.STRING(32), allowNull: true }, // → roles.key (grant matrix). null = tenant default
    tenant_id: { type: DataTypes.INTEGER, allowNull: true }, // null only for platform_admin
    name: { type: DataTypes.STRING(120), allowNull: false },
    // Notifications to internal roles (ops, accounts, compliance) resolve through
    // here, so a console user without a number simply cannot be reached on
    // WhatsApp or SMS: the outbox records that as skipped_no_contact.
    phone: { type: DataTypes.STRING(32), allowNull: true },
    // profile photo as a small data-URL (client resizes before upload):
    // added by migrate-profile.js on existing databases
    avatar: { type: DataTypes.TEXT("medium"), allowNull: true },
    email: { type: DataTypes.STRING(191), allowNull: false, unique: true },
    password_hash: { type: DataTypes.STRING(191), allowNull: false },
    role: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "ops_manager" },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.tenants, { foreignKey: "tenant_id" });
  };
  return M;
};
