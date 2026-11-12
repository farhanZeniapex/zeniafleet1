"use strict";
// coupon_for: 'OutStation' | 'Rental' | 'Local' | 'ALL'  (literal strings the website sends; ALL = any category)
module.exports = (sequelize, DataTypes) =>
  sequelize.define("coupon_code", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: 1 },
    code: { type: DataTypes.STRING(45), allowNull: false },
    label: { type: DataTypes.STRING(120), allowNull: true }, // human name shown in the builder, e.g. "Diwali Sale"
    coupon_for: { type: DataTypes.STRING(45), allowNull: false }, // 'OutStation'|'Rental'|'Local'|'ALL'
    discount: { type: DataTypes.FLOAT, allowNull: false }, // rupees when flat, percentage (0-100) when percent
    discount_type: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "flat" }, // 'flat' | 'percent'
    max_discount: { type: DataTypes.FLOAT, allowNull: true }, // rupee cap for a percent coupon (null/0 = uncapped)
    usage_limit: { type: DataTypes.INTEGER, allowNull: true }, // max total redemptions (null = unlimited)
    used_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    created_by_admin_id: { type: DataTypes.INTEGER, allowNull: true }, // who built it (null = auto/system)
    start_date: { type: DataTypes.DATEONLY, allowNull: false },
    end_date: { type: DataTypes.DATEONLY, allowNull: false },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
