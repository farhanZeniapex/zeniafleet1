"use strict";
/**
 * Contact people attached to a Customer Master row.
 *
 * A corporate account has a travel desk; a government department has a nodal
 * officer with a designation; a retail rider is their own contact. Previously
 * these were three different column sets on three different tables
 * (corporate_clients.travel_desk_*, gov_departments.officer_*): one child
 * table replaces all of them.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("customer_contacts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    designation: { type: DataTypes.STRING(80), allowNull: true }, // "Sr. DME", "Travel Desk"
    phone: { type: DataTypes.STRING(20), allowNull: true },
    email: { type: DataTypes.STRING(120), allowNull: true },
    // travel_desk | officer | billing | escalation
    role: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "travel_desk" },
    is_primary: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "customer_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id", constraints: false });
  };
  return M;
};
