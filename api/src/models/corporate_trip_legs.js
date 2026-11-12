"use strict";
// A DAY on a corporate duty slip. A trip out for more than one day is one slip
// (one corporate_trips row) with one leg per day. Each leg captures its own
// opening and closing odometer, times and photos; the trip's distance is the
// legs summed, and the day count is the number of legs. status: open (created,
// nothing captured) -> running (start captured) -> closed (end captured).
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_trip_legs", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_id: { type: DataTypes.INTEGER, allowNull: false },
    day_no: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    leg_date: { type: DataTypes.DATEONLY, allowNull: true },
    start_km: { type: DataTypes.INTEGER, allowNull: true },
    started_at: { type: DataTypes.DATE, allowNull: true },
    start_lat: { type: DataTypes.FLOAT, allowNull: true },
    start_lng: { type: DataTypes.FLOAT, allowNull: true },
    end_km: { type: DataTypes.INTEGER, allowNull: true },
    ended_at: { type: DataTypes.DATE, allowNull: true },
    end_lat: { type: DataTypes.FLOAT, allowNull: true },
    end_lng: { type: DataTypes.FLOAT, allowNull: true },
    distance_km: { type: DataTypes.INTEGER, allowNull: true },
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "open" },
  }, {
    tableName: "corporate_trip_legs",
    underscored: true,
    indexes: [{ fields: ["tenant_id", "trip_id", "day_no"], unique: true }],
  });
  return M;
};
