"use strict";
// ENQUIRIES / visitors: mirrors production `trip_bookings_offline_visitor`.
// Every website quote creates a row; book_now/createOrder update it. Confirmed
// bookings are COPIED to `trip_bookings_offline` (live-admin flow), not tracked here.
//
// status (live admin semantics: a CONTACT status, not a lifecycle):
//   1 = contact incomplete   2 = team has reached out
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("trip_bookings_offline_visitor", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    trip_type: { type: DataTypes.STRING, allowNull: false },
    first_name: { type: DataTypes.STRING, allowNull: true },
    last_name: { type: DataTypes.STRING, allowNull: true },
    email: { type: DataTypes.STRING, allowNull: true },
    phone_number: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    booked_date: { type: DataTypes.DATEONLY, allowNull: true },
    booked_time: { type: DataTypes.TIME, allowNull: true },
    pickup_address: { type: DataTypes.STRING, allowNull: false },
    drop_address: { type: DataTypes.STRING, allowNull: true },
    pickup_latitude: { type: DataTypes.DECIMAL(10, 8), defaultValue: null },
    pickup_longitude: { type: DataTypes.DECIMAL(11, 8), defaultValue: null },
    drop_latitude: { type: DataTypes.DECIMAL(10, 8), defaultValue: null },
    drop_longitude: { type: DataTypes.DECIMAL(11, 8), defaultValue: null },
    pickup_city: { type: DataTypes.STRING, allowNull: true },
    drop_city: { type: DataTypes.STRING, allowNull: true },
    KM: { type: DataTypes.FLOAT, allowNull: true },
    is_round_trip: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    return_date: { type: DataTypes.DATEONLY, allowNull: true },
    // A return DATE alone cannot be dispatched against: the driver needs to know
    // what time to be there for the leg home, and the desk is asked for it on
    // every round-trip call. The website does not collect it yet, so it stays
    // null for web enquiries and is filled in on manual quotes.
    return_time: { type: DataTypes.TIME, allowNull: true },
    ip_address: { type: DataTypes.STRING(64), allowNull: true },
    web_trip_unique_id: { type: DataTypes.STRING(24), allowNull: true, unique: true },
    estimate_fare_link: { type: DataTypes.STRING(64), allowNull: true },

    // ── attribution ───────────────────────────────────────────────────────
    // Two touches, because they answer different questions. `source` is where
    // the enquiry was BORN; `reengaged_via` is what brought the customer BACK
    // to finish it. A web search that only converts because a WhatsApp carousel
    // chased it is not a WhatsApp enquiry: but it IS a WhatsApp conversion,
    // and lumping the two together is how automation ROI gets mis-read.
    // ── what the customer was actually shown ──────────────────────────────
    // grand_total only appears once they pick a cab, so a plain fare search
    // used to leave the follow-up queue with no price at all: the one thing
    // the person calling back needs. This is the quote as rendered.
    quoted_fares: { type: DataTypes.TEXT, allowNull: true },           // JSON [{name, vehicle_id, subtotal, gst, total}]
    quote_source: { type: DataTypes.STRING(20), allowNull: true },     // which pricing tier priced it
    quoted_at: { type: DataTypes.DATE, allowNull: true },

    // ── ad-click attribution ──────────────────────────────────────────────
    // The join key between an enquiry and the ad click that produced it. GTM
    // can't supply this (the site pushes no dataLayer events), so it is carried
    // from the landing URL and stored here. click_id is what Google Ads needs
    // back to credit an offline conversion.
    click_id: { type: DataTypes.STRING(128), allowNull: true },
    click_id_type: { type: DataTypes.STRING(12), allowNull: true },    // gclid | gbraid | wbraid | fbclid | msclkid
    utm_source: { type: DataTypes.STRING(60), allowNull: true },
    utm_medium: { type: DataTypes.STRING(60), allowNull: true },
    utm_campaign: { type: DataTypes.STRING(80), allowNull: true },
    utm_term: { type: DataTypes.STRING(80), allowNull: true },
    utm_content: { type: DataTypes.STRING(80), allowNull: true },
    ga_client_id: { type: DataTypes.STRING(40), allowNull: true },
    landing_page: { type: DataTypes.STRING(255), allowNull: true },
    referrer: { type: DataTypes.STRING(255), allowNull: true },

    source: { type: DataTypes.STRING(16), allowNull: true },          // web | whatsapp | link | admin | api
    reengaged_via: { type: DataTypes.STRING(16), allowNull: true },   // same vocabulary; null = never left
    source_campaign: { type: DataTypes.STRING(40), allowNull: true }, // promo/campaign tag carried by the deep link

    // set by book_now / createOrder
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    estimate_fare: { type: DataTypes.FLOAT, allowNull: true },
    grand_total: { type: DataTypes.FLOAT, allowNull: true },
    GST: { type: DataTypes.FLOAT, allowNull: true },
    GSTCalculate: { type: DataTypes.FLOAT, allowNull: true },
    payment_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    advance_booking: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    advance_booking_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    is_full_payment: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    payment_status: { type: DataTypes.STRING(24), allowNull: true }, // PENDING | PAID | FAILED
    razorpay_order_id: { type: DataTypes.STRING(64), allowNull: true },
    coupon_id: { type: DataTypes.INTEGER, allowNull: true },
    coupon_code: { type: DataTypes.STRING(45), allowNull: true },
    coupon_discount: { type: DataTypes.FLOAT, allowNull: true },

    // live-admin columns
    reason: { type: DataTypes.TEXT, allowNull: true }, // note from team_contact / manual quote
    is_deleted: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    short_link: { type: DataTypes.STRING(32), allowNull: true },
    booked_by: { type: DataTypes.STRING(24), allowNull: true }, // "Admin" for manual quotes
    website_rental_trip_fare_ranges_data: { type: DataTypes.TEXT, allowNull: true },

    status: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.vehicle_types, { foreignKey: "vehicle_id" });
    M.hasMany(models.trip_bookings_offline, { foreignKey: "visitor_id" });
  };
  return M;
};
