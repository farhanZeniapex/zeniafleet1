#!/usr/bin/env node
// ZeniaFleets Control Center: UI walk (LOCAL stack only, read-only).
//
// Signs in through the API (no CAPTCHA is solved or bypassed in the browser),
// puts the platform session into localStorage exactly where admin/src/api.js
// keeps it, then opens every Control Center page at 1440 px and at 390 px.
// It navigates and clicks links and tabs only: it never presses a button that
// saves anything, and it flags any write the pages make on their own.
//
//   ZC_EMAIL=staff@example ZC_PASSWORD=... node e2e/control-center/ui-walk.mjs
//
// Env:
//   ZC_EMAIL, ZC_PASSWORD  platform_admin sign-in (required; only the email is printed)
//   ZC_UI                  admin Vite dev server, default http://localhost:3016
//   ZC_API                 API used for the sign-in, default http://localhost:5055
//   ZC_ONLY                comma list of route names to walk (default: all of ROUTES)
//   ZC_WIDTHS              comma list of widths, default 1440,390
//   ZC_DASH_WARN=1         report em and en dashes as warnings instead of errors
//   ZC_HEADFUL=1           show the browser
//   ZC_CHROME, ZC_PUPPETEER  override the Chrome binary and the puppeteer-core module path
//
// Output: shots/<route>-<width>.png, report.json, and a summary on stdout.
// Exit code: 0 clean, 1 any page with an error (or sign-in failed), 2 bad config.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ── THE ROUTE LIST: adjust here ─────────────────────────────────────────────
// path:  open it directly.
// open:  go to `from`, click the first link whose pathname matches `link`.
//        If there is none, use `fallbackApi` (first row of that list) or `fallbackPath`.
// tabs:  "required" or "optional": click through every tab found with TAB_SELECTORS.
export const ROUTES = [
  { name: "home", path: "/zenia" },
  { name: "sales", path: "/zenia/sales" },
  { name: "lead", open: { from: "/zenia/sales", link: "^/zenia/sales/\\d+$" },
    fallbackApi: { path: "/admin/v1/platform/sales/leads", list: "leads", to: "/zenia/sales/{id}" } },
  { name: "customers", path: "/zenia/customers" },
  { name: "customer", open: { from: "/zenia/customers", link: "^/zenia/customers/\\d+$" },
    fallbackApi: { path: "/admin/v1/platform/tenants", list: "tenants", to: "/zenia/customers/{id}" }, tabs: "required" },
  { name: "pricing", path: "/zenia/pricing", tabs: "optional" },
  { name: "docs", path: "/zenia/docs" },
  { name: "docs-guide", open: { from: "/zenia/docs", link: "^/zenia/docs/[a-z0-9-]+$" }, fallbackPath: "/zenia/docs/getting-started" },
  { name: "billing", path: "/zenia/billing" },
];

export const TAB_SELECTORS = ['[role="tab"]', ".zc-tabs a", ".zc-tabs button"];
const LOADING_SELECTOR = ".zc-spinner, [aria-busy='true']";
const ERROR_STATE_SELECTOR = ".zc-state--error";
// Non-GET calls a page may make while only being looked at (they read, not write).
const READ_ONLY_POSTS = [/^\/admin\/v1\/platform\/pricing\/quote$/];
const BAD_TEXT_SRC = "\\bundefined\\b|\\bNaN\\b|\\[object Object\\]|\\bInvalid Date\\b";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");
const SHOTS = path.join(HERE, "shots");
const REPORT = path.join(HERE, "report.json");
const UI = (process.env.ZC_UI || "http://localhost:3016").replace(/\/+$/, "");
const API = (process.env.ZC_API || "http://localhost:5055").replace(/\/+$/, "");
const CHROME = process.env.ZC_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PUPPETEER = process.env.ZC_PUPPETEER || "/Users/yogeshsharma/Desktop/yug-travels-rental/e2e/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
const DASH_WARN = process.env.ZC_DASH_WARN === "1";
const NAV_TIMEOUT = 45000;
const VIEWPORTS = (process.env.ZC_WIDTHS || "1440,390").split(",").map((s) => Number(s.trim())).filter(Boolean)
  .map((w) => (w <= 500 ? { w, h: 844, mobile: true } : { w, h: 900, mobile: false }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (s) => String(s).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "x";
const pathOf = (u) => { try { return new URL(u).pathname; } catch { return String(u); } };
const isLocal = (u) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(u);

// ── source scan: read the route map the front end actually declares ─────────
export function scanSources() {
  const out = { app_zenia_routes: [], shell_routes: [], nav: [], storage_keys: null, warnings: [] };
  const read = (rel) => { try { return fs.readFileSync(path.join(REPO, rel), "utf8"); } catch { return null; } };

  const apiJs = read("admin/src/api.js");
  const m = apiJs && apiJs.match(/platform:\s*\{\s*token:\s*"([^"]+)"\s*,\s*user:\s*"([^"]+)"/);
  out.storage_keys = m ? { token: m[1], user: m[2], from: "admin/src/api.js" } : { token: "zenia_platform_token", user: "zenia_platform_user", from: "default (api.js not parsed)" };
  if (!m) out.warnings.push("Could not read the platform realm keys from admin/src/api.js; using zenia_platform_token / zenia_platform_user.");

  const app = read("admin/src/App.jsx");
  if (app) {
    out.app_zenia_routes = [...app.matchAll(/<Route\s+path="(\/zenia[^"]*)"/g)].map((x) => x[1]);
    if (out.app_zenia_routes.includes("/zenia") && !out.app_zenia_routes.some((p) => p === "/zenia/*")) {
      out.warnings.push('App.jsx mounts <Route path="/zenia"> without "/*": /zenia/sales and every other section fall through to the catch-all route.');
    }
  } else out.warnings.push("admin/src/App.jsx not found.");

  const dir = path.join(REPO, "admin/src/pages/control");
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((x) => /\.(jsx?|mjs)$/.test(x))) {
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      for (const imp of src.matchAll(/from\s+"(\.{1,2}\/[^"]+)"/g)) {
        const target = path.resolve(dir, imp[1]);
        if (!fs.existsSync(target)) out.warnings.push(`pages/control/${f} imports ${imp[1]}, which does not exist yet (the Control Center bundle will not load).`);
      }
    }
    const shell = fs.existsSync(path.join(dir, "ControlShell.jsx")) ? fs.readFileSync(path.join(dir, "ControlShell.jsx"), "utf8") : "";
    for (const r of shell.matchAll(/<Route\s+(index|path="([^"]+)")/g)) {
      if (r[1] === "index") out.shell_routes.push("/zenia");
      else if (r[2] !== "*") out.shell_routes.push(`/zenia/${r[2].replace(/^\/+/, "")}`);
    }
    out.nav = [...shell.matchAll(/to:\s*"(\/zenia[^"]*)"/g)].map((x) => x[1]);
  } else out.warnings.push("admin/src/pages/control does not exist yet.");
  return out;
}
const patternToRegex = (p) => new RegExp(`^${p.replace(/:[A-Za-z_]+/g, "[^/]+")}/?$`);

// ── one record per page per width ───────────────────────────────────────────
export function newRec(name, vp, wanted) {
  return {
    name, width: vp.w, wanted, final_path: null, h1: null, screenshot: null, tabs: undefined,
    errors: [], warnings: [], console_errors: [], page_errors: [], failed_requests: [], asset_errors: [],
    writes: [], bad_text: [], dashes: [], error_states: [], overflow: null,
  };
}

export function attach(page, sink) {
  const push = (k, v) => { if (sink.rec && sink.rec[k].length < 40) sink.rec[k].push(v); };
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/Failed to load resource/.test(t)) return; // already counted from the response itself
    push("console_errors", t.slice(0, 300));
  });
  page.on("pageerror", (e) => push("page_errors", String(e?.message || e).slice(0, 300)));
  page.on("request", (q) => {
    const p = pathOf(q.url());
    if (!p.startsWith("/admin/v1/")) return;
    if (["GET", "HEAD", "OPTIONS"].includes(q.method())) return;
    if (READ_ONLY_POSTS.some((rx) => rx.test(p))) return;
    push("writes", `${q.method()} ${p}`);
  });
  page.on("response", async (res) => {
    const u = res.url(), p = pathOf(u), st = res.status();
    if (st < 400) return;
    if (p.startsWith("/admin/v1/")) {
      let msg = "";
      try { const t = await res.text(); try { msg = JSON.parse(t).message || ""; } catch { msg = t.replace(/\s+/g, " ").slice(0, 120); } } catch { /* body gone */ }
      push("failed_requests", `${st} ${res.request().method()} ${p}${msg ? ` :: ${msg}` : ""}`);
    } else if (!/favicon/.test(p) && u.startsWith(UI)) {
      push("asset_errors", `${st} ${p}`);
    }
  });
  page.on("requestfailed", (q) => {
    const p = pathOf(q.url());
    if (!p.startsWith("/admin/v1/")) return;
    const err = q.failure()?.errorText || "failed";
    if (/ERR_ABORTED/.test(err)) push("warnings", `request aborted: ${q.method()} ${p}`);
    else push("failed_requests", `${err} ${q.method()} ${p}`);
  });
}

async function settle(page, rec) {
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 15000 }).catch(() => rec?.warnings.push("network still busy after 15 s"));
  const done = await page.waitForFunction((sel) => !document.querySelector(sel), { timeout: 12000 }, LOADING_SELECTOR).then(() => true, () => false);
  if (!done && rec) rec.warnings.push("a loading spinner was still showing after 12 s");
  await sleep(400);
}

async function goto(page, url, rec) {
  try {
    await page.goto(url, { waitUntil: "networkidle0", timeout: NAV_TIMEOUT });
  } catch (e) {
    if (/timeout/i.test(e.message)) rec?.warnings.push(`network did not go idle within ${NAV_TIMEOUT / 1000} s`);
    else throw e;
  }
  await settle(page, rec);
}

/** Everything that is checked on the page as it stands. */
export async function audit(page, rec, vp) {
  const d = await page.evaluate(({ badSrc, errSel }) => {
    const BAD = new RegExp(badSrc);
    const DASH = /[\u2014\u2013]/;
    const de = document.documentElement, body = document.body;
    const vw = de.clientWidth || window.innerWidth;
    const visible = (el) => {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const lines = (body ? body.innerText : "").split("\n").map((s) => s.trim()).filter(Boolean);
    const bad = lines.filter((l) => BAD.test(l)).map((l) => l.slice(0, 140)).slice(0, 20);
    const dashes = lines.filter((l) => DASH.test(l)).map((l) => l.slice(0, 140)).slice(0, 30);
    for (const el of document.querySelectorAll("input, textarea")) {
      if (!visible(el)) continue;
      const v = String(el.value || ""), ph = el.getAttribute("placeholder") || "";
      if (BAD.test(v)) bad.push(`[field value] ${v.slice(0, 80)}`);
      if (BAD.test(ph)) bad.push(`[placeholder] ${ph.slice(0, 80)}`);
      if (DASH.test(v) || DASH.test(ph)) dashes.push(`[field] ${(DASH.test(v) ? v : ph).slice(0, 80)}`);
    }
    if (BAD.test(document.title)) bad.push(`[tab title] ${document.title}`);
    if (DASH.test(document.title)) dashes.push(`[tab title] ${document.title}`);

    // horizontal overflow: the page itself, then the outermost elements that stick out
    const scrollW = Math.max(de.scrollWidth, body ? body.scrollWidth : 0);
    const clipped = (el) => {
      for (let p = el.parentElement; p && p !== body && p !== de; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true;
      return false;
    };
    const sticksOut = (el) => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && (r.right > vw + 1 || r.left < -1); };
    const label = (el) => {
      let s = el.tagName.toLowerCase();
      if (el.id) s += `#${el.id}`;
      const c = [...el.classList].slice(0, 3).join(".");
      return c ? `${s}.${c}` : s;
    };
    const where = (el) => { const parts = []; for (let e = el; e && e !== body && parts.length < 4; e = e.parentElement) parts.unshift(label(e)); return parts.join(" > "); };
    const offenders = [];
    for (const el of body ? body.querySelectorAll("*") : []) {
      if (!sticksOut(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (cs.position === "fixed" && (r.left >= vw - 1 || r.right <= 1)) continue; // a sheet parked off canvas
      if (clipped(el)) continue; // inside a scroll box or a clipping box: does not move the page
      const parent = el.parentElement;
      if (parent && parent !== body && sticksOut(parent)) continue; // report the outermost one only
      offenders.push({ el: where(el), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), text: (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60) });
      if (offenders.length >= 12) break;
    }
    const main = document.querySelector("#zc-main") || document.querySelector("main") || body;
    const h1 = document.querySelector(".zc-top h1") || document.querySelector("h1");
    const errorStates = [...document.querySelectorAll(errSel)].filter(visible).map((e) => e.innerText.trim().replace(/\s+/g, " ").slice(0, 200));
    return {
      path: location.pathname, vw, scrollW, offenders, bad, dashes, errorStates,
      h1: h1 ? h1.innerText.trim() : null, mainText: main ? main.innerText.trim().length : 0,
    };
  }, { badSrc: BAD_TEXT_SRC, errSel: ERROR_STATE_SELECTOR });

  rec.final_path = d.path;
  rec.h1 = d.h1;
  rec.bad_text.push(...d.bad);
  rec.dashes.push(...d.dashes);
  rec.error_states.push(...d.errorStates);
  rec.overflow = { viewport: d.vw, scroll_width: d.scrollW, offenders: d.offenders };

  const file = path.join(SHOTS, `${slug(rec.name)}-${vp.w}.png`);
  await page.screenshot({ path: file }).then(() => { rec.screenshot = path.relative(HERE, file); }, (e) => rec.warnings.push(`screenshot failed: ${e.message}`));

  const wanted = rec.wanted instanceof RegExp ? rec.wanted : null;
  if (wanted ? !wanted.test(d.path) : d.path.replace(/\/+$/, "") !== String(rec.wanted).replace(/\/+$/, "")) {
    rec.errors.push(`landed on ${d.path.slice(0, 120)} instead of ${wanted ? wanted.source : rec.wanted}${d.path === "/zenia/login" ? " (the platform session was not accepted)" : ""}`);
  }
  if (d.mainText < 1) rec.errors.push("the page body is empty");
}

export function finish(rec) {
  const add = (cond, m) => { if (cond) rec.errors.push(m); };
  add(rec.page_errors.length, `${rec.page_errors.length} JavaScript error(s)`);
  add(rec.console_errors.length, `${rec.console_errors.length} console error(s)`);
  add(rec.failed_requests.length, `${rec.failed_requests.length} failed /admin/v1 request(s)`);
  add(rec.asset_errors.length, `${rec.asset_errors.length} failed asset or module load(s)`);
  add(rec.writes.length, `${rec.writes.length} write(s) made just by opening the page`);
  add(rec.bad_text.length, `${rec.bad_text.length} line(s) showing undefined / NaN / [object Object] / Invalid Date`);
  add(rec.error_states.length, `${rec.error_states.length} "Could not load" error state(s) on screen`);
  const o = rec.overflow;
  add(o && (o.scroll_width > o.viewport + 1 || o.offenders.length),
    `horizontal overflow at ${rec.width}px (page ${o?.scroll_width}px wide in a ${o?.viewport}px viewport, ${o?.offenders.length || 0} element(s) sticking out)`);
  if (rec.dashes.length) (DASH_WARN ? rec.warnings : rec.errors).push(`${rec.dashes.length} line(s) with an em or en dash`);
  rec.ok = rec.errors.length === 0;
  return rec;
}

async function apiGet(p, token) {
  const r = await fetch(API + p, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  return r.ok ? r.json() : null;
}

/** Resolve and open a route reached by clicking a link on another page. */
async function openRoute(page, route, vp, sink, token) {
  const rx = new RegExp(route.open.link);
  const rec = newRec(route.name, vp, rx);
  sink.rec = null; // the list page was audited on its own; do not charge its noise here
  await goto(page, UI + route.open.from, null);
  const found = await page.evaluate((src) => {
    const re = new RegExp(src);
    for (const el of document.querySelectorAll("[data-zc-e2e]")) el.removeAttribute("data-zc-e2e");
    const a = [...document.querySelectorAll("a[href]")].find((x) => { try { return re.test(new URL(x.getAttribute("href"), location.href).pathname); } catch { return false; } });
    if (!a) return null;
    a.setAttribute("data-zc-e2e", "open");
    const r = a.getBoundingClientRect(), cs = getComputedStyle(a);
    return { href: new URL(a.getAttribute("href"), location.href).pathname, clickable: r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" };
  }, route.open.link);

  sink.rec = rec;
  if (found) {
    let clicked = false;
    if (found.clickable) {
      try {
        await page.click('[data-zc-e2e="open"]');
        await page.waitForFunction((src) => new RegExp(src).test(location.pathname), { timeout: 15000 }, route.open.link);
        clicked = true;
      } catch (e) {
        rec.warnings.push(`clicking the first link on ${route.open.from} did not open it (${e.message.split("\n")[0]}); opened ${found.href} directly`);
      }
    } else {
      rec.warnings.push(`the first matching link on ${route.open.from} is not visible at ${vp.w}px; opened ${found.href} directly`);
    }
    if (clicked) await settle(page, rec); else await goto(page, UI + found.href, rec);
    return rec;
  }

  // No link on the list page: fall back so the detail page is still checked.
  let target = null;
  if (route.fallbackApi) {
    const j = await apiGet(route.fallbackApi.path, token).catch(() => null);
    const first = (j?.[route.fallbackApi.list] || [])[0];
    if (first) target = route.fallbackApi.to.replace("{id}", first.id);
  }
  if (!target && route.fallbackPath) target = route.fallbackPath;
  if (!target) {
    rec.skipped = true;
    rec.warnings.push(`no link matching ${route.open.link} on ${route.open.from}, and nothing to fall back to (is the list empty?)`);
    return rec;
  }
  rec.warnings.push(`no link matching ${route.open.link} on ${route.open.from}; opened ${target} directly`);
  await goto(page, UI + target, rec);
  return rec;
}

async function walkTabs(page, route, baseRec, vp, sink) {
  const tabs = await page.evaluate((sels) => {
    const seen = new Set(), out = [];
    for (const el of document.querySelectorAll(sels.join(","))) {
      const label = (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ");
      if (!label || seen.has(label)) continue;
      seen.add(label);
      const h = el.getAttribute("href");
      out.push({ label, href: h ? new URL(h, location.href).pathname : null });
    }
    return out;
  }, TAB_SELECTORS);
  baseRec.tabs = tabs.map((t) => t.label);
  if (!tabs.length) {
    (route.tabs === "required" ? baseRec.errors : baseRec.warnings).push(`no tabs found (looked for ${TAB_SELECTORS.join(", ")})`);
    return [];
  }
  const recs = [];
  for (const tab of tabs) {
    const rec = newRec(`${route.name}-tab-${slug(tab.label)}`, vp, tab.href || baseRec.final_path);
    rec.tab = tab.label;
    sink.rec = rec;
    const clicked = await page.evaluate((sels, label) => {
      const el = [...document.querySelectorAll(sels.join(","))].find((e) => (e.innerText || e.textContent || "").trim().replace(/\s+/g, " ") === label);
      if (!el) return false;
      el.scrollIntoView({ block: "center", inline: "center" });
      el.click();
      return true;
    }, TAB_SELECTORS, tab.label);
    if (!clicked) { rec.errors.push(`tab "${tab.label}" disappeared before it could be clicked`); recs.push(finish(rec)); continue; }
    if (tab.href) await page.waitForFunction((p) => location.pathname === p, { timeout: 10000 }, tab.href).catch(() => {});
    await settle(page, rec);
    await audit(page, rec, vp);
    recs.push(finish(rec));
  }
  return recs;
}

// ════════════════════════════════════════════════════════════════════════════
export async function main() {
  const email = process.env.ZC_EMAIL, password = process.env.ZC_PASSWORD;
  if (!email || !password) { console.error("Set ZC_EMAIL and ZC_PASSWORD (a platform_admin account on the LOCAL API). Nothing was run."); return 2; }
  if (!isLocal(UI) || !isLocal(API)) { console.error(`ZC_UI (${UI}) and ZC_API (${API}) must both be localhost. Nothing was run.`); return 2; }
  if (!fs.existsSync(PUPPETEER)) { console.error(`puppeteer-core not found at ${PUPPETEER}. Set ZC_PUPPETEER to its ESM entry (lib/esm/puppeteer/puppeteer-core.js).`); return 2; }
  if (!fs.existsSync(CHROME)) { console.error(`Chrome not found at ${CHROME}. Set ZC_CHROME.`); return 2; }

  const only = (process.env.ZC_ONLY || "").split(",").map((s) => s.trim()).filter(Boolean);
  const routes = only.length ? ROUTES.filter((r) => only.includes(r.name)) : ROUTES;
  const source = scanSources();

  console.log("ZeniaFleets Control Center UI walk");
  console.log(`UI ${UI}   API ${API}   staff ${email}   widths ${VIEWPORTS.map((v) => v.w).join(", ")}`);
  console.log(`session keys ${source.storage_keys.token} / ${source.storage_keys.user} (${source.storage_keys.from})`);
  console.log(`App.jsx /zenia routes: ${source.app_zenia_routes.join(", ") || "none"}`);
  console.log(`ControlShell routes: ${source.shell_routes.join(", ") || "none"}`);
  for (const w of source.warnings) console.log(`SOURCE WARNING  ${w}`);
  console.log("");

  // reachability
  for (const [what, url] of [["admin UI", UI], ["API", `${API}/health`]]) {
    try { await fetch(url, { signal: AbortSignal.timeout(10000) }); }
    catch (e) { console.error(`${what} not reachable at ${url} (${e?.cause?.code || e.message}). Start it first.`); return 1; }
  }

  // sign in through the API; only the email is ever printed
  let login;
  try {
    const r = await fetch(`${API}/admin/v1/auth/platform_login`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(20000),
    });
    login = await r.json().catch(() => ({}));
    if (!r.ok || !login.token) { console.error(`platform sign-in failed (${r.status})${login.message ? `: ${login.message}` : ""}`); return 1; }
  } catch (e) { console.error(`platform sign-in failed: ${e.message}`); return 1; }
  const user = login.user || { email, role: "platform_admin" };

  fs.mkdirSync(SHOTS, { recursive: true });
  const { default: puppeteer } = await import(pathToFileURL(PUPPETEER).href);
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: process.env.ZC_HEADFUL === "1" ? false : true,
    args: ["--no-first-run", "--no-default-browser-check", "--disable-features=Translate", "--hide-scrollbars"],
    defaultViewport: null,
  });

  const pages = [];
  const t0 = Date.now();
  try {
    for (const vp of VIEWPORTS) {
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 1, isMobile: vp.mobile, hasTouch: vp.mobile });
      await page.evaluateOnNewDocument((k, t, u) => {
        try { localStorage.setItem(k.token, t); localStorage.setItem(k.user, u); } catch { /* about:blank */ }
      }, source.storage_keys, login.token, JSON.stringify(user));
      const sink = { rec: null };
      attach(page, sink);

      for (const route of routes) {
        let rec;
        try {
          if (route.open) {
            rec = await openRoute(page, route, vp, sink, login.token);
            if (rec.skipped) { pages.push(finish(rec)); report(rec); continue; }
          } else {
            rec = newRec(route.name, vp, route.path);
            sink.rec = rec;
            await goto(page, UI + route.path, rec);
          }
          await audit(page, rec, vp);
          const tabRecs = route.tabs ? await walkTabs(page, route, rec, vp, sink) : [];
          sink.rec = null;
          pages.push(finish(rec)); report(rec);
          for (const t of tabRecs) { pages.push(t); report(t); }
        } catch (e) {
          rec = rec || newRec(route.name, vp, route.path || route.open?.link);
          rec.errors.push(`walk crashed: ${String(e.message || e).split("\n")[0]}`);
          sink.rec = null;
          pages.push(finish(rec)); report(rec);
        }
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  // which declared routes were never reached
  const visited = pages.map((p) => p.final_path).filter(Boolean);
  source.uncovered = source.shell_routes.filter((p) => !visited.some((v) => patternToRegex(p).test(v)));

  const withErrors = pages.filter((p) => !p.ok);
  const byKind = {};
  for (const p of withErrors) {
    for (const e of p.errors) {
      const k = e.startsWith("landed on") ? "landed on the wrong page"
        : e.startsWith("walk crashed") ? "walk crashed"
          : e.replace(/^\d+ /, "").replace(/ at \d+px.*$/, "").replace(/ \(.*$/, "").slice(0, 60);
      byKind[k] = (byKind[k] || 0) + 1;
    }
  }
  const out = {
    tool: "e2e/control-center/ui-walk.mjs", ui: UI, api: API, staff: email, finished_at: new Date().toISOString(),
    seconds: Math.round((Date.now() - t0) / 1000), widths: VIEWPORTS.map((v) => v.w), routes: routes.map((r) => ({ ...r })),
    source, totals: { pages: pages.length, ok: pages.length - withErrors.length, with_errors: withErrors.length, warnings: pages.reduce((a, p) => a + p.warnings.length, 0) },
    errors_by_kind: byKind,
    pages: pages.map((p) => ({ ...p, wanted: p.wanted instanceof RegExp ? p.wanted.source : p.wanted })),
  };
  fs.writeFileSync(REPORT, JSON.stringify(out, null, 2));

  console.log(`\nSUMMARY  ${pages.length} page view(s): ${out.totals.ok} clean, ${withErrors.length} with errors, ${out.totals.warnings} warning(s), ${out.seconds}s`);
  for (const [k, n] of Object.entries(byKind).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${k}`);
  if (source.uncovered.length) console.log(`  routes declared in ControlShell but never reached: ${source.uncovered.join(", ")}`);
  for (const w of source.warnings) console.log(`  source: ${w}`);
  console.log(`report ${path.relative(REPO, REPORT)}   screenshots ${path.relative(REPO, SHOTS)}/`);
  return withErrors.length ? 1 : 0;
}

function report(rec) {
  const tag = rec.ok ? "ok " : "ERR";
  const where = rec.final_path || (rec.wanted instanceof RegExp ? rec.wanted.source : rec.wanted) || "";
  console.log(`${tag}  ${String(rec.width).padStart(4)}  ${rec.name.padEnd(30)} ${String(where).padEnd(34)} ${rec.h1 ? `"${rec.h1}"` : ""}`);
  for (const e of rec.errors) console.log(`        x ${e}`);
  const detail = [
    ...rec.page_errors.map((x) => `js: ${x}`), ...rec.console_errors.map((x) => `console: ${x}`),
    ...rec.failed_requests.map((x) => `http: ${x}`), ...rec.asset_errors.map((x) => `asset: ${x}`),
    ...rec.writes.map((x) => `write: ${x}`), ...rec.bad_text.map((x) => `text: ${x}`),
    ...rec.error_states.map((x) => `state: ${x}`), ...rec.dashes.map((x) => `dash: ${x}`),
    ...(rec.overflow?.offenders || []).map((o) => `overflow: ${o.el} [${o.left}..${o.right}] ${o.text}`),
  ];
  for (const x of detail.slice(0, 12)) console.log(`          ${x}`);
  if (detail.length > 12) console.log(`          ... ${detail.length - 12} more in report.json`);
  for (const w of rec.warnings) console.log(`        ! ${w}`);
}

// Run only when executed directly; importing this file does nothing.
const isMain = (() => {
  if (typeof import.meta.main === "boolean") return import.meta.main;
  try { return !!process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
})();
if (isMain) {
  main().then((code) => { process.exitCode = code; }, (e) => { console.error("ui-walk crashed:", e?.stack || e); process.exitCode = 1; });
}
