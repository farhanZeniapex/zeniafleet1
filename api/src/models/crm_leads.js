"use strict";
// Sales lead (Mod 13, main-15). status = canonical LeadStatus; stage_detail keeps
// the design's finer stages (conversation/requirement/quotation/negotiation).
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("crm_leads", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    code: { type: DataTypes.STRING(16), allowNull: true }, // LD-0001
    company: { type: DataTypes.STRING(160), allowNull: false },
    contact_name: { type: DataTypes.STRING(120), allowNull: true },
    designation: { type: DataTypes.STRING(80), allowNull: true },
    phone: { type: DataTypes.STRING(24), allowNull: true },
    email: { type: DataTypes.STRING(160), allowNull: true },
    states: { type: DataTypes.JSON, allowNull: true },   // ["Gujarat"]
    services: { type: DataTypes.JSON, allowNull: true },  // ["Employee Transport","Airport Transfers"]
    current_supplier: { type: DataTypes.STRING(160), allowNull: true },
    source: { type: DataTypes.STRING(60), allowNull: true }, // Reference / Website / Cold call / GeM-Tender
    requirement: { type: DataTypes.TEXT, allowNull: true },
    expected_monthly_value: { type: DataTypes.FLOAT, allowNull: true },
    follow_up_date: { type: DataTypes.DATEONLY, allowNull: true },
    owner: { type: DataTypes.STRING(120), allowNull: true }, // Assigned: Aditya Vora
    // new | contacted | visit_scheduled | quoted | won | lost
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "new" },
    stage_detail: { type: DataTypes.STRING(40), allowNull: true },
    lost_reason: { type: DataTypes.STRING(160), allowNull: true },
    converted_client_id: { type: DataTypes.INTEGER, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.hasMany(models.crm_lead_activities, { foreignKey: "lead_id" });
    M.hasMany(models.crm_quotations, { foreignKey: "lead_id" });
  };
  return M;
};
