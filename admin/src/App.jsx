import React, { useEffect, useState, lazy, Suspense } from "react";
import { Routes, Route, NavLink, Navigate, useLocation, useNavigate } from "react-router-dom";
import { api, getToken, clearSession, currentUser } from "./api.js";
import { WORKSPACES, navItems, navSections, moduleForPath } from "./workspaces.js";
import Icon from "./icons.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { MOBILE_LABEL, only10 } from "./components/bits.jsx";
import { Dropdown, MenuItem, Avatar, Button } from "./components/ui.jsx";
import { Toaster, toast } from "./components/toast.jsx";
import { applyTheme } from "./theme/brand.js";
import NotEntitled from "./pages/NotEntitled.jsx";
import Login from "./pages/Login.jsx";
const LogbookDay = lazy(() => import("./pages/LogbookDay.jsx"));
const Dashboard = lazy(() => import("./pages/Dashboard.jsx"));
const Visitors = lazy(() => import("./pages/Visitors.jsx"));
const Riders = lazy(() => import("./pages/Riders.jsx"));
const Bookings = lazy(() => import("./pages/Bookings.jsx"));
const BookingDetail = lazy(() => import("./pages/BookingDetail.jsx"));
const Fleet = lazy(() => import("./pages/Fleet.jsx"));
const Rates = lazy(() => import("./pages/Rates.jsx"));
const Simulator = lazy(() => import("./pages/Simulator.jsx"));
const Settlements = lazy(() => import("./pages/Settlements.jsx"));
const Promos = lazy(() => import("./pages/Promos.jsx"));
const VendorRegistrations = lazy(() => import("./pages/VendorRegistrations.jsx"));
const Stub = lazy(() => import("./pages/Stub.jsx"));
const AppsConsole = lazy(() => import("./pages/apps/AppsConsole.jsx"));
const EtmsTower = lazy(() => import("./pages/etms/EtmsTower.jsx"));
const EtmsEmployees = lazy(() => import("./pages/etms/EtmsEmployees.jsx"));
const EtmsRoster = lazy(() => import("./pages/etms/EtmsRoster.jsx"));
const EtmsAllocation = lazy(() => import("./pages/etms/EtmsAllocation.jsx"));
const EtmsRoutePlanning = lazy(() => import("./pages/etms/EtmsRoutePlanning.jsx"));
const EtmsRouteMaking = lazy(() => import("./pages/etms/EtmsRouteMaking.jsx"));
const EtmsDispatcher = lazy(() => import("./pages/etms/EtmsDispatcher.jsx"));
const EtmsBilling = lazy(() => import("./pages/etms/EtmsBilling.jsx"));
const EtmsSos = lazy(() => import("./pages/etms/EtmsSos.jsx"));
const EtmsDriverMobile = lazy(() => import("./pages/etms/EtmsDriverMobile.jsx"));
const EtmsMobileApps = lazy(() => import("./pages/etms/EtmsMobileApps.jsx"));
const EtmsRouteHub = lazy(() => import("./pages/etms/EtmsRouteHub.jsx"));
const EtmsEmployeeTracking = lazy(() => import("./pages/etms/EtmsEmployeeTracking.jsx"));
const EtmsEscortDesk = lazy(() => import("./pages/etms/EtmsEscortDesk.jsx"));
const EtmsVendorSettlement = lazy(() => import("./pages/etms/EtmsVendorSettlement.jsx"));
const EtmsScorecard = lazy(() => import("./pages/etms/EtmsScorecard.jsx"));
const RentalLocations = lazy(() => import("./pages/rental/RentalLocations.jsx"));
const RentalTracking = lazy(() => import("./pages/rental/RentalTracking.jsx"));
const RentalCompliance = lazy(() => import("./pages/rental/RentalCompliance.jsx"));
const RentalFinance = lazy(() => import("./pages/rental/RentalFinance.jsx"));
const RentalSettings = lazy(() => import("./pages/rental/RentalSettings.jsx"));
const RentalOpsBoard = lazy(() => import("./pages/rental/RentalOpsBoard.jsx"));
const RentalVendors = lazy(() => import("./pages/rental/RentalVendors.jsx"));
const RentalCustomers = lazy(() => import("./pages/rental/RentalCustomers.jsx"));
const RentalLoyalty = lazy(() => import("./pages/rental/RentalLoyalty.jsx"));
const RentalInquiries = lazy(() => import("./pages/rental/RentalInquiries.jsx"));
const RentalRateCard = lazy(() => import("./pages/rental/RentalRateCard.jsx"));
const RentalTeam = lazy(() => import("./pages/rental/RentalTeam.jsx"));
const RentalTV = lazy(() => import("./pages/rental/RentalTV.jsx"));
const UnifiedFleetTvWall = lazy(() => import("./pages/tv/UnifiedFleetTvWall.jsx"));
const CoreLiveTracking = lazy(() => import("./pages/core/CoreLiveTracking.jsx"));
const RentalReservations = lazy(() => import("./pages/rental/RentalReservations.jsx"));
const RentalAvailability = lazy(() => import("./pages/rental/RentalAvailability.jsx"));
const RentalAgreements = lazy(() => import("./pages/rental/RentalAgreements.jsx"));
const RentalHandover = lazy(() => import("./pages/rental/RentalHandover.jsx"));
const RentalReturns = lazy(() => import("./pages/rental/RentalReturns.jsx"));
const RentalClaims = lazy(() => import("./pages/rental/RentalClaims.jsx"));
const RentalLeasing = lazy(() => import("./pages/rental/RentalLeasing.jsx"));
const SettingsWhiteLabel = lazy(() => import("./pages/SettingsWhiteLabel.jsx"));
const CompanyDetails = lazy(() => import("./pages/CompanyDetails.jsx"));
const SettingsSecurity = lazy(() => import("./pages/SettingsSecurity.jsx"));
const CorporateDashboard = lazy(() => import("./pages/corporate/CorporateDashboard.jsx"));
const CorporateBookings = lazy(() => import("./pages/corporate/CorporateBookings.jsx"));
const CorporateClients = lazy(() => import("./pages/corporate/CorporateClients.jsx"));
const CorporateGuests = lazy(() => import("./pages/corporate/CorporateGuests.jsx"));
const CorporateInvoicing = lazy(() => import("./pages/corporate/CorporateInvoicing.jsx"));
const CorporateLeads = lazy(() => import("./pages/corporate/CorporateLeads.jsx"));
const CorporateQuotations = lazy(() => import("./pages/corporate/CorporateQuotations.jsx"));
const CorporateStateRates = lazy(() => import("./pages/corporate/CorporateStateRates.jsx"));
const CorporateCallsVisits = lazy(() => import("./pages/corporate/CorporateCallsVisits.jsx"));
const CorporateVendorRecon = lazy(() => import("./pages/corporate/CorporateVendorRecon.jsx"));
const CorporateProfitAnalytics = lazy(() => import("./pages/corporate/CorporateProfitAnalytics.jsx"));
const CorporateMargin = lazy(() => import("./pages/corporate/CorporateMargin.jsx"));
const CorporateOnboarding = lazy(() => import("./pages/corporate/CorporateOnboarding.jsx"));
const FleetOnboarding = lazy(() => import("./pages/FleetOnboarding.jsx"));
const CorporateRateCards = lazy(() => import("./pages/corporate/CorporateRateCards.jsx"));
import { FinanceOverview, FinanceCoA, FinanceJournal, FinanceLedger, FinanceTB, FinancePnL, FinanceBS, FinanceDayBook } from "./pages/finance/Finance.jsx";
const FinanceInvoices = lazy(() => import("./pages/finance/FinanceInvoices.jsx"));
const InvoicesHome = lazy(() => import("./pages/invoices/InvoicesHome.jsx"));
const AllotmentBoard = lazy(() => import("./pages/dispatch/AllotmentBoard.jsx"));
const InvoiceEditor = lazy(() => import("./pages/invoices/InvoiceEditor.jsx"));
const InvoiceView = lazy(() => import("./pages/invoices/InvoiceView.jsx"));
const FinanceReceivables = lazy(() => import("./pages/finance/FinanceReceivables.jsx"));
const FinanceExpenses = lazy(() => import("./pages/finance/FinanceExpenses.jsx"));
const FinanceWallet = lazy(() => import("./pages/finance/FinanceWallet.jsx"));
const FinanceBanking = lazy(() => import("./pages/finance/FinanceBanking.jsx"));
const FinanceSettlement = lazy(() => import("./pages/finance/FinanceSettlement.jsx"));
const FinanceGst = lazy(() => import("./pages/finance/FinanceGst.jsx"));
const DutySlip = lazy(() => import("./pages/DutySlip.jsx"));
const SharedStatement = lazy(() => import("./pages/gov/SharedStatement.jsx"));
const EnterpriseCore = lazy(() => import("./pages/core/EnterpriseCore.jsx"));
const CorePricing = lazy(() => import("./pages/core/CorePricing.jsx"));
const CoreModule = lazy(() => import("./pages/core/CoreModule.jsx"));
const CoreSubscription = lazy(() => import("./pages/core/CoreSubscription.jsx"));
const ZeniaShell = lazy(() => import("./pages/platform/ZeniaShell.jsx"));
const ZeniaLogin = lazy(() => import("./pages/platform/ZeniaLogin.jsx"));
const ControlLogin = lazy(() => import("./pages/control/ControlLogin.jsx"));
import { isControlHost } from "./pages/control/host.js";
const CoreRoles = lazy(() => import("./pages/core/CoreRoles.jsx"));
const Notifications = lazy(() => import("./pages/core/Notifications.jsx"));
const GovDashboard = lazy(() => import("./pages/gov/GovDashboard.jsx"));
const GovOnboarding = lazy(() => import("./pages/gov/GovOnboarding.jsx"));
const GovTenders = lazy(() => import("./pages/gov/GovTenders.jsx"));
const GovContracts = lazy(() => import("./pages/gov/GovContracts.jsx"));
const GovDepartments = lazy(() => import("./pages/gov/GovDepartments.jsx"));
const GovVendors = lazy(() => import("./pages/gov/GovVendors.jsx"));
const GovDrivers = lazy(() => import("./pages/gov/GovDrivers.jsx"));
const GovVehicles = lazy(() => import("./pages/gov/GovVehicles.jsx"));
const GovLogbook = lazy(() => import("./pages/gov/GovLogbook.jsx"));
const GovBilling = lazy(() => import("./pages/gov/GovBilling.jsx"));
const GovRecon = lazy(() => import("./pages/gov/GovRecon.jsx"));
const GovReports = lazy(() => import("./pages/gov/GovReports.jsx"));
const GovBG = lazy(() => import("./pages/gov/GovBG.jsx"));
const ZohoInvoices = lazy(() => import("./pages/ZohoInvoices.jsx"));
const GettingStarted = lazy(() => import("./pages/GettingStarted.jsx"));
import { GettingStartedNavItem, WelcomeWalkthrough } from "./components/GettingStartedShell.jsx";

/** Shell context: what /me said, filtered through the viewing-as lens. */
export const ShellContext = React.createContext({ ctx: null, lensModules: null, entitled: [] });

/**
 * Does this link need an EXACT match to count as active?
 * Yes when another menu entry lives beneath it - "/corporate" is the parent of
 * "/corporate/clients", so a prefix match would keep the Dashboard highlighted
 * while you are on Clients. "/" is always a root.
 */
function isNavRoot(to, allPaths) {
  if (to === "/") return true;
  return allPaths.some((p) => p !== to && p.startsWith(to.endsWith("/") ? to : to + "/"));
}

// which workspace a given real path belongs to (for restoring the switcher on reload)
const FLEET_PATHS = ["/", "/visitors", "/bookings", "/fleet", "/rates", "/simulator", "/settlements"];

/**
 * Two-pixel bar across the top while anything is in flight.
 *
 * Screens keep their content while they refresh (see useAsync), which is the
 * right call, but silence about a request the user just triggered reads as a
 * dead click. This is the one place that says "working" without taking the
 * screen away. It waits 180 ms before appearing so the common fast response
 * never causes a flicker.
 */
function TopProgress() {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let timer = null;
    const onChange = (e) => {
      if (e.detail > 0) {
        if (!timer) timer = setTimeout(() => { setBusy(true); timer = null; }, 180);
      } else {
        if (timer) { clearTimeout(timer); timer = null; }
        setBusy(false);
      }
    };
    window.addEventListener("zenia:inflight", onChange);
    return () => { window.removeEventListener("zenia:inflight", onChange); if (timer) clearTimeout(timer); };
  }, []);
  return <div className={`topbar-progress${busy ? " on" : ""}`} aria-hidden="true" />;
}

/** Read a picked image, downscale to a 160px square data-URL. */
function fileToAvatar(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(file.type)) return reject(new Error("Pick an image file."));
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const SIZE = 160;
      const canvas = document.createElement("canvas");
      canvas.width = SIZE; canvas.height = SIZE;
      const ctx = canvas.getContext("2d");
      const side = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That image could not be read.")); };
    img.src = url;
  });
}

function ProfileModal({ user, ctxUser, isAdmin, onClose }) {
  const navigate = useNavigate();
  const [v, setV] = useState({
    name: user?.name || "",
    email: user?.email || "",
    phone: ctxUser?.phone || user?.phone || "",
    current_password: "", new_password: "", confirm_password: "",
  });
  const [avatar, setAvatar] = useState(ctxUser?.avatar ?? user?.avatar ?? null);
  const [avatarTouched, setAvatarTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const fileRef = React.useRef(null);
  const initials = (v.name || "OP").split(" ").map((s) => s[0]).slice(0, 2).join("").toUpperCase();
  const memberSince = ctxUser?.member_since || user?.member_since;

  useEffect(() => {
    const esc = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const pickPhoto = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try { setAvatar(await fileToAvatar(f)); setAvatarTouched(true); setErr(""); }
    catch (ex) { setErr(ex.message); }
  };

  const save = async () => {
    if (v.new_password && v.new_password !== v.confirm_password) {
      return setErr("The new password and its confirmation don't match.");
    }
    setBusy(true); setErr("");
    try {
      const body = { name: v.name, email: v.email, phone: v.phone, current_password: v.current_password, new_password: v.new_password };
      if (avatarTouched) body.avatar = avatar; // untouched: not sent, so unchanged
      const r = await api("/auth/profile", { method: "PATCH", body });
      // the token keeps the old identity until it expires; the stored copy is what the UI reads
      try {
        const stored = JSON.parse(localStorage.getItem("fleet_ops_user") || "{}");
        localStorage.setItem("fleet_ops_user", JSON.stringify({ ...stored, name: r.user.name, email: r.user.email, phone: r.user.phone, avatar: r.user.avatar }));
      } catch { /* stored copy stays stale; harmless */ }
      toast.ok("Profile saved");
      setTimeout(() => window.location.reload(), 400);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" style={{ width: "min(580px, 94vw)" }} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal__close" aria-label="Close" onClick={onClose}><Icon name="x" size={16} /></button>
        <h2>My profile</h2>
        <div className="gmodal__sub">Who you are on this console. The photo and name show wherever you act.</div>

        <div className="pf-photo">
          {avatar
            ? <img className="pf-photo__img" src={avatar} alt="Profile" />
            : <span className="pf-photo__ph">{initials}</span>}
          <div className="pf-photo__btns">
            <button type="button" className="btn small" onClick={() => fileRef.current?.click()}>
              <Icon name="camera" size={14} />{avatar ? "Change photo" : "Upload photo"}
            </button>
            {avatar && <button type="button" className="btn small plain" onClick={() => { setAvatar(null); setAvatarTouched(true); }}>Remove</button>}
            <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={pickPhoto} />
          </div>
        </div>

        <div className="gform" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <label>Name<input className="input" value={v.name} onChange={set("name")} /></label>
          <label>{MOBILE_LABEL}<input className="input" inputMode="numeric" maxLength={10} placeholder="10-digit mobile" value={v.phone} onChange={(e) => setV({ ...v, phone: only10(e.target.value) })} /></label>
          <label style={{ gridColumn: "1 / -1" }}>Sign-in email
            <input className="input" type="email" value={v.email} onChange={set("email")} />
          </label>
        </div>

        <div className="pf-facts">
          <span><small>Role</small><b>{ctxUser?.roleLabel || user?.role || "-"}</b></span>
          <span><small>Member since</small><b>{memberSince ? new Date(memberSince).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-"}</b></span>
          <span><small>Workspace</small><b>{user?.tenant_id ? "Tenant console" : "Platform"}</b></span>
        </div>

        {isAdmin && (
          <>
            <div className="pf-sec">Team &amp; access · you administer this console</div>
            <div className="pf-admin">
              <button type="button" className="pf-admin__btn" onClick={() => { onClose(); navigate("/core/roles?add=1"); }}>
                <span className="pf-admin__ic"><Icon name="userPlus" size={16} /></span>
                <span><b>Add admin / user</b><small>create a login &amp; hand over the password</small></span>
              </button>
              <button type="button" className="pf-admin__btn" onClick={() => { onClose(); navigate("/core/roles"); }}>
                <span className="pf-admin__ic"><Icon name="shield" size={16} /></span>
                <span><b>Roles &amp; permissions</b><small>who can open which module</small></span>
              </button>
            </div>
          </>
        )}

        <div className="pf-sec">Security · fill these only to change your password</div>
        <div className="gform" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
          <label>Current password<input className="input" type="password" autoComplete="current-password" value={v.current_password} onChange={set("current_password")} /></label>
          <label>New password<input className="input" type="password" autoComplete="new-password" placeholder="min 8 characters" value={v.new_password} onChange={set("new_password")} /></label>
          <label>Confirm new<input className="input" type="password" autoComplete="new-password" value={v.confirm_password} onChange={set("confirm_password")} /></label>
        </div>

        {err && <div className="error-note" style={{ marginTop: 12 }}>{err}</div>}
        <div className="gmodal__foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save profile"}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Tenant brand at the top of the shell. This console is white-label SaaS: the
 * TENANT's logo owns the top slot: the uploaded white-label logo, else the
 * logo file named in the tenant's branding (logo_url, e.g. Pulpit's
 * /brand/pulpit.png), else /brand/<slug>.png (old fallback, kept until every
 * box has run migrate-tenant-brand), with the letter chip as the fallback for
 * tenants that have not sent artwork. The collapsed rail shows the letter chip only.
 */
function TenantBrand({ tenant, logo, logoUrl, collapsed }) {
  const slug = (tenant?.slug || "").toLowerCase();
  const src = logo || logoUrl || (slug ? `/brand/${slug}.png` : null);
  const [imgOk, setImgOk] = useState(true);
  useEffect(() => { setImgOk(true); }, [src]);
  const letter = (tenant?.name || "Z").trim()[0].toUpperCase();
  if (collapsed) return <span className="brand__logo" title={tenant?.name || "ZeniaFleets"}>{letter}</span>;
  if (src && imgOk) {
    return (
      <div className="brand brand--img">
        <img className="brand__img" src={src} alt={tenant?.name || "workspace"} onError={() => setImgOk(false)} />
        <span className="brand__name">{tenant?.name || "ZeniaFleets"}<small>ON ZENIA</small></span>
      </div>
    );
  }
  return (
    <div className="brand">
      <span className="brand__logo">{letter}</span>
      <span className="brand__name">{tenant?.name || "Zenia"}<small>ON ZENIA</small></span>
    </div>
  );
}

/** One collapsible group in the sidebar. The group holding the current route is always open. */
function NavGroup({ sec, open, onToggle, allNavPaths, badges }) {
  return (
    <div className={`navgroup ${open ? "open" : ""}`}>
      <button type="button" className="navgroup__head" onClick={onToggle} aria-expanded={open}>
        {sec.icon && <Icon name={sec.icon} size={13} />}
        <span>{sec.label}</span>
        <Icon name="chevronDown" size={13} className="chev" />
      </button>
      <div className="navgroup__body">
        <div className="navgroup__inner">
          {sec.items.map((n) => <NavRow key={n.to} n={n} allNavPaths={allNavPaths} badges={badges} />)}
        </div>
      </div>
    </div>
  );
}

// Instant Module Pre-Fetcher: Eliminates 2-3s lazy-loading compilation delay across sidebar navigation
const prefetchRoutesMap = {
  "/w/corporate_live/transport-control-tower": () => import("./pages/etms/EtmsCommandHub.jsx"),
  "/w/corporate_live/employee-master": () => import("./pages/etms/EtmsEmployees.jsx"),
  "/w/corporate_live/roster-shifts": () => import("./pages/etms/EtmsRoster.jsx"),
  "/w/corporate_live/route-making": () => import("./pages/etms/EtmsRouteMaking.jsx"),
  "/w/corporate_live/route-planning": () => import("./pages/etms/EtmsRoutePlanning.jsx"),
  "/w/corporate_live/cab-allocation": () => import("./pages/etms/EtmsAllocation.jsx"),
  "/w/corporate_live/dispatcher-tower": () => import("./pages/etms/EtmsDispatcher.jsx"),
  "/w/corporate_live/driver-cockpit": () => import("./pages/etms/EtmsDriverMobile.jsx"),
  "/w/corporate_live/employee-tracking": () => import("./pages/etms/EtmsEmployeeTracking.jsx"),
  "/w/corporate_live/mobile-apps": () => import("./pages/etms/EtmsMobileApps.jsx"),
  "/w/corporate_live/sos-otp-boarding": () => import("./pages/etms/EtmsSafetyHub.jsx"),
  "/w/corporate_live/escort-desk": () => import("./pages/etms/EtmsEscortDesk.jsx"),
  "/w/corporate_live/transport-billing": () => import("./pages/etms/EtmsBilling.jsx"),
  "/w/corporate_live/vendor-settlement": () => import("./pages/etms/EtmsVendorSettlement.jsx"),
  "/w/corporate_live/sla-scorecard": () => import("./pages/etms/EtmsScorecard.jsx"),
  "/w/fleet/tv": () => import("./pages/tv/UnifiedFleetTvWall.jsx"),
};

const prefetchedSet = new Set();
function prefetchModule(path) {
  if (!path) return;
  const clean = String(path).split("?")[0];
  if (prefetchedSet.has(clean)) return;
  const loader = prefetchRoutesMap[clean];
  if (loader) {
    prefetchedSet.add(clean);
    loader().catch(() => {});
  }
}

function NavRow({ n, allNavPaths, badges }) {
  return (
    <NavLink
      to={n.to}
      end={isNavRoot(n.to, allNavPaths)}
      className="side__link"
      title={n.label}
      onMouseEnter={() => prefetchModule(n.to)}
      onFocus={() => prefetchModule(n.to)}
      onTouchStart={() => prefetchModule(n.to)}
    >
      <span className="side__link-icon">{n.icon ? <Icon name={n.icon} size={17} /> : <i className="side__dot" />}</span>
      <span className="lbl">{n.label}</span>
      {n.badgeKey && badges[n.badgeKey] > 0 && <span className="nav-badge">{badges[n.badgeKey]}</span>}
      {!n.real && <span className="nav-soon">soon</span>}
      {n.real && n.preview && <span className="nav-soon" title="Sample layout, not your data">Preview</span>}
    </NavLink>
  );
}

/** Command-style search over every screen this user may open. ⌘K / Ctrl+K focuses it. */
function GlobalSearch({ items }) {
  const navigate = useNavigate();
  const ref = React.useRef(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  useEffect(() => {
    const k = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ref.current?.focus(); setOpen(true); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const ql = q.trim().toLowerCase();
  const list = (ql ? items.filter((i) => `${i.label} ${i.group || ""} ${i.ws}`.toLowerCase().includes(ql)) : items).slice(0, 8);
  const go = (i) => { navigate(i.to); setQ(""); setOpen(false); ref.current?.blur(); };
  return (
    <div className="gsearch">
      <Icon name="search" size={16} />
      <input ref={ref} className="gsearch__in" placeholder="Search screens…" value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setHi(0); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 140)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === "Enter" && list[hi]) { e.preventDefault(); go(list[hi]); }
          else if (e.key === "Escape") { setOpen(false); ref.current?.blur(); }
        }} />
      <span className="gsearch__kbd"><span className="kbd">⌘</span><span className="kbd">K</span></span>
      {open && list.length > 0 && (
        <div className="gsearch__pop" role="listbox">
          {list.map((i, idx) => (
            <a key={i.to} href={i.to} role="option" aria-selected={idx === hi} className={`gsearch__opt ${idx === hi ? "hi" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); go(i); }} onMouseEnter={() => setHi(idx)}>
              <span className="ic"><Icon name={i.icon || "layout"} size={14} /></span>
              <span style={{ minWidth: 0 }}><b>{i.label}</b><small>{i.ws}{i.group ? ` · ${i.group}` : ""}</small></span>
              <span className="go">Enter ↵</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The attention centre: ONE bell for every control centre this tenant runs.
 * A source is read only when the caller holds its module, so a rental-only
 * tenant never probes Fleet Ops and nobody sees a workspace they do not have:
 *   Vehicle Rental      overdue cars, inquiries past the call SLA, bookings
 *                       awaiting confirmation, returns due, open GPS / SOS alerts
 *   Employee Transport  open SOS events, unacknowledged tower alerts
 *   Fleet Ops           bookings waiting for a driver, today's enquiries
 *   Documents           expired and expiring compliance documents
 * Refreshes every 60 s; the badge counts items, not fetches. "Acknowledge"
 * clears GPS and tower alerts; an SOS is always acknowledged deliberately on
 * its own screen.
 */
function NotificationBell({ modules }) {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [ackable, setAckable] = useState({ rental: [], etms: [] });
  const [loaded, setLoaded] = useState(false);
  // QA-2026-11: the caller's own in-app inbox (GET /notify/inbox), next to the attention items
  const [inbox, setInbox] = useState({ unread: 0, items: [] });
  const loadInbox = React.useCallback(async () => {
    const r = await api("/notify/inbox?limit=8").catch(() => null);
    if (r) setInbox({ unread: Number(r.unread) || 0, items: r.items || r.messages || [] });
  }, []);
  const key = (modules || []).join(",");
  const load = React.useCallback(async () => {
    if (!modules) return;
    const has = (k) => modules.includes(k);
    const rentalOn = has("rental.reservations");
    const [al, ob, iq, sos, tw, db, dx] = await Promise.all([
      rentalOn ? api("/rental/alerts?open=1&limit=15").catch(() => null) : null,
      rentalOn ? api("/rental/ops-board").catch(() => null) : null,
      rentalOn ? api("/rental/inquiry-queue").catch(() => null) : null,
      has("etms.sos") ? api("/etms/sos").catch(() => null) : null,
      has("etms.tower") ? api("/etms/tower/alerts?unacked=1").catch(() => null) : null,
      has("fleet.dashboard") ? api("/dashboard").catch(() => null) : null,
      has("core_docs") ? api("/docs/expiring").catch(() => null) : null,
    ]);
    const out = [];
    // ---- Employee Transport first: an open SOS outranks everything
    const openSos = (sos?.sos || []).filter((x) => !["acknowledged", "resolved", "closed", "false_alarm"].includes(String(x.status || "").toLowerCase()));
    if (openSos.length) out.push({ id: "etms-sos", tone: "bad", icon: "shield", t: `${openSos.length} open SOS in employee transport`, s: "Acknowledge each one on the SOS screen", to: "/w/corporate_live/sos-otp-boarding", when: "now" });
    // ---- Vehicle Rental
    const c = ob?.counts || {};
    if (c.overdue > 0) out.push({ id: "overdue", tone: "bad", icon: "clock", t: `${c.overdue} rental car${c.overdue > 1 ? "s" : ""} overdue for return`, s: "Call the customer, then flag on tracking if unreachable", to: "/w/vehicle_rental/tracking", when: "now" });
    const red = iq?.counts?.uncalled_red || 0, amber = iq?.counts?.uncalled_amber || 0;
    if (red > 0) out.push({ id: "sla-red", tone: "bad", icon: "phone", t: `${red} rental inquir${red > 1 ? "ies" : "y"} waiting over 2 hours`, s: "SLA breached. Nobody has called yet", to: "/w/vehicle_rental/inquiries", when: "now" });
    else if (amber > 0) out.push({ id: "sla-amber", tone: "warn", icon: "phone", t: `${amber} rental inquir${amber > 1 ? "ies" : "y"} waiting over 30 min`, s: "Call before the 2 hour SLA turns red", to: "/w/vehicle_rental/inquiries", when: "now" });
    if (c.pending > 0) out.push({ id: "pending", tone: "warn", icon: "calendar", t: `${c.pending} rental booking${c.pending > 1 ? "s" : ""} awaiting confirmation`, s: "Confirm or release the car", to: "/w/vehicle_rental/reservations", when: "today" });
    if (c.returning_today > 0) out.push({ id: "ret", tone: "info", icon: "recon", t: `${c.returning_today} rental return${c.returning_today > 1 ? "s" : ""} due today`, s: "Inspection and settlement at return", to: "/w/vehicle_rental/returns-charges", when: "today" });
    const als = al?.alerts || [];
    // one row per car and alert type (the newest); acknowledge still clears every open one
    const seen = new Set();
    const latest = als.filter((a) => { const k = `${a.kind}:${a.vehicle_id || a.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
    for (const a of latest.slice(0, 8)) {
      const bad = ["sos", "geofence_enter", "offline", "overdue", "ignition_unauthorized", "duplicate_booking", "vendor_no_show"].includes(a.kind) || a.severity === "high" || a.severity === "critical";
      const detail = [a.vehicle_id ? `Vehicle #${a.vehicle_id}` : "", humanDetail(a.detail)].filter(Boolean).join(" · ");
      out.push({ id: "a" + a.id, tone: bad ? "bad" : "warn", icon: a.kind === "sos" ? "shield" : a.kind === "overspeed" ? "zap" : a.kind === "offline" ? "alertCircle" : "pin", t: (a.kind || "alert").replace(/_/g, " ").replace(/^\w/, (m) => m.toUpperCase()), s: detail || "Open the control tower for the live picture", to: "/w/vehicle_rental/tracking", when: relTime(a.at || a.created_at) });
    }
    // ---- Employee Transport tower
    const tws = tw?.alerts || [];
    if (tws.length) out.push({ id: "etms-tower", tone: "warn", icon: "monitor", t: `${tws.length} transport alert${tws.length > 1 ? "s" : ""} unacknowledged`, s: "Employee transport control tower", to: "/w/corporate_live/transport-control-tower", when: relTime(tws[0].at || tws[0].created_at) });
    // ---- Fleet Ops
    if (db?.unassigned > 0) out.push({ id: "fleet-unassigned", tone: "warn", icon: "board", t: `${db.unassigned} booking${db.unassigned > 1 ? "s" : ""} waiting for a driver`, s: "Fleet Ops booking queue", to: "/bookings", when: "now" });
    if (db?.inquiry?.today > 0) out.push({ id: "fleet-enq", tone: "info", icon: "globe", t: `${db.inquiry.today} new enquir${db.inquiry.today > 1 ? "ies" : "y"} today`, s: "Website and phone enquiries", to: "/visitors", when: "today" });
    // ---- Documents
    if (dx?.expired > 0) out.push({ id: "docs-expired", tone: "bad", icon: "fileText", t: `${dx.expired} document${dx.expired > 1 ? "s" : ""} expired`, s: "Vehicles, drivers or vendors running on lapsed papers", to: "/core/m/core_docs", when: "now" });
    else if (dx?.expiring > 0) out.push({ id: "docs-expiring", tone: "warn", icon: "fileText", t: `${dx.expiring} document${dx.expiring > 1 ? "s" : ""} expiring soon`, s: `Renew within ${dx.window_days || 30} days`, to: "/core/m/core_docs", when: "soon" });
    setAckable({ rental: als, etms: tws }); setItems(out); setLoaded(true);
  }, [key]); // eslint-disable-line
  // poll every 60 s, only while the tab is visible; catch up when it becomes visible again
  useEffect(() => {
    const tick = () => { if (typeof document === "undefined" || !document.hidden) { load(); loadInbox(); } };
    tick();
    const t = setInterval(tick, 60000);
    const onVis = () => { if (!document.hidden) tick(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [load, loadInbox]);
  async function readOne(m) {
    if (m.unread !== false && !m.read_at) await api(`/notify/inbox/${m.id}/read`, { method: "POST" }).catch(() => null);
    loadInbox();
  }
  async function readAll() {
    try { await api("/notify/inbox/read-all", { method: "POST" }); loadInbox(); }
    catch (e) { toast.bad("Could not mark as read", e.message); }
  }
  const urgent = items.some((i) => i.tone === "bad");
  const ackCount = ackable.rental.length + ackable.etms.length;
  async function ackAll() {
    try {
      await Promise.all([
        ...ackable.rental.map((a) => api(`/rental/alerts/${a.id}/ack`, { method: "POST" })),
        ...ackable.etms.map((a) => api(`/etms/tower/alerts/${a.id}/ack`, { method: "POST" })),
      ]);
      toast.ok("Alerts acknowledged", `${ackCount} alert${ackCount === 1 ? "" : "s"} cleared`); load();
    } catch (e) { toast.bad("Could not acknowledge", e.message); }
  }
  if (!modules) return null;
  const towers = [
    modules.includes("core.live_tracking") && { to: "/w/enterprise_core/live-tracking", label: "Unified live tracking" },
    modules.includes("rental.reservations") && { to: "/w/vehicle_rental/tracking", label: "Rental control tower" },
    modules.includes("etms.tower") && { to: "/w/corporate_live/transport-control-tower", label: "Transport control tower" },
  ].filter(Boolean);
  return (
    <Dropdown wide trigger={({ open }) => (
      <button type="button" className={`tb-btn ${open ? "on" : ""}`} aria-label="Notifications" title="Notifications">
        <Icon name="bell" size={17} />
        {items.length + inbox.unread > 0 && <span className={`tb-btn__dot ${urgent ? "" : "calm"}`}>{items.length + inbox.unread > 9 ? "9+" : items.length + inbox.unread}</span>}
      </button>
    )}>
      {({ close }) => (
        <>
          <div className="dd__head"><b>Needs attention</b>{ackCount > 0 && <button className="btn tiny plain" onClick={ackAll}><Icon name="checkSmall" size={12} />Acknowledge {ackCount} alert{ackCount === 1 ? "" : "s"}</button>}</div>
          {!loaded ? <div className="dd__empty">Checking…</div> : !items.length ? (
            <div className="dd__empty"><Icon name="checkCircle" size={22} style={{ color: "var(--ok)", marginBottom: 6 }} /><br />All clear. Nothing needs you right now.</div>
          ) : items.map((i) => (
            <button key={i.id} type="button" className={`notif notif--${i.tone}`} onClick={() => { close(); navigate(i.to); }}>
              <span className="notif__ic"><Icon name={i.icon} size={16} /></span>
              <span className="notif__body">
                <span className="notif__t">{i.t}<small>{i.when}</small></span>
                <span className="notif__s">{i.s}</span>
              </span>
              <span className="notif__unread" />
            </button>
          ))}
          <div className="dd__head" style={{ marginTop: 6 }}>
            <b>Messages for you{inbox.unread ? ` (${inbox.unread} unread)` : ""}</b>
            {inbox.unread > 0 && <button className="btn tiny plain" onClick={readAll}><Icon name="checkSmall" size={12} />Mark all read</button>}
          </div>
          {!inbox.items.length ? <div className="dd__empty">No messages.</div> : inbox.items.map((m) => (
            <button key={`m${m.id}`} type="button" className={`notif notif--${m.unread === false || m.read_at ? "info" : "warn"}`} onClick={() => readOne(m)}>
              <span className="notif__ic"><Icon name="bell" size={16} /></span>
              <span className="notif__body">
                <span className="notif__t">{m.label || m.title || m.event_key}<small>{m.created_at ? relTime(m.created_at) : ""}</small></span>
                <span className="notif__s">{String(m.body || "").slice(0, 140)}</span>
              </span>
              {m.unread !== false && !m.read_at ? <span className="notif__unread" /> : null}
            </button>
          ))}
          {towers.length > 0 && <div className="dd__foot">{towers.map((t) => <button key={t.to} className="btn tiny link" onClick={() => { close(); navigate(t.to); }}>{t.label} <Icon name="arrowRight" size={12} /></button>)}</div>}
        </>
      )}
    </Dropdown>
  );
}
const relTime = (v) => { const m = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 60000)); return m < 1 ? "now" : m < 60 ? m + "m" : m < 1440 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d"; };
/** Engine alert text carries raw ISO timestamps; show them as "23 Sept, 19:39" instead. */
const humanDetail = (s) => String(s || "").replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, (iso) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }));

/** Human title for the current route, from the active workspace's menu. */
function titleFor(pathname, sections, ws) {
  let best = null;
  for (const sec of sections) for (const i of sec.items) {
    if (pathname === i.to || (i.to !== "/" && pathname.startsWith(i.to + "/"))) { if (!best || i.to.length > best.item.to.length) best = { item: i, group: sec.label }; }
  }
  if (best) return { title: best.item.label, group: best.group, ws: ws.label };
  // the invoice workspace is shared by Finance, Corporate and Government
  if (/^\/invoices(\/|$)/.test(pathname)) {
    const t = pathname === "/invoices" ? "Invoices" : pathname === "/invoices/new" ? "New invoice" : /\/edit$/.test(pathname) ? "Edit invoice" : "Invoice";
    return { title: t, group: "Invoices", ws: "Billing" };
  }
  const seg = pathname.split("/").filter(Boolean).pop() || "Dashboard";
  return { title: seg.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()), group: null, ws: ws.label };
}

function Shell({ children }) {
  const user = currentUser();
  const location = useLocation();
  const navigate = useNavigate();
  const [ctx, setCtx] = useState(null); // { tenant, workspaces, tenants, modules, user }
  const [badges, setBadges] = useState({});
  const [activeWs, setActiveWs] = useState(() => localStorage.getItem("fleet_ops_ws") || "fleet_ops");
  const [role, setRole] = useState(() => {
    localStorage.removeItem("fleet_ops_view_role");
    return sessionStorage.getItem("fleet_ops_view_role") || user?.role_key || user?.role || "org_owner";
  });
  const [rolesData, setRolesData] = useState(null);
  const [editProfile, setEditProfile] = useState(false);
  const [branding, setBranding] = useState(null); // the tenant's white-label: logo, colour, powered-by
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("zf_side_collapsed") === "1");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState(() => { try { return JSON.parse(localStorage.getItem("zf_nav_open") || "{}"); } catch { return {}; } });
  const [workspaceSwitcherOpen, setWorkspaceSwitcherOpen] = useState(() => localStorage.getItem("zf_workspace_switcher_open") !== "0");
  const [workspaceNavOpen, setWorkspaceNavOpen] = useState(() => localStorage.getItem("zf_workspace_nav_open") !== "0");

  useEffect(() => {
    // /me first; the Fleet Ops badges and the role matrix are only fetched when
    // this tenant actually has those modules (a rental-only tenant would 403).
    // The white-label colour and logo theme the whole console for the tenant.
    const loadBrand = () => api("/settings/branding").then((r) => {
      setBranding(r.branding || null);
      // the tenant palette (Settings > Theme); primary_color is the legacy single colour
      const theme = { ...(r.branding?.theme || {}), primary: r.branding?.theme?.primary || r.branding?.primary_color };
      applyTheme(theme);
      try { localStorage.setItem("zf_theme", JSON.stringify(theme)); } catch {}
    }).catch(() => {});
    const loadMe = () => api("/me").then((me) => {
      setCtx(me);
      loadBrand();
      const mods = me?.modules || [];
      if (mods.some((m) => String(m).startsWith("fleet."))) api("/dashboard").then((d) => setBadges((b) => ({ ...b, unassigned: d.unassigned, enquiriesToday: d.inquiry?.today }))).catch(() => {});
      if (mods.includes("fleet.bookings") || mods.includes("corp.pipeline")) api("/dispatch/counts").then((d) => setBadges((b) => ({ ...b, allotment: d.needs_driver }))).catch(() => {});
      if ((me?.workspaces || []).includes("enterprise_core") || mods.includes("core.roles")) api("/core/roles").then(setRolesData).catch(() => {});
    }).catch(() => {});
    loadMe();
    // Subscription & Billing fires this after a workspace toggle so the switcher
    // and nav reflect the new entitlements without a page reload; White-label
    // fires the other after a save so the new colour applies at once.
    window.addEventListener("zenia:entitlements-changed", loadMe);
    window.addEventListener("zenia:branding-changed", loadBrand);
    return () => { window.removeEventListener("zenia:entitlements-changed", loadMe); window.removeEventListener("zenia:branding-changed", loadBrand); };
  }, []);

  // The company's public brand data (its logo file, names). The shell takes a
  // company's own bits from its settings, never from a file picked by slug.
  const [pubBrand, setPubBrand] = useState(null);
  const tenantIdForBrand = ctx?.tenant?.id;
  useEffect(() => {
    if (!tenantIdForBrand) return undefined;
    let live = true;
    fetch(`/admin/v1/branding?tenant_id=${encodeURIComponent(tenantIdForBrand)}`)
      .then((r) => r.json())
      .then((j) => { if (live && j && j.ok) setPubBrand(j.branding || null); })
      .catch(() => {});
    return () => { live = false; };
  }, [tenantIdForBrand]);

  // keep the switcher in sync with the current path; close the mobile drawer on navigation
  useEffect(() => {
    setMobileOpen(false);
    const p = location.pathname;
    // ?ws=<key> marks a GUEST VIEW: a shared-master screen opened from another
    // workspace. The sidebar stays in that workspace, with no silent flip to
    // Enterprise Core, which is exactly the jump users found confusing.
    const guest = new URLSearchParams(location.search).get("ws");
    const m = p.match(/^\/w\/([^/]+)/);
    if (m && WORKSPACES[m[1]]) setActiveWs(m[1]);
    else if (guest && WORKSPACES[guest]) setActiveWs(guest);
    else if (p === "/core" || p.startsWith("/core/")) setActiveWs("enterprise_core");
    else if (p === "/gov" || p.startsWith("/gov/")) setActiveWs("gov_contracts");
    else if (p === "/finance" || p.startsWith("/finance/")) setActiveWs("finance");
    else if (p === "/corporate" || p.startsWith("/corporate/")) setActiveWs("corporate");
    else if (FLEET_PATHS.includes(p) || p.startsWith("/bookings")) setActiveWs("fleet_ops");
  }, [location.pathname, location.search]); // eslint-disable-line

  // a tenant with exactly one workspace lives in it: never leave the switcher on a workspace they don't have
  useEffect(() => {
    const ws = ctx?.workspaces;
    if (ws && ws.length && !ws.includes(activeWs) && !location.pathname.startsWith("/core")) {
      setActiveWs(ws[0]); localStorage.setItem("fleet_ops_ws", ws[0]);
    }
  }, [ctx]); // eslint-disable-line

  /**
   * The viewing-as LENS. The API enforces for real on every call; this makes
   * the sidebar tell the truth for the chosen role: a role granted only the
   * government modules sees only the government workspace. It lives for ONE
   * browser session, so a Super Admin who once peeked through a restricted
   * lens is not left restricted on every later login.
   */
  const viewRole = rolesData?.roles?.find((r) => r.key === role) || null;
  const lensModules = ctx?.modules && viewRole && !viewRole.is_admin
    ? ctx.modules.filter((m) => viewRole.grants.includes(m))
    : ctx?.modules || null;
  const wsModules = {};
  for (const m of rolesData?.modules || []) (wsModules[m.workspace] = wsModules[m.workspace] || []).push(m.key);

  const entitledAll = ctx?.workspaces || ["fleet_ops"];
  const entitled = viewRole && !viewRole.is_admin && rolesData
    ? entitledAll.filter((k) => (wsModules[k] || []).some((mk) => (lensModules || []).includes(mk)))
    : entitledAll;
  const ws = WORKSPACES[activeWs] || WORKSPACES.fleet_ops;
  const isAdminUser = ["platform_admin", "org_owner", "org_admin"].includes(user?.role)
    || !!(rolesData?.roles || []).find((r) => r.key === user?.role_key && r.is_admin);
  const tenant = ctx?.tenant;
  const usedPct = tenant ? Math.min(100, Math.round((tenant.cabs_used / tenant.cabs_limit) * 100)) : 0;
  const rentalOn = !ctx?.modules || ctx.modules.some((m) => String(m).startsWith("rental."));
  const sideBodyRef = React.useRef(null);
  const sideScrollRef = React.useRef(null);
  const workspaceSwitchingRef = React.useRef(false);

  const pickWorkspace = (key) => {
    workspaceSwitchingRef.current = true;
    setActiveWs(key);
    setWorkspaceNavOpen(true);
    localStorage.setItem("zf_workspace_nav_open", "1");
    localStorage.setItem("fleet_ops_ws", key);
    const first = (navSections(key, lensModules)[0] || {}).items?.[0];
    if (first) navigate(first.to);
  };

  /**
   * Client-side gate. The API is the real enforcement; this only stops the
   * screen firing requests it will be refused for, and explains why. Until /me
   * resolves, `ctx` is null and nothing is blocked, so a slow network shows the
   * screen rather than a false "not in your plan".
   */
  const needed = moduleForPath(location.pathname);
  // the invoice workspace serves Finance, Corporate and Government alike (the
  // API rule is the same "any of" these modules)
  const INVOICE_MODULES = ["fin.invoices", "corp.invoicing", "gov.billing", "gov.recon", "gov.contracts"];
  const gate = (() => {
    if (!ctx || !ctx.modules || !needed) return { blocked: false };
    if (ctx.modules.includes(needed)) return { blocked: false };
    if (/^\/(finance\/)?invoices(\/|$)/.test(location.pathname) && INVOICE_MODULES.some((m) => ctx.modules.includes(m))) return { blocked: false };
    // the Allotment Board serves Fleet Ops and Corporate alike (API: any of the two)
    if (location.pathname === "/dispatch" && ["fleet.bookings", "corp.pipeline"].some((m) => ctx.modules.includes(m))) return { blocked: false };
    const label = navItems(activeWs).find((n) => n.key === needed)?.label;
    const boughtByTenant = (ctx.entitledModules || []).includes(needed);
    return { blocked: true, label, reason: boughtByTenant ? "role" : "plan" };
  })();

  const sections = navSections(activeWs, lensModules);
  const allNavPaths = sections.flatMap((sec) => sec.items.map((i) => i.to));
  const page = titleFor(location.pathname, sections, ws);
  const searchItems = entitled.flatMap((k) => navSections(k, lensModules).flatMap((sec) => sec.items.filter((i) => i.real).map((i) => ({ ...i, group: sec.label, ws: WORKSPACES[k]?.label || k }))));

  // Keep the selected screen fully visible after a group expands or navigation
  // changes. This is especially useful on short laptop/mobile viewports where
  // the active row can otherwise land half behind the scroll boundary.
  useEffect(() => {
    if (workspaceSwitchingRef.current) {
      workspaceSwitchingRef.current = false;
      const timer = window.setTimeout(() => sideBodyRef.current?.scrollTo({ top: 0, behavior: "smooth" }), 80);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      const active = sideScrollRef.current?.querySelector(".side__link.active");
      active?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [location.pathname, activeWs, openGroups]);

  const toggleGroup = (label, currentOpen) =>
    setOpenGroups((s) => {
      const current = s[label] !== undefined ? s[label] : currentOpen;
      const next = !current;
      const n = { ...s, [label]: next };
      localStorage.setItem("zf_nav_open", JSON.stringify(n));
      return n;
    });
  const toggleCollapse = () => setCollapsed((c) => { localStorage.setItem("zf_side_collapsed", c ? "0" : "1"); return !c; });
  const avatarSrc = ctx?.user?.avatar || user?.avatar;
  const isTv = location.pathname.endsWith("/tv");
  const isStudio = location.pathname.includes("/route-making") || location.pathname.includes("/route_making");
  const hasMod = (k) => (ctx?.modules || []).includes(k);
  // the tab names the screen and the tenant: "Reservations · <tenant name>"
  useEffect(() => { document.title = `${page.title} · ${branding?.product_name || tenant?.name || "ZeniaFleets"}`; }, [page.title, tenant?.name, branding?.product_name]);

  return (
    <ShellContext.Provider value={{ ctx, lensModules, entitled }}>
    <div className={`layout ${collapsed ? "side-collapsed" : ""}`}>
      <TopProgress />
      {mobileOpen && <div className="side__scrim" onClick={() => setMobileOpen(false)} />}
      <aside className={`side ${mobileOpen ? "open" : ""} ${workspaceNavOpen ? "" : "side--nav-collapsed"}`}>
        <div className="side__top">
          <TenantBrand tenant={tenant} logo={branding?.logo} logoUrl={pubBrand?.logo_url} collapsed={collapsed} />
          <button type="button" className="side__collapse" onClick={toggleCollapse} title={collapsed ? "Expand menu" : "Collapse menu"} aria-label="Toggle menu width"><Icon name="chevronsLeft" size={15} /></button>
        </div>

        <div ref={sideBodyRef} className="side__body">
        <div ref={sideScrollRef} className="side__scroll">
          {/* one setup guide for the whole console; renders nothing once setup is finished */}
          <GettingStartedNavItem />
          {/* Unified Module Accordion Sidebar */}
          {(entitled.length > 0 ? entitled : [activeWs]).map((key) => {
            const w = WORKSPACES[key];
            if (!w) return null;
            const isActive = key === activeWs;
            return (
              <div key={key} style={{ marginBottom: 4 }}>
                {isActive ? (
                  <>
                    <div className="ws-current" title={w.label}>
                      <span className="ws-current__icon"><Icon name={w.icon} size={16} /></span>
                      <span className="ws-current__name" style={{ minWidth: 0 }}><b>{w.label}</b><small>{w.sub}</small></span>
                      <button
                        type="button"
                        className="ws-current__toggle"
                        aria-label={`${workspaceNavOpen ? "Collapse" : "Expand"} ${w.label} navigation`}
                        aria-expanded={workspaceNavOpen}
                        onClick={() => setWorkspaceNavOpen((value) => { const next = !value; localStorage.setItem("zf_workspace_nav_open", next ? "1" : "0"); return next; })}
                      >
                        <Icon name="chevronDown" size={14} className={workspaceNavOpen ? "is-open" : ""} />
                      </button>
                    </div>
                    <div className={`workspace-nav-body ${workspaceNavOpen ? "is-open" : ""}`} style={{ borderLeft: "2px solid #e5e7eb", marginLeft: 6, paddingLeft: 4 }}>
                      <nav className="side__nav">
                        {sections.map((sec, si) => {
                          if (!sec.label) return sec.items.map((n) => <NavRow key={n.to} n={n} allNavPaths={allNavPaths} badges={badges} />);
                          const holdsRoute = sec.items.some((i) => location.pathname === i.to || location.pathname.startsWith(i.to + "/"));
                          const open = openGroups[sec.label] !== undefined ? openGroups[sec.label] : holdsRoute;
                          return <NavGroup key={si} sec={sec} open={open} onToggle={() => toggleGroup(sec.label, open)} allNavPaths={allNavPaths} badges={badges} />;
                        })}
                      </nav>
                    </div>
                  </>
                ) : (
                  <button type="button" className="ws" onClick={() => pickWorkspace(key)} style={{ width: "100%" }}>
                    <span className="ws__icon"><Icon name={w.icon} size={15} /></span>
                    <span><b>{w.label}</b><small>{w.sub}</small></span>
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="side__bottom">
          {tenant && (
            <div className="plan-card">
              <div className="plan-card__row">
                <span className="plan-card__name">{tenant.plan?.replace(/^\w/, (c) => c.toUpperCase())} plan</span>
                <span className="plan-card__manage" onClick={() => { setActiveWs("enterprise_core"); localStorage.setItem("fleet_ops_ws", "enterprise_core"); navigate("/core/subscription"); }}>Manage ›</span>
              </div>
              <div className="plan-bar"><div className="plan-bar__fill" style={{ width: `${usedPct}%` }} /></div>
              <div className="plan-card__meta">{tenant.cabs_used} / {tenant.cabs_limit} vehicles used</div>
            </div>
          )}

          {(rolesData?.roles || []).length > 1 && (
            <div className="viewas">
              <div className="viewas__label">Viewing as</div>
              <select className="viewas__select" value={role} onChange={(e) => { setRole(e.target.value); sessionStorage.setItem("fleet_ops_view_role", e.target.value); }}>
                {(rolesData?.roles || [{ key: "org_owner", label: "Super Admin" }]).map((r) => (
                  <option key={r.key} value={r.key}>{r.label}</option>
                ))}
              </select>
              {viewRole && !viewRole.is_admin && (
                <div className="viewas__note">Lens: {(viewRole.grants || []).length} module(s). The API enforces this for {viewRole.label}'s real users.</div>
              )}
            </div>
          )}

          {branding?.powered_by !== false && (
            <div className="side__powered">
              <img src="/brand/zeniafleets.svg" alt="" />
              <span><b>ZeniaFleets</b><br />Powered by ZeniaPex India Pvt Ltd</span>
            </div>
          )}
        </div>
        </div>
      </aside>

      <main className="main">
        {!isTv && (
          <header className="topbar">
            <button type="button" className="tb-btn topbar__burger" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Icon name="menu" size={18} /></button>
            <div className="topbar__ctx">
              <div className="topbar__crumb">{page.ws}{page.group && <><Icon name="chevronRight" size={11} />{page.group}</>}</div>
              <div className="topbar__title">{page.title}</div>
            </div>
            <div className="topbar__spacer" />
            <GlobalSearch items={searchItems} />
            <a className="tb-live" href="/w/fleet/tv" onClick={(e) => { e.preventDefault(); navigate("/w/fleet/tv"); }} title="Open 360° Unified Fleet NOC TV Command Center"><i />TV Wall</a>
            <NotificationBell modules={ctx?.modules || null} />
            <div className="tb-sep" />
            <Dropdown trigger={({ open }) => (
              <button type="button" className={`tb-user ${open ? "on" : ""}`} aria-label="Account menu">
                <Avatar name={user?.name || "Operator"} src={avatarSrc} />
                <span className="tb-user__name"><b>{user?.name || "Signed in"}</b><small>{ctx?.user?.roleLabel || user?.role || "ops"}</small></span>
                <Icon name="chevronDown" size={14} />
              </button>
            )}>
              {({ close }) => (
                <>
                  <div className="pm-head"><Avatar name={user?.name || "Operator"} src={avatarSrc} size="lg" /><div><b>{user?.name || "Signed in"}</b><small>{user?.email || ""}</small></div></div>
                  <div className="dd__sep" />
                  <MenuItem icon="user" onClick={() => { close(); setEditProfile(true); }}>My profile<small>name, photo, password</small></MenuItem>
                  <MenuItem icon="checkCircle" onClick={() => { close(); navigate("/getting-started"); }}>Setup guide<small>checklist and how each workspace works</small></MenuItem>
                  {activeWs === "vehicle_rental" && hasMod("rental.availability") && <MenuItem icon="userPlus" onClick={() => { close(); navigate("/w/vehicle_rental/team"); }}>Rental team &amp; access</MenuItem>}
                  {activeWs === "vehicle_rental" && hasMod("rental.availability") && <MenuItem icon="settings" onClick={() => { close(); navigate("/w/vehicle_rental/settings"); }}>Rental configuration</MenuItem>}
                  {isAdminUser && (ctx?.workspaces || []).includes("enterprise_core") && <MenuItem icon="shield" onClick={() => { close(); navigate("/core/roles"); }}>Roles &amp; permissions</MenuItem>}
                  {isAdminUser && (ctx?.workspaces || []).includes("enterprise_core") && <MenuItem icon="settings" onClick={() => { close(); navigate("/core/white-label"); }}>White-label &amp; SaaS</MenuItem>}
                  {activeWs === "corporate_live" && (
                    <>
                      <div className="dd__sep" />
                      <MenuItem icon="phone" onClick={() => { close(); navigate("/w/corporate_live/mobile-apps"); }}>Mobile Apps<small>Driver &amp; Employee preview</small></MenuItem>
                    </>
                  )}
                  <div className="dd__sep" />
                  <MenuItem icon="logout" danger onClick={() => { clearSession(); window.location.href = "/login"; }}>Sign out</MenuItem>
                </>
              )}
            </Dropdown>
          </header>
        )}
        <div className={`page ${isTv || isStudio ? "page--tv" : ""}`}>
          <ErrorBoundary resetKey={location.pathname}>
            {editProfile && <ProfileModal user={user} ctxUser={ctx?.user} isAdmin={isAdminUser} onClose={() => setEditProfile(false)} />}
            {/* the TV board is a fixed full-screen overlay: an animated transform on its wrapper would trap it */}
            <div className={isTv || isStudio ? "" : "page-enter"} key={location.pathname}>
              {gate.blocked
                ? <NotEntitled moduleLabel={gate.label} reason={gate.reason} roleLabel={ctx?.user?.roleLabel} />
                : children}
            </div>
          </ErrorBoundary>
        </div>
      </main>
      <Toaster />
      <WelcomeWalkthrough ctx={ctx} />
    </div>
    </ShellContext.Provider>
  );
}

/**
 * The root URL. A Fleet Ops tenant sees its dashboard; a tenant whose plan has
 * no Fleet Ops (for example a rental-only operator) lands on the first screen
 * of its first workspace instead of on a "not in your plan" wall.
 */
function Home() {
  const { ctx, lensModules } = React.useContext(ShellContext);
  if (!ctx) return <div className="loading-row"><span className="spinner" />Opening your workspace…</div>;
  if ((ctx.modules || []).includes("fleet.dashboard")) return <Dashboard />;
  const wsKey = (ctx.workspaces || [])[0];
  const first = wsKey ? (navSections(wsKey, lensModules)[0] || {}).items?.[0] : null;
  if (first) return <Navigate to={first.to} replace />;
  return <Dashboard />;
}

function Protected({ children }) {
  const location = useLocation();
  if (!getToken()) return <Navigate to="/login" state={{ from: location }} replace />;
  return <Shell>{children}</Shell>;
}

export default function App() {
  const location = useLocation();

  useEffect(() => {
    // Background idle preload: downloads and caches all core module chunks in memory after initial render
    const timer = setTimeout(() => {
      Object.keys(prefetchRoutesMap).forEach((p) => prefetchModule(p));
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  // control.* serves only the Control Center: every other path lands on /zenia.
  if (isControlHost() && !location.pathname.startsWith("/zenia")) return <Navigate to="/zenia" replace />;
  return (
    <Suspense fallback={<div style={{ padding: 36, textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>Loading module…</div>}>
      <Routes>
      {/* PUBLIC driver/guest digital duty slip - no admin shell, no auth */}
      <Route path="/d/:code" element={<DutySlip />} />
      {/* PUBLIC vendor payment statement shared from a government contract - the token is the key */}
      <Route path="/s/:token" element={<SharedStatement />} />
      {/* the driver's daily logbook - public, one link per deployed cab */}
      <Route path="/l/:token" element={<LogbookDay />} />
      {/* PUBLIC Standalone Driver Mobile App - native smartphone experience, no admin shell */}
      <Route path="/m/driver" element={<EtmsDriverMobile standalone />} />
      <Route path="/driver/app" element={<EtmsDriverMobile standalone />} />
      <Route path="/driver/cockpit" element={<EtmsDriverMobile standalone />} />
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Protected><Home /></Protected>} />
      <Route path="/visitors" element={<Protected><Visitors /></Protected>} />
      <Route path="/bookings" element={<Protected><Bookings /></Protected>} />
      <Route path="/bookings/:id" element={<Protected><BookingDetail /></Protected>} />
      <Route path="/riders" element={<Protected><Riders /></Protected>} />
      {/* the Fleet Ops driver/vehicle screen was a thinner duplicate of the
          master; one table, one screen. Redirect keeps old links working. */}
      <Route path="/fleet" element={<Navigate to="/core/drivers" replace />} />
      <Route path="/rates" element={<Protected><Rates /></Protected>} />
      <Route path="/simulator" element={<Protected><Simulator /></Protected>} />
      <Route path="/settlements" element={<Protected><Settlements /></Protected>} />
      <Route path="/promos" element={<Protected><Promos /></Protected>} />
      {/* Business Inquiries folded into the Enquiries queue (/visitors); corporate leads now land there as source=corporate. */}
      <Route path="/business-inquiries" element={<Navigate to="/visitors?source=corporate" replace />} />
      <Route path="/vendor-registrations" element={<Protected><VendorRegistrations /></Protected>} />
      <Route path="/apps" element={<Protected><AppsConsole /></Protected>} />
      <Route path="/corporate" element={<Protected><CorporateDashboard /></Protected>} />
      {/* the kanban duplicated Booking Management; old links land on the real screen */}
      <Route path="/corporate/pipeline" element={<Navigate to="/corporate/bookings" replace />} />
      <Route path="/corporate/bookings" element={<Protected><CorporateBookings /></Protected>} />
      <Route path="/corporate/clients" element={<Protected><CorporateClients /></Protected>} />
      <Route path="/corporate/guests" element={<Protected><CorporateGuests /></Protected>} />
      <Route path="/corporate/invoicing" element={<Protected><CorporateInvoicing /></Protected>} />
      <Route path="/corporate/leads" element={<Protected><CorporateLeads /></Protected>} />
      <Route path="/corporate/quotations" element={<Protected><CorporateQuotations /></Protected>} />
      <Route path="/corporate/state-rates" element={<Protected><CorporateStateRates /></Protected>} />
      <Route path="/corporate/calls-visits" element={<Protected><CorporateCallsVisits /></Protected>} />
      <Route path="/corporate/vendor-recon" element={<Protected><CorporateVendorRecon /></Protected>} />
      <Route path="/corporate/profit" element={<Protected><CorporateProfitAnalytics /></Protected>} />
      <Route path="/corporate/margin" element={<Protected><CorporateMargin /></Protected>} />
      <Route path="/corporate/onboarding" element={<Protected><CorporateOnboarding /></Protected>} />
      <Route path="/fleet/onboarding" element={<Protected><FleetOnboarding /></Protected>} />
      <Route path="/getting-started" element={<Protected><GettingStarted /></Protected>} />
      <Route path="/corporate/rate-cards" element={<Protected><CorporateRateCards /></Protected>} />
      <Route path="/finance" element={<Protected><FinanceOverview /></Protected>} />
      {/* one invoice workspace for corporate, government and one-off invoices */}
      <Route path="/invoices" element={<Protected><InvoicesHome /></Protected>} />
      <Route path="/dispatch" element={<Protected><AllotmentBoard /></Protected>} />
      <Route path="/invoices/new" element={<Protected><InvoiceEditor /></Protected>} />
      <Route path="/invoices/:id" element={<Protected><InvoiceView /></Protected>} />
      <Route path="/invoices/:id/edit" element={<Protected><InvoiceEditor /></Protected>} />
      <Route path="/finance/invoices" element={<Protected><InvoicesHome /></Protected>} />
      <Route path="/finance/invoices/classic" element={<Protected><FinanceInvoices /></Protected>} />
      <Route path="/finance/receivables" element={<Protected><FinanceReceivables /></Protected>} />
      <Route path="/finance/expenses" element={<Protected><FinanceExpenses /></Protected>} />
      <Route path="/finance/wallet" element={<Protected><FinanceWallet /></Protected>} />
      <Route path="/finance/banking" element={<Protected><FinanceBanking /></Protected>} />
      <Route path="/finance/settlement" element={<Protected><FinanceSettlement /></Protected>} />
      <Route path="/finance/gst" element={<Protected><FinanceGst /></Protected>} />
      <Route path="/finance/accounts" element={<Protected><FinanceCoA /></Protected>} />
      <Route path="/finance/journal" element={<Protected><FinanceJournal /></Protected>} />
      <Route path="/finance/ledger" element={<Protected><FinanceLedger /></Protected>} />
      <Route path="/finance/ledger/:code" element={<Protected><FinanceLedger /></Protected>} />
      <Route path="/finance/trial-balance" element={<Protected><FinanceTB /></Protected>} />
      <Route path="/finance/pnl" element={<Protected><FinancePnL /></Protected>} />
      <Route path="/finance/balance-sheet" element={<Protected><FinanceBS /></Protected>} />
      <Route path="/finance/daybook" element={<Protected><FinanceDayBook /></Protected>} />
      {/* The real book: Zoho Books, one component, filtered by segment */}
      <Route path="/corporate/customers" element={<Protected><ZohoInvoices segment="corporate" /></Protected>} />
      {/* Enterprise Core */}
      <Route path="/core" element={<Protected><EnterpriseCore /></Protected>} />
      <Route path="/core/vehicles" element={<Protected><EnterpriseCore entity="vehicles" /></Protected>} />
      <Route path="/core/drivers" element={<Protected><EnterpriseCore entity="drivers" /></Protected>} />
      <Route path="/core/fleets" element={<Protected><EnterpriseCore entity="fleets" /></Protected>} />
      <Route path="/core/vendors" element={<Protected><EnterpriseCore entity="vendors" /></Protected>} />
      <Route path="/core/customers" element={<Protected><EnterpriseCore entity="customers" /></Protected>} />
      <Route path="/core/pricing" element={<Protected><CorePricing /></Protected>} />
      <Route path="/core/pricing/:tab" element={<Protected><CorePricing /></Protected>} />
      <Route path="/core/m/:key" element={<Protected><CoreModule /></Protected>} />
      <Route path="/core/subscription" element={<Protected><CoreSubscription /></Protected>} />
      <Route path="/core/roles" element={<Protected><CoreRoles /></Protected>} />
      <Route path="/core/white-label" element={<Protected><SettingsWhiteLabel /></Protected>} />
      <Route path="/core/company" element={<Protected><CompanyDetails /></Protected>} />
      <Route path="/core/security" element={<Protected><SettingsSecurity /></Protected>} />
      {/* Notification Center is the one Core module with a real screen of its own:
          the generic module page cannot express a rules matrix or a template editor. */}
      <Route path="/core/notifications" element={<Protected><Notifications /></Protected>} />
      {/* Unified live tracking: every tracked vehicle across rental and employee transport on one map */}
      <Route path="/w/enterprise_core/live-tracking" element={<Protected><CoreLiveTracking /></Protected>} />
      <Route path="/core/m/core_notif" element={<Navigate to="/core/notifications" replace />} />
      {/* Government Contracts: GeM tender-to-payment */}
      <Route path="/gov" element={<Protected><GovDashboard /></Protected>} />
      <Route path="/gov/onboarding" element={<Protected><GovOnboarding /></Protected>} />
      <Route path="/gov/tenders" element={<Protected><GovTenders /></Protected>} />
      <Route path="/gov/contracts" element={<Protected><GovContracts /></Protected>} />
      <Route path="/gov/contracts/:id" element={<Protected><GovContracts /></Protected>} />
      <Route path="/gov/departments" element={<Protected><GovDepartments /></Protected>} />
      <Route path="/gov/vendors" element={<Protected><GovVendors /></Protected>} />
      <Route path="/gov/drivers" element={<Protected><GovDrivers /></Protected>} />
      <Route path="/gov/vehicles" element={<Protected><GovVehicles /></Protected>} />
      <Route path="/gov/logbook" element={<Protected><GovLogbook /></Protected>} />
      <Route path="/gov/logbook/:vehicleId" element={<Protected><GovLogbook /></Protected>} />
      <Route path="/gov/billing" element={<Protected><GovBilling /></Protected>} />
      <Route path="/gov/recon" element={<Protected><GovRecon /></Protected>} />
      <Route path="/gov/reports" element={<Protected><GovReports /></Protected>} />
      <Route path="/gov/bg" element={<Protected><GovBG /></Protected>} />
      <Route path="/gov/customers" element={<Protected><ZohoInvoices segment="government" /></Protected>} />
      {/* Zenia staff console: its own login, its own session realm, its own
          chrome. Outside <Protected> on purpose: that guard resolves the TENANT
          session, and a Zenia staffer has no tenant session to resolve. */}
      <Route path="/zenia/login" element={<ControlLogin />} />
      <Route path="/zenia/*" element={<ZeniaShell />} />
      {/* Employee Transport (ETMS): real screens ahead of the generic stub */}
      <Route path="/w/corporate_live/transport-control-tower" element={<Protected><EtmsTower /></Protected>} />
      <Route path="/w/corporate_live/transport_control_tower" element={<Navigate to="/w/corporate_live/transport-control-tower" replace />} />
      <Route path="/w/corporate_live/employee-master" element={<Protected><EtmsEmployees /></Protected>} />
      <Route path="/w/corporate_live/employee_master" element={<Navigate to="/w/corporate_live/employee-master" replace />} />
      <Route path="/w/corporate_live/roster-shifts" element={<Protected><EtmsRoster /></Protected>} />
      <Route path="/w/corporate_live/roster_shifts" element={<Navigate to="/w/corporate_live/roster-shifts" replace />} />
      <Route path="/w/corporate_live/route-planning" element={<Protected><EtmsRouteHub /></Protected>} />
      <Route path="/w/corporate_live/route_planning" element={<Navigate to="/w/corporate_live/route-planning" replace />} />
      <Route path="/w/corporate_live/route-making" element={<Protected><EtmsRouteMaking /></Protected>} />
      <Route path="/w/corporate_live/route_making" element={<Navigate to="/w/corporate_live/route-making" replace />} />
      <Route path="/w/corporate_live/route-master" element={<Navigate to="/w/corporate_live/route-making" replace />} />
      <Route path="/w/corporate_live/route_master" element={<Navigate to="/w/corporate_live/route-making" replace />} />
      <Route path="/w/corporate_live/cab-allocation" element={<Protected><EtmsAllocation /></Protected>} />
      <Route path="/w/corporate_live/cab_allocation" element={<Navigate to="/w/corporate_live/cab-allocation" replace />} />
      <Route path="/w/corporate_live/dispatcher-tower" element={<Protected><EtmsDispatcher /></Protected>} />
      <Route path="/w/corporate_live/dispatcher_tower" element={<Navigate to="/w/corporate_live/dispatcher-tower" replace />} />
      <Route path="/w/corporate_live/driver-cockpit" element={<Protected><EtmsDriverMobile /></Protected>} />
      <Route path="/w/corporate_live/mobile-apps" element={<Protected><EtmsMobileApps /></Protected>} />
      <Route path="/w/corporate_live/driver_cockpit" element={<Navigate to="/w/corporate_live/driver-cockpit" replace />} />
      <Route path="/w/corporate_live/employee-tracking" element={<Protected><EtmsEmployeeTracking /></Protected>} />
      <Route path="/w/corporate_live/employee_tracking" element={<Navigate to="/w/corporate_live/employee-tracking" replace />} />
      <Route path="/commute/track" element={<Protected><EtmsEmployeeTracking /></Protected>} />
      <Route path="/w/corporate_live/escort-desk" element={<Protected><EtmsEscortDesk /></Protected>} />
      <Route path="/w/corporate_live/escort_desk" element={<Navigate to="/w/corporate_live/escort-desk" replace />} />
      <Route path="/w/corporate_live/transport-billing" element={<Protected><EtmsBilling /></Protected>} />
      <Route path="/w/corporate_live/transport_billing" element={<Navigate to="/w/corporate_live/transport-billing" replace />} />
      <Route path="/w/corporate_live/vendor-settlement" element={<Protected><EtmsVendorSettlement /></Protected>} />
      <Route path="/w/corporate_live/vendor_settlement" element={<Navigate to="/w/corporate_live/vendor-settlement" replace />} />
      <Route path="/w/corporate_live/sla-scorecard" element={<Protected><EtmsScorecard /></Protected>} />
      <Route path="/w/corporate_live/sla_scorecard" element={<Navigate to="/w/corporate_live/sla-scorecard" replace />} />
      <Route path="/w/corporate_live/sos-otp-boarding" element={<Protected><EtmsSos /></Protected>} />
      <Route path="/w/corporate_live/sos_otp_boarding" element={<Navigate to="/w/corporate_live/sos-otp-boarding" replace />} />
      {/* Self-Drive Rental (vehicle_rental): real screens ahead of the generic stub */}
      <Route path="/w/vehicle_rental/locations" element={<Protected><RentalLocations /></Protected>} />
      <Route path="/w/vehicle_rental/tracking" element={<Protected><RentalTracking /></Protected>} />
      <Route path="/w/vehicle_rental/compliance" element={<Protected><RentalCompliance /></Protected>} />
      <Route path="/w/vehicle_rental/finance" element={<Protected><RentalFinance /></Protected>} />
      <Route path="/w/vehicle_rental/settings" element={<Protected><RentalSettings /></Protected>} />
      <Route path="/w/vehicle_rental/ops-board" element={<Protected><RentalOpsBoard /></Protected>} />
      <Route path="/w/vehicle_rental/vendors" element={<Protected><RentalVendors /></Protected>} />
      <Route path="/w/vehicle_rental/customers" element={<Protected><RentalCustomers /></Protected>} />
      <Route path="/w/vehicle_rental/loyalty" element={<Protected><RentalLoyalty /></Protected>} />
      <Route path="/w/vehicle_rental/inquiries" element={<Protected><RentalInquiries /></Protected>} />
      <Route path="/w/vehicle_rental/rate-card" element={<Protected><RentalRateCard /></Protected>} />
      <Route path="/w/vehicle_rental/team" element={<Protected><RentalTeam /></Protected>} />
      <Route path="/w/fleet/tv" element={<Protected><UnifiedFleetTvWall /></Protected>} />
      <Route path="/w/corporate_live/tv" element={<Protected><UnifiedFleetTvWall /></Protected>} />
      <Route path="/w/vehicle_rental/tv" element={<Protected><UnifiedFleetTvWall /></Protected>} />
      <Route path="/w/vehicle_rental/reservations" element={<Protected><RentalReservations /></Protected>} />
      <Route path="/w/vehicle_rental/availability-calendar" element={<Protected><RentalAvailability /></Protected>} />
      <Route path="/w/vehicle_rental/rental-agreements" element={<Protected><RentalAgreements /></Protected>} />
      <Route path="/w/vehicle_rental/handover-inspection" element={<Protected><RentalHandover /></Protected>} />
      <Route path="/w/vehicle_rental/returns-charges" element={<Protected><RentalReturns /></Protected>} />
      <Route path="/w/vehicle_rental/claims-recovery" element={<Protected><RentalClaims /></Protected>} />
      <Route path="/w/vehicle_rental/corporate-leasing" element={<Protected><RentalLeasing /></Protected>} />
      <Route path="/w/:workspace/:module" element={<Protected><Stub /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}
