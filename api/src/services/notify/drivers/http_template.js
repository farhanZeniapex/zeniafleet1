"use strict";
/**
 * Generic HTTP poster: the escape hatch.
 *
 * ZeniaChat is the intended WhatsApp provider, but Pulpit's production number
 * still runs 11za and Interakt today, and an SMS aggregator will eventually want
 * wiring too. Rather than a driver per vendor, this one posts a configurable
 * body to a configurable URL, so a new provider is a settings change.
 *
 * Placeholders in url / headers / body_template:
 *   {{to}} {{body}} {{subject}} {{secret}} {{template_name}} {{var1}}…{{varN}}
 *   {{template_id}}  the bound provider / DLT template id (QA-2026-11)
 *   {{sender}}       the template's sender header, else config.sender_id, else From
 *
 * {{secret}} is substituted at send time and never persisted into the request
 * log: the outbox keeps the response, not what we sent to authenticate.
 */
const TIMEOUT_MS = 15_000;

function fill(str, ctx) {
  return String(str || "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k) =>
    ctx[k] == null ? "" : String(ctx[k])
  );
}

module.exports = {
  key: "http_template",
  label: "Generic HTTP (Interakt / 11za / SMS gateway)",
  channels: ["whatsapp", "sms", "email"],
  configFields: [
    { key: "url", label: "Endpoint URL", required: true },
    { key: "method", label: "Method", placeholder: "POST" },
    { key: "headers", label: "Headers (JSON)", placeholder: '{"Authorization":"Bearer {{secret}}"}' },
    { key: "body_template", label: "Body template (JSON)", placeholder: '{"phone":"{{to}}","message":"{{body}}"}' },
    { key: "message_id_path", label: "Message id field in the response", placeholder: "id" },
    { key: "sender_id", label: "Default sender header (SMS)", placeholder: "ABCDEF", required: false },
  ],
  secretLabel: "API token",

  async send({ to, subject, body, template, positional = [], config = {}, credential, from }) {
    if (!config.url) { const e = new Error("No endpoint URL configured"); e.retryable = false; throw e; }

    const ctx = {
      to, body, subject: subject || "",
      secret: credential || "",
      template_name: template?.provider_template_name || template?.name || "",
      // QA-2026-11: DLT / provider template id and sender header, so an SMS
      // gateway (MSG91, 2Factor, Gupshup) can be expressed as a settings change
      template_id: template?.provider_template_id || "",
      sender: template?.provider_phone_id || config.sender_id || from || "",
    };
    positional.forEach((v, i) => { ctx[`var${i + 1}`] = v; });

    let headers = { "content-type": "application/json" };
    if (config.headers) {
      try { headers = { ...headers, ...JSON.parse(fill(config.headers, ctx)) }; }
      catch { const e = new Error("Provider headers are not valid JSON"); e.retryable = false; throw e; }
    }
    const method = (config.method || "POST").toUpperCase();
    const payload = config.body_template
      ? fill(config.body_template, ctx)
      : JSON.stringify({ to, body, subject: subject || undefined });

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    let res, text;
    try {
      res = await fetch(fill(config.url, ctx), {
        method, headers, body: method === "GET" ? undefined : payload, signal: ac.signal,
      });
      text = await res.text();
    } catch (err) {
      clearTimeout(timer);
      // QA-2026-11: undici reports every network failure as "fetch failed" and
      // keeps the reason (ECONNREFUSED, ENOTFOUND, ETIMEDOUT) in err.cause.
      const cause = err.cause && (err.cause.code || err.cause.message);
      const e = new Error(err.name === "AbortError" ? "Provider did not respond in time" : `${err.message}${cause ? `: ${cause}` : ""}`);
      e.retryable = true;
      throw e;
    }
    clearTimeout(timer);

    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* plain-text response */ }
    if (!res.ok) {
      const e = new Error(json?.message || text?.slice(0, 300) || `HTTP ${res.status}`);
      e.statusCode = res.status;
      e.retryable = res.status >= 500 || res.status === 429;
      throw e;
    }

    const idPath = config.message_id_path || "id";
    const id = idPath.split(".").reduce((o, k) => (o == null ? null : o[k]), json);
    return { message_id: id ? String(id) : null, status: "sent", raw: json ?? { body: String(text).slice(0, 500) } };
  },

  async status() { return null; },

  async check({ config = {} }) {
    if (!config.url) return { ok: false, detail: "No endpoint URL set" };
    return {
      // QA-2026-11: null, not true. Nothing was contacted, so this is
      // "configured, not verified", never a green tick.
      ok: null,
      // Deliberately not a live POST: a check that sends a real message to prove
      // it can send real messages is not a check.
      detail: `Configured, not verified: ${(config.method || "POST").toUpperCase()} ${config.url}. The first real send proves it.`,
    };
  },
};
