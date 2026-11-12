"use strict";
/**
 * ETMS: an SOS / panic raised from the employee or driver app. Lands on the
 * control tower with SLA timers. The notification for this event bypasses
 * opt-out (already special-cased in services/notify) because it is a safety
 * signal, not marketing.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_sos_events", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_id: { type: DataTypes.INTEGER, allowNull: true },
    // employee | driver
    raised_by_kind: { type: DataTypes.STRING(10), allowNull: false },
    raised_by_id: { type: DataTypes.INTEGER, allowNull: true },
    employee_id: { type: DataTypes.INTEGER, allowNull: true },
    lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    // raised | acknowledged | dispatched | resolved | false_alarm
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "raised" },
    raised_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    ack_at: { type: DataTypes.DATE, allowNull: true },
    ack_by: { type: DataTypes.STRING(120), allowNull: true },
    ack_secs: { type: DataTypes.INTEGER, allowNull: true },
    resolved_at: { type: DataTypes.DATE, allowNull: true },
    resolved_by: { type: DataTypes.STRING(120), allowNull: true },
    note: { type: DataTypes.STRING(400), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "status"] },
      { fields: ["tenant_id", "trip_id"] },
    ],
  });
  return M;
};
