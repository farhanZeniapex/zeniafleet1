"use strict";
/**
 * QA-2026-11: the in-app channel's own driver.
 *
 * In-app messages never leave the server: the row in notif_outbox IS the
 * message, and GET /admin/v1/notify/inbox reads it back for the signed-in
 * console user (see routes/notify.js). So "sending" only stamps the row; the
 * inbox moves it to read when the user opens it. Before this the channel used
 * the mock driver, which marked rows sent with nothing reading them.
 */
const crypto = require("crypto");

module.exports = {
  key: "inapp",
  label: "In-app inbox (console bell)",
  channels: ["inapp"],
  async send({ to }) {
    if (!to) { const e = new Error("No console user for this in-app message"); e.retryable = false; throw e; }
    return { message_id: `inapp_${crypto.randomBytes(8).toString("hex")}`, status: "sent", raw: { inbox: true } };
  },
  // Delivered the moment it is written; "read" is set by the inbox, not polled.
  async status() { return null; },
  async check() { return { ok: true, detail: "In-app inbox: messages appear under Notification Center > Inbox" }; },
};
