import React, { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import Icon from "../../icons.jsx";
import { api } from "../../api.js";
import { Avatar, ToastProvider } from "./ui.jsx";
import { STAGE_LABEL, isTypingTarget, modalOpen } from "./model.js";
import Home from "./Home.jsx";
import Sales from "./Sales.jsx";
import LeadPage from "./Lead.jsx";
import Customers from "./Customers.jsx";
import Customer from "./Customer.jsx";
import Pricing from "./Pricing.jsx";
import Docs from "./Docs.jsx";
import Billing from "./Billing.jsx";
import Platform from "./Platform.jsx";
import "./control.css";

/**
 * ZENIAFLEETS CONTROL: the back office ZeniaFleets staff use to sell, start,
 * run and bill customer tenants. Pulpit is one tenant among many here.
 *
 * Mounted at /zenia/* by ZeniaShell, which owns the sign-in guard.
 */

const NAV = [
  { to: "/zenia", label: "Home", icon: "home", key: "h", end: true },
  { to: "/zenia/sales", label: "Sales", icon: "board", key: "s" },
  { to: "/zenia/customers", label: "Customers", icon: "building", key: "c" },
  { to: "/zenia/pricing", label: "Pricing", icon: "tag", key: "p" },
  { to: "/zenia/docs", label: "Onboarding & docs", icon: "book", key: "d" },
  { to: "/zenia/billing", label: "Billing & audit", icon: "invoice", key: "b" },
  { to: "/zenia/platform", label: "Platform", icon: "server", key: "i" },
];

function sectionFor(pathname) {
  const seg = pathname.replace(/^\/zenia\/?/, "").split("/")[0];
  return NAV.find((n) => n.to === `/zenia/${seg}`) || NAV[0];
}

export default function ControlShell({ user, onSignOut }) {
  const location = useLocation();
  const navigate = useNavigate();
  const section = sectionFor(location.pathname);

  useEffect(() => { document.title = `${section.label} | ZeniaFleets Control`; }, [section.label]);

  // "g" then a letter jumps between sections. Ignored while typing or while a sheet is open.
  useEffect(() => {
    let pending = 0;
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e) || modalOpen()) return;
      if (e.key === "/") {
        e.preventDefault();
        document.getElementById("zc-global-search")?.focus();
        return;
      }
      if (e.key === "g") { pending = Date.now(); return; }
      if (pending && Date.now() - pending < 1200) {
        const hit = NAV.find((n) => n.key === e.key.toLowerCase());
        pending = 0;
        if (hit) { e.preventDefault(); navigate(hit.to); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  return (
    <ToastProvider>
      <div className="zc">
        <aside className="zc-side" aria-label="Control Center">
          <div className="zc-brand">
            <img src="/brand/zeniafleets.svg" alt="" />
            <div className="zc-brand__name">
              ZeniaFleets
              <span className="zc-brand__ctx">Control</span>
            </div>
          </div>
          <nav className="zc-nav" aria-label="Sections">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end}
                className={({ isActive }) => `zc-nav__item${isActive ? " active" : ""}`}
                title={`${n.label} (g then ${n.key})`}>
                <Icon name={n.icon} size={16} />
                <span>{n.label}</span>
                <span className="zc-nav__key" aria-hidden="true">g {n.key}</span>
              </NavLink>
            ))}
          </nav>
          <div className="zc-side__foot">
            <Avatar who={user.email || user.name} large />
            <div className="zc-side__who">
              <b>{user.name || "ZeniaFleets staff"}</b>
              <small>{user.email}</small>
            </div>
            <button type="button" className="zc-iconbtn" onClick={onSignOut} aria-label="Sign out" title="Sign out">
              <Icon name="logout" size={16} />
            </button>
          </div>
        </aside>

        <div className="zc-frame">
          <header className="zc-top">
            <h1>{section.label}</h1>
            <div className="zc-top__right">
              <GlobalSearch />
            </div>
          </header>
          <main className="zc-main" id="zc-main">
            <Routes>
              <Route index element={<Home />} />
              <Route path="sales" element={<Sales />} />
              <Route path="sales/:leadId" element={<LeadPage />} />
              <Route path="customers" element={<Customers />} />
              <Route path="customers/:tenantId" element={<Customer />} />
              <Route path="customers/:tenantId/:tab" element={<Customer />} />
              <Route path="pricing" element={<Pricing />} />
              <Route path="pricing/:tab" element={<Pricing />} />
              <Route path="docs" element={<Docs />} />
              <Route path="docs/:slug" element={<Docs />} />
              <Route path="billing" element={<Billing />} />
              <Route path="platform" element={<Platform />} />
              <Route path="platform/:tab" element={<Platform />} />
              <Route path="*" element={<Navigate to="/zenia" replace />} />
            </Routes>
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}

/**
 * Finds a lead or a customer by name from anywhere. Both lists are fetched the
 * first time the box is focused and filtered in the browser after that, so
 * typing never waits on the network.
 */
function GlobalSearch() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [src, setSrc] = useState({ loaded: false, at: 0, leads: [], tenants: [], errors: [] });
  const loading = useRef(false);
  const boxRef = useRef(null);

  const load = async () => {
    // Refresh at most once a minute so a lead added a moment ago is findable.
    if (loading.current || (src.loaded && Date.now() - src.at < 60000)) return;
    loading.current = true;
    const [l, t] = await Promise.allSettled([api("/platform/sales/leads"), api("/platform/tenants")]);
    const errors = [];
    if (l.status === "rejected") errors.push("leads");
    if (t.status === "rejected") errors.push("customers");
    setSrc({
      loaded: true,
      at: Date.now(),
      leads: l.status === "fulfilled" ? l.value.leads || [] : [],
      tenants: t.status === "fulfilled" ? t.value.tenants || [] : [],
      errors,
    });
    loading.current = false;
  };

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const hit = (...vals) => vals.some((v) => String(v || "").toLowerCase().includes(s));
    const leads = src.leads
      .filter((l) => hit(l.company, l.contact_name, l.city, l.phone, l.email))
      .slice(0, 6)
      .map((l) => ({ kind: "Leads", id: `l${l.id}`, title: l.company, meta: `${STAGE_LABEL[l.stage] || l.stage}${l.city ? `, ${l.city}` : ""}`, to: `/zenia/sales/${l.id}` }));
    const tenants = src.tenants
      .filter((t) => hit(t.name, t.slug))
      .slice(0, 6)
      .map((t) => ({ kind: "Customers", id: `t${t.id}`, title: t.name, meta: t.slug, to: `/zenia/customers/${t.id}` }));
    return [...leads, ...tenants];
  }, [q, src]);

  useEffect(() => { setHi(0); }, [q]);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);

  const go = (r) => {
    if (!r) return;
    setOpen(false);
    setQ("");
    navigate(r.to);
    document.getElementById("zc-global-search")?.blur();
  };

  const onKey = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); go(results[hi]); }
    else if (e.key === "Escape") { setOpen(false); e.currentTarget.blur(); }
  };

  let lastKind = "";
  return (
    <div className="zc-search" ref={boxRef}>
      <div className="zc-search__box">
        <Icon name="search" size={15} />
        <label htmlFor="zc-global-search" className="zc-sr">Search leads and customers</label>
        <input id="zc-global-search" type="search" autoComplete="off" placeholder="Search leads and customers"
          value={q} role="combobox" aria-expanded={open && !!q} aria-controls="zc-search-results"
          aria-activedescendant={results[hi] ? `zc-sr-${results[hi].id}` : undefined}
          onFocus={() => { load(); setOpen(true); }}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onKeyDown={onKey} />
        <span className="zc-kbd" aria-hidden="true">/</span>
      </div>
      {open && q.trim() && (
        <div className="zc-search__pop" id="zc-search-results" role="listbox" aria-label="Search results">
          {!src.loaded && <div className="zc-search__note">Searching</div>}
          {src.loaded && results.length === 0 && <div className="zc-search__note">No lead or customer matches "{q.trim()}".</div>}
          {results.map((r, i) => {
            const head = r.kind !== lastKind ? <div className="zc-search__group" key={`h${r.kind}`}>{r.kind}</div> : null;
            lastKind = r.kind;
            return (
              <React.Fragment key={r.id}>
                {head}
                <div id={`zc-sr-${r.id}`} role="option" aria-selected={i === hi} className={`zc-search__opt${i === hi ? " hi" : ""}`}
                  onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); go(r); }}>
                  <Icon name={r.kind === "Leads" ? "board" : "building"} size={14} />
                  <b>{r.title}</b>
                  <span>{r.meta}</span>
                </div>
              </React.Fragment>
            );
          })}
          {src.errors.length > 0 && (
            <div className="zc-search__note">Could not search {src.errors.join(" or ")}: the server did not answer. Reload the page to try again.</div>
          )}
        </div>
      )}
    </div>
  );
}
