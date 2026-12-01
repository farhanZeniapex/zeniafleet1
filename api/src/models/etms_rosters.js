"use strict";
/**
 * ETMS: one line of the plan: this employee travels on this date, this shift,
 * this direction. The roster is what the allocation engine consumes to form
 * trips.
 *
 * A leave / week-off row (etms_leaves) suppresses matching lines before
 * allocation, so a suppressed employee simply is not turned into a stop.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_rosters", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    site_id: { type: DataTypes.INTEGER, allowNull: false },
    employee_id: { type: DataTypes.INTEGER, allowNull: false },
    shift_id: { type: DataTypes.INTEGER, allowNull: false },
    ride_date: { type: DataTypes.DATEONLY, allowNull: false },
    // login | logout
    direction: { type: DataTypes.STRING(8), allowNull: false },
    pickup_point: { type: DataTypes.STRING(240), allowNull: true },
    // planned | booked | allocated | cancelled | no_show | completed
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "planned" },
    // recurring | adhoc | import | self
    source: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "recurring" },
    cutoff_at: { type: DataTypes.DATE, allowNull: true },
    trip_id: { type: DataTypes.INTEGER, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, name: "ux_etms_rosters_tenant_emp_date_dir", fields: ["tenant_id", "employee_id", "ride_date", "direction"] },
      { fields: ["tenant_id", "site_id", "ride_date"] },
      { fields: ["tenant_id", "trip_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.etms_employees, { foreignKey: "employee_id", constraints: false });
    M.belongsTo(models.etms_shifts, { foreignKey: "shift_id", constraints: false });
  };
  return M;
};
