"use strict";
/**
 * TDS we DEDUCTED from vendors (194C) or from salary (192) and then REMITTED to
 * the government, one row per challan. The payable register nets these against
 * what was withheld (on the vendor bills / part-payments) to show, per month and
 * section, what still has to be paid by the 7th of the following month.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_tds_challans", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    period_month: { type: DataTypes.STRING(7), allowNull: false },  // "2026-08": the deduction month
    section: { type: DataTypes.STRING(12), allowNull: false },       // 194C | 192
    amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    challan_no: { type: DataTypes.STRING(40), allowNull: true },     // CIN / challan serial
    bsr_code: { type: DataTypes.STRING(20), allowNull: true },
    paid_date: { type: DataTypes.DATEONLY, allowNull: true },
    note: { type: DataTypes.TEXT, allowNull: true },
    created_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "period_month", "section"] }],
  });
  return M;
};
