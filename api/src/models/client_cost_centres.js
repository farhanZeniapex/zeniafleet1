"use strict";
/**
 * A client company's own chargeback buckets: "Sales", "Project Alpha",
 * "Directors". The client admin maintains the list; bookings raised from the
 * portal tag one, and the spend rolls up per bucket on their Cost Centres
 * screen. The fleet's side never prices off these: they are the client's
 * internal accounting, not ours.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("client_cost_centres", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(80), allowNull: false },
    code: { type: DataTypes.STRING(20), allowNull: true },      // "CC-SAL": shows on the MIS export
    monthly_budget: { type: DataTypes.INTEGER, allowNull: true }, // ₹, optional: flags overrun, never blocks
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_by: { type: DataTypes.STRING(160), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { timestamps: false });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id" });
  };
  return M;
};
