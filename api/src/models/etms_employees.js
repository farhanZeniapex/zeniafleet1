"use strict";
/**
 * ETMS: the employee master. The person a trip serves.
 *
 * Distinct from `corporate_guests` (name/phone/email only): an employee carries
 * a geocoded home + pickup point, gender (needed for the night-safety rule),
 * department, cost centre and an emergency contact. `gender` = M|F|O|U; the
 * routing engine reads F to enforce no-lady-first-pickup / no-lady-last-drop.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_employees", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    site_id: { type: DataTypes.INTEGER, allowNull: true },
    emp_code: { type: DataTypes.STRING(48), allowNull: false },
    name: { type: DataTypes.STRING(160), allowNull: false },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    email: { type: DataTypes.STRING(160), allowNull: true },
    gender: { type: DataTypes.STRING(1), allowNull: false, defaultValue: "U" },
    department: { type: DataTypes.STRING(120), allowNull: true },
    grade: { type: DataTypes.STRING(48), allowNull: true },
    cost_centre_id: { type: DataTypes.INTEGER, allowNull: true },
    home_address: { type: DataTypes.STRING(400), allowNull: true },
    home_lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    home_lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    pickup_point: { type: DataTypes.STRING(240), allowNull: true },
    pickup_lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    pickup_lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    // { door, nodal, home_drop, night_eligible, special_need }
    eligibility: { type: DataTypes.JSON, allowNull: true },
    // { name, relation, phone }
    emergency_contact: { type: DataTypes.JSON, allowNull: true },
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "customer_id", "emp_code"] },
      { fields: ["tenant_id", "site_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id", constraints: false });
    M.belongsTo(models.etms_sites, { foreignKey: "site_id", constraints: false });
    M.belongsTo(models.client_cost_centres, { foreignKey: "cost_centre_id", constraints: false });
  };
  return M;
};
