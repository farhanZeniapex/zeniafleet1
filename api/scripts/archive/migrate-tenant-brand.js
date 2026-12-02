"use strict";
/**
 * Pulpit's sign-in brand as DATA (One Platform, lane B).
 *
 * The console sign-in page and the client portal now show the brand of the
 * address they are opened on, read from tenant_settings through GET /branding.
 * Until now Pulpit's look lived in the code (logo, "PULPIT", teal and coral,
 * its support e-mail and links). This copies exactly those values into tenant
 * 1's tenant_settings so admin.pulpitcabs.com keeps looking as it does today.
 *
 * Idempotent and polite: a field is filled ONLY when it is empty. A value that
 * is already set (for example a support e-mail chosen on the box) is never
 * overwritten, and a host that another company already uses is skipped.
 * Safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
const { WEBSITE_TENANT_ID } = require("./services/website-tenant");
const cfg = require("./services/tenant-config");

const PULPIT_SLUG = "pulpit";

// Today's values, taken from admin/src/pages/Login.jsx, login.css and App.jsx.
const PRIMARY_DOMAIN = "admin.pulpitcabs.com";
const DOMAINS = ["admin.pulpitcabs.com", "api.pulpitcabs.com", "rider.pulpitcabs.com"];
const SUPPORT_EMAIL = "yogesh@pulpitmobility.com";
const BRAND = {
  brand_name: "Pulpit Cabs",
  short_name: "Pulpit",                     // the hub shows it in capitals: PULPIT
  console_label: "Pulpit Admin v2.0",       // sign-in footer
  console_title: "Pulpit Admin Console",    // browser tab on the sign-in page
  logo_url: "/brand/pulpit.png",            // static file in admin/public and portal/public
  login_theme: {                            // login.css values, teal and coral
    primary: "#21A5A0", accent: "#E05A49", deep: "#0C5F5B", link: "#178F89",
    ink: "#152321", muted: "#71817F", body: "#41514F", line: "#E6ECEA",
    tint: "#E9F6F5", tint_mid: "#F5F9F8", soft: "#EEF4F3", soft_hover: "#D3ECEA",
    hub_sub: "#D7F4F0",
  },
};
const LINKS = {
  website: "https://www.pulpitcabs.com",
  privacy: "https://pulpitcabs.com",        // what the sign-in footer opens today
  terms: "https://pulpitcabs.com",
};

const empty = (v) => v === null || v === undefined || (typeof v === "string" && v.trim() === "")
  || (Array.isArray(v) && v.length === 0)
  || (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
const objOf = (v) => {
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = null; } }
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
};

async function run() {
  const tid = WEBSITE_TENANT_ID;
  const tenant = await models.tenants.findByPk(tid);
  if (!tenant || String(tenant.slug).toLowerCase() !== PULPIT_SLUG) {
    console.log(`[migrate-tenant-brand] tenant ${tid} is not "${PULPIT_SLUG}" here: nothing to do`);
    return;
  }

  const [s, created] = await models.tenant_settings.findOrCreate({ where: { tenant_id: tid }, defaults: { tenant_id: tid } });
  const set = [];
  if (created) set.push("tenant_settings row created");

  // ---- support e-mail (the sign-in "Forgot Password", "Need Help?" and "Support" links)
  if (empty(s.support_email)) { s.support_email = SUPPORT_EMAIL; set.push(`support_email = ${SUPPORT_EMAIL}`); }

  // ---- hosts: claim only what no other company uses
  const free = async (h) => {
    const owner = await cfg.tenantByHost(h);
    if (owner && Number(owner) !== Number(tid)) { console.log(`  ! ${h} belongs to tenant ${owner}: left alone`); return false; }
    return true;
  };
  if (empty(s.primary_domain)) {
    if (await free(PRIMARY_DOMAIN)) { s.primary_domain = PRIMARY_DOMAIN; set.push(`primary_domain = ${PRIMARY_DOMAIN}`); }
  }
  let curDomains = s.domains;
  if (typeof curDomains === "string") { try { curDomains = JSON.parse(curDomains); } catch { curDomains = null; } }
  if (empty(curDomains)) {
    const list = [];
    for (const h of DOMAINS) if (await free(h)) list.push(h);
    if (list.length) { s.domains = list; set.push(`domains = ${list.join(", ")}`); }
  }

  // ---- extra.brand and extra.links, key by key (extra.theme and anything else untouched)
  const extra = objOf(s.extra);
  const brand = objOf(extra.brand);
  const links = objOf(extra.links);
  let extraChanged = false;
  for (const [k, v] of Object.entries(BRAND)) {
    if (empty(brand[k])) { brand[k] = v; extraChanged = true; set.push(`extra.brand.${k} = ${typeof v === "object" ? JSON.stringify(v) : v}`); }
  }
  for (const [k, v] of Object.entries(LINKS)) {
    if (empty(links[k])) { links[k] = v; extraChanged = true; set.push(`extra.links.${k} = ${v}`); }
  }
  if (extraChanged) {
    s.set("extra", { ...extra, brand, links });
    s.changed("extra", true);
  }

  if (!set.length) {
    console.log(`[migrate-tenant-brand] tenant ${tid} (${tenant.name}): already set, nothing changed`);
    return;
  }
  s.updated_by = "migrate-tenant-brand";
  s.updated_at = new Date();
  await s.save();
  console.log(`[migrate-tenant-brand] tenant ${tid} (${tenant.name}): filled ${set.length} empty field(s)`);
  for (const line of set) console.log(`  + ${line}`);

  const check = await cfg.tenantByHost(PRIMARY_DOMAIN);
  if (Number(check) !== Number(tid)) console.log(`  ! ${PRIMARY_DOMAIN} does not resolve to tenant ${tid}: its sign-in page will show ZeniaFleets`);
}

run()
  .then(() => sequelize.close())
  .catch(async (err) => {
    console.error("[migrate-tenant-brand] FAILED", err);
    try { await sequelize.close(); } catch { /* already closed */ }
    process.exit(1);
  });
