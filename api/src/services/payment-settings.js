"use strict";
/**
 * Each company's own payment gateway (Razorpay): the keys its website checkout
 * charges with, and the webhook that confirms payments.
 *
 * A company enters its Key Id + Key Secret in the console (Settings › White-
 * label & SaaS › Payment gateway). They are checked against Razorpay before
 * they are saved, stored sealed in tenant_settings.extra (no schema change,
 * like the theme), and only the public Key Id and the secret's last 4
 * characters are ever shown again. From then on its checkout, payment
 * confirmation, webhook and refunds all use those keys, so handing the platform
 * to a new company needs no server change.
 *
 * The website company (Pulpit) was set up with keys in the server environment
 * before this existed; until it enters keys here, those keep being used, so
 * nothing changes for it. Any other company without keys has no online
 * payment and its checkout says "we will call you", as before.
 *
 * The webhook is the safety net for a customer who pays and then closes the
 * tab before the site can confirm: Razorpay calls the webhook and the booking
 * is created from that. Razorpay signs each call with a secret the owner
 * chooses in its dashboard, so the same secret is entered here.
 */
const cfg = require("./tenant-config");
const rzp = require("./razorpay");
const { isWebsiteTenant } = require("./website-tenant");

const GATEWAY_KEY = "payment_gateway";
const SECRET_KEY = "razorpay_webhook";
const OK_KEY = "razorpay_webhook_last_ok";
const BAD_KEY = "razorpay_webhook_last_bad";
const KEY_ID_RE = /^rzp_(live|test)_[A-Za-z0-9]{6,}$/;

const objOf = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const extraFor = async (tenantId) => cfg.extraOf(await cfg.row(tenantId));

/**
 * The keys a company's payments use: its own from the console, else (website
 * company only) the server's. null = no online payments for this company.
 */
async function credsFor(tenantId) {
  const g = objOf((await extraFor(tenantId))[GATEWAY_KEY]);
  if (g.key_id && g.key_secret_enc) {
    const keySecret = cfg.secretbox.decrypt(g.key_secret_enc);
    return keySecret ? { keyId: g.key_id, keySecret, source: "console", mode: rzp.modeOf(g.key_id) } : null;
  }
  if (isWebsiteTenant(tenantId)) {
    const s = rzp.serverCreds();
    if (s) return { ...s, mode: rzp.modeOf(s.keyId) };
  }
  return null;
}

/**
 * Save a company's keys. A new Key Id needs its secret too (a pair that does
 * not match is the usual mistake); the same Key Id with no secret keeps the
 * saved one. The pair is tested against Razorpay first and NOT saved if
 * Razorpay rejects it. Returns { ok, message, mode? }.
 */
async function saveKeys(tenantId, { keyId, keySecret }, actor) {
  const id = String(keyId || "").trim();
  const secretIn = String(keySecret || "").trim();
  if (!KEY_ID_RE.test(id)) return { ok: false, message: "The Key Id should start with rzp_live_ or rzp_test_ (copy it from Razorpay › API Keys)." };
  const g = objOf((await extraFor(tenantId))[GATEWAY_KEY]);
  const secret = secretIn || (g.key_id === id && g.key_secret_enc ? cfg.secretbox.decrypt(g.key_secret_enc) : "");
  if (!secret) return { ok: false, message: "Enter the Key Secret that belongs to this Key Id." };
  const test = await rzp.testKeys({ keyId: id, keySecret: secret });
  const at = new Date().toISOString();
  if (!test.ok) {
    await cfg.patchExtra(tenantId, { [GATEWAY_KEY]: { ...g, last_test: { at, ok: false, message: test.message } } }, actor);
    return { ok: false, message: `Not saved. ${test.message}` };
  }
  await cfg.patchExtra(tenantId, {
    [GATEWAY_KEY]: {
      provider: "razorpay",
      key_id: id,
      key_secret_enc: cfg.secretbox.encrypt(secret),
      updated_at: at,
      updated_by: actor || null,
      last_test: { at, ok: true, message: test.message },
    },
  }, actor);
  return { ok: true, mode: test.mode, message: `Saved. ${test.message}` };
}

/** Remove the console keys (the website company then falls back to the server's). */
async function removeKeys(tenantId, actor) {
  await cfg.patchExtra(tenantId, { [GATEWAY_KEY]: null }, actor);
}

/** Re-check the keys in use now and remember the answer. */
async function testCurrent(tenantId, actor) {
  const creds = await credsFor(tenantId);
  const test = creds
    ? await rzp.testKeys(creds)
    : { ok: false, message: "No keys are set for this company yet." };
  const g = objOf((await extraFor(tenantId))[GATEWAY_KEY]);
  if (g.key_id) {
    await cfg.patchExtra(tenantId, { [GATEWAY_KEY]: { ...g, last_test: { at: new Date().toISOString(), ok: test.ok, message: test.message } } }, actor);
  }
  return test;
}

/** The secret entered in the console, or null when none is set (or it cannot be read). */
async function consoleWebhookSecret(tenantId) {
  const s = objOf((await extraFor(tenantId))[SECRET_KEY]);
  return s.secret_enc ? cfg.secretbox.decrypt(s.secret_enc) || null : null;
}

/** The secrets a webhook call may be signed with: the console's once entered, else the server's (website company). */
async function webhookSecrets(tenantId) {
  const own = await consoleWebhookSecret(tenantId).catch(() => null);
  if (own) return [own];
  return isWebsiteTenant(tenantId) && process.env.RAZORPAY_WEBHOOK_SECRET ? [process.env.RAZORPAY_WEBHOOK_SECRET] : [];
}

/** Save (or with an empty value, remove) the console webhook secret. */
async function setWebhookSecret(tenantId, secret, actor) {
  const value = secret == null ? "" : String(secret).trim();
  await cfg.patchExtra(tenantId, {
    [SECRET_KEY]: value
      ? { secret_enc: cfg.secretbox.encrypt(value), updated_at: new Date().toISOString(), updated_by: actor || null }
      : null,
  }, actor);
}

// Remember the last accepted and the last rejected call, so the owner can see
// the webhook working (or the secret not matching) without reading logs. At
// most one write per kind per minute: a burst of junk calls costs nothing.
const lastWrite = new Map();
function noteWebhook(tenantId, accepted, event) {
  const key = `${tenantId}:${accepted ? "ok" : "bad"}`;
  const now = Date.now();
  if (now - (lastWrite.get(key) || 0) < 60_000) return Promise.resolve();
  lastWrite.set(key, now);
  const at = new Date(now).toISOString();
  return cfg.patchExtra(tenantId, accepted
    ? { [OK_KEY]: { at, event: event ? String(event).slice(0, 60) : null } }
    : { [BAD_KEY]: { at } }, "razorpay webhook").catch(() => undefined);
}

/** What the console shows. Nothing secret: the public Key Id and last 4 characters at most. */
async function gatewayStatus(tenantId) {
  const extra = await extraFor(tenantId);
  const g = objOf(extra[GATEWAY_KEY]);
  const consoleSecret = g.key_secret_enc ? cfg.secretbox.decrypt(g.key_secret_enc) : null;
  const server = isWebsiteTenant(tenantId) ? rzp.serverCreds() : null;
  const keys = g.key_id && consoleSecret
    ? { source: "console", key_id: g.key_id, secret_last4: consoleSecret.slice(-4), mode: rzp.modeOf(g.key_id), updated_at: g.updated_at || null, updated_by: g.updated_by || null }
    : g.key_id
      ? { source: "unreadable", key_id: g.key_id, secret_last4: null, mode: null }
      : server
        ? { source: "server", key_id: server.keyId, secret_last4: null, mode: rzp.modeOf(server.keyId) }
        : { source: null, key_id: null, secret_last4: null, mode: null };

  const s = objOf(extra[SECRET_KEY]);
  const ownWebhook = s.secret_enc ? cfg.secretbox.decrypt(s.secret_enc) : null;
  const serverWebhook = isWebsiteTenant(tenantId) && !!process.env.RAZORPAY_WEBHOOK_SECRET;
  return {
    keys,
    last_test: objOf(g.last_test).at ? objOf(g.last_test) : null,
    webhook: {
      secret: ownWebhook
        ? { set: true, source: "console", last4: ownWebhook.slice(-4), updated_at: s.updated_at || null, updated_by: s.updated_by || null }
        : s.secret_enc
          ? { set: false, source: "unreadable", last4: null }
          : { set: serverWebhook, source: serverWebhook ? "server" : null, last4: null },
      last_ok: objOf(extra[OK_KEY]).at ? objOf(extra[OK_KEY]) : null,
      last_bad: objOf(extra[BAD_KEY]).at ? objOf(extra[BAD_KEY]) : null,
    },
  };
}

module.exports = {
  credsFor, saveKeys, removeKeys, testCurrent, gatewayStatus,
  webhookSecrets, setWebhookSecret, noteWebhook,
};
