"use strict";
/**
 * ETMS: one employee's pickup or drop within a trip. The ordered stop list is
 * the driver's manifest and the boarding/no-show record.
 *
 * `is_first` / `is_last` / `is_female` are denormalised so the night-safety
 * rule (no woman first pickup or last drop) can be evaluated and enforced when
 * the sequence is set, and audited afterwards, without a join back to the
 * employee master on every check.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_trip_stops", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_id: { type: DataTypes.INTEGER, allowNull: false },
    employee_id: { type: DataTypes.INTEGER, allowNull: false },
    seq: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // pickup | drop
    kind: { type: DataTypes.STRING(8), allowNull: false },
    point_addr: { type: DataTypes.STRING(240), allowNull: true },
    lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    eta: { type: DataTypes.DATE, allowNull: true },
    // pending | boarded | no_show | dropped
    boarding_status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "pending" }, // QA-2026-11c: rescue statuses are longer than 10
    board_at: { type: DataTypes.DATE, allowNull: true },
    board_gps_lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    board_gps_lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    otp_code: { type: DataTypes.STRING(8), allowNull: true },
    no_show_reason: { type: DataTypes.STRING(160), allowNull: true },
    no_show_photo_url: { type: DataTypes.TEXT("long"), allowNull: true },
    safe_reach_confirmed_at: { type: DataTypes.DATE, allowNull: true },
    wait_started_at: { type: DataTypes.DATE, allowNull: true },
    is_first: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    is_last: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    is_female: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "trip_id"] },
      { fields: ["tenant_id", "employee_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.etms_trips, { foreignKey: "trip_id", constraints: false });
    M.belongsTo(models.etms_employees, { foreignKey: "employee_id", constraints: false });
  };
  return M;
};
