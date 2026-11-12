import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, openDoc } from "../../api.js";
import { useAsync, Modal, MobileField, MOBILE_LABEL, only10, mobileIncomplete } from "../../components/bits.jsx";
import { Pill, WsPill } from "./coreui.jsx";
import DocPack from "../../components/DocPack.jsx";
import { WORKSPACES } from "../../workspaces.js";

// GUEST VIEW: which `links` count proves a row is connected in the visiting
// workspace. Workspaces without a count (ETMS, Rental) get the banner only.
const GUEST_LINK_KEY = { gov_contracts: "gov", fleet_ops: "fleet", corporate: "corp" };

// ---------- entity metadata ----------
const ENT = {
  vehicles: { label: "Vehicle", plural: "Vehicles", accent: "#0d9488", bg: "#effcf9", to: "/core/vehicles" },
  drivers: { label: "Driver", plural: "Drivers", accent: "#2563eb", bg: "#eef4ff", to: "/core/drivers" },
  fleets: { label: "Fleet", plural: "Fleets", accent: "#7c3aed", bg: "#f4f0ff", to: "/core/fleets" },
  vendors: { label: "Vendor", plural: "Vendors", accent: "#be123c", bg: "#fff1f4", to: "/core/vendors" },
  customers: { label: "Customer", plural: "Customers", accent: "#d97706", bg: "#fef6ec", to: "/core/customers" },
};
const ORDER = ["vehicles", "drivers", "fleets", "vendors", "customers"];
const cap = (s) => (s ? String(s).replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "-");
const STATUS_TONE = { active: "ok", pending: "warn", maintenance: "info", retired: "mut", on_leave: "warn", blocked: "bad", inactive: "mut", on_hold: "warn", blacklisted: "bad" };
// The company's own base (tenants.city and tenants.state from /me), fetched once
// per session. New records start there; blank when the company has not set it.
let HOME_CACHE = null;
let HOME_WAIT = null;
function useHomeBase() {
  const [home, setHome] = useState(HOME_CACHE || { city: "", state: "" });
  useEffect(() => {
    if (HOME_CACHE) return undefined;
    let live = true;
    HOME_WAIT = HOME_WAIT || api("/me")
      .then((m) => { HOME_CACHE = { city: m?.tenant?.city || "", state: m?.tenant?.state || "" }; return HOME_CACHE; })
      .catch(() => { HOME_WAIT = null; return { city: "", state: "" }; });
    HOME_WAIT.then((h) => { if (live) setHome(h); });
    return () => { live = false; };
  }, []);
  return home;
}
/** Put the company's city into the empty city fields of a blank form. */
const withHome = (rec, home) => {
  const out = { ...rec };
  for (const k of ["home_city", "city"]) if (k in out && !out[k]) out[k] = home?.city || "";
  return out;
};

// The India directory, fetched once per session and shared by every form.
let GEO_CACHE = null;
function useGeo() {
  const [states, setStates] = useState(GEO_CACHE || []);
  useEffect(() => {
    if (GEO_CACHE) return;
    api("/geo").then((r) => { GEO_CACHE = r.states || []; setStates(GEO_CACHE); }).catch(() => {});
  }, []);
  return states;
}
const VENDOR_TYPES = ["cab_supplier", "driver_supplier", "garage", "parts", "fuel", "insurance", "other"];
const SEGMENTS = ["corporate", "government", "retail"];
const inr = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");

export default function EnterpriseCore({ entity }) {
  if (!entity) return <Overview />;
  return <MastersEntity entity={entity} key={entity} />;
}

// ================= OVERVIEW =================
function Overview() {
  const navigate = useNavigate();
  const { loading, data, error } = useAsync(() => api("/core/overview"), []);

  return (
    <div className="core">
      <div className="core__crumb">Enterprise Core · Overview</div>
      <div className="page-head core__head">
        <div>
          <h1>Enterprise Core</h1>
          <div className="sub">The single source of truth: every workspace reads these masters live</div>
        </div>
      </div>
      {error && <div className="error-note">{error}</div>}
      {loading || !data ? <div className="empty">Loading…</div> : (
        <>
          <div className="ckpis core__mastercards">
            {ORDER.map((k) => {
              const E = ENT[k];
              return (
                <button key={k} className="mastercard" onClick={() => navigate(E.to)}>
                  <div className="mastercard__count">{data.counts[k] ?? 0}</div>
                  <div className="mastercard__label">{E.plural} master</div>
                  <div className="mastercard__go">Open →</div>
                </button>
              );
            })}
          </div>

          <div className="ccard">
            <div className="ccard__head">
              <div className="ccard__title">Workspace connectivity</div>
              <div className="ccard__sub">One master feeds every purchased workspace: these counts are live from the DB</div>
            </div>
            <div className="conngrid">
              {data.connectivity.map((c) => (
                <div key={c.key} className={`conn ${c.status}`}>
                  <div className="conn__top">
                    <b>{c.title}</b>
                    <Pill tone={c.status === "live" ? "ok" : "mut"}>{c.status === "live" ? "Connected · live" : "Not purchased"}</Pill>
                  </div>
                  <div className="conn__sub">{c.sub}</div>
                  <div className="conn__note">{c.status === "live" ? c.note : "Data retained in master: activates on purchase"}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="ccard">
            <div className="ccard__head">
              <div className="ccard__title">Documents needing attention</div>
              <div className="ccard__sub">{data.documents_total} documents expiring ≤ 45 days: the same expiry data Compliance & every workspace sees</div>
            </div>
            <div className="table-wrap">
              <table className="ctable">
                <thead><tr><th>Document</th><th>Expiry</th><th>Status</th></tr></thead>
                <tbody>
                  {data.documents.length === 0 ? <tr><td colSpan={3} className="cmut">All documents valid</td></tr> :
                    data.documents.map((d, i) => (
                      <tr key={i}>
                        <td>{d.subject}</td>
                        <td className="mono">{new Date(d.date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</td>
                        <td><Pill tone={d.tone}>{d.label}</Pill></td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ================= MASTER ENTITY (list + detail + modal) =================
function MastersEntity({ entity }) {
  const navigate = useNavigate();
  const E = ENT[entity];
  const [statusF, setStatusF] = useState(() => new URLSearchParams(window.location.search).get("status") || "all");
  const [search, setSearch] = useState("");
  // the masters hold thousands of rows after the legacy import; draw them a
  // page at a time so the table stays quick, and reset when the slice changes
  const PAGE = 200;
  const [shown, setShown] = useState(PAGE);
  useEffect(() => { setShown(PAGE); }, [entity, statusF, search]);
  // ?open=<id> deep-links straight to one master record. Government's vendor
  // and vehicle lists send the operator here rather than growing a second
  // detail screen that would drift from this one.
  const [openParams] = useSearchParams();
  const [open, setOpen] = useState(() => openParams.get("open") || null); // detail id
  const [modal, setModal] = useState(null); // {mode, data}
  const [toast, setToast] = useState("");
  const home = useHomeBase();
  const filterKey = entity === "customers" ? "segment" : "status";

  // guest view: arrived from another workspace; stay in its context
  const [params] = useSearchParams();
  const guestKey = WORKSPACES[params.get("ws")] ? params.get("ws") : null;
  const guest = guestKey && guestKey !== "enterprise_core" ? WORKSPACES[guestKey] : null;
  const linkKey = guest ? GUEST_LINK_KEY[guestKey] : null;
  // Fleet Ops opens UNFILTERED: this master is its daily working list, and few
  // rows carry a fleet allocation: a filtered default would look like data loss.
  // Gov/Corporate arrive via cross-links, so they start on their own slice.
  const [guestAll, setGuestAll] = useState(guestKey === "fleet_ops");

  const { loading, data, error, reload } = useAsync(
    () => api(`/core/${entity}?${filterKey}=${statusF}`),
    [entity, statusF]
  );
  // supporting lists for modal selects + tap-to-link.
  // `vendors` comes from the Vendor Master: no hardcoded vendor name list any more.
  // Only a detail view or the edit form needs them, and after the legacy
  // import each list is thousands of rows, so fetch on first open, in parallel.
  const [refsWanted, setRefsWanted] = useState(() => Boolean(openParams.get("open")));
  useEffect(() => { if (open || modal) setRefsWanted(true); }, [open, modal]);
  const refs = useAsync(async () => {
    if (!refsWanted) return null;
    const [f, d, v, ve, c] = await Promise.all(["/core/fleets", "/core/drivers", "/core/vehicles", "/core/vendors", "/core/vehicle-classes"].map((u) => api(u)));
    return { fleets: f.fleets, drivers: d.drivers, vehicles: v.vehicles, vendors: ve.vendors, classes: c.classes };
  }, [refsWanted]);

  const say = (m) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? "" : t)), 2600); };
  const rows = (data?.[entity] || []).filter((r) => {
    // guest view starts on the visiting workspace's slice of the master
    if (linkKey && !guestAll && !((r.links?.[linkKey] || 0) > 0)) return false;
    if (!search) return true;
    return JSON.stringify(r).toLowerCase().includes(search.toLowerCase());
  });
  const kpis = data?.kpis || {};

  const statusPills = {
    vehicles: [["all", "All"], ["active", "Active"], ["maintenance", "Maintenance"], ["retired", "Retired"]],
    drivers: [["all", "All"], ["active", "Active"], ["pending", "Pending approval"], ["on_leave", "On leave"], ["blocked", "Blocked"]],
    fleets: [["all", "All"], ["active", "Active"], ["retired", "Retired"]],
    vendors: [["all", "All"], ["active", "Active"], ["on_hold", "On hold"], ["blacklisted", "Blacklisted"]],
    customers: [["all", "All"], ["corporate", "Corporate"], ["government", "Government"], ["retail", "Retail"]],
  }[entity];

  return (
    <div className="core">
      <div className="core__crumb">{guest ? `${guest.label} · Shared master · ${E.plural}` : `Enterprise Core · ${E.plural}`}</div>
      <div className="page-head core__head">
        <div>
          <h1>{E.plural} Master</h1>
          <div className="sub">Single source of truth: edits here are live in every workspace</div>
        </div>
      </div>

      {guest && (
        <div className="guestbar">
          <b>{guest.label} view</b>
          <span>this is the shared {E.plural} Master: the one list every workspace reads; edits here apply everywhere</span>
          <button className="btn ghost small" style={{ marginLeft: "auto", whiteSpace: "nowrap" }} onClick={() => navigate(-1)}>
            ← Back to {guest.label}
          </button>
        </div>
      )}

      {/* entity tab bar: keeps the guest context while hopping entities */}
      <div className="enttabs">
        {ORDER.map((k) => (
          <button key={k} className={`enttab ${k === entity ? "active" : ""}`}
            style={k === entity ? SELECTED_TAB : undefined}
            onClick={() => { setOpen(null); navigate(guestKey ? `${ENT[k].to}?ws=${guestKey}` : ENT[k].to); }}>
            {ENT[k].plural}
          </button>
        ))}
      </div>

      {error && <div className="error-note">{error}</div>}

      {open ? (
        <Detail entity={entity} id={open} refs={refs.data} onBack={() => setOpen(null)}
          onChanged={() => { reload(); refs.reload(); }} onEdit={(rec) => setModal({ mode: "edit", data: rec })} say={say} />
      ) : (
        <>
          {/* KPIs */}
          <div className="ckpis">
            <KpiFor entity={entity} kpis={kpis} />
          </div>

          {/* toolbar */}
          <div className="core__toolbar">
            <div className="core__pills">
              {linkKey && (
                <button className={`fpill guestchip ${!guestAll ? "active" : ""}`}
                  title={guestAll ? `Filter back to ${guest.label}'s rows` : "Remove to see the whole master"}
                  onClick={() => setGuestAll(!guestAll)}>
                  {guestAll ? `Show only ${guest.label}` : `Connected in ${guest.label} ✕`}
                </button>
              )}
              {statusPills.map(([k, label]) => (
                <button key={k} className={`fpill ${statusF === k ? "active" : ""}`}
                  style={statusF === k ? SELECTED_CHIP : undefined}
                  onClick={() => setStatusF(k)}>{label}</button>
              ))}
            </div>
            <input className="input core__search" placeholder={`Search ${E.plural.toLowerCase()}…`} value={search} onChange={(e) => setSearch(e.target.value)} />
            <button className="btn small" onClick={() => setModal({ mode: "add", data: withHome(blank(entity), home) })}>New {E.label}</button>
          </div>

          {loading ? <div className="empty">Loading…</div> : (
            <div className="ccard">
              <div className="table-wrap">
                <table className="ctable ctable--rows">
                  <thead><tr>{cols(entity).map((c) => <th key={c}>{c}</th>)}</tr></thead>
                  <tbody>
                    {rows.length === 0 ? <tr><td colSpan={cols(entity).length} className="cmut">No {E.plural.toLowerCase()} match</td></tr> :
                      rows.slice(0, shown).map((r) => (
                        <tr key={r.id} className="clickrow" onClick={() => setOpen(r.id)}>
                          <RowFor entity={entity} r={r} refs={refs.data} />
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {rows.length > shown && (
                <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px" }}>
                  <span className="cmut" style={{ fontSize: 12 }}>Showing {shown.toLocaleString("en-IN")} of {rows.length.toLocaleString("en-IN")}</span>
                  <button className="btn ghost small" onClick={() => setShown((n) => n + PAGE * 5)}>Show more</button>
                  <button className="btn ghost small" onClick={() => setShown(rows.length)}>Show all</button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {modal && (
        <EditModal entity={entity} mode={modal.mode} initial={modal.data} refs={refs.data}
          onClose={() => setModal(null)} onRefsChanged={refs.reload}
          onSaved={(msg) => { setModal(null); reload(); refs.reload(); say(msg); }} />
      )}

      {toast && <div className="ctoast">{toast}</div>}
    </div>
  );
}

// ---------- KPIs ----------
function KpiFor({ entity, kpis }) {
  const home = useHomeBase();
  const K = (t, v, s, accent) => (<div className="ckpi"><div className="ckpi__t">{t}</div><div className="ckpi__v">{v ?? 0}</div><div className="ckpi__s">{s}</div></div>);
  if (entity === "vehicles") return <>{K("Total vehicles", kpis.total, "in the master", "#0d9488")}{K("Active", kpis.active, "on the road", "#16a34a")}{K("Unassigned", kpis.unassigned, "active · no driver", "#d97706")}{K("Docs expiring", kpis.docs_expiring, "≤ 30 days", "#e11d48")}</>;
  if (entity === "drivers") return <>{K("Total drivers", kpis.total, "in the master", "#2563eb")}{K("Active", kpis.active, "available to drive", "#16a34a")}{K("Unassigned", kpis.unassigned, "active · no vehicle", "#d97706")}{K("Needs attention", kpis.attention, "blocked / DL expiring", "#e11d48")}</>;
  if (entity === "fleets") return <>{K("Total fleets / hubs", kpis.total, home.state ? `across ${home.state}` : "across all locations", "#7c3aed")}{K("In-house", kpis.in_house, "company-owned", "#16a34a")}{K("Vendor pools", kpis.vendor, "partner-supplied", "#d97706")}{K("Vehicles managed", kpis.vehicles, "across all fleets", "#0d9488")}</>;
  if (entity === "vendors") return <>{K("Total vendors", kpis.total, "one supply master", "#be123c")}{K("Active", kpis.active, "cleared to supply", "#16a34a")}{K("On hold", kpis.on_hold, "payouts paused", "#d97706")}{K("Currently supplying", kpis.supplying, "vehicles or drivers", "#0d9488")}</>;
  return <>{K("Total accounts", kpis.total, "corporate + govt + retail", "#d97706")}{K("Corporate", kpis.corporate, "contracted", "#7c3aed")}{K("Government", kpis.government, "GeM contracts", "#2563eb")}{K("Retail", kpis.retail, "from website enquiries", "#0d9488")}</>;
}

// ---------- columns + rows ----------
function cols(entity) {
  return {
    vehicles: ["Reg. No.", "Class · Model", "Ownership", "City", "Fleet", "Assigned driver", "Connected", "Status"],
    drivers: ["Driver", "Phone", "DL expiry", "Vendor", "City", "Assigned vehicle", "Connected", "Status"],
    fleets: ["Fleet ID", "Name", "City", "Manager", "Vehicles", "In-house / Vendor", "Connected", "Status"],
    vendors: ["Code", "Vendor", "Type", "City", "Supplying", "Pending due", "Connected", "Status"],
    customers: ["Account", "Name", "GSTIN / Phone", "Contract", "City", "Segment", "Status"],
  }[entity];
}
function TD({ t, s, mono, strong }) {
  return <td><span className="ccell"><span className={`ccell__t ${mono ? "mono" : ""} ${strong ? "strong" : ""}`}>{t}</span>{s ? <span className="ccell__s">{s}</span> : null}</span></td>;
}
/** Which workspaces this row actually works in: counts only, zeros omitted. */
function ConnectedTD({ links = {} }) {
  const parts = [
    links.gov ? `Gov ${links.gov}` : null,
    links.fleet ? `Fleet ${links.fleet}` : null,
    links.corp ? `Corp ${links.corp}` : null,
  ].filter(Boolean);
  return (
    <td><span className="ccell">
      <span className="ccell__t mono" style={{ fontSize: 11.5 }}>
        {parts.length ? parts.join(" · ") : "-"}
      </span>
    </span></td>
  );
}
function RowFor({ entity, r }) {
  if (entity === "vehicles") return (<>
    <TD t={r.registration_number} mono strong /><TD t={r.vehicle_class} s={r.brand_model} /><TD t={cap(r.ownership)} s={r.vendor || "-"} />
    <TD t={r.home_city} /><TD t={r.fleet_name || "-"} /><TD t={r.driver_name || "Unassigned"} s={r.driver_code || ""} />
    <ConnectedTD links={r.links} />
    <td><Pill tone={STATUS_TONE[r.veh_status]}>{cap(r.veh_status)}</Pill></td></>);
  if (entity === "drivers") return (<>
    <TD t={r.name} s={r.driver_code} /><TD t={r.phone_number} mono /><td><span className="ccell"><span className="ccell__t mono">{fmtDate(r.dl_expiry)}</span></span> <Pill tone={r.dl_tone}>{r.dl_label}</Pill></td>
    <TD t={r.vendor} /><TD t={r.home_city} /><TD t={r.assigned_vehicle_id ? (r.vehicle_label || "Assigned") : "Unassigned"} />
    <ConnectedTD links={r.links} />
    <td><Pill tone={STATUS_TONE[r.driver_status]}>{cap(r.driver_status)}</Pill></td></>);
  if (entity === "fleets") return (<>
    <TD t={r.fleet_code} mono strong /><TD t={r.name} /><TD t={r.city} /><TD t={r.manager} />
    <TD t={r.vehicles} s="vehicles" /><TD t={`${r.owned} / ${r.vendor}`} s={cap(r.ownership)} />
    <ConnectedTD links={r.links} />
    <td><Pill tone={STATUS_TONE[r.status] || "ok"}>{cap(r.status)}</Pill></td></>);
  if (entity === "vendors") return (<>
    <TD t={r.vendor_code} mono strong /><TD t={r.name} s={r.phone} /><TD t={cap(r.vendor_type)} /><TD t={r.city} />
    <TD t={r.vehicles + r.drivers === 0 ? "-" : `${r.vehicles} veh · ${r.drivers} drv`} s={r.vehicles + r.drivers === 0 ? "no allocation" : ""} />
    <TD t={r.pending_due ? inr(r.pending_due) : "-"} s={r.open_recons ? `${r.open_recons} open` : ""} />
    <ConnectedTD links={r.links} />
    <td><Pill tone={STATUS_TONE[r.vendor_status]}>{cap(r.vendor_status)}</Pill></td></>);
  return (<>
    <TD t={r.account_code || r.id} mono strong /><TD t={r.name} />
    <TD t={r.segment === "retail" ? r.phone : r.gstin} mono /><TD t={r.contract_ref} mono />
    <TD t={r.city} /><TD t={cap(r.segment)} />
    <td><Pill tone={r.status ? "ok" : "mut"}>{r.status ? "Active" : "Inactive"}</Pill></td></>);
}

// ================= DETAIL DRILL-DOWN =================
function Detail({ entity, id, refs, onBack, onChanged, onEdit, say }) {
  const E = ENT[entity];
  const { loading, data, error, reload } = useAsync(() => api(`/core/${entity}/${id}`), [entity, id]);

  const assign = async (vehicle_id, driver_id) => {
    await api("/core/assign", { method: "POST", body: { vehicle_id, driver_id } });
    say(driver_id ? "Linked driver ↔ vehicle (synced live)" : "Unassigned");
    reload(); onChanged();
  };
  const setStatus = async (patch, label) => {
    await api(`/core/${entity}/${id}`, { method: "PATCH", body: patch });
    say(`${E.label} → ${label}`);
    reload(); onChanged();
  };

  if (loading || !data) return <div className="empty">Loading…{error && <div className="error-note">{error}</div>}</div>;

  return (
    <div className="detail">
      <button className="btn ghost small" onClick={onBack}>← Back to {E.plural}</button>
      {entity === "vehicles" && <VehicleDetail d={data} refs={refs} assign={assign} setStatus={setStatus} onEdit={onEdit} />}
      {entity === "drivers" && <DriverDetail d={data} refs={refs} assign={assign} setStatus={setStatus} onEdit={onEdit} />}
      {entity === "fleets" && <FleetDetail d={data} setStatus={setStatus} onEdit={onEdit} />}
      {entity === "vendors" && <VendorDetail d={data} refs={refs} setStatus={setStatus} onEdit={onEdit} reload={reload} onChanged={onChanged} say={say} />}
      {entity === "customers" && <CustomerDetail d={data} setStatus={setStatus} onEdit={onEdit} reload={reload} say={say} />}
    </div>
  );
}

// ZeniaFleets palette: selection is the brand tint (never near-black); entity colours do not tint the UI.
const SELECTED_TAB = { borderColor: "var(--brand)", background: "var(--brand-50)", color: "var(--brand-700)" };
const SELECTED_CHIP = { borderColor: "var(--brand-200)", background: "var(--brand-50)", color: "var(--brand-700)", fontWeight: 600 };
function DetailHead({ title, sub, accent, bg, status, tone, onEdit }) {
  return (
    <div className="detail__head">
      <div className="detail__id">{title.slice(0, 2).toUpperCase()}</div>
      <div style={{ flex: 1 }}>
        <div className="detail__title">{title}</div>
        <div className="detail__sub">{sub}</div>
      </div>
      {status && <Pill tone={tone}>{cap(status)}</Pill>}
      {onEdit && <button className="btn small" onClick={onEdit}>Edit</button>}
    </div>
  );
}
function InfoGrid({ items }) {
  return <div className="infogrid">{items.map(([k, v, mono]) => <div key={k}><div className="infogrid__k">{k}</div><div className={`infogrid__v ${mono ? "mono" : ""}`}>{v == null || v === "" ? "-" : v}</div></div>)}</div>;
}
function Docs({ docs }) {
  // a proper table, not loose rows: and a missing date SAYS what to do about it
  return (
    <div className="table-wrap" style={{ margin: "0 16px 6px", border: "1px solid var(--line, #e5e7eb)", borderRadius: 12 }}>
      <table className="ctable">
        <thead><tr><th>Document</th><th>Expiry</th><th>Status</th></tr></thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.kind}>
              <td><b>{d.kind}</b></td>
              <td className="mono">{d.date ? fmtDate(d.date) : "-"}</td>
              <td>{d.date
                ? <Pill tone={d.tone}>{d.label}</Pill>
                : <span className="cmut">not on file: upload below with its expiry</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
/**
 * What a master row is actually being used for, per workspace.
 *
 * One driver row is allotted by Fleet Ops, Corporate and Government alike, so
 * the master is the only place the full picture exists. Each workspace keeps
 * its own colour and its own vocabulary: a Fleet Ops "booking" and a Corporate
 * "trip" are different objects and shouldn't be flattened into one list.
 */
function Allocations({ a }) {
  if (!a) return null;
  const groups = [
    { key: "fleet_ops", title: "Fleet Ops · bookings", empty: "No bookings allotted yet" },
    { key: "corporate", title: "Corporate · trips", empty: "No corporate trips allotted yet" },
    { key: "government", title: "Government · contract enrolments", empty: "Not enrolled on any contract" },
  ];
  return (
    <>
      {groups.map((g) => {
        const grp = a[g.key];
        if (!grp) return null;
        const rows = grp.rows || [];
        const head = `${g.title}: ${grp.count || 0}${grp.live ? ` · ${grp.live} live` : ""}`;
        return (
          <Linked key={g.key} title={head}>
            {rows.length === 0 && <LinkItem t={g.empty} s="available for allotment" />}
            {rows.map((r) => {
              if (g.key === "fleet_ops") {
                return <LinkItem key={r.id} t={`${r.ref} · ${r.route}`}
                  s={`${r.date || "-"} · ${r.status}${r.amount ? " · ₹" + Number(r.amount).toLocaleString("en-IN") : ""}`} />;
              }
              if (g.key === "corporate") {
                return <LinkItem key={r.id} t={`${r.ref} · ${r.guest || "guest"}`}
                  s={`${r.route} · ${r.date || "-"} · ${r.status}`} />;
              }
              return <LinkItem key={r.id} t={`Contract #${r.contract_id}`} s={`vendor #${r.vendor_id || "-"}${r.from ? " · from " + r.from : ""}`} />;
            })}
          </Linked>
        );
      })}
    </>
  );
}

function Linked({ title, children }) {
  return <div className="linked"><div className="linked__title">{title}</div><div className="linked__body">{children}</div></div>;
}
function LinkItem({ t, s, onClick }) {
  return <button className={`linkitem ${onClick ? "" : "static"}`} onClick={onClick || undefined}><span className="linkitem__t">{t}</span>{s ? <span className="linkitem__s">{s}</span> : null}</button>;
}

function VehicleDetail({ d, refs, assign, setStatus, onEdit }) {
  const v = d.vehicle;
  const freeDrivers = (refs?.drivers || []).filter((x) => x.driver_status === "active" && !x.assigned_vehicle_id).slice(0, 4);
  const statuses = ["active", "maintenance", "retired"].filter((s) => s !== v.veh_status);
  return (
    <div className="ccard detail__card">
      <DetailHead title={v.registration_number} sub={`${v.vehicle_class} · ${v.brand_model}`} accent="#0d9488" bg="#effcf9" status={v.veh_status} tone={STATUS_TONE[v.veh_status]} onEdit={() => onEdit(v)} />
      <InfoGrid items={[["Reg. number", v.registration_number, 1], ["Class", v.vehicle_class], ["Model", v.brand_model], ["Ownership", cap(v.ownership) + (v.vendor ? " · " + v.vendor : "")], ["City", v.home_city], ["Fleet / hub", d.fleet?.name || "-"], ["Assigned driver", d.driver ? `${d.driver.name} (${d.driver.driver_code || d.driver.id})` : "Unassigned"], ["Fuel", v.fuel_type]]} />
      <div className="detail__sec">Documents · expiry</div>
      <Docs docs={d.docs} />
      <div className="detail__sec">Document files</div>
      <DocPack ownerType="core_vehicle" ownerId={v.id} compact freeform />
      <div className="detail__sec">Used across workspaces: one master, every module</div>
      <Linked title="Fleet Ops · Booking Management">
        <LinkItem t={d.usage.fleet_ops_bookings ? `${d.usage.fleet_ops_bookings} bookings · latest ${d.usage.latest_booking || "-"}` : "No bookings yet: available for allotment"} s="reads this vehicle from the master" />
        {(d.allocations?.fleet_ops?.rows || []).map((r) => (
          <LinkItem key={r.id} t={`${r.ref} · ${r.route}`} s={`${r.date || "-"} · ${r.status}${r.amount ? " · ₹" + Number(r.amount).toLocaleString("en-IN") : ""}`} />
        ))}
      </Linked>
      {d.fleet && <Linked title="Fleet / hub"><LinkItem t={d.fleet.name} s={d.fleet.code} /></Linked>}
      <Linked title={d.usage.is_owned ? "Fuel Management (owned vehicle)" : "Fuel Management"}>
        <LinkItem t={d.usage.is_owned ? "Fuel ledger enabled" : "Not enabled: vendor / attached vehicle"} s={d.usage.is_owned ? "owned vehicle · per-entry validation" : "enable per-vehicle via Fuel › Settings"} />
      </Linked>
      {!d.driver && v.veh_status === "active" && freeDrivers.length > 0 && (
        <Linked title="Assign a driver · available now (tap to link)">
          {freeDrivers.map((dr) => <LinkItem key={dr.id} t={`→ ${dr.name}`} s={`${dr.home_city} · ${dr.phone_number}`} onClick={() => assign(v.id, dr.id)} />)}
        </Linked>
      )}
      {d.driver && <div className="detail__actions"><button className="btn ghost small" onClick={() => assign(v.id, null)}>Unassign {d.driver.name}</button></div>}
      <div className="detail__sec">Change status</div>
      <div className="detail__actions">{statuses.map((s) => <button key={s} className="btn ghost small" onClick={() => setStatus({ veh_status: s }, cap(s))}>{cap(s)}</button>)}</div>
    </div>
  );
}

function DriverDetail({ d, refs, assign, setStatus, onEdit }) {
  const dr = d.driver;
  const freeVeh = (refs?.vehicles || []).filter((x) => x.veh_status === "active" && !x.assigned_driver_id).slice(0, 4);
  const statuses = ["active", "pending", "on_leave", "blocked"].filter((s) => s !== dr.driver_status);
  return (
    <div className="ccard detail__card">
      <DetailHead title={dr.name} sub={`${dr.driver_code || dr.id} · ${dr.home_city}`} accent="#2563eb" bg="#eef4ff" status={dr.driver_status} tone={STATUS_TONE[dr.driver_status]} onEdit={() => onEdit(dr)} />
      <InfoGrid items={[["Driver ID", dr.driver_code || dr.id, 1], ["Name", dr.name], ["Phone", dr.phone_number, 1], ["Licence no.", dr.licence_number, 1], ["Vendor", dr.vendor], ["City", dr.home_city], ["Assigned vehicle", d.vehicle ? `${d.vehicle.registration_number} · ${d.vehicle.brand_model}` : "Unassigned"], ["Fleet", d.fleet?.name || "-"]]} />
      <div className="detail__sec">Documents · expiry</div>
      <Docs docs={d.docs} />
      <div className="detail__sec">Document files</div>
      <DocPack ownerType="core_driver" ownerId={dr.id} compact freeform />
      <div className="detail__sec">Bookings allotted to this driver: every workspace</div>
      <Allocations a={d.allocations} />
      {dr.vendor && dr.vendor !== "In-house" && <Linked title="Vendor pool"><LinkItem t={dr.vendor} s="payouts reconcile in Corporate › Reconciliation" /></Linked>}
      {!d.vehicle && dr.driver_status === "active" && freeVeh.length > 0 && (
        <Linked title="Assign a vehicle · available now (tap to link)">
          {freeVeh.map((ve) => <LinkItem key={ve.id} t={`→ ${ve.registration_number}`} s={`${ve.vehicle_class} · ${ve.brand_model} · ${ve.home_city}`} onClick={() => assign(ve.id, dr.id)} />)}
        </Linked>
      )}
      {d.vehicle && <div className="detail__actions"><button className="btn ghost small" onClick={() => assign(d.vehicle.id, null)}>Unassign {d.vehicle.registration_number}</button></div>}
      <div className="detail__sec">Change status</div>
      <div className="detail__actions">{statuses.map((s) => <button key={s} className="btn ghost small" onClick={() => setStatus({ driver_status: s }, cap(s))}>{cap(s)}</button>)}</div>
    </div>
  );
}

function FleetDetail({ d, setStatus, onEdit }) {
  const f = d.fleet;
  const statuses = ["active", "retired"].filter((s) => s !== f.status);
  return (
    <div className="ccard detail__card">
      <DetailHead title={f.name} sub={`${f.fleet_code} · ${f.city}`} accent="#7c3aed" bg="#f4f0ff" status={f.status} tone={STATUS_TONE[f.status] || "ok"} onEdit={() => onEdit(f)} />
      <InfoGrid items={[["Fleet ID", f.fleet_code, 1], ["Name", f.name], ["City", f.city], ["Manager", f.manager], ["Ownership", cap(f.ownership)], ["Vehicles", `${f.vehicles} (${f.owned} owned / ${f.vendor} vendor)`]]} />
      <div className="detail__sec">Vehicles in this fleet (live)</div>
      <Linked title={`${d.vehicles.length} vehicles`}>
        {d.vehicles.length === 0 ? <LinkItem t="No vehicles" s="assign vehicles to this fleet" /> :
          d.vehicles.map((v) => <LinkItem key={v.id} t={v.registration_number} s={`${v.vehicle_class} · ${v.brand_model}${v.driver_name ? " · " + v.driver_name : " · unassigned"}`} />)}
      </Linked>
      <div className="detail__sec">Used across workspaces</div>
      <Linked title="Fleet Ops · dispatch pool"><LinkItem t={`${d.usage.active_vehicles} active vehicles serve bookings`} s="live from this hub" /></Linked>
      <div className="detail__sec">Change status</div>
      <div className="detail__actions">{statuses.map((s) => <button key={s} className="btn ghost small" onClick={() => setStatus({ status: s }, cap(s))}>{cap(s)}</button>)}</div>
    </div>
  );
}

function VendorDetail({ d, refs, setStatus, onEdit, reload, onChanged, say }) {
  const v = d.vendor;
  const statuses = ["active", "on_hold", "blacklisted"].filter((s) => s !== v.vendor_status);
  const [addVeh, setAddVeh] = useState(false);

  const patch = async (body, msg) => {
    await api(`/core/vendors/${v.id}`, { method: "PATCH", body });
    say?.(msg); reload?.(); onChanged?.();
  };
  const addVehicle = async (f) => {
    const res = await api("/core/vehicles", { method: "POST", body: { ...f, ownership: "vendor", vendor_id: v.id, vendor: v.name } });
    // his first cab becomes his default: there is nothing to choose between yet
    if (!v.default_vehicle_id && res?.vehicle?.id) await api(`/core/vendors/${v.id}`, { method: "PATCH", body: { default_vehicle_id: res.vehicle.id } });
    setAddVeh(false); say?.("Vehicle added to this vendor: live in every workspace"); reload?.(); onChanged?.();
  };

  return (
    <div className="ccard detail__card">
      <DetailHead title={v.name}
        sub={[v.vendor_code, cap(v.vendor_type), v.is_driver ? "Vendor cum Driver" : null].filter(Boolean).join(" · ")}
        accent="#be123c" bg="#fff1f4" status={v.vendor_status} tone={STATUS_TONE[v.vendor_status]} onEdit={() => onEdit(v)} />

      {/* What he normally runs. Every payout and deployment form pre-fills from
          here, so it is set once instead of retyped on every line. */}
      <div className="detail__sec">Defaults: what this vendor normally runs</div>
      <div className="form-grid" style={{ padding: "0 16px 6px" }}>
        <div>
          <label className="field">Default vehicle</label>
          <select className="input" value={v.default_vehicle_id || ""}
            onChange={(e) => patch({ default_vehicle_id: e.target.value || null }, "Default vehicle set")}>
            <option value="">- none -</option>
            {(d.vehicles || []).map((x) => <option key={x.id} value={x.id}>{x.registration_number} · {x.vehicle_class}</option>)}
          </select>
        </div>
        <div>
          <label className="field">Default driver</label>
          <select className="input" value={v.default_driver_id || ""}
            onChange={(e) => patch({ default_driver_id: e.target.value || null }, "Default driver set")}>
            <option value="">- none -</option>
            {(d.drivers || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </div>
        <div style={{ gridColumn: "1 / -1" }}>
          <label className="cumdriver">
            <input type="checkbox" checked={!!v.is_driver}
              onChange={(e) => patch({ is_driver: e.target.checked, driver_id: e.target.checked ? (v.default_driver_id || null) : null },
                e.target.checked ? "Marked Vendor cum Driver" : "No longer a driving vendor")} />
            <span><b>Vendor cum Driver</b>: he drives his own cab, so his name appears on both sides of a trip</span>
          </label>
        </div>
      </div>
      <InfoGrid items={[["Vendor code", v.vendor_code, 1], ["Name", v.name], ["Type", cap(v.vendor_type)], ["Phone", v.phone, 1], ["City", v.city], ["GSTIN", v.gstin, 1], ["PAN", v.pan, 1], ["Payout day", v.pay_day ? `${v.pay_day} of month` : "-"], ["Language", v.language]]} />

      <div className="detail__sec">Ledger · derived from reconciliation, not stored</div>
      <InfoGrid items={[["Pending due", inr(v.pending_due), 1], ["Open items", v.open_recons], ["Paid to date (bank)", inr(d.paid_total ?? v.paid_total), 1], ["Bank", v.bank_name || d.bank?.bank_name || "-"]]} />

      {(d.payments || []).length > 0 && (<>
        <div className="detail__sec">
          Vendor-side payments · {d.payments.length} from the bank's own records · {inr(d.paid_total)} successful
        </div>
        <div className="table-wrap" style={{ maxHeight: 320, overflowY: "auto", margin: "0 16px 6px", border: "1px solid var(--line, #e5e7eb)", borderRadius: 12 }}>
          <table className="ctable">
            <thead>
              <tr><th>Date</th><th style={{ textAlign: "right" }}>Amount</th><th>Mode</th><th>UTR</th><th>Status</th></tr>
            </thead>
            <tbody>
              {d.payments.map((p) => (
                <tr key={p.id}>
                  <td>{p.pay_date || "-"}</td>
                  <td style={{ textAlign: "right", fontWeight: 700 }}>{inr(p.amount)}</td>
                  <td>{p.mode || "NEFT"}</td>
                  <td className="mono" style={{ fontSize: 11.5 }}>{p.utr || "-"}</td>
                  <td>{p.status === "Success"
                    ? <span className="gok">✓ paid</span>
                    : <span className="t-warn">{p.status}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}
      {(d.ledger || []).length > 0 && (<>
        <div className="detail__sec">Pay-sheet lines · agreed vs paid, from the accountant's book</div>
        <div className="table-wrap" style={{ maxHeight: 260, overflowY: "auto", margin: "0 16px 6px", border: "1px solid var(--line, #e5e7eb)", borderRadius: 12 }}>
          <table className="ctable">
            <thead>
              <tr><th>Invoice</th><th>Contract</th><th style={{ textAlign: "right" }}>Agreed</th><th style={{ textAlign: "right" }}>Paid</th><th style={{ textAlign: "right" }}>TDS</th><th>Bank ✓</th></tr>
            </thead>
            <tbody>
              {d.ledger.map((l) => (
                <tr key={l.id}>
                  <td className="mono" style={{ fontSize: 11.5 }}>{l.invoice_no || "↳ split"}</td>
                  <td className="mono" style={{ fontSize: 11 }}>{l.contract_ref}</td>
                  <td style={{ textAlign: "right" }}>{inr(l.agreement_amount)}</td>
                  <td style={{ textAlign: "right", fontWeight: 700 }}>{inr(l.driver_payment)}</td>
                  <td style={{ textAlign: "right" }}>{l.tds_pay ? inr(l.tds_pay) : "-"}</td>
                  <td>{l.verified ? <span className="gok">✓</span> : <span className="gmuted">-</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}

      {/* The signed agreement lives in the contract's pack where it belongs:
          shown here because this is where the desk looks for what was agreed. */}
      {(d.agreements || []).length > 0 && (
        <>
          <div className="detail__sec">Signed agreements · {d.agreements.length}: filed on the contract, opened from here</div>
          <div className="docs" style={{ padding: "0 16px 6px" }}>
            {d.agreements.map((a) => (
              <div key={a.id} className="docrow">
                <span>{a.slot || a.name}</span>
                <a className="btn ghost small" href={`/gov/contracts/${a.contract_id}`}>Contract #{a.contract_id}</a>
                <button className="btn ghost small" onClick={() => openDoc(a.id)}>Open</button>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="detail__sec">Document files</div>
      <DocPack ownerType="core_vendor" ownerId={v.id} compact freeform />

      <div className="detail__sec">Supplying now: one master, every module</div>
      <Linked title={`Vehicles (${d.vehicles.length})`}>
        {d.vehicles.length === 0 ? <LinkItem t="No vehicles from this vendor" s="add one below: it lands in the Vehicle Master" /> :
          d.vehicles.map((x) => (
            <LinkItem key={x.id} t={`${x.registration_number}${x.id === v.default_vehicle_id ? " · default" : ""}`}
              s={`${x.vehicle_class} · ${x.brand_model} · ${cap(x.veh_status)}`} />
          ))}
      </Linked>
      {/* A vendor is rarely a one-cab vendor for long: adding his next cab
          should not mean leaving his record. */}
      {addVeh ? (
        <VendorVehicleForm classes={refs?.classes} city={v.city} onCancel={() => setAddVeh(false)} onAdd={addVehicle} />
      ) : (
        <div className="detail__actions"><button className="btn ghost small" onClick={() => setAddVeh(true)}>+ Add a vehicle for {v.name.split(/\s+/)[0]}</button></div>
      )}
      <Linked title={`Drivers (${d.drivers.length})`}>
        {d.drivers.length === 0 ? <LinkItem t="No drivers from this vendor" s="attach via Driver Master → Vendor" /> :
          d.drivers.map((x) => <LinkItem key={x.id} t={x.name} s={`${x.driver_code || x.id} · ${x.phone_number} · ${cap(x.driver_status)}`} />)}
      </Linked>
      <Linked title="Corporate · Vendor Reconciliation">
        <LinkItem t={v.open_recons ? `${v.open_recons} unsettled item(s) · ${inr(v.pending_due)}` : "All settled"} s="receipt → payout ledger reads this master" />
      </Linked>

      <div className="detail__sec">Change status</div>
      <div className="detail__actions">{statuses.map((s) => <button key={s} className="btn ghost small" onClick={() => setStatus({ vendor_status: s }, cap(s))}>{cap(s)}</button>)}</div>
    </div>
  );
}

/** Add a cab straight onto a vendor: ownership and vendor are already known. */
function VendorVehicleForm({ classes, city, onCancel, onAdd }) {
  const opts = (classes || []).map((c) => c.name);
  const home = useHomeBase();
  const [f, setF] = useState({ registration_number: "", vehicle_class: opts[0] || "Sedan", brand_model: "", seats: "", home_city: city || home.city || "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k, val) => setF((s) => ({ ...s, [k]: val }));
  const save = async () => {
    setBusy(true); setErr("");
    try { await onAdd(f); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="quickadd" style={{ margin: "0 16px 10px" }}>
      <div className="quickadd__t">New vehicle · attached to this vendor</div>
      <div className="quickadd__grid">
        <div><label className="field">Registration No.</label><input className="input" value={f.registration_number} onChange={(e) => set("registration_number", e.target.value)} /></div>
        <div><label className="field">Category</label>
          <select className="input" value={f.vehicle_class} onChange={(e) => set("vehicle_class", e.target.value)}>
            {(opts.length ? opts : ["Sedan"]).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
        <div><label className="field">Model</label><input className="input" value={f.brand_model} onChange={(e) => set("brand_model", e.target.value)} /></div>
        <div><label className="field">Seats</label><input className="input" value={f.seats} onChange={(e) => set("seats", e.target.value.replace(/\D+/g, ""))} /></div>
        <div><label className="field">City</label><input className="input" value={f.home_city} onChange={(e) => set("home_city", e.target.value)} /></div>
      </div>
      {err && <div className="error-note" style={{ margin: "8px 0 0" }}>{err}</div>}
      <div className="quickadd__act">
        <button className="btn ghost small" onClick={onCancel}>Cancel</button>
        <button className="btn small" disabled={!f.registration_number.trim() || busy} onClick={save}>{busy ? "Saving…" : "Add vehicle"}</button>
      </div>
    </div>
  );
}

function CustomerDetail({ d, setStatus, onEdit, reload, say }) {
  const c = d.customer;
  const [adding, setAdding] = useState(false);
  const [nc, setNc] = useState({ name: "", designation: "", phone: "", role: "travel_desk" });
  if (!c) return <div className="empty">Not found</div>;

  const addContact = async () => {
    await api(`/core/customers/${c.id}/contacts`, { method: "POST", body: nc });
    setNc({ name: "", designation: "", phone: "", role: "travel_desk" }); setAdding(false);
    say("Contact added"); reload();
  };
  const removeContact = async (id) => {
    await api(`/core/customers/${c.id}/contacts/${id}`, { method: "DELETE" });
    say("Contact removed"); reload();
  };

  return (
    <div className="ccard detail__card">
      <DetailHead title={c.name} sub={`${c.account_code || c.id} · ${cap(c.segment)}`} accent="#d97706" bg="#fef6ec" status={c.status ? "active" : "inactive"} tone={c.status ? "ok" : "mut"} onEdit={() => onEdit(c)} />
      <InfoGrid items={c.segment === "retail"
        ? [["Account", c.account_code || c.id, 1], ["Name", c.name], ["Phone", c.phone, 1], ["Email", c.email], ["City", c.city], ["Segment", cap(c.segment)]]
        : [["Account", c.account_code || c.id, 1], ["Name", c.name], ["GSTIN", c.gstin, 1], ["PAN", c.pan, 1], ["Contract", c.contract_ref, 1], ["Segment", cap(c.segment)], ["Sub-department", c.sub_dept], ["Cost centres", (c.cost_centres || []).join(", ")]]} />

      <div className="detail__sec">Contacts · {d.contacts.length}</div>
      <div className="docs">
        {d.contacts.length === 0 && !adding ? <div className="cmut" style={{ padding: "6px 0" }}>No contact on record</div> :
          d.contacts.map((ct) => (
            <div key={ct.id} className="docrow">
              <span>{ct.name}{ct.designation ? ` · ${ct.designation}` : ""}</span>
              <span className="mono">{ct.phone || "-"}</span>
              <Pill tone={ct.role === "officer" ? "info" : "mut"}>{cap(ct.role)}</Pill>
              <button className="btn ghost small" onClick={() => removeContact(ct.id)}>Remove</button>
            </div>
          ))}
      </div>
      {adding ? (
        <div className="form-grid" style={{ marginTop: 10 }}>
          <div><label className="field">Name</label><input className="input" value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} /></div>
          <div><label className="field">Designation</label><input className="input" value={nc.designation} onChange={(e) => setNc({ ...nc, designation: e.target.value })} /></div>
          <div><MobileField value={nc.phone} onChange={(val) => setNc({ ...nc, phone: val })} /></div>
          <div><label className="field">Role</label>
            <select className="input" value={nc.role} onChange={(e) => setNc({ ...nc, role: e.target.value })}>
              {["travel_desk", "officer", "billing", "escalation"].map((r) => <option key={r} value={r}>{cap(r)}</option>)}
            </select>
          </div>
          <div className="detail__actions" style={{ gridColumn: "1 / -1" }}>
            <button className="btn small" disabled={!nc.name} onClick={addContact}>Save contact</button>
            <button className="btn ghost small" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="detail__actions"><button className="btn ghost small" onClick={() => setAdding(true)}>+ Add contact</button></div>
      )}

      <div className="detail__sec">Document files</div>
      <DocPack ownerType="corporate_client" ownerId={c.id} compact freeform />

      <div className="detail__sec">Used across workspaces: live counts</div>
      {c.segment === "government" ? (
        <Linked title="Government Contracts · Clients & Departments"><LinkItem t={c.contract_ref || "No contract ref"} s="GeM billing & logbooks read this account" /></Linked>
      ) : c.segment === "retail" ? (
        <Linked title="Fleet Ops · Enquiries & Bookings"><LinkItem t="Website enquiries collapse into this one master row" s="repeat riders no longer create duplicates" /></Linked>
      ) : (
        <>
          <Linked title="Corporate · Clients & Contracts"><LinkItem t={c.contract_ref || "No contract ref"} s={`${d.usage.trips} trips · ${d.usage.invoices} invoices · ${d.usage.guests} guests`} /></Linked>
          <Linked title="Corporate · Employee Transport"><LinkItem t={`Roster & routes bill to ${(c.cost_centres || []).length} cost centres`} s="ETMS" /></Linked>
        </>
      )}

      <div className="detail__sec">Change status</div>
      <div className="detail__actions">
        <button className="btn ghost small" onClick={() => setStatus({ status: c.status ? "Inactive" : "Active" }, c.status ? "Inactive" : "Active")}>{c.status ? "Deactivate" : "Activate"}</button>
      </div>
    </div>
  );
}

// ================= ADD / EDIT MODAL =================
function blank(entity) {
  return {
    vehicles: { registration_number: "", vehicle_class: "Sedan", brand_model: "", ownership: "owned", vendor_id: "", seats: "", home_city: "", fleet_id: "", assigned_driver_id: "", insurance_expiry: "", puc_expiry: "", veh_status: "active" },
    drivers: { driver_code: "", name: "", phone_number: "", licence_number: "", dl_expiry: "", vendor_id: "", home_city: "", assigned_vehicle_id: "", driver_status: "active" },
    fleets: { fleet_code: "", name: "", city: "", manager: "", ownership: "in_house", cost_centre_code: "", status: "active" },
    vendors: { vendor_code: "", name: "", phone: "", email: "", city: "", vendor_type: "cab_supplier", gstin: "", pan: "", language: "Gujarati", pay_day: "", bank_name: "", bank_ifsc: "", vendor_status: "active" },
    customers: { name: "", segment: "corporate", account_code: "", gstin: "", pan: "", phone: "", email: "", city: "", sub_dept: "", contract_ref: "", billing_cycle: "monthly", credit_days: 30 },
  }[entity] || {};
}
function fieldsFor(entity, refs) {
  const fleetOpts = (refs?.fleets || []).map((f) => [f.id, `${f.fleet_code} · ${f.name}`]);
  const driverOpts = [["", "- none -"], ...(refs?.drivers || []).map((d) => [d.id, `${d.driver_code ? d.driver_code + " · " : ""}${d.name}`])];
  const vehOpts = [["", "- none -"], ...(refs?.vehicles || []).map((v) => [v.id, `${v.registration_number} · ${v.vehicle_class}`])];
  // vendor choices come from the Vendor Master: never a hardcoded list.
  // A vendor without a code shows his name alone; the label used to read
  // "null · MOHSIN ABDULBHAI SHEKH" because the code was pasted in regardless.
  const vendorOpts = [["", "- In-house -"], ...(refs?.vendors || []).map((v) => [v.id, `${v.vendor_code ? v.vendor_code + " · " : ""}${v.name}`])];
  // vehicle categories come from the master too (Enterprise Core › Pricing),
  // plus the classes the fleet already carries so no existing cab is orphaned
  const classOpts = (refs?.classes || []).map((c) => c.name);
  return {
    vehicles: [
      ["registration_number", "Registration No.", "text"], ["vehicle_class", "Vehicle category", "select", classOpts.length ? classOpts : ["Sedan"], "class"],
      ["brand_model", "Model", "text"], ["ownership", "Ownership", "select", ["owned", "vendor"]], ["vendor_id", "Vendor", "select", vendorOpts, "vendor"],
      ["seats", "Seats", "text"], ["home_city", "City", "city"], ["fleet_id", "Fleet", "select", fleetOpts],
      ["assigned_driver_id", "Assigned driver", "select", driverOpts, "driver"],
      ["insurance_expiry", "Insurance expiry", "date"], ["puc_expiry", "PUC expiry", "date"], ["veh_status", "Status", "select", ["active", "maintenance", "retired", "inactive"]],
    ],
    drivers: [
      ["driver_code", "Driver ID", "text"], ["name", "Name", "text"], ["phone_number", MOBILE_LABEL, "phone"], ["licence_number", "Licence no.", "text"],
      ["dl_expiry", "DL expiry", "date"], ["vendor_id", "Vendor", "select", vendorOpts, "vendor"],
      ["home_city", "City", "city"], ["assigned_vehicle_id", "Assigned vehicle", "select", vehOpts, "vehicle"],
      ["driver_status", "Status", "select", ["active", "pending", "on_leave", "blocked", "inactive"]],
    ],
    fleets: [
      ["fleet_code", "Fleet ID", "text"], ["name", "Name", "text"], ["city", "City", "city"], ["manager", "Manager", "text"],
      ["ownership", "Ownership", "select", ["in_house", "vendor"]], ["cost_centre_code", "GL cost centre", "text"], ["status", "Status", "select", ["active", "retired"]],
    ],
    vendors: [
      ["vendor_code", "Vendor code", "text"], ["name", "Name", "text"], ["vendor_type", "Type", "select", VENDOR_TYPES],
      ["phone", MOBILE_LABEL, "phone"], ["email", "Email", "text"], ["city", "City", "city"],
      ["gstin", "GSTIN", "text"], ["pan", "PAN", "text"], ["language", "Language", "select", ["Gujarati", "Hindi", "English"]],
      ["pay_day", "Payout day (1-31)", "text"], ["bank_name", "Bank", "text"], ["bank_ifsc", "IFSC", "text"],
      ["vendor_status", "Status", "select", ["active", "on_hold", "blacklisted"]],
    ],
    customers: [
      ["name", "Name / company", "text"], ["segment", "Segment", "select", SEGMENTS], ["account_code", "Account code", "text"],
      ["gstin", "GSTIN", "text"], ["pan", "PAN", "text"], ["phone", MOBILE_LABEL, "phone"], ["email", "Email", "text"],
      ["city", "City", "city"], ["sub_dept", "Sub-department (govt)", "text"], ["contract_ref", "Contract ref", "text"],
      ["billing_cycle", "Billing cycle", "select", ["monthly", "fortnightly", "per_trip"]], ["credit_days", "Credit days", "text"],
    ],
  }[entity];
}

/**
 * The masters cross-reference each other, so a form that can only PICK is a
 * dead end: a new cab arrives with its own driver, and the operator was being
 * told to cancel, go to the other master, create the row, and start again.
 *
 * `QUICK` is the smallest honest form for each master: enough columns to make
 * a real row the other screens can already use, never a stub that has to be
 * repaired later. Everything else is filled in on the master's own screen.
 */
const QUICK = {
  driver: {
    label: "driver", endpoint: "/core/drivers", pick: (r) => r.driver,
    fields: [["name", "Name", "text"], ["phone_number", MOBILE_LABEL, "phone"], ["home_city", "City", "city"], ["licence_number", "Licence no.", "text"]],
    blank: { name: "", phone_number: "", home_city: "", licence_number: "" },
    required: ["name", "phone_number"],
    optionOf: (d) => [d.id, `${d.driver_code ? d.driver_code + " · " : ""}${d.name}`],
  },
  vehicle: {
    label: "vehicle", endpoint: "/core/vehicles", pick: (r) => r.vehicle,
    fields: [["registration_number", "Registration No.", "text"], ["vehicle_class", "Category", "classes"], ["brand_model", "Model", "text"], ["home_city", "City", "city"]],
    blank: { registration_number: "", vehicle_class: "", brand_model: "", home_city: "" },
    required: ["registration_number"],
    optionOf: (v) => [v.id, `${v.registration_number} · ${v.vehicle_class}`],
  },
  vendor: {
    label: "vendor", endpoint: "/core/vendors", pick: (r) => r.vendor,
    fields: [["name", "Vendor name", "text"], ["phone", MOBILE_LABEL, "phone"], ["vendor_type", "Type", "select", VENDOR_TYPES], ["city", "City", "city"]],
    blank: { name: "", phone: "", vendor_type: "cab_supplier", city: "" },
    required: ["name"],
    optionOf: (v) => [v.id, `${v.vendor_code ? v.vendor_code + " · " : ""}${v.name}`],
  },
  class: {
    label: "category", endpoint: "/core/vehicle-classes", pick: (r) => r.vehicle_class,
    fields: [["name", "Category name", "text"], ["seats", "Seats", "text"]],
    blank: { name: "", seats: "" },
    required: ["name"],
    optionOf: (c) => c.name,   // categories are plain strings in the picker
  },
};

// the mobile rule lives in one place (components/bits.jsx) so every module states it identically
const digits10 = only10;
const phoneBad = mobileIncomplete;

/**
 * Pan-India city picker: state first, then that state's cities from /geo.
 * A driver can be based anywhere the fleet operates: the old six-city
 * Gujarat list refused a Bengaluru driver on a pan-India contract.
 * "Other city…" keeps the directory honest: it must never refuse a real
 * address just because the list is missing a town.
 */
function CityField({ value, onChange }) {
  const states = useGeo();
  const found = value ? states.find((s) => s.cities.includes(value)) : null;
  const home = useHomeBase();
  const [stateName, setStateName] = useState(found?.state || home.state || "");
  const [freeText, setFreeText] = useState(Boolean(value) && states.length > 0 && !found);
  useEffect(() => { if (found && found.state !== stateName) setStateName(found.state); }, [found?.state]);
  // the company's state arrives after the first paint: start there unless a city already picked one
  useEffect(() => { if (!stateName && !found && home.state) setStateName(home.state); }, [home.state]); // eslint-disable-line
  const cur = states.find((s) => s.state === stateName);
  const listed = cur ? cur.cities : [];
  // a saved city stays visible even before the directory loads or when it is not listed
  const cities = value && !listed.includes(value) ? [value, ...listed] : listed;
  const stateList = states.length ? states : (stateName ? [{ state: stateName }] : []);
  return (
    <div style={{ display: "flex", gap: 6 }}>
      <select className="input" style={{ flex: "0 0 45%" }} value={stateName}
        onChange={(e) => { setStateName(e.target.value); setFreeText(false); onChange(""); }}>
        {!stateName && <option value="">Pick state</option>}
        {stateList.map((s) => (
          <option key={s.state} value={s.state}>{s.state}{s.code ? ` (${s.code})` : ""}</option>
        ))}
      </select>
      {freeText ? (
        <input className="input" style={{ flex: 1 }} autoFocus placeholder="Type the city"
          value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <select className="input" style={{ flex: 1 }} value={value ?? ""}
          onChange={(e) => { if (e.target.value === "__other__") { setFreeText(true); onChange(""); } else onChange(e.target.value); }}>
          <option value="">- pick city -</option>
          {cities.map((c) => <option key={c} value={c}>{c}</option>)}
          <option value="__other__">Other city…</option>
        </select>
      )}
    </div>
  );
}

function FieldInput({ type, opts, value, onChange }) {
  if (type === "city") return <CityField value={value} onChange={onChange} />;
  if (type === "select") {
    return (
      <select className="input" value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        {opts.map((o) => Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{cap(o)}</option>)}
      </select>
    );
  }
  if (type === "phone") {
    return (
      <input className="input" inputMode="numeric" maxLength={10} placeholder="10-digit mobile"
        value={value ?? ""} onChange={(e) => onChange(digits10(e.target.value))} />
    );
  }
  return <input className="input" type={type === "date" ? "date" : "text"} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
}

/** A picker that can also create: the "+ New" the operator was missing. */
function PickOrCreate({ kind, opts, value, onChange, classes, onCreated }) {
  const Q = QUICK[kind];
  const [open, setOpen] = useState(false);
  // a category field starts on the first real category, never blank: a cab
  // saved with no class shows as "GJ99VE1002 ·" everywhere it's listed
  const home = useHomeBase();
  const seed = () => withHome(kind === "vehicle" ? { ...Q.blank, vehicle_class: classes?.[0]?.name || "" } : Q.blank, home);
  const [f, setF] = useState(seed);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ready = Q.required.every((k) => String(f[k] || "").trim()) && !Q.fields.some(([k, , t]) => t === "phone" && phoneBad(f[k]));

  const create = async () => {
    setBusy(true); setErr("");
    try {
      const res = await api(Q.endpoint, { method: "POST", body: f });
      const row = Q.pick(res);
      onCreated(kind, row);
      onChange(Array.isArray(Q.optionOf(row)) ? Q.optionOf(row)[0] : Q.optionOf(row));
      setF(seed()); setOpen(false); setBusy(false);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <>
      <div className="pickrow">
        <select className="input" value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
          {opts.map((o) => Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>)}
        </select>
        <button type="button" className={`pickadd ${open ? "on" : ""}`} title={`Add a new ${Q.label} without leaving this form`} onClick={() => setOpen(!open)}>
          {open ? "×" : "+ New"}
        </button>
      </div>
      {open && (
        <div className="quickadd">
          <div className="quickadd__t">New {Q.label}: saved to the master, available everywhere</div>
          <div className="quickadd__grid">
            {Q.fields.map(([k, label, type, o]) => (
              <div key={k}>
                <label className="field">{label}</label>
                <FieldInput type={type === "classes" ? "select" : type} opts={type === "classes" ? (classes || []).map((c) => c.name) : o}
                  value={f[k]} onChange={(val) => setF((s) => ({ ...s, [k]: val }))} />
                {type === "phone" && phoneBad(f[k]) && <div className="fieldwarn">Mobile number needs 10 digits</div>}
              </div>
            ))}
          </div>
          {err && <div className="error-note" style={{ margin: "8px 0 0" }}>{err}</div>}
          <div className="quickadd__act">
            <button type="button" className="btn ghost small" onClick={() => { setOpen(false); setErr(""); }}>Cancel</button>
            <button type="button" className="btn small" disabled={!ready || busy} onClick={create}>{busy ? "Saving…" : `Add ${Q.label}`}</button>
          </div>
        </div>
      )}
    </>
  );
}

function EditModal({ entity, mode, initial, refs, onClose, onSaved, onRefsChanged }) {
  const E = ENT[entity];
  // rows created from inside this form, held locally so the picker shows them
  // immediately: the master reload behind them is a refresh, not a dependency
  const [fresh, setFresh] = useState({ driver: [], vehicle: [], vendor: [], class: [] });
  // the local row and the reloaded master are the SAME row once the reload
  // lands: merging without deduping renders it twice and React loses track
  // of which option is which
  const uniq = (list, key) => {
    const seen = new Set(); const out = [];
    for (const r of list) { const k = String(r?.[key] ?? ""); if (seen.has(k)) continue; seen.add(k); out.push(r); }
    return out;
  };
  const merged = {
    ...refs,
    drivers: uniq([...(refs?.drivers || []), ...fresh.driver], "id"),
    vehicles: uniq([...(refs?.vehicles || []), ...fresh.vehicle], "id"),
    vendors: uniq([...(refs?.vendors || []), ...fresh.vendor], "id"),
    classes: uniq([...(refs?.classes || []), ...fresh.class], "name"),
  };
  const fields = fieldsFor(entity, merged);
  const [v, setV] = useState(() => { const o = {}; for (const [k] of fields) o[k] = initial[k] ?? ""; return o; });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k, val) => setV((s) => ({ ...s, [k]: val }));

  const onCreated = (kind, row) => {
    setFresh((s) => ({ ...s, [kind]: [...s[kind], kind === "class" ? { name: row.name, seats: row.seats } : row] }));
    onRefsChanged?.();
  };

  const badPhone = fields.find(([k, , t]) => t === "phone" && phoneBad(v[k]));

  const save = async () => {
    if (badPhone) return setErr("Mobile number must be exactly 10 digits");
    setBusy(true); setErr("");
    try {
      const body = { ...v };
      ["fleet_id", "assigned_driver_id", "assigned_vehicle_id", "vendor_id", "seats", "pay_day", "credit_days"].forEach((k) => { if (body[k] === "") body[k] = null; });
      // the free-text vendor label mirrors the master, so a picked vendor writes both
      if ("vendor_id" in body) {
        const picked = (merged?.vendors || []).find((x) => String(x.id) === String(body.vendor_id));
        body.vendor = picked ? picked.name : "In-house";
      }
      const res = mode === "add" ? await api(`/core/${entity}`, { method: "POST", body }) : await api(`/core/${entity}/${initial.id}`, { method: "PATCH", body });
      // QA-2026-11: a lapsed expiry date is saved but flagged, so the desk sees it
      const warn = (res?.warnings || []).map((w) => w.message).join("; ");
      onSaved(`${E.label} ${mode === "add" ? "added" : "updated"}: live everywhere${warn ? `. Note: ${warn}` : ""}`);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={`${mode === "add" ? "Add" : "Edit"} ${E.label}`} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={busy}>{busy ? "Saving…" : (mode === "add" ? `Add ${E.label}` : "Save changes")}</button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="form-grid">
        {fields.map(([k, label, type, opts, addKind]) => (
          <div key={k} className={addKind ? "field-wide" : undefined}>
            <label className="field">{label}</label>
            {addKind ? (
              <PickOrCreate kind={addKind} opts={opts} value={v[k]} onChange={(val) => set(k, val)}
                classes={merged.classes} onCreated={onCreated} />
            ) : (
              <FieldInput type={type} opts={opts} value={v[k]} onChange={(val) => set(k, val)} />
            )}
            {type === "phone" && phoneBad(v[k]) && <div className="fieldwarn">Mobile number needs 10 digits</div>}
          </div>
        ))}
      </div>
    </Modal>
  );
}

function fmtDate(d) { return d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-"; }
