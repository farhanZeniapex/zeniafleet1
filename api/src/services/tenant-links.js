"use strict";
/**
 * Per-company links: console, duty slip and website. A link that a customer,
 * driver or client receives must point at the company that sent it, never at
 * one fixed host for every company.
 *
 * Values come from tenant_settings: extra.links.{console, slip, website}, then
 * primary_domain, then the platform defaults below. The website tenant
 * (Pulpit) keeps every link it has today unless its settings say otherwise:
 * slip links use SLIP_BASE_URL or https://admin.pulpitcabs.com (the console
 * host serves the duty page at /d/<code>), and its website link is
 * https://www.pulpitcabs.com.
 *
 * QA-2026-11: the old default https://slip.pulpitcabs.com has no DNS record, so
 * every slip link sent without SLIP_BASE_URL was dead. The duty SPA is served at
 * /d/ on admin.pulpitcabs.com and fleets.zeniafleets.com. At startup the
 * configured SLIP_BASE_URL host is looked up once (non-blocking) and a warning
 * is logged when it does not resolve.
 *
 * Each function returns a base URL with no trailing slash (or null for
 * websiteUrl when the company has no website); callers append their own path.
 */
const { models } = require("../db");
const { isWebsiteTenant } = require("./website-tenant");

/** "host", "https://host/path/" -> "https://host/path"; null when not a usable https address. */
function httpsUrl(raw) {
  const s = String(raw == null ? "" : raw).trim().replace(/\/+$/, "");
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !local) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

const platformConsole = () => httpsUrl(process.env.PUBLIC_CONSOLE_URL) || "https://fleets.zeniafleets.com";
// QA-2026-11: a host that resolves and serves /d/<code> (see the header)
const DEFAULT_WEBSITE_SLIP_BASE = "https://admin.pulpitcabs.com";

/** Log once if SLIP_BASE_URL names a host that does not resolve. Never blocks, never throws. */
function checkSlipBase() {
  const base = httpsUrl(process.env.SLIP_BASE_URL);
  if (!base) {
    if (process.env.SLIP_BASE_URL) console.warn(`[tenant-links] SLIP_BASE_URL "${process.env.SLIP_BASE_URL}" is not a usable https address: slip links use ${DEFAULT_WEBSITE_SLIP_BASE}`);
    return;
  }
  let host;
  try { host = new URL(base).hostname; } catch { return; }
  if (host === "localhost" || host === "127.0.0.1") return;
  require("dns").lookup(host, (err) => {
    if (err) console.warn(`[tenant-links] SLIP_BASE_URL host ${host} does not resolve (${err.code || err.message}): duty slip links sent to drivers will not open. Fix the DNS record or unset SLIP_BASE_URL to use ${DEFAULT_WEBSITE_SLIP_BASE}.`);
  });
}
if (process.env.NODE_ENV !== "test") setImmediate(checkSlipBase);

async function settingsOf(tenantId) {
  if (!tenantId) return null;
  try {
    return await models.tenant_settings.findOne({ where: { tenant_id: tenantId }, attributes: ["tenant_id", "primary_domain", "extra"] });
  } catch {
    return null;
  }
}
function linksOf(s) {
  let extra = s?.extra;
  if (typeof extra === "string") { try { extra = JSON.parse(extra); } catch { extra = null; } }
  const l = extra && extra.links;
  return l && typeof l === "object" ? l : {};
}

/** Where this company's staff sign in. */
async function consoleUrl(tenantId) {
  const s = await settingsOf(tenantId);
  return httpsUrl(linksOf(s).console) || httpsUrl(s?.primary_domain) || platformConsole();
}

/** Base for public duty-slip links of this company. */
async function slipBaseUrl(tenantId) {
  const s = await settingsOf(tenantId);
  const own = httpsUrl(linksOf(s).slip);
  if (own) return own;
  if (isWebsiteTenant(tenantId)) return httpsUrl(process.env.SLIP_BASE_URL) || DEFAULT_WEBSITE_SLIP_BASE;
  return httpsUrl(s?.primary_domain) || platformConsole();
}

/**
 * Where this company's corporate clients sign in (the client portal). Clients
 * never get the staff console link.
 */
async function clientPortalUrl(tenantId) {
  const s = await settingsOf(tenantId);
  return httpsUrl(linksOf(s).client_portal) || httpsUrl(process.env.PUBLIC_CLIENT_PORTAL_URL) || "https://client.zeniafleets.com";
}

/** This company's public website, or null when it has none. */
async function websiteUrl(tenantId) {
  const s = await settingsOf(tenantId);
  const own = httpsUrl(linksOf(s).website);
  if (own) return own;
  return isWebsiteTenant(tenantId) ? "https://www.pulpitcabs.com" : null;
}

module.exports = { httpsUrl, consoleUrl, slipBaseUrl, clientPortalUrl, websiteUrl, platformConsole, checkSlipBase, DEFAULT_WEBSITE_SLIP_BASE };
