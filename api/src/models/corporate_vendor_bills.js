"use strict";
/**
 * ONE BILL FOR MANY TRIPS: the way a sub-vendor is actually paid.
 *
 * A vendor who supplied eleven cabs this month sends one invoice for eleven
 * trips and expects one transfer against it. Paying trip-by-trip produced
 * eleven UTRs the vendor could not reconcile against his single invoice, and
 * eleven rows in our ledger that nobody could match back to it either.
 *
 * The bill is the join: trips point at it (corporate_trips.vendor_bill_id), the
 * vendor's own invoice PDF hangs off it (invoice_doc_id → documents), and one
 * payment against the bill writes the per-trip payout rows underneath.
 *
 * `amount` is stored because it is what the vendor CLAIMED, which is not always
 * the sum of our payouts: the gap between the two is the whole reason a
 * reconciliation screen exists.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_vendor_bills", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },      // → vendors.id
    vendor_name: { type: DataTypes.STRING(160), allowNull: true },  // as written on the invoice
    bill_no: { type: DataTypes.STRING(60), allowNull: true },       // OUR reference
    vendor_invoice_no: { type: DataTypes.STRING(60), allowNull: true }, // THEIR invoice number
    // WHERE the cabs ran. A vendor supplying in two states is two bills: two
    // rate conversations, two GST places of supply, often two people to chase.
    state: { type: DataTypes.STRING(60), allowNull: true },
    vendor_city: { type: DataTypes.STRING(80), allowNull: true },
    period_from: { type: DataTypes.DATEONLY, allowNull: true },
    period_to: { type: DataTypes.DATEONLY, allowNull: true },
    trip_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },   // what we owe (sum of trip payouts)
    claimed_amount: { type: DataTypes.FLOAT, allowNull: true },             // what the invoice says
    amount_paid: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    invoice_doc_id: { type: DataTypes.INTEGER, allowNull: true },   // → documents.id (vendor's invoice)
    // The client invoice these trips were billed on: "invoice 1209 → these
    // payouts" is exactly how the office reasons about who to pay.
    client_invoice_id: { type: DataTypes.INTEGER, allowNull: true }, // → corporate_invoices.id
    // How we pay this payee, and what we withhold.
    pay_type: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "vendor_hire" }, // vendor_hire | salary
    tds_section: { type: DataTypes.STRING(12), allowNull: true },    // 194C (hire) | 192 (salary) | null
    tds_pct: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    tds_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    tds_mode: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "bill" }, // bill (once, up front) | part (per transfer)
    other_ded: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    taxable_base: { type: DataTypes.FLOAT, allowNull: true },        // base for TDS; null => use `amount`
    // draft | invoiced | paid
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "draft" },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    paid_mode: { type: DataTypes.STRING(30), allowNull: true },
    paid_ref: { type: DataTypes.STRING(120), allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: true },
    created_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "vendor_id"] }, { fields: ["tenant_id", "status"] }],
  });
  return M;
};
