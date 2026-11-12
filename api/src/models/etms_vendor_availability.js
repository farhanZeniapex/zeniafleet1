"use strict";
/**
 * ETMS (hybrid model): a transporter's declaration of how many cabs it can put
 * on the road for a site on a given day. Allocation draws from owned vehicles
 * first, then from confirmed vendor availability.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_vendor_availability", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vendor_id: { type: DataTypes.INTEGER, allowNull: false },
    site_id: { type: DataTypes.INTEGER, allowNull: true },
    avail_date: { type: DataTypes.DATEONLY, allowNull: false },
    vehicle_type: { type: DataTypes.STRING(32), allowNull: true },
    cabs_declared: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    cabs_confirmed: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    note: { type: DataTypes.STRING(240), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      // explicit name: the auto-generated one exceeds MySQL's 64-char identifier limit
      { name: "ux_etms_vavail_slot", unique: true, fields: ["tenant_id", "vendor_id", "site_id", "avail_date", "vehicle_type"] },
      { fields: ["tenant_id", "avail_date"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.vendors, { foreignKey: "vendor_id", constraints: false });
  };
  return M;
};
