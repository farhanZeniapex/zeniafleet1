"use strict";
/**
 * PUBLIC website widget, /widget/v1.
 *
 *   GET /widget/v1/enquiry.js?key=zf_pk_...
 *
 * A tenant pastes two lines on their own website:
 *   <div id="zf-enquiry"></div>
 *   <script src="https://<api>/widget/v1/enquiry.js?key=zf_pk_..." async></script>
 * and gets an accessible enquiry form that posts to /intake/v1/inquiry with the
 * key. The key is public (it sits in page source); what protects it is the
 * Origin check: only the website addresses saved on the key may use it, and
 * the browser, not the page, sets Origin.
 *
 * helpers (used by routes/intake.js and index.js):
 *   keyOf(req)            THE place a request's site key is read from
 *   checkKey(key, origin) -> { ok, reason?, key?, tenant? }
 *   countUse(keyRow)
 *   siteKeyCors           CORS for keyed requests: allow only the key's origins
 *   apiBase(req)          where the widget posts: PUBLIC_API_URL only
 *
 * The widget's API address comes from PUBLIC_API_URL and never from the Host
 * header (a forged Host must not decide where a cached script sends enquiries).
 * In production without PUBLIC_API_URL the script refuses to render and says
 * why in the browser console. Locally it falls back to this request's host.
 */
const router = require("express").Router();
const { models } = require("../db");

const KEY_RE = /^zf_pk_[0-9a-f]{24}$/;
const jparse = (v) => { if (Array.isArray(v)) return v; try { return JSON.parse(v || "[]"); } catch { return []; } };

/**
 * The site key a request names: X-Site-Key header, then ?site_key= or ?key=,
 * then site_key in the body. Used by both the CORS check (which runs before
 * the body is parsed, so it sees the header and URL) and the intake handler,
 * so the two can never pick different keys from the same request.
 */
function keyOf(req) {
  const h = req.headers ? req.headers["x-site-key"] : null;
  const q = req.query || {};
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const k = h || q.site_key || q.key || b.site_key;
  return k ? String(Array.isArray(k) ? k[0] : k).trim() : null;
}

/** PUBLIC_API_URL as "scheme://host[/path]" with no trailing slash, or null. */
function publicApiUrl() {
  const raw = String(process.env.PUBLIC_API_URL || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch { return null; }
}

/** Where the widget posts. null = refuse (production with PUBLIC_API_URL unset). */
function apiBase(req) {
  const pub = publicApiUrl();
  if (pub) return pub;
  if (process.env.NODE_ENV === "production") return null;
  return `${req.protocol}://${req.get("host")}`.replace(/\/+$/, "");   // local development only
}

async function findKey(key) {
  if (typeof key !== "string" || !KEY_RE.test(key)) return null;
  return models.tenant_site_keys.findOne({ where: { public_key: key } });
}

function originAllowed(row, origin) {
  if (!row || !origin) return false;
  return jparse(row.allowed_origins).includes(String(origin));
}

async function checkKey(key, origin) {
  const row = await findKey(String(key || "").trim());
  if (!row) return { ok: false, reason: "unknown key" };
  if (Number(row.active) !== 1) return { ok: false, reason: `key ${row.id} switched off` };
  if (!origin) return { ok: false, reason: `key ${row.id}: request has no Origin header` };
  if (!originAllowed(row, origin)) return { ok: false, reason: `key ${row.id}: origin ${origin} is not on its list` };
  const tenant = await models.tenants.findByPk(row.tenant_id);
  if (!tenant || Number(tenant.status) !== 1) return { ok: false, reason: `key ${row.id}: tenant missing or inactive` };
  return { ok: true, key: row, tenant };
}

async function countUse(row) {
  try {
    await models.tenant_site_keys.increment("uses", { by: 1, where: { id: row.id } });
    await models.tenant_site_keys.update({ last_used_at: new Date() }, { where: { id: row.id } });
  } catch (e) { console.error("[site-key] could not count a use:", e.message); }
}

/**
 * Mounted on /intake/v1 and /widget/v1 BEFORE the app-wide cors(). A request
 * naming a key (X-Site-Key header or ?site_key= / ?key=) gets CORS headers only
 * for that key's own origins, and the app-wide policy is skipped for it. A
 * request with no key falls through to the app-wide policy, unchanged.
 * Preflights cannot carry header values, so a browser caller names the key in
 * the URL (?site_key=), which is what the widget does.
 */
async function siteKeyCors(req, res, next) {
  const key = keyOf(req);
  if (!key) return next();
  req._siteKeyCors = true;
  try {
    const row = await findKey(String(key));
    const origin = req.headers.origin;
    const allowed = row && Number(row.active) === 1 && originAllowed(row, origin);
    res.setHeader("Vary", "Origin");
    if (allowed) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Site-Key");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") return res.status(allowed ? 204 : 403).end();
    return next();
  } catch (e) { return next(e); }
}

// ── the widget script ───────────────────────────────────────────────────────
// Self-contained, no dependencies, scoped CSS, labelled fields, a live region
// for the result. Values the server injects are JSON-encoded.
function widgetSource({ key, apiBase, tenantName }) {
  return `/* ZeniaFleets enquiry form */
(function () {
  "use strict";
  var KEY = ${JSON.stringify(key)};
  var API = ${JSON.stringify(apiBase)};
  var BUSINESS = ${JSON.stringify(tenantName || "")};

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    for (var k in attrs || {}) n.setAttribute(k, attrs[k]);
    if (text) n.textContent = text;
    return n;
  }
  function field(id, label, type, required, extra) {
    var wrap = el("div", { "class": "zf-f" });
    wrap.appendChild(el("label", { "for": id }, label + (required ? " *" : "")));
    var input = type === "textarea" ? el("textarea", { id: id, name: id, rows: "3" }) : el("input", { id: id, name: id, type: type });
    if (required) { input.required = true; input.setAttribute("aria-required", "true"); }
    for (var k in extra || {}) input.setAttribute(k, extra[k]);
    wrap.appendChild(input);
    return wrap;
  }
  function mount() {
    var host = document.getElementById("zf-enquiry");
    if (!host) return;
    var css = ".zf-form{font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#191922;max-width:520px}"
      + ".zf-form h3{margin:0 0 12px;font-size:18px}.zf-f{margin:0 0 12px;display:flex;flex-direction:column}"
      + ".zf-f label{font-weight:600;margin-bottom:4px}.zf-f input,.zf-f textarea{font:inherit;padding:10px 12px;border:1px solid #c9c5bf;border-radius:8px;background:#fff;color:#191922}"
      + ".zf-f input:focus,.zf-f textarea:focus{outline:2px solid #F94F10;outline-offset:1px}"
      + ".zf-row{display:flex;gap:12px;flex-wrap:wrap}.zf-row .zf-f{flex:1 1 180px}"
      + ".zf-form button{font:inherit;font-weight:600;padding:11px 18px;border:0;border-radius:8px;background:#F94F10;color:#fff;cursor:pointer}"
      + ".zf-form button[disabled]{opacity:.6;cursor:wait}.zf-msg{margin-top:10px}.zf-msg.zf-err{color:#b42318}";
    var style = el("style"); style.textContent = css; host.appendChild(style);
    var form = el("form", { "class": "zf-form", novalidate: "novalidate", "aria-label": "Enquiry form" });
    form.appendChild(el("h3", {}, BUSINESS ? "Enquire with " + BUSINESS : "Send an enquiry"));
    form.appendChild(field("zf-name", "Your name", "text", true, { autocomplete: "name", maxlength: "160" }));
    form.appendChild(field("zf-phone", "Mobile number", "tel", true, { autocomplete: "tel", inputmode: "tel", maxlength: "20" }));
    form.appendChild(field("zf-city", "Pickup city", "text", false, { autocomplete: "address-level2", maxlength: "120" }));
    var row = el("div", { "class": "zf-row" });
    row.appendChild(field("zf-from", "From date", "date", false));
    row.appendChild(field("zf-to", "To date", "date", false));
    form.appendChild(row);
    form.appendChild(field("zf-msg", "Message", "textarea", false, { maxlength: "400" }));
    var btn = el("button", { type: "submit" }, "Send enquiry");
    form.appendChild(btn);
    var status = el("p", { "class": "zf-msg", role: "status", "aria-live": "polite" });
    form.appendChild(status);
    host.appendChild(form);

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var v = function (id) { return (document.getElementById(id).value || "").trim(); };
      status.className = "zf-msg"; status.textContent = "";
      if (!v("zf-name") || !v("zf-phone")) {
        status.className = "zf-msg zf-err";
        status.textContent = "Please enter your name and mobile number.";
        (v("zf-name") ? document.getElementById("zf-phone") : document.getElementById("zf-name")).focus();
        return;
      }
      var body = { site_key: KEY, name: v("zf-name"), phone: v("zf-phone"), city: v("zf-city"),
        pickup_location: v("zf-city"), message: v("zf-msg"), source: "website" };
      if (v("zf-from")) body.pickup_at = v("zf-from") + "T09:00:00+05:30";
      if (v("zf-to")) body.return_at = v("zf-to") + "T18:00:00+05:30";
      btn.disabled = true; btn.textContent = "Sending...";
      fetch(API + "/intake/v1/inquiry?site_key=" + encodeURIComponent(KEY), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
      }).then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
        .then(function (j) {
          if (j && j.ok) { form.reset(); status.textContent = j.message || "Thank you. We will call you shortly."; }
          else { status.className = "zf-msg zf-err"; status.textContent = (j && j.message) || "Could not send your enquiry. Please call us."; }
        })
        .catch(function () { status.className = "zf-msg zf-err"; status.textContent = "Could not send your enquiry. Please check your connection and try again."; })
        .then(function () { btn.disabled = false; btn.textContent = "Send enquiry"; });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
`;
}

router.get("/enquiry.js", async (req, res) => {
  res.type("application/javascript");
  const base = apiBase(req);
  if (!base) {
    console.error("[widget] PUBLIC_API_URL is not set: the enquiry form is switched off until it is");
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).send(`console.warn("ZeniaFleets enquiry form is not available yet: the server address is not configured. Please contact ZeniaFleets support.");`);
  }
  try {
    const row = await findKey(String(req.query.key || ""));
    if (!row || Number(row.active) !== 1) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(404).send(`console.warn("ZeniaFleets enquiry form: this website key is not active. Ask ZeniaFleets for a new embed code.");`);
    }
    const tenant = await models.tenants.findByPk(row.tenant_id, { attributes: ["id", "name", "status"] });
    if (!tenant || Number(tenant.status) !== 1) return res.status(404).send(`console.warn("ZeniaFleets enquiry form: this business is not active.");`);
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.send(widgetSource({ key: row.public_key, apiBase: base, tenantName: tenant.name }));
  } catch (e) {
    return res.status(500).send(`console.warn("ZeniaFleets enquiry form could not load.");`);
  }
});

module.exports = router;
module.exports.helpers = { checkKey, countUse, siteKeyCors, findKey, originAllowed, keyOf, apiBase, publicApiUrl, KEY_RE };
