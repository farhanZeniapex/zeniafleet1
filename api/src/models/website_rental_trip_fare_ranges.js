"use strict";
// Hour-package slabs: (hours, prices) per rental fare row. 8h package etc.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("website_rental_trip_fare_ranges", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    website_rental_trip_fare_id: { type: DataTypes.INTEGER, allowNull: false },
    hours: { type: DataTypes.INTEGER, allowNull: false },
    km_included: { type: DataTypes.INTEGER, allowNull: true },
    prices: { type: DataTypes.FLOAT, allowNull: false },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.website_rental_trip_fare, { foreignKey: "website_rental_trip_fare_id" });
  };
  return M;
};
