"use strict";
module.exports = (sequelize, DataTypes) =>
  sequelize.define("business_inquiries", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: 1 },
    company_name: { type: DataTypes.STRING(191), allowNull: true },
    contact_name: { type: DataTypes.STRING(120), allowNull: true },
    phone_number: { type: DataTypes.STRING(20), allowNull: true },
    email: { type: DataTypes.STRING(191), allowNull: true },
    message: { type: DataTypes.TEXT, allowNull: true },
    payload_json: { type: DataTypes.JSON, allowNull: true },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 }, // 1 new · 2 contacted
    handled_at: { type: DataTypes.DATE, allowNull: true },
    // Legacy table: these B2B leads were folded into the Visitors queue on
    // 2026-08-25. This marks the visitor row each was copied into, so the
    // one-time migration is idempotent and the trail back is kept.
    moved_to_visitor_id: { type: DataTypes.INTEGER, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
