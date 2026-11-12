"use strict";
// Calls & Visits scheduler (Mod 14, main-16). AC-####. Links to a lead (or client).
// channel: call | whatsapp | email | cliq | sms ; status: planned | done | missed | cancelled
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("crm_calls_visits", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    code: { type: DataTypes.STRING(16), allowNull: true }, // AC-0001
    kind: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "call" }, // call | visit
    lead_id: { type: DataTypes.INTEGER, allowNull: true },
    client_id: { type: DataTypes.INTEGER, allowNull: true },
    company: { type: DataTypes.STRING(160), allowNull: true },
    contact_name: { type: DataTypes.STRING(120), allowNull: true },
    phone: { type: DataTypes.STRING(24), allowNull: true },
    scheduled_date: { type: DataTypes.DATEONLY, allowNull: false },
    scheduled_time: { type: DataTypes.STRING(8), allowNull: true }, // '16:00'
    duration_min: { type: DataTypes.INTEGER, allowNull: true },
    location: { type: DataTypes.STRING(200), allowNull: true }, // visits only
    note: { type: DataTypes.TEXT, allowNull: true },
    channel: { type: DataTypes.STRING(12), allowNull: true },
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "planned" },
    outcome: { type: DataTypes.TEXT, allowNull: true },
    created_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.crm_leads, { foreignKey: "lead_id" });
  };
  return M;
};
