"use strict";
/**
 * Journal entry header. `source_type:source_id` is the idempotency key: the
 * same business event (this trip billed, this payment row) can never post
 * twice, which is what makes replaying history safe. `locked` protects
 * entries inside a filed GST period (F6 sets it).
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("fin_journals", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    jrn_no: { type: DataTypes.STRING(20), allowNull: true },   // JV-000123 (from id)
    date: { type: DataTypes.DATEONLY, allowNull: false },
    narration: { type: DataTypes.STRING(255), allowNull: true },
    source_type: { type: DataTypes.STRING(30), allowNull: false }, // trip_billed|payment_in|payout|manual|opening
    source_id: { type: DataTypes.STRING(40), allowNull: true },
    total: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // sum of debits (= credits)
    posted_by: { type: DataTypes.STRING(120), allowNull: true },
    locked: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { indexes: [{ unique: true, fields: ["tenant_id", "source_type", "source_id"] }, { fields: ["tenant_id", "date"] }] });
  M.associate = (models) => { M.hasMany(models.fin_journal_lines, { foreignKey: "journal_id" }); };
  return M;
};
