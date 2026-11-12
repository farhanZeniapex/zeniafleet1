"use strict";
/**
 * Self-Drive Rental (R3) - a police / background / identity verification
 * workflow item. A vehicle or owner verification gates listing; a customer
 * police/DL verification informs (and can optionally gate) handover. One row
 * per verification of a subject, moved through its states by an operator or a
 * provider callback. Auditable: who requested, who cleared, when.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_verifications", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    // customer | owner | vehicle
    subject_type: { type: DataTypes.STRING(10), allowNull: false },
    subject_id: { type: DataTypes.INTEGER, allowNull: false },
    // police | background | dl | address | rc
    kind: { type: DataTypes.STRING(12), allowNull: false },
    // pending | submitted | in_review | cleared | rejected
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "pending" },
    ref_no: { type: DataTypes.STRING(80), allowNull: true },
    provider: { type: DataTypes.STRING(60), allowNull: true },
    notes: { type: DataTypes.STRING(240), allowNull: true },
    requested_at: { type: DataTypes.DATE, allowNull: true },
    requested_by: { type: DataTypes.STRING(120), allowNull: true },
    verified_by: { type: DataTypes.STRING(120), allowNull: true },
    verified_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "subject_type", "subject_id"] },
      { fields: ["tenant_id", "kind", "status"] },
    ],
  });
  return M;
};
