"use strict";
// Fleet / hub master (Enterprise Core → Fleets). A hub groups vehicles by city;
// ownership is in_house (company-owned) or vendor (partner-supplied pool).
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("fleets", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    fleet_code: { type: DataTypes.STRING(12), allowNull: false }, // FL-01
    name: { type: DataTypes.STRING(120), allowNull: false },
    city: { type: DataTypes.STRING(80), allowNull: true },
    manager: { type: DataTypes.STRING(120), allowNull: true },
    ownership: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "in_house" }, // in_house | vendor
    cost_centre_code: { type: DataTypes.STRING(16), allowNull: true }, // the GL cost centre every journal entry from this hub carries
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "active" }, // active | retired
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.hasMany(models.fleet_vehicles, { foreignKey: "fleet_id" });
    M.hasMany(models.drivers, { foreignKey: "fleet_id" });
  };
  return M;
};
