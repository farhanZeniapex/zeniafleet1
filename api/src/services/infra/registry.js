"use strict";
/**
 * What runs where: every app of the platform and the API addresses it talks
 * to, taken from the code and from docs/one-platform/CONNECTIONS.md.
 *
 * Each endpoint is a safe GET that needs no token: a /health, a public page,
 * or a protected path where a 401 proves the API is up. Never a POST.
 * `ok_status` lists the answers that mean "up". Tenant custom domains are
 * added at runtime from tenant_settings.
 */

const FLEETS = "https://fleets.zeniafleets.com";
const PULPIT_ADMIN = "https://admin.pulpitcabs.com";
const PULPIT_API = "https://api.pulpitcabs.com";
const CUSTOMER_API = "https://customerapi.pulpitcabs.com";

const ep = (label, url, extra = {}) => ({ label, method: "GET", url, ok_status: [200], ...extra });
const answers401 = (label, url) => ep(label, url, { ok_status: [401], note: "401 without a token means the API is up" });

const APPS = [
  {
    key: "fleet_console", name: "Fleet console", kind: "console",
    note: "Tenant operators sign in here. Same origin /admin/v1 on Box A (zenia_fleets). admin.pulpitcabs.com is the older copy on Box B (fleet_ops).",
    endpoints: [
      ep("API health", `${FLEETS}/health`, { expect_service: true }),
      ep("Console page", `${FLEETS}/`),
      ep("Public branding", `${FLEETS}/admin/v1/branding?host=fleets.zeniafleets.com`),
      ep("Pulpit admin console (Box B)", `${PULPIT_ADMIN}/`),
      ep("Pulpit API health (Box B)", `${PULPIT_API}/health`, { expect_service: true }),
    ],
  },
  {
    key: "control_center", name: "Control Center", kind: "console",
    note: "This console. /admin/v1/platform needs a platform sign-in, so only the page and the health are pinged. control.zeniafleets.com is planned and has no DNS record yet.",
    endpoints: [
      ep("Control page", `${FLEETS}/zenia`),
      answers401("Platform API door", `${FLEETS}/admin/v1/platform/home`),
      ep("Planned: control.zeniafleets.com", "https://control.zeniafleets.com/health", { planned: true, expect_service: true }),
    ],
  },
  {
    key: "client_portal", name: "Client portal", kind: "portal",
    note: "Corporate clients. client.zeniafleets.com, same origin /client/v1 on Box A.",
    endpoints: [
      ep("Portal page", "https://client.zeniafleets.com/"),
      ep("Public branding", "https://client.zeniafleets.com/client/v1/branding"),
      answers401("Client API door", "https://client.zeniafleets.com/client/v1/me"),
    ],
  },
  {
    key: "rider_portal", name: "Rider portal", kind: "portal",
    note: "rider.pulpitcabs.com on Box A: /rider/v1 for sign-in and bookings, plus customerapi.pulpitcabs.com for quotes and booking into pulpit_mobility.",
    endpoints: [
      ep("Portal page", "https://rider.pulpitcabs.com/"),
      answers401("Rider API door", "https://rider.pulpitcabs.com/rider/v1/me"),
      ep("Customer API (old stack)", `${CUSTOMER_API}/`, { ok_status: [200] }),
    ],
  },
  {
    key: "etms_employee", name: "ETMS employee app", kind: "app",
    note: "Flutter app. Default ETMS_BASE in mobile/etms_employee/lib/api.dart is https://fleets.zeniafleets.com/emp/v1.",
    endpoints: [answers401("Employee API door", `${FLEETS}/emp/v1/me`), ep("API health", `${FLEETS}/health`, { expect_service: true })],
  },
  {
    key: "etms_driver", name: "ETMS driver app", kind: "app",
    note: "Flutter app. Default base in mobile/etms_driver/lib/api.dart is https://fleets.zeniafleets.com/drv/v1.",
    endpoints: [answers401("Driver API door", `${FLEETS}/drv/v1/duty/today`), ep("API health", `${FLEETS}/health`, { expect_service: true })],
  },
  {
    key: "rental_storefront", name: "Rental storefront", kind: "app",
    note: "Self-drive rental customer marketplace, /cust/v1 (phone OTP). Owner portal is /owner/v1.",
    endpoints: [answers401("Customer API door", `${FLEETS}/cust/v1/me`), answers401("Owner API door", `${FLEETS}/owner/v1/me`)],
  },
  {
    key: "pulpit_website", name: "pulpitcabs.com website", kind: "website",
    note: "Pulpit's public site on the Website box. Booking, payment and coupons go to customerapi.pulpitcabs.com; a quote mirror goes to api.pulpitcabs.com/website (Box B).",
    endpoints: [
      ep("Website", "https://pulpitcabs.com/"),
      ep("www redirect", "https://www.pulpitcabs.com/", { ok_status: [200, 301, 302] }),
      ep("Customer API (booking)", `${CUSTOMER_API}/`),
      ep("Quote mirror FAQs", `${PULPIT_API}/website/get_customer_faqs`),
      ep("Driver API (old stack)", "https://driverapi.pulpitcabs.com/"),
    ],
  },
  {
    key: "widget_intake", name: "Website widget and intake", kind: "api",
    note: "The enquiry widget (/widget/v1) and the rental intake form (/intake/v1) that a tenant's own website calls. Without a key the widget answers 404 or 503, which still proves it is up.",
    endpoints: [
      ep("Widget script door", `${FLEETS}/widget/v1/enquiry.js`, { ok_status: [200, 404, 503], note: "404 or 503 without a key means the API is up" }),
      ep("API health", `${FLEETS}/health`, { expect_service: true }),
    ],
  },
  {
    key: "whatsapp", name: "WhatsApp via ZeniaChat", kind: "external",
    note: "Notifications go out through ZeniaChat on the ZeniaOne box (zeniaone.com, DNS on GoDaddy, not Route 53).",
    endpoints: [
      ep("zeniaone.com", "https://zeniaone.com/"),
      ep("Master admin", "https://admin.zeniaone.com/", { ok_status: [200, 301, 302] }),
      ep("MCP health", "https://mcp.zeniaone.com/health", { expect_service: true }),
    ],
  },
  {
    key: "marketing", name: "zeniafleets.com marketing site", kind: "website",
    note: "Static site on S3 behind CloudFront (alias records). No API.",
    endpoints: [ep("zeniafleets.com", "https://zeniafleets.com/"), ep("www.zeniafleets.com", "https://www.zeniafleets.com/", { ok_status: [200, 301, 302] })],
  },
];

/** Tenant custom domains from tenant_settings → one app group per tenant. */
async function tenantApps(models) {
  if (!models?.tenant_settings) return [];
  let rows = [];
  try { rows = await models.tenant_settings.findAll({ attributes: ["tenant_id", "primary_domain", "domains"] }); } catch { return []; }
  const ids = rows.map((r) => r.tenant_id);
  let names = {};
  if (ids.length) {
    try {
      const ts = await models.tenants.findAll({ where: { id: ids }, attributes: ["id", "name", "slug"] });
      names = Object.fromEntries(ts.map((t) => [t.id, t]));
    } catch { /* names are a nicety */ }
  }
  const out = [];
  for (const r of rows) {
    let d = r.domains;
    if (typeof d === "string") { try { d = JSON.parse(d); } catch { d = null; } }
    const list = [r.primary_domain, ...(Array.isArray(d) ? d : [])].map((x) => String(x || "").trim().toLowerCase()).filter(Boolean);
    const uniq = [...new Set(list)];
    if (!uniq.length) continue;
    const t = names[r.tenant_id];
    out.push({
      key: `tenant_${r.tenant_id}`, name: `${t?.name || `Tenant ${r.tenant_id}`} custom domain${uniq.length > 1 ? "s" : ""}`, kind: "tenant",
      tenant_id: r.tenant_id, note: "Custom domain from the tenant's settings. The console and public branding answer on it.",
      endpoints: uniq.flatMap((h) => [ep(`${h} page`, `https://${h}/`), ep(`${h} branding`, `https://${h}/admin/v1/branding?host=${encodeURIComponent(h)}`)]),
    });
  }
  return out;
}

async function all(models) {
  return [...APPS, ...(await tenantApps(models))];
}

/** Every distinct hostname the registry pings. */
function hostnames(apps) {
  const set = new Set();
  for (const a of apps) for (const e of a.endpoints) { try { set.add(new URL(e.url).hostname); } catch { /* skip */ } }
  return [...set];
}

module.exports = { APPS, tenantApps, all, hostnames };
