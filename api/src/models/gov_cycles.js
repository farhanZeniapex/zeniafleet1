"use strict";
// A GOVERNMENT BILLING CYCLE: one contract, one month. The spine that an invoice
// (money in) and its payouts (money out) hang off. A cycle rarely runs 1st-to-1st
// - it starts on the contract's cycle_day (e.g. the 16th) - so it carries ONE
// derived month label (e.g. "October 2026") shown everywhere, never typed.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_cycles", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    contract_id: { type: DataTypes.INTEGER, allowNull: false },
    period_from: { type: DataTypes.DATEONLY, allowNull: true },
    period_to: { type: DataTypes.DATEONLY, allowNull: true },
    month_label: { type: DataTypes.STRING(24), allowNull: true },   // "October 2026" - derived from the cycle, not typed
    cycle_day: { type: DataTypes.INTEGER, allowNull: true },         // the day the cycle starts (16 -> 16th-to-16th)
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "open" }, // open | invoiced | received | closed
    source: { type: DataTypes.STRING(12), allowNull: true },         // migrated | manual
    source_group: { type: DataTypes.INTEGER, allowNull: true },      // gov_payment_lines.line_group it came from (provenance + idempotency)
    note: { type: DataTypes.STRING(255), allowNull: true },
  }, {
    tableName: "gov_cycles",
    underscored: true,
    indexes: [{ fields: ["tenant_id", "contract_id", "source_group"], unique: true }],
  });
  return M;
};
