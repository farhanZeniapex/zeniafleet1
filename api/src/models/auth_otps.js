"use strict";
/**
 * Unified login OTPs - the single phone-OTP the two apps (user side + driver/
 * partner side) use to sign in. Unlike etms_app_otps this row is deliberately
 * TENANT-AGNOSTIC and ROLE-AGNOSTIC: one code proves possession of a phone, and
 * only after it is verified does the identity resolver fan out across every
 * identity table to discover which {role, tenant} profiles that phone owns.
 *
 * A phone can belong to an employee in one tenant, a driver in another, and a
 * rental customer besides - so binding the OTP to a single tenant/role up front
 * (as the per-app OTP does) would break the "enter your number, we recognise
 * you" flow. Short-lived and single-use.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("auth_otps", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    phone: { type: DataTypes.STRING(20), allowNull: false }, // normalised 10-digit
    // QA-2026-11 P0-11: the plaintext code is never stored; `code` holds "#" and
    // the verify compares code_hash (sha256 with the server pepper).
    code: { type: DataTypes.STRING(8), allowNull: false },
    code_hash: { type: DataTypes.STRING(64), allowNull: true },
    expires_at: { type: DataTypes.DATE, allowNull: false },
    used: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    attempts: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 }, // wrong-code tries, capped
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["phone"] },
      { fields: ["expires_at"] },
    ],
  });
  return M;
};
