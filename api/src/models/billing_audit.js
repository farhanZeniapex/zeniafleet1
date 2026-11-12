"use strict";
/**
 * APPEND-ONLY record of every billing-affecting change.
 *
 * Field-level (old → new) rather than a prose note, because the question this
 * table has to answer is always "who moved this tenant's per-cab rate from 100
 * to 60, when, and why": and a free-text log never answers it.
 *
 * Nothing updates or deletes here. A correction is a new row.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("billing_audit", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: true }, // null → platform-wide (plan catalog edit)
    tenant_name: { type: DataTypes.STRING(160), allowNull: true },
    scope: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "subscription" }, // plan | subscription | invoice | workspace
    entity: { type: DataTypes.STRING(64), allowNull: true }, // plan_key / invoice_no / workspace key
    field: { type: DataTypes.STRING(64), allowNull: false },
    old_value: { type: DataTypes.STRING(255), allowNull: true },
    new_value: { type: DataTypes.STRING(255), allowNull: true },
    changed_by: { type: DataTypes.STRING(120), allowNull: true },
    reason: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id"] }, { fields: ["scope"] }],
  });
  return M;
};
