"use strict";
/**
 * GETTING STARTED: one setup checklist for a company's whole console.
 *
 * Each workspace already answers "what is left to set up?" from its own
 * onboarding route: GET /fleet/onboarding, /corporate/onboarding,
 * /gov/onboarding and /rental/onboarding. This file does not count anything
 * again. It runs those same route handlers in-process for the workspaces the
 * company has switched on, so a step can never read done here and not done on
 * its workspace page. Then it:
 *
 *   - folds the steps every workspace repeats (company details, GSTIN) into
 *     one "Your company" group, shown once instead of three times;
 *   - marks each step required or optional (REQUIRED below);
 *   - adds two company-level facts: sample data still loaded, team invited.
 *
 * "complete" means every required step is done and every workspace answered.
 * A company's admin can also hide the guide; that flag lives in
 * tenant_settings.extra.onboarding (tenant-config.js onboardingOf) and is read
 * by the route, not here.
 *
 * Nothing here writes. The Control Center's staff checklist
 * (tenant-onboard.js computeOnboarding) is a different, staff-facing view and
 * is left as it is; the demo-data idea is borrowed from it.
 */
const { models } = require("../db");
const { WORKSPACES, modulesForWorkspaces } = require("../modules");

/**
 * Workspace checklists, in the order they show. `module` is the module that
 * opens the workspace's onboarding route (modules.js ROUTE_MAP), so a
 * workspace switched on without it is skipped, as its own page would be.
 */
const SOURCES = [
  { ws: "fleet_ops", module: "fleet.dashboard", path: "/fleet/onboarding", router: () => require("../routes/admin") },
  { ws: "corporate", module: "corp.dashboard", path: "/onboarding", router: () => require("../routes/corporate") },
  { ws: "gov_contracts", module: "gov.dashboard", path: "/onboarding", router: () => require("../routes/gov") },
  { ws: "vehicle_rental", module: "rental.reservations", path: "/onboarding", router: () => require("../routes/rental") },
];

/**
 * Steps a company has to finish before the workspace can carry real work.
 * Every other step ("first booking", "first bill", "bank guarantee") is a
 * first-use milestone: it shows, it counts in "6 of 11 done", but it never
 * keeps Getting started open on its own.
 */
const REQUIRED = {
  company: ["company", "gstin", "sample_data"],
  fleet_ops: ["vehicles", "drivers"],
  corporate: ["invoice_series", "tax_rules", "clients", "rate_cards"],
  gov_contracts: ["departments", "contracts", "fleet", "drivers"],
  vehicle_rental: ["vehicles", "listed", "rate_plans"],
};

// Steps every workspace repeats; they show once, under "Your company".
const SHARED = ["company", "gstin"];

// The one screen that edits the company's legal name, address, GSTIN, PAN and
// bank details (admin/src/pages/CompanyDetails.jsx, API /settings/company).
// Workspace routes still link these steps to Subscription & Billing, which
// shows the GSTIN read-only, so the link is replaced here for every workspace.
const COMPANY_LINK = "/core/company";

/**
 * The rental route answers bare steps (no link, no reason), so the screen and
 * the one-line reason are added here. Add-ons are left out: no console screen
 * configures them yet, so the step could never be done from the guide.
 */
const RENTAL_STEPS = {
  vehicles: {
    link: "/w/vehicle_rental/compliance",
    why: "Bring cars from your Vehicle Master into the rental fleet.",
    fact: (n) => `${n} car(s) in the rental fleet`,
  },
  listed: {
    link: "/w/vehicle_rental/compliance",
    why: "Approve a car's photos and papers, then list it so customers can book it.",
    fact: (n) => `${n} car(s) listed`,
  },
  rate_plans: {
    link: "/w/vehicle_rental/rate-card",
    why: "Set 12 hour and 24 hour rates, extra km, deposit and GST.",
    fact: (n) => `${n} rate plan(s)`,
  },
  first_booking: {
    link: "/w/vehicle_rental/reservations",
    why: "Take a reservation to see booking, handover and return end to end.",
    fact: (n) => `${n} reservation(s)`,
  },
};

// Counts that mean the company already runs real work on the console.
const ACTIVITY = {
  fleet_ops: ["first_booking"],
  corporate: ["first_trip"],
  gov_contracts: ["contracts"],
  vehicle_rental: ["first_booking"],
};

/** The workspaces column has held stringified JSON in the past (see GET /me). */
function workspacesOf(tenant) {
  let ws = tenant?.workspaces;
  for (let i = 0; i < 3 && typeof ws === "string"; i++) {
    try { ws = JSON.parse(ws); } catch { ws = []; }
  }
  return Array.isArray(ws) ? ws : [];
}

/** The modules the company bought: the same answer effectiveModules gives an admin. */
async function boughtModules(tenantId, tenant) {
  const rows = await models.entitlements.findAll({ where: { tenant_id: tenantId, enabled: 1 }, attributes: ["module_key"] });
  return rows.length ? new Set(rows.map((r) => r.module_key)) : new Set(modulesForWorkspaces(workspacesOf(tenant)));
}

/** House style has no em or en dashes: one between words in route text becomes ": ". */
const tidy = (s) => String(s || "").replace(/\s*[\u2013\u2014]\s*/g, ": ").trim();

/**
 * Run one GET route of an Express router in-process and return its JSON body.
 * Only the route's own handlers run; the permission guard is the caller's job
 * (this is company setup, read on the company's behalf).
 */
async function runRoute(router, path, base) {
  const layer = (router.stack || []).find((l) => l.route && l.route.path === path && l.route.methods && l.route.methods.get);
  if (!layer) throw new Error(`no GET ${path} route`);
  const req = { ...base, method: "GET", url: path, originalUrl: path, path, query: {}, body: {}, params: {}, headers: {} };
  let status = 200;
  let body = null;
  const res = {
    status(code) { status = code; return res; },
    json(data) { body = data; return res; },
    send(data) { body = data; return res; },
    set() { return res; },
    setHeader() {},
  };
  for (const h of layer.route.stack) {
    let next = false;
    await h.handle(req, res, (err) => { if (err) throw err; next = true; });
    if (!next) break;
  }
  if (status >= 400 || !body || body.ok === false) throw new Error(body?.message || `GET ${path} answered ${status}`);
  return body;
}

function step(raw, group) {
  const req = REQUIRED[group] || [];
  return {
    key: raw.key,
    label: tidy(raw.label),
    detail: tidy(raw.detail),
    done: !!raw.done,
    link: raw.link || null,
    count: typeof raw.count === "number" ? raw.count : null,
    required: req.includes(raw.key),
  };
}

function rentalStep(raw) {
  const extra = RENTAL_STEPS[raw.key];
  if (!extra) return null;
  const n = typeof raw.count === "number" ? raw.count : 0;
  return step({ ...raw, link: extra.link, detail: raw.done ? extra.fact(n) : extra.why }, "vehicle_rental");
}

function summarise(steps) {
  const done = steps.filter((s) => s.done).length;
  const req = steps.filter((s) => s.required);
  return { done, total: steps.length, required_done: req.filter((s) => s.done).length, required_total: req.length };
}

const firstLink = (...links) => links.find(Boolean) || null;

/**
 * The company's setup status.
 * → { groups: [{ key, label, steps, done, total, required_done, required_total }],
 *     done, total, required_done, required_total, complete, fresh,
 *     workspaces, unavailable, company, links }
 *   fresh       no bookings, trips, contracts or reservations yet (or sample
 *               data still loaded): a brand-new company, for the welcome tour
 *   unavailable workspaces whose checklist could not be read just now
 *   links       where the welcome tour's buttons go, or null when the company
 *               has no screen for it
 */
async function status(tenantId, { admin = null } = {}) {
  const tid = Number(tenantId);
  const tenant = await models.tenants.findByPk(tid);
  if (!tenant) throw new Error("Company not found");
  const bought = await boughtModules(tid, tenant);
  const has = (m) => bought.has(m);
  const switchedOn = workspacesOf(tenant).filter((w) => WORKSPACES[w] && modulesForWorkspaces([w]).some(has));

  const [answers, demoBatches, users] = await Promise.all([
    Promise.all(SOURCES.filter((s) => switchedOn.includes(s.ws) && has(s.module)).map(async (src) => {
      try {
        return { src, body: await runRoute(src.router(), src.path, { tenantId: tid, admin }) };
      } catch (e) {
        console.warn(`[getting-started] ${src.ws} checklist for tenant ${tid}: ${e.message}`);
        return { src, body: null };
      }
    })),
    models.demo_batches.count({ where: { tenant_id: tid } }).catch(() => 0),
    models.admin_users.count({ where: { tenant_id: tid, status: 1 } }).catch(() => 0),
  ]);

  const unavailable = answers.filter((a) => !a.body).map((a) => a.src.ws);
  const groups = [];
  const shared = {};
  let activity = 0;
  for (const { src, body } of answers) {
    if (!body) continue;
    const raws = Array.isArray(body.steps) ? body.steps : [];
    for (const k of ACTIVITY[src.ws] || []) activity += Number(raws.find((s) => s.key === k)?.count) || 0;
    const steps = [];
    for (const raw of raws) {
      if (SHARED.includes(raw.key)) { if (!shared[raw.key]) shared[raw.key] = step({ ...raw, link: COMPANY_LINK }, "company"); continue; }
      // The retail fare tables belong to the website tenant only (access.js
      // fareOwnerOnly refuses every other company), so the step could never
      // be done from anywhere else.
      if (src.ws === "fleet_ops" && raw.key === "fare_cards" && tid !== require("./access").FARE_TENANT) continue;
      const s = src.ws === "vehicle_rental" ? rentalStep(raw) : step(raw, src.ws);
      if (s) steps.push(s);
    }
    if (steps.length) groups.push({ key: src.ws, label: WORKSPACES[src.ws], steps, ...summarise(steps) });
  }

  // ---- Your company: shown once, whichever workspaces are on ----
  const companyDone = !!(tenant.legal_name && tenant.address_line1 && tenant.state && tenant.gstin);
  // Company details needs no bought module: GET /settings/company is open to
  // every signed-in user and PATCH to the company's admin (modules.js ROUTE_MAP).
  const companyLink = COMPANY_LINK;
  const company = [
    shared.company || step({
      key: "company", label: "Company & legal details", done: companyDone, link: companyLink,
      detail: companyDone ? tenant.legal_name : "Legal name, registered address, state, PAN: printed on every invoice.",
    }, "company"),
    shared.gstin || step({
      key: "gstin", label: "GSTIN (your registration)", done: !!tenant.gstin, link: companyLink,
      detail: tenant.gstin || "Your supplier GSTIN, printed on every invoice.",
    }, "company"),
  ];
  if (demoBatches > 0) {
    company.push(step({
      key: "sample_data", label: "Sample data removed", done: false, link: null,
      detail: "Sample records were loaded so you could explore. Your ZeniaFleets contact removes them before you go live; anything you added stays.",
    }, "company"));
  }
  const teamLink = has("core.roles") ? "/core/roles?add=1" : has("rental.availability") ? "/w/vehicle_rental/team" : null;
  if (teamLink) {
    company.push(step({
      key: "team", label: "Invite your team", done: users > 1, link: teamLink, count: users,
      detail: users > 1 ? `${users} people can sign in` : "Give each person their own sign-in and a role, so they see only the screens they need.",
    }, "company"));
  }
  // QA-2026-11: a placeholder ops email (the seeded admin@...local) means every
  // email copy for ops, accounts and sales owners is skipped as "no contact".
  // Shown only while one exists, so a company with real inboxes never sees it.
  const placeholders = await placeholderEmails(tid, tenant).catch(() => []);
  if (placeholders.length) {
    company.push(step({
      key: "ops_email", label: "Set a real operations email", done: false,
      link: has("core.roles") ? "/core/roles" : "/core/company",
      detail: `${placeholders.slice(0, 2).join(", ")}${placeholders.length > 2 ? ` and ${placeholders.length - 2} more` : ""} ${placeholders.length === 1 ? "is a placeholder address" : "are placeholder addresses"}: notification emails to your team are skipped until a real inbox is set.`,
    }, "company"));
  }
  groups.unshift({ key: "company", label: "Your company", steps: company, ...summarise(company) });

  const all = groups.flatMap((g) => g.steps);
  const sum = summarise(all);
  const stepOf = (g, k) => groups.find((x) => x.key === g)?.steps.find((s) => s.key === k);
  return {
    groups,
    ...sum,
    complete: !unavailable.length && sum.required_done === sum.required_total,
    fresh: demoBatches > 0 || activity === 0,
    workspaces: switchedOn,
    unavailable,
    company: {
      name: tenant.name,
      legal_name: tenant.legal_name || null,
      gstin: tenant.gstin || null,
      address: !!(tenant.address_line1 && tenant.state),
      bank: !!(tenant.bank_account_no && tenant.bank_ifsc),
    },
    links: {
      company: stepOf("company", "company")?.link || null,
      vehicle: firstLink(has("core.vehicles") && "/core/vehicles", has("gov.vehicles") && "/gov/vehicles", has("rental.availability") && "/w/vehicle_rental/compliance"),
      driver: firstLink(has("core.drivers") && "/core/drivers", has("gov.drivers") && "/gov/drivers"),
      team: teamLink,
    },
  };
}

/** QA-2026-11: the company's notification-facing emails that are not real inboxes. */
const PLACEHOLDER_RE = /@[^@]*\.(local|internal|invalid|test|example)$/i;
async function placeholderEmails(tenantId, tenant) {
  const out = new Set();
  const users = await models.admin_users.findAll({ where: { tenant_id: tenantId, status: 1 }, attributes: ["email"] });
  for (const u of users) if (u.email && PLACEHOLDER_RE.test(String(u.email).trim())) out.add(String(u.email).trim().toLowerCase());
  if (tenant?.support_email && PLACEHOLDER_RE.test(String(tenant.support_email).trim())) out.add(String(tenant.support_email).trim().toLowerCase());
  try {
    const st = await models.tenant_settings.findOne({ where: { tenant_id: tenantId }, attributes: ["support_email"] });
    if (st?.support_email && PLACEHOLDER_RE.test(String(st.support_email).trim())) out.add(String(st.support_email).trim().toLowerCase());
  } catch { /* no settings row */ }
  return [...out];
}

/* ---- a short cache for the console shell --------------------------------------
   Every signed-in user's console asks GET /settings/onboarding on load, and
   status() runs the switched-on workspace checklists (about thirty COUNT
   queries). Once a company is complete, or its admin has hidden the guide, the
   last answer is kept here for ten minutes and served without counting again.
   An open, visible checklist is always counted afresh, so a step finished on
   another screen still shows within the shell's own refresh. The Getting
   started page asks with fresh=1 and always counts. The onboarding writes and
   a company details save call invalidate(). One Map per API process: with more
   than one process the ten minutes are the bound. The handlers status() runs
   read only req.tenantId, so one answer per tenant serves every user; the
   route still shapes it per caller (admins see the steps, others the count). */
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map(); // tenantId -> { at, result }
const counters = { computed: 0, cached: 0 };

/**
 * status() through the cache. `dismissed` is the saved flag the route reads
 * from tenant_settings; `fresh` skips the cache. The answer carries
 * cached: true when it was not counted just now.
 */
async function cachedStatus(tenantId, { admin = null, fresh = false, dismissed = false } = {}) {
  const tid = Number(tenantId);
  const hit = cache.get(tid);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS && (dismissed || hit.result.complete)) {
    counters.cached += 1;
    return { ...hit.result, cached: true };
  }
  const result = await status(tid, { admin });
  counters.computed += 1;
  cache.set(tid, { at: Date.now(), result });
  if (cache.size > 2000) for (const [k, v] of cache) if (Date.now() - v.at >= CACHE_MS) cache.delete(k);
  return { ...result, cached: false };
}

/** Forget a company's cached answer (after hide, show again, tour seen, company details saved). */
function invalidate(tenantId) { cache.delete(Number(tenantId)); }

/** How often the status was counted and how often served from the cache (for tests and logs). */
const stats = () => ({ ...counters, entries: cache.size });

module.exports = { status, cachedStatus, invalidate, stats, CACHE_MS, REQUIRED, SOURCES, runRoute, placeholderEmails };
