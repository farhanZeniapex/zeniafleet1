"use strict";
// Append-only lead activity trail. kind: note | stage_change | call | visit | quote_shared
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("crm_lead_activities", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    lead_id: { type: DataTypes.INTEGER, allowNull: false },
    kind: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "note" },
    text: { type: DataTypes.TEXT, allowNull: false },
    occurred_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    created_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.crm_leads, { foreignKey: "lead_id" });
  };
  return M;
};
