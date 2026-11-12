"use strict";
/** Rental identity layer: a logged identity/vehicle API pull (Aadhaar, DL, PAN, RC). One adapter layer, many providers; raw Aadhaar is never stored, only a masked value + reference. */
module.exports = (sequelize, DataTypes) => sequelize.define("rental_identity_checks", {
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  subject_type: { type: DataTypes.STRING(10), allowNull: false }, // customer | vehicle | owner
  subject_id: { type: DataTypes.INTEGER, allowNull: false },
  kind: { type: DataTypes.STRING(12), allowNull: false }, // aadhaar | dl | pan | rc
  provider: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "mock" },
  status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "verified" }, // verified | failed | pending
  ref_no: { type: DataTypes.STRING(80), allowNull: true },
  masked_id: { type: DataTypes.STRING(40), allowNull: true },
  result: { type: DataTypes.JSON, allowNull: true },
  at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ fields: ["tenant_id", "subject_type", "subject_id"] }, { fields: ["tenant_id", "kind"] }] });
