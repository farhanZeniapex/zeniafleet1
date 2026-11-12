"use strict";
/**
 * The mock driver: the default, and the reason dry_run is safe.
 *
 * It accepts everything and sends nothing. The outbox row still gets a message
 * id so the whole pipeline (send → delivered → read) can be exercised end to end
 * without a provider, and the id is prefixed `mock_` so nobody can ever mistake
 * one for a real wamid in a support conversation.
 */
const crypto = require("crypto");

module.exports = {
  key: "mock",
  label: "Mock (nothing leaves the building)",
  /** @returns {{message_id:string, status:string, raw:object}} */
  async send({ channel, to, subject, body }) {
    return {
      message_id: `mock_${crypto.randomBytes(8).toString("hex")}`,
      status: "sent",
      raw: { mocked: true, channel, to, subject: subject || null, length: (body || "").length },
    };
  },
  async status() {
    // A mock message is delivered the instant it is sent; pretending it takes
    // time would only make the UI harder to test.
    return { status: "delivered", raw: { mocked: true } };
  },
  async check() {
    return { ok: true, detail: "Mock driver: always available" };
  },
};
