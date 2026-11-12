"use strict";
/**
 * Self-Drive Rental: the digital rental agreement for a booking. The rendered
 * PDF is a `documents` row; this tracks the template version, signature and
 * customer acceptance. Signed before handover.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_agreements", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: false },
    version: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "v1.0" },
    template_id: { type: DataTypes.INTEGER, allowNull: true },
    pdf_doc_id: { type: DataTypes.INTEGER, allowNull: true }, // -> documents.id
    signed_by: { type: DataTypes.STRING(160), allowNull: true },
    signed_at: { type: DataTypes.DATE, allowNull: true },
    accepted: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "booking_id"] }],
  });
  return M;
};
