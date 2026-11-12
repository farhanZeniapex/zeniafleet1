"use strict";
/**
 * Public website keys. A tenant's own website embeds the enquiry widget with
 * one of these; the key names the tenant and the request Origin must exactly
 * match one of allowed_origins (scheme + host + optional port). The key is
 * public by design (it sits in page source), so the origin list IS the control.
 */
module.exports = (sequelize, DataTypes) =>
  sequelize.define("tenant_site_keys", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    label: { type: DataTypes.STRING(120), allowNull: true },
    public_key: { type: DataTypes.STRING(40), allowNull: false, unique: true }, // zf_pk_ + 24 hex
    allowed_origins: { type: DataTypes.JSON, allowNull: true },
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    uses: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    last_used_at: { type: DataTypes.DATE, allowNull: true },
    created_by: { type: DataTypes.STRING(160), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id"] }],
  });
