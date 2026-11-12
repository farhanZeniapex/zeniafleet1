"use strict";
/**
 * Database connections the Control Center knows about: the platform's own
 * database, a future per-tenant database, an archive. Stored and TESTED from
 * the Platform module; nothing here switches the running API's database (that
 * is a server-side change done through the runbook).
 *
 * The password is sealed with services/notify/secretbox (AES-256-GCM) and the
 * API never returns it: a UI only learns has_password.
 */
module.exports = (sequelize, DataTypes) =>
  sequelize.define("platform_db_connections", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(120), allowNull: false },
    purpose: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "other" }, // platform | tenant | archive | other
    host: { type: DataTypes.STRING(253), allowNull: false },
    port: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 3306 },
    username: { type: DataTypes.STRING(120), allowNull: false },
    database_name: { type: DataTypes.STRING(120), allowNull: false },
    password_enc: { type: DataTypes.TEXT, allowNull: true },
    tenant_ids: { type: DataTypes.JSON, allowNull: true }, // [tenant ids] for a per-tenant database
    last_test_at: { type: DataTypes.DATE, allowNull: true },
    last_test_ok: { type: DataTypes.TINYINT, allowNull: true },
    last_test_note: { type: DataTypes.STRING(255), allowNull: true },
    created_by: { type: DataTypes.STRING(160), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["purpose"] }],
  });
