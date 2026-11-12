"use strict";
/**
 * One line of the accountant's vendor payment sheet, filed under its contract.
 *
 * The sheet has two halves on every row: the client side (invoice, TDS
 * deducted by the buyer, what was actually received and when) and the vendor
 * side (which driver ran the vehicle, the agreed monthly amount, what was paid
 * out, TDS withheld, toll and outstation extras). Rows with a blank invoice are
 * split payments of the invoice above; they share its line_group.
 *
 * Nothing here is computed. Every figure is copied from the sheet; the *_id
 * columns are matches made afterwards and each carries how it was matched, so
 * an unmatched row is visibly unmatched instead of silently wrong.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_payment_lines", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },

    // which contract this section of the sheet belongs to
    contract_ref: { type: DataTypes.STRING(80), allowNull: false }, // as written in the sheet header
    contract_id: { type: DataTypes.INTEGER, allowNull: true },      // → gov_contracts (by GEMC number)
    section_label: { type: DataTypes.STRING(160), allowNull: true },

    // ---- client / contract side ----
    department: { type: DataTypes.STRING(160), allowNull: true },
    invoice_no: { type: DataTypes.STRING(60), allowNull: true },
    invoice_date: { type: DataTypes.DATEONLY, allowNull: true },
    invoice_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    tds_deduction: { type: DataTypes.DECIMAL(12, 2), allowNull: true },  // withheld by the buyer
    payment_received: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    payment_received_on: { type: DataTypes.DATEONLY, allowNull: true },
    zoho_invoice_id: { type: DataTypes.INTEGER, allowNull: true },       // → zoho_invoices (by invoice number)

    // ---- vendor / driver side ----
    driver_name: { type: DataTypes.STRING(120), allowNull: true },
    vehicle_no: { type: DataTypes.STRING(40), allowNull: true },
    agreement_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    driver_payment: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    tds_pay: { type: DataTypes.DECIMAL(12, 2), allowNull: true },        // TOTAL withheld from the vendor
    // the two statutory deductions the total is made of, when entered in-app
    // (the accountant's sheet carries only the total, so imports leave these null)
    tds_gst: { type: DataTypes.DECIMAL(12, 2), allowNull: true },        // 2% GST TDS
    tds_it: { type: DataTypes.DECIMAL(12, 2), allowNull: true },         // 2% income-tax TDS
    penalty: { type: DataTypes.DECIMAL(12, 2), allowNull: true },        // charged to the vendor
    pay_kind: { type: DataTypes.STRING(12), allowNull: true },           // full | part | advance
    toll: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    outstation_charges: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    driver_id: { type: DataTypes.INTEGER, allowNull: true },             // → drivers (matched)
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },            // → fleet_vehicles (by registration)

    // split-payment grouping: continuation rows share the group of the invoice row
    line_group: { type: DataTypes.INTEGER, allowNull: true },
    is_continuation: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },

    // WHEN the vendor was paid, and WHICH cycle that payment covers. The sheet
    // carried neither: a payout had an amount and no date, and a payment made
    // in July for June's duty was indistinguishable from one for July's. Both
    // are needed before "how much of our own money is out there" can be asked.
    driver_paid_on: { type: DataTypes.DATEONLY, allowNull: true },
    pay_period_from: { type: DataTypes.DATEONLY, allowNull: true },
    pay_period_to: { type: DataTypes.DATEONLY, allowNull: true },
    pay_month: { type: DataTypes.STRING(20), allowNull: true },  // "Jun 2026": the cycle, not the transfer date

    // bank evidence, filled by the matching pass: never by the import itself
    payout_id: { type: DataTypes.INTEGER, allowNull: true },   // → bank_payouts (driver payment leg)
    receipt_txn_id: { type: DataTypes.INTEGER, allowNull: true }, // → bank_txns (client credit leg)
    match_notes: { type: DataTypes.JSON, allowNull: true },

    source_file: { type: DataTypes.STRING(160), allowNull: true },
    source_sheet: { type: DataTypes.STRING(40), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "contract_id"] },
      { fields: ["invoice_no"] },
      { fields: ["contract_ref"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.gov_contracts, { foreignKey: "contract_id", constraints: false });
    M.belongsTo(models.zoho_invoices, { foreignKey: "zoho_invoice_id", constraints: false });
    M.belongsTo(models.drivers, { foreignKey: "driver_id", constraints: false });
    M.belongsTo(models.fleet_vehicles, { foreignKey: "vehicle_id", constraints: false });
  };
  return M;
};
