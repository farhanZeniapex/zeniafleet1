"use strict";
/**
 * notif_providers: tenant × channel: which driver carries the message, and
 * whether it is actually allowed to leave the building.
 *
 * `mode` defaults to dry_run and that default is the safety property of the whole
 * system: a new tenant renders everything, writes everything to the outbox, and
 * sends nothing. Going live is a deliberate per-channel act.
 *
 * The credential is never a column you can SELECT into a screen. Either it names
 * an env var (`secret_env`) or it is sealed with AES-256-GCM into `secret_enc`,
 * which the API refuses to return: `secret_set` is the only thing a UI ever
 * learns about it.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("notif_providers", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    channel: { type: DataTypes.STRING(12), allowNull: false },   // whatsapp|email|sms|inapp
    driver: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "mock" }, // mock|zeniachat|smtp|http_template
    mode: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "dry_run" }, // dry_run|live
    // Non-secret config, per driver:
    //   zeniachat → { base_url, workspace_id, phone_number_id }
    //   smtp      → { host, port, secure, user }
    //   http_template → { url, method, headers, body_template }
    config: { type: DataTypes.TEXT, allowNull: true },
    secret_env: { type: DataTypes.STRING(64), allowNull: true },
    secret_enc: { type: DataTypes.TEXT, allowNull: true },
    from_identity: { type: DataTypes.STRING(160), allowNull: true },
    rate_per_minute: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 60 },
    status: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    // Result of the last connection check: so "is WhatsApp working?" is a fact
    // on a row and not something an operator has to infer from failed sends.
    last_check_at: { type: DataTypes.DATE, allowNull: true },
    last_check_ok: { type: DataTypes.BOOLEAN, allowNull: true },
    last_error: { type: DataTypes.STRING(400), allowNull: true },
    updated_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "channel"], unique: true }],
  });
  return M;
};
