"use strict";
/**
 * Self-Drive Rental: co-ownership and payout terms per vehicle. An owner/host
 * is a `vendors` row (vendor_type = owner/host). A vehicle can have several
 * owners with ownership percentages; revenue distributes by these rules. Payout
 * may be revenue-share, a fixed monthly amount, or a minimum guarantee.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_vehicle_ownership", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: false },
    owner_id: { type: DataTypes.INTEGER, allowNull: false }, // -> vendors.id
    ownership_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    // revenue_share | fixed_monthly | min_guarantee
    payout_type: { type: DataTypes.STRING(14), allowNull: false, defaultValue: "revenue_share" },
    share_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    fixed_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    min_guarantee: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    expense_share_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    // { maintenance, insurance, damage } -> owner | operator
    responsibilities: { type: DataTypes.JSON, allowNull: true },
    active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "vehicle_id"] },
      { fields: ["tenant_id", "owner_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.vendors, { foreignKey: "owner_id", constraints: false });
    M.belongsTo(models.fleet_vehicles, { foreignKey: "vehicle_id", constraints: false });
  };
  return M;
};
