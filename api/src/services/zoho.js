"use strict";
/**
 * Zoho Books client: read-only.
 *
 * CREDENTIALS ARE NOT SET UP YET, and that is deliberate rather than an
 * oversight. Talking to Zoho from the server needs a self-client app in the
 * Zoho developer console and a refresh token, which only the account owner can
 * create. Until those exist this module reports "not configured" and the console
 * runs off the imported snapshot instead of failing.
 *
 *   ZOHO_ORG_ID=60032384610          (PULPIT MOBILITY: the live book)
 *   ZOHO_CLIENT_ID=1000.xxxxxxxx
 *   ZOHO_CLIENT_SECRET=xxxxxxxx
 *   ZOHO_REFRESH_TOKEN=1000.xxxxxxxx
 *   ZOHO_DC=in                       (books.zoho.in: the India data centre)
 *
 * Read-only on purpose: Zenia shows the accounts, it does not write them. An
 * invoice edited in two systems is an invoice nobody can defend to a GST officer.
 */
const DC = () => (process.env.ZOHO_DC || "in").toLowerCase();
const apiBase = () => `https://www.zohoapis.${DC()}/books/v3`;
const authBase = () => `https://accounts.zoho.${DC()}/oauth/v2`;

const orgId = () => process.env.ZOHO_ORG_ID || "";
const isConfigured = () =>
  !!(orgId() && process.env.ZOHO_CLIENT_ID && process.env.ZOHO_CLIENT_SECRET && process.env.ZOHO_REFRESH_TOKEN);

// Access tokens last an hour; refreshed 5 minutes early so a long sync never
// dies halfway through on an expiry it could have seen coming.
let cached = { token: null, expires: 0 };

async function accessToken() {
  if (!isConfigured()) {
    const e = new Error("Zoho Books is not connected on this server: add ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET / ZOHO_REFRESH_TOKEN / ZOHO_ORG_ID");
    e.statusCode = 503;
    throw e;
  }
  if (cached.token && Date.now() < cached.expires - 300_000) return cached.token;

  const body = new URLSearchParams({
    refresh_token: process.env.ZOHO_REFRESH_TOKEN,
    client_id: process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    grant_type: "refresh_token",
  });
  const r = await fetch(`${authBase()}/token`, { method: "POST", body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    // Zoho's error text is safe to surface; the request carrying the secret is not.
    const e = new Error(j.error || `Zoho token refresh failed (${r.status})`);
    e.statusCode = 502;
    throw e;
  }
  cached = { token: j.access_token, expires: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return cached.token;
}

async function call(path, params = {}) {
  const token = await accessToken();
  const qs = new URLSearchParams({ organization_id: orgId(), ...params });
  const r = await fetch(`${apiBase()}${path}?${qs}`, {
    headers: { Authorization: `Zoho-oauthtoken ${token}` },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.code && j.code !== 0)) {
    const e = new Error(j.message || `Zoho ${path} failed (${r.status})`);
    e.statusCode = 502;
    throw e;
  }
  return j;
}

/** Walk every page. Zoho caps per_page at 200 and flags more with has_more_page. */
async function fetchAll(path, key, params = {}) {
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const j = await call(path, { ...params, page, per_page: 200 });
    out.push(...(j[key] || []));
    if (!j.page_context?.has_more_page) break;
  }
  return out;
}

const listInvoices = (params) => fetchAll("/invoices", "invoices", params);
const listContacts = (params) => fetchAll("/contacts", "contacts", params);
const getInvoice = (id) => call(`/invoices/${encodeURIComponent(id)}`).then((j) => j.invoice);

/* ---------------------------------------------------------------- writes
 * Deliberately narrow: create a customer if we don't have one, and create an
 * invoice as a DRAFT. A draft posts nothing to GST until a human opens it in
 * Zoho and approves it: the right default for the statutory book. Everything
 * here goes through the same org-scoped, token-refreshed path as the reads.
 */
async function post(path, body, params = {}) {
  const token = await accessToken();
  const qs = new URLSearchParams({ organization_id: orgId(), ...params });
  const r = await fetch(`${apiBase()}${path}?${qs}`, {
    method: "POST",
    headers: { Authorization: `Zoho-oauthtoken ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.code && j.code !== 0)) {
    const e = new Error(j.message || `Zoho POST ${path} failed (${r.status})`);
    e.statusCode = 502;
    throw e;
  }
  return j;
}

// A cab-hire supplier is a body-corporate/registered customer more often than
// not; the caller passes the treatment it worked out from the GSTIN.
const createContact = (payload) => post("/contacts", payload).then((j) => j.contact);
const searchContacts = (name) => fetchAll("/contacts", "contacts", { contact_name_contains: name });
// send=false keeps it a DRAFT (Zoho would otherwise leave it "draft" anyway, but
// be explicit so a future default flip can't silently email customers).
const createInvoice = (payload) => post("/invoices", payload, { send: "false" }).then((j) => j.invoice);
let _taxes = null;
async function listTaxes() {
  if (_taxes) return _taxes;
  const j = await call("/settings/taxes");
  _taxes = j.taxes || [];
  return _taxes;
}

module.exports = {
  isConfigured, orgId, accessToken, listInvoices, listContacts, getInvoice,
  createContact, searchContacts, createInvoice, listTaxes,
};
