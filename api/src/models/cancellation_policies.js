"use strict";
/**
 * Cancellation slabs: "how much of what they paid comes back, and when".
 *
 * A TABLE, not constants in code, because this is a commercial term: it differs
 * per tenant, it changes without a deploy, and every refund has to be able to
 * point at the exact row that justified it. Rows are matched on hours remaining
 * before pickup, widest-first, and the first match wins.
 *
 *   from_hours = 48, to_hours = null  →  48 h or more before pickup
 *   from_hours = 24, to_hours = 48    →  between 24 and 48 h
 *   from_hours = 0,  to_hours = 24    →  under 24 h
 *   from_hours = null                 →  pickup time has already passed
 *
 * The seeded slabs are ordinary industry defaults and are meant to be edited:
 * they are not a rule anybody at Pulpit has stated. Nothing refunds silently:
 * the applied row's label is written onto the refund and shown to the operator
 * before they confirm.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("cancellation_policies", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    label: { type: DataTypes.STRING(120), allowNull: false },
    // null from_hours = the "after pickup / trip already started" catch-all
    from_hours: { type: DataTypes.FLOAT, allowNull: true },
    to_hours: { type: DataTypes.FLOAT, allowNull: true },
    refund_pct: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    // Flat fee kept out of the refund (gateway charge, admin fee). Applied after
    // the percentage and never allowed to push the refund below zero.
    deduct_flat: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    note: { type: DataTypes.STRING(255), allowNull: true },
    position: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  return M;
};
