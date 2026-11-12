"use strict";
/**
 * Self-Drive Rental: a GST invoice header for a booking. SAC + rate come off
 * the rate plan (never hardcoded); CGST/SGST vs IGST split by place of supply.
 * The PDF is a `documents` row; `locked` after it is issued/filed.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_invoices", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    invoice_no: { type: DataTypes.STRING(40), allowNull: true },
    // booking | tax | damage | fuel | final
    invoice_type: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "final" },
    sac_code: { type: DataTypes.STRING(8), allowNull: true },
    gst_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    taxable: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    cgst: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    sgst: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    igst: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    total: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    pdf_doc_id: { type: DataTypes.INTEGER, allowNull: true },
    locked: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "invoice_no"] },
      { fields: ["tenant_id", "booking_id"] },
    ],
  });
  return M;
};
