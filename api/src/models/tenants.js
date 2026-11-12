"use strict";
// A tenant = one transport company (org). Multi-tenant from day one, per the
// Zenia blueprint conventions §1. workspaces = enabled module keys.
module.exports = (sequelize, DataTypes) =>
  sequelize.define("tenants", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(160), allowNull: false },
    slug: { type: DataTypes.STRING(80), allowNull: false, unique: true },
    // subscription plan + workspace entitlements
    plan: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "growth" },
    // JSON array of enabled workspace keys:
    // fleet_ops | corporate | corporate_live | gov_contracts | vehicle_rental | enterprise_core
    workspaces: { type: DataTypes.JSON, allowNull: false },
    cabs_limit: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 50 },
    cabs_used: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // The contact a NOTIFICATION signs off with. Every outbound template ends
    // with "questions? call …", and that number is the tenant's, not Zenia's.
    support_phone: { type: DataTypes.STRING(32), allowNull: true },
    // ---- the tenant's own billing identity (their invoice, not ours) ----
    // A SaaS platform cannot hard-code one company's letterhead: Pulpit's GSTIN
    // on a Skyline invoice is a tax document naming the wrong entity.
    legal_name: { type: DataTypes.STRING(160), allowNull: true },
    address_line1: { type: DataTypes.STRING(160), allowNull: true },
    address_line2: { type: DataTypes.STRING(160), allowNull: true },
    city: { type: DataTypes.STRING(80), allowNull: true },
    state: { type: DataTypes.STRING(60), allowNull: true },
    state_code: { type: DataTypes.STRING(4), allowNull: true },
    pincode: { type: DataTypes.STRING(12), allowNull: true },
    country: { type: DataTypes.STRING(60), allowNull: true },
    gstin: { type: DataTypes.STRING(20), allowNull: true },
    pan: { type: DataTypes.STRING(12), allowNull: true },
    billing_phone: { type: DataTypes.STRING(24), allowNull: true },
    billing_email: { type: DataTypes.STRING(120), allowNull: true },
    bank_name: { type: DataTypes.STRING(120), allowNull: true },
    bank_account_name: { type: DataTypes.STRING(160), allowNull: true },
    bank_account_no: { type: DataTypes.STRING(32), allowNull: true },
    bank_branch: { type: DataTypes.STRING(120), allowNull: true },
    bank_ifsc: { type: DataTypes.STRING(16), allowNull: true },
    // numbering: INV + 2627 + C + 061, counted per tenant per financial year
    invoice_prefix: { type: DataTypes.STRING(12), allowNull: true },
    invoice_series: { type: DataTypes.STRING(4), allowNull: true },
    invoice_counter: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    invoice_fy: { type: DataTypes.STRING(8), allowNull: true },
    // credit/debit notes and proformas count in their OWN series: a credit note
    // numbered from the tax-invoice series would put a hole in the unbroken run
    // the auditor checks. {cn:{fy,n}, dn:{fy,n}, pf:{fy,n}}
    doc_counters: { type: DataTypes.JSON, allowNull: true },
    invoice_terms: { type: DataTypes.STRING(120), allowNull: true },
    invoice_notes: { type: DataTypes.STRING(255), allowNull: true },
    invoice_footer: { type: DataTypes.STRING(255), allowNull: true },
    hsn_sac: { type: DataTypes.STRING(12), allowNull: true },
    gst_pct: { type: DataTypes.FLOAT, allowNull: true },
    // GST treatment of reimbursed charges (SaaS-configurable). false = the
    // charge is a pass-through reimbursement and carries NO GST. Defaults: toll
    // & parking exempt, other charges taxed. See migrate-charge-gst.js.
    gst_on_toll: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    gst_on_parking: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    gst_on_other: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    support_email: { type: DataTypes.STRING(160), allowNull: true },
    timezone:{ type: DataTypes.STRING(40), allowNull: false, defaultValue: "Asia/Kolkata" },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
