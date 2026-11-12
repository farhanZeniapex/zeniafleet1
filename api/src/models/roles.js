"use strict";
/**
 * A tenant-defined role. Replaces the hardcoded 5-role array that
 * `GET /core/roles` used to return and nothing ever read.
 *
 * `is_admin` roles bypass the grant matrix entirely: a tenant must always have
 * one, otherwise a bad grant edit could lock everyone out of Roles & Access and
 * leave no way back in.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("roles", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    key: { type: DataTypes.STRING(32), allowNull: false }, // super | fleetadmin | accounts …
    label: { type: DataTypes.STRING(60), allowNull: false },
    sub: { type: DataTypes.STRING(120), allowNull: true },
    is_admin: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ unique: true, fields: ["tenant_id", "key"] }],
  });
  M.associate = (models) => {
    M.hasMany(models.role_grants, { foreignKey: "role_id", constraints: false });
  };
  return M;
};
