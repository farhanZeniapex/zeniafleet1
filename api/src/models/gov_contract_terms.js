"use strict";
// A clause on a government contract: a penalty, an SLA, a deliverable, a tenure
// term, or an onboarding-checklist item. One contract has many. Kept structured
// (not buried in a PDF) so a penalty can actually be applied and an SLA checked.
//   kind : penalty | sla | deliverable | term | checklist
//   basis: per_day | per_trip | percent | fixed | none   (how `value` is read)
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_contract_terms", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    contract_id: { type: DataTypes.INTEGER, allowNull: false },
    kind: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "penalty" },
    title: { type: DataTypes.STRING(160), allowNull: false },
    detail: { type: DataTypes.STRING(600), allowNull: true },
    basis: { type: DataTypes.STRING(12), allowNull: true },          // per_day | per_trip | percent | fixed | none
    value: { type: DataTypes.DECIMAL(12, 2), allowNull: true },      // the number the basis reads (Rs/day, %, flat Rs)
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "active" }, // active | done | waived
    sort_order: { type: DataTypes.INTEGER, allowNull: true },
  }, {
    tableName: "gov_contract_terms",
    underscored: true,
    indexes: [{ fields: ["tenant_id", "contract_id"] }],
  });
  return M;
};
