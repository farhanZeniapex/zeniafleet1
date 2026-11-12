"use strict";
/**
 * Per-tenant white-label + integration settings. One row per tenant. This is
 * what makes ZeniaFleets a SaaS an operator (e.g. Pulpit Mobility) can rebrand
 * as their own and run for their client (e.g. Google): the operator's logo and
 * product name, their colours, their own Google Maps key, and the domains the
 * app answers on. SMS / email / WhatsApp providers live in notif_providers
 * (already per-tenant); this row points to the rest.
 *
 * Secrets (maps_key_enc) are stored via services/secretbox (AES-256-GCM).
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("tenant_settings", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    // ---- white-label branding ----
    product_name: { type: DataTypes.STRING(80), allowNull: true },   // "Pulpit Commute"
    logo_path: { type: DataTypes.STRING(200), allowNull: true },     // operator logo (disk, via branding service)
    primary_color: { type: DataTypes.STRING(9), allowNull: true, defaultValue: "#F94F10" },
    accent_color: { type: DataTypes.STRING(9), allowNull: true },
    login_tagline: { type: DataTypes.STRING(160), allowNull: true },
    powered_by: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 }, // show "powered by ZeniaFleets"
    support_email: { type: DataTypes.STRING(160), allowNull: true },
    support_phone: { type: DataTypes.STRING(32), allowNull: true },
    // ---- integrations ----
    maps_mode: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "shared" }, // shared (platform env) | custom
    maps_key_enc: { type: DataTypes.TEXT, allowNull: true },          // tenant's own Google Maps key, encrypted
    // ---- domain binding ----
    primary_domain: { type: DataTypes.STRING(120), allowNull: true }, // commute.pulpit.com
    domains: { type: DataTypes.JSON, allowNull: true },               // [ additional hostnames ]
    // ---- misc ----
    extra: { type: DataTypes.JSON, allowNull: true },
    updated_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id"], name: "ux_tenant_settings" },
      { fields: ["primary_domain"] },
    ],
  });
  return M;
};
