"use strict";
/**
 * notif_events: THE CATALOGUE.
 *
 * One row per thing the platform can announce. Platform-wide (tenant_id is
 * always null): the *catalogue* is a property of the software, the *rules* are a
 * property of the tenant. Seeded from services/notify/catalogue.js.
 *
 * `variables` is the contract between a producer and a template. A template that
 * references a variable this row does not publish is refused at save time: that
 * one check is what stops a template library rotting into {{drivr_name}}.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("notif_events", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: true },      // always null; kept for symmetry
    key: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    module_key: { type: DataTypes.STRING(40), allowNull: false }, // joins the 74-module registry
    workspace: { type: DataTypes.STRING(24), allowNull: false },
    label: { type: DataTypes.STRING(120), allowNull: false },
    description: { type: DataTypes.STRING(255), allowNull: true },
    trigger_kind: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "action" }, // action|schedule|threshold
    recipient_roles: { type: DataTypes.TEXT, allowNull: true },   // JSON array
    default_channels: { type: DataTypes.TEXT, allowNull: true },  // JSON array
    variables: { type: DataTypes.TEXT, allowNull: true },         // JSON array of names
    category: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "utility" }, // utility|marketing|authentication
    priority: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 2 },  // 1 ships first
    severity: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "info" }, // info|warn|critical
    /**
     * TIME-CRITICAL: this event is about a clock, not an inbox.
     *
     * A driver allotted at 22:00 for a 06:00 pickup must be told at 22:00. Quiet
     * hours exist to stop a document-expiry reminder waking someone at 2am, not
     * to withhold the phone number of the cab arriving at dawn. Every
     * transactional trip event is marked here; only reminders, ageing sweeps and
     * digests are held.
     *
     * Events that are ALSO severity=critical (SOS, panic) additionally override
     * opt-out: a safety message is the one thing a person cannot pre-refuse.
     */
    bypass_quiet_hours: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    producer_live: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // does the emitting module exist today
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["module_key"] }, { fields: ["workspace"] }, { fields: ["priority"] }],
  });
  return M;
};
