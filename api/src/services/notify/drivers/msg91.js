"use strict";
/**
 * QA-2026-11: MSG91 transactional SMS through the Flow API.
 *
 *   POST https://control.msg91.com/api/v5/flow
 *   headers  authkey: <MSG91 authkey>, content-type: application/json
 *   body     { template_id, short_url: "0"|"1", sender?,
 *              recipients: [{ mobiles: "91XXXXXXXXXX", var1: "...", var2: "..." }] }
 *
 * Under DLT every transactional SMS uses an approved template, and MSG91 keeps
 * the approved text on its side: we send only the template id and the values.
 * So an SMS notif_template is bound in the template editor to:
 *   provider_template_id   the MSG91 flow / template id (DLT approved)
 *   provider_phone_id      the sender header for this template (optional;
 *                          falls back to the provider's sender_id, then From)
 *
 * Variables: MSG91 turns a DLT {#var#} into ##var1##, ##var2##, ... in order,
 * so the default is POSITIONAL: var1 is the first {{variable}} in our body,
 * var2 the second (notif_templates.variable_map). A flow written with its own
 * names (##otp##, ##name##) is served by setting "Variable names" to "named":
 * each value is then sent under our variable's own name as well.
 *
 * The authkey is the credential (sealed by the engine, never a config field).
 * dry_run and the go-live guard are the engine's: this driver is only reached
 * for a provider in live mode with a usable key.
 *
 * base_url is an override used ONLY when set (a local QA sink, an MSG91
 * regional host). Blank means the real MSG91 address.
 */
const DEFAULT_BASE = "https://control.msg91.com";
const TIMEOUT_MS = 12_000;

const baseOf = (config) => String(config.base_url || DEFAULT_BASE).replace(/\/+$/, "").replace(/\/api\/v5(\/flow)?$/i, "");

/** "91" + 10 digits, which is what MSG91 expects in `mobiles`. */
function mobileOf(to) {
  const d = String(to || "").replace(/\D/g, "");
  if (d.length === 10) return `91${d}`;
  if (d.length === 12 && d.startsWith("91")) return d;
  if (d.length === 11 && d.startsWith("0")) return `91${d.slice(1)}`;
  return null;
}

/** undici hides the reason (ECONNREFUSED, ENOTFOUND) in err.cause. */
const causeOf = (err) => (err && err.cause && (err.cause.code || err.cause.message)) || null;

module.exports = {
  key: "msg91",
  label: "MSG91 (SMS, Flow API)",
  channels: ["sms"],
  configFields: [
    { key: "sender_id", label: "Sender ID (DLT header, e.g. ABCDEF)", required: true },
    { key: "short_url", label: "Shorten links (0 or 1)", placeholder: "0", required: false },
    { key: "var_style", label: "Variable names (positional or named)", placeholder: "positional", required: false },
    { key: "base_url", label: "API base (leave blank for MSG91)", placeholder: DEFAULT_BASE, required: false },
  ],
  secretLabel: "MSG91 authkey",

  /**
   * @param to          recipient phone (any format)
   * @param template    notif_templates row: provider_template_id = MSG91 flow id,
   *                    provider_phone_id = sender header for this template
   * @param positional  values in variable_map order (var1..varN)
   * @param vars        the named variables (for var_style "named")
   */
  async send({ to, template, positional = [], vars = {}, config = {}, credential, from }) {
    if (!credential) { const e = new Error("MSG91 authkey is not set"); e.retryable = false; throw e; }
    const mobile = mobileOf(to);
    if (!mobile) { const e = new Error(`"${to}" is not an Indian mobile number MSG91 can send to`); e.retryable = false; throw e; }
    const templateId = template && template.provider_template_id;
    if (!templateId) {
      const e = new Error("This SMS template has no MSG91 DLT template id: set it in the template editor (DLT template id)");
      e.retryable = false; throw e;
    }
    const sender = (template && template.provider_phone_id) || config.sender_id || from || null;
    if (!sender) { const e = new Error("No sender header (DLT sender id) set for MSG91"); e.retryable = false; throw e; }

    const recipient = { mobiles: mobile };
    (positional || []).forEach((v, i) => { recipient[`var${i + 1}`] = String(v == null ? "" : v); });
    if (String(config.var_style || "").toLowerCase() === "named") {
      let order = [];
      try { order = JSON.parse(template.variable_map || "[]"); } catch { order = []; }
      order.forEach((name, i) => { recipient[name] = recipient[`var${i + 1}`]; });
      for (const [k, v] of Object.entries(vars || {})) if (!(k in recipient) && v != null && typeof v !== "object") recipient[k] = String(v);
    }
    const body = {
      template_id: String(templateId),
      short_url: String(config.short_url || "0") === "1" ? "1" : "0",
      sender: String(sender),
      recipients: [recipient],
    };

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    let res, text;
    try {
      res = await fetch(`${baseOf(config)}/api/v5/flow`, {
        method: "POST",
        headers: { authkey: credential, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      text = await res.text();
    } catch (err) {
      const cause = causeOf(err);
      const e = new Error(err.name === "AbortError" ? "MSG91 did not respond in time" : `Cannot reach MSG91: ${err.message}${cause ? ` (${cause})` : ""}`);
      e.retryable = true;
      throw e;
    } finally { clearTimeout(timer); }

    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* plain text */ }
    // MSG91 answers 200 with {type:"success", message:"<request id>"} or
    // {type:"error", message:"..."}; a 4xx is a configuration problem.
    if (res.ok && json && String(json.type).toLowerCase() === "success") {
      return { message_id: json.message ? String(json.message) : (json.request_id ? String(json.request_id) : null), status: "sent", raw: json };
    }
    const detail = (json && (json.message || json.msg)) || (text ? String(text).slice(0, 200) : `HTTP ${res.status}`);
    const e = new Error(`MSG91 refused the SMS: ${detail}`);
    e.statusCode = res.status;
    e.retryable = res.status >= 500 || res.status === 429;
    throw e;
  },

  // Delivery reports arrive by MSG91 webhook, not by polling.
  async status() { return null; },

  /**
   * No request is made: a check that calls the provider would need a real
   * key and could cost money. It reports what is configured and says plainly
   * that nothing was verified (ok: null, not a green tick).
   */
  async check({ config = {}, credential }) {
    if (!credential) return { ok: false, detail: "No MSG91 authkey set" };
    if (!config.sender_id) return { ok: false, detail: "No sender ID (DLT header) set" };
    return {
      ok: null,
      detail: `Configured, not verified: POST ${baseOf(config)}/api/v5/flow as ${config.sender_id}. The first real send proves it.`,
    };
  },
};

module.exports.DEFAULT_BASE = DEFAULT_BASE;
module.exports.mobileOf = mobileOf;
