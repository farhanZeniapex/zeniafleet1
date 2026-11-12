"use strict";
/** Rental growth: a customer's permanent referral code and who they referred. The referrer's reward is earned only after the referee's first booking completes. */
module.exports = (sequelize, DataTypes) => sequelize.define("rental_referrals", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  customer_ref: { type: DataTypes.INTEGER, allowNull: false },
  referral_code: { type: DataTypes.STRING(24), allowNull: false },
  referred_by_code: { type: DataTypes.STRING(24), allowNull: true },
  referred_by_customer: { type: DataTypes.INTEGER, allowNull: true },
  reward_status: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "none" }, // none | pending | earned | paid
  reward_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ unique: true, fields: ["tenant_id", "customer_ref"] }, { unique: true, fields: ["tenant_id", "referral_code"] }] });
