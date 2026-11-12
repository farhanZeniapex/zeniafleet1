"use strict";
// One row per personalised promo code minted for a rider (keyed by the code,
// which is derived from their phone). Upserted on every carousel send
// (send_count / last_sent_at) and stamped on redemption via /apply_coupon.
// This is the issued -> redeemed funnel the marketing read needs: how many
// personal codes went out, how many came back, and the order value they came
// back on.
module.exports = (sequelize, DataTypes) =>
  sequelize.define("promo_issuance", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    code: { type: DataTypes.STRING(45), allowNull: false, unique: true },
    coupon_id: { type: DataTypes.INTEGER, allowNull: true }, // -> coupon_code.id
    phone: { type: DataTypes.STRING(20), allowNull: true },
    channel: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "whatsapp_carousel" },
    source: { type: DataTypes.STRING(20), allowNull: true },
    campaign: { type: DataTypes.STRING(60), allowNull: true },
    discount_type: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "percent" },
    discount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 10 },
    max_discount: { type: DataTypes.FLOAT, allowNull: true }, // rupee cap that was in force at issue
    first_visitor_id: { type: DataTypes.INTEGER, allowNull: true },
    web_trip_unique_id: { type: DataTypes.STRING(24), allowNull: true },
    // issued side of the funnel
    send_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    issued_at: { type: DataTypes.DATE, allowNull: true },
    last_sent_at: { type: DataTypes.DATE, allowNull: true },
    // redeemed side of the funnel
    redeemed_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    redeemed_at: { type: DataTypes.DATE, allowNull: true },
    redeemed_visitor_id: { type: DataTypes.INTEGER, allowNull: true },
    redeemed_amount: { type: DataTypes.FLOAT, allowNull: true },        // discount value applied
    redeemed_grand_total: { type: DataTypes.FLOAT, allowNull: true },   // order value at redemption
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
