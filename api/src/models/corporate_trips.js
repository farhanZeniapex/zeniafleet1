"use strict";
// A corporate trip: the pipeline unit. status follows the design's board:
// assign_pending → assigned → on_trip → awaiting_slip → completed → billed → settled
// (+ cancelled). Money: client_billing (CREDIT leg) vs vendor_cost (DEBIT leg); margin derived.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_trips", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_code: { type: DataTypes.STRING(24), allowNull: true },
    client_id: { type: DataTypes.INTEGER, allowNull: false },
    guest_id: { type: DataTypes.INTEGER, allowNull: true },
    guest_name: { type: DataTypes.STRING(120), allowNull: true },
    service_type: { type: DataTypes.STRING(24), allowNull: true }, // Airport | Rental | Outstation
    // A rental card carries two packages (8h/80km, 12h/120km) and the trip used
    // to record neither: the first question on any rental query.
    rental_package: { type: DataTypes.STRING(40), allowNull: true },
    // when the booking was TAKEN, distinct from when the cab must report
    booked_at: { type: DataTypes.DATE, allowNull: true },
    vehicle_class: { type: DataTypes.STRING(40), allowNull: true },
    pickup_address: { type: DataTypes.STRING(255), allowNull: true },
    drop_address: { type: DataTypes.STRING(255), allowNull: true },
    trip_date: { type: DataTypes.DATEONLY, allowNull: true },
    trip_time: { type: DataTypes.TIME, allowNull: true },
    // A trip can run for days. Outstation sells a minimum km PER DAY and an
    // allowance PER DAY, so the END of the journey is a pricing fact, not a
    // display detail. Same-day trips carry end = start.
    trip_end_date: { type: DataTypes.DATEONLY, allowNull: true },
    trip_end_time: { type: DataTypes.TIME, allowNull: true },

    driver_id: { type: DataTypes.INTEGER, allowNull: true }, // fleet driver
    // the fleet vehicle allotted with the driver (vehicle_label stays the printed text)
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    assigned_at: { type: DataTypes.DATE, allowNull: true },
    assigned_by: { type: DataTypes.STRING(120), allowNull: true },
    driver_name: { type: DataTypes.STRING(120), allowNull: true },
    driver_phone: { type: DataTypes.STRING(20), allowNull: true },     // denormalised for the public slip
    vehicle_label: { type: DataTypes.STRING(120), allowNull: true },   // "GJ-05-CD-5678 · Toyota Innova Crysta"
    vendor_name: { type: DataTypes.STRING(120), allowNull: true },

    // guest/travel-desk contacts captured at booking (feed the dispatch automation)
    guest_phone: { type: DataTypes.STRING(20), allowNull: true },
    guest_email: { type: DataTypes.STRING(160), allowNull: true },
    booker_name: { type: DataTypes.STRING(120), allowNull: true },     // travel-desk person who booked
    booker_phone: { type: DataTypes.STRING(20), allowNull: true },
    booker_email: { type: DataTypes.STRING(160), allowNull: true },
    state: { type: DataTypes.STRING(60), allowNull: true },            // rate-card state for pricing
    reporting_at: { type: DataTypes.STRING(60), allowNull: true },     // "04 Jul 2026 · 05:30 AM"
    est_distance_km: { type: DataTypes.INTEGER, allowNull: true },

    client_billing: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    vendor_cost: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    // Margin (estimated vs final). est_vendor_cost snapshots the payout committed
    // at assignment so the ESTIMATE survives after close overwrites vendor_cost.
    // margin_override is a final margin typed by hand: it WINS over the auto
    // figure (final billing − actual payout). See migrate-margin.js.
    est_vendor_cost: { type: DataTypes.FLOAT, allowNull: true },
    margin_override: { type: DataTypes.FLOAT, allowNull: true },
    margin_override_by: { type: DataTypes.STRING(120), allowNull: true },
    margin_override_at: { type: DataTypes.DATE, allowNull: true },
    margin_note: { type: DataTypes.STRING(255), allowNull: true },
    gst_pct: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 5 },

    // auto-pricing trail: the rate-card cell that priced this trip and the
    // full working, re-stamped at each phase (booking estimate → final bill)
    rate_card_id: { type: DataTypes.INTEGER, allowNull: true },
    pricing_snapshot: { type: DataTypes.TEXT, allowNull: true },
    bill_no: { type: DataTypes.STRING(40), allowNull: true },
    billed_at: { type: DataTypes.DATE, allowNull: true },

    // ---- Digital Duty Slip lifecycle (driver's phone → guest sign → office close) ----
    slip_code: { type: DataTypes.STRING(40), allowNull: true },        // public URL: /d/<slip_code>
    slip_opened_at: { type: DataTypes.DATE, allowNull: true },
    open_lat: { type: DataTypes.FLOAT, allowNull: true },
    open_lng: { type: DataTypes.FLOAT, allowNull: true },
    open_location: { type: DataTypes.STRING(200), allowNull: true },
    start_km: { type: DataTypes.INTEGER, allowNull: true },
    started_at: { type: DataTypes.DATE, allowNull: true },
    start_lat: { type: DataTypes.FLOAT, allowNull: true },
    start_lng: { type: DataTypes.FLOAT, allowNull: true },
    end_km: { type: DataTypes.INTEGER, allowNull: true },
    ended_at: { type: DataTypes.DATE, allowNull: true },
    end_lat: { type: DataTypes.FLOAT, allowNull: true },
    end_lng: { type: DataTypes.FLOAT, allowNull: true },
    distance_km: { type: DataTypes.INTEGER, allowNull: true },
    // The cab runs before the guest gets in and after they get out. The slip's
    // odometer covers the guest's part only, so this is the running we pay for
    // and never billed anyone for.
    garage_km: { type: DataTypes.INTEGER, allowNull: true },
    // Coordinates are evidence; an address is what a human reads. Resolved once
    // from the slip's GPS and kept, so the office never opens Maps to find out
    // where a trip started.
    start_address: { type: DataTypes.STRING(255), allowNull: true },
    end_address: { type: DataTypes.STRING(255), allowNull: true },
    parking: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    toll: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    other_charges: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    guest_rating: { type: DataTypes.INTEGER, allowNull: true },        // 1..5
    guest_feedback: { type: DataTypes.TEXT, allowNull: true },
    auth_method: { type: DataTypes.STRING(10), allowNull: true },      // sign | otp
    slip_signed_by: { type: DataTypes.STRING(120), allowNull: true },
    slip_submitted_at: { type: DataTypes.DATE, allowNull: true },
    final_client_billing: { type: DataTypes.FLOAT, allowNull: true },
    close_notes: { type: DataTypes.TEXT, allowNull: true },
    // ---- who gets paid for this cab, and how the amount was worked out ----
    // driver | vendor | to_bill : a vendor-supplied driver can be paid three
    // ways and which one it is used to live in somebody's head.
    payout_party: { type: DataTypes.STRING(16), allowNull: true },
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },       // → vendors.id
    vendor_bill_id: { type: DataTypes.INTEGER, allowNull: true },  // → corporate_vendor_bills.id
    // The cost side priced by the same engine as the client side, from the
    // supplier's ₹/km: not a number typed into the allot form.
    payout_rate_per_km: { type: DataTypes.FLOAT, allowNull: true },
    payout_min_km: { type: DataTypes.INTEGER, allowNull: true },
    payout_allowance: { type: DataTypes.FLOAT, allowNull: true },
    payout_night: { type: DataTypes.FLOAT, allowNull: true },
    // Rental cabs are bought as a package, not per km. These give the payout its
    // own rental card: the two package slabs and the extra-hour rate (the
    // extra-km rate reuses payout_rate_per_km). Set at allotment, priced on
    // actuals at Close.
    payout_slab1: { type: DataTypes.FLOAT, allowNull: true },       // 8h/80km package we pay
    payout_slab2: { type: DataTypes.FLOAT, allowNull: true },       // 12h/120km package we pay
    payout_extra_hr: { type: DataTypes.FLOAT, allowNull: true },    // ₹/extra hour we pay
    // Actual hours the cab was out: entered at Close beside the actual km, so
    // both the client bill and the payout re-price on time as well as distance.
    actual_hours: { type: DataTypes.FLOAT, allowNull: true },
    payout_snapshot: { type: DataTypes.TEXT, allowNull: true },    // the working, kept
    // driver payout (DEBIT leg: design "Pay Driver")
    vendor_paid: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    payout_ref: { type: DataTypes.STRING(60), allowNull: true },
    payout_type: { type: DataTypes.STRING(20), allowNull: true }, // advance | post_trip_full | balance
    payout_mode: { type: DataTypes.STRING(30), allowNull: true }, // NEFT | UPI | Cash | Cheque: HOW it was paid
    payout_by: { type: DataTypes.STRING(120), allowNull: true },
    payout_at: { type: DataTypes.DATE, allowNull: true },

    // client receipt (CREDIT leg): "has the client actually paid us?"
    client_received: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    client_payment_mode: { type: DataTypes.STRING(30), allowNull: true },
    client_payment_ref: { type: DataTypes.STRING(120), allowNull: true },
    client_payment_at: { type: DataTypes.DATE, allowNull: true },

    // assign_pending | assigned | on_trip | awaiting_slip | completed | billed | settled | cancelled
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "assign_pending" },
    invoice_id: { type: DataTypes.INTEGER, allowNull: true },
    cost_centre: { type: DataTypes.STRING(80), allowNull: true }, // the client's chargeback bucket, portal-tagged
    notes: { type: DataTypes.TEXT, allowNull: true },
    // Parked by the master admin (trial / dummy rows): invisible to every
    // operational screen and KPI, restorable from the Archived view.
    archived_at: { type: DataTypes.DATE, allowNull: true },
    archived_by: { type: DataTypes.STRING(120), allowNull: true },
    // QA-2026-11: the cancel trail (who, when, why) and the driver's request for
    // a day beyond the booked end date (the office approves it before it bills).
    // Columns ensured by services/corp-schema.js.
    cancel_reason: { type: DataTypes.STRING(255), allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_by: { type: DataTypes.STRING(120), allowNull: true },
    extra_day_requested: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "client_id" });
    M.belongsTo(models.tenants, { foreignKey: "tenant_id" });
    M.belongsTo(models.corporate_guests, { foreignKey: "guest_id" });
    M.belongsTo(models.drivers, { foreignKey: "driver_id" });
    M.hasMany(models.corporate_trip_payments, { foreignKey: "corporate_trip_id" });
  };
  return M;
};
