"use strict";
/**
 * ETMS: an employee's non-travel window. Marked by the employee (app) or the
 * transport admin. Overlapping roster lines are suppressed before allocation so
 * no vehicle is planned for someone who is not coming.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_leaves", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    employee_id: { type: DataTypes.INTEGER, allowNull: false },
    from_date: { type: DataTypes.DATEONLY, allowNull: false },
    to_date: { type: DataTypes.DATEONLY, allowNull: false },
    // leave | wfh | week_off | non_travel
    kind: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "non_travel" },
    reason: { type: DataTypes.STRING(240), allowNull: true },
    created_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "employee_id"] },
      { fields: ["tenant_id", "from_date", "to_date"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.etms_employees, { foreignKey: "employee_id", constraints: false });
  };
  return M;
};
