#!/usr/bin/env node
// ZeniaFleets Control Center: API smoke test (LOCAL stack only).
//
// Walks every endpoint in docs/control-center/CONTRACT.md in the order staff
// would use them: home, price book, quotes, a lead through its stages, a trial
// tenant, its onboarding, integrations, website key, demo data, the public
// enquiry door and widget, trial extend, account changes, then cleans up.
//
//   ZC_EMAIL=staff@example ZC_PASSWORD=... node e2e/control-center/api-smoke.mjs
//
// Env:
//   ZC_EMAIL, ZC_PASSWORD   platform_admin sign-in (required; only the email is printed)
//   ZC_API                  API base, default http://localhost:5055
//   ZC_STRICT=1             count MISSING (endpoint not built yet) as a failure
//   ZC_SKIP_BOOK_WRITE=1    skip the PUT /pricing/book round trip (it re-saves the same book)
//   ZC_REPORT               JSON report path, default e2e/control-center/api-report.json
//
// Statuses: PASS, FAIL, MISSING (Express answered "Cannot METHOD /path", so the
// route is not built yet), SKIP (an earlier step it depends on did not pass).
// Exit code: 0 all good, 1 any FAIL (or MISSING with ZC_STRICT=1), 2 bad config.
//
// Never prints a password: not the staff one, not the trial admin's one-time one.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API = (process.env.ZC_API || "http://localhost:5055").replace(/\/+$/, "");
const STRICT = process.env.ZC_STRICT === "1";
const REPORT = process.env.ZC_REPORT || path.join(HERE, "api-report.json");
const ALLOWED_ORIGIN = "https://e2e.example.test";
const EVIL_ORIGIN = "https://evil.example.test";
const TS = Date.now();
const DAY = 864e5;

const CONTRACT_KPIS = ["mrr", "arr", "paying", "trials_active", "trials_ending_7d", "pipeline_value",
  "won_this_month", "won_mrr_this_month", "leads_this_month", "conversion_pct"];
const STAGES = ["new", "contacted", "demo", "trial", "proposal", "won", "lost"];
const ONBOARDING_KEYS = ["admin_signed_in", "branding", "whatsapp", "email", "sms", "first_vehicle", "first_driver",
  "first_trip_or_booking", "first_duty_slip", "website_connected", "team_invited", "demo_cleared", "live"];
const INTEGRATION_KEYS = ["whatsapp", "sms", "email", "maps", "gps", "website", "payments", "accounting", "storage"];

// ── outcome types ───────────────────────────────────────────────────────────
class Fail extends Error {}
class Missing extends Error {}
class Skip extends Error {}

const results = [];
const S = { token: null, staffEmail: null, book: null, tenantToken: null, tempPassword: null };
const created = {
  leadId: null, leadDeleted: false, spareLeadId: null, tenantId: null, slug: null, adminEmail: null,
  siteKeyId: null, siteKey: null, siteKeyDeleted: false, enquiryIds: [], demoBatchesSeen: 0, tenantDeleted: false,
};

function print(status, name, detail) {
  const tag = status.padEnd(7);
  console.log(`${tag} ${name}${detail ? `  :: ${detail}` : ""}`);
}

/** Run one check. Returns true on PASS. */
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    const d = typeof detail === "string" ? detail : "";
    results.push({ name, status: "PASS", detail: d, ms: Date.now() - t0 });
    print("PASS", name, d);
    return true;
  } catch (e) {
    const status = e instanceof Missing ? "MISSING" : e instanceof Skip ? "SKIP" : "FAIL";
    const detail = String((e && e.message) || e).slice(0, 400);
    results.push({ name, status, detail, ms: Date.now() - t0 });
    print(status, name, detail);
    return false;
  }
}

// ── http ────────────────────────────────────────────────────────────────────
async function http(method, p, { token, body, headers = {}, timeout = 30000 } = {}) {
  const h = { Accept: "application/json, application/javascript, */*", ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  if (token) h.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(API + p, {
      method, headers: h, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout), redirect: "manual",
    });
  } catch (e) {
    throw new Fail(`${method} ${p}: no answer from ${API} (${e?.cause?.code || e?.name || e?.message})`);
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  // Express's own 404 page ("Cannot GET /x") means the route does not exist yet.
  // A JSON 404 ({ok:false,message}) is the app answering, so it is NOT missing.
  const missing = res.status === 404 && /Cannot (GET|POST|PUT|PATCH|DELETE|OPTIONS) \//.test(text);
  return { method, path: p, status: res.status, json, text, type: res.headers.get("content-type") || "", headers: res.headers, missing };
}
const P = (method, p, o = {}) => http(method, `/admin/v1/platform${p}`, { token: S.token, ...o });

const why = (r) => (r.json?.message ? `: ${r.json.message}` : !r.json && r.text ? `: ${r.text.replace(/\s+/g, " ").slice(0, 120)}` : "");
function expect(r, ...codes) {
  if (r.missing) throw new Missing(`${r.method} ${r.path} is not implemented yet (Express 404)`);
  if (!codes.includes(r.status)) throw new Fail(`${r.method} ${r.path} returned ${r.status}, expected ${codes.join(" or ")}${why(r)}`);
  return r.json || {};
}
function assert(cond, message) { if (!cond) throw new Fail(message); }
function need(v, what) { if (v === null || v === undefined || v === false) throw new Skip(`needs ${what} from an earlier step`); return v; }
const isInt = (n) => Number.isInteger(n);
const near = (a, b, tol = 1) => Math.abs(Number(a) - Number(b)) <= tol;

// ── local price maths (mirrors the contract: graduated slabs, upto cumulative) ──
export function graduated(units, included, slabs) {
  let amount = 0, prev = included || 0;
  for (const s of slabs || []) {
    const cap = s.upto == null ? Infinity : s.upto;
    if (cap <= prev) continue;
    if (units >= cap) { amount += (cap - prev) * s.price; prev = cap; continue; }
    amount += Math.max(0, units - prev) * s.price;
    break;
  }
  return amount;
}
export function expectedWorkspaceMonthly(book, key, units) {
  const w = (book?.workspaces || []).find((x) => x.key === key);
  if (!w) return null;
  let sub = (w.base_monthly || 0) + graduated(units, w.included_units || 0, w.slabs);
  if (w.min_monthly && sub < w.min_monthly) sub = w.min_monthly;
  return sub;
}
export function expectedBundleMonthly(book, key, units) {
  const b = (book?.bundles || []).find((x) => x.key === key);
  if (!b) return null;
  const anchor = (book.workspaces || []).find((w) => w.key === b.slab_from);
  return (b.base_monthly || 0) + graduated(units, b.included_units || 0, b.slabs || anchor?.slabs || []);
}
const quoteOf = (j) => (j && j.quote && typeof j.quote.monthly === "number" ? j.quote : j);

// ════════════════════════════════════════════════════════════════════════════
export async function main() {
  const email = process.env.ZC_EMAIL, password = process.env.ZC_PASSWORD;
  if (!email || !password) {
    console.error("Set ZC_EMAIL and ZC_PASSWORD (a platform_admin account on the LOCAL API). Nothing was run.");
    return 2;
  }
  if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(API)) {
    console.error(`ZC_API is ${API}. This script creates and changes data, so it only runs against localhost. Nothing was run.`);
    return 2;
  }
  S.staffEmail = email;
  console.log(`ZeniaFleets Control Center API smoke`);
  console.log(`API ${API}   staff ${email}   run e2e-${TS}\n`);

  try {
    await run(email, password);
  } finally {
    await cleanup();
  }
  return summarise();
}

async function run(email, password) {
  // ── reachability and sign-in ──────────────────────────────────────────────
  const up = await check("API is up (GET /health)", async () => {
    const j = expect(await http("GET", "/health"), 200);
    assert(j.ok === true, "health did not say ok");
    return `doc storage ${j.doc_storage || "?"}`;
  });
  if (!up) return;

  const signedIn = await check("platform sign-in (POST /admin/v1/auth/platform_login)", async () => {
    const r = await http("POST", "/admin/v1/auth/platform_login", { body: { email, password } });
    const j = expect(r, 200);
    assert(typeof j.token === "string" && j.token.length > 20, "no token in the answer");
    assert(j.user?.role === "platform_admin", `user role is ${j.user?.role}, expected platform_admin`);
    S.token = j.token;
    return `signed in as ${j.user?.email || email}`;
  });
  if (!signedIn) return;

  await check("no token is refused on /platform/home (401)", async () => {
    expect(await http("GET", "/admin/v1/platform/home"), 401);
  });

  // ── home ──────────────────────────────────────────────────────────────────
  await check("GET /platform/home", async () => {
    const j = expect(await P("GET", "/home"), 200);
    for (const k of CONTRACT_KPIS) assert(typeof j.kpis?.[k] === "number" && Number.isFinite(j.kpis[k]), `kpis.${k} is not a number`);
    assert(Array.isArray(j.funnel), "funnel is not a list");
    assert(j.funnel.map((f) => f.stage).join() === STAGES.join(), `funnel stages are ${j.funnel.map((f) => f.stage).join(",")}`);
    for (const k of ["follow_ups_due", "trials_ending", "onboarding_stuck", "unpaid_invoices"]) assert(Array.isArray(j[k]), `${k} is not a list`);
    return `mrr ${j.kpis.mrr}, paying ${j.kpis.paying}, trials ${j.kpis.trials_active}, pipeline ${j.kpis.pipeline_value}`;
  });

  // ── pricing ───────────────────────────────────────────────────────────────
  await check("GET /platform/pricing/book", async () => {
    const j = expect(await P("GET", "/pricing/book"), 200);
    const b = j.book;
    assert(b && typeof b === "object", "no book in the answer");
    assert(b.currency === "INR", `currency is ${b.currency}`);
    assert(isInt(b.gst_pct), "gst_pct is not a whole number");
    assert(Array.isArray(b.workspaces) && b.workspaces.length, "no workspaces in the book");
    for (const w of b.workspaces) {
      assert(Array.isArray(w.slabs) && w.slabs.length, `${w.key} has no slabs`);
      assert(w.slabs[w.slabs.length - 1].upto === null, `${w.key}: last slab must have upto null`);
    }
    assert(b.workspaces.some((w) => w.key === "fleet_ops"), "fleet_ops missing from the book");
    assert(b.terms && isInt(b.terms.trial_days), "terms.trial_days missing");
    S.book = b;
    return `${b.workspaces.length} workspaces, ${(b.bundles || []).length} bundles, GST ${b.gst_pct}%`;
  });

  await check("PUT /platform/pricing/book refuses a bad book (400)", async () => {
    const book = JSON.parse(JSON.stringify(need(S.book, "the price book")));
    const fo = book.workspaces.find((w) => w.key === "fleet_ops");
    fo.slabs = [{ upto: 50, price: 129 }, { upto: 20, price: 99 }, { upto: null, price: 79 }]; // not ascending
    const j = expect(await P("PUT", "/pricing/book", { body: { book } }), 400);
    return j.message || "refused";
  });

  if (process.env.ZC_SKIP_BOOK_WRITE === "1") {
    results.push({ name: "PUT /platform/pricing/book round trip", status: "SKIP", detail: "ZC_SKIP_BOOK_WRITE=1" });
    print("SKIP", "PUT /platform/pricing/book round trip", "ZC_SKIP_BOOK_WRITE=1");
  } else {
    await check("PUT /platform/pricing/book round trip (same book saved back)", async () => {
      const book = JSON.parse(JSON.stringify(need(S.book, "the price book")));
      const j = expect(await P("PUT", "/pricing/book", { body: { book, reason: "e2e api-smoke round trip, no change" } }), 200);
      assert(j.book?.gst_pct === book.gst_pct, "gst_pct changed on a round trip");
      const a = JSON.stringify(book.workspaces.map((w) => [w.key, w.base_monthly, w.slabs]));
      const b = JSON.stringify((j.book?.workspaces || []).map((w) => [w.key, w.base_monthly, w.slabs]));
      assert(a === b, "workspace prices changed on a round trip");
      return `updated_by ${j.book?.updated_by || "?"}`;
    });
  }

  await check("POST /platform/pricing/quote: Fleet Ops, 25 cabs, monthly = 2934", async () => {
    const body = { items: [{ workspace: "fleet_ops", units: 25 }], bundle: null, cycle: "monthly", setup: "none" };
    const q = quoteOf(expect(await P("POST", "/pricing/quote", { body }), 200));
    assert(q.monthly === 2934, `monthly is ${q.monthly}, expected 2934`);
    assert(Array.isArray(q.lines) && q.lines.length, "no quote lines");
    const recurring = q.lines.filter((l) => !l.one_time).reduce((a, l) => a + (l.amount || 0), 0);
    assert(recurring === q.monthly, `lines add up to ${recurring}, monthly says ${q.monthly}`);
    const gstPct = S.book?.gst_pct ?? 18;
    assert(q.gst === Math.round((q.monthly * gstPct) / 100), `gst is ${q.gst}, expected ${Math.round((q.monthly * gstPct) / 100)}`);
    assert(q.first_invoice === q.monthly + (q.setup_fee || 0) + q.gst, `first_invoice ${q.first_invoice} != monthly + setup + gst`);
    const free = S.book?.terms?.annual_free_months;
    if (isInt(free)) assert(q.yearly === q.monthly * (12 - free), `yearly ${q.yearly} != monthly x ${12 - free}`);
    return `monthly ${q.monthly}, gst ${q.gst}, first invoice ${q.first_invoice}, yearly ${q.yearly}`;
  });

  await check("POST /platform/pricing/quote: Employee Transport, 300 employees", async () => {
    const body = { items: [{ workspace: "corporate_live", units: 300 }], bundle: null, cycle: "monthly", setup: "none" };
    const q = quoteOf(expect(await P("POST", "/pricing/quote", { body }), 200));
    const want = expectedWorkspaceMonthly(need(S.book, "the price book"), "corporate_live", 300);
    assert(want !== null, "corporate_live is not in the price book");
    assert(q.monthly === want, `monthly is ${q.monthly}, the book says ${want}`);
    return `monthly ${q.monthly} (book says ${want})`;
  });

  await check("POST /platform/pricing/quote: yearly with assisted setup", async () => {
    const body = { items: [{ workspace: "fleet_ops", units: 25 }], cycle: "yearly", setup: "assisted" };
    const q = quoteOf(expect(await P("POST", "/pricing/quote", { body }), 200));
    const t = need(S.book, "the price book").terms || {};
    const wantSetup = t.setup?.assisted_free_on_annual ? 0 : (t.setup?.assisted || 0);
    assert(q.cycle === "yearly", `cycle is ${q.cycle}`);
    assert(q.setup_fee === wantSetup, `setup_fee is ${q.setup_fee}, expected ${wantSetup}`);
    const wantGst = Math.round(((q.yearly + q.setup_fee) * (S.book.gst_pct ?? 18)) / 100);
    assert(q.gst === wantGst, `gst on a yearly quote is ${q.gst}, expected ${wantGst}`);
    return `yearly ${q.yearly}, setup ${q.setup_fee}, first invoice ${q.first_invoice}`;
  });

  await check("POST /platform/pricing/quote: Operator bundle, 25 cabs", async () => {
    const book = need(S.book, "the price book");
    const bundle = (book.bundles || []).find((b) => b.key === "operator") || (book.bundles || [])[0];
    if (!bundle) throw new Skip("the book has no bundles");
    const body = { items: [{ workspace: bundle.slab_from || "fleet_ops", units: 25 }], bundle: bundle.key, cycle: "monthly", setup: "none" };
    const q = quoteOf(expect(await P("POST", "/pricing/quote", { body }), 200));
    const want = expectedBundleMonthly(book, bundle.key, 25);
    assert(q.monthly === want, `monthly is ${q.monthly}, the book says ${want}`);
    return `${bundle.key}: monthly ${q.monthly}`;
  });

  await check("POST /platform/pricing/quote refuses an unknown workspace (400)", async () => {
    expect(await P("POST", "/pricing/quote", { body: { items: [{ workspace: "no_such_ws", units: 3 }], cycle: "monthly" } }), 400);
  });

  // ── sales: one lead from first touch to trial ─────────────────────────────
  const company = `E2E Test Travels ${TS}`;
  await check("POST /platform/sales/leads without a company is refused (400)", async () => {
    expect(await P("POST", "/sales/leads", { body: { contact_name: "Nobody" } }), 400);
  });

  await check("POST /platform/sales/leads (create the E2E lead)", async () => {
    const body = {
      company, contact_name: "E2E Contact", phone: "9000000001", email: `e2e-lead+${TS}@example.test`,
      city: "Pune", state: "Maharashtra", fleet_size: 25, segment: "taxi", workspaces: ["fleet_ops"],
      source: "website", notes: "Created by e2e/control-center/api-smoke.mjs. Safe to delete.",
    };
    const j = expect(await P("POST", "/sales/leads", { body }), 200, 201);
    assert(isInt(j.lead?.id), "no lead id in the answer");
    created.leadId = j.lead.id;
    assert(j.lead.company === company, `company is "${j.lead.company}"`);
    assert(j.lead.stage === "new", `new lead stage is ${j.lead.stage}, expected new`);
    return `lead #${j.lead.id}`;
  });

  await check("GET /platform/sales/leads?q= finds the lead", async () => {
    const id = need(created.leadId, "the lead");
    const j = expect(await P("GET", `/sales/leads?q=${encodeURIComponent(company)}`), 200);
    assert(Array.isArray(j.leads), "leads is not a list");
    assert(j.leads.some((l) => l.id === id), `lead #${id} not in the search result`);
    return `${j.leads.length} match(es)`;
  });

  await check("GET /platform/sales/leads?stage=new&segment=taxi filters", async () => {
    const id = need(created.leadId, "the lead");
    const j = expect(await P("GET", "/sales/leads?stage=new&segment=taxi"), 200);
    assert(j.leads.every((l) => l.stage === "new" && l.segment === "taxi"), "filter returned leads of another stage or segment");
    assert(j.leads.some((l) => l.id === id), `lead #${id} missing from its own stage`);
  });

  await check("GET /platform/sales/leads/:id", async () => {
    const id = need(created.leadId, "the lead");
    const j = expect(await P("GET", `/sales/leads/${id}`), 200);
    assert(j.lead?.id === id, "wrong lead");
    assert(Array.isArray(j.activities), "activities is not a list");
    assert(j.tenant === null, "a brand new lead already has a tenant");
    return `${j.activities.length} activity row(s)`;
  });

  await check("PATCH /platform/sales/leads/:id (edit fields)", async () => {
    const id = need(created.leadId, "the lead");
    const body = { contact_name: "E2E Contact Updated", fleet_size: 30, city: "Mumbai", next_action: "Call back", next_action_at: new Date(Date.now() + DAY).toISOString() };
    const j = expect(await P("PATCH", `/sales/leads/${id}`, { body }), 200);
    assert(j.lead?.contact_name === body.contact_name, "contact_name not saved");
    assert(j.lead?.fleet_size === 30, `fleet_size is ${j.lead?.fleet_size}`);
    assert(j.lead?.next_action === "Call back", "next_action not saved");
  });

  await check("PATCH /platform/sales/leads/:id refuses a bad segment (400)", async () => {
    const id = need(created.leadId, "the lead");
    expect(await P("PATCH", `/sales/leads/${id}`, { body: { segment: "spaceships" } }), 400);
  });

  await check("POST /platform/sales/leads/:id/activities (log a call)", async () => {
    const id = need(created.leadId, "the lead");
    const body = { kind: "call", summary: "E2E: intro call, interested in Fleet Ops", outcome: "interested", next_action: "Book a demo", next_action_at: new Date(Date.now() + 2 * DAY).toISOString() };
    const j = expect(await P("POST", `/sales/leads/${id}/activities`, { body }), 200, 201);
    assert(j.activity?.kind === "call", `activity kind is ${j.activity?.kind}`);
    assert(j.activity?.lead_id === id, "activity is on another lead");
    assert(j.lead?.next_action === "Book a demo", "next_action from the activity not saved on the lead");
  });

  await check("POST /platform/sales/leads/:id/activities refuses an unknown kind (400)", async () => {
    const id = need(created.leadId, "the lead");
    expect(await P("POST", `/sales/leads/${id}/activities`, { body: { kind: "telepathy", summary: "x" } }), 400);
  });

  for (const stage of ["contacted", "demo"]) {
    await check(`PATCH /platform/sales/leads/:id stage -> ${stage}`, async () => {
      const id = need(created.leadId, "the lead");
      const j = expect(await P("PATCH", `/sales/leads/${id}`, { body: { stage } }), 200);
      assert(j.lead?.stage === stage, `stage is ${j.lead?.stage}`);
    });
  }

  await check("PATCH stage -> lost without lost_reason is refused (400)", async () => {
    const id = need(created.leadId, "the lead");
    expect(await P("PATCH", `/sales/leads/${id}`, { body: { stage: "lost" } }), 400);
  });

  await check("stage moves are logged as kind:\"stage\" activities", async () => {
    const id = need(created.leadId, "the lead");
    const j = expect(await P("GET", `/sales/leads/${id}`), 200);
    const stageRows = (j.activities || []).filter((a) => a.kind === "stage");
    assert(stageRows.length >= 2, `only ${stageRows.length} stage row(s) logged`);
    assert(j.lead?.stage === "demo", `lead is in ${j.lead?.stage}, expected demo`);
    return `${stageRows.length} stage row(s)`;
  });

  await check("POST /platform/sales/leads/:id/quote saves a quote on the lead", async () => {
    const id = need(created.leadId, "the lead");
    const body = { items: [{ workspace: "fleet_ops", units: 25 }], bundle: null, cycle: "monthly", setup: "none" };
    const j = expect(await P("POST", `/sales/leads/${id}/quote`, { body }), 200);
    assert(j.quote?.monthly === 2934, `quote monthly is ${j.quote?.monthly}, expected 2934`);
    assert(j.lead?.value_monthly === j.quote.monthly, `lead value_monthly ${j.lead?.value_monthly} != quote ${j.quote.monthly}`);
    assert(j.lead?.quote && typeof j.lead.quote === "object", "quote not stored on the lead");
    return `value_monthly ${j.lead.value_monthly}`;
  });

  await check("GET /platform/sales/board", async () => {
    const id = need(created.leadId, "the lead");
    const j = expect(await P("GET", "/sales/board"), 200);
    assert(Array.isArray(j.stages), "stages is not a list");
    assert(j.stages.map((s) => s.key).join() === STAGES.join(), `board columns are ${j.stages.map((s) => s.key).join(",")}`);
    for (const s of j.stages) {
      assert(Array.isArray(s.leads), `${s.key}: leads is not a list`);
      assert(s.count === s.leads.length, `${s.key}: count ${s.count} but ${s.leads.length} card(s)`);
      const sum = s.leads.reduce((a, l) => a + (l.value_monthly || 0), 0);
      assert(s.value_monthly === sum, `${s.key}: header total ${s.value_monthly} but cards add up to ${sum}`);
    }
    const col = j.stages.find((s) => s.leads.some((l) => l.id === id));
    assert(col?.key === "demo", `lead #${id} is in column ${col?.key || "none"}, expected demo`);
    return j.stages.map((s) => `${s.key} ${s.count}`).join(", ");
  });

  await check("a lead with no tenant can be deleted (spare lead)", async () => {
    const c = expect(await P("POST", "/sales/leads", { body: { company: `E2E Spare Lead ${TS}`, notes: "Created and deleted by api-smoke.mjs" } }), 200, 201);
    created.spareLeadId = c.lead?.id ?? null;
    need(created.spareLeadId, "the spare lead");
    expect(await P("DELETE", `/sales/leads/${created.spareLeadId}`), 200);
    const gone = await P("GET", `/sales/leads/${created.spareLeadId}`);
    assert(gone.status === 404, `deleted lead still answers ${gone.status}`);
    created.spareLeadId = null;
  });

  // ── start a trial ─────────────────────────────────────────────────────────
  const slug = `e2e-${TS}`;
  const adminEmail = `e2e+${TS}@example.test`;
  let trialStartedDemo = null;
  await check("POST /platform/sales/leads/:id/start-trial", async () => {
    const id = need(created.leadId, "the lead");
    const body = { slug, tenant_name: company, admin_name: "E2E Admin", admin_email: adminEmail, trial_days: 14, demo_data: true, workspaces: ["fleet_ops"] };
    const r = await P("POST", `/sales/leads/${id}/start-trial`, { body, timeout: 120000 });
    const j = expect(r, 200, 201);
    assert(isInt(j.tenant_id), "no tenant_id in the answer");
    created.tenantId = j.tenant_id;
    created.slug = j.slug || slug;
    created.adminEmail = j.admin_email || adminEmail;
    assert(j.slug === slug, `slug is ${j.slug}, asked for ${slug}`);
    assert(String(j.admin_email || "").toLowerCase() === adminEmail.toLowerCase(), `admin_email is ${j.admin_email}`);
    assert(typeof j.temp_password === "string" && j.temp_password.length >= 8, "no one-time password returned");
    S.tempPassword = j.temp_password; // kept in memory only, never printed or written
    assert(j.lead?.stage === "trial", `lead stage is ${j.lead?.stage}, expected trial`);
    assert(j.lead?.tenant_id === j.tenant_id, "lead not linked to the new tenant");
    trialStartedDemo = j.demo || null;
    return `tenant #${j.tenant_id} slug ${j.slug}, admin ${j.admin_email}`;
  });

  await check("start-trial twice on the same lead is refused (409)", async () => {
    const id = need(created.leadId, "the lead"); need(created.tenantId, "the trial tenant");
    const body = { slug: `${slug}-again`, admin_name: "E2E Admin", admin_email: `e2e-again+${TS}@example.test`, demo_data: false };
    expect(await P("POST", `/sales/leads/${id}/start-trial`, { body }), 409);
  });

  await check("GET /platform/sales/leads/:id shows the linked tenant", async () => {
    const id = need(created.leadId, "the lead"), tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("GET", `/sales/leads/${id}`), 200);
    assert(j.tenant?.id === tid, `tenant on the lead is ${j.tenant?.id}`);
    assert(j.tenant?.slug === created.slug, `tenant slug on the lead is ${j.tenant?.slug}`);
  });

  let daysLeftBefore = null;
  await check("GET /platform/tenants rows carry the Control Center fields", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("GET", "/tenants"), 200);
    const row = (j.tenants || []).find((t) => t.id === tid);
    assert(row, `tenant #${tid} not in the list`);
    for (const k of ["account_type", "trial_ends_at", "trial_days_left", "onboarding_progress", "lead_id"]) assert(k in row, `row has no ${k}`);
    assert(row.account_type === "trial", `account_type is ${row.account_type}`);
    assert(isInt(row.trial_days_left) && row.trial_days_left >= 13 && row.trial_days_left <= 14, `trial_days_left is ${row.trial_days_left}, expected 13 or 14`);
    assert(row.lead_id === created.leadId, `lead_id is ${row.lead_id}`);
    assert(row.onboarding_progress === null || (row.onboarding_progress >= 0 && row.onboarding_progress <= 100), `onboarding_progress is ${row.onboarding_progress}`);
    daysLeftBefore = row.trial_days_left;
    return `trial, ${row.trial_days_left} days left, onboarding ${row.onboarding_progress}%`;
  });

  await check("GET /platform/tenants/:id still works for the new tenant", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("GET", `/tenants/${tid}`), 200);
    assert(j.tenant?.slug === created.slug, "wrong tenant");
  });

  // ── onboarding, integrations ──────────────────────────────────────────────
  await check("GET /platform/tenants/:id/onboarding", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("GET", `/tenants/${tid}/onboarding`), 200);
    assert(Array.isArray(j.steps), "steps is not a list");
    const keys = j.steps.map((s) => s.key);
    const missing = ONBOARDING_KEYS.filter((k) => !keys.includes(k));
    assert(!missing.length, `steps missing: ${missing.join(", ")}`);
    for (const s of j.steps) assert(typeof s.done === "boolean" && s.label, `step ${s.key} needs label and boolean done`);
    assert(isInt(j.progress) && j.progress >= 0 && j.progress <= 100, `progress is ${j.progress}`);
    return `progress ${j.progress}%`;
  });

  await check("PATCH /platform/tenants/:id/onboarding (owner, target, notes)", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const target = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
    const j = expect(await P("PATCH", `/tenants/${tid}/onboarding`, { body: { owner: S.staffEmail, go_live_target: target, notes: "E2E onboarding note" } }), 200);
    assert(j.owner === S.staffEmail, `owner is ${j.owner}`);
    assert(String(j.go_live_target || "").startsWith(target), `go_live_target is ${j.go_live_target}`);
    assert(j.notes === "E2E onboarding note", "notes not saved");
  });

  await check("GET /platform/tenants/:id/integrations", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("GET", `/tenants/${tid}/integrations`), 200);
    assert(Array.isArray(j.items), "items is not a list");
    const keys = j.items.map((i) => i.key);
    const missing = INTEGRATION_KEYS.filter((k) => !keys.includes(k));
    assert(!missing.length, `integrations missing: ${missing.join(", ")}`);
    for (const i of j.items) assert(["ok", "warn", "off"].includes(i.status), `${i.key} status is ${i.status}`);
    const web = j.items.find((i) => i.key === "website");
    assert(web.status === "off", `website is ${web.status} before any key exists, expected off`);
    return j.items.map((i) => `${i.key}:${i.status}`).join(" ");
  });

  // ── website key ───────────────────────────────────────────────────────────
  await check("GET /platform/tenants/:id/site-keys (none yet)", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("GET", `/tenants/${tid}/site-keys`), 200);
    assert(Array.isArray(j.keys), "keys is not a list");
    assert(j.keys.length === 0, `a new tenant already has ${j.keys.length} key(s)`);
    assert(typeof j.embed === "string", "embed is not a string");
  });

  await check("POST site-keys refuses an address with a path (400)", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    expect(await P("POST", `/tenants/${tid}/site-keys`, { body: { label: "bad", allowed_origins: [`${ALLOWED_ORIGIN}/contact`] } }), 400);
  });

  await check("POST /platform/tenants/:id/site-keys (allowed_origins e2e.example.test)", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("POST", `/tenants/${tid}/site-keys`, { body: { label: "E2E website", allowed_origins: [ALLOWED_ORIGIN] } }), 200, 201);
    const k = j.key || j;
    assert(isInt(k.id), "no key id");
    assert(/^zf_pk_[0-9a-f]+$/.test(k.public_key || ""), `public_key looks wrong: ${k.public_key}`);
    assert(JSON.stringify(k.allowed_origins) === JSON.stringify([ALLOWED_ORIGIN]), `allowed_origins is ${JSON.stringify(k.allowed_origins)}`);
    assert(k.active === true, "new key is not active");
    created.siteKeyId = k.id;
    created.siteKey = k.public_key;
    return `key #${k.id} ${k.public_key}`;
  });

  await check("GET site-keys lists the key with an embed snippet", async () => {
    const tid = need(created.tenantId, "the trial tenant"), key = need(created.siteKey, "the website key");
    const j = expect(await P("GET", `/tenants/${tid}/site-keys`), 200);
    assert(j.keys.some((k) => k.public_key === key), "new key not listed");
    assert(j.embed.includes(key) && j.embed.includes("zf-enquiry"), "embed snippet does not carry the key and the zf-enquiry div");
  });

  await check("PATCH /platform/site-keys/:keyId (rename)", async () => {
    const kid = need(created.siteKeyId, "the website key");
    const j = expect(await P("PATCH", `/site-keys/${kid}`, { body: { label: "E2E website renamed" } }), 200);
    assert((j.key || j).label === "E2E website renamed", "label not saved");
  });

  // ── demo data ─────────────────────────────────────────────────────────────
  await check("GET /platform/tenants/:id/demo", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("GET", `/tenants/${tid}/demo`), 200);
    assert(Array.isArray(j.batches), "batches is not a list");
    created.demoBatchesSeen = j.batches.length;
    if (trialStartedDemo?.batch) assert(j.batches.length >= 1, "start-trial reported a demo batch but none is listed");
    for (const b of j.batches) assert(isInt(b.id) && Array.isArray(b.workspaces), "batch needs id and workspaces");
    const skipped = (trialStartedDemo?.skipped || []).map((s) => s.workspace).join(", ");
    return `${j.batches.length} batch(es)${skipped ? `, skipped: ${skipped}` : ""}`;
  });

  await check("POST /platform/tenants/:id/demo on a trial adds a batch", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("POST", `/tenants/${tid}/demo`, { body: { workspaces: ["fleet_ops"] }, timeout: 120000 }), 200, 201);
    assert(Array.isArray(j.batches), "batches is not a list");
    if (j.batch) assert(j.batches.length === created.demoBatchesSeen + 1, `expected ${created.demoBatchesSeen + 1} batch(es), got ${j.batches.length}`);
    created.demoBatchesSeen = j.batches.length;
    return j.batch ? `batch #${j.batch.id}` : `no batch (${(j.skipped || []).map((s) => s.reason).join("; ") || "nothing to seed"})`;
  });

  // ── trial extend, account ─────────────────────────────────────────────────
  await check("POST /platform/tenants/:id/trial/extend refuses 0 days (400)", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    expect(await P("POST", `/tenants/${tid}/trial/extend`, { body: { days: 0 } }), 400);
  });

  await check("POST /platform/tenants/:id/trial/extend 7 days", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("POST", `/tenants/${tid}/trial/extend`, { body: { days: 7 } }), 200);
    assert(j.trial_ends_at, "no trial_ends_at in the answer");
    if (daysLeftBefore != null && j.trial_days_left != null) {
      assert(near(j.trial_days_left, daysLeftBefore + 7), `days left went ${daysLeftBefore} -> ${j.trial_days_left}, expected +7`);
    }
    return `${daysLeftBefore ?? "?"} -> ${j.trial_days_left ?? "?"} days left`;
  });

  await check("PATCH /platform/tenants/:id/account (trial end date)", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const ends = new Date(Date.now() + 25 * DAY).toISOString();
    const j = expect(await P("PATCH", `/tenants/${tid}/account`, { body: { account_type: "trial", trial_ends_at: ends, reason: "e2e api-smoke" } }), 200);
    assert(j.account_type === "trial", `account_type is ${j.account_type}`);
    if (j.trial_days_left != null) assert(near(j.trial_days_left, 25), `trial_days_left is ${j.trial_days_left}, expected about 25`);
  });

  await check("PATCH account refuses an unknown account_type (400)", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    expect(await P("PATCH", `/tenants/${tid}/account`, { body: { account_type: "vip" } }), 400);
  });

  // ── the trial admin's own (tenant realm) session ──────────────────────────
  await check("trial admin signs in through the tenant door (POST /admin/v1/auth/login)", async () => {
    const em = need(created.adminEmail, "the trial admin"); const pw = need(S.tempPassword, "the one-time password");
    const j = expect(await http("POST", "/admin/v1/auth/login", { body: { email: em, password: pw } }), 200);
    assert(typeof j.token === "string", "no token");
    assert(j.user?.tenant_id === created.tenantId, `token is for tenant ${j.user?.tenant_id}`);
    S.tenantToken = j.token;
    return `signed in as ${em}`;
  });

  await check("tenant token is valid on its own console (GET /admin/v1/me 200)", async () => {
    const t = need(S.tenantToken, "the tenant token");
    expect(await http("GET", "/admin/v1/me", { token: t }), 200);
  });

  for (const p of ["/home", "/sales/leads", "/tenants", "/pricing/book"]) {
    await check(`tenant token is refused on /admin/v1/platform${p} (403)`, async () => {
      const t = need(S.tenantToken, "the tenant token");
      const r = await http("GET", `/admin/v1/platform${p}`, { token: t });
      expect(r, 403);
      return r.json?.code || r.json?.message || "";
    });
  }

  await check("onboarding marks admin_signed_in after that sign-in", async () => {
    const tid = need(created.tenantId, "the trial tenant"); need(S.tenantToken, "the tenant sign-in");
    const j = expect(await P("GET", `/tenants/${tid}/onboarding`), 200);
    const step = (j.steps || []).find((s) => s.key === "admin_signed_in");
    assert(step?.done === true, `admin_signed_in is ${step?.done} (${step?.detail || ""})`);
  });

  // ── public enquiry door and widget ────────────────────────────────────────
  const intakeBody = { name: "E2E Visitor", email: `e2e-visitor+${TS}@example.test`, city: "Pune", message: "E2E test enquiry, safe to delete" };
  await check("OPTIONS /intake/v1/inquiry preflight from the allowed origin (204 + CORS)", async () => {
    const key = need(created.siteKey, "the website key");
    const r = await http("OPTIONS", `/intake/v1/inquiry?site_key=${key}`, { headers: { Origin: ALLOWED_ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-site-key" } });
    expect(r, 204, 200);
    assert(r.headers.get("access-control-allow-origin") === ALLOWED_ORIGIN, `Access-Control-Allow-Origin is ${r.headers.get("access-control-allow-origin")}`);
  });

  await check("OPTIONS preflight from another origin is refused (403)", async () => {
    const key = need(created.siteKey, "the website key");
    const r = await http("OPTIONS", `/intake/v1/inquiry?site_key=${key}`, { headers: { Origin: EVIL_ORIGIN, "Access-Control-Request-Method": "POST" } });
    expect(r, 403);
    assert(!r.headers.get("access-control-allow-origin"), "a CORS allow header was sent to the wrong origin");
  });

  await check("POST /intake/v1/inquiry with X-Site-Key from https://e2e.example.test is accepted", async () => {
    const key = need(created.siteKey, "the website key");
    const r = await http("POST", "/intake/v1/inquiry", { body: intakeBody, headers: { "X-Site-Key": key, Origin: ALLOWED_ORIGIN } });
    const j = expect(r, 200, 201);
    assert(j.ok === true, `answer says ok=${j.ok}${why(r)}`);
    const eid = j.enquiry_id ?? j.inquiry_id;
    if (eid != null) created.enquiryIds.push({ id: eid, stored_in: j.stored_in || "rental_inquiries" });
    return `stored in ${j.stored_in || "rental_inquiries"} #${eid ?? "?"}`;
  });

  await check("POST /intake/v1/inquiry from https://evil.example.test is refused (403)", async () => {
    const key = need(created.siteKey, "the website key");
    expect(await http("POST", "/intake/v1/inquiry", { body: intakeBody, headers: { "X-Site-Key": key, Origin: EVIL_ORIGIN } }), 403);
  });

  await check("POST /intake/v1/inquiry with the key but no Origin is refused (403)", async () => {
    const key = need(created.siteKey, "the website key");
    expect(await http("POST", "/intake/v1/inquiry", { body: intakeBody, headers: { "X-Site-Key": key } }), 403);
  });

  await check("site key counts the use; integrations show the website as ok", async () => {
    const tid = need(created.tenantId, "the trial tenant"), key = need(created.siteKey, "the website key");
    if (!created.enquiryIds.length) throw new Skip("no accepted enquiry to count");
    const k = (expect(await P("GET", `/tenants/${tid}/site-keys`), 200).keys || []).find((x) => x.public_key === key);
    assert(k && k.uses >= 1, `uses is ${k?.uses}`);
    assert(k.last_used_at, "last_used_at not set");
    const web = (expect(await P("GET", `/tenants/${tid}/integrations`), 200).items || []).find((i) => i.key === "website");
    assert(web?.status === "ok", `website integration is ${web?.status}`);
    return `uses ${k.uses}`;
  });

  await check("GET /widget/v1/enquiry.js?key=... returns JavaScript", async () => {
    const key = need(created.siteKey, "the website key");
    const r = await http("GET", `/widget/v1/enquiry.js?key=${key}`);
    expect(r, 200);
    assert(/javascript/i.test(r.type), `content-type is ${r.type}`);
    assert(r.text.includes("zf-enquiry"), "script does not mention the zf-enquiry div");
    assert(r.text.includes(key), "script does not carry its key");
    assert(!/^\s*</.test(r.text), "body looks like HTML, not JavaScript");
    return `${r.text.length} bytes`;
  });

  await check("GET /widget/v1/enquiry.js with an unknown key is not served (404 JavaScript)", async () => {
    const r = await http("GET", `/widget/v1/enquiry.js?key=zf_pk_${"0".repeat(24)}`);
    expect(r, 404);
    assert(/javascript/i.test(r.type), `content-type is ${r.type}, expected JavaScript so the host page does not break`);
  });

  await check("a switched-off key is refused by intake and the widget", async () => {
    const kid = need(created.siteKeyId, "the website key"), key = need(created.siteKey, "the website key");
    expect(await P("PATCH", `/site-keys/${kid}`, { body: { active: false } }), 200);
    expect(await http("POST", "/intake/v1/inquiry", { body: intakeBody, headers: { "X-Site-Key": key, Origin: ALLOWED_ORIGIN } }), 403);
    const w = await http("GET", `/widget/v1/enquiry.js?key=${key}`);
    assert(w.status === 404, `widget answered ${w.status} for a switched-off key`);
  });

  // ── convert, then suspend ─────────────────────────────────────────────────
  await check("convert is refused while demo data is still there (409)", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const body = { quote: { items: [{ workspace: "fleet_ops", units: 25 }], cycle: "monthly", setup: "none" } };
    const r = await P("POST", `/tenants/${tid}/trial/convert`, { body });
    expect(r, 409);
    assert(/demo data/i.test(r.json?.message || ""), `message was: ${r.json?.message}`);
  });

  await check("DELETE /platform/tenants/:id/demo before converting", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    expect(await P("DELETE", `/tenants/${tid}/demo`, { timeout: 120000 }), 200);
    const after = expect(await P("GET", `/tenants/${tid}/demo`), 200);
    assert((after.batches || []).length === 0, `${after.batches.length} demo batch(es) left`);
  });

  await check("POST /platform/tenants/:id/trial/convert with a quote", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const body = { quote: { items: [{ workspace: "fleet_ops", units: 25 }], cycle: "monthly", setup: "none" } };
    const j = expect(await P("POST", `/tenants/${tid}/trial/convert`, { body }), 200);
    assert(j.subscription?.account_type === "paying", `account_type is ${j.subscription?.account_type}`);
    assert(j.subscription?.base_price === 2934, `base_price is ${j.subscription?.base_price}, expected 2934`);
    if (j.lead) assert(j.lead.stage === "won", `lead stage is ${j.lead.stage}, expected won`);
    return `paying, base ${j.subscription.base_price}, included cabs ${j.subscription.included_cabs}, per cab ${j.subscription.price_per_cab}`;
  });

  await check("POST demo on a paying customer without force is refused (409)", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    expect(await P("POST", `/tenants/${tid}/demo`, { body: { workspaces: ["fleet_ops"] } }), 409);
  });

  await check("PATCH /platform/tenants/:id/account status suspended", async () => {
    const tid = need(created.tenantId, "the trial tenant");
    const j = expect(await P("PATCH", `/tenants/${tid}/account`, { body: { status: "suspended", reason: "e2e api-smoke: test tenant parked" } }), 200);
    assert(j.status === "suspended", `status is ${j.status}`);
  });

  await check("a suspended tenant's admin cannot sign in (403)", async () => {
    const em = need(created.adminEmail, "the trial admin"); const pw = need(S.tempPassword, "the one-time password");
    const r = await http("POST", "/admin/v1/auth/login", { body: { email: em, password: pw } });
    expect(r, 403);
    return r.json?.code || "";
  });

  await check("GET /platform/home still answers after all of the above", async () => {
    expect(await P("GET", "/home"), 200);
  });
}

// ── cleanup: always runs, even after a failure ─────────────────────────────
async function cleanup() {
  if (!S.token) return;
  console.log("\ncleanup");
  if (created.tenantId) {
    await check("cleanup: DELETE /platform/tenants/:id/demo", async () => {
      const j = expect(await P("DELETE", `/tenants/${created.tenantId}/demo`, { timeout: 120000 }), 200);
      const after = expect(await P("GET", `/tenants/${created.tenantId}/demo`), 200);
      assert((after.batches || []).length === 0, `${after.batches.length} demo batch(es) left`);
      return `removed ${j.batches ?? "?"} batch(es)`;
    });
  }
  if (created.siteKeyId) {
    await check("cleanup: DELETE /platform/site-keys/:keyId", async () => {
      expect(await P("DELETE", `/site-keys/${created.siteKeyId}`), 200);
      created.siteKeyDeleted = true;
    });
  }
  if (created.spareLeadId) {
    await check("cleanup: delete the spare lead", async () => { expect(await P("DELETE", `/sales/leads/${created.spareLeadId}`), 200); });
  }
  if (created.leadId) {
    await check("cleanup: DELETE the E2E lead (refused with 409 once a tenant is linked)", async () => {
      const r = await P("DELETE", `/sales/leads/${created.leadId}`);
      if (r.status === 200) { created.leadDeleted = true; return "deleted"; }
      if (r.status === 409 && created.tenantId) return "409 as the contract says: the lead has a tenant";
      expect(r, 200, 409);
      return `answered ${r.status}`;
    });
    if (!created.leadDeleted) {
      await check("cleanup: park the E2E lead in Lost so it leaves the pipeline", async () => {
        const body = { stage: "lost", lost_reason: "E2E test run, safe to delete", next_action: "", next_action_at: null };
        const j = expect(await P("PATCH", `/sales/leads/${created.leadId}`, { body }), 200);
        assert(j.lead?.stage === "lost", `stage is ${j.lead?.stage}`);
      });
    }
  }
  if (created.tenantId) {
    // Only ever touches the tenant THIS run created, and only after re-reading
    // its slug from the server.
    await check("cleanup: delete the E2E tenant if the API offers it", async () => {
      const t = expect(await P("GET", `/tenants/${created.tenantId}`), 200);
      assert(t.tenant?.slug === created.slug && /^e2e-\d+$/.test(created.slug), `tenant #${created.tenantId} slug is ${t.tenant?.slug}, not ours; not deleting`);
      const r = await P("DELETE", `/tenants/${created.tenantId}`);
      if (r.missing) return "no tenant delete endpoint: see the SQL hint below";
      if (r.status === 200) { created.tenantDeleted = true; return "deleted"; }
      return `delete answered ${r.status}${why(r)}; see the SQL hint below`;
    });
  }
  printCleanupHint();
}

function printCleanupHint() {
  const { tenantId, slug, leadId, leadDeleted, adminEmail, tenantDeleted } = created;
  if (!tenantId && (!leadId || leadDeleted)) return;
  console.log("\nLEFT BEHIND FOR CLEANUP");
  if (tenantId) console.log(`  tenant #${tenantId}  slug ${slug}  admin ${adminEmail}${tenantDeleted ? "  (deleted through the API)" : "  (suspended, demo removed)"}`);
  if (leadId && !leadDeleted) console.log(`  lead   #${leadId}  (parked in Lost)`);
  if (tenantDeleted && (!leadId || leadDeleted)) return;
  const T = Number(tenantId), L = Number(leadId);
  console.log("\n  SQL hint (LOCAL docker MySQL pulpit_fleet_mysql, db pulpit_fleet_ops). Review before running:");
  console.log("    docker exec -it pulpit_fleet_mysql mysql -u fleetops -p pulpit_fleet_ops");
  if (tenantId && !tenantDeleted) {
    console.log(`    -- every table with a tenant_id column, to catch rows this list misses:`);
    console.log(`    SELECT table_name FROM information_schema.columns WHERE table_schema = 'pulpit_fleet_ops' AND column_name = 'tenant_id';`);
    for (const t of ["tenant_site_keys", "demo_batches", "trip_bookings_offline_visitor", "crm_leads", "rental_inquiries",
      "notif_templates", "notif_rules", "notif_providers", "entitlements", "roles", "admin_login_attempts", "admin_users", "tenant_subscriptions"]) {
      console.log(`    DELETE FROM ${t} WHERE tenant_id = ${T};`);
    }
    console.log(`    DELETE FROM admin_login_attempts WHERE email = '${String(adminEmail || "").replace(/'/g, "")}';`);
  }
  if (leadId && !leadDeleted) {
    console.log(`    DELETE FROM platform_lead_activities WHERE lead_id = ${L};`);
    console.log(`    DELETE FROM platform_leads WHERE id = ${L};`);
  }
  if (tenantId && !tenantDeleted) console.log(`    DELETE FROM tenants WHERE id = ${T} AND slug = '${slug}';`);
  console.log("    -- billing_audit rows are left on purpose: they are the audit trail.");
}

function summarise() {
  const n = (s) => results.filter((r) => r.status === s).length;
  const pass = n("PASS"), fail = n("FAIL"), missing = n("MISSING"), skip = n("SKIP");
  console.log(`\nSUMMARY  ${results.length} checks: ${pass} PASS, ${fail} FAIL, ${missing} MISSING, ${skip} SKIP${STRICT ? "  (strict: MISSING counts as failure)" : ""}`);
  for (const r of results.filter((x) => x.status === "FAIL" || x.status === "MISSING")) console.log(`  ${r.status.padEnd(7)} ${r.name}  :: ${r.detail}`);
  const report = {
    tool: "e2e/control-center/api-smoke.mjs", api: API, staff: S.staffEmail, run: `e2e-${TS}`, finished_at: new Date().toISOString(),
    totals: { checks: results.length, pass, fail, missing, skip },
    created: { tenant_id: created.tenantId, slug: created.slug, admin_email: created.adminEmail, lead_id: created.leadId, lead_deleted: created.leadDeleted, tenant_deleted: created.tenantDeleted, site_key_id: created.siteKeyId, site_key_deleted: created.siteKeyDeleted, enquiries: created.enquiryIds },
    results,
  };
  try { fs.writeFileSync(REPORT, JSON.stringify(report, null, 2)); console.log(`report ${REPORT}`); }
  catch (e) { console.log(`could not write ${REPORT}: ${e.message}`); }
  return fail > 0 || (STRICT && missing > 0) ? 1 : 0;
}

// Run only when executed directly; importing this file does nothing.
const isMain = (() => {
  if (typeof import.meta.main === "boolean") return import.meta.main;
  try { return !!process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
})();
if (isMain) {
  main().then((code) => { process.exitCode = code; }, (e) => { console.error("api-smoke crashed:", e?.stack || e); process.exitCode = 1; });
}
