"use strict";
/**
 * The line items behind a platform invoice total.
 *
 * Stored rather than recomputed on render: the whole point of the snapshot is
 * that reopening a June invoice in December shows June's arithmetic, including
 * the rate that applied then.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("platform_invoice_lines", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    invoice_id: { type: DataTypes.INTEGER, allowNull: false },
    // base | cabs | trips | addon | workspace | adjustment
    kind: { type: DataTypes.STRING(16), allowNull: false },
    label: { type: DataTypes.STRING(160), allowNull: false },
    detail: { type: DataTypes.STRING(160), allowNull: true }, // "42 cabs × ₹100"
    quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    unit_price: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    amount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    position: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["invoice_id"] }],
  });
  return M;
};
