"use strict";
// Mirrors live `user_history` (type=1 = website booking events): an append-only
// audit trail shown in the booking detail drawer.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("booking_history", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    trip_id: { type: DataTypes.INTEGER, allowNull: false },
    message: { type: DataTypes.TEXT, allowNull: false },
    login_user: { type: DataTypes.STRING(120), allowNull: true },
    type: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.trip_bookings_offline, { foreignKey: "trip_id" });
  };
  return M;
};
