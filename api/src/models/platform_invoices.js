"use strict";
/**
 * ZENIA'S invoice TO a tenant: distinct from `corporate_invoices`, which is a
 * tenant invoicing THEIR customer. Confusing the two is how a SaaS ends up
 * showing a customer their own revenue as a bill.
 *
 * Everything identifying is SNAPSHOTTED (name, GSTIN, address, plan, rates,
 * quantities). An issued invoice is a legal document: if the tenant later
 * corrects their GSTIN or Zenia raises the per-cab rate, last month's invoice
 * must still read exactly as it did when it was issued.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("platform_invoices", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    invoice_no: { type: DataTypes.STRING(48), allowNull: false, unique: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    period: { type: DataTypes.STRING(7), allowNull: false }, // 'YYYY-MM'

    // snapshot of who was billed
    tenant_name: { type: DataTypes.STRING(160), allowNull: true },
    gstin: { type: DataTypes.STRING(20), allowNull: true },
    billing_address: { type: DataTypes.STRING(255), allowNull: true },

    // snapshot of what they were on
    plan_key: { type: DataTypes.STRING(40), allowNull: true },
    plan_name: { type: DataTypes.STRING(80), allowNull: true },
    billing_cycle: { type: DataTypes.STRING(12), allowNull: true },

    // snapshot of the metered quantities that produced the total
    peak_cabs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    billable_cabs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    trips: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    billable_trip_packs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },

    // money, whole rupees
    subtotal: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    discount_amount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    taxable_amount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    gst_percent: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 18 },
    gst_amount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    total: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },

    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "issued" }, // draft | issued | paid | void
    issued_at: { type: DataTypes.DATE, allowNull: true },
    due_at: { type: DataTypes.DATE, allowNull: true },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    payment_ref: { type: DataTypes.STRING(64), allowNull: true },

    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ unique: true, fields: ["tenant_id", "period"] }],
  });
  return M;
};
