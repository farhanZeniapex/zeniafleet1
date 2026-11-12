"use strict";
/**
 * One row per refund attempt against a cancelled booking.
 *
 * WHY A TABLE AND NOT COLUMNS ON THE BOOKING
 * A refund is a conversation with a bank, not a flag. It is requested by one
 * person, approved by another, sent to Razorpay, and then *settles* minutes or
 * days later with a UTR the bank issues. Each of those is a separate fact with
 * its own timestamp and its own actor, and a partial refund can happen twice.
 * Columns on the booking would flatten all of that into a single mutable state
 * and lose the audit trail exactly where money is involved.
 *
 * state machine:
 *   pending_approval → approved → processed → (settled | failed)
 *                    ↘ rejected
 *
 * `pending_approval` exists because the operator who cancels a trip is usually
 * not the person allowed to give money back. Nothing reaches Razorpay until a
 * master admin approves it.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("booking_refunds", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    trip_bookings_offline_id: { type: DataTypes.INTEGER, allowNull: false },

    // ---- what the policy said, frozen at cancellation time ----
    // Kept verbatim rather than recomputed later: the slab table is editable, and
    // a refund must always be explainable by the rule that was live when the
    // customer cancelled: not by whatever the rule says today.
    received_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    policy_label: { type: DataTypes.STRING(120), allowNull: true },  // "24-48 h before pickup"
    policy_refund_pct: { type: DataTypes.FLOAT, allowNull: true },
    policy_amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // what the slab entitles them to
    hours_to_pickup: { type: DataTypes.FLOAT, allowNull: true },

    // ---- what a human decided ----
    // amount may differ from policy_amount; when it does, override_reason is required.
    amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    override_reason: { type: DataTypes.TEXT, allowNull: true },
    cancel_reason: { type: DataTypes.TEXT, allowNull: true },

    state: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "pending_approval" },
    requested_by: { type: DataTypes.STRING(120), allowNull: true },
    requested_at: { type: DataTypes.DATE, allowNull: true },
    approved_by: { type: DataTypes.STRING(120), allowNull: true },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    rejected_reason: { type: DataTypes.TEXT, allowNull: true },

    // ---- what the gateway said ----
    gateway: { type: DataTypes.STRING(20), allowNull: true },          // razorpay | manual
    razorpay_payment_id: { type: DataTypes.STRING(64), allowNull: true },
    razorpay_refund_id: { type: DataTypes.STRING(64), allowNull: true },
    // The bank reference the customer will quote back at you. Razorpay exposes it
    // as acquirer_data.rrn / arn once the refund actually moves: usually NOT on
    // the create response, which is why this stays null until a status refresh.
    utr: { type: DataTypes.STRING(64), allowNull: true },
    gateway_status: { type: DataTypes.STRING(24), allowNull: true },   // pending | processed | failed
    speed: { type: DataTypes.STRING(16), allowNull: true },            // normal | instant
    refunded_at: { type: DataTypes.DATE, allowNull: true },
    settled_at: { type: DataTypes.DATE, allowNull: true },
    error_message: { type: DataTypes.TEXT, allowNull: true },
    gateway_response: { type: DataTypes.TEXT, allowNull: true },

    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "trip_bookings_offline_id"] }, { fields: ["state"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.trip_bookings_offline, { foreignKey: "trip_bookings_offline_id" });
  };
  return M;
};
