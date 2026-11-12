"use strict";
/** One row per (role, module) the role may open. Absence means denied. */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("role_grants", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    role_id: { type: DataTypes.INTEGER, allowNull: false },
    module_key: { type: DataTypes.STRING(48), allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ unique: true, fields: ["role_id", "module_key"] }, { fields: ["tenant_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.roles, { foreignKey: "role_id", constraints: false });
  };
  return M;
};
