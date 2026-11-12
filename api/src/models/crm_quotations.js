"use strict";
// Quotation (Mod 12, main-17). number = PMPL/QTN/2026-27/0001. Priced from state
// rate master; per-line override tracked. status = QuotationStatus.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("crm_quotations", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    number: { type: DataTypes.STRING(40), allowNull: true },
    revision_no: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    lead_id: { type: DataTypes.INTEGER, allowNull: true },
    client_id: { type: DataTypes.INTEGER, allowNull: true },
    for_whom: { type: DataTypes.STRING(160), allowNull: true }, // display: lead/client name
    // draft | sent | negotiating | accepted | rejected | expired
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "draft" },
    valid_until: { type: DataTypes.DATEONLY, allowNull: true },
    discount_pct: { type: DataTypes.FLOAT, allowNull: true },
    discount_flat: { type: DataTypes.FLOAT, allowNull: true },
    subtotal: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    discount_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    total: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    terms_text: { type: DataTypes.TEXT, allowNull: true },
    remarks: { type: DataTypes.TEXT, allowNull: true },
    prepared_by: { type: DataTypes.STRING(120), allowNull: true },
    accepted_at: { type: DataTypes.DATE, allowNull: true },
    seeded_rate_card: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.crm_leads, { foreignKey: "lead_id" });
    M.belongsTo(models.customers, { foreignKey: "client_id" });
    M.hasMany(models.crm_quotation_lines, { foreignKey: "quotation_id" });
  };
  return M;
};
