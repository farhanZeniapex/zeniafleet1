"use strict";
// One-time codes for the rider auth flows. The CODE IS NEVER STORED: only its
// hash: because an OTP table in plaintext is a password list with extra steps.
// purpose: verify_email | reset_password  (login_otp reserved for the SMS phase)
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rider_otps", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    rider_id: { type: DataTypes.INTEGER, allowNull: true },
    purpose: { type: DataTypes.STRING(20), allowNull: false },
    target: { type: DataTypes.STRING(120), allowNull: false },   // the email (or phone later) it was sent to
    code_hash: { type: DataTypes.STRING(64), allowNull: false },
    expires_at: { type: DataTypes.DATE, allowNull: false },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    used: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "target", "purpose"] }],
  });
  return M;
};
