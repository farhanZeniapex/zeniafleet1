"use strict";
/**
 * Self-Drive Rental (R1) - the operating-location master. A self-referential
 * hierarchy: City -> Hub -> Yard. A "city" groups the hubs in a metro
 * (e.g. Ahmedabad), a "hub" is an operating branch inside that city, a "yard"
 * is a physical pickup/parking point under a hub. `branch_id` on the rental
 * tables (config, rate_plans, pricing_rules, bookings) points at a row here;
 * kept as a loose integer for backward compatibility, resolved through this
 * master by the allocation and pricing engines.
 *
 * `parent_id` is null for a city and points one level up otherwise. `code` is
 * the human-facing short key (unique per tenant) used in booking numbers and
 * exports. lat/lng let the allocation engine rank by distance later.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_locations", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    parent_id: { type: DataTypes.INTEGER, allowNull: true },
    // city | hub | yard
    kind: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "hub" },
    code: { type: DataTypes.STRING(24), allowNull: true },
    name: { type: DataTypes.STRING(120), allowNull: false },
    address: { type: DataTypes.STRING(240), allowNull: true },
    city: { type: DataTypes.STRING(80), allowNull: true },
    state: { type: DataTypes.STRING(60), allowNull: true },
    pincode: { type: DataTypes.STRING(10), allowNull: true },
    lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    contact_name: { type: DataTypes.STRING(120), allowNull: true },
    contact_phone: { type: DataTypes.STRING(24), allowNull: true },
    // a yard/hub the public storefront can offer as a pickup point
    is_pickup_point: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "code"] },
      { fields: ["tenant_id", "kind"] },
      { fields: ["tenant_id", "parent_id"] },
      { fields: ["tenant_id", "active"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(M, { as: "parent", foreignKey: "parent_id", constraints: false });
  };
  return M;
};
