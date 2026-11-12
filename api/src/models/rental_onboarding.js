"use strict";
/**
 * Self-Drive Rental (R3) - the gated vehicle onboarding record. One row per
 * vehicle being brought into the self-drive fleet. The nine STEPS are not
 * stored here; they are computed live from the real masters (config, ownership,
 * location, documents, photos, rate plan, GPS device, verification) so the gate
 * can never drift from the truth. This row holds only the workflow state and
 * the human decision (submitted / approved / rejected / listed).
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_onboarding", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: false },
    // draft | in_progress | ready_for_review | approved | listed | rejected
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "draft" },
    submitted_at: { type: DataTypes.DATE, allowNull: true },
    submitted_by: { type: DataTypes.STRING(120), allowNull: true },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    approved_by: { type: DataTypes.STRING(120), allowNull: true },
    rejected_reason: { type: DataTypes.STRING(240), allowNull: true },
    notes: { type: DataTypes.STRING(400), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "vehicle_id"] },
      { fields: ["tenant_id", "status"] },
    ],
  });
  return M;
};
