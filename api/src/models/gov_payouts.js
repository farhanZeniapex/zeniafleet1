"use strict";
// MONEY OUT: one tranche paid to a driver/vendor, booked AGAINST an invoice.
// We cannot wait 2-5 months for the government, so part is invested early as
// salary advance; the balance (core) is paid once the money lands - different
// dates, same invoice. On the way out WE withhold 1% TDS from the driver.
// pay_type: salary_advance | salary | pf | core | penalty.
// Margin on an invoice = invoice.received - sum(payout.amount).
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_payouts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    contract_id: { type: DataTypes.INTEGER, allowNull: false },
    cycle_id: { type: DataTypes.INTEGER, allowNull: true },
    invoice_id: { type: DataTypes.INTEGER, allowNull: true },          // the invoice this payout is drawn against (null = advance before the invoice)
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },
    driver_id: { type: DataTypes.INTEGER, allowNull: true },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    party_name: { type: DataTypes.STRING(160), allowNull: true },      // driver/vendor name snapshot
    pay_type: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "core" },
    amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },       // gross earning for this tranche
    tds_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: true, defaultValue: 1 }, // we withhold 1%
    tds_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    net_paid: { type: DataTypes.DECIMAL(12, 2), allowNull: true },     // amount - tds_amount, the cash that left
    paid_on: { type: DataTypes.DATEONLY, allowNull: true },
    utr: { type: DataTypes.STRING(60), allowNull: true },
    source: { type: DataTypes.STRING(12), allowNull: true },           // migrated | manual
    source_ref: { type: DataTypes.STRING(40), allowNull: true },       // gov_payment_lines id (provenance + idempotency)
    note: { type: DataTypes.STRING(255), allowNull: true },
  }, {
    tableName: "gov_payouts",
    underscored: true,
    indexes: [{ fields: ["tenant_id", "source", "source_ref"], unique: true }],
  });
  return M;
};
