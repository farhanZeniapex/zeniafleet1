"use strict";
/**
 * ZeniaChat: the WhatsApp driver.
 *
 * Zenia Fleets sends its WhatsApp through Zenia's own WhatsApp Cloud platform
 * rather than through Interakt or 11za. One API key, one workspace, one inbox
 * where a customer's reply lands next to the notification that prompted it.
 *
 * The contract (apps/api, `POST /api/v1/messages`):
 *
 *   headers  x-api-key: zk_…            → resolves the workspace, no separate header
 *            Idempotency-Key: <key>     → a retry cannot double-send
 *   body     { type: "template", to, templateId, variables[], headerLink? }
 *            { type: "text",     to, body }
 *
 * Three properties of that API shape the code here:
 *
 *  1. `variables` is POSITIONAL. That is exactly what notif_templates.variable_map
 *     exists for: named in the editor, numbered on the wire.
 *  2. Free text is refused outside the 24-hour service window, and ZeniaChat says
 *     so in words. That error is surfaced verbatim rather than retried, because
 *     retrying a closed window just fails again on a schedule.
 *  3. Only APPROVED templates send. A template bound to a draft is a configuration
 *     error, not a transient one, so it fails permanently instead of queueing.
 */
const crypto = require("crypto");

const DEFAULT_BASE = "http://65.2.146.64";   // the live ZeniaChat box
// The carousel endpoint's built-in base (services/notify/carousel.js). Kept
// here so the secretbox can treat both built-in addresses as the platform's
// own when it decides whether the server's ZeniaChat key may be sent there.
const CAROUSEL_BASE = "https://zeniaone.com";
const TIMEOUT_MS = 15_000;

/** Errors that will never succeed on retry. Retrying them is just noise. */
const PERMANENT = [
  /24h service window/i,
  /Only APPROVED templates/i,
  /Template not found/i,
  /Invalid API key/i,
  /API key expired/i,
  /Missing API scope/i,
  /Workspace (suspended|cancelled)/i,
  /needs \d+ variable/i,
];
const isPermanent = (msg) => PERMANENT.some((re) => re.test(String(msg || "")));

function baseOf(config) {
  const b = String(config.base_url || DEFAULT_BASE).replace(/\/+$/, "");
  return b.endsWith("/api/v1") ? b : `${b}/api/v1`;
}

async function call(cfg, apiKey, path, { method = "GET", body, idempotencyKey } = {}) {
  const url = `${baseOf(cfg)}${path}`;
  const headers = { "x-api-key": apiKey, accept: "application/json" };
  if (body) headers["content-type"] = "application/json";
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  let res, text;
  try {
    res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ac.signal });
    text = await res.text();
  } catch (err) {
    clearTimeout(timer);
    const e = new Error(
      err.name === "AbortError"
        ? `ZeniaChat did not respond within ${TIMEOUT_MS / 1000}s`
        : `Cannot reach ZeniaChat at ${baseOf(cfg)}: ${err.message}${err.cause && (err.cause.code || err.cause.message) ? ` (${err.cause.code || err.cause.message})` : ""}`
    );
    e.retryable = true;                       // a network blip IS worth retrying
    throw e;
  }
  clearTimeout(timer);

  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }

  if (!res.ok) {
    const msg = json?.message || json?.error || text?.slice(0, 300) || `HTTP ${res.status}`;
    const e = new Error(Array.isArray(msg) ? msg.join("; ") : String(msg));
    e.statusCode = res.status;
    // 5xx and 429 are worth another go; a 4xx means we asked for something wrong.
    e.retryable = (res.status >= 500 || res.status === 429) && !isPermanent(e.message);
    throw e;
  }
  return json;
}

module.exports = {
  key: "zeniachat",
  label: "ZeniaChat (Zenia WhatsApp Cloud)",
  channels: ["whatsapp"],
  /** Shown in the provider form so nobody has to read this file to configure it. */
  configFields: [
    { key: "base_url", label: "ZeniaChat URL", placeholder: DEFAULT_BASE, required: false },
    { key: "phone_number_id", label: "WABA phone (leave blank for the workspace default)", required: false },
  ],
  secretLabel: "ZeniaChat API key (zk_…)",

  /**
   * @param to          waId: digits only, e.g. 919876543210
   * @param template    the notif_templates row (may be null → free text)
   * @param positional  named vars already flattened to the template's order
   * @param dedupeKey   becomes the Idempotency-Key: a retry cannot double-send
   */
  async send({ to, body, template, positional, vars = {}, dedupeKey, config = {}, credential }) {
    if (!credential) {
      const e = new Error("No ZeniaChat API key configured for this workspace");
      e.retryable = false;
      throw e;
    }
    if (!to) {
      const e = new Error("No WhatsApp number for this recipient");
      e.retryable = false;
      throw e;
    }

    const payload = template?.provider_template_id
      ? {
          type: "template",
          to,
          templateId: template.provider_template_id,
          variables: positional || [],
          ...(template.header_media ? { headerLink: template.header_media } : {}),
        }
      // No bound provider template. Free text only works inside the customer's
      // 24-hour window; ZeniaChat enforces that and its refusal is passed
      // straight through, because "template not bound" is the real cause and
      // dressing it up as a send failure would send someone hunting the wrong bug.
      : { type: "text", to, body };

    // Sender number: a template may pin its own WABA number (e.g. driver
    // messages go from the partner number, customer messages from the rider
    // number), otherwise fall back to the provider's default.
    // QA-2026-11: template buttons (notif_templates.buttons, JSON
    // [{type, text, url, payload}]) were stored but never sent. A bound
    // template now carries them: URL buttons with their dynamic suffix
    // ({{vars}} rendered from the message), quick replies with their payload.
    // The first URL suffix also rides as buttonSuffix, the field ZeniaChat's
    // carousel endpoint already reads.
    if (payload.type === "template") {
      const buttons = templateButtons(template, vars);
      if (buttons.length) {
        payload.buttons = buttons;
        const firstUrl = buttons.find((b) => b.type === "url" && b.suffix);
        if (firstUrl) payload.buttonSuffix = firstUrl.suffix;
      }
    }

    const senderPhone = template?.provider_phone_id || config.phone_number_id;
    if (senderPhone) payload.phoneNumberId = senderPhone;

    const idem = dedupeKey
      ? crypto.createHash("sha256").update(`zenia-fleets:${dedupeKey}`).digest("hex").slice(0, 40)
      : undefined;

    const res = await call(config, credential, "/messages", { method: "POST", body: payload, idempotencyKey: idem });
    const wamid = res?.wamid || res?.waMessageId || res?.message?.waMessageId || res?.id || null;
    return { message_id: wamid, status: "sent", raw: res };
  },

  /** Delivery receipts. ZeniaChat keys them by wamid, the same id `send` returned. */
  async status({ messageId, config = {}, credential }) {
    if (!credential || !messageId) return null;
    const res = await call(config, credential, `/messages/${encodeURIComponent(messageId)}`);
    const raw = String(res?.status || res?.message?.status || "").toLowerCase();
    const map = { sent: "sent", delivered: "delivered", read: "read", failed: "failed" };
    return { status: map[raw] || null, provider_status: raw || null, raw: res };
  },

  /**
   * Connection check. Deliberately a TEMPLATES read, not a send: it proves the
   * key, the workspace and the scope without messaging a human being to find out.
   */
  async check({ config = {}, credential }) {
    if (!credential) return { ok: false, detail: "No API key set" };
    try {
      const res = await call(config, credential, "/templates?status=APPROVED");
      const list = Array.isArray(res) ? res : res?.templates || res?.data || [];
      return {
        ok: true,
        detail: `Connected · ${list.length} approved template${list.length === 1 ? "" : "s"} available`,
        templates: list.map((t) => ({
          id: t.id, name: t.name, language: t.language, category: t.category, status: t.status,
        })),
      };
    } catch (err) {
      return { ok: false, detail: err.message };
    }
  },

  /** Approved templates, for binding a Zenia Fleets template to a ZeniaChat one. */
  async templates({ config = {}, credential }) {
    if (!credential) return [];
    const res = await call(config, credential, "/templates?status=APPROVED");
    const list = Array.isArray(res) ? res : res?.templates || res?.data || [];
    return list.map((t) => ({
      id: t.id, name: t.name, language: t.language, category: t.category,
      status: t.status, components: t.components || null,
      // How many {{n}} the BODY expects. The bound Zenia Fleets template must
      // supply EXACTLY this many positional values or Meta refuses the send:
      // the one mismatch that dry-run can't catch but a real send does.
      param_count: paramCount(t.components),
      body_text: bodyText(t.components),
    }));
  },
};

/** QA-2026-11: notif_templates.buttons -> the template send's button list. */
function templateButtons(template, vars = {}) {
  let list = template && template.buttons;
  if (typeof list === "string") { try { list = JSON.parse(list); } catch { list = null; } }
  if (!Array.isArray(list)) return [];
  const fill = (s) => String(s == null ? "" : s).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k) => (vars[k] == null ? "" : String(vars[k])));
  return list.slice(0, 3).map((b, index) => {
    const type = String(b.type || (b.url ? "url" : "quick_reply")).toLowerCase();
    const out = { index, type, text: fill(b.text || "").slice(0, 25) };
    if (type === "url") {
      if (b.url) out.url = fill(b.url);
      // Meta URL buttons take only the dynamic tail after the approved base
      const suffix = b.suffix != null ? fill(b.suffix) : null;
      if (suffix) out.suffix = suffix;
    } else if (type === "phone_number" || type === "call") {
      out.type = "phone_number";
      if (b.phone) out.phone = fill(b.phone);
    } else {
      out.type = "quick_reply";
      out.payload = fill(b.payload || b.text || "").slice(0, 128);
    }
    return out;
  }).filter((b) => b.text || b.suffix || b.payload);
}

/** The highest {{n}} in the BODY component: Meta's parameter count. */
function paramCount(components) {
  const body = (components || []).find((c) => (c.type || "").toUpperCase() === "BODY");
  if (!body?.text) return 0;
  let max = 0;
  for (const m of String(body.text).matchAll(/\{\{\s*(\d+)\s*\}\}/g)) max = Math.max(max, Number(m[1]));
  return max;
}
function bodyText(components) {
  const body = (components || []).find((c) => (c.type || "").toUpperCase() === "BODY");
  return body?.text || null;
}

module.exports.paramCount = paramCount;
module.exports.templateButtons = templateButtons;
module.exports.DEFAULT_BASE = DEFAULT_BASE;
module.exports.CAROUSEL_BASE = CAROUSEL_BASE;
