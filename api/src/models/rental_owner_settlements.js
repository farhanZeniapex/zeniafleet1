"use strict";
/**
 * Self-Drive Rental: an owner/host payout, per booking or per period. Gross
 * revenue less platform fee and adjustments times the owner's ownership share
 * (from rental_vehicle_ownership) gives net_payable. Flows to the money ledger.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_owner_settlements", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    owner_id: { type: DataTypes.INTEGER, allowNull: false }, // -> vendors.id
    booking_id: { type: DataTypes.INTEGER, allowNull: true },
    period: { type: DataTypes.STRING(7), allowNull: true }, // YYYY-MM for period payouts
    gross: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    platform_fee: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    maint_adj: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    damage_adj: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    other_adj: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    owner_share: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    already_paid: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    net_payable: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    // pending | paid
    payout_status: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "pending" },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "owner_id"] },
      { fields: ["tenant_id", "booking_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.vendors, { foreignKey: "owner_id", constraints: false });
  };
  return M;
};
