"use strict";
/**
 * Self-Drive Rental (R3) - the compliance document register. A typed record of
 * a required document for a vehicle, owner or customer: its number, issue and
 * expiry date, and verification state. The scanned file, when attached, links
 * out to a `documents` row (doc_id); the metadata is recorded here first
 * because a policy number and expiry are known before the scan is uploaded.
 * The 90/30/15/7 expiry policy sweeps expires_on and raises control-tower
 * alerts, so this is the single source for "is this vehicle legal today".
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_compliance_docs", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    // vehicle | owner | customer
    subject_type: { type: DataTypes.STRING(10), allowNull: false },
    subject_id: { type: DataTypes.INTEGER, allowNull: false },
    // rc | insurance | permit | fitness | puc | road_tax | dl | police | address | pan | agreement | cheque
    doc_type: { type: DataTypes.STRING(20), allowNull: false },
    doc_no: { type: DataTypes.STRING(80), allowNull: true },
    issued_on: { type: DataTypes.DATEONLY, allowNull: true },
    expires_on: { type: DataTypes.DATEONLY, allowNull: true },
    // pending | verified | rejected | expired
    status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "pending" },
    doc_id: { type: DataTypes.INTEGER, allowNull: true }, // -> documents.id (the scan)
    verified_by: { type: DataTypes.STRING(120), allowNull: true },
    verified_at: { type: DataTypes.DATE, allowNull: true },
    notes: { type: DataTypes.STRING(240), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { name: "ux_rcompliance_subject_doc", unique: true, fields: ["tenant_id", "subject_type", "subject_id", "doc_type"] },
      { fields: ["tenant_id", "expires_on"] },
      { fields: ["tenant_id", "status"] },
    ],
  });
  return M;
};
