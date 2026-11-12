"use strict";
/**
 * notif_outbox: THE LEDGER. One row per (recipient × channel) per event.
 *
 * "Did the customer get the invoice?" is answered by a row, not by grepping a
 * log. Retries, analytics and the audit trail all read this one table, and
 * trip_notifications folds into it.
 *
 * Two status values deserve naming because they are the honest ones:
 *   skipped_no_contact: the role resolved to nobody. A silent nothing would
 *                        leave "why didn't the vendor get it" unanswerable.
 *   skipped_optout    : a legally binding refusal, recorded as a decision.
 * Both are rows. Absence of a row means the engine was never asked.
 */
const STATUSES = [
  "queued", "scheduled", "sending", "sent", "delivered", "read", "failed",
  "dry_run", "skipped_no_contact", "skipped_optout", "skipped_quiet",
  "skipped_dedupe", "skipped_no_template", "cancelled",
];

module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("notif_outbox", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    event_key: { type: DataTypes.STRING(64), allowNull: false },
    template_id: { type: DataTypes.INTEGER, allowNull: true },
    channel: { type: DataTypes.STRING(12), allowNull: false },
    recipient_role: { type: DataTypes.STRING(32), allowNull: false },
    recipient_name: { type: DataTypes.STRING(160), allowNull: true },
    recipient_contact: { type: DataTypes.STRING(200), allowNull: true },
    recipient_ref: { type: DataTypes.STRING(64), allowNull: true },  // e.g. driver:12, admin_user:3
    // What the message is ABOUT: so an operator can open the trip from the log,
    // and so a stop-condition can re-read the source entity before step 2 fires.
    entity_type: { type: DataTypes.STRING(32), allowNull: true },
    entity_id: { type: DataTypes.INTEGER, allowNull: true },
    subject: { type: DataTypes.STRING(200), allowNull: true },
    body: { type: DataTypes.TEXT, allowNull: true },
    variables: { type: DataTypes.TEXT, allowNull: true },   // JSON of the resolved named vars
    status: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "queued" },
    provider: { type: DataTypes.STRING(20), allowNull: true },
    provider_message_id: { type: DataTypes.STRING(120), allowNull: true }, // wamid
    provider_status: { type: DataTypes.STRING(32), allowNull: true },
    error: { type: DataTypes.STRING(400), allowNull: true },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    next_attempt_at: { type: DataTypes.DATE, allowNull: true },
    scheduled_at: { type: DataTypes.DATE, allowNull: true },
    sent_at: { type: DataTypes.DATE, allowNull: true },
    delivered_at: { type: DataTypes.DATE, allowNull: true },
    read_at: { type: DataTypes.DATE, allowNull: true },
    failed_at: { type: DataTypes.DATE, allowNull: true },
    // Dedupe is per (tenant, event, entity, recipient, channel, window): hashed
    // into one string so MySQL can enforce it with an index instead of a scan.
    dedupe_key: { type: DataTypes.STRING(120), allowNull: true },
    flow_step: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    is_test: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "status"] },
      { fields: ["tenant_id", "event_key"] },
      { fields: ["tenant_id", "entity_type", "entity_id"] },
      { fields: ["dedupe_key"] },
      { fields: ["provider_message_id"] },
      { fields: ["next_attempt_at"] },
    ],
  });
  M.STATUSES = STATUSES;
  return M;
};
