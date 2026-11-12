"use strict";
/**
 * Self-Drive Rental: a reconciled damage on a booking (new damage found at
 * return, after diffing against the handover). Carries the responsibility split
 * and the charge, feeding settlement and any insurance claim.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_damages", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    condition_id: { type: DataTypes.INTEGER, allowNull: true }, // -> rental_vehicle_conditions.id
    part: { type: DataTypes.STRING(40), allowNull: true },
    damage_type: { type: DataTypes.STRING(24), allowNull: true },
    severity: { type: DataTypes.STRING(12), allowNull: true },
    // customer | company | insurance | waived
    responsibility: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "customer" },
    // fixed | estimated | actual | insurance
    charge_type: { type: DataTypes.STRING(12), allowNull: true },
    amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    // open | charged | claimed | waived | closed
    claim_status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "open" },
    notes: { type: DataTypes.STRING(240), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "booking_id"] }],
  });
  return M;
};
