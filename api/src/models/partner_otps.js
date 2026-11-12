"use strict";
// One-time codes for the vendor/partner registration (Phase 1 mobile verify).
// The CODE IS NEVER STORED, only its SHA-256 hash, same discipline as
// rider_otps. request_id ties a verify back to a specific send.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("partner_otps", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    mobile_number: { type: DataTypes.STRING(20), allowNull: false },
    request_id: { type: DataTypes.STRING(40), allowNull: false },
    code_hash: { type: DataTypes.STRING(64), allowNull: false },
    expires_at: { type: DataTypes.DATE, allowNull: false },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    used: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["mobile_number"] }, { fields: ["request_id"] }],
  });
  return M;
};
