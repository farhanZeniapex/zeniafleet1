"use strict";
/**
 * ETMS: a security escort / marshal who can be assigned to a night trip when
 * the women-safety rule requires one (a woman as first pickup or last drop in
 * the night window). A female-guard option is supported via `gender`.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_escorts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: true },
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },
    name: { type: DataTypes.STRING(160), allowNull: false },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    gender: { type: DataTypes.STRING(1), allowNull: false, defaultValue: "U" },
    // active | inactive
    status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "active" },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id"] },
    ],
  });
  return M;
};
