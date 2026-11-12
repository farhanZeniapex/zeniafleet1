import React, { useMemo, useState } from "react";
import { api, apiUpload, inr, openPdf } from "../../api.js";
import { Modal, useAsync, MobileField, MOBILE_LABEL } from "../../components/bits.jsx";
import { AssignModal, DispatchModal, CloseTripModal } from "./tripActions.jsx";
import Communications from "../../components/Communications.jsx";

/**
 * Corporate Booking Management: the money spine, run phase by phase.
 *
 *   1 BOOK    pick client → state → service → vehicle; the contracted rate card
 *             prices it. Nobody types a fare.
 *   2 ALLOT   assign the cab and driver; the driver's rate is the vendor cost.
 *   3 BILL    after the duty slip closes, the SAME engine re-prices on the
 *             ACTUAL km and issues a bill number.
 *   4 PAYMENT record what the client paid us and what we paid the driver.
 *
 * The phases are deliberately separate. Billing at booking time is a guess
 * dressed as an invoice: the km isn't known until the slip comes back.
 */
const MODES = ["NEFT / RTGS", "UPI", "Cash", "Cheque", "Card", "Adjustment"];
const SERVICE_LABEL = { airport: "Airport", rental: "Rental / Local", outstation: "Outstation" };
const PHASES = [
  { n: 1, key: "book", label: "Booked" },
  { n: 2, key: "allot", label: "Allotted" },
  { n: 3, key: "bill", label: "Billed" },
  { n: 4, key: "paid", label: "Settled" },
];

/**
 * The ranges the desk actually asks for. "Last 7 days" and "This month" are
 * one click because they are the two questions asked every morning; custom
 * from→to exists because month-end reconciliation never respects a calendar.
 */
const RANGES = [
  ["all", "All"], ["7", "Last 7 days"], ["30", "Last 30 days"],
  ["month", "This month"], ["custom", "Custom"],
];
const iso = (d) => d.toISOString().slice(0, 10);
function rangeBounds(kind, from, to) {
  const now = new Date();
  if (kind === "7" || kind === "30") {
    const start = new Date(now); start.setDate(start.getDate() - Number(kind));
    return [iso(start), iso(now)];
  }
  if (kind === "month") return [iso(new Date(now.getFullYear(), now.getMonth(), 1)), iso(new Date(now.getFullYear(), now.getMonth() + 1, 0))];
  if (kind === "custom") return [from || null, to || null];
  return [null, null];
}
/** "2026-07-24 08:30" → "24 Jul 26 · 08:30" */
function when(date, time) {
  if (!date) return null;
  const d = new Date(date);
  if (isNaN(d)) return String(date);
  const day = `${String(d.getDate()).padStart(2, "0")} ${d.toLocaleString("en-GB", { month: "short" })} ${String(d.getFullYear()).slice(2)}`;
  return time ? `${day} · ${String(time).slice(0, 5)}` : day;
}
const stamp = (v) => (v ? when(String(v).slice(0, 10), String(v).slice(11, 16)) : null);

/**
 * The registration on its own.
 *
 * vehicle_label is stored as "GJ01KL2233 · Toyota Innova Crysta": dispatch
 * shouts the number across the room, so the number gets the big type and the
 * model goes with the driver line.
 */
const cabOf = (t) => (t.vehicle_label ? String(t.vehicle_label).split("·")[0].trim() : null);

/** Inclusive day count: leave Monday, back Thursday = 4 days. */
function daysOf(t) {
  if (!t.trip_date || !t.trip_end_date) return 1;
  const a = new Date(`${String(t.trip_date).slice(0, 10)}T00:00:00`);
  const b = new Date(`${String(t.trip_end_date).slice(0, 10)}T00:00:00`);
  if (isNaN(a) || isNaN(b) || b < a) return 1;
  return Math.round((b - a) / 86400000) + 1;
}

const billedOf = (t) => (t.final_client_billing ?? t.client_billing) || 0;

// One accessor per sortable column: sorting happens on the VALUE the cell
// shows (duty date, billed amount, margin), not on render markup.
const SORT_KEYS = {
  trip: (t) => t.trip_code || "",
  client: (t) => `${t.customer?.name || ""} · ${t.guest_name || ""}`.toLowerCase(),
  date: (t) => `${t.trip_date || "0000"} ${t.trip_time || ""}`,
  route: (t) => (t.pickup_address || "").toLowerCase(),
  cab: (t) => `${t.vehicle_label || ""} ${t.driver?.name || ""}`.toLowerCase(),
  phase: (t) => phaseOf(t),
  clientpay: (t) => billedOf(t),
  payout: (t) => t.vendor_cost || 0,
  margin: (t) => billedOf(t) - (t.vendor_cost || 0),
};
const clientDue = (t) => Math.max(0, billedOf(t) - (t.client_received || 0));
const driverDue = (t) => Math.max(0, (t.vendor_cost || 0) - (t.vendor_paid || 0));

/** How far along is this trip? Drives which single action the row offers. */
function phaseOf(t) {
  if (t.status === "cancelled") return 0;
  if (t.status === "assign_pending") return 1;          // needs a cab
  if (["assigned", "on_trip", "awaiting_slip"].includes(t.status)) return 2; // running / needs closing
  if (t.status === "completed") return 3;               // closed, needs billing
  if (t.status === "billed") return 4;                  // billed, needs money
  if (t.status === "settled") return 5;                 // done
  return 1;
}

function PhaseTrack({ trip }) {
  const at = phaseOf(trip);
  return (
    <div className="ph-track">
      {PHASES.map((p) => (
        <span key={p.n} className={`ph-dot ${at > p.n ? "done" : at === p.n ? "now" : ""}`} title={p.label}>
          {at > p.n ? "✓" : p.n}
        </span>
      ))}
      <span className="ph-label">{at >= 5 ? "Settled" : PHASES[Math.max(0, at - 1)]?.label || "-"}</span>
    </div>
  );
}

function MoneyCell({ total, paid, mode, reference, pendingNote }) {
  if (!total) return <span className="pill muted">{pendingNote || "-"}</span>;
  const due = Math.max(0, total - (paid || 0));
  const tone = due === 0 ? "ok" : paid > 0 ? "warn" : "bad";
  const label = due === 0 ? "Paid" : paid > 0 ? "Part paid" : "Unpaid";
  return (
    <div>
      <span className={`pill ${tone}`}>{label}</span>
      <div className="cb-money">{inr(paid || 0)} of {inr(total)}{due > 0 && <span className="cb-due"> · {inr(due)} due</span>}</div>
      {(mode || reference) && <div className="cb-ref">{[mode, reference].filter(Boolean).join(" · ")}</div>}
    </div>
  );
}

/**
 * The ⋯ menu for a table row. Secondary actions live here so the row stays
 * one line tall; the phase's primary action keeps its own button.
 */
function RowMenu({ items }) {
  const [open, setOpen] = React.useState(false);
  if (!items.length) return null;
  return (
    <span style={{ position: "relative", display: "inline-block" }}>
      <button className="btn ghost small" aria-label="More actions" style={{ padding: "4px 9px", fontWeight: 800 }}
        onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 40 }} onClick={() => setOpen(false)} />
          <div style={{
            position: "absolute", right: 0, top: "calc(100% + 4px)", zIndex: 41,
            background: "#fff", border: "1px solid var(--rule, #dfe5ee)", borderRadius: 10,
            boxShadow: "0 8px 24px rgba(11,18,32,.12)", minWidth: 150, padding: 4,
          }}>
            {items.map((it, i) => (
              <button key={i} onClick={() => { setOpen(false); it.onClick(); }}
                style={{
                  display: "block", width: "100%", textAlign: "left", border: "none", background: "transparent",
                  padding: "7px 10px", borderRadius: 7, fontSize: 13, cursor: "pointer",
                  color: it.tone === "warn" ? "#b45309" : "inherit",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "#f1f5f9"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
                {it.label}
              </button>
            ))}
          </div>
        </>
      )}
    </span>
  );
}

/**
 * Open a report in its own tab: a print-ready page first (per Yogesh, see it
 * before you save it), with CSV / Excel / PDF buttons at the top. PDF is the
 * browser's own print-to-PDF of the page; Excel is the HTML-table .xls that
 * Excel opens natively; CSV is the plain register.
 */
function openReport({ name, title, head, rows, filterNote, company }) {
  const today = new Date().toLocaleDateString("en-GB");
  // The company's own name (title) and registered name (sub-header).
  const coName = company?.name || "";
  const coLegal = company?.legal_name || coName;
  const numCols = head.map((_, ci) => rows.every((r) => r[ci] === "" || r[ci] == null || typeof r[ci] === "number"));
  const fmt = (v, ci) => (typeof v === "number" && numCols[ci] ? v.toLocaleString("en-IN") : (v ?? ""));
  const escH = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const bodyRows = rows.map((r, ri) => {
    const isTotal = String(r[0]).toUpperCase() === "TOTAL";
    return `<tr class="${isTotal ? "total" : ri % 2 ? "alt" : ""}">${r.map((v, ci) =>
      `<td class="${numCols[ci] ? "num" : ""}">${escH(fmt(v, ci))}</td>`).join("")}</tr>`;
  }).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escH(title)}${coName ? ` · ${escH(coName)}` : ""}</title>
<style>
  body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#0b1220;margin:28px;}
  .bar{display:flex;gap:8px;align-items:center;margin-bottom:18px;}
  .bar button{padding:8px 14px;border-radius:8px;border:1px solid #cdd6e1;background:#fff;font-weight:600;cursor:pointer;}
  .bar button.primary{background:#0b8f80;color:#fff;border-color:#0b8f80;}
  h1{font-size:20px;margin:0 0 2px;} .sub{color:#66788f;font-size:12.5px;margin-bottom:14px;}
  table{border-collapse:collapse;width:100%;font-size:12.5px;}
  th{background:#f1f5f9;text-align:left;padding:8px;border:1px solid #dfe5ee;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#475569;}
  td{padding:7px 8px;border:1px solid #e8ecf2;} .num{text-align:right;font-variant-numeric:tabular-nums;}
  tr.alt td{background:#fbfcfe;} tr.total td{background:#eef6f4;font-weight:800;border-top:2px solid #0b8f80;}
  @media print{.bar{display:none} body{margin:8mm}}
</style></head><body>
<div class="bar">
  <button onclick="history.back()" title="Back to the console">←</button>
  <button class="primary" onclick="window.print()">Download PDF (print)</button>
  <button onclick="dl('csv')">Download CSV</button>
  <button onclick="dl('xls')">Download Excel</button>
  <span style="margin-left:auto;color:#66788f;font-size:12px">Generated ${today} · ZeniaFleets</span>
</div>
<h1>${escH(title)}</h1>
<div class="sub">${coLegal ? `${escH(coLegal)} · ` : ""}${escH(filterNote || "current filter")} · ${today}</div>
<table id="rep"><thead><tr>${head.map((h) => `<th>${escH(h)}</th>`).join("")}</tr></thead><tbody>${bodyRows}</tbody></table>
<script>
  const DATA = ${JSON.stringify({ head, rows })};
  function dl(kind){
    let blob, ext;
    if(kind === "csv"){
      const esc = (v) => '"' + String(v ?? "").replace(/"/g,'""') + '"';
      blob = new Blob(["\\ufeff" + [DATA.head.map(esc).join(","), ...DATA.rows.map(r => r.map(esc).join(","))].join("\\n")], {type:"text/csv"});
      ext = "csv";
    } else {
      blob = new Blob(['<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body>'
        + document.getElementById("rep").outerHTML + "</body></html>"], {type:"application/vnd.ms-excel"});
      ext = "xls";
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = ${JSON.stringify(name)} + "-" + new Date().toISOString().slice(0,10) + "." + ext;
    a.click();
  }
</script></body></html>`;
  // an anchor click with target=_blank is the one new-tab mechanism browsers
  // reliably allow on a user gesture: window.open gets popup-blocked
  const blobUrl = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a");
  a.href = blobUrl; a.target = "_blank"; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
}

/**
 * The Reports menu: five named downloads, every one computed over EXACTLY
 * what the current filter shows, each ending in a TOTAL row.
 */
function ReportsMenu({ rows, company }) {
  const [open, setOpen] = React.useState(false);
  // every report is headed with the signed-in company's own name
  const report = (o) => openReport({ ...o, company });
  const margin = (t) => billedOf(t) - (t.vendor_cost || 0);
  const groupBy = (keyOf) => {
    const g = {};
    rows.forEach((t) => {
      const k = keyOf(t) || "-";
      (g[k] = g[k] || []).push(t);
    });
    return g;
  };
  const sum = (list, f) => list.reduce((s, t) => s + f(t), 0);

  const note = `${rows.length} trip(s) in the current filter`;
  const REPORTS = [
    {
      label: "Trip register (full detail)",
      run: () => report({
        name: "trip-register", title: "Trip Register", filterNote: note,
        head: ["Trip", "Client", "Guest", "Trip date", "Route", "Cab", "Driver", "Status", "Billed", "Received", "Client due", "Payout", "Paid to driver", "Driver due", "Margin"],
        rows: [...rows.map((t) => [t.trip_code, t.customer?.name, t.guest_name, t.trip_date,
          `${t.pickup_address || ""} -> ${t.drop_address || ""}`, t.vehicle_label, t.driver_name, t.status,
          billedOf(t), t.client_received || 0, clientDue(t), t.vendor_cost || 0, t.vendor_paid || 0, driverDue(t), margin(t)]),
         ["TOTAL", `${rows.length} trips`, "", "", "", "", "", "", sum(rows, billedOf), sum(rows, (t) => t.client_received || 0),
          sum(rows, clientDue), sum(rows, (t) => t.vendor_cost || 0), sum(rows, (t) => t.vendor_paid || 0), sum(rows, driverDue), sum(rows, margin)]],
      }),
    },
    {
      label: "Client outstanding (who owes us)",
      run: () => {
        const g = groupBy((t) => t.customer?.name);
        const body = Object.entries(g).map(([k, list]) =>
          [k, list.length, sum(list, billedOf), sum(list, (t) => t.client_received || 0), sum(list, clientDue)])
          .sort((a, b) => b[4] - a[4]);
        report({
          name: "client-outstanding", title: "Client Outstanding: who owes us", filterNote: note,
          head: ["Client", "Trips", "Billed", "Received", "Due from client"],
          rows: [...body, ["TOTAL", rows.length, sum(rows, billedOf), sum(rows, (t) => t.client_received || 0), sum(rows, clientDue)]],
        });
      },
    },
    {
      label: "Driver payout due (who we owe)",
      run: () => {
        const g = groupBy((t) => t.driver_name || t.vehicle_label);
        const body = Object.entries(g).map(([k, list]) =>
          [k, list.length, sum(list, (t) => t.vendor_cost || 0), sum(list, (t) => t.vendor_paid || 0), sum(list, driverDue)])
          .filter((r) => r[4] > 0).sort((a, b) => b[4] - a[4]);
        report({
          name: "driver-payout-due", title: "Driver Payout Due: who we owe", filterNote: note,
          head: ["Driver / cab", "Trips", "Agreed payout", "Paid", "Still due"],
          rows: [...body, ["TOTAL", "", sum(rows, (t) => t.vendor_cost || 0), sum(rows, (t) => t.vendor_paid || 0), sum(rows, driverDue)]],
        });
      },
    },
    {
      label: "Margin by client",
      run: () => {
        const g = groupBy((t) => t.customer?.name);
        const body = Object.entries(g).map(([k, list]) => {
          const b = sum(list, billedOf), c = sum(list, (t) => t.vendor_cost || 0);
          return [k, list.length, b, c, b - c, b > 0 ? `${Math.round(((b - c) / b) * 100)}%` : "-"];
        }).sort((a, b) => b[4] - a[4]);
        const B = sum(rows, billedOf), C = sum(rows, (t) => t.vendor_cost || 0);
        report({
          name: "margin-by-client", title: "Margin by Client", filterNote: note,
          head: ["Client", "Trips", "Billed", "Driver/vendor cost", "Margin", "Margin %"],
          rows: [...body, ["TOTAL", rows.length, B, C, B - C, B > 0 ? `${Math.round(((B - C) / B) * 100)}%` : "-"]],
        });
      },
    },
    {
      label: "Payments received register",
      run: () => {
        const paid = rows.filter((t) => (t.client_received || 0) > 0);
        report({
          name: "payments-received", title: "Payments Received Register", filterNote: note,
          head: ["Trip", "Client", "Trip date", "Amount received", "Mode", "Reference"],
          rows: [...paid.map((t) => [t.trip_code, t.customer?.name, t.trip_date, t.client_received, t.client_payment_mode, t.client_payment_ref]),
           ["TOTAL", `${paid.length} trips`, "", sum(paid, (t) => t.client_received || 0), "", ""]],
        });
      },
    },
  ];

  return (
    <span style={{ position: "relative", display: "inline-block" }}>
      <button className="btn ghost small" onClick={() => setOpen(!open)}>Reports ▾</button>
      {open && (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 40 }} onClick={() => setOpen(false)} />
          <div style={{
            position: "absolute", right: 0, top: "calc(100% + 4px)", zIndex: 41,
            background: "#fff", border: "1px solid var(--rule, #dfe5ee)", borderRadius: 10,
            boxShadow: "0 8px 24px rgba(11,18,32,.12)", minWidth: 250, padding: 4,
          }}>
            <div style={{ padding: "6px 10px 4px", fontSize: 10.5, fontWeight: 800, letterSpacing: ".06em", color: "var(--ink-faint)" }}>
              DOWNLOAD · CURRENT FILTER · WITH TOTALS
            </div>
            {REPORTS.map((r, i) => (
              <button key={i} onClick={() => { setOpen(false); r.run(); }}
                style={{ display: "block", width: "100%", textAlign: "left", border: "none", background: "transparent",
                  padding: "8px 10px", borderRadius: 7, fontSize: 13, cursor: "pointer" }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "#f1f5f9"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
                {r.label}
              </button>
            ))}
          </div>
        </>
      )}
    </span>
  );
}

export default function CorporateBookings() {
  const [showArchived, setShowArchived] = useState(false);
  const { loading, data, error, reload } = useAsync(
    () => api(showArchived ? "/corporate/trips?archived=1" : "/corporate/trips"), [showArchived]);
  // the signed-in company, for the report headers
  const { data: me } = useAsync(() => api("/me"), []);
  // Only the master admin sees the broom; the API refuses everyone else anyway.
  const isMaster = useMemo(() => {
    try {
      const u = JSON.parse(localStorage.getItem("fleet_ops_user") || "{}");
      // org_admin is only ever stamped on is_admin roles; is_admin_role and
      // roleLabel arrive with the login payload since 30 Jul.
      return ["org_owner", "org_admin", "platform_admin"].includes(u.role)
        || u.is_admin_role || u.role_key === "super" || /super admin/i.test(u.roleLabel || "");
    } catch { return false; }
  }, []);
  const archiveTrip = async (t) => {
    if (!window.confirm(`Archive ${t.trip_code}? It disappears from every screen and total: restorable from the Archived view.`)) return;
    try { await api(`/corporate/trips/${t.id}/archive`, { method: "POST" }); reload(); } catch (e) { window.alert(e.message); }
  };
  // QA-2026-11: cancel through the pipeline rules (reason required, refused once billed)
  const cancelTrip = async (t) => {
    const reason = window.prompt(`Cancel ${t.trip_code}? Give the reason (the guest, desk and driver are told).`);
    if (reason == null) return;
    try { await api(`/corporate/trips/${t.id}/status`, { method: "PATCH", body: { status: "cancelled", reason } }); reload(); } catch (e) { window.alert(e.message); }
  };
  const decideExtraDay = async (t, approve) => {
    try { await api(`/corporate/trips/${t.id}/approve-extra-day`, { method: "POST", body: { approve } }); reload(); } catch (e) { window.alert(e.message); }
  };
  const restoreTrip = async (t) => {
    try { await api(`/corporate/trips/${t.id}/restore`, { method: "POST" }); reload(); } catch (e) { window.alert(e.message); }
  };
  const deleteTrip = async (t) => {
    if (!window.confirm(`Delete ${t.trip_code} PERMANENTLY? This cannot be undone.\n\nBilled/invoiced trips are refused: archive those instead. Use Archive if you only want it out of the way (restorable).`)) return;
    try { await api(`/corporate/trips/${t.id}`, { method: "DELETE" }); reload(); } catch (e) { window.alert(e.message); }
  };
  // ?q=TRP-7101 lands with the search filled in (the Allotment Board links here)
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get("q") || "");
  // Deep-linkable: the dashboard's pipeline tiles land here with ?phase=1..5
  // so a click on "Driver assign pending" opens the list already filtered.
  // First load lands on a STATUS, not the whole book: the desk works a queue,
  // not a 27-row dump. Needs-a-cab is the default action queue; the chips carry
  // every other status with its count, and "All" is one click away. A dashboard
  // tile still deep-links straight to its phase via ?phase=0..5|all.
  const [phaseFilter, setPhaseFilter] = useState(() => {
    const p = new URLSearchParams(window.location.search).get("phase");
    return ["0", "1", "2", "3", "4", "5", "all"].includes(p) ? p : "1";
  });
  const [clientFilter, setClientFilter] = useState("all");
  const [range, setRange] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [view, setView] = useState("list");   // list | calendar
  const [creating, setCreating] = useState(false);
  const [billFor, setBillFor] = useState(null);
  const [editFor, setEditFor] = useState(null);
  const [editSlipFor, setEditSlipFor] = useState(null);
  const [receiveFor, setReceiveFor] = useState(null);
  const [payFor, setPayFor] = useState(null);
  const [ledgerFor, setLedgerFor] = useState(null);
  const [shareFor, setShareFor] = useState(null);
  // allot and close used to live only on the kanban board, so working a trip
  // meant hopping between two screens that show the same data
  const [assignFor, setAssignFor] = useState(null);
  const [dispatch, setDispatch] = useState(null);
  const [closeFor, setCloseFor] = useState(null);

  const trips = data?.trips || [];
  const clients = useMemo(() => {
    const seen = new Map();
    trips.forEach((t) => { if (t.customer?.name) seen.set(String(t.client_id), t.customer.name); });
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [trips]);

  const [lo, hi] = rangeBounds(range, from, to);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return trips.filter((t) => {
      if (phaseFilter !== "all" && String(phaseOf(t)) !== phaseFilter) return false;
      if (clientFilter !== "all" && String(t.client_id) !== clientFilter) return false;
      // the range is about the DUTY date: "all trips for Patel Infra in July"
      // means the cab ran in July, not that the phone rang in July
      if (lo && (!t.trip_date || String(t.trip_date) < lo)) return false;
      if (hi && (!t.trip_date || String(t.trip_date) > hi)) return false;
      if (!needle) return true;
      return [t.trip_code, t.customer?.name, t.guest_name, t.pickup_address, t.drop_address, t.driver_name, t.bill_no, t.vehicle_label]
        .filter(Boolean).some((v) => String(v).toLowerCase().includes(needle));
    });
  }, [trips, q, phaseFilter, clientFilter, lo, hi]);

  // click a header to sort by it; click again to flip; third click returns to
  // the default: NEWEST TRIP DATE FIRST (per Yogesh, the API's created-at
  // order mixed July dates with June ones).
  const DEFAULT_SORT = { key: "date", dir: "desc" };
  const [sort, setSort] = useState(DEFAULT_SORT);
  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    const get = SORT_KEYS[sort.key];
    const flip = sort.dir === "desc" ? -1 : 1;
    return [...rows].sort((a, b) => {
      const va = get(a), vb = get(b);
      const c = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
      return c * flip;
    });
  }, [rows, sort]);
  const clickSort = (key) => setSort((s) =>
    s?.key === key ? (s.dir === "asc" ? { key, dir: "desc" } : DEFAULT_SORT) : { key, dir: "asc" });
  const Th = ({ k, children }) => (
    <th onClick={() => clickSort(k)} style={{ cursor: "pointer", userSelect: "none", whiteSpace: "nowrap" }}
      title="Sort: click again to flip, third click resets">
      {children}{sort?.key === k ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}
    </th>
  );

  const totals = useMemo(() => rows.reduce((a, t) => ({
    billed: a.billed + billedOf(t), received: a.received + (t.client_received || 0),
    clientDue: a.clientDue + clientDue(t), driverDue: a.driverDue + driverDue(t),
  }), { billed: 0, received: 0, clientDue: 0, driverDue: 0 }), [rows]);

  const counts = useMemo(() => {
    const c = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    trips.forEach((t) => { const p = phaseOf(t); c[p] = (c[p] || 0) + 1; });
    c.all = trips.length;
    return c;
  }, [trips]);

  if (loading) return <div className="empty">Loading bookings…</div>;
  if (error) return <div className="error-note">{error}</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{showArchived ? "Archived bookings" : "Booking Management"}</h1>
          <div className="sub">{showArchived
            ? `Parked trial / dummy trips: excluded from every screen and total · ${rows.length} archived`
            : `Book → Allot → Bill → Payment · ${rows.length} of ${trips.length} shown`}</div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {isMaster && (
            <button className="btn ghost small"
              style={showArchived ? { borderColor: "#b45309", color: "#b45309" } : undefined}
              onClick={() => setShowArchived(!showArchived)}>
              {showArchived ? "← Back to live" : "Archived"}
            </button>
          )}
          <button className="btn ghost small" onClick={reload}>Refresh</button>
          {!showArchived && <ReportsMenu rows={sortedRows} company={me?.tenant} />}
          {!showArchived && <button className="btn small" style={{ background: "var(--indigo)" }} onClick={() => setCreating(true)}>+ New booking</button>}
        </div>
      </div>

      {/* Status-wise, with counts. Every trip sits in exactly one status chip;
          "All" is the explicit whole-book view (never the default). Cancelled
          used to be reachable only through the unfiltered dump. */}
      <div className="ph-legend">
        {[["all", "All", counts.all], ["1", "Needs a cab", counts[1]], ["2", "On the road", counts[2]], ["3", "Completed", counts[3]], ["4", "Awaiting money", counts[4]], ["5", "Settled", counts[5]], ["0", "Cancelled", counts[0]]].map(([k, label, n]) => (
          <button key={k} className={`ph-chip ${phaseFilter === k ? "on" : ""}`} onClick={() => setPhaseFilter(k)}>
            <b>{n}</b> {label}
          </button>
        ))}
      </div>

      <div className="cb-kpis">
        <div className="cb-kpi"><span>Billed</span><b>{inr(totals.billed)}</b></div>
        <div className="cb-kpi"><span>Received from clients</span><b style={{ color: "var(--ok)" }}>{inr(totals.received)}</b></div>
        <div className="cb-kpi"><span>Client payment pending</span><b style={{ color: totals.clientDue ? "var(--bad)" : "var(--ok)" }}>{inr(totals.clientDue)}</b></div>
        <div className="cb-kpi"><span>Driver payout pending</span><b style={{ color: totals.driverDue ? "var(--bad)" : "var(--ok)" }}>{inr(totals.driverDue)}</b></div>
      </div>

      <div className="statebar" style={{ gap: 10, flexWrap: "wrap" }}>
        <input className="input" style={{ maxWidth: 300 }} placeholder="Search trip, client, guest, driver, cab, bill no…" value={q} onChange={(e) => setQ(e.target.value)} />
        {/* "get all trips from Patel Infra" is a one-click question */}
        <select className="input" style={{ maxWidth: 230 }} value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
          <option value="all">All clients</option>
          {clients.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <div className="cb-ranges">
          {RANGES.map(([k, label]) => (
            <button key={k} className={`ph-chip ${range === k ? "on" : ""}`} onClick={() => setRange(k)}>{label}</button>
          ))}
        </div>
        {range === "custom" && (
          <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input className="input" type="date" style={{ width: 150 }} value={from} onChange={(e) => setFrom(e.target.value)} />
            <span className="cb-ref">to</span>
            <input className="input" type="date" style={{ width: 150 }} value={to} onChange={(e) => setTo(e.target.value)} />
          </span>
        )}
        <div className="cb-ranges" style={{ marginLeft: "auto" }}>
          <button className={`ph-chip ${view === "list" ? "on" : ""}`} onClick={() => setView("list")}>List</button>
          <button className={`ph-chip ${view === "calendar" ? "on" : ""}`} onClick={() => setView("calendar")}>Calendar</button>
        </div>
        {(phaseFilter !== "all" || clientFilter !== "all" || range !== "all") && (
          <button className="btn ghost small" onClick={() => { setPhaseFilter("all"); setClientFilter("all"); setRange("all"); }}>Clear filters</button>
        )}
      </div>

      {view === "calendar" ? <CalendarView trips={rows} /> : (
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <Th k="trip">Trip</Th><Th k="client">Client / Guest</Th><Th k="date">Booked / Reporting</Th><Th k="route">Route</Th><Th k="cab">Cab &amp; driver</Th>
              <Th k="phase">Phase</Th><Th k="clientpay">Client payment</Th><Th k="payout">Driver payout</Th><Th k="margin">Margin</Th><th>Next step</th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((t) => {
              const at = phaseOf(t);
              // The server sends the computed margin block: final margin tracks
              // the ACTUAL payout (not the frozen booking cost), and is_final
              // flags whether it is settled or still an estimate. Fall back to
              // the old calc only if an older API response omits it.
              const mgn = t.margin || {};
              const margin = mgn.final_margin != null ? mgn.final_margin : billedOf(t) - (t.vendor_cost || 0);
              const marginIsEst = mgn.is_final === false;
              return (
                // an unallotted booking pulses until someone acts on it: the
                // one state where doing nothing costs a trip
                <tr key={t.id} className={at === 1 ? "cb-urgent" : ""}>
                  <td>
                    <b>{t.trip_code}</b>
                    <div className="cb-typerow">
                      <span className="cb-type">{SERVICE_LABEL[String(t.service_type || "").toLowerCase()] || t.service_type || "-"}</span>
                      <span className="cb-ref">{t.vehicle_class || "-"}</span>
                    </div>
                    {t.rental_package && <div className="cb-pkg">📦 {t.rental_package}</div>}
                    {t.bill_no && <div className="cb-ref">🧾 {t.bill_no}</div>}
                  </td>
                  <td>{t.customer?.name || "-"}<div className="cb-ref">{t.guest_name || "no guest"}{t.state ? ` · ${t.state}` : ""}</div></td>
                  {/* both times, because they answer different questions: how
                      much notice we got, and when the cab has to be there */}
                  <td>
                    <div className="cb-when"><span>Reporting</span><b>{when(t.trip_date, t.trip_time) || "-"}</b></div>
                    {/* a trip that runs for days says so: it is four days of
                        minimum km and allowance, not one */}
                    {daysOf(t) > 1 && (
                      <div className="cb-when"><span>Until</span><b>{when(t.trip_end_date, t.trip_end_time)}</b>
                        <span className="cb-days">{daysOf(t)} days</span>
                      </div>
                    )}
                    <div className="cb-when cb-when--soft"><span>Booked</span><b>{stamp(t.booked_at) || "-"}</b></div>
                  </td>
                  <td className="cb-route">{(t.pickup_address || "-").split(",")[0]} → {(t.drop_address || "-").split(",")[0]}</td>
                  {/* the cab number is what dispatch shouts across the room */}
                  <td>
                    {/* "no cab NUMBER recorded" and "nobody allotted" are two
                        different facts: the row used to shout the second when
                        it only knew the first, on a trip already on the road */}
                    {at === 1
                      ? <span className="pill bad blink">Driver to be allotted</span>
                      : cabOf(t)
                        ? <><div className="cb-cab">{cabOf(t)}</div><div className="cb-driver">{t.driver_name || "driver not named"}</div></>
                        : <><div className="cb-driver" style={{ fontWeight: 700 }}>{t.driver_name || "driver not named"}</div><div className="pill warn" style={{ marginTop: 3 }}>cab number missing</div></>}
                    {/* the driver's duty slip: it existed only on the board */}
                    {t.slip_code && at >= 2 && (
                      <a className="cb-slip" href={`/d/${t.slip_code}`} target="_blank" rel="noreferrer" title={t.slip_display || `${window.location.host}/d/${t.slip_code}`}>
                        Duty slip ↗
                      </a>
                    )}
                    {/* the signed slip as one PDF: readings, photos, signature */}
                    {at >= 3 && (
                      <button className="cb-slip cb-slip--pdf" onClick={() => openPdf(`/corporate/trips/${t.id}/duty-slip.pdf`).catch((e) => alert(e.message))}>
                        Slip PDF 📄
                      </button>
                    )}
                    {/* the tax invoice with the slip and photographs behind it */}
                    {t.bill_no && (
                      <button className="cb-slip cb-slip--pdf" onClick={() => openPdf(`/corporate/trips/${t.id}/invoice.pdf`).catch((e) => alert(e.message))}>
                        Invoice 🧾
                      </button>
                    )}
                  </td>
                  <td><PhaseTrack trip={t} /></td>
                  <td><MoneyCell total={billedOf(t)} paid={t.client_received} mode={t.client_payment_mode} reference={t.client_payment_ref} pendingNote="not billed" /></td>
                  <td><MoneyCell total={t.vendor_cost} paid={t.vendor_paid} mode={t.payout_mode} reference={t.payout_ref} pendingNote="not allotted" /></td>
                  <td className="num" style={{ color: margin >= 0 ? "var(--ok)" : "var(--bad)" }}>
                    {inr(margin)}
                    {marginIsEst && <div className="cmut" style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: ".04em" }}>EST</div>}
                    {mgn.margin_override != null && <div className="cmut" style={{ fontSize: 9.5, fontWeight: 700, color: "var(--teal-dark)" }}>SET</div>}
                  </td>
                  <td>
                    {/*
                      One PRIMARY action (what this trip needs next) + a ⋯ menu
                      for everything else. Five stacked buttons made every row
                      five buttons tall regardless of content.
                    */}
                    <div style={{ display: "flex", gap: 6, alignItems: "center", whiteSpace: "nowrap" }}>
                      {!showArchived && <>
                        {at === 1 && <button className="btn small" style={{ background: "var(--indigo)" }} onClick={() => setAssignFor(t)}>Allot cab</button>}
                        {at === 2 && <button className="btn small" style={{ background: "#7c3aed" }} onClick={() => setCloseFor(t)}>Close trip</button>}
                        {at === 3 && <button className="btn small" style={{ background: "#7c3aed" }} onClick={() => setBillFor(t)}>Generate bill</button>}
                        {at >= 4 && clientDue(t) > 0 && <button className="btn small" style={{ background: "#0b8f80" }} onClick={() => setReceiveFor(t)}>Receive</button>}
                        {at >= 4 && clientDue(t) <= 0 && driverDue(t) > 0 && <button className="btn small" style={{ background: "var(--indigo)" }} onClick={() => setPayFor(t)}>Pay driver</button>}
                        {at >= 5 && clientDue(t) === 0 && driverDue(t) === 0 && <span className="pill ok">Closed out</span>}
                        <RowMenu items={[
                          ...(at >= 4 && clientDue(t) > 0 && driverDue(t) > 0 ? [{ label: "Pay driver", onClick: () => setPayFor(t) }] : []),
                          ...(at >= 4 ? [{ label: "Bill to client", onClick: () => setShareFor(t) }] : []),
                          { label: "Edit trip", onClick: () => setEditFor(t) },
                          ...(t.extra_day_requested ? [
                            { label: "Approve extra day (driver logged a day beyond the booking)", onClick: () => decideExtraDay(t, true) },
                            { label: "Reject extra day", tone: "warn", onClick: () => decideExtraDay(t, false) },
                          ] : []),
                          ...(!t.bill_no && !t.invoice_id && !["billed", "settled", "cancelled"].includes(t.status) ? [{ label: "Cancel trip", tone: "bad", onClick: () => cancelTrip(t) }] : []),
                          ...(at >= 2 ? [{ label: "Edit duty slip", onClick: () => setEditSlipFor(t) }] : []),
                          { label: "Ledger", onClick: () => setLedgerFor(t) },
                          ...(isMaster ? [{ label: "Archive", tone: "warn", onClick: () => archiveTrip(t) }] : []),
                          ...(isMaster ? [{ label: "Delete", tone: "bad", onClick: () => deleteTrip(t) }] : []),
                        ]} />
                      </>}
                      {showArchived && <>
                        <span className="pill" style={{ background: "#fdf3e4", color: "#b45309" }}>archived {String(t.archived_at).slice(0, 10)}{t.archived_by ? ` · ${t.archived_by}` : ""}</span>
                        <button className="btn small" style={{ background: "#0b8f80" }} onClick={() => restoreTrip(t)}>Restore</button>
                        <button className="btn small" style={{ background: "#b91c1c" }} onClick={() => deleteTrip(t)}>Delete forever</button>
                      </>}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={10} className="empty">No bookings match this filter.</td></tr>}
          </tbody>
          {/* the report line: totals over exactly what the filter shows */}
          {rows.length > 0 && (
            <tfoot>
              <tr style={{ background: "#f1f5f9", fontWeight: 700, borderTop: "2px solid var(--rule, #dfe5ee)" }}>
                <td colSpan={6} style={{ padding: "10px 8px" }}>
                  TOTAL · {rows.length} trip{rows.length > 1 ? "s" : ""}
                  <span style={{ fontWeight: 400, color: "var(--ink-faint)", marginLeft: 8, fontSize: 12 }}>(of the current filter)</span>
                </td>
                <td className="num">{inr(totals.billed)}<div className="cb-ref" style={{ fontWeight: 400 }}>recd {inr(totals.received)} · due {inr(totals.clientDue)}</div></td>
                <td className="num"><div className="cb-ref" style={{ fontWeight: 700 }}>due {inr(totals.driverDue)}</div></td>
                <td className="num" style={{ color: totals.billed - rows.reduce((s, t) => s + (t.vendor_cost || 0), 0) >= 0 ? "var(--ok)" : "var(--bad)" }}>
                  {inr(rows.reduce((s, t) => s + (billedOf(t) - (t.vendor_cost || 0)), 0))}
                </td>
                <td></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      )}

      {creating && <NewBookingModal onDone={() => { setCreating(false); reload(); }} onClose={() => setCreating(false)} />}
      {assignFor && <AssignModal trip={assignFor} onClose={() => setAssignFor(null)}
        onDone={(res) => { setDispatch({ trip: assignFor, res }); setAssignFor(null); reload(); }} />}
      {dispatch && <DispatchModal trip={dispatch.trip} res={dispatch.res} onClose={() => setDispatch(null)} />}
      {closeFor && <CloseTripModal trip={closeFor} onClose={() => setCloseFor(null)} onDone={() => { setCloseFor(null); reload(); }} />}
      {editFor && <EditTripModal trip={editFor} onDone={() => { setEditFor(null); reload(); }} onClose={() => setEditFor(null)} />}
      {editSlipFor && <EditSlipModal trip={editSlipFor} onDone={() => { setEditSlipFor(null); reload(); }} onClose={() => setEditSlipFor(null)} />}
      {billFor && <BillModal trip={billFor} onDone={() => { setBillFor(null); reload(); }} onClose={() => setBillFor(null)} />}
      {receiveFor && <ReceivePaymentModal trip={receiveFor} onDone={() => { setReceiveFor(null); reload(); }} onClose={() => setReceiveFor(null)} />}
      {payFor && <PayDriverModal trip={payFor} onDone={() => { setPayFor(null); reload(); }} onClose={() => setPayFor(null)} />}
      {ledgerFor && <LedgerModal trip={ledgerFor} onClose={() => setLedgerFor(null)} />}
      {shareFor && <BillToClientModal trip={shareFor} onClose={() => setShareFor(null)} onDone={() => { setShareFor(null); reload(); }} />}
    </>
  );
}

/**
 * CALENDAR: the same filtered trips, laid out by the day the cab runs.
 *
 * The list answers "what is the state of this booking"; the calendar answers
 * "what does Tuesday look like", which is the question asked when a client
 * calls to add one more cab. Same rows, same filters, different question.
 */
function CalendarView({ trips }) {
  const dated = trips.filter((t) => t.trip_date);
  const months = useMemo(() => {
    const m = new Map();
    dated.forEach((t) => {
      const key = String(t.trip_date).slice(0, 7);
      (m.get(key) || m.set(key, []).get(key)).push(t);
    });
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [dated]);

  if (!dated.length) return <div className="empty">No dated bookings in this filter.</div>;

  return (
    <div className="cal">
      {months.map(([key, list]) => {
        const [y, mo] = key.split("-").map(Number);
        const first = new Date(y, mo - 1, 1);
        const days = new Date(y, mo, 0).getDate();
        const lead = (first.getDay() + 6) % 7;   // weeks start Monday
        const byDay = {};
        list.forEach((t) => { (byDay[Number(String(t.trip_date).slice(8, 10))] ||= []).push(t); });
        return (
          <div key={key} className="cal-month">
            <div className="cal-month__head">
              {first.toLocaleString("en-GB", { month: "long", year: "numeric" })}
              <span className="cb-ref">{list.length} trip{list.length === 1 ? "" : "s"}</span>
            </div>
            <div className="cal-grid">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="cal-dow">{d}</div>)}
              {Array.from({ length: lead }, (_, i) => <div key={`p${i}`} className="cal-cell cal-cell--pad" />)}
              {Array.from({ length: days }, (_, i) => {
                const day = i + 1;
                const mine = byDay[day] || [];
                const unallotted = mine.filter((t) => phaseOf(t) === 1).length;
                return (
                  <div key={day} className={`cal-cell ${mine.length ? "has" : ""} ${unallotted ? "urgent" : ""}`}>
                    <div className="cal-day">{day}</div>
                    {mine.slice(0, 4).map((t) => (
                      <div key={t.id} className={`cal-trip ${phaseOf(t) === 1 ? "blink" : ""}`} title={`${t.trip_code} · ${t.customer?.name || ""}`}>
                        <b>{t.trip_time ? String(t.trip_time).slice(0, 5) : "-"}</b>
                        <span>{cabOf(t) || "no cab"}</span>
                      </div>
                    ))}
                    {mine.length > 4 && <div className="cb-ref">+{mine.length - 4} more</div>}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ═══════════ PHASE 1 · BOOK: state first, rate card prices it ═══════════ */
function NewBookingModal({ onDone, onClose }) {
  const { data: clientData } = useAsync(() => api("/corporate/clients"), []);
  const clients = clientData?.clients || [];
  const [f, setF] = useState({
    client_id: "", state: "", service_type: "", vehicle_class: "", rental_package: "",
    guest_name: "", guest_phone: "", guest_email: "",
    booker_name: "", booker_phone: "", booker_email: "",
    pickup_address: "", drop_address: "", trip_date: "", trip_time: "",
    trip_end_date: "", trip_end_time: "",
    est_distance_km: "", hours: "", night: false, toll: "", notes: "", save_contact: false, backdate: false,
  });
  // QA-2026-11: a past date is refused unless the desk says the trip already happened
  const todayIso = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const isPast = !!f.trip_date && f.trip_date < todayIso;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  // Who this client has told us to deal with: loaded the moment they're picked.
  const { data: contactData } = useAsync(
    () => (f.client_id ? api(`/corporate/clients/${f.client_id}/contacts`) : Promise.resolve(null)),
    [f.client_id]
  );
  const contacts = contactData?.contacts || [];

  // The card decides what can be picked: state, then service, then vehicle.
  const { data: opts, loading: optsLoading } = useAsync(
    () => (f.client_id ? api(`/corporate/rate-options?client_id=${f.client_id}`) : Promise.resolve(null)),
    [f.client_id]
  );
  const states = opts?.states || [];
  const stateRow = states.find((s) => s.state === f.state);
  const services = stateRow ? Object.keys(stateRow.services) : [];
  const vehicles = stateRow && f.service_type ? (stateRow.services[f.service_type] || []) : [];
  const cell = vehicles.find((v) => v.vehicle_class === f.vehicle_class);

  /** Days and nights, inclusive: leave Monday, back Thursday = 4 days, 3 nights. */
  const span = useMemo(() => {
    if (!f.trip_date) return null;
    const a = new Date(`${f.trip_date}T00:00:00`);
    const b = new Date(`${f.trip_end_date || f.trip_date}T00:00:00`);
    if (isNaN(a) || isNaN(b) || b < a) return { days: 1, nights: f.night ? 1 : 0 };
    const days = Math.round((b - a) / 86400000) + 1;
    return { days, nights: days > 1 ? days - 1 : (f.night ? 1 : 0) };
  }, [f.trip_date, f.trip_end_date, f.night]);

  // Live auto-quote: same engine that will issue the final bill.
  const { data: quote } = useAsync(
    () => (f.client_id && f.state && f.service_type && f.vehicle_class
      ? api("/corporate/quote", { method: "POST", body: { ...f, distance_km: f.est_distance_km } })
      : Promise.resolve(null)),
    [f.client_id, f.state, f.service_type, f.vehicle_class, f.est_distance_km, f.hours, f.night, f.toll, f.trip_date, f.trip_end_date]
  );

  const submit = async () => {
    if (!f.client_id) { setError("Pick the corporate client."); return; }
    if (opts?.has_card && !f.state) { setError("Pick the state: the rate card is negotiated per state."); return; }
    if (f.trip_end_date && f.trip_date && f.trip_end_date < f.trip_date) { setError("The trip cannot end before it starts."); return; }
    if (isPast && !f.backdate) { setError("The trip date is in the past. Tick Backdated entry if this trip already happened."); return; }
    setBusy(true); setError("");
    try {
      await api("/corporate/trips", { method: "POST", body: f });
      // The booking is the point; adding the contact must never be the reason
      // one fails, so it goes after and its own failure is not fatal.
      if (f.save_contact && f.booker_name) {
        await api(`/corporate/clients/${f.client_id}/contacts`, {
          method: "POST",
          body: { name: f.booker_name, phone: f.booker_phone, email: f.booker_email, designation: "Travel Desk" },
        }).catch(() => undefined);
      }
      onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="New corporate booking · Phase 1 of 4" onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: "var(--indigo)" }} onClick={submit} disabled={busy}>{busy ? "Booking…" : "Create booking"}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="ph-strip">
        <b>1 Book</b><span>2 Allot cab</span><span>3 Bill</span><span>4 Payment</span>
      </div>

      <div className="section-title">Client &amp; contracted rate</div>
      <div className="form-grid">
        <div>
          <label className="field">Corporate client *</label>
          <select className="input" value={f.client_id} onChange={(e) => setF((s) => ({ ...s, client_id: e.target.value, state: "", service_type: "", vehicle_class: "" }))}>
            <option value="">Select client…</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="field">State * <span className="cb-ref">(rate card is per state)</span></label>
          <select className="input" value={f.state} disabled={!f.client_id || !states.length}
            onChange={(e) => setF((s) => ({ ...s, state: e.target.value, service_type: "", vehicle_class: "" }))}>
            <option value="">{optsLoading ? "Loading…" : states.length ? "Select state…" : "No rate card"}</option>
            {states.map((s) => <option key={s.state} value={s.state}>{s.state}{s.is_home_state ? " · home" : ""}</option>)}
          </select>
          {stateRow?.border_levy && <div className="cb-ref">{stateRow.border_levy}</div>}
        </div>
        <div>
          <label className="field">Service *</label>
          <select className="input" value={f.service_type} disabled={!stateRow}
            onChange={(e) => setF((s) => ({ ...s, service_type: e.target.value, vehicle_class: "" }))}>
            <option value="">Select service…</option>
            {services.map((s) => <option key={s} value={s}>{SERVICE_LABEL[s] || s}</option>)}
          </select>
        </div>
        <div>
          <label className="field">Vehicle class *</label>
          <select className="input" value={f.vehicle_class} disabled={!f.service_type} onChange={set("vehicle_class")}>
            <option value="">Select vehicle…</option>
            {vehicles.map((v) => <option key={v.id} value={v.vehicle_class}>{v.vehicle_class}{v.vehicle_examples ? ` · ${v.vehicle_examples}` : ""}</option>)}
          </select>
        </div>
      </div>

      {f.client_id && !optsLoading && !states.length && (
        <div className="warn-note">This client has no rate card yet: the booking will be created unpriced and billed manually. Add a card under <b>Rate Cards</b> to auto-price.</div>
      )}

      {/* which package was sold: the first question on any rental query, and
          previously not recorded anywhere */}
      {cell && f.service_type === "rental" && (cell.packages || []).length > 0 && (
        <div className="field-block">
          <label className="field">Rental package</label>
          <div className="cb-ranges">
            {cell.packages.map((p) => (
              <button key={p.slot} type="button"
                className={`ph-chip ${f.rental_package === p.label ? "on" : ""}`}
                onClick={() => setF((s) => ({ ...s, rental_package: p.label }))}>
                {p.label} · {inr(p.amount)}
              </button>
            ))}
          </div>
        </div>
      )}

      {cell && (
        <div className="rate-strip">
          <div className="rate-strip__head">Contracted rate · {f.state} · {SERVICE_LABEL[f.service_type] || f.service_type} · {cell.vehicle_class}</div>
          <div className="rate-strip__cells">
            {f.service_type === "outstation" && <>
              <div><span>Rate / km</span><b>{inr(cell.extra_km)}</b></div>
              <div><span>Minimum km / day</span><b>{cell.min_km_day || 250} km</b></div>
              <div><span>Driver allowance</span><b>{inr(cell.driver_allow)}</b></div>
              <div><span>Night charge</span><b>{cell.night_charge ? inr(cell.night_charge) : "-"}</b></div>
            </>}
            {f.service_type === "airport" && <>
              <div><span>≤ 15 km</span><b>{inr(cell.slab1)}</b></div>
              <div><span>15-25 km</span><b>{inr(cell.slab2)}</b></div>
              <div><span>25-50 km</span><b>{inr(cell.slab3)}</b></div>
              {/* the per-KM rate is quoted on the phone for every product, not
                  just outstation: it was only shown for one of the three */}
              <div><span>Rate / km beyond 50</span><b>{inr(cell.extra_km)}/km</b></div>
            </>}
            {f.service_type === "rental" && <>
              <div><span>8h / 80 km</span><b>{inr(cell.slab1)}</b></div>
              <div><span>12h / 120 km</span><b>{cell.slab2 ? inr(cell.slab2) : "-"}</b></div>
              <div><span>Rate / km beyond package</span><b>{inr(cell.extra_km)}/km</b></div>
              <div><span>Extra hour</span><b>{inr(cell.extra_hr)}</b></div>
            </>}
          </div>
        </div>
      )}

      <div className="section-title">Journey</div>
      <div className="form-grid">
        <div><label className="field">Pickup</label><input className="input" value={f.pickup_address} onChange={set("pickup_address")} /></div>
        <div><label className="field">Drop</label><input className="input" value={f.drop_address} onChange={set("drop_address")} /></div>
        <div>
          <label className="field">Trip starts *</label>
          <input className="input" type="date" value={f.trip_date}
            onChange={(e) => setF((s) => ({
              ...s, trip_date: e.target.value,
              // an end before the start is never what anyone meant
              trip_end_date: !s.trip_end_date || s.trip_end_date < e.target.value ? e.target.value : s.trip_end_date,
            }))} />
        </div>
        <div><label className="field">Reporting time</label><input className="input" type="time" value={f.trip_time} onChange={set("trip_time")} /></div>
        {isPast && (
          <div className="span2" style={{ gridColumn: "1 / -1" }}>
            <label className="cb-ref" style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={!!f.backdate} onChange={set("backdate")} /> Backdated entry: this trip already happened
            </label>
          </div>
        )}
        <div>
          <label className="field">Trip ends <span className="cb-ref">(same day unless it runs on)</span></label>
          <input className="input" type="date" min={f.trip_date || undefined} value={f.trip_end_date} onChange={set("trip_end_date")} />
        </div>
        <div><label className="field">Drop / release time</label><input className="input" type="time" value={f.trip_end_time} onChange={set("trip_end_time")} /></div>
        <div><label className="field">Estimated km</label><input className="input" type="number" value={f.est_distance_km} onChange={set("est_distance_km")} /></div>
        {f.service_type === "rental" && <div><label className="field">Hours</label><input className="input" type="number" value={f.hours} onChange={set("hours")} /></div>}
        <div><label className="field">Toll (if any) ₹</label><input className="input" type="number" step="0.01" value={f.toll} onChange={set("toll")} /></div>
        <div style={{ display: "flex", alignItems: "flex-end" }}>
          <label className="field" style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", margin: 0 }}>
            <input type="checkbox" checked={f.night} onChange={set("night")} /> Night trip
          </label>
        </div>
      </div>

      {/* the whole point of the end date: outstation bills a minimum km and an
          allowance PER DAY, so four days is four of each */}
      {span && (
        <div className={`span-strip ${span.days > 1 ? "multi" : ""}`}>
          <b>{span.days} day{span.days === 1 ? "" : "s"}{span.nights ? ` · ${span.nights} night${span.nights === 1 ? "" : "s"}` : ""}</b>
          <span>
            {span.days > 1
              ? "Priced per day: minimum km and driver allowance count for each day, night charge for each night away."
              : "Same-day trip."}
          </span>
        </div>
      )}

      {quote && (
        <div className={`quote-box ${quote.matched ? "" : "unmatched"}`}>
          <div className="quote-box__head">
            <span>Auto-calculated estimate</span>
            <b>{inr(quote.total)}</b>
          </div>
          {quote.breakdown?.map((line, i) => (
            <div className="quote-line" key={i}><span>{line.label}</span><b>{inr(line.amount)}</b></div>
          ))}
          <div className="cb-ref" style={{ marginTop: 6 }}>
            Estimate only: the final bill is recomputed in <b>Phase 3</b> from the actual km on the duty slip.
          </div>
        </div>
      )}

      <div className="section-title">Guest &amp; travel desk</div>

      {/* The contract already names these people. Pick one instead of retyping
          a name, a number and an email on every booking: that retyping is how
          one travel desk ends up spelled three ways with two wrong numbers. */}
      {f.client_id && (contacts.length > 0 ? (
        <div className="ct-pick">
          <div className="ct-pick__h">On {clients.find((c) => String(c.id) === String(f.client_id))?.name || "this client"}'s contract</div>
          <div className="ct-list">
            {contacts.map((c) => {
              const on = f.booker_name === c.name && (f.booker_email || "") === (c.email || "");
              return (
                <button key={c.id ?? c.name} type="button" className={`ct-card ${on ? "on" : ""}`}
                  onClick={() => setF((s) => ({
                    ...s,
                    booker_name: on ? "" : c.name,
                    booker_phone: on ? "" : (c.phone || ""),
                    booker_email: on ? "" : (c.email || ""),
                  }))}>
                  <b>{c.name}</b>
                  <span>{c.designation || c.role?.replace(/_/g, " ")}{c.is_primary ? " · primary" : ""}</span>
                  <em>{[c.phone, c.email].filter(Boolean).join(" · ") || "no contact details on file"}</em>
                </button>
              );
            })}
          </div>
          <div className="cb-ref">Tap one to fill the travel desk below, or type someone new: tick “save to the contract” and they'll be there next time.</div>
        </div>
      ) : (
        <div className="cb-ref" style={{ marginBottom: 10 }}>
          No contacts on this client's contract yet: whoever you type below can be saved onto it.
        </div>
      ))}

      <div className="form-grid">
        <div><label className="field">Guest name</label><input className="input" value={f.guest_name} onChange={set("guest_name")} /></div>
        {/* The guest and the travel desk are the two numbers we do NOT control.
            A visiting director may be on a foreign mobile and a travel desk is
            usually a board line with an extension: clamping either to ten
            Indian digits only teaches the desk to type something fake. Every
            number WE ring (driver, vendor, our own staff) stays strict. */}
        <div><MobileField label="Guest · Mobile No" strict={false} value={f.guest_phone} onChange={(val) => setF((s) => ({ ...s, guest_phone: val }))} /></div>
        <div><label className="field">Guest email</label><input className="input" value={f.guest_email} onChange={set("guest_email")} /></div>
        <div><label className="field">Booked by</label><input className="input" placeholder="travel desk contact" value={f.booker_name} onChange={set("booker_name")} /></div>
        <div><MobileField label="Booker (Travel Desk) · Mobile No" strict={false} value={f.booker_phone} onChange={(val) => setF((s) => ({ ...s, booker_phone: val }))} /></div>
        <div><label className="field">Booker email</label><input className="input" value={f.booker_email} onChange={set("booker_email")} /></div>
      </div>
      {/* one tick and the desk never retypes this person again */}
      {f.client_id && f.booker_name && !contacts.some((c) => c.name === f.booker_name) && (
        <label className="field" style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, cursor: "pointer" }}>
          <input type="checkbox" checked={f.save_contact} onChange={(e) => setF((s) => ({ ...s, save_contact: e.target.checked }))} />
          Save <b style={{ margin: "0 4px" }}>{f.booker_name}</b> to this client's contract contacts
        </label>
      )}
      <div style={{ marginTop: 10 }}>
        <label className="field">Notes</label>
        <textarea className="input" rows={2} value={f.notes} onChange={set("notes")} />
      </div>
      <div className="cb-ref" style={{ marginTop: 8 }}>
        Next: allot a cab and driver in <b>Bookings Pipeline</b>: the driver's rate becomes the vendor cost.
      </div>
    </Modal>
  );
}

/* ═══════════ PHASE 3 · BILL: recompute on the actual km ═══════════ */
/**
 * Fix what the phone call got wrong: guest spelling, timings, addresses, the
 * cab, the driver. Money is deliberately absent: billing has its own phase.
 */
function EditTripModal({ trip, onDone, onClose }) {
  const { data: dd } = useAsync(() => api("/drivers"), []);
  const { data: cd } = useAsync(() => api("/corporate/clients"), []);
  const [f, setF] = useState({
    client_id: trip.client_id ? String(trip.client_id) : "",
    guest_name: trip.guest_name || "", guest_phone: trip.guest_phone || "", guest_email: trip.guest_email || "",
    booker_name: trip.booker_name || "", booker_phone: trip.booker_phone || "", booker_email: trip.booker_email || "",
    service_type: (trip.service_type || "").toLowerCase(), state: trip.state || "",
    vehicle_class: trip.vehicle_class || "", vehicle_label: trip.vehicle_label || "",
    rental_package: trip.rental_package || "", est_distance_km: trip.est_distance_km ?? "",
    pickup_address: trip.pickup_address || "", drop_address: trip.drop_address || "",
    trip_date: String(trip.trip_date || "").slice(0, 10),
    trip_end_date: String(trip.trip_end_date || "").slice(0, 10),
    trip_time: String(trip.trip_time || "").slice(0, 5),
    trip_end_time: String(trip.trip_end_time || "").slice(0, 5),
    driver_id: trip.driver_id ? String(trip.driver_id) : "",
    notes: trip.notes || "",
  });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const drivers = dd?.drivers || [];
  const clients = cd?.clients || [];
  const clientChanged = f.client_id && String(f.client_id) !== String(trip.client_id);

  const save = async () => {
    setBusy(true); setErr("");
    try {
      // Company move is its own guarded endpoint (money + history travel with it,
      // blocked once invoiced): do it first so a refusal stops before the edit.
      if (clientChanged) {
        await api(`/corporate/trips/${trip.id}/reassign-client`, { method: "POST", body: { client_id: Number(f.client_id) } });
      }
      const { client_id, driver_id, est_distance_km, ...rest } = f;
      await api(`/corporate/trips/${trip.id}`, {
        method: "PATCH",
        body: {
          ...rest,
          est_distance_km: est_distance_km === "" ? null : Number(est_distance_km),
          driver_id: driver_id ? Number(driver_id) : null,
        },
      });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={`Edit ${trip.trip_code}`} onClose={onClose} wide
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save changes"}</button>
      </>}>
      <div className="cb-ref" style={{ marginBottom: 10 }}>The whole trip is editable here. Billing, payments and status keep their own buttons.</div>
      {err && <div className="error-note" style={{ marginBottom: 8 }}>{err}</div>}

      <div className="ob-label">Company &amp; contacts</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
        <div style={{ gridColumn: "span 3" }}>
          <label className="field">Company / client{clientChanged && <span className="cb-ref" style={{ color: "var(--amber)" }}> · moving this trip: blocked if already invoiced</span>}</label>
          <select className="input" value={f.client_id} onChange={set("client_id")}>
            <option value="">- none -</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div><label className="field">Guest name</label><input className="input" value={f.guest_name} onChange={set("guest_name")} /></div>
        <div><label className="field">Guest mobile</label><input className="input" inputMode="numeric" value={f.guest_phone} onChange={set("guest_phone")} /></div>
        <div><label className="field">Guest email</label><input className="input" value={f.guest_email} onChange={set("guest_email")} /></div>
        <div><label className="field">Booker name</label><input className="input" value={f.booker_name} onChange={set("booker_name")} /></div>
        <div><label className="field">Booker mobile</label><input className="input" inputMode="numeric" value={f.booker_phone} onChange={set("booker_phone")} /></div>
        <div><label className="field">Booker email</label><input className="input" value={f.booker_email} onChange={set("booker_email")} /></div>
      </div>

      <div className="ob-label" style={{ marginTop: 12 }}>Trip &amp; vehicle</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
        <div>
          <label className="field">Service</label>
          <select className="input" value={f.service_type} onChange={set("service_type")}>
            <option value="">-</option>
            <option value="airport">Airport</option>
            <option value="rental">Rental / Local</option>
            <option value="outstation">Outstation</option>
          </select>
        </div>
        <div><label className="field">State</label><input className="input" value={f.state} onChange={set("state")} /></div>
        <div><label className="field">Vehicle class</label><input className="input" value={f.vehicle_class} onChange={set("vehicle_class")} placeholder="Sedan / SUV / Innova" /></div>
        {f.service_type === "rental" && <div><label className="field">Rental package</label><input className="input" value={f.rental_package} onChange={set("rental_package")} placeholder="8H/80KM" /></div>}
        <div><label className="field">Cab no. / label</label><input className="input" value={f.vehicle_label} onChange={set("vehicle_label")} placeholder="KA-51-AM-4114 · SUV" /></div>
        <div><label className="field">Est. distance (km)</label><input className="input" inputMode="numeric" value={f.est_distance_km} onChange={(e) => setF((s) => ({ ...s, est_distance_km: e.target.value.replace(/[^0-9]/g, "") }))} /></div>
        <div>
          <label className="field">Driver</label>
          <select className="input" value={f.driver_id} onChange={set("driver_id")}>
            <option value="">- none -</option>
            {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}{d.phone_number ? ` · ${d.phone_number}` : ""}</option>)}
          </select>
        </div>
      </div>

      <div className="ob-label" style={{ marginTop: 12 }}>Route &amp; timing</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <div><label className="field">Pickup</label><input className="input" value={f.pickup_address} onChange={set("pickup_address")} /></div>
        <div><label className="field">Drop</label><input className="input" value={f.drop_address} onChange={set("drop_address")} /></div>
        <div><label className="field">Trip date</label><input className="input" type="date" value={f.trip_date} onChange={set("trip_date")} /></div>
        <div><label className="field">Trip end date</label><input className="input" type="date" value={f.trip_end_date} onChange={set("trip_end_date")} /></div>
        <div><label className="field">Reporting time</label><input className="input" type="time" value={f.trip_time} onChange={set("trip_time")} /></div>
        <div><label className="field">End time</label><input className="input" type="time" value={f.trip_end_time} onChange={set("trip_end_time")} /></div>
      </div>
      <label className="field" style={{ marginTop: 10 }}>Notes</label>
      <textarea className="input" rows={2} value={f.notes} onChange={set("notes")} />
    </Modal>
  );
}

// Edit the duty slip start-to-end (office correction): odometers, timings,
// where it started/ended, and the charges. Loads the live trip so it edits the
// latest values (incl. anything the driver just submitted).
function EditSlipModal({ trip, onDone, onClose }) {
  const { data } = useAsync(() => api(`/corporate/trips/${trip.id}`), []);
  const t = data?.trip || trip;
  const dtLocal = (v) => (v ? String(v).replace(" ", "T").slice(0, 16) : "");
  const [f, setF] = useState(null);
  React.useEffect(() => {
    if (!data?.trip) return;
    const x = data.trip;
    setF({
      start_km: x.start_km ?? "", end_km: x.end_km ?? "", garage_km: x.garage_km ?? "",
      distance_km: x.distance_km ?? "", actual_hours: x.actual_hours ?? "",
      started_at: dtLocal(x.started_at), ended_at: dtLocal(x.ended_at),
      start_address: x.start_address || "", end_address: x.end_address || "",
      toll: x.toll ?? "", parking: x.parking ?? "", other_charges: x.other_charges ?? "",
      slip_signed_by: x.slip_signed_by || "",
    });
  }, [data]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const num = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value.replace(/[^0-9.]/g, "") }));
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const derivedKm = f && f.start_km !== "" && f.end_km !== "" ? Math.max(0, Number(f.end_km) - Number(f.start_km)) : null;

  const save = async () => {
    setBusy(true); setErr("");
    try {
      const body = { ...f };
      ["start_km", "end_km", "garage_km", "distance_km", "actual_hours", "toll", "parking", "other_charges"]
        .forEach((k) => { body[k] = f[k] === "" ? null : Number(f[k]); });
      // if the office didn't override distance, let the server re-derive it
      if (f.distance_km === "" || (derivedKm != null && Number(f.distance_km) === Number(t.distance_km))) delete body.distance_km;
      await api(`/corporate/trips/${trip.id}/slip`, { method: "PATCH", body });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  if (!f) return <Modal title={`Edit duty slip · ${trip.trip_code}`} onClose={onClose}><div className="empty">Loading…</div></Modal>;
  return (
    <Modal title={`Edit duty slip · ${trip.trip_code}`} onClose={onClose} wide
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save duty slip"}</button>
      </>}>
      <div className="cb-ref" style={{ marginBottom: 10 }}>Corrects the slip only. If a charge change must reach an invoice already raised, re-bill the trip afterwards.</div>
      {err && <div className="error-note" style={{ marginBottom: 8 }}>{err}</div>}

      <div className="ob-label">Odometer &amp; distance</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
        <div><label className="field">Start KM</label><input className="input" inputMode="numeric" value={f.start_km} onChange={num("start_km")} /></div>
        <div><label className="field">End KM</label><input className="input" inputMode="numeric" value={f.end_km} onChange={num("end_km")} /></div>
        <div><label className="field">Garage KM</label><input className="input" inputMode="numeric" value={f.garage_km} onChange={num("garage_km")} placeholder="0" /></div>
        <div>
          <label className="field">Guest distance (km){derivedKm != null && <span className="cb-ref"> · auto {derivedKm}</span>}</label>
          <input className="input" inputMode="numeric" value={f.distance_km} onChange={num("distance_km")} placeholder={derivedKm != null ? String(derivedKm) : "-"} />
        </div>
        <div><label className="field">Actual hours</label><input className="input" inputMode="decimal" value={f.actual_hours} onChange={num("actual_hours")} /></div>
      </div>

      <div className="ob-label" style={{ marginTop: 12 }}>Timings &amp; locations</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <div><label className="field">Started at</label><input className="input" type="datetime-local" value={f.started_at} onChange={set("started_at")} /></div>
        <div><label className="field">Ended at</label><input className="input" type="datetime-local" value={f.ended_at} onChange={set("ended_at")} /></div>
        <div><label className="field">Start location</label><input className="input" value={f.start_address} onChange={set("start_address")} /></div>
        <div><label className="field">End location</label><input className="input" value={f.end_address} onChange={set("end_address")} /></div>
      </div>

      <div className="ob-label" style={{ marginTop: 12 }}>Charges</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
        <div><label className="field">Toll (₹)</label><input className="input" inputMode="numeric" value={f.toll} onChange={num("toll")} /></div>
        <div><label className="field">Parking (₹)</label><input className="input" inputMode="numeric" value={f.parking} onChange={num("parking")} /></div>
        <div><label className="field">Other (₹)</label><input className="input" inputMode="numeric" value={f.other_charges} onChange={num("other_charges")} /></div>
      </div>
      <label className="field" style={{ marginTop: 10 }}>Signed by</label>
      <input className="input" value={f.slip_signed_by} onChange={set("slip_signed_by")} placeholder="Guest name on the slip" />
    </Modal>
  );
}

function BillModal({ trip, onDone, onClose }) {
  const [f, setF] = useState({
    toll: trip.toll ?? "", parking: trip.parking ?? "", other_charges: trip.other_charges ?? "",
    gst_pct: trip.gst_pct ?? 5, override_total: "", gst_override: false,
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  const km = trip.distance_km ?? trip.est_distance_km ?? 0;
  /** Days and nights, inclusive: the bill prices minimum km + allowance per day. */
  const span = useMemo(() => {
    if (!trip.trip_date) return null;
    const a = new Date(`${trip.trip_date}T00:00:00`);
    const b = new Date(`${trip.trip_end_date || trip.trip_date}T00:00:00`);
    if (isNaN(a) || isNaN(b) || b < a) return { days: 1, nights: trip.night ? 1 : 0 };
    const days = Math.round((b - a) / 86400000) + 1;
    return { days, nights: days > 1 ? days - 1 : (trip.night ? 1 : 0) };
  }, [trip.trip_date, trip.trip_end_date, trip.night]);
  const { data: quote } = useAsync(() => api("/corporate/quote", {
    method: "POST",
    body: {
      client_id: trip.client_id, state: trip.state, service_type: trip.service_type,
      vehicle_class: trip.vehicle_class, distance_km: km,
      toll: f.toll, parking: f.parking, other_charges: f.other_charges,
      // QA-2026-11: the same facts the bill is priced on
      rental_package: trip.rental_package, hours: trip.actual_hours ?? undefined,
      trip_date: trip.trip_date, trip_end_date: trip.trip_end_date,
    },
  }), [f.toll, f.parking, f.other_charges]);

  const total = f.override_total !== "" ? Math.max(0, parseFloat(f.override_total) || 0) : (quote?.total || 0);
  // GST is on the fare: toll and parking are reimbursements (the default rule)
  const gstBase = Math.max(0, total - (parseFloat(f.toll) || 0) - (parseFloat(f.parking) || 0));
  const gst = Math.round(gstBase * ((parseFloat(f.gst_pct) || 0) / 100));

  const submit = async () => {
    if (f.override_total !== "" && !(parseFloat(f.override_total) >= 0)) { setError("The override total must be zero or more."); return; }
    setBusy(true); setError("");
    const body = { toll: f.toll, parking: f.parking, other_charges: f.other_charges, override_total: f.override_total };
    // the company's GST rule applies unless the master admin overrides it on purpose
    if (f.gst_override) { body.gst_override = true; body.gst_pct = Number(f.gst_pct); }
    try { await api(`/corporate/trips/${trip.id}/bill`, { method: "POST", body }); onDone(); }
    catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title={`Generate bill · Phase 3: ${trip.trip_code}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: "#7c3aed" }} onClick={submit} disabled={busy}>{busy ? "Billing…" : "Issue bill"}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="ph-strip"><span>1 Book</span><span>2 Allot cab</span><b>3 Bill</b><span>4 Payment</span></div>

      <div className="cb-summary">
        <div><span>{trip.customer?.name}</span><b>{trip.state || "-"}</b></div>
        <div><span>Actual km (duty slip)</span><b>{km} km</b></div>
        <div><span>Booking estimate</span><b>{inr(trip.client_billing)}</b></div>
      </div>

      {trip.extra_day_requested && (
        <div className="warn-note">The driver logged a day beyond the booked dates on the duty slip. It is not billed until it is approved: use Approve extra day on the trip's menu.</div>
      )}
      {trip.distance_km == null && (
        <div className="warn-note">No odometer reading came off the duty slip: billing falls back to the estimated km. Close the trip with real KM for an accurate bill.</div>
      )}

      <div className="section-title">Actuals to add</div>
      <div className="form-grid">
        <div><label className="field">Toll ₹</label><input className="input" type="number" step="0.01" value={f.toll} onChange={set("toll")} /></div>
        <div><label className="field">Parking ₹</label><input className="input" type="number" step="0.01" value={f.parking} onChange={set("parking")} /></div>
        <div><label className="field">Other ₹</label><input className="input" type="number" step="0.01" value={f.other_charges} onChange={set("other_charges")} /></div>
        <div><label className="field">GST %</label>
          {f.gst_override
            ? <select className="input" value={f.gst_pct} onChange={set("gst_pct")}>{[0, 5, 12, 18, 28].map((p) => <option key={p} value={p}>{p}%</option>)}</select>
            : <input className="input" value={`${f.gst_pct}% (company rule)`} readOnly />}
          <label className="cb-ref" style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4 }}>
            <input type="checkbox" checked={!!f.gst_override} onChange={(e) => setF((s) => ({ ...s, gst_override: e.target.checked }))} /> Different rate on this bill (master admin)
          </label>
        </div>
      </div>

      {/* the whole point of the end date: outstation bills a minimum km and an
          allowance PER DAY, so four days is four of each */}
      {span && (
        <div className={`span-strip ${span.days > 1 ? "multi" : ""}`}>
          <b>{span.days} day{span.days === 1 ? "" : "s"}{span.nights ? ` · ${span.nights} night${span.nights === 1 ? "" : "s"}` : ""}</b>
          <span>
            {span.days > 1
              ? "Priced per day: minimum km and driver allowance count for each day, night charge for each night away."
              : "Same-day trip."}
          </span>
        </div>
      )}

      {quote && (
        <div className={`quote-box ${quote.matched ? "" : "unmatched"}`}>
          <div className="quote-box__head"><span>Recomputed from the rate card</span><b>{inr(quote.total)}</b></div>
          {quote.breakdown?.map((line, i) => (
            <div className="quote-line" key={i}><span>{line.label}</span><b>{inr(line.amount)}</b></div>
          ))}
        </div>
      )}

      <div className="form-grid" style={{ marginTop: 12 }}>
        <div>
          <label className="field">Override total ₹ <span className="cb-ref">(leave blank to bill the computed figure)</span></label>
          <input className="input" type="number" step="0.01" min="0" value={f.override_total} onChange={set("override_total")} />
        </div>
      </div>

      <div className="close-totals" style={{ marginTop: 12 }}>
        <div><span>TAXABLE</span><b>{inr(total)}</b></div>
        <div><span>GST {f.gst_pct}%</span><b>{inr(gst)}</b></div>
        <div className="hl"><span>BILL TOTAL</span><b>{inr(total + gst)}</b></div>
      </div>
    </Modal>
  );
}

/* ═══════════ PHASE 4 · MONEY IN ═══════════ */
function ReceivePaymentModal({ trip, onDone, onClose }) {
  const due = clientDue(trip);
  const [f, setF] = useState({ amount: String(due || ""), mode: MODES[0], reference: "", paid_at: "", note: "", advance: false });
  // QA-2026-11: money before the bill is recorded as an explicit advance
  const unbilled = trip.final_client_billing == null && !trip.bill_no && !trip.invoice_id;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  const submit = async () => {
    if (!(parseFloat(f.amount) > 0)) { setError("Enter the amount received."); return; }
    setBusy(true); setError("");
    try { await api(`/corporate/trips/${trip.id}/receive-payment`, { method: "POST", body: f }); onDone(); }
    catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title={`Record client payment · Phase 4: ${trip.trip_code}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: "#0b8f80" }} onClick={submit} disabled={busy}>{busy ? "Saving…" : "Record receipt"}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="cb-summary">
        <div><span>{trip.customer?.name}</span><b>{inr(billedOf(trip))} billed</b></div>
        <div><span>Already received</span><b>{inr(trip.client_received || 0)}</b></div>
        <div><span>Outstanding</span><b style={{ color: "var(--bad)" }}>{inr(due)}</b></div>
      </div>
      <div className="form-grid">
        <div><label className="field">Amount received ₹ *</label><input className="input" type="number" step="0.01" value={f.amount} onChange={set("amount")} /></div>
        <div><label className="field">How was it paid? *</label>
          <select className="input" value={f.mode} onChange={set("mode")}>{MODES.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
        <div><label className="field">UTR / cheque / txn ref</label><input className="input" value={f.reference} onChange={set("reference")} /></div>
        <div><label className="field">Received on</label><input className="input" type="date" value={f.paid_at} onChange={set("paid_at")} /></div>
      </div>
      <div style={{ marginTop: 10 }}>
        <label className="field">Note</label>
        <input className="input" placeholder="e.g. part payment against Oct statement" value={f.note} onChange={set("note")} />
      </div>
      <label className="cb-ref" style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 10 }}>
        <input type="checkbox" checked={!!f.advance} onChange={(e) => setF((s) => ({ ...s, advance: e.target.checked }))} />
        {unbilled ? "Advance: money received before the trip is billed" : "Advance: record more than the amount due (excess is held as an advance)"}
      </label>
    </Modal>
  );
}

/* ═══════════ PHASE 4 · MONEY OUT ═══════════ */
/**
 * PAYING THE SUPPLIER: with proof, and with who actually paid.
 *
 * Two things were missing here. The "upload payment screenshot" button was a
 * toggle: it turned green and stored nothing, so a payout that looked evidenced
 * had no evidence. And every payment was implicitly the company's, when in
 * practice the driver or an employee often puts the cash in and is owed it back.
 */
const PAYERS = [
  ["company", "The company"],
  ["driver", "The driver"],
  ["employee", "An employee"],
  ["owner", "The owner"],
  ["other", "Someone else"],
];

function PayDriverModal({ trip, onDone, onClose }) {
  const due = driverDue(trip);
  const [f, setF] = useState({
    amount: String(due || ""), payout_mode: MODES[0], payout_ref: "", payout_type: "post_trip_full",
    note: "", paid_by_party: "company", paid_by_name: "",
  });
  const [proof, setProof] = useState(null);      // {id, name} once really uploaded
  const [upBusy, setUpBusy] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  const upload = async (file) => {
    if (!file) return;
    setUpBusy(true); setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("owner_type", "corporate_trip");
      fd.append("owner_id", trip.id);
      fd.append("slot", "Payment proof (bank / UPI)");
      if (f.payout_ref) fd.append("doc_no", f.payout_ref);
      const r = await apiUpload("/docs", fd);
      setProof({ id: r.document.id, name: r.document.name, size: r.document.size });
    } catch (err) { setError(err.message); }
    setUpBusy(false);
  };

  const submit = async () => {
    if (!(parseFloat(f.amount) > 0)) { setError("Enter the amount paid."); return; }
    if (!f.payout_ref.trim()) { setError("UTR / reference is required: a payout without one cannot be reconciled."); return; }
    if (f.paid_by_party !== "company" && !f.paid_by_name.trim()) { setError("Name whoever paid: the reimbursement is owed to a person."); return; }
    setBusy(true); setError("");
    try { await api(`/corporate/trips/${trip.id}/pay-driver`, { method: "POST", body: { ...f, proof_doc_id: proof?.id || null } }); onDone(); }
    catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title={`Pay driver · Phase 4: ${trip.trip_code}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: "var(--indigo)" }} onClick={submit} disabled={busy}>{busy ? "Saving…" : "Record payout"}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="cb-summary">
        <div><span>{trip.driver_name || "Driver"}</span><b>{inr(trip.vendor_cost || 0)} agreed</b></div>
        <div><span>Already paid</span><b>{inr(trip.vendor_paid || 0)}</b></div>
        <div><span>Balance</span><b style={{ color: "var(--bad)" }}>{inr(due)}</b></div>
      </div>
      <div className="form-grid">
        <div><label className="field">Amount paid ₹ *</label><input className="input" type="number" step="0.01" value={f.amount} onChange={set("amount")} /></div>
        <div><label className="field">How was it paid? *</label>
          <select className="input" value={f.payout_mode} onChange={set("payout_mode")}>{MODES.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
        <div><label className="field">UTR / reference *</label><input className="input" value={f.payout_ref} onChange={set("payout_ref")} /></div>
        <div><label className="field">Payout type</label>
          <select className="input" value={f.payout_type} onChange={set("payout_type")}>
            <option value="advance">Advance</option><option value="post_trip_full">Post-trip full</option><option value="balance">Balance</option>
          </select></div>
      </div>
      {/* who physically paid: anything but the company is a debt to a person */}
      <div className="form-grid" style={{ marginTop: 10 }}>
        <div>
          <label className="field">Paid by</label>
          <select className="input" value={f.paid_by_party} onChange={set("paid_by_party")}>
            {PAYERS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
        {f.paid_by_party !== "company" && (
          <div>
            <label className="field">Who exactly? *</label>
            <input className="input" value={f.paid_by_name} onChange={set("paid_by_name")} placeholder="name of the person owed this back" />
          </div>
        )}
      </div>
      {f.paid_by_party !== "company" && (
        <div className="cb-ref" style={{ marginTop: 6 }}>
          This becomes a reimbursement owed to {f.paid_by_name || "them"}: it appears under <b>Vendor Reconciliation → Reimbursements</b> until it is paid back.
        </div>
      )}

      {/* the real upload: this control used to be a toggle that stored nothing */}
      <div className="pay-proof">
        <div>
          <b>Payment proof</b>
          <div className="cb-ref">{proof ? `${proof.name} · stored in the document pack` : "bank / UPI screenshot: PDF, JPG or PNG"}</div>
        </div>
        <label className={`btn small ${proof ? "ghost" : ""}`} style={{ background: proof ? undefined : "#0b8f80", cursor: "pointer" }}>
          {upBusy ? "Uploading…" : proof ? "Replace" : "Choose file"}
          <input type="file" accept="image/*,application/pdf" style={{ display: "none" }} disabled={upBusy}
            onChange={(e) => upload(e.target.files?.[0])} />
        </label>
      </div>

      <div style={{ marginTop: 10 }}>
        <label className="field">Note</label>
        <input className="input" value={f.note} onChange={set("note")} />
      </div>
      <div className="cb-ref" style={{ marginTop: 8 }}>Paying the full balance moves the trip to <b>Settled</b>; a part payment leaves it open.</div>
    </Modal>
  );
}

/* ═══════════ BILL TO CLIENT: one document, then send it ═══════════ */
/**
 * The bill a corporate client actually accepts is not a number in an email. It
 * is the duty slip: the odometer readings with the driver's photographs, where
 * the trip started and ended, the guest's own signature, and the fare worked
 * out line by line. The office used to assemble that by hand from a screenshot
 * and a forwarded WhatsApp message.
 *
 * Sending goes through the Notification Center, so which channels fire and who
 * receives them is the tenant's configuration, not this button's opinion.
 */
function BillToClientModal({ trip, onClose, onDone }) {
  const { data } = useAsync(() => api(`/corporate/trips/${trip.id}`), [trip.id]);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);
  const [error, setError] = useState("");
  const t = data?.trip || trip;
  const media = data?.media || [];
  const has = (k) => media.some((m) => m.kind === k && m.data_url);
  const billed = (t.final_client_billing ?? t.client_billing) || 0;
  const gst = Math.round(billed * ((t.gst_pct ?? 5) / 100));

  const share = async () => {
    setBusy(true); setError("");
    try {
      const r = await api(`/corporate/trips/${trip.id}/share-bill`, { method: "POST" });
      setSent((r.notifications || []).filter((n) => n.event === "corp.bill_shared"));
    } catch (e) { setError(e.message); }
    setBusy(false);
  };

  return (
    <Modal title={`Bill to client: ${t.trip_code}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onDone}>Close</button>
        <button className="btn ghost" onClick={() => openPdf(`/corporate/trips/${trip.id}/duty-slip.pdf`).catch((e) => setError(e.message))}>Duty slip only</button>
        <button className="btn" style={{ background: "#4f46e5" }} onClick={() => openPdf(`/corporate/trips/${trip.id}/invoice.pdf`).catch((e) => setError(e.message))}>Tax invoice + duty slip ↗</button>
        {!t.bill_no
          ? <span className="pill warn" style={{ alignSelf: "center" }}>Generate the bill first</span>
          : <button className="btn" style={{ background: "#0b8f80" }} onClick={share} disabled={busy}>{busy ? "Sending…" : sent ? "Send again" : "Send to client"}</button>}
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="cb-summary">
        <div><span>{t.customer?.name}</span><b>{t.bill_no || "not billed yet"}</b></div>
        <div><span>Distance</span><b>{t.distance_km ?? "-"} km{t.garage_km ? ` + ${t.garage_km} garage` : ""}</b></div>
        <div><span>Total with GST</span><b>{inr(billed + gst)}</b></div>
      </div>

      <div className="section-title">What goes in the document</div>
      <div className="bill-pack">
        {[
          ["Trip & client particulars", true],
          ["Odometer readings", t.start_km != null && t.end_km != null],
          ["Start odometer photo", has("start_odo")],
          ["End odometer photo", has("end_odo")],
          ["Toll / parking receipts", has("toll_receipt") || has("parking_receipt")],
          ["Start & end locations", !!(t.start_address || t.end_address || data?.locations?.start)],
          ["Guest's signature", has("signature") || t.auth_method === "otp"],
          ["Fare, line by line", true],
          ["Tax invoice page (GSTIN, HSN, CGST/SGST)", !!t.bill_no],
        ].map(([label, present]) => (
          <div key={label} className={`bill-pack__row ${present ? "on" : ""}`}>
            <span>{present ? "✓" : "-"}</span>{label}
            {!present && <em>not captured on this trip</em>}
          </div>
        ))}
      </div>

      {sent && (
        <>
          <div className="section-title">Sent</div>
          {sent.length === 0
            ? <div className="warn-note">The Notification Center has no active rule for “Trip bill shared” on any channel: switch it on under Notifications to actually reach the client.</div>
            : sent.map((n) => (
              <div key={n.id} className="dsp-row">
                <span className={`dsp-ic ${n.channel === "whatsapp" ? "wa" : "em"}`}>{n.channel === "whatsapp" ? "✔" : "✉"}</span>
                <div><b>{n.recipient_name || n.recipient_role}</b><div className="ds-muted">{n.recipient_contact}</div></div>
                <span className={`pill ${n.status === "sent" || n.status === "delivered" ? "ok" : "info"}`}>{n.status}</span>
              </div>
            ))}
        </>
      )}
    </Modal>
  );
}

/* ═══════════ Ledger: every movement, both directions ═══════════ */
function LedgerModal({ trip, onClose }) {
  const { loading, data, error } = useAsync(() => api(`/corporate/trips/${trip.id}/payments`), [trip.id]);
  const s = data?.summary;
  let snap = null;
  try { snap = trip.pricing_snapshot ? JSON.parse(trip.pricing_snapshot) : null; } catch { snap = null; }
  const lines = snap?.computed?.breakdown || snap?.breakdown || [];

  return (
    <Modal title={`Money ledger: ${trip.trip_code}`} onClose={onClose}
      actions={<button className="btn" onClick={onClose}>Close</button>}>
      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <>
          <div className="cb-summary">
            <div><span>Billed to client</span><b>{inr(s.billed)}</b></div>
            <div><span>Received</span><b style={{ color: "var(--ok)" }}>{inr(s.received)}</b></div>
            <div><span>Client due</span><b style={{ color: s.client_due ? "var(--bad)" : "var(--ok)" }}>{inr(s.client_due)}</b></div>
            <div><span>Driver cost</span><b>{inr(s.vendor_cost)}</b></div>
            <div><span>Paid to driver</span><b>{inr(s.vendor_paid)}</b></div>
            <div><span>Driver due</span><b style={{ color: s.driver_due ? "var(--bad)" : "var(--ok)" }}>{inr(s.driver_due)}</b></div>
          </div>

          {lines.length > 0 && (
            <>
              <div className="section-title">How the fare was calculated</div>
              <div className="quote-box">
                {lines.map((line, i) => <div className="quote-line" key={i}><span>{line.label}</span><b>{inr(line.amount)}</b></div>)}
                {snap?.gst != null && <div className="quote-line"><span>GST {snap.gst_pct}%</span><b>{inr(snap.gst)}</b></div>}
              </div>
            </>
          )}

          <div className="section-title">Payments</div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Direction</th><th>Amount</th><th>Mode</th><th>Reference</th><th>By</th></tr></thead>
              <tbody>
                {(data.payments || []).map((p) => (
                  <tr key={p.id}>
                    <td>{(p.paid_at || p.created_at || "").slice(0, 10)}</td>
                    <td><span className={`pill ${p.direction === "in" ? "ok" : "muted"}`}>{p.direction === "in" ? "From client" : "To driver"}</span></td>
                    <td className="num">{inr(p.amount)}</td>
                    <td>{p.mode || "-"}</td>
                    <td>{p.reference || "-"}</td>
                    <td>{p.recorded_by || "-"}</td>
                  </tr>
                ))}
                {!(data.payments || []).length && <tr><td colSpan={6} className="empty">No payments recorded yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 14 }}>
            <Communications entityType="corporate_trip" entityId={trip.id} title="Communications: this trip" />
          </div>
        </>
      )}
    </Modal>
  );
}
