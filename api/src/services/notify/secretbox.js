"use strict";
/**
 * Sealed provider credentials.
 *
 * A WhatsApp API key pasted into the console has to live somewhere, and a plain
 * column is the wrong somewhere: every future SELECT *, every backup, every
 * screen-share of a DB client leaks it. So it is sealed with AES-256-GCM and the
 * API refuses to return it: a UI only ever learns `secret_set: true`.
 *
 * The sealing key is NOTIFY_SECRET_KEY when set, otherwise it is derived from
 * JWT_SECRET. That derivation is deliberate and worth stating plainly: rotating
 * JWT_SECRET makes previously sealed credentials unreadable, and the provider
 * has to be re-authorised. That is the safe direction to fail in.
 *
 * QA-2026-11, operations note: set NOTIFY_SECRET_KEY in every server's env.
 * To adopt it without re-entering any key, give it the CURRENT JWT_SECRET
 * value once (the derivation below is unchanged, so every key sealed so far
 * keeps opening); after that JWT_SECRET can be rotated freely. Never change
 * NOTIFY_SECRET_KEY itself without re-entering the provider keys. The API
 * logs a warning at boot while it is unset (scheduler.js bootChecks).
 *
 * node:crypto only, no new dependency.
 */
const crypto = require("crypto");

const KEY_LEN = 32, IV_LEN = 12, SALT = "zenia-notify-secretbox-v1";

function key() {
  const material = process.env.NOTIFY_SECRET_KEY || process.env.JWT_SECRET || "";
  if (!material) {
    const e = new Error("Cannot seal provider credentials: set NOTIFY_SECRET_KEY (or JWT_SECRET) on the server");
    e.statusCode = 500;
    throw e;
  }
  return crypto.scryptSync(material, SALT, KEY_LEN);
}

/** → "v1.<iv>.<tag>.<ciphertext>", all base64url. */
function seal(plain) {
  if (plain == null || plain === "") return null;
  const iv = crypto.randomBytes(IV_LEN);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

function open(sealed) {
  if (!sealed) return null;
  const [v, iv, tag, data] = String(sealed).split(".");
  if (v !== "v1" || !iv || !tag || !data) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    // Wrong key or tampered ciphertext. Returning null (rather than throwing)
    // lets the caller report "credential unreadable, re-enter it", which is the
    // actionable message; the stack trace helps nobody.
    return null;
  }
}

/**
 * Server (environment) credentials: who may use them, and where they may go.
 *
 * process.env holds the platform's own messaging keys next to JWT_SECRET, the
 * database password, Razorpay and AWS keys. A provider row may name an
 * environment variable (`secret_env`) instead of a pasted key, and the tenant
 * also controls where the driver sends that key (base_url, host). So an env
 * credential is handed to a driver only when ALL of these hold:
 *
 *   1. the name is the ONE variable that driver uses (exact match, below);
 *      webhook signing secrets and every other variable are never readable;
 *   2. the tenant is platform owned: listed in PLATFORM_ENV_CRED_TENANTS
 *      (comma list, default "1", which is Pulpit);
 *   3. the destination is the platform's own endpoint: ZeniaChat at its
 *      built-in address or ZENIACHAT_URL, SMTP at SMTP_HOST, 2Factor at its
 *      built-in API base.
 *
 * Anything else resolves to { value: null, source: "blocked" }. Every other
 * tenant pastes its own key, which is sealed above.
 */
const PLATFORM_ENV = {
  zeniachat: {
    env: "ZENIACHAT_API_KEY", label: "ZeniaChat API key", endpoint: "ZeniaChat address",
    destinationOk: (cfg) => zeniachatIsPlatform(cfg.base_url),
  },
  smtp: {
    env: "SMTP_PASSWORD", label: "SMTP password", endpoint: "mail server (SMTP_HOST)",
    destinationOk: (cfg) => smtpIsPlatform(cfg.host),
  },
  twofactor: {
    env: "TWOFACTOR_API_KEY", label: "2Factor API key", endpoint: "2Factor API address",
    destinationOk: (cfg) => twofactorIsPlatform(cfg.base_url),
  },
};

/**
 * "scheme://host[:port]/path" lowercased, no trailing slash and no trailing
 * /api/v1 (the ZeniaChat driver adds that itself). "" for blank, null for
 * anything that is not a plain http(s) address, so it never matches.
 */
function normBase(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (!s) return "";
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password || u.search || u.hash) return null;
  const path = u.pathname.replace(/\/+$/, "").replace(/\/api\/v1$/i, "");
  return `${u.protocol}//${u.host}${path}`.toLowerCase();
}

function zeniachatIsPlatform(baseUrl) {
  const mine = normBase(baseUrl);
  if (mine === "") return true;                 // blank = the driver's built-in address
  if (!mine) return false;
  const zc = require("./drivers/zeniachat");
  const platform = [zc.DEFAULT_BASE, zc.CAROUSEL_BASE, process.env.ZENIACHAT_URL]
    .map(normBase).filter(Boolean);
  return platform.includes(mine);
}

const normHost = (h) => String(h == null ? "" : h).trim().toLowerCase().replace(/\.$/, "");
function smtpIsPlatform(host) {
  const mine = normHost(host);
  // No host means no destination at all: the SMTP driver refuses to send.
  if (!mine) return true;
  const platform = normHost(process.env.SMTP_HOST);
  return !!platform && mine === platform;
}

function twofactorIsPlatform(baseUrl) {
  const mine = normBase(baseUrl);
  if (mine === "") return true;                 // blank = the driver's built-in API base
  return !!mine && mine === normBase(require("./drivers/twofactor").DEFAULT_BASE);
}

/** Tenant ids allowed to use server credentials. Read on every call (cheap). */
function platformEnvTenants() {
  // The .env loader keeps quotes, so PLATFORM_ENV_CRED_TENANTS="1" arrives as
  // the text "1" with its quotes: strip them, or Pulpit would lose its keys.
  const raw = process.env.PLATFORM_ENV_CRED_TENANTS;
  const clean = raw == null ? "" : String(raw).replace(/["'\s]/g, "");
  const src = clean === "" ? "1" : clean;
  return new Set(src.split(",").filter((x) => /^\d+$/.test(x)).map(Number));
}
const isPlatformEnvTenant = (tenantId) =>
  tenantId != null && /^\d+$/.test(String(tenantId)) && platformEnvTenants().has(Number(tenantId));

const configOf = (provider) => {
  const c = provider && provider.config;
  if (c && typeof c === "object") return c;
  try { const v = JSON.parse(c || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
};

/**
 * Is `name` a server credential name at all? With a driver: is it THE name
 * that driver may use. Shape only; envCredential() makes the full decision.
 */
function allowedSecretEnv(name, driver) {
  if (typeof name !== "string") return false;
  if (driver !== undefined) return !!PLATFORM_ENV[driver] && PLATFORM_ENV[driver].env === name;
  return Object.values(PLATFORM_ENV).some((r) => r.env === name);
}

/**
 * The full decision for a provider's secret_env, without reading the value
 * and without touching a sealed key. → { allowed, name, reason }
 * `reason` is a plain sentence a tenant admin can act on.
 */
function envCredential(provider) {
  const name = provider && provider.secret_env ? String(provider.secret_env).trim() : "";
  if (!name) return { allowed: false, name: null, reason: null };
  const rule = PLATFORM_ENV[provider.driver];
  const label = rule ? rule.label : "provider key";
  const paste = `Paste your own ${label} in Notification Center > Providers instead.`;
  if (!rule || rule.env !== name) {
    return { allowed: false, name, reason: `The ${name} environment variable cannot be used for this provider. ${paste}` };
  }
  if (!isPlatformEnvTenant(provider.tenant_id)) {
    return { allowed: false, name, reason: `This workspace cannot use the server's shared ${label}. ${paste}` };
  }
  if (!rule.destinationOk(configOf(provider))) {
    return { allowed: false, name, reason: `The server's shared ${label} can only be sent to the platform's own ${rule.endpoint}. Put the platform address back, or ${paste.charAt(0).toLowerCase()}${paste.slice(1)}` };
  }
  return { allowed: true, name, reason: null };
}

/**
 * The credential for a provider row: a sealed value if one was pasted, else
 * the named environment variable when envCredential() allows it. The pasted
 * value is checked first because it is the one a human most recently chose.
 * → { value, source: "stored"|"unreadable"|"env:NAME"|"missing"|"blocked", reason? }
 */
function credentialFor(provider) {
  if (provider.secret_enc) {
    const v = open(provider.secret_enc);
    if (v) return { value: v, source: "stored" };
    return { value: null, source: "unreadable" };
  }
  if (provider.secret_env) {
    const env = envCredential(provider);
    if (!env.allowed) return { value: null, source: "blocked", reason: env.reason };
    const v = process.env[env.name];
    return { value: v || null, source: v ? `env:${env.name}` : "missing" };
  }
  return { value: null, source: "missing" };
}

/** Never log a secret; log its shape. "zk_a1b2…8f9c" is enough to identify it. */
const fingerprint = (s) => (!s ? null : `${String(s).slice(0, 5)}…${String(s).slice(-4)}`);

module.exports = {
  seal, open, credentialFor, fingerprint, allowedSecretEnv, envCredential,
  isPlatformEnvTenant, platformEnvTenants, normBase, PLATFORM_ENV,
};
