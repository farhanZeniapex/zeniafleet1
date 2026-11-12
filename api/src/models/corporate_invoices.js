"use strict";
// A CREDIT-leg invoice raised to a corporate client for a billing period.
// status: draft → issued → partially_paid → paid → overdue (blueprint §4).
//
// F2: this row is now a real GST document, not just a period header.
//   doc_type   tax_invoice | bill_of_supply | proforma | credit_note | debit_note
//   rcm        1 = reverse charge (cab hire to body corporate, Notif. 13/2017):
//              the document carries NO tax; the recipient pays it. Whether a
//              client is RCM lives on the client and is stamped here at issue,
//              because the client's status can change and the document cannot.
//   locked     lock-after-filing: once the number is in a GSTR-1, the row and
//              its journal are immutable. One-way.
//   revisions  every pre-lock edit, appended: [{at, by, patch}]
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_invoices", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    invoice_no: { type: DataTypes.STRING(32), allowNull: true },
    client_id: { type: DataTypes.INTEGER, allowNull: false },
    period_label: { type: DataTypes.STRING(40), allowNull: true }, // "Aug 2026"
    trip_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    subtotal: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    gst: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    total: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    amount_paid: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "issued" },
    zoho_ref: { type: DataTypes.STRING(40), allowNull: true },       // Zoho document NUMBER
    zoho_invoice_id: { type: DataTypes.STRING(40), allowNull: true }, // Zoho invoice_id (for deep-link / re-push)
    zoho_push_status: { type: DataTypes.STRING(16), allowNull: true },// not_configured | disabled | pushed | error | skipped
    zoho_pushed_at: { type: DataTypes.DATE, allowNull: true },
    issued_at: { type: DataTypes.DATE, allowNull: true },
    // ---- F2: GST document fields ----
    doc_type: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "tax_invoice" },
    sac: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "9964" },
    invoice_date: { type: DataTypes.DATEONLY, allowNull: true },
    due_date: { type: DataTypes.DATEONLY, allowNull: true },
    place_of_supply: { type: DataTypes.STRING(60), allowNull: true },
    supplier_gstin: { type: DataTypes.STRING(20), allowNull: true },  // tenant GSTIN at issue
    buyer_gstin: { type: DataTypes.STRING(20), allowNull: true },     // client GSTIN at issue
    rcm: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    // tax split as issued: subtotal is the taxable value, gst = cgst+sgst+igst
    cgst: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    sgst: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    igst: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    round_off: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // signed, ±0.49
    // credit/debit notes point at the document they amend
    parent_invoice_id: { type: DataTypes.INTEGER, allowNull: true },
    reason: { type: DataTypes.STRING(255), allowNull: true }, // note reason: GSTR-1 wants it
    notes: { type: DataTypes.STRING(500), allowNull: true },
    locked: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    locked_at: { type: DataTypes.DATE, allowNull: true },
    locked_by: { type: DataTypes.STRING(120), allowNull: true },
    revisions: { type: DataTypes.JSON, allowNull: true },
    // invoice workspace (migrate-invoice-workspace.js): the same document now
    // carries a government contract invoice or a hand-written one too
    segment: { type: DataTypes.STRING(16), allowNull: true },          // corporate | government
    source: { type: DataTypes.STRING(16), allowNull: true },           // trips | manual | gov_contract
    gov_contract_id: { type: DataTypes.INTEGER, allowNull: true },
    contract_ref: { type: DataTypes.STRING(80), allowNull: true },     // GEMC / work order / agreement no.
    period_from: { type: DataTypes.DATEONLY, allowNull: true },
    period_to: { type: DataTypes.DATEONLY, allowNull: true },
    advance_adjusted: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    sent_at: { type: DataTypes.DATE, allowNull: true },
    sent_to: { type: DataTypes.STRING(200), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "client_id" });
    M.hasMany(models.corporate_invoice_lines, { foreignKey: "invoice_id" });
  };
  return M;
};
