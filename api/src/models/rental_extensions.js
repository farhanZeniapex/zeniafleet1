"use strict";
/**
 * Self-Drive Rental: a rental extension. Must revalidate availability (no
 * conflicting confirmed booking) before it is applied, then update the
 * booking's return_at and collect the extra amount.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_extensions", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    old_return_at: { type: DataTypes.DATE, allowNull: true },
    new_return_at: { type: DataTypes.DATE, allowNull: false },
    extra_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    // requested | approved | rejected | applied
    ext_status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "requested" },
    requested_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "booking_id"] }],
  });
  return M;
};
