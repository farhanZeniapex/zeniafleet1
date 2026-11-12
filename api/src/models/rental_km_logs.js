"use strict";
/**
 * Self-Drive Rental: the KM reconciliation for a booking. Extra KM =
 * max(0, total - included); extra charge = extra_km x extra_km_rate. Kept as a
 * record even though derivable, for dispute and audit.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_km_logs", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    start_km: { type: DataTypes.INTEGER, allowNull: true },
    end_km: { type: DataTypes.INTEGER, allowNull: true },
    total_km: { type: DataTypes.INTEGER, allowNull: true },
    included_km: { type: DataTypes.INTEGER, allowNull: true },
    extra_km: { type: DataTypes.INTEGER, allowNull: true },
    extra_charge: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "booking_id"] }],
  });
  return M;
};
