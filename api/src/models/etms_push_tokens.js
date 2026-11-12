"use strict";
/**
 * Device push tokens (FCM / APNs) for the ETMS employee and driver apps. The
 * app posts its token after login; the notification engine (once live) targets
 * these for in-app push. role = emp | drv, identity_id = employee_id / driver_id.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_push_tokens", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    role: { type: DataTypes.STRING(4), allowNull: false },
    identity_id: { type: DataTypes.INTEGER, allowNull: false },
    token: { type: DataTypes.STRING(255), allowNull: false },
    platform: { type: DataTypes.STRING(12), allowNull: true }, // android | ios
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["role", "token"], name: "ux_etms_push_tok" },
      { fields: ["tenant_id", "role", "identity_id"] },
    ],
  });
  return M;
};
