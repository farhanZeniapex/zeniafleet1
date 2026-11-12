"use strict";
// Money in against INVOICES (F3): the invoice-level receipt the per-trip
// payments table cannot express. One row per credit event:
//   receipt        cash/bank against an invoice (may carry TDS + applied advance)
//   advance        money received before any invoice: parked on 2400
// TDS: corporates deduct 194C before paying. The deducted amount still settles
// the invoice: it becomes a receivable from the GOVERNMENT (form 26AS), and
// tds_cert tracks whether the certificate actually arrived.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_receipts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    client_id: { type: DataTypes.INTEGER, allowNull: false },
    invoice_id: { type: DataTypes.INTEGER, allowNull: true },   // null = advance
    kind: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "receipt" }, // receipt | advance
    amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },        // cash/bank actually received
    tds_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },    // 194C deducted by the client
    advance_applied: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // parked advance consumed
    mode: { type: DataTypes.STRING(24), allowNull: true },
    reference: { type: DataTypes.STRING(80), allowNull: true },
    received_at: { type: DataTypes.DATEONLY, allowNull: true },
    tds_cert: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },    // certificate received?
    gov_contract_id: { type: DataTypes.INTEGER, allowNull: true },     // an advance / receipt for one government contract
    note: { type: DataTypes.STRING(255), allowNull: true },
    recorded_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "client_id"] }, { fields: ["invoice_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "client_id" });
    M.belongsTo(models.corporate_invoices, { foreignKey: "invoice_id" });
  };
  return M;
};
