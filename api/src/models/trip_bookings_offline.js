"use strict";
// CONFIRMED bookings: mirrors production `trip_bookings_offline` (WebTripBooking
// in the Laravel admin). A row appears here only when money is confirmed:
// online payment success, or admin "mark paid" on a visitor (is_sent=2 flow).
//
// status (live admin semantics): 1 = unassigned, 2 = driver assigned,
//                                3 = completed,  4 = cancelled
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("trip_bookings_offline", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    order_id: { type: DataTypes.STRING(32), allowNull: true, unique: true },
    visitor_id: { type: DataTypes.INTEGER, allowNull: true },

    trip_type: { type: DataTypes.STRING, allowNull: false },
    is_round_trip: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    first_name: { type: DataTypes.STRING, allowNull: true },
    last_name: { type: DataTypes.STRING, allowNull: true },
    email: { type: DataTypes.STRING, allowNull: true },
    phone_number: { type: DataTypes.STRING, allowNull: true },
    booked_date: { type: DataTypes.DATEONLY, allowNull: true },
    booked_time: { type: DataTypes.TIME, allowNull: true },
    return_date: { type: DataTypes.DATEONLY, allowNull: true },
    return_time: { type: DataTypes.TIME, allowNull: true }, // the leg home: see the note on the visitor model
    pickup_address: { type: DataTypes.STRING, allowNull: true },
    drop_address: { type: DataTypes.STRING, allowNull: true },
    // additive (not in live schema): cached city labels for dashboard grouping
    pickup_city: { type: DataTypes.STRING, allowNull: true },
    drop_city: { type: DataTypes.STRING, allowNull: true },
    pickup_latitude: { type: DataTypes.DECIMAL(10, 8), defaultValue: null },
    pickup_longitude: { type: DataTypes.DECIMAL(11, 8), defaultValue: null },
    drop_latitude: { type: DataTypes.DECIMAL(10, 8), defaultValue: null },
    drop_longitude: { type: DataTypes.DECIMAL(11, 8), defaultValue: null },
    KM: { type: DataTypes.FLOAT, allowNull: true },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    website_rental_trip_fare_ranges_data: { type: DataTypes.TEXT, allowNull: true },

    grand_total: { type: DataTypes.FLOAT, allowNull: true },
    GST: { type: DataTypes.FLOAT, allowNull: true },
    GSTCalculate: { type: DataTypes.FLOAT, allowNull: true },
    advance_booking: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    advance_booking_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    // Running total of money received: settlement inserts ADD to this (live behaviour)
    payment_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    is_full_payment: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    payment_status: { type: DataTypes.STRING(24), allowNull: true }, // PAID | PENDING | FAILED
    coupon_id: { type: DataTypes.INTEGER, allowNull: true },
    coupon_code: { type: DataTypes.STRING(45), allowNull: true },
    coupon_discount: { type: DataTypes.FLOAT, allowNull: true },

    // assignment (live column names)
    user_id: { type: DataTypes.INTEGER, allowNull: true }, // partner user in live; unused locally
    rider_user_id: { type: DataTypes.INTEGER, allowNull: true }, // rider-portal account that made/owns this booking
    assign_driver_id: { type: DataTypes.INTEGER, allowNull: true },
    assign_vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    assigned_mobile_number: { type: DataTypes.STRING(20), allowNull: true },
    driver_amount: { type: DataTypes.FLOAT, allowNull: true },
    profit: { type: DataTypes.FLOAT, allowNull: true },
    reason: { type: DataTypes.TEXT, allowNull: true },

    // ---- what the driver was actually promised (additive; live tracks none) ----
    // driver_amount alone can't be settled against: the desk needs to know how
    // much of it already left the till, and on what terms, or the same trip gets
    // paid twice. driver_balance is derived (amount - advance), never stored.
    driver_advance: { type: DataTypes.FLOAT, allowNull: true },
    driver_terms: { type: DataTypes.STRING(40), allowNull: true }, // on_completion | advance_balance | monthly | vendor_credit
    driver_notes: { type: DataTypes.TEXT, allowNull: true },
    assigned_at: { type: DataTypes.DATE, allowNull: true },
    assigned_by: { type: DataTypes.STRING(120), allowNull: true },

    // ---- what the driver was actually PAID (the other half of the ledger) ----
    // Mirrors the customer settlement: an amount, how it went out, and the proof.
    // "Advance to driver" is a promise; driver_paid is money that has left.
    driver_paid: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    driver_payout_mode: { type: DataTypes.STRING(20), allowNull: true },   // cash|upi|bank_transfer|razorpayx…
    driver_payout_ref: { type: DataTypes.STRING(120), allowNull: true },   // UTR / txn id, for the cell
    driver_payout_at: { type: DataTypes.DATE, allowNull: true },
    driver_payout_by: { type: DataTypes.STRING(120), allowNull: true },
    driver_payout_response: { type: DataTypes.TEXT, allowNull: true },     // structured, like paymemt_response

    is_read_admin: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    // where the booking came from: Website | WhatsApp | Phone | Referral | Manual
    // Raised by the customer themselves on the confirmation page ("we also do
    // corporate cabs: interested?"). A warm lead attached to a real paying
    // booking, which is why it lives here rather than in a separate list.
    corporate_interest: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    corporate_interest_at: { type: DataTypes.DATE, allowNull: true },

    source: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "Website" },
    status: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.vehicle_types, { foreignKey: "vehicle_id" });
    M.belongsTo(models.trip_bookings_offline_visitor, { foreignKey: "visitor_id" });
    M.belongsTo(models.drivers, { foreignKey: "assign_driver_id" });
    M.belongsTo(models.fleet_vehicles, { foreignKey: "assign_vehicle_id" });
    M.hasMany(models.trip_bookings_offline_payment_settlement, { foreignKey: "trip_bookings_offline_id" });
    M.hasMany(models.booking_history, { foreignKey: "trip_id" });
    M.hasMany(models.booking_refunds, { foreignKey: "trip_bookings_offline_id" });
  };
  return M;
};
