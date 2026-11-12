"use strict";
// One GST registration of a client: big corporates hold one GSTIN PER STATE
// (same PAN, different 2-digit state prefix). The invoice bills the
// REGISTRATION being served, and the CGST/SGST-vs-IGST split follows the
// registration's state, not the company's head office.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("customer_gst_registrations", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    gstin: { type: DataTypes.STRING(20), allowNull: false },
    state: { type: DataTypes.STRING(60), allowNull: false },  // registration's state = place of supply
    address: { type: DataTypes.STRING(255), allowNull: true },
    label: { type: DataTypes.STRING(80), allowNull: true },   // "Head Office", "Odisha site"
    is_default: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "customer_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id" });
  };
  return M;
};
