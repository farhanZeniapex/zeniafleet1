"use strict";
/**
 * Razorpay: live mode.
 *
 * Every call takes the keys to use as `creds` ({ keyId, keySecret }): each
 * company enters its own in the console (services/payment-settings.credsFor).
 * Left out, the server's own keys from the environment are used, which is how
 * the website company was first set up:
 *
 *   RAZORPAY_MODE=live
 *   RAZORPAY_KEY_ID=rzp_live_xxxxxxxx      (public: safe to send to the browser)
 *   RAZORPAY_KEY_SECRET=xxxxxxxxxxxxxxxx   (secret: server only, never leaves)
 *
 * Keys are never logged and never returned to the browser (only the PUBLIC key
 * id is). Nothing in this file should ever print a secret, including in an
 * error path, which is where secrets usually escape.
 *
 * Node 18+ has global fetch and node:crypto, so this adds no dependency.
 */
const crypto = require("crypto");

const API = "https://api.razorpay.com/v1";

const isLive = () => process.env.RAZORPAY_MODE === "live";

/** The server's own keys, or null when the server is not set to take payments. */
function serverCreds() {
  const keyId = process.env.RAZORPAY_KEY_ID || "", keySecret = process.env.RAZORPAY_KEY_SECRET || "";
  return isLive() && keyId && keySecret ? { keyId, keySecret, source: "server" } : null;
}

/** rzp_live_… takes real money; rzp_test_… only Razorpay's test cards and UPI. */
const modeOf = (keyId) => (String(keyId || "").startsWith("rzp_live_") ? "live" : "test");

/** Fail loudly at the edge rather than sending a half-configured order to a customer. */
function assertConfigured(creds) {
  if (!creds || !creds.keyId || !creds.keySecret) {
    const e = new Error("Online payments are not set up: no Razorpay keys for this company");
    e.statusCode = 503;
    throw e;
  }
  if (!String(creds.keyId).startsWith("rzp_")) {
    const e = new Error("The Razorpay key id does not look like a Razorpay key");
    e.statusCode = 500;
    throw e;
  }
}
const authOf = (creds) => Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString("base64");

/**
 * Create a real order. `amount` is in PAISE: Razorpay's unit, and the single
 * easiest thing to get wrong by a factor of 100.
 */
async function createOrder({ amount, receipt, notes }, creds = serverCreds()) {
  assertConfigured(creds);
  const paise = Math.round(Number(amount));
  if (!Number.isFinite(paise) || paise < 100) {
    const e = new Error("amount must be at least 100 paise (₹1)");
    e.statusCode = 400;
    throw e;
  }

  const r = await fetch(`${API}/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Basic ${authOf(creds)}` },
    body: JSON.stringify({ amount: paise, currency: "INR", receipt: String(receipt).slice(0, 40), notes: notes || {} }),
  });

  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    // Razorpay's message is safe to surface; the request (which carries the
    // auth header) deliberately is not.
    const e = new Error(body?.error?.description || `Razorpay order failed (${r.status})`);
    e.statusCode = 502;
    throw e;
  }
  return body; // { id: "order_...", amount, currency, receipt, status }
}

/**
 * Verify a checkout callback.
 *
 * This is the whole reason live mode is not just "flip a flag": the browser
 * tells us payment succeeded, and the browser can lie. Only an HMAC computed
 * with the secret proves Razorpay actually took the money.
 */
function verifySignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature }, creds = serverCreds()) {
  assertConfigured(creds);
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return false;
  const expected = crypto
    .createHmac("sha256", creds.keySecret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(String(razorpay_signature), "utf8");
  // constant-time compare: a length mismatch is itself a mismatch
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Verify a webhook callback.
 *
 * Signed over the raw request bytes with a SEPARATE secret (the one you set in
 * the Razorpay dashboard when creating the webhook), not the API key secret.
 * Confusing the two is the usual reason webhooks "don't work". `secrets` is the
 * list to try (services/payment-settings: the console's, else the server's);
 * without it the server's RAZORPAY_WEBHOOK_SECRET is used.
 */
function verifyWebhook(rawBody, signature, secrets) {
  const list = (secrets || [process.env.RAZORPAY_WEBHOOK_SECRET]).filter(Boolean);
  if (!list.length || !rawBody || !signature) return false;
  const b = Buffer.from(String(signature), "utf8");
  return list.some((secret) => {
    const a = Buffer.from(crypto.createHmac("sha256", secret).update(rawBody).digest("hex"), "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

/** Shared caller for the read/refund endpoints. Never logs the auth header. */
async function call(path, { method = "GET", body } = {}, creds = serverCreds()) {
  assertConfigured(creds);
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Basic ${authOf(creds)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(out?.error?.description || `Razorpay ${method} ${path} failed (${r.status})`);
    e.statusCode = r.status === 400 ? 400 : 502;
    e.gateway = out?.error || null;
    throw e;
  }
  return out;
}

/** The payment as Razorpay sees it: method, card/UPI detail, RRN, amount refunded. */
const getPayment = (paymentId, creds) => call(`/payments/${encodeURIComponent(paymentId)}`, {}, creds);

/**
 * Send money back.
 *
 * `amount` is in PAISE and is REQUIRED here even though Razorpay treats it as
 * optional. Omitting it means "refund everything", which is precisely the
 * mistake a cancellation-policy slab exists to prevent: an accidental full
 * refund on a 50% slab is silent and unrecoverable.
 *
 * `speed: "normal"` goes through the usual banking rails (1-5 working days) and
 * costs nothing. "optimum" attempts instant and charges for it, so it is opt-in.
 *
 * receipt doubles as the idempotency handle: Razorpay rejects a second refund
 * carrying a receipt it has already seen against the same payment, which is what
 * stops a double-click from paying a customer twice.
 */
async function refundPayment({ paymentId, amount, speed = "normal", notes, receipt }, creds) {
  const paise = Math.round(Number(amount));
  if (!paymentId) {
    const e = new Error("paymentId is required to refund"); e.statusCode = 400; throw e;
  }
  if (!Number.isFinite(paise) || paise < 100) {
    const e = new Error("refund amount must be at least 100 paise (₹1)"); e.statusCode = 400; throw e;
  }
  return call(`/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: "POST",
    body: { amount: paise, speed, notes: notes || {}, receipt: receipt ? String(receipt).slice(0, 40) : undefined },
  }, creds);
}

/**
 * Re-read a refund. The UTR the customer will quote back at you lives in
 * acquirer_data (rrn for UPI/netbanking, arn for cards) and is almost never
 * present on the create response: it appears once the money actually moves.
 * So "refund sent" and "refund has a UTR" are two different moments, and this
 * is how the second one is learned.
 */
const getRefund = (paymentId, refundId, creds) =>
  call(`/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`, {}, creds);

/**
 * Check a key pair before it is trusted with customers: a read-only request
 * (list one order) that Razorpay answers only for a valid id + secret pair.
 * Moves no money and creates nothing.
 */
async function testKeys(creds) {
  if (!creds?.keyId || !creds?.keySecret) return { ok: false, message: "Enter both the Key Id and the Key Secret." };
  if (!/^rzp_(live|test)_[A-Za-z0-9]{6,}$/.test(String(creds.keyId))) {
    return { ok: false, message: "The Key Id should start with rzp_live_ or rzp_test_." };
  }
  try {
    const r = await fetch(`${API}/orders?count=1`, { headers: { Authorization: `Basic ${authOf(creds)}` } });
    if (r.ok) return { ok: true, mode: modeOf(creds.keyId), message: "Razorpay accepted these keys." };
    if (r.status === 401) return { ok: false, message: "Razorpay rejected these keys: check the Key Id and Key Secret are a matching pair." };
    return { ok: false, message: `Razorpay answered ${r.status}; try again in a minute.` };
  } catch (e) {
    return { ok: false, message: "Could not reach Razorpay from the server; try again in a minute." };
  }
}

/** Pull the bank reference out of whichever field this instrument uses. */
const utrOf = (entity) => {
  const a = entity?.acquirer_data || {};
  return a.rrn || a.arn || a.utr || a.bank_transaction_id || a.upi_transaction_id || null;
};

/** What the browser is allowed to know: the public key id of the keys in use. */
const publicConfig = (creds = serverCreds()) => (creds
  ? { mode: modeOf(creds.keyId), key_id: creds.keyId }
  : { mode: "mock", key_id: "rzp_test_LOCALMOCK" });

module.exports = {
  isLive, serverCreds, modeOf, createOrder, verifySignature, verifyWebhook, publicConfig, assertConfigured,
  getPayment, refundPayment, getRefund, utrOf, testKeys,
};
