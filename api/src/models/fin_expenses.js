"use strict";
// F4: a vendor bill or expense, accrued the day it's dated, paid whenever.
// category IS the expense account code (5300 Fuel, 5310 Tyres…), so a new
// account in the CoA is automatically a new expense category.
//
// GST on purchases: gst_amount is captured on every bill, but itc_eligible
// decides where it goes: a cab operator billing output at 5% is generally
// BLOCKED from input credit (except same-line-of-business inputs), so the
// default is 0 and the blocked GST becomes part of the expense cost. When
// eligible, it posts to 1400 GST Input Credit instead.
//
// tds_amount is what WE deduct from the vendor (194C etc.): it reduces what
// the vendor is paid and sits on 2300 TDS Payable until deposited.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("fin_expenses", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },       // null = cash/no-master expense
    vendor_name: { type: DataTypes.STRING(160), allowNull: true }, // snapshot / free text
    bill_no: { type: DataTypes.STRING(60), allowNull: true },      // the VENDOR's invoice number
    bill_date: { type: DataTypes.DATEONLY, allowNull: false },
    due_date: { type: DataTypes.DATEONLY, allowNull: true },
    category: { type: DataTypes.STRING(12), allowNull: false },    // expense account code
    description: { type: DataTypes.STRING(255), allowNull: true },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },      // fuel/tyres/repairs → which cab
    driver_id: { type: DataTypes.INTEGER, allowNull: true },
    taxable: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    gst_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    itc_eligible: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    tds_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    total: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },   // taxable + gst
    amount_paid: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "unpaid" }, // unpaid|partially_paid|paid|cancelled
    // recurring: this row is a TEMPLATE when recurring=1; instances point back
    recurring: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    recur_day: { type: DataTypes.INTEGER, allowNull: true },        // day of month 1..28
    recur_until: { type: DataTypes.DATEONLY, allowNull: true },
    parent_expense_id: { type: DataTypes.INTEGER, allowNull: true },
    notes: { type: DataTypes.STRING(255), allowNull: true },
    created_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "status"] }, { fields: ["tenant_id", "category"] }, { fields: ["vendor_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.vendors, { foreignKey: "vendor_id" });
    M.hasMany(models.fin_expense_payments, { foreignKey: "expense_id" });
  };
  return M;
};
