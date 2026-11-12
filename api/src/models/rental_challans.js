"use strict";
/**
 * Self-Drive Rental: a traffic e-challan against the vehicle, mapped to the
 * booking active at the offence time. The registered owner (operator) is
 * presumptively liable; recovery is from the renter via the agreement (deposit
 * deduction plus admin fee). A scheduled VAHAN/e-challan lookup populates these.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_challans", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: true },
    challan_no: { type: DataTypes.STRING(48), allowNull: true },
    offence_at: { type: DataTypes.DATE, allowNull: true },
    amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    admin_fee: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    source: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "vahan" }, // vahan | manual
    // raised | recovered | disputed | paid_authority
    recovery_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "raised" },
    recovery_method: { type: DataTypes.STRING(24), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "vehicle_id"] },
      { fields: ["tenant_id", "booking_id"] },
    ],
  });
  return M;
};
