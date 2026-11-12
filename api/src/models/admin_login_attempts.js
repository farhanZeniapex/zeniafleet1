"use strict";
/**
 * Console sign-in attempts: one row per attempt on /auth/login or
 * /auth/platform_login, success or failure. Ported from Yug P0 (853f695,
 * rental_login_attempts) and made platform-wide, because every ZeniaFleets
 * workspace shares one sign-in.
 *
 * Two jobs:
 *   - a security log an admin can read (who signed in, from where, every failed
 *     try), and
 *   - the source of the lockout: LOGIN_MAX_FAILS failures for one email inside
 *     the window lock that account; the lock clears on the next success, when
 *     the window passes, or when an admin unlocks it.
 *
 * tenant_id is nullable: a failed attempt on an unknown email belongs to no
 * company, and platform staff have no tenant. Passwords are never stored.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("admin_login_attempts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: true },
    email: { type: DataTypes.STRING(160), allowNull: false },
    door: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "console" }, // console | platform
    ip: { type: DataTypes.STRING(64), allowNull: true },
    ok: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    reason: { type: DataTypes.STRING(32), allowNull: true }, // ok | bad_password | unknown_email | locked | unlocked
    user_agent: { type: DataTypes.STRING(255), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    timestamps: false,
    indexes: [
      { fields: ["email", "created_at"], name: "ix_login_email_at" },
      { fields: ["tenant_id", "created_at"], name: "ix_login_tenant_at" },
    ],
  });
  return M;
};
