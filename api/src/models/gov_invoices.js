"use strict";
// MONEY IN: the invoice we raise to the government department for one cycle.
// The buyer withholds TDS FROM US (recoverable): IT-TDS (194C) + GST-TDS (Sec 51).
// Net is what actually lands, and it lands on its own date, often months later.
// One invoice per cycle; its payouts (gov_payouts) reconcile against it.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_invoices", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    contract_id: { type: DataTypes.INTEGER, allowNull: false },
    cycle_id: { type: DataTypes.INTEGER, allowNull: true },
    invoice_no: { type: DataTypes.STRING(60), allowNull: true },
    invoice_date: { type: DataTypes.DATEONLY, allowNull: true },
    gross: { type: DataTypes.DECIMAL(12, 2), allowNull: true },        // the contract value billed for the cycle
    it_tds: { type: DataTypes.DECIMAL(12, 2), allowNull: true },       // 194C withheld by the buyer (2%)
    gst_tds: { type: DataTypes.DECIMAL(12, 2), allowNull: true },      // Sec 51 GST-TDS withheld by the buyer (2%)
    other_ded: { type: DataTypes.DECIMAL(12, 2), allowNull: true },    // any further buyer deduction
    net: { type: DataTypes.DECIMAL(12, 2), allowNull: true },          // expected: gross - deductions
    received: { type: DataTypes.DECIMAL(12, 2), allowNull: true },     // what actually landed
    received_on: { type: DataTypes.DATEONLY, allowNull: true },        // arrives 2-5 months later, its own date
    zoho_invoice_id: { type: DataTypes.STRING(40), allowNull: true },
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "raised" }, // raised | part | received | pending
    source: { type: DataTypes.STRING(12), allowNull: true },           // migrated | manual
    source_ref: { type: DataTypes.STRING(40), allowNull: true },       // gov_payment_lines id (provenance + idempotency)
    document_id: { type: DataTypes.INTEGER, allowNull: true },         // the corporate_invoices document behind this line
    note: { type: DataTypes.STRING(255), allowNull: true },
  }, {
    tableName: "gov_invoices",
    underscored: true,
    indexes: [{ fields: ["tenant_id", "source", "source_ref"], unique: true }],
  });
  return M;
};
