"use strict";
/**
 * notif_rules: tenant × event: which channels, to whom, when, and whether at all.
 *
 * The whole point of this table is that turning off "SMS on trip start" for one
 * tenant is a toggle, not a deploy. No row means "use the event's defaults":
 * a tenant that has never opened the Notification Center still gets sensible
 * behaviour, and the absence of a row is not the absence of a notification.
 *
 * Quiet hours are stored as minutes-from-midnight IST rather than a time string
 * so the comparison is arithmetic, and a window that wraps midnight
 * (start 1290 = 21:30, end 480 = 08:00) is expressible.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("notif_rules", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    event_key: { type: DataTypes.STRING(64), allowNull: false },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    channels: { type: DataTypes.TEXT, allowNull: true },         // JSON array; null = event default
    recipient_roles: { type: DataTypes.TEXT, allowNull: true },  // JSON array; null = event default
    delay_minutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    quiet_start_min: { type: DataTypes.INTEGER, allowNull: true },
    quiet_end_min: { type: DataTypes.INTEGER, allowNull: true },
    dedupe_window_minutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    escalate_after_minutes: { type: DataTypes.INTEGER, allowNull: true },
    escalate_to_role: { type: DataTypes.STRING(32), allowNull: true },
    // A cascade: [{after_minutes, channels, roles, stop_if}]: the four primitives
    // from the spec (delay · channel set · stop condition · escalation) and
    // deliberately nothing more. Anything richer belongs in Workflow Engine.
    steps: { type: DataTypes.TEXT, allowNull: true },
    updated_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "event_key"], unique: true }],
  });
  return M;
};
