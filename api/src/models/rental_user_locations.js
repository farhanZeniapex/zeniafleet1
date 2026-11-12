"use strict";
/**
 * Self-Drive Rental (R1) - location-scoped access. Grants an admin user the
 * right to operate a specific rental location. A user with zero rows here is
 * unrestricted (sees every location, backward compatible with the pre-R1
 * behaviour); a user with one or more rows is confined to those locations and
 * their descendants (a city grant cascades to its hubs and yards). Owner and
 * platform_admin roles bypass this entirely. This is the "Ahmedabad supervisor
 * sees only Ahmedabad" control.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_user_locations", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    admin_user_id: { type: DataTypes.INTEGER, allowNull: false },
    location_id: { type: DataTypes.INTEGER, allowNull: false },
    // view | operate | manage - operational hint, not yet a hard gate
    access_level: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "operate" },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "admin_user_id", "location_id"] },
      { fields: ["tenant_id", "admin_user_id"] },
    ],
  });
  return M;
};
