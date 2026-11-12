import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

/**
 * "What's new" tour: LOCAL DEVELOPMENT ONLY.
 *
 * main.jsx mounts this only when import.meta.env.DEV is true, so it never ships in a
 * production build (and the no-colour production build uses its own main.jsx).
 * It walks the owner through every new screen and change: it opens the page, rings
 * the new element in orange and points a "NEW" arrow at it, with a short note.
 *
 * Start it with the "What's new" button (bottom left) or by adding ?whatsnew to any URL.
 */

const ORANGE = "#F94F10";

/** Find the first lead and a trial customer for the stops that need a real id. */
async function platformGet(path) {
  const token = localStorage.getItem("zenia_platform_token") || "";
  if (!token) return null;
  try {
    const r = await fetch(`/admin/v1/platform${path}`, { headers: { Authorization: `Bearer ${token}` } });
    return r.ok ? r.json() : null;
  } catch {
    return null;
  }
}
async function firstLeadPath() {
  const j = await platformGet("/sales/leads");
  const list = j?.leads || j?.data?.leads || j?.items || [];
  return list[0] ? `/zenia/sales/${list[0].id}` : "/zenia/sales";
}
async function trialPath(tab = "") {
  const j = await platformGet("/tenants");
  const list = j?.tenants || j?.data?.tenants || [];
  const t = list.find((x) => x.account_type === "trial") || list.find((x) => Number(x.id) !== 1) || list[0];
  if (!t) return "/zenia/customers";
  return `/zenia/customers/${t.id}${tab ? `/${tab}` : ""}`;
}

const STOPS = [
  // 1. Brand by address
  {
    group: "Sign-in page: brand by address",
    path: "/login?brand_host=admin.pulpitcabs.com",
    reload: true,
    find: { selector: ".zfl__brand" },
    label: "Pulpit's look, now from Pulpit's settings",
    title: "admin.pulpitcabs.com keeps Pulpit's look",
    body: "Same logo, colours, wording, support email and links as today, pixel for pixel. The difference is where they come from: Pulpit's own settings, not code shared with every company.",
    live: "Live on admin.pulpitcabs.com after its update.",
  },
  {
    group: "Sign-in page: brand by address",
    path: "/login",
    reload: true,
    find: { selector: ".zfl__brand" },
    label: "ZeniaFleets for every other address",
    title: "fleets.zeniafleets.com shows ZeniaFleets",
    body: "Any address that is not a company's own domain shows the ZeniaFleets logo and orange button. No Pulpit name, email or links. A company with its own domain gets its own logo and colours automatically.",
    live: "Already live on fleets.zeniafleets.com.",
  },
  {
    group: "Sign-in page: brand by address",
    path: "/login",
    reload: true,
    find: { text: "Contact your administrator" },
    label: "No personal email on the public page",
    title: "Forgot password, without a personal email",
    body: "The public page no longer shows yogesh@pulpitmobility.com to every company. Pulpit's own page still shows Pulpit's support email.",
    live: "Already live on fleets.zeniafleets.com.",
  },
  // 2. Control Center
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: "/zenia",
    find: { selector: "#zc-funnel-h", closest: ".zc-card, section" },
    label: "Sales funnel at a glance",
    title: "Control Center home",
    body: "Your internal console for selling ZeniaFleets: leads per stage, follow-ups due today, trials to act on, onboarding stuck and unpaid invoices. Sign in at /zenia/login with a staff account.",
    live: "Planned address: control.zeniafleets.com (staff only).",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: "/zenia",
    find: { selector: "#zc-tr-h", closest: ".zc-card, section" },
    label: "Trials ending first",
    title: "Trials to act on",
    body: "Every company on a trial with days left. Ended trials move to the top so nobody is forgotten.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: "/zenia/sales",
    find: { text: "Pipeline", tag: "h2", exact: true },
    label: "Leads by stage",
    title: "Sales pipeline",
    body: "Every lead from New to Won or Lost, with calls, notes and the next follow-up date.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: firstLeadPath,
    find: { selector: "#zc-lead-deal", closest: ".zc-card, section" },
    label: "Live quote from the price book",
    title: "Quote builder on the lead",
    body: "Pick workspaces and the number of cabs, users or employees. The price comes from the server's price book (for example 25 cabs = 2,934 a month), never typed by hand. Save it to the lead.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: firstLeadPath,
    find: { selector: "#zc-lead-trial", closest: ".zc-card, section" },
    label: "One click makes the account",
    title: "Start trial",
    body: "Creates the company, its first admin and a one-time password shown once, with optional demo data. The 14-day trial starts here.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: "/zenia/customers",
    find: { text: "Customers", tag: "h2" },
    label: "Every company in one list",
    title: "Customers",
    body: "Paying, trial, internal and demo accounts. Pulpit appears here as a paying company, company 1.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: () => trialPath(),
    find: { selector: "#zc-trial-h", closest: ".zc-card, section" },
    label: "Trial and Convert to paying",
    title: "Convert a trial to paying",
    body: "Convert recomputes the quote on the server, refuses while demo data is still there (so demo cars are never billed), and tells staff to invoice the setup fee separately.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: () => trialPath("integrations"),
    find: { selector: "#zc-int-h", closest: ".zc-card, section" },
    label: "WhatsApp, email, SMS per company",
    title: "Integrations",
    body: "Each company's own WhatsApp, email and SMS. Other companies paste their own keys; only Pulpit can use the server's keys, and only towards the real providers.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: () => trialPath("website"),
    find: { selector: "#zc-keys-h", closest: ".zc-card, section" },
    label: "Enquiry form for their website",
    title: "Website enquiry keys",
    body: "A customer puts an enquiry form on their own website; enquiries land in their console. No Pulpit emails are triggered by these enquiries.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: "/zenia/pricing",
    find: { text: "Quote calculator" },
    label: "The one price list",
    title: "Price book",
    body: "The temporary price list for every workspace and bundle. Change it here and every new quote uses it.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: "/zenia/docs",
    find: { text: "Onboarding & docs", tag: "h2" },
    label: "Step-by-step guides",
    title: "Onboarding and docs",
    body: "Twenty guides for staff and customers: setup, WhatsApp, website form, duty slips and more.",
  },
  {
    group: "ZeniaFleets Control Center (staff only)",
    path: "/zenia/billing",
    find: { selector: "#zc-audit-h", closest: ".zc-card, section" },
    label: "Who changed what, and when",
    title: "Billing audit trail",
    body: "Every change to a company's plan, price or status is recorded with the person and the time.",
  },
  // 3. Fleet console (as Pulpit)
  {
    group: "Fleet console, signed in as Pulpit",
    path: "/riders",
    find: { text: "Riders", tag: "h1" },
    label: "Pulpit only",
    title: "Riders list is Pulpit's alone",
    body: "Pulpit sees its riders exactly as before. Other companies no longer see Riders in the menu, and the server refuses the list for them.",
    live: "Live on fleets.zeniafleets.com; admin.pulpitcabs.com after its update.",
  },
  {
    group: "Fleet console, signed in as Pulpit",
    path: "/core/white-label",
    find: { text: "White-label & SaaS", tag: "h1" },
    label: "Each company's own brand",
    title: "White-label settings",
    body: "Logo, name, support email and domains per company. The sign-in page and the client portal read these, so each address shows the right company.",
  },
  {
    group: "Fleet console, signed in as Pulpit",
    path: "/core/notifications?tab=carousel",
    find: { text: "Notification Center", tag: "h1" },
    label: "Carousel unchanged for Pulpit",
    title: "WhatsApp cab carousel",
    body: "Pulpit's carousel works exactly as before. A new company starts with an empty carousel that is switched off, so it never sends Pulpit's template or pictures.",
  },
  // Platform (infrastructure)
  {
    group: "Control Center: Platform",
    path: "/zenia/platform",
    find: { selector: "#zc-pf-map-h", closest: ".zc-card, section" },
    label: "The live map of everything",
    title: "Platform: addresses, servers, databases",
    body: "A live picture of the whole platform: every address, the server it points at, and the database behind it, with green, amber and red dots from real checks. Press \"Check everything\" to re-run them. Reads your AWS account directly.",
    live: "Planned for control.zeniafleets.com. Needs an AWS permission role on the server.",
  },
  {
    group: "Control Center: Platform",
    path: "/zenia/platform/addresses",
    find: { selector: "#zc-pf-addr-h", closest: ".zc-card, section" },
    label: "Repoint an address to another server",
    title: "Addresses, with a guarded Repoint",
    body: "Every DNS record in zeniafleets.com and pulpitcabs.com, the server it resolves to, HTTPS status and certificate expiry. Repoint checks that the new server answers for that address before changing anything, asks you to type the address, records the change, and has Undo. Pulpit's website and booking records are locked.",
  },
  {
    group: "Control Center: Platform",
    path: "/zenia/platform/databases",
    find: { selector: "#zc-pf-pdb-h", closest: ".zc-card, section" },
    label: "Platform database and saved connections",
    title: "Databases",
    body: "The platform database as the API sees it: version, size, tables, open connections and key row counts. Below it, saved connections for future customers who need their own database: add, test and save, with the password sealed. Switching the running platform's own database stays a server step with a backup.",
  },
  // Government contracts
  {
    group: "Government contracts",
    path: "/gov/contracts/120",
    find: { text: "+ Add invoice / payment line", tag: "button" },
    label: "Redesigned: drivers as one-click choices",
    title: "Add invoice and payment, redesigned",
    body: "Click it to see: the drivers set on this contract appear as one-click choices with their vehicle and agreed amount, the agreed figure and 1% TDS fill in by themselves, and each side shows a receipt of what the numbers add up to. Search is only behind \"Someone not on this contract\".",
    live: "Local only until the admin.pulpitcabs.com update.",
  },
  {
    group: "Government contracts",
    path: "/gov/contracts/151",
    find: { selector: "#contract-reports" },
    label: "Reports for this contract",
    title: "Contract reports and vendor statements",
    body: "Nine reports for one contract: invoiced, collections, pending, overdue by age, invoiced vs received, vendor payouts, a vendor statement, margin by cycle and a TDS register. Pick a period, download CSV or print. \"Share with vendor\" makes a private 30-day link to that vendor's statement only, with a WhatsApp button.",
    live: "Local only until the admin.pulpitcabs.com update.",
  },
  // Getting started
  {
    group: "Getting started",
    path: "/core/company",
    find: { text: "These details print on your invoices", tag: "div" },
    label: "New: the company can fill its own details",
    title: "Company details",
    body: "Legal name, PAN, GSTIN, registered address, bank and contacts, editable by the company's admin with checks (GSTIN format, PAN match, IFSC). These print on invoices, duty slips, logbooks and bank statements. Before this, no screen could edit them, so a new client could never finish setup. Pulpit's values are shown as they are; nothing changes until an admin saves.",
    live: "Local only until the admin.pulpitcabs.com update.",
  },
  {
    group: "Getting started",
    path: "/getting-started",
    find: { text: "Getting started", tag: "h1" },
    label: "One setup checklist, hides itself when done",
    title: "Getting started replaces the repeated onboarding",
    body: "The three \"Onboarding & Setup\" menu items are gone. This one hub lists every setup step of the workspaces a company has, grouped, with a Do it button. It shows in the menu only while setup is open, and disappears on its own once every required step is done. Pulpit is complete, so Pulpit's menu does not show it.",
    live: "Local only until the admin.pulpitcabs.com update.",
  },
  {
    group: "Getting started",
    path: "/getting-started",
    find: { text: "Replay the walkthrough", tag: "button" },
    label: "Welcome tour for a new client",
    title: "First sign-in walkthrough",
    body: "A new company's admin gets a short 5-step welcome tour once: welcome, your workspaces, company details, first vehicle and driver, invite your team. Press this to see it.",
  },
  // 4. Client portal
  {
    group: "Client portal",
    path: "/zenia",
    find: null,
    openUrl: "http://localhost:3021",
    title: "Client portal (separate app)",
    body: "client.zeniafleets.com: the first screen shows ZeniaFleets; after a client enters their email they see their transport company's brand (Pulpit's clients see Pulpit, as today). Open it with the button below.",
  },
];

const LS_ON = "zwn_on";
const LS_STEP = "zwn_step";
const read = (k, d) => { try { const v = sessionStorage.getItem(k); return v == null ? d : v; } catch { return d; } };
const write = (k, v) => { try { sessionStorage.setItem(k, String(v)); } catch { /* ignore */ } };

/**
 * Open a page. Most pages switch in place through the router; a stop marked
 * `reload` (the sign-in page reads its brand only when it loads) opens with a full
 * page load, and the tour picks up where it was from sessionStorage.
 * Returns true when the page is reloading.
 */
function go(path, reload) {
  const now = window.location.pathname + window.location.search;
  if (now === path) return false;
  if (reload) { window.location.assign(path); return true; }
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
  return false;
}

function findTarget(f) {
  if (!f) return null;
  if (f.selector) return document.querySelector(f.selector);
  if (f.text) {
    const tags = f.tag ? [f.tag] : ["h1", "h2", "h3", "button", "a", "label", "p", "span", "div"];
    let best = null;
    for (const el of document.querySelectorAll(tags.join(","))) {
      if (el.closest("#zwn-root")) continue;
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (f.exact ? t !== f.text : !t.includes(f.text)) continue;
      // Document order visits a parent before its children: keep the deepest match.
      if (!best || best.contains(el)) best = el;
    }
    return best;
  }
  return null;
}

function Tour() {
  const [on, setOn] = useState(() => read(LS_ON, "") === "1" || /[?&]whatsnew\b/.test(window.location.search));
  const [step, setStep] = useState(() => Math.min(Number(read(LS_STEP, 0)) || 0, STOPS.length - 1));
  const [rect, setRect] = useState(null);
  const [status, setStatus] = useState("");
  const targetRef = useRef(null);
  const stop = STOPS[step];

  useEffect(() => { write(LS_ON, on ? "1" : ""); }, [on]);
  useEffect(() => { write(LS_STEP, step); }, [step]);

  // Open the stop's page, then wait for the element to appear.
  useEffect(() => {
    if (!on) return undefined;
    let cancelled = false;
    targetRef.current = null;
    setRect(null);
    setStatus("Opening the page");
    (async () => {
      const path = typeof stop.path === "function" ? await stop.path() : stop.path;
      if (cancelled) return;
      if (go(path, stop.reload)) return;
      if (!stop.find) { setStatus(""); return; }
      // Let the router swap the page first, so the old page cannot match.
      await new Promise((r) => setTimeout(r, 350));
      for (let i = 0; i < 60 && !cancelled; i++) {
        const el = findTarget(stop.find);
        if (el) {
          targetRef.current = el;
          el.scrollIntoView({ block: "center", behavior: "smooth" });
          setStatus("");
          return;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!cancelled) {
        const needs = String(path).startsWith("/zenia") ? "Sign in to the Control Center at /zenia/login first." : "Sign in to the fleet console at /login first.";
        setStatus(`The new element did not appear. ${needs}`);
      }
    })();
    return () => { cancelled = true; };
  }, [on, step]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the element while the page scrolls or resizes.
  useLayoutEffect(() => {
    if (!on) return undefined;
    const tick = () => {
      let el = targetRef.current;
      // Pages redraw once their data arrives; find the element again when that happens.
      if (el && !document.contains(el)) { el = findTarget(stop.find); targetRef.current = el; }
      if (el && document.contains(el)) {
        const a = el.getBoundingClientRect();
        const box = (stop.find && stop.find.closest && el.closest(stop.find.closest)) || el;
        const b = box.getBoundingClientRect();
        const key = [a.top, a.left, a.width, a.height, b.top, b.left, b.width, b.height].join(",");
        setRect((p) => (p && p.key === key ? p : {
          key,
          anchor: { top: a.top, left: a.left, width: a.width, height: a.height },
          top: b.top, left: b.left, width: b.width, height: b.height,
        }));
      }
    };
    // A timer rather than animation frames: frames pause in background tabs.
    tick();
    const timer = setInterval(tick, 120);
    window.addEventListener("scroll", tick, true);
    window.addEventListener("resize", tick);
    return () => { clearInterval(timer); window.removeEventListener("scroll", tick, true); window.removeEventListener("resize", tick); };
  }, [on, step]);

  const next = useCallback(() => setStep((s) => Math.min(s + 1, STOPS.length - 1)), []);
  const back = useCallback(() => setStep((s) => Math.max(s - 1, 0)), []);
  useEffect(() => {
    if (!on) return undefined;
    const k = (e) => {
      if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") back();
      if (e.key === "Escape") setOn(false);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [on, next, back]);

  if (!on) {
    return (
      <button type="button" className="zwn-pill" onClick={() => { setStep(0); setOn(true); }}>
        <span className="zwn-dot" /> What's new
      </button>
    );
  }

  const pad = 6;
  const ring = rect && { top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 };
  // The arrow bubble points at the anchor (the heading or element): above it, or
  // below it when there is no room above.
  const a = rect && rect.anchor;
  const above = a && a.top > 90;
  const bubble = a && {
    left: Math.max(12, Math.min(a.left, window.innerWidth - 300)),
    top: above ? a.top - pad - 64 : a.top + a.height + pad + 14,
  };
  const arrowX = a && Math.max(18, Math.min(a.left + 28 - (bubble?.left || 0), 260));

  return (
    <>
      {ring && <div className="zwn-ring" style={ring} />}
      {ring && stop.label && (
        <div className={`zwn-bubble ${above ? "up" : "down"}`} style={bubble}>
          <span className="zwn-new">NEW</span> {stop.label}
          <svg className="zwn-arrow" style={{ left: arrowX }} width="22" height="30" viewBox="0 0 22 30" aria-hidden="true">
            {above
              ? <path d="M11 0 V22 M3 15 L11 26 L19 15" stroke={ORANGE} strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              : <path d="M11 30 V8 M3 15 L11 4 L19 15" stroke={ORANGE} strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
          </svg>
        </div>
      )}
      <aside className="zwn-panel" role="dialog" aria-label="What's new tour">
        <div className="zwn-top">
          <span className="zwn-group">{stop.group}</span>
          <button type="button" className="zwn-x" aria-label="Close the tour" onClick={() => setOn(false)}>×</button>
        </div>
        <h2 className="zwn-title">{stop.title}</h2>
        <p className="zwn-body">{stop.body}</p>
        {stop.live && <p className="zwn-live">{stop.live}</p>}
        {status && <p className="zwn-status">{status}</p>}
        {stop.openUrl && (
          <a className="zwn-open" href={stop.openUrl} target="_blank" rel="noreferrer">Open {stop.openUrl.replace(/^https?:\/\//, "")}</a>
        )}
        <div className="zwn-nav">
          <span className="zwn-count">{step + 1} of {STOPS.length}</span>
          <button type="button" className="zwn-btn" onClick={back} disabled={step === 0}>Back</button>
          {step < STOPS.length - 1
            ? <button type="button" className="zwn-btn zwn-primary" onClick={next}>Next</button>
            : <button type="button" className="zwn-btn zwn-primary" onClick={() => setOn(false)}>Finish</button>}
        </div>
        <p className="zwn-hint">Arrow keys move between stops. Esc closes. Local preview only.</p>
      </aside>
    </>
  );
}

const CSS = `
#zwn-root{position:fixed;inset:0;pointer-events:none;z-index:2147483000;font-family:Inter,"Segoe UI",system-ui,sans-serif}
#zwn-root *{box-sizing:border-box}
.zwn-pill{pointer-events:auto;position:fixed;left:16px;bottom:16px;display:inline-flex;align-items:center;gap:8px;padding:9px 14px;border-radius:999px;border:0;background:#191922;color:#fff;font:600 13px/1 inherit;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25)}
.zwn-pill:focus-visible,.zwn-btn:focus-visible,.zwn-x:focus-visible,.zwn-open:focus-visible{outline:2px solid ${ORANGE};outline-offset:2px}
.zwn-dot{width:8px;height:8px;border-radius:50%;background:${ORANGE};box-shadow:0 0 0 0 rgba(249,79,16,.6);animation:zwn-pulse 1.6s infinite}
.zwn-ring{position:fixed;border:3px solid ${ORANGE};border-radius:10px;box-shadow:0 0 0 6px rgba(249,79,16,.18),0 0 0 9999px rgba(25,25,34,.12);transition:all .2s ease}
.zwn-bubble{position:fixed;max-width:290px;padding:8px 12px;border-radius:8px;background:${ORANGE};color:#fff;font:600 13px/1.35 inherit;box-shadow:0 8px 24px rgba(0,0,0,.25)}
.zwn-new{display:inline-block;margin-right:6px;padding:1px 6px;border-radius:4px;background:#fff;color:${ORANGE};font-size:11px;letter-spacing:.06em}
.zwn-arrow{position:absolute}
.zwn-bubble.up .zwn-arrow{top:100%}
.zwn-bubble.down .zwn-arrow{bottom:100%}
.zwn-panel{pointer-events:auto;position:fixed;right:16px;bottom:16px;width:min(360px,calc(100vw - 32px));padding:16px;border-radius:12px;background:#191922;color:#F4F1EC;box-shadow:0 16px 40px rgba(0,0,0,.35);display:grid;gap:8px}
.zwn-top{display:flex;align-items:center;gap:8px}
.zwn-group{font:600 11px/1.3 inherit;letter-spacing:.07em;text-transform:uppercase;color:${ORANGE}}
.zwn-x{margin-left:auto;border:0;background:transparent;color:#F4F1EC;font-size:20px;line-height:1;cursor:pointer;padding:2px 6px}
.zwn-title{margin:0;font:700 17px/1.25 inherit;color:#fff}
.zwn-body{margin:0;font:400 14px/1.5 inherit;color:#E4E1DC}
.zwn-live{margin:0;font:500 12.5px/1.4 inherit;color:#FBF9F6;padding:6px 8px;border-radius:6px;background:rgba(255,255,255,.08)}
.zwn-status{margin:0;font:500 12.5px/1.4 inherit;color:#FFC7B3}
.zwn-open{justify-self:start;color:#fff;font:600 13px/1 inherit;padding:8px 12px;border-radius:8px;background:rgba(249,79,16,.25);text-decoration:none}
.zwn-nav{display:flex;align-items:center;gap:8px;margin-top:4px}
.zwn-count{margin-right:auto;font:500 12px/1 inherit;color:#B9B5AE;font-variant-numeric:tabular-nums}
.zwn-btn{border:1px solid rgba(255,255,255,.2);background:transparent;color:#fff;font:600 13px/1 inherit;padding:8px 14px;border-radius:8px;cursor:pointer}
.zwn-btn:disabled{opacity:.4;cursor:default}
.zwn-primary{background:${ORANGE};border-color:${ORANGE}}
.zwn-hint{margin:0;font:400 11.5px/1.3 inherit;color:#8E8A84}
@keyframes zwn-pulse{0%{box-shadow:0 0 0 0 rgba(249,79,16,.6)}70%{box-shadow:0 0 0 8px rgba(249,79,16,0)}100%{box-shadow:0 0 0 0 rgba(249,79,16,0)}}
@media (prefers-reduced-motion: reduce){.zwn-dot{animation:none}.zwn-ring{transition:none}}
`;

export function mountWhatsNew() {
  if (document.getElementById("zwn-root")) return;
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);
  const el = document.createElement("div");
  el.id = "zwn-root";
  document.body.appendChild(el);
  createRoot(el).render(<Tour />);
}
