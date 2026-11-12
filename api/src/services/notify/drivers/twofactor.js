"use strict";
/**
 * 2Factor.in: transactional SMS (TSMS) for the notification engine.
 *
 * 2Factor's OTP endpoint (services/sms-2factor.js) auto-generates the code and is
 * OTP-only. The notify engine instead sends rendered TRANSACTIONAL messages, which
 * under Indian DLT rules must go through an approved template:
 *   POST /API/V1/{key}/ADDON_SERVICE/SEND/TSMS
 *   form: From=<DLT header/sender id>, To=<10-digit>, TemplateName=<DLT template>, VAR1..VARn
 *
 * So an SMS notif_template must be bound to its 2Factor DLT TemplateName
 * (notif_templates.provider_template_id) and its {{vars}} map, in order, to the
 * template's VAR1..VARn: exactly like the WhatsApp driver binds Meta templates.
 * Without a bound DLT template a send is refused (free-text transactional SMS is
 * not deliverable under DLT) rather than silently dropped.
 *
 * The API key is the credential (sealed by the engine); it is never a column
 * this driver reads from config.
 */
const DEFAULT_BASE = "https://2factor.in/API/V1";
const TIMEOUT_MS = 12_000;

const digits10 = (to) => { const d = String(to || "").replace(/\D/g, ""); return d.length > 10 ? d.slice(-10) : d; };
const baseOf = (config) => String(config.base_url || DEFAULT_BASE).replace(/\/+$/, "");

async function call(url, { method = "GET", form } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const opts = { method, signal: ac.signal };
    if (form) {
      opts.headers = { "content-type": "application/x-www-form-urlencoded" };
      opts.body = new URLSearchParams(form).toString();
    }
    const res = await fetch(url, opts);
    const json = await res.json().catch(() => null);
    return { http: res.status, json };
  } catch (err) {
    const cause = err.cause && (err.cause.code || err.cause.message);   // QA-2026-11
    const e = new Error(err.name === "AbortError" ? "2Factor did not respond in time" : `Cannot reach 2Factor: ${err.message}${cause ? ` (${cause})` : ""}`);
    e.retryable = true;
    throw e;
  } finally { clearTimeout(t); }
}

module.exports = {
  key: "twofactor",
  label: "2Factor.in (SMS)",
  channels: ["sms"],
  configFields: [
    { key: "sender_id", label: "Sender ID (DLT header, e.g. ABCDEF)", required: true },
    { key: "base_url", label: "API base", placeholder: DEFAULT_BASE, required: false },
  ],
  secretLabel: "2Factor API key",

  /**
   * @param to          recipient phone (any format; the last 10 digits are used)
   * @param template    the notif_templates row: provider_template_id is the DLT TemplateName,
   *                    provider_phone_id (optional) pins a sender header for this template
   * @param positional  the template's {{vars}} already flattened to VAR1..VARn order
   * @param from        the provider's from_identity (fallback sender header)
   */
  async send({ to, template, positional = [], config = {}, credential, from }) {
    if (!credential) { const e = new Error("2Factor API key is not set"); e.retryable = false; throw e; }
    const mobile = digits10(to);
    if (mobile.length !== 10) { const e = new Error(`"${to}" is not a 10-digit Indian mobile`); e.retryable = false; throw e; }

    const dlt = template && template.provider_template_id;
    if (!dlt) {
      const e = new Error("This SMS template has no 2Factor DLT template bound: set its provider template in the template editor");
      e.retryable = false; throw e;
    }
    const sender = (template && template.provider_phone_id) || config.sender_id || from;
    if (!sender) { const e = new Error("No sender ID (DLT header) configured for 2Factor"); e.retryable = false; throw e; }

    const form = { From: sender, To: mobile, TemplateName: dlt };
    (positional || []).forEach((v, i) => { form[`VAR${i + 1}`] = String(v == null ? "" : v); });

    const { http, json } = await call(`${baseOf(config)}/${credential}/ADDON_SERVICE/SEND/TSMS`, { method: "POST", form });
    if (json && json.Status === "Success") {
      return { message_id: String(json.Details || ""), status: "sent", raw: json };
    }
    const detail = (json && json.Details) || `HTTP ${http}`;
    const e = new Error(`2Factor refused the SMS: ${detail}`);
    // A refusal (bad template/sender/DLT) is permanent config; only network/5xx retries.
    e.retryable = http >= 500 || http === 0;
    throw e;
  },

  // 2Factor's TSMS contract returns no async delivery receipt, so acceptance is terminal.
  async status() { return null; },

  /** Key health without messaging anyone: the account's SMS balance. */
  async check({ config = {}, credential }) {
    if (!credential) return { ok: false, detail: "No API key set" };
    try {
      const { json } = await call(`${baseOf(config)}/${credential}/BAL/SMS`);
      return json && json.Status === "Success"
        ? { ok: true, detail: `Connected · SMS balance ${json.Details}` }
        : { ok: false, detail: (json && json.Details) || "balance check failed" };
    } catch (err) { return { ok: false, detail: err.message }; }
  },
};

module.exports.DEFAULT_BASE = DEFAULT_BASE;
