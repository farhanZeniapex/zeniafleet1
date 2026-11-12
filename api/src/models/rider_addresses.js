"use strict";
// A rider's saved pickup/drop places: "Home", "Office", "Mom's place".
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rider_addresses", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    rider_id: { type: DataTypes.INTEGER, allowNull: false },
    label: { type: DataTypes.STRING(60), allowNull: false },
    address: { type: DataTypes.STRING(255), allowNull: false },
    city: { type: DataTypes.STRING(80), allowNull: true },
    latitude: { type: DataTypes.FLOAT, allowNull: true },
    longitude: { type: DataTypes.FLOAT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { indexes: [{ fields: ["tenant_id", "rider_id"] }] });
  return M;
};
