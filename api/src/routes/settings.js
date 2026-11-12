"use strict";
/**
 * Tenant white-label + integration settings: /admin/v1/settings. Mounted after
 * the admin auth middleware, so req.admin and req.tenantId are set. This is the
 * SaaS control panel: an operator brands the app as their own, plugs in their
 * own Google Maps key, and binds their domains. SMS / email / WhatsApp providers
 * are managed in the Notification Center (/notify) and only summarised here.
 */
const router = require("express").Router();
const { models } = require("../db");
const cfg = require("../services/tenant-config");
const secretbox = require("../services/secretbox");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
const actor = (req) => req.admin?.email || String(req.admin?.id || "");
const audit = require("../services/audit");

// QA-2026-11 P1-13: every successful settings change (branding, domains, keys,
// company details, sign-in unlocks, payments) lands in the audit trail. Values
// that look like secrets are redacted by services/audit; long blobs (a logo's
// base64) are summarised by length rather than stored.
router.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") return next();
  const body = {};
  for (const [k, v] of Object.entries(req.body || {})) {
    body[k] = typeof v === "string" && v.length > 300 ? `[${v.length} chars]` : v;
  }
  res.on("finish", () => {
    if (res.statusCode >= 400) return;
    const path = req.path.replace(/^\/+/, "").replace(/\/+/g, ".") || "root";
    audit.log(req, { action: `settings.${req.method.toLowerCase()}.${path}`.slice(0, 80), entity_type: "settings", entity_id: path.slice(0, 64), after: body });
  });
  next();
});

router.get("/branding", async (req, res) => {
  try {
    const r = await cfg.row(req.tenantId);
    const b = await cfg.publicBranding(req.tenantId);
    ok(res, {
      branding: {
        product_name: r?.product_name || "",
        primary_color: r?.primary_color || "#F94F10",
        accent_color: r?.accent_color || "",
        login_tagline: r?.login_tagline || "",
        powered_by: r ? !!r.powered_by : true,
        support_email: r?.support_email || "",
        support_phone: r?.support_phone || "",
        logo: b.logo,
        theme: cfg.themeOf(r),
      },
    });
  } catch (e) { fail(res, 500, e.message); }
});

router.put("/branding", async (req, res) => {
  try {
    const b = req.body || {};
    const fields = {};
    for (const k of ["product_name", "primary_color", "accent_color", "login_tagline", "support_email", "support_phone"]) {
      if (k in b) fields[k] = b[k];
    }
    if ("powered_by" in b) fields.powered_by = b.powered_by ? 1 : 0;
    if ("primary_color" in b && b.primary_color && !cfg.HEX_RE.test(String(b.primary_color))) return fail(res, 400, "Primary colour must be a hex code like #F94F10.");
    // the palette (Settings > Theme): every colour must be #RRGGBB; null resets to the ZeniaFleets default
    let theme;
    if ("theme" in b) {
      const t = cfg.cleanTheme(b.theme);
      if (t && t.error) return fail(res, 400, t.error);
      theme = t;
      if (t?.primary) fields.primary_color = t.primary;
      if (t === null) fields.primary_color = "#F94F10";
    }
    let r = await cfg.upsert(req.tenantId, fields, actor(req));
    // extra.theme is set inside MySQL (JSON_SET on the one key), never by writing
    // the whole extra column back: a Getting started or brand save at the same
    // moment keeps its keys, and this save keeps the theme
    if (theme !== undefined) r = await cfg.patchExtra(req.tenantId, { theme }, actor(req));
    ok(res, { branding: { ...r.toJSON(), theme: cfg.themeOf(r) } });
  } catch (e) { fail(res, 500, e.message); }
});

router.post("/logo", async (req, res) => {
  try {
    if (!req.body?.image) return fail(res, 400, "image is required");
    const path = cfg.saveOperatorLogo(req.tenantId, req.body.image);
    await cfg.upsert(req.tenantId, { logo_path: path }, actor(req));
    const b = await cfg.publicBranding(req.tenantId);
    ok(res, { logo: b.logo });
  } catch (e) { fail(res, 400, e.message); }
});

router.delete("/logo", async (req, res) => {
  try {
    await cfg.upsert(req.tenantId, { logo_path: null }, actor(req));
    ok(res, {});
  } catch (e) { fail(res, 500, e.message); }
});

// ---- sign-in security: the login log, who is locked, and unlock ----------
// GET needs core.roles and POST needs a database-checked admin (ROUTE_MAP /settings).
const loginGuard = require("../services/login-guard");
router.get("/security/logins", async (req, res) => {
  try {
    const limit = Math.min(300, Math.max(10, Number(req.query.limit) || 100));
    const rows = await models.admin_login_attempts.findAll({ where: { tenant_id: req.tenantId }, order: [["id", "DESC"]], limit });
    const { fails, locked } = await loginGuard.lockedEmails(req.tenantId);
    ok(res, {
      attempts: rows.map((r) => ({ id: r.id, email: r.email, ip: r.ip, ok: !!r.ok, reason: r.reason, door: r.door, at: r.created_at, ua: r.user_agent })),
      locked, fails_by: fails, window_min: loginGuard.LOGIN_WINDOW_MS / 60000, max_fails: loginGuard.LOGIN_MAX_FAILS,
    });
  } catch (e) { fail(res, 500, e.message); }
});
router.post("/security/unlock", async (req, res) => {
  try {
    const email = loginGuard.emailKey((req.body || {}).email);
    if (!email) return fail(res, 400, "email is required");
    // only an account that belongs to this company
    const u = await models.admin_users.findOne({ where: { tenant_id: req.tenantId, email } });
    if (!u) return fail(res, 404, "No such account in this company");
    await loginGuard.log(email, req, { ok: false, reason: "unlocked", tenantId: req.tenantId });
    ok(res, { email, unlocked: true, by: actor(req) });
  } catch (e) { fail(res, 500, e.message); }
});

router.get("/integrations", async (req, res) => {
  try {
    const r = await cfg.row(req.tenantId);
    const providers = await models.notif_providers.findAll({ where: { tenant_id: req.tenantId }, attributes: ["channel", "driver", "mode", "status"] });
    ok(res, {
      maps: { mode: r?.maps_mode || "shared", key_masked: r?.maps_key_enc ? secretbox.mask(r.maps_key_enc) : null },
      providers, // read-only summary; manage in Notification Center
    });
  } catch (e) { fail(res, 500, e.message); }
});

router.put("/integrations", async (req, res) => {
  try {
    const b = req.body || {};
    const fields = {};
    if (b.maps_mode) fields.maps_mode = b.maps_mode === "custom" ? "custom" : "shared";
    if ("maps_key" in b) fields.maps_key_enc = b.maps_key ? secretbox.encrypt(b.maps_key) : null;
    const r = await cfg.upsert(req.tenantId, fields, actor(req));
    ok(res, { maps: { mode: r.maps_mode, key_masked: r.maps_key_enc ? secretbox.mask(r.maps_key_enc) : null } });
  } catch (e) { fail(res, 500, e.message); }
});

// ---- payments: each company's own Razorpay keys ---------------------------
// A company's website checkout, payment confirmation, webhook and refunds use
// the keys entered here (services/payment-settings). Keys are checked against
// Razorpay before they are saved and are write-only: the screen learns the
// public Key Id and the secret's last 4 characters, never the secret.
const paymentSettings = require("../services/payment-settings");
const { isWebsiteTenant } = require("../services/website-tenant");
const API_BASE = String(process.env.PUBLIC_API_URL || "https://api.pulpitcabs.com").replace(/\/+$/, "");

/** Payment keys are an admin act, not an operator act (same rule as the Notification Center). */
async function isAdmin(req) {
  if (["platform_admin", "org_owner", "org_admin"].includes(req.admin?.role)) return true;
  const user = await models.admin_users.findByPk(req.admin?.id, { attributes: ["role_key"] });
  if (!user?.role_key) return false;
  const role = await models.roles.findOne({ where: { tenant_id: req.tenantId, key: user.role_key, status: 1 } });
  return !!role?.is_admin;
}

/** Where Razorpay calls this company: the website company keeps its original address. */
async function webhookUrl(req) {
  if (isWebsiteTenant(req.tenantId)) return `${API_BASE}/website/razorpay_webhook`;
  const slug = req.tenant?.slug
    || (await models.tenants.findByPk(req.tenantId, { attributes: ["slug"] }).catch(() => null))?.slug;
  return slug ? `${API_BASE}/website/razorpay_webhook/${slug}` : null;
}

async function paymentsView(req) {
  return {
    applies: true,
    provider: "razorpay",
    website_company: isWebsiteTenant(req.tenantId),
    ...(await paymentSettings.gatewayStatus(req.tenantId)),
    webhook_url: await webhookUrl(req),
    webhook_event: "payment.captured",
    can_edit: await isAdmin(req),
  };
}

const adminOnly = (fn) => async (req, res) => {
  try {
    if (!(await isAdmin(req))) return fail(res, 403, "Only an admin can change payment keys");
    await fn(req, res);
  } catch (e) { fail(res, 500, e.message); }
};

router.get("/payments", async (req, res) => {
  try { ok(res, await paymentsView(req)); } catch (e) { fail(res, 500, e.message); }
});

router.put("/payments/keys", adminOnly(async (req, res) => {
  const out = await paymentSettings.saveKeys(req.tenantId, { keyId: req.body?.key_id, keySecret: req.body?.key_secret }, actor(req));
  if (!out.ok) return fail(res, 400, out.message);
  ok(res, { message: out.message, ...(await paymentsView(req)) });
}));

router.post("/payments/test", adminOnly(async (req, res) => {
  const out = await paymentSettings.testCurrent(req.tenantId, actor(req));
  ok(res, { test: out, ...(await paymentsView(req)) });
}));

router.delete("/payments/keys", adminOnly(async (req, res) => {
  await paymentSettings.removeKeys(req.tenantId, actor(req));
  ok(res, await paymentsView(req));
}));

router.put("/payments/webhook-secret", adminOnly(async (req, res) => {
  const secret = String(req.body?.secret ?? "").trim();
  if (secret && (secret.length < 8 || secret.length > 200)) return fail(res, 400, "The secret should be 8 to 200 characters, exactly as entered in Razorpay");
  await paymentSettings.setWebhookSecret(req.tenantId, secret, actor(req));
  ok(res, await paymentsView(req));
}));

router.get("/domains", async (req, res) => {
  try {
    const r = await cfg.row(req.tenantId);
    ok(res, { primary_domain: r?.primary_domain || "", domains: r?.domains || [] });
  } catch (e) { fail(res, 500, e.message); }
});

// A hostname picks the tenant whose branding and login a visitor sees, so one
// tenant must never be able to bind a host another tenant (or the platform)
// already serves. Ownership proof by DNS TXT record is the next step.
const RESERVED_HOST = /(^|\.)zeniafleets\.com$|(^|\.)zeniapex\.com$/;
const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const cleanHost = (d) => String(d || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");

router.put("/domains", async (req, res) => {
  try {
    const b = req.body || {};
    const fields = {};
    if ("primary_domain" in b) fields.primary_domain = cleanHost(b.primary_domain) || null;
    if ("domains" in b) fields.domains = Array.isArray(b.domains) ? [...new Set(b.domains.map(cleanHost).filter(Boolean))] : [];

    const wanted = [fields.primary_domain, ...(fields.domains || [])].filter(Boolean);
    for (const h of wanted) {
      if (!HOST_RE.test(h)) return fail(res, 400, `"${h}" is not a valid domain name. Enter it like portal.yourcompany.com.`);
      if (RESERVED_HOST.test(h)) return fail(res, 400, `${h} belongs to the ZeniaFleets platform and cannot be bound to a tenant.`);
      const owner = await cfg.tenantByHost(h);
      if (owner && Number(owner) !== Number(req.tenantId)) {
        return fail(res, 409, `${h} is already connected to another account. Contact support if this domain is yours.`);
      }
    }
    const r = await cfg.upsert(req.tenantId, fields, actor(req));
    ok(res, { primary_domain: r.primary_domain, domains: r.domains || [] });
  } catch (e) { fail(res, 500, e.message); }
});

// ---- Getting started: one setup guide for the whole console --------------
// GET is open to every signed-in user (the shell asks it whether to show the
// menu item); the step list itself goes to admins only. Hiding the guide and
// marking the welcome tour seen are admin writes. ROUTE_MAP rule
// /settings/onboarding: GET "@open", anything else "@admin".
const gettingStarted = require("../services/getting-started");
const { callerIsAdmin } = require("../services/access");
const { requireTenant } = require("../services/require-tenant");
const ADMIN_ONLY = "Only your company's admin can change Getting started.";

router.get("/onboarding", async (req, res) => {
  try {
    if (!requireTenant(req, res)) return;
    const [r, admin] = await Promise.all([cfg.row(req.tenantId), callerIsAdmin(req)]);
    const ob = cfg.onboardingOf(r);
    const dismissed = !!ob.dismissed_at;
    // the shell asks this on every console load: a complete or hidden company is
    // answered from a ten minute cache; the Getting started page sends ?fresh=1
    const fresh = String(req.query.fresh || "") === "1";
    const s = await gettingStarted.cachedStatus(req.tenantId, { admin: req.admin, fresh, dismissed });
    const open = !s.complete && !dismissed;
    const seen = ob.walkthrough_seen_by.includes(Number(req.admin?.id));
    ok(res, {
      done: s.done, total: s.total, required_done: s.required_done, required_total: s.required_total,
      dismissed, complete: s.complete, cached: !!s.cached,
      dismissed_at: ob.dismissed_at, dismissed_by: ob.dismissed_by,
      can_manage: admin,
      // the sidebar item: admins only, and only while setup is open
      show_menu: admin && open,
      // the welcome tour: a company admin (not ZeniaFleets staff) of a new company, once
      show_walkthrough: admin && open && s.fresh && !seen && req.admin?.role !== "platform_admin",
      walkthrough_seen: seen,
      workspaces: s.workspaces,
      unavailable: s.unavailable,
      company: admin ? s.company : { name: s.company.name },
      links: admin ? s.links : {},
      groups: admin ? s.groups : [],
    });
  } catch (e) { fail(res, 500, e.message); }
});

router.post("/onboarding/dismiss", async (req, res) => {
  try {
    if (!requireTenant(req, res)) return;
    if (!(await callerIsAdmin(req))) return fail(res, 403, ADMIN_ONLY);
    const ob = await cfg.saveOnboarding(req.tenantId, {
      dismissed_at: new Date().toISOString(),
      dismissed_by: req.admin?.name || actor(req),
    }, actor(req));
    gettingStarted.invalidate(req.tenantId);
    ok(res, { dismissed: true, dismissed_at: ob.dismissed_at, dismissed_by: ob.dismissed_by });
  } catch (e) { fail(res, 500, e.message); }
});

router.post("/onboarding/restore", async (req, res) => {
  try {
    if (!requireTenant(req, res)) return;
    if (!(await callerIsAdmin(req))) return fail(res, 403, ADMIN_ONLY);
    await cfg.saveOnboarding(req.tenantId, { dismissed_at: null, dismissed_by: null }, actor(req));
    gettingStarted.invalidate(req.tenantId);
    ok(res, { dismissed: false });
  } catch (e) { fail(res, 500, e.message); }
});

router.post("/onboarding/walkthrough", async (req, res) => {
  try {
    if (!requireTenant(req, res)) return;
    if (!(await callerIsAdmin(req))) return fail(res, 403, ADMIN_ONLY);
    const id = Number(req.admin?.id);
    if (!Number.isInteger(id) || id <= 0) return fail(res, 400, "No user on this sign-in");
    // appended inside MySQL, so two admins closing the tour together are both kept
    await cfg.markWalkthroughSeen(req.tenantId, id, actor(req));
    gettingStarted.invalidate(req.tenantId);
    ok(res, { walkthrough_seen: true });
  } catch (e) { fail(res, 500, e.message); }
});

// ---- Company details: the tenant's own legal identity ---------------------
// The legal name, registered address, GSTIN, PAN, bank account and contacts
// on the tenants row. letterhead.js, invoice-doc.js, the gov logbook print and
// the bank-statement import all READ these fields, so what is saved here is
// what prints on the company's tax documents. GET is open to every signed-in
// user (the console shows the values read-only); PATCH is for a DB-checked
// admin. ROUTE_MAP rule /settings/company: GET "@open", anything else "@admin".
// Every changed field is written to billing_audit (scope "account"), with the
// bank account number masked to its last 4 digits.
const S = require("../services/subscription");

// field -> { label, max, kind }   kind decides the clean-up and the check
const COMPANY_FIELDS = {
  legal_name: { label: "Legal name", max: 160 },
  address_line1: { label: "Address line 1", max: 160 },
  address_line2: { label: "Address line 2", max: 160 },
  city: { label: "City", max: 80 },
  state: { label: "State", max: 60 },
  state_code: { label: "GST state code", max: 4, kind: "state_code" },
  pincode: { label: "Pincode", max: 12, kind: "pincode" },
  gstin: { label: "GSTIN", max: 20, kind: "gstin" },
  pan: { label: "PAN", max: 12, kind: "pan" },
  bank_name: { label: "Bank name", max: 120 },
  bank_account_name: { label: "Account holder", max: 160 },
  bank_account_no: { label: "Bank account number", max: 32, kind: "account" },
  bank_branch: { label: "Bank branch", max: 120 },
  bank_ifsc: { label: "IFSC", max: 16, kind: "ifsc" },
  billing_phone: { label: "Billing phone", max: 24, kind: "phone" },
  billing_email: { label: "Billing email", max: 120, kind: "email" },
  support_email: { label: "Support email", max: 160, kind: "email" },
  support_phone: { label: "Support phone", max: 32, kind: "phone" },
};
const COMPANY_KEYS = Object.keys(COMPANY_FIELDS);

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Last 4 digits only: the full account number never goes into a log. */
const maskAccount = (v) => { const s = String(v == null ? "" : v).trim(); return s ? `****${s.slice(-4)}` : ""; };

/** A 10-digit Indian number; "+91 98765 43210" and "09876543210" are accepted and normalised. */
function cleanPhone(raw) {
  let d = String(raw || "").replace(/\D+/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
}

// Fields that are digits anyway, so a JSON number is accepted for them. The
// account number is not among them: a number would lose its leading zeros.
const NUMERIC_KINDS = new Set(["pincode", "state_code", "phone"]);

/**
 * Clean one field and say what is wrong with it, or nothing.
 * -> { value } or { error }
 */
function cleanField(key, raw) {
  const spec = COMPANY_FIELDS[key];
  // text only: an object or array would be saved and printed as "[object Object]" or "a,b"
  if (raw != null && typeof raw !== "string" && !(typeof raw === "number" && Number.isFinite(raw) && NUMERIC_KINDS.has(spec.kind))) {
    return { error: `${spec.label} must be text.` };
  }
  let v = raw == null ? "" : String(raw).trim();
  if (!v) return { value: null }; // every identity field may be cleared
  switch (spec.kind) {
    case "gstin":
      v = v.toUpperCase().replace(/\s+/g, "");
      if (!GSTIN_RE.test(v)) return { error: "GSTIN must be 15 characters, like 24AAAAA0000A1Z5." };
      break;
    case "pan":
      v = v.toUpperCase().replace(/\s+/g, "");
      if (!PAN_RE.test(v)) return { error: "PAN must be 10 characters, like AAAAA0000A." };
      break;
    case "ifsc":
      v = v.toUpperCase().replace(/\s+/g, "");
      if (!IFSC_RE.test(v)) return { error: "IFSC must be 11 characters, like ICIC0000165." };
      break;
    case "account":
      v = v.replace(/[\s-]+/g, "");
      if (!/^[0-9]{9,18}$/.test(v)) return { error: "Bank account number must be 9 to 18 digits." };
      break;
    case "pincode":
      if (!/^[0-9]{6}$/.test(v)) return { error: "Pincode must be 6 digits." };
      break;
    case "state_code":
      if (!/^[0-9]{2}$/.test(v)) return { error: "GST state code must be 2 digits." };
      break;
    case "phone":
      v = cleanPhone(v);
      if (!/^[6-9][0-9]{9}$/.test(v)) return { error: `${spec.label} must be 10 digits, starting 6 to 9.` };
      break;
    case "email":
      v = v.toLowerCase();
      if (!EMAIL_RE.test(v)) return { error: `${spec.label} must look like name@company.com.` };
      break;
    default:
      break;
  }
  if (v.length > spec.max) return { error: `${spec.label} is too long (${spec.max} characters at most).` };
  return { value: v };
}

/** The identity fields of a tenants row, in the shape the console edits. */
function companyOut(t) {
  const out = { name: t.name, slug: t.slug };
  for (const k of COMPANY_KEYS) out[k] = t[k] == null ? "" : String(t[k]);
  return out;
}

// A non-admin reads the company read-only and does not need the full bank
// account number or PAN: both show their last 4 characters only. The GSTIN
// stays in full (it prints on every invoice the client already holds).
const MASKED_FOR_STAFF = ["bank_account_no", "pan"];
const maskTail = (v) => { const s = String(v == null ? "" : v).trim(); return s ? "*".repeat(Math.max(4, s.length - 4)) + s.slice(-4) : ""; };

router.get("/company", async (req, res) => {
  try {
    if (!requireTenant(req, res)) return;
    const [t, admin] = await Promise.all([models.tenants.findByPk(req.tenantId), callerIsAdmin(req)]);
    if (!t) return fail(res, 404, "Company not found");
    const company = companyOut(t);
    if (!admin) for (const k of MASKED_FOR_STAFF) company[k] = maskTail(company[k]);
    ok(res, {
      company,
      can_edit: admin,
      masked: admin ? [] : MASKED_FOR_STAFF,
      // where these details print, so the screen can say so
      prints_on: ["invoices", "duty slips", "logbooks", "bank statements"],
    });
  } catch (e) { fail(res, 500, e.message); }
});

router.patch("/company", async (req, res) => {
  try {
    if (!requireTenant(req, res)) return;
    if (!(await callerIsAdmin(req))) return fail(res, 403, "Only an admin can change company details.");
    const t = await models.tenants.findByPk(req.tenantId);
    if (!t) return fail(res, 404, "Company not found");

    // only the allowed fields; anything else in the body is ignored
    const b = req.body || {};
    const patch = {};
    for (const k of COMPANY_KEYS) {
      if (!(k in b)) continue;
      const r = cleanField(k, b[k]);
      if (r.error) return res.status(400).json({ ok: false, field: k, message: r.error });
      patch[k] = r.value;
    }
    if (!Object.keys(patch).length) return fail(res, 400, "Nothing to change.");

    // cross-field checks against what the row will hold after the save
    const next = (k) => (k in patch ? patch[k] : (t[k] == null ? null : String(t[k])));
    const gstin = next("gstin");
    const pan = next("pan");
    if (gstin && pan && gstin.slice(2, 12) !== pan) {
      return res.status(400).json({ ok: false, field: "pan" in patch ? "pan" : "gstin", message: `GSTIN and PAN do not match: characters 3 to 12 of the GSTIN (${gstin.slice(2, 12)}) must be the PAN.` });
    }
    // the GST state code is the first two characters of the GSTIN, by definition
    if (gstin) patch.state_code = gstin.slice(0, 2);

    const changed = COMPANY_KEYS.filter((k) => k in patch && String(patch[k] ?? "") !== String(t[k] ?? ""));
    if (changed.length) {
      const before = {};
      const upd = { updated_at: new Date() };
      for (const k of changed) { before[k] = t[k]; upd[k] = patch[k]; }
      await t.update(upd);
      // one audit row per changed field; the account number is masked
      const shown = (k, v) => (k === "bank_account_no" ? maskAccount(v) : String(v == null ? "" : v).slice(0, 255));
      for (const k of changed) {
        await S.audit({
          tenant_id: t.id, tenant_name: t.name, scope: "account", entity: t.slug || null,
          field: k, old_value: shown(k, before[k]), new_value: shown(k, patch[k]),
          changed_by: actor(req), reason: null,
        });
      }
      // the Getting started "company" and "GSTIN" steps read these fields
      gettingStarted.invalidate(t.id);
    }
    ok(res, { company: companyOut(t), changed, can_edit: true, masked: [] });
  } catch (e) { fail(res, 500, e.message); }
});

module.exports = router;
