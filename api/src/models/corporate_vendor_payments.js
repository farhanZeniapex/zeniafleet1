"use strict";
/**
 * ONE VENDOR BILL, MANY PART-PAYMENTS.
 *
 * A vendor bill of ₹1,46,358 is rarely cleared in one transfer: it goes out
 * as part 1 on the 10th, part 2 on the 15th, part 3 on the 20th, each with its
 * own UTR and its own date/time. This table is the schedule of those parts.
 *
 * TDS 194C (or nothing, when the payee is on salary) is normally computed once
 * on the whole bill, but the office sometimes deducts it transfer-by-transfer;
 * so a part can carry its own `tds_amount` when the bill's `tds_mode = 'part'`.
 * Either way `amount` is the CASH that actually left the bank on that UTR.
 *
 * The per-trip distribution (corporate_trip_payments) still hangs underneath a
 * part via `vendor_payment_id`, so a trip's paid/settled flags stay exact while
 * the operator reasons at the bill level the way the vendor does.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_vendor_payments", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    vendor_bill_id: { type: DataTypes.INTEGER, allowNull: false },
    part_no: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    pay_date: { type: DataTypes.DATEONLY, allowNull: true },
    pay_time: { type: DataTypes.STRING(8), allowNull: true },   // "14:30": vendor wants the clock time on record
    mode: { type: DataTypes.STRING(30), allowNull: true },      // NEFT / RTGS / UPI / cash
    reference: { type: DataTypes.STRING(120), allowNull: true }, // UTR / transaction ref
    amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // cash that left the bank
    tds_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // 194C withheld on THIS part (tds_mode='part')
    other_ded: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    note: { type: DataTypes.TEXT, allowNull: true },
    proof_doc_id: { type: DataTypes.INTEGER, allowNull: true },  // bank/UPI screenshot → documents.id
    recorded_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "vendor_bill_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.corporate_vendor_bills, { foreignKey: "vendor_bill_id" });
  };
  return M;
};
