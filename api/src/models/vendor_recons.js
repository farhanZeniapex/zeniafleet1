"use strict";
// Vendor reconciliation ledger (main-13). RC-##: client invoice receipt (UTR)
// vs sub-vendor payout leg (due → paid). status: matched | unmatched | disputed |
// awaiting_receipt. Vendor is denormalized (vendor_name) for this slice.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("vendor_recons", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    code: { type: DataTypes.STRING(16), allowNull: true }, // RC-01
    client_id: { type: DataTypes.INTEGER, allowNull: true },
    client_name: { type: DataTypes.STRING(160), allowNull: true },
    client_invoice_ref: { type: DataTypes.STRING(40), allowNull: true }, // PC-INV-2026-000141
    received: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    received_utr: { type: DataTypes.STRING(60), allowNull: true }, // 'UTR 512684 · 18 Jun'
    received_at: { type: DataTypes.DATE, allowNull: true },
    vendor_name: { type: DataTypes.STRING(160), allowNull: false }, // display label: mirrors vendors.name
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },        // → vendors.id (Vendor Master)
    due: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    paid: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    payout_ref: { type: DataTypes.STRING(60), allowNull: true }, // PAY-4471 · 20 Jun
    // matched | unmatched | disputed | awaiting_receipt
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "awaiting_receipt" },
    dispute_note: { type: DataTypes.STRING(200), allowNull: true },
    resolved_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "client_id" });
  };
  return M;
};
