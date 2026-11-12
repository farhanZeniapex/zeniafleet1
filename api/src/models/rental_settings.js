"use strict";
/**
 * Self-Drive Rental (R5) - per-tenant SaaS configuration. The operational rules
 * that were hardcoded constants through R1..R4 live here, so a tenant tunes its
 * own thresholds, gates and defaults without a code change. One row per tenant;
 * the config resolver merges this over the shipped defaults. `config` holds the
 * open-ended bits (notification channel map, feature flags).
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_settings", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    // booking rules
    min_booking_hours: { type: DataTypes.INTEGER, allowNull: true },
    default_buffer_min: { type: DataTypes.INTEGER, allowNull: true },
    default_deposit: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    min_driver_age: { type: DataTypes.INTEGER, allowNull: true },
    // GPS control tower thresholds (R2)
    overspeed_kmph: { type: DataTypes.INTEGER, allowNull: true },
    offline_min: { type: DataTypes.INTEGER, allowNull: true },
    overdue_grace_min: { type: DataTypes.INTEGER, allowNull: true },
    online_min: { type: DataTypes.INTEGER, allowNull: true },
    // compliance gates (R3)
    police_gate_handover: { type: DataTypes.TINYINT, allowNull: true }, // hard-gate handover on cleared customer police verification
    require_onboarding_photos: { type: DataTypes.TINYINT, allowNull: true },
    doc_expiry_days: { type: DataTypes.JSON, allowNull: true }, // [90,30,15,7]
    // finance defaults (GST rate is CA-set, never hardcoded)
    default_sac_code: { type: DataTypes.STRING(8), allowNull: true },
    default_gst_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    // notification channel map + feature flags
    config: { type: DataTypes.JSON, allowNull: true },
    updated_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ unique: true, fields: ["tenant_id"] }],
  });
  return M;
};
