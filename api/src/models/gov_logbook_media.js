"use strict";
/**
 * Odometer photos and the two signatures for one logbook day.
 *
 * Kept OUT of gov_logbook_entries so a month's worth of days stays a cheap
 * query: the same reason trip_slip_media exists beside corporate_trips.
 * Images arrive as data URLs downscaled on the driver's phone, with the GPS
 * and time stamped at capture, because an odometer photo with no location and
 * no clock proves nothing.
 *
 * kind: start_odo | end_odo | user_sign | driver_sign
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_logbook_media", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    entry_id: { type: DataTypes.INTEGER, allowNull: false },
    kind: { type: DataTypes.STRING(24), allowNull: false },
    data_url: { type: DataTypes.TEXT("medium"), allowNull: true },
    lat: { type: DataTypes.FLOAT, allowNull: true },
    lng: { type: DataTypes.FLOAT, allowNull: true },
    captured_at: { type: DataTypes.DATE, allowNull: true },
    label: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { timestamps: false });
  M.associate = (models) => {
    M.belongsTo(models.gov_logbook_entries, { foreignKey: "entry_id", constraints: false });
  };
  return M;
};
