"use strict";
/**
 * ETMS: a shift master for a site: the login/logout clock the roster snaps to.
 *
 * `is_night` plus the night window drive the women-safety rules engine
 * (First-Pick/Last-Drop, escort auto-assign). The window is stored per shift so
 * a customer in a state with a different statutory window can be configured
 * without touching code.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_shifts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    site_id: { type: DataTypes.INTEGER, allowNull: false },
    code: { type: DataTypes.STRING(32), allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: true },
    // login | logout | both
    direction: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "both" },
    login_time: { type: DataTypes.TIME, allowNull: true },
    logout_time: { type: DataTypes.TIME, allowNull: true },
    // free text pattern e.g. "MON-SAT" or a JSON string of weekdays
    week_pattern: { type: DataTypes.STRING(64), allowNull: true },
    is_night: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    night_window_start: { type: DataTypes.TIME, allowNull: true, defaultValue: "20:00:00" },
    night_window_end: { type: DataTypes.TIME, allowNull: true, defaultValue: "06:00:00" },
    // rule pack key, e.g. "KA" (Karnataka), "TG" (Telangana)
    rule_pack: { type: DataTypes.STRING(8), allowNull: true },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "site_id", "code"] },
      { fields: ["tenant_id", "site_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.etms_sites, { foreignKey: "site_id", constraints: false });
  };
  return M;
};
