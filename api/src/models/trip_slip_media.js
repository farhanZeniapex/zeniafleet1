"use strict";
// Media captured during the Digital Duty Slip flow: kept OUT of corporate_trips
// so the pipeline query stays lean. Each row is one photo/signature as a data URL
// (downscaled client-side), with the GPS + timestamp stamped at capture time.
// kind: start_odo | end_odo | toll_receipt | parking_receipt | signature | signed_slip | other
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("trip_slip_media", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_id: { type: DataTypes.INTEGER, allowNull: false },
    leg_id: { type: DataTypes.INTEGER, allowNull: true }, // which day of a multi-day slip this photo belongs to
    kind: { type: DataTypes.STRING(24), allowNull: false },
    data_url: { type: DataTypes.TEXT("medium"), allowNull: true }, // data:image/jpeg;base64,…
    lat: { type: DataTypes.FLOAT, allowNull: true },
    lng: { type: DataTypes.FLOAT, allowNull: true },
    captured_at: { type: DataTypes.DATE, allowNull: true },
    label: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.corporate_trips, { foreignKey: "trip_id" });
  };
  return M;
};
