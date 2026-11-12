"use strict";
// Mirrors production `trip_bookings_offline_payment_settlement`:
// one row per received payment (mode + amount); the booking's payment_amount
// is incremented at the same time.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("trip_bookings_offline_payment_settlement", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    trip_bookings_offline_id: { type: DataTypes.INTEGER, allowNull: false },
    payment_mode: { type: DataTypes.STRING(30), allowNull: false }, // Online | Cash | UPI | Card
    amount: { type: DataTypes.FLOAT, allowNull: false },
    paymemt_response: { type: DataTypes.TEXT, allowNull: true }, // live's typo kept for dump compat
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.trip_bookings_offline, { foreignKey: "trip_bookings_offline_id" });
  };
  return M;
};
