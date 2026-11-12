"use strict";
// One row per money movement on a corporate trip.
//   direction 'in'  → the client paid us (receipt)
//   direction 'out' → we paid the driver/vendor (payout)
// Corporate bookings are routinely part-paid, so the ledger: not a single
// amount column: is what answers "has this been paid, how much, and how".
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_trip_payments", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    corporate_trip_id: { type: DataTypes.INTEGER, allowNull: false },
    direction: { type: DataTypes.STRING(4), allowNull: false },
    amount: { type: DataTypes.FLOAT, allowNull: false },
    mode: { type: DataTypes.STRING(30), allowNull: true },
    reference: { type: DataTypes.STRING(120), allowNull: true },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    recorded_by: { type: DataTypes.STRING(120), allowNull: true },
    // WHO physically parted with the money. A toll paid by the driver out of
    // pocket is company expense the company still owes a person: until this
    // column existed, that debt had no record anywhere.
    // company | employee | owner | driver | other
    paid_by_party: { type: DataTypes.STRING(16), allowNull: true },
    paid_by_name: { type: DataTypes.STRING(120), allowNull: true },
    reimbursed_at: { type: DataTypes.DATE, allowNull: true },
    reimburse_ref: { type: DataTypes.STRING(60), allowNull: true },
    // the actual bank/UPI screenshot in the document store: the button that
    // claimed to do this used to just flip a boolean
    proof_doc_id: { type: DataTypes.INTEGER, allowNull: true },
    // set when this payout was made as part of one combined vendor bill
    vendor_bill_id: { type: DataTypes.INTEGER, allowNull: true },
    // the specific part-payment (transfer/UTR) this allocation sits under
    vendor_payment_id: { type: DataTypes.INTEGER, allowNull: true },
    // 194C withheld attributable to this allocation (when TDS is deducted per part)
    tds_amount: { type: DataTypes.FLOAT, allowNull: true },
    note: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.corporate_trips, { foreignKey: "corporate_trip_id" });
  };
  return M;
};
