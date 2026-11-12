"use strict";
/**
 * What a tenant has BOUGHT, one row per module.
 *
 * Before Phase C the only entitlement signal was `tenants.workspaces` (a JSON
 * array) and it gated nothing but the workspace switcher: every module inside
 * an entitled workspace was reachable, and the API never checked at all.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("entitlements", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    module_key: { type: DataTypes.STRING(48), allowNull: false }, // → modules.js MODULE_KEYS
    enabled: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    price_monthly: { type: DataTypes.INTEGER, allowNull: true }, // ₹/month, for the invoice preview
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ unique: true, fields: ["tenant_id", "module_key"] }],
  });
  return M;
};
