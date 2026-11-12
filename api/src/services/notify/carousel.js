"use strict";
/**
 * WhatsApp carousel: the one message type ZeniaChat's plain /messages refuses.
 * It has its own endpoint (POST /messages/cab-carousel) and its own shape
 * (bodyParams + per-card { imageLink, price, buttonSuffix }).
 *
 * This module is the single place that
 *   1. reads the admin-managed config from notif_carousels,
 *   2. knows the built-in default so the site keeps working before anyone opens
 *      the editor (the row wins once it exists), and
 *   3. actually sends.
 *
 * Both the website search flow (routes/website.js) and the admin test-send
 * (routes/notify.js) call sendCarousel(), so there is exactly one carousel
 * contract and one credential/sender path.
 */
const { models } = require("../../db");
const providers = require("./index");   // providerFor
const secretbox = require("./secretbox");
const { isWebsiteTenant } = require("../website-tenant");

// The website tenant's built-in cab carousel (its approved Meta template, its
// card images and its vehicle ids). Used verbatim for that company until a
// notif_carousels row exists, then the row wins. Card order is fixed at Meta
// template approval. No other company ever gets it: see defaultConfigFor.
const DEFAULT_CONFIG = {
  ckey: "cab_search",
  name: "Cab search carousel",
  template_name: "pulpit_cab_carousel_v2",
  language: "en",
  phone_number_id: null,
  fire_on_search: 1,
  status: 1,
  // Catalogue event keys that also fire this carousel (empty = search-only).
  trigger_events: [],
  // body params are runtime values (name, promo, pickup, drop, date, time);
  // these labels only document the order for the editor.
  body_labels: ["name", "promo", "pickup", "drop", "date", "time"],
  cards: [
    { key: "hatchback", label: "Hatchback", vehicle_id: 49, keyword: "hatch", image_link: "https://rider.pulpitcabs.com/assets/cabs/hatchback.png" },
    { key: "sedan", label: "Sedan", vehicle_id: 50, keyword: "sedan", image_link: "https://rider.pulpitcabs.com/assets/cabs/sedan.png" },
    { key: "suv", label: "SUV", vehicle_id: 51, keyword: "suv", image_link: "https://rider.pulpitcabs.com/assets/cabs/suv.png" },
  ],
};

// What any other company starts from: switched off, with no template, no
// sender and no cards, until it saves its own approved template and images.
const EMPTY_CONFIG = Object.freeze({
  ckey: "cab_search",
  name: "Cab search carousel",
  template_name: "",
  language: "en",
  phone_number_id: null,
  fire_on_search: 0,
  status: 0,
  trigger_events: [],
  // the generic order of the runtime body params; documents the editor only
  body_labels: [...DEFAULT_CONFIG.body_labels],
  cards: [],
});

/** The built-in carousel for this company: the website tenant's own, else an empty, disabled one. */
function defaultConfigFor(tenantId) {
  return isWebsiteTenant(tenantId) ? DEFAULT_CONFIG : EMPTY_CONFIG;
}

const jparse = (s, fb) => { try { const v = JSON.parse(s); return v ?? fb; } catch { return fb; } };
const inr = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** ZeniaChat wants 91XXXXXXXXXX; the storefront sends 10 bare digits. */
function waId(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  return d.length === 10 ? "91" + d : d;
}

/**
 * The admin-managed config for a carousel key, or this company's built-in
 * default. The company must be named: a call without one gets the empty,
 * disabled config and so can never send from another company's WhatsApp.
 */
async function loadConfig(tenantId, ckey = "cab_search") {
  if (!tenantId) return { ...EMPTY_CONFIG, source: "none" };
  const D = defaultConfigFor(tenantId);
  let row = null;
  try {
    row = models.notif_carousels
      ? await models.notif_carousels.findOne({ where: { tenant_id: tenantId, ckey } })
      : null;
  } catch (_) { row = null; }
  if (!row) return { ...D, source: "default" };
  return {
    id: row.id,
    ckey: row.ckey,
    name: row.name || D.name,
    template_name: row.template_name || D.template_name,
    language: row.language || "en",
    phone_number_id: row.phone_number_id || null,
    fire_on_search: row.fire_on_search != null ? row.fire_on_search : 1,
    status: row.status,
    trigger_events: jparse(row.trigger_events, []),
    body_labels: jparse(row.body_labels, D.body_labels),
    cards: jparse(row.cards, D.cards),
    source: "db",
  };
}

// A carousel bound to a catalogue event has no priced search behind it, so each
// card shows a STATIC caption (e.g. "From ₹1,499" or an offer line) set in the
// editor. This maps the config cards to send-shape cards for a bound dispatch.
function staticCards(cfg) {
  return (cfg.cards || []).map((spec) => ({
    imageLink: spec.image_link,
    price: String(spec.caption == null ? "" : spec.caption),
    buttonSuffix: `?vehicle_id=${spec.vehicle_id || ""}`,
  }));
}

// The phone a customer-facing carousel should reach, pulled from the event vars
// the producer published. Ops/internal events simply won't carry one → no send.
function phoneFromVars(vars = {}) {
  return vars.customer_phone || vars.rider_phone || vars.phone || vars.mobile
    || vars.customer_mobile || vars.phone_number || null;
}

/**
 * Map the priced fare cards of ONE search onto the configured carousel cards,
 * honouring the config's order/image and matching each by vehicle_id then name.
 * @returns [{ imageLink, price, buttonSuffix }]
 */
function cabCardsFromFare(fareCards, cfg, ctx = {}) {
  const list = Array.isArray(fareCards) ? fareCards : [];
  const specs = (cfg && cfg.cards) || DEFAULT_CONFIG.cards;
  return specs.map((spec) => {
    const c =
      list.find((x) => Number(x.vehicle_id) === Number(spec.vehicle_id)) ||
      list.find((x) => String(x.name || "").toLowerCase().includes(String(spec.keyword || "").toLowerCase())) ||
      null;
    const price = c ? inr(c.total != null ? c.total : c.grand_total) : "-";
    const p = new URLSearchParams();
    p.set("vehicle_id", String(spec.vehicle_id));
    if (ctx.promo) p.set("promo", ctx.promo);
    if (ctx.token) p.set("token", ctx.token);
    return { imageLink: spec.image_link, price, buttonSuffix: "?" + p.toString() };
  });
}

/**
 * Send a carousel through the tenant's LIVE WhatsApp (ZeniaChat) provider.
 * Never throws: carousel is always best-effort at the call sites (a fare quote
 * must never fail because a carousel did). Returns a small result object the
 * admin test-send surfaces and the website flow ignores.
 *
 * @param cards  [{ imageLink, price, buttonSuffix }] already resolved for THIS send
 */
async function sendCarousel({ tenantId, to, config, bodyParams = [], cards = [] }) {
  // No company named, no send: never fall back to another company's WhatsApp.
  if (!tenantId) return { ok: false, skipped: "no_tenant" };
  const dest = waId(to);
  if (dest.length < 11) return { ok: false, skipped: "invalid_number" };
  if (require("./recipients").isDemoPhone(dest)) return { ok: false, skipped: "demo_number" };
  const cfg = config || (await loadConfig(tenantId));
  if (cfg.status === 0) return { ok: false, skipped: "disabled" };
  if (!cfg.template_name) return { ok: false, skipped: "no_template" };
  if (!Array.isArray(cards) || cards.length === 0) return { ok: false, skipped: "no_cards" };

  const provider = await providers.providerFor(tenantId, "whatsapp");
  if (!provider) return { ok: false, skipped: "no_provider" };
  if (provider.mode !== "live") return { ok: false, skipped: "dry_run" };
  const cred = secretbox.credentialFor(provider);
  if (cred && cred.source === "blocked") return { ok: false, skipped: "credential_blocked", error: cred.reason };
  if (!cred || !cred.value) return { ok: false, skipped: "no_credential" };

  let pcfg = {};
  try { pcfg = JSON.parse(provider.config || "{}"); } catch { pcfg = {}; }
  const rawBase = String(pcfg.base_url || require("./drivers/zeniachat").CAROUSEL_BASE).replace(/\/+$/, "");
  const base = rawBase.endsWith("/api/v1") ? rawBase : `${rawBase}/api/v1`;

  // Meta rejects a template send when ANY variable is empty/whitespace
  // (#131008 "Required parameter is missing"). An enquiry can arrive without a
  // time (or even a city), so never pass a blank: fall back to a dash.
  const nz = (s) => { const v = String(s == null ? "" : s).trim(); return v === "" ? "-" : v; };
  const payload = {
    to: dest,
    phoneNumberId: cfg.phone_number_id || pcfg.phone_number_id || undefined,
    templateName: cfg.template_name,
    language: cfg.language || "en",
    bodyParams: (bodyParams || []).map(nz),
    cards: (cards || []).map((c) => ({ ...c, price: nz(c.price) })),
  };

  try {
    const res = await fetch(`${base}/messages/cab-carousel`, {
      method: "POST",
      headers: { "x-api-key": cred.value, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      return { ok: false, status: res.status, error: t.slice(0, 300) };
    }
    const data = await res.json().catch(() => ({}));
    return { ok: true, status: res.status, id: data.wamid || data.id || null };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/**
 * Fire every carousel BOUND to this catalogue event (its trigger_events contains
 * eventKey), to the customer phone the event published. Best-effort and fully
 * guarded: a carousel must never affect the notification, or the business
 * action, that emitted the event. Called at the tail of notify.emit().
 */
async function dispatchForEvent(eventKey, { tenantId, vars = {} } = {}) {
  try {
    if (!tenantId) return { sent: 0, skipped: "no_tenant" };
    if (!models.notif_carousels) return { sent: 0 };
    const to = phoneFromVars(vars);
    if (!to) return { sent: 0, skipped: "no_phone" };
    const rows = await models.notif_carousels.findAll({ where: { tenant_id: tenantId, status: 1 } });
    let sent = 0;
    for (const row of rows) {
      const events = jparse(row.trigger_events, []);
      if (!Array.isArray(events) || !events.includes(eventKey)) continue;
      const cfg = await loadConfig(tenantId, row.ckey);
      const cards = staticCards(cfg);
      if (!cards.length) continue;
      // body params in the template's order, filled from the event vars by the
      // configured label names; an unmapped label sends empty, never a guess.
      const bodyParams = (cfg.body_labels || []).map((lbl) => {
        const v = vars[lbl] != null ? vars[lbl]
          : vars[`customer_${lbl}`] != null ? vars[`customer_${lbl}`] : "";
        return String(v == null ? "" : v);
      });
      const r = await sendCarousel({ tenantId, to, config: cfg, bodyParams, cards });
      if (r.ok) sent++;
    }
    return { sent };
  } catch (e) {
    return { sent: 0, error: String((e && e.message) || e) };
  }
}

module.exports = {
  DEFAULT_CONFIG, EMPTY_CONFIG, defaultConfigFor, loadConfig, cabCardsFromFare, staticCards,
  sendCarousel, dispatchForEvent, phoneFromVars, waId, inr,
};
