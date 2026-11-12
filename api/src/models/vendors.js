"use strict";
/**
 * VENDOR MASTER (Layer 1): the supply-side counterpart to the Customer Master.
 *
 * Before Phase A there were three vendor identities and no master:
 *   · `drivers.vendor`        free-text VARCHAR
 *   · `fleet_vehicles.vendor` free-text VARCHAR
 *   · `gov_vendors`           a real table, visible only inside Government
 * All three now point here.
 *
 * `monthly_payout` and `pending_due` are deliberately NOT columns: they are
 * SUM() over bills and payouts, computed at read time (§2 "derived values are
 * never stored").
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("vendors", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vendor_code: { type: DataTypes.STRING(24), allowNull: true }, // VND-001
    name: { type: DataTypes.STRING(160), allowNull: false },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    email: { type: DataTypes.STRING(120), allowNull: true },
    city: { type: DataTypes.STRING(80), allowNull: true },
    state: { type: DataTypes.STRING(60), allowNull: true },
    address: { type: DataTypes.STRING(255), allowNull: true },
    // cab_supplier | driver_supplier | garage | parts | fuel | insurance | other
    vendor_type: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "cab_supplier" },
    gstin: { type: DataTypes.STRING(20), allowNull: true },
    pan: { type: DataTypes.STRING(12), allowNull: true },
    language: { type: DataTypes.STRING(30), allowNull: true },   // Gujarati / Hindi: used by Notification Center
    pay_day: { type: DataTypes.INTEGER, allowNull: true },        // day-of-month the payout runs
    bank_name: { type: DataTypes.STRING(120), allowNull: true },
    bank_account: { type: DataTypes.STRING(32), allowNull: true },
    bank_ifsc: { type: DataTypes.STRING(16), allowNull: true },
    notes: { type: DataTypes.STRING(255), allowNull: true },
    // What this vendor normally runs. Payout and deployment forms pre-fill from
    // here instead of asking the operator to retype a registration he types
    // every week: still editable, because a replacement cab is the whole point
    // of being able to change it.
    default_vehicle_id: { type: DataTypes.INTEGER, allowNull: true },  // → fleet_vehicles.id
    default_driver_id: { type: DataTypes.INTEGER, allowNull: true },   // → drivers.id
    // Most vendors here drive their own cab. Without this the same person had
    // to exist as a vendor AND a driver with nothing joining the two rows.
    is_driver: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    driver_id: { type: DataTypes.INTEGER, allowNull: true },           // his own driver row
    // ---- what we pay this vendor per running kilometre ----
    // The client side has been priced by an engine since day one; the cost side
    // was typed by hand into the allot form every single time. These four are
    // the supply-side rate card, and they are blank until an operator sets them
    //: a guessed ₹/km would mis-pay every trip it touched.
    rate_per_km: { type: DataTypes.FLOAT, allowNull: true },
    min_km_day: { type: DataTypes.INTEGER, allowNull: true },
    driver_allowance: { type: DataTypes.FLOAT, allowNull: true },
    night_charge: { type: DataTypes.FLOAT, allowNull: true },
    // Default deduction for this vendor: set once, inherited by every new bill.
    def_pay_type: { type: DataTypes.STRING(16), allowNull: true },   // vendor_hire | salary
    def_tds_section: { type: DataTypes.STRING(12), allowNull: true }, // 194C | 192
    def_tds_pct: { type: DataTypes.FLOAT, allowNull: true },
    def_tds_mode: { type: DataTypes.STRING(8), allowNull: true },     // bill | part
    // active | on_hold | blacklisted
    vendor_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "active" },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "vendor_type"] }, { fields: ["tenant_id", "name"] }],
  });
  return M;
};
