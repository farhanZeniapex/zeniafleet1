"use strict";
/**
 * ETMS app login OTPs: phone-OTP auth for the employee and driver Flutter apps
 * (/emp/v1, /drv/v1). `role` = emp | drv. The tenant is resolved from the
 * identity (an employee's phone, a driver's phone_number) at request time, so a
 * verify can mint a correctly-scoped token. Short-lived and single-use.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_app_otps", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    role: { type: DataTypes.STRING(4), allowNull: false }, // emp | drv
    phone: { type: DataTypes.STRING(20), allowNull: false },
    // QA-2026-11 P0-11: the plaintext code is never stored. `code` keeps the
    // legacy NOT NULL column satisfied with "#"; the check reads code_hash.
    code: { type: DataTypes.STRING(8), allowNull: false },
    code_hash: { type: DataTypes.STRING(64), allowNull: true }, // sha256(pepper|role|phone|code)
    attempts: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 }, // wrong tries, capped at 5
    identity_id: { type: DataTypes.INTEGER, allowNull: true }, // employee_id or driver_id
    expires_at: { type: DataTypes.DATE, allowNull: false },
    used: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["role", "phone"] },
      { fields: ["tenant_id", "phone"] },
    ],
  });
  return M;
};
