"use strict";
// km-band pricing for local trips: a band [from_km_range, to_km_range] carries its own per_km.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("website_local_trip_fare_ranges", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    website_local_trip_fare_id: { type: DataTypes.INTEGER, allowNull: false },
    from_km_range: { type: DataTypes.FLOAT, allowNull: false },
    to_km_range: { type: DataTypes.FLOAT, allowNull: false },
    per_km: { type: DataTypes.FLOAT, allowNull: false },
    fare_per_km: { type: DataTypes.FLOAT, allowNull: true },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.website_local_trip_fare, { foreignKey: "website_local_trip_fare_id" });
  };
  return M;
};
