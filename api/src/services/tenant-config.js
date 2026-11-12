"use strict";
/**
 * Per-tenant SaaS configuration resolver. Reads tenant_settings and answers the
 * three questions the rest of the platform asks:
 *   · what does this tenant's app look like (branding)?
 *   · which Google Maps key do we use for this tenant?
 *   · which tenant owns this request's hostname (domain binding)?
 *
 * SMS / email / WhatsApp remain in notif_providers (already per-tenant).
 */
const { models } = require("../db");
const secretbox = require("./secretbox");
const branding = require("./branding");
const links = require("./tenant-links");

const OPERATOR_LOGO_CID = 0; // reuse branding.saveLogo with a sentinel "customer" for the operator logo

async function row(tenantId) {
  if (!tenantId) return null;
  return models.tenant_settings.findOne({ where: { tenant_id: tenantId } });
}

/* ---- theme palette (Settings > Theme) --------------------------------------
   Stored in tenant_settings.extra.theme so no schema change is needed. Keys
   match admin/src/theme/brand.js THEME_FIELDS; anything else is dropped. */
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const THEME_KEYS = ["primary", "secondary", "canvas", "surface", "band", "border", "text", "success", "warning", "danger", "info"];
const SIDEBARS = ["light", "dark", "tint"];

/** Validate a theme from the editor. Returns a clean object, null (reset), or { error }. */
function cleanTheme(t) {
  if (t === null || t === undefined || t === "" || t === "default") return null;
  if (typeof t !== "object" || Array.isArray(t)) return { error: "Theme must be an object of colours." };
  const out = {};
  for (const k of THEME_KEYS) {
    if (t[k] === undefined || t[k] === null || t[k] === "") continue;
    const v = String(t[k]).trim();
    const h = v.startsWith("#") ? v : "#" + v;
    if (!HEX_RE.test(h)) return { error: `${k} must be a hex code like #F94F10 (got "${v}").` };
    out[k] = h.toUpperCase();
  }
  if (t.sidebar !== undefined) {
    if (!SIDEBARS.includes(t.sidebar)) return { error: "Sidebar style must be light, dark or tint." };
    out.sidebar = t.sidebar;
  }
  return out;
}

/** The saved theme for a settings row (falls back to the legacy single primary colour). */
function themeOf(r) {
  const t = extraOf(r).theme;
  if (t && typeof t === "object" && !Array.isArray(t)) return t;
  return r?.primary_color && r.primary_color.toUpperCase() !== "#F94F10" ? { primary: r.primary_color.toUpperCase() } : null;
}

/* ---- brand of the address (sign-in pages, client portal) -------------------
   Public keys kept in tenant_settings.extra, no migration needed:
     extra.brand = { brand_name, short_name, console_label, console_title,
                     logo_url, login_theme: { primary, accent, ... } }
     extra.links = { website, privacy, terms, support }   (tenant-links.js reads
                     console, slip and website from the same object)
   A flat key (extra.brand_name) is read too, so either shape works. Nothing
   here is secret: these are the words, colours and links a visitor sees. */
const PLATFORM = {
  brand_name: "ZeniaFleets",
  short_name: "ZeniaFleets",
  console_label: "ZeniaFleets Console",
  website: "https://www.zeniafleets.com",
};
// Colours the sign-in page reads. Only #RRGGBB values pass.
const LOGIN_THEME_KEYS = ["primary", "accent", "deep", "link", "ink", "muted", "body", "line", "tint", "tint_mid", "soft", "soft_hover", "hub_sub"];

function extraOf(r) {
  let e = r?.extra;
  if (typeof e === "string") { try { e = JSON.parse(e); } catch { e = null; } }
  return e && typeof e === "object" && !Array.isArray(e) ? e : {};
}
function objOf(v) { return v && typeof v === "object" && !Array.isArray(v) ? v : {}; }
const text = (v, max = 80) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s.slice(0, max) : null;
};

function cleanLoginTheme(t) {
  const src = objOf(t);
  const out = {};
  for (const k of LOGIN_THEME_KEYS) {
    const v = typeof src[k] === "string" ? src[k].trim() : "";
    if (HEX_RE.test(v)) out[k] = v.toUpperCase();
  }
  return out.primary ? out : null;
}

/** A logo file the browser can load: a same-site path like /brand/x.png or an https URL. */
function cleanLogoUrl(v) {
  const s = text(v, 300);
  if (!s) return null;
  if (/^\/[A-Za-z0-9._\-/]+\.(png|jpe?g|webp|svg)$/i.test(s) && !s.includes("..")) return s;
  return links.httpsUrl(s);
}

/** Support link: an https page or a mailto, else a mailto built from the support email. */
function supportLink(raw, email) {
  const s = text(raw, 300);
  if (s && /^mailto:[^\s<>"']+$/i.test(s)) return s;
  const u = s ? links.httpsUrl(s) : null;
  if (u) return u;
  return email ? `mailto:${email}` : null;
}

/** Public, unauthenticated-safe branding for a login screen or app shell. */
async function publicBranding(tenantId) {
  const r = await row(tenantId);
  const t = tenantId ? await models.tenants.findByPk(tenantId).catch(() => null) : null;
  const known = !!t;
  const extra = extraOf(r);
  const brand = objOf(extra.brand);
  const pick = (k, max) => text(brand[k], max) || text(extra[k], max);
  const lnk = objOf(extra.links);
  const support_email = r?.support_email || t?.support_email || null;
  const console_label = pick("console_label") || PLATFORM.console_label;
  return {
    product_name: r?.product_name || t?.name || "ZeniaFleets",
    logo: r?.logo_path ? branding.logoDataUri(r.logo_path) : null,
    primary_color: r?.primary_color || "#F94F10",
    accent_color: r?.accent_color || null,
    theme: themeOf(r),
    tagline: r?.login_tagline || null,
    powered_by: r ? !!r.powered_by : true,
    support_email,
    support_phone: r?.support_phone || t?.support_phone || null,
    // the brand of the address; is_tenant is false when the host or id maps to no company (ZeniaFleets itself)
    tenant_id: known ? Number(t.id) : null,
    is_tenant: known,
    brand_name: pick("brand_name") || t?.name || PLATFORM.brand_name,
    short_name: pick("short_name", 40) || t?.name || PLATFORM.short_name,
    console_label,
    console_title: pick("console_title") || console_label,
    // a static logo file (logo stays the uploaded logo as a data URI, as before)
    logo_url: cleanLogoUrl(brand.logo_url || extra.logo_url),
    login_theme: cleanLoginTheme(brand.login_theme || extra.login_theme),
    links: {
      website: known ? await links.websiteUrl(tenantId).catch(() => null) : PLATFORM.website,
      privacy: links.httpsUrl(lnk.privacy),
      terms: links.httpsUrl(lnk.terms),
      support: supportLink(lnk.support, support_email),
    },
  };
}

/**
 * The company that runs a client portal account, as its corporate clients see
 * it: the name in "Powered by ...", its logo and its contact. Same public data
 * as publicBranding, trimmed to what the portal shows.
 */
async function operatorBrand(tenantId) {
  if (!tenantId) return null;
  const b = await publicBranding(tenantId);
  if (!b.is_tenant) return null;
  return {
    name: b.short_name,
    brand_name: b.brand_name,
    logo: b.logo || b.logo_url || null,
    website: b.links.website,
    support_email: b.support_email,
    support_phone: b.support_phone,
  };
}

/** The Google Maps key for a tenant: their own when configured, else the shared platform key. */
async function mapsKey(tenantId) {
  const r = await row(tenantId);
  if (r && r.maps_mode === "custom" && r.maps_key_enc) {
    const k = secretbox.decrypt(r.maps_key_enc);
    if (k) return k;
  }
  return process.env.GOOGLE_MAPS_KEY || null;
}

/** Resolve which tenant a request hostname belongs to (custom-domain binding). */
async function tenantByHost(host) {
  if (!host) return null;
  const h = String(host).split(":")[0].trim().toLowerCase();
  if (!h) return null;
  const primary = await models.tenant_settings.findOne({ where: { primary_domain: h } });
  if (primary) return primary.tenant_id;
  const all = await models.tenant_settings.findAll({ attributes: ["tenant_id", "domains"] });
  for (const s of all) {
    let d = s.domains;
    if (typeof d === "string") { try { d = JSON.parse(d); } catch { d = null; } }
    const list = Array.isArray(d) ? d.map((x) => String(x).trim().toLowerCase()) : [];
    if (list.includes(h)) return s.tenant_id;
  }
  return null;
}

async function upsert(tenantId, fields, actor) {
  const [r] = await models.tenant_settings.findOrCreate({ where: { tenant_id: tenantId }, defaults: { tenant_id: tenantId } });
  Object.assign(r, fields, { updated_by: actor || r.updated_by, updated_at: new Date() });
  await r.save();
  return r;
}

/* ---- writes into extra ------------------------------------------------------
   extra is one JSON column shared by the theme, the brand, the links and the
   Getting started state. Reading it, changing one key in Node and writing the
   whole column back lets two admins' saves drop each other's keys (a theme save
   and a "hide Getting started" in the same second). So every write below is ONE
   UPDATE in which MySQL itself sets the key inside the stored JSON (JSON_SET,
   JSON_MERGE_PATCH, JSON_ARRAY_APPEND); the other keys are never read into
   Node and never written back. tenant_settings.extra is a JSON column
   (models/tenant_settings.js), so these functions work on it directly. */
const EXTRA_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const asJson = (v) => JSON.stringify(v === undefined ? null : v);

/** The row for a tenant, created when missing, so an UPDATE on it always has a target. */
async function ensureRow(tenantId) {
  const [r] = await models.tenant_settings.findOrCreate({ where: { tenant_id: tenantId }, defaults: { tenant_id: tenantId } });
  return r;
}

/**
 * Set top-level keys of extra atomically: { theme: {...}, brand: {...} }.
 * Each key is replaced as a whole (null stores JSON null, which readers treat
 * as unset); every key not named is left exactly as it is. Returns the fresh row.
 */
async function patchExtra(tenantId, patch, actor) {
  const r = await ensureRow(tenantId);
  const keys = Object.keys(patch || {});
  if (!keys.length) return r;
  const parts = [];
  const args = [];
  for (const k of keys) {
    if (!EXTRA_KEY_RE.test(k)) throw new Error(`extra key "${k}" is not allowed`);
    parts.push(`'$.${k}', CAST(? AS JSON)`);
    args.push(asJson(patch[k]));
  }
  await models.tenant_settings.sequelize.query(
    `UPDATE tenant_settings
        SET extra = JSON_SET(COALESCE(extra, JSON_OBJECT()), ${parts.join(", ")}),
            updated_by = ?, updated_at = NOW()
      WHERE tenant_id = ?`,
    { replacements: [...args, actor || r.updated_by || null, tenantId] },
  );
  return row(tenantId);
}

/** Save the operator logo, returning the stored relative path. */
function saveOperatorLogo(tenantId, image) {
  return branding.saveLogo(tenantId, OPERATOR_LOGO_CID, image);
}

/* ---- Getting started (the console's setup guide) ---------------------------
   Kept in tenant_settings.extra.onboarding, no migration needed:
     { dismissed_at, dismissed_by, walkthrough_seen_by: [admin user ids] }
   dismissed_at set means the company's admin hid Getting started from the
   menu. walkthrough_seen_by lists the users who have seen the welcome tour. */
function onboardingOf(r) {
  const o = objOf(extraOf(r).onboarding);
  const seen = Array.isArray(o.walkthrough_seen_by)
    ? [...new Set(o.walkthrough_seen_by.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];
  return { dismissed_at: o.dismissed_at || null, dismissed_by: o.dismissed_by || null, walkthrough_seen_by: seen };
}

/**
 * Merge a patch into extra.onboarding in one UPDATE (JSON_MERGE_PATCH inside
 * MySQL), so every other key of extra, and every onboarding key not in the
 * patch, stays as it is however many admins save at once. A null value in the
 * patch removes that key (RFC 7396), which is how restore clears dismissed_at.
 */
async function saveOnboarding(tenantId, patch, actor) {
  const r = await ensureRow(tenantId);
  const clean = {};
  for (const [k, v] of Object.entries(objOf(patch))) {
    if (!EXTRA_KEY_RE.test(k)) throw new Error(`onboarding key "${k}" is not allowed`);
    clean[k] = v === undefined ? null : v;
  }
  if (Object.keys(clean).length) {
    await models.tenant_settings.sequelize.query(
      `UPDATE tenant_settings
          SET extra = JSON_SET(COALESCE(extra, JSON_OBJECT()), '$.onboarding',
                JSON_MERGE_PATCH(
                  CASE WHEN JSON_TYPE(JSON_EXTRACT(COALESCE(extra, JSON_OBJECT()), '$.onboarding')) = 'OBJECT'
                       THEN JSON_EXTRACT(extra, '$.onboarding') ELSE JSON_OBJECT() END,
                  CAST(? AS JSON))),
              updated_by = ?, updated_at = NOW()
        WHERE tenant_id = ?`,
      { replacements: [asJson(clean), actor || r.updated_by || null, tenantId] },
    );
  }
  return onboardingOf(await row(tenantId));
}

/**
 * Add one user to extra.onboarding.walkthrough_seen_by in one UPDATE
 * (JSON_ARRAY_APPEND inside MySQL), so two admins closing the tour in the same
 * second both stay remembered. Already listed: nothing changes. The list is
 * read de-duplicated by onboardingOf; past 500 entries the oldest are dropped.
 */
async function markWalkthroughSeen(tenantId, userId, actor) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) throw new Error("walkthrough: a user id is required");
  const r = await ensureRow(tenantId);
  await models.tenant_settings.sequelize.query(
    `UPDATE tenant_settings
        SET extra = JSON_SET(COALESCE(extra, JSON_OBJECT()), '$.onboarding',
              JSON_SET(
                CASE WHEN JSON_TYPE(JSON_EXTRACT(COALESCE(extra, JSON_OBJECT()), '$.onboarding')) = 'OBJECT'
                     THEN JSON_EXTRACT(extra, '$.onboarding') ELSE JSON_OBJECT() END,
                '$.walkthrough_seen_by',
                JSON_ARRAY_APPEND(
                  CASE WHEN JSON_TYPE(JSON_EXTRACT(COALESCE(extra, JSON_OBJECT()), '$.onboarding.walkthrough_seen_by')) = 'ARRAY'
                       THEN JSON_EXTRACT(extra, '$.onboarding.walkthrough_seen_by') ELSE JSON_ARRAY() END,
                  '$', CAST(? AS JSON)))),
            updated_by = ?, updated_at = NOW()
      WHERE tenant_id = ?
        AND NOT COALESCE(JSON_CONTAINS(JSON_EXTRACT(extra, '$.onboarding.walkthrough_seen_by'), CAST(? AS JSON), '$'), 0)`,
    { replacements: [String(id), actor || r.updated_by || null, tenantId, String(id)] },
  );
  const ob = onboardingOf(await row(tenantId));
  // a long-lived company keeps the most recent 500 users (rare: trims only past the cap)
  if (ob.walkthrough_seen_by.length > 500) return saveOnboarding(tenantId, { walkthrough_seen_by: ob.walkthrough_seen_by.slice(-500) }, actor);
  return ob;
}

module.exports = { row, publicBranding, operatorBrand, mapsKey, tenantByHost, upsert, patchExtra, extraOf, saveOperatorLogo, secretbox, cleanTheme, themeOf, cleanLoginTheme, HEX_RE, LOGIN_THEME_KEYS, onboardingOf, saveOnboarding, markWalkthroughSeen };
