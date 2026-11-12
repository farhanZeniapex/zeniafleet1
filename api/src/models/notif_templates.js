"use strict";
/**
 * notif_templates: the message itself, per tenant × event × channel × locale.
 *
 * The same event is terse on WhatsApp and full on email, so the body lives here
 * and not on the event. Merge fields are NAMED here ({{driver_name}}) because a
 * human edits this; Meta wants them POSITIONAL ({{1}}), so `variable_map` holds
 * the ordered list that converts one to the other at send time.
 *
 * `provider_template_id` is the id of the APPROVED template inside ZeniaChat:
 * business-initiated WhatsApp cannot be free text, so without it a whatsapp
 * template can render and log but never actually leave the building.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("notif_templates", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    event_key: { type: DataTypes.STRING(64), allowNull: false },
    channel: { type: DataTypes.STRING(12), allowNull: false },   // whatsapp|email|sms|inapp
    locale: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "en" },
    name: { type: DataTypes.STRING(120), allowNull: false },
    // Which recipient roles this body is written FOR. One event routinely needs
    // two messages: what you tell a customer about a cancellation is not what you
    // tell the driver whose day just changed. Null = "any role" (the fallback).
    recipient_roles: { type: DataTypes.TEXT, allowNull: true },
    category: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "utility" },
    subject: { type: DataTypes.STRING(200), allowNull: true },   // email only
    body: { type: DataTypes.TEXT, allowNull: false },
    header_media: { type: DataTypes.STRING(400), allowNull: true },
    buttons: { type: DataTypes.TEXT, allowNull: true },          // JSON [{type,text,url}]
    // --- provider binding (ZeniaChat) ---
    provider_template_id: { type: DataTypes.STRING(64), allowNull: true },   // ZeniaChat Template.id
    provider_template_name: { type: DataTypes.STRING(120), allowNull: true },
    provider_phone_id: { type: DataTypes.STRING(64), allowNull: true },      // ZeniaChat PhoneNumber id: pins the sender WABA number (else provider default)
    approval_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "none" }, // none|pending|approved|rejected
    variable_map: { type: DataTypes.TEXT, allowNull: true },     // JSON ["guest_name","trip_date"] → {{1}},{{2}}
    status: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    updated_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "event_key", "channel", "locale"] }],
  });
  return M;
};
