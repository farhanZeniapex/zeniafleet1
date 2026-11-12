import React, { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, inr } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { AssignModal as BookingAssign } from "../BookingDetail.jsx";
import { AssignModal as TripAssign, DispatchModal, CloseTripModal } from "../corporate/tripActions.jsx";
import "./allotment.css";

/**
 * ALLOTMENT BOARD: every booking that needs a driver, in one list.
 *
 * Website, phone and WhatsApp bookings and corporate trips used to sit in two
 * queues on two screens; the desk had to check both to know what left first.
 * Here they are one list, soonest departure first, grouped the way the desk
 * talks ("overdue", "today", "tomorrow"), with the allot action on the row.
 * The second tab is the trips that stopped moving (date passed, duty never
 * closed, slip never came back, never billed); the third is the plan: who
 * drives what over the next days. Layout references (Refero, 27 Oct 2026):
 * grouped list with counts (Linear issues), clash shown before it happens
 * (Acuity reschedule conflict), summary strip as on the Invoices page.
 */
const GROUPS = [
  ["overdue", "Overdue: travel date passed, no driver"],
  ["today", "Today"],
  ["tomorrow", "Tomorrow"],
  ["week", "This week"],
  ["later", "Later"],
  ["undated", "No travel date"],
];
const TABS = [["needs", "Needs a driver"], ["attention", "Needs attention"], ["allotted", "Allotted"]];

const IST = 5.5 * 3600000;
const todayIst = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const dayDiff = (d) => (d ? Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${todayIst()}T00:00:00Z`)) / 86400000) : null);
const dayLabel = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" }) : "No date");
function relative(d) {
  const n = dayDiff(d);
  if (n == null) return "";
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}
const short = (s) => String(s || "").split(",")[0].trim();

function PayChip({ it }) {
  if (it.kind !== "booking" || !it.payment_status) return null;
  const st = String(it.payment_status).toUpperCase();
  const tone = st === "PAID" ? "ok" : st === "PARTIAL" ? "warn" : "bad";
  return <span className={`ab-chip ${tone}`}>{st === "PAID" ? "Paid" : st === "PARTIAL" ? `Part paid ${inr(it.paid)}` : "Unpaid"}</span>;
}

function Row({ it, tab, onAllot, onClose }) {
  const nav = useNavigate();
  return (
    <div className={`ab-row${it.bucket === "overdue" && tab === "needs" ? " ab-row--late" : ""}`}>
      <div className="ab-when">
        <div className="ab-when__d">{dayLabel(it.date)}</div>
        <div className="ab-when__t">{it.time || "time not set"}{it.date ? ` · ${relative(it.date)}` : ""}</div>
        {it.end_date && it.end_date !== it.date && <div className="ab-sub">to {dayLabel(it.end_date)}</div>}
      </div>
      <div className="ab-ref">
        <Link to={it.link} className="ab-ref__no">{it.ref}</Link>
        <div className="ab-sub">{it.kind === "corporate_trip" ? (it.client || "Corporate") : `${it.source} booking`}</div>
      </div>
      <div className="ab-route">
        <div className="ab-route__p" title={`${it.pickup || ""}${it.drop ? ` to ${it.drop}` : ""}`}>
          {short(it.pickup) || "pickup not set"}{it.drop ? <span className="ab-arrow">to</span> : null}{it.drop ? short(it.drop) : ""}
        </div>
        <div className="ab-sub">{[it.trip_type, it.vehicle_class].filter(Boolean).join(" · ")}</div>
      </div>
      <div className="ab-guest">
        <div>{it.guest || "guest not named"}</div>
        <div className="ab-sub">{it.guest_phone || ""}</div>
      </div>
      <div className="ab-money">
        <div className="ab-money__v">{it.amount ? inr(it.amount) : "-"}</div>
        <PayChip it={it} />
        {(it.flags || []).filter((f) => !/^Payment /.test(f)).map((f) => <span key={f} className="ab-chip warn">{f}</span>)}
      </div>
      <div className="ab-act">
        {tab === "needs" && <button className="btn primary small" onClick={() => onAllot(it)}>Allot driver</button>}
        {tab === "allotted" && (
          <div className="ab-driver">
            <div>{it.driver?.name || "driver?"}</div>
            <div className="ab-sub">{it.vehicle?.reg || "no cab yet"}</div>
            <button className="btn ghost small" onClick={() => onAllot(it)}>Change</button>
          </div>
        )}
        {tab === "attention" && (
          <div className="ab-issue">
            <div className="ab-issue__r">{it.reason}</div>
            {it.kind === "corporate_trip" && ["never_started", "on_trip_long", "slip_missing"].includes(it.issue)
              ? <button className="btn small" onClick={() => onClose(it)}>Close the trip</button>
              : <button className="btn ghost small" onClick={() => nav(it.link)}>{it.action}</button>}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AllotmentBoard() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get("tab")) ? params.get("tab") : "needs";
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const { loading, data, error, reload } = useAsync(() => api("/dispatch/board"), []);
  const [allotBooking, setAllotBooking] = useState(null);
  const [allotTrip, setAllotTrip] = useState(null);
  const [closeTrip, setCloseTrip] = useState(null);
  const [dispatch, setDispatch] = useState(null);
  const [opening, setOpening] = useState("");
  const [msg, setMsg] = useState("");

  const c = data?.counts || {};
  const listFor = { needs: data?.needs_driver || [], attention: data?.attention || [], allotted: data?.allotted || [] };
  const sources = useMemo(() => [...new Set([...(data?.needs_driver || []), ...(data?.allotted || []), ...(data?.attention || [])]
    .map((i) => (i.kind === "corporate_trip" ? "Corporate" : i.source)))].sort(), [data]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return listFor[tab].filter((i) => {
      if (source && (i.kind === "corporate_trip" ? "Corporate" : i.source) !== source) return false;
      if (!needle) return true;
      return [i.ref, i.client, i.guest, i.guest_phone, i.pickup, i.drop, i.driver?.name, i.vehicle?.reg].filter(Boolean).some((x) => String(x).toLowerCase().includes(needle));
    });
  }, [data, tab, source, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const setTab = (k) => { const p = new URLSearchParams(params); if (k === "needs") p.delete("tab"); else p.set("tab", k); setParams(p, { replace: true }); };
  const flash = (t) => { setMsg(t); setTimeout(() => setMsg(""), 5000); };

  // a corporate trip opens with its full record: the assign and close steps
  // price from the client's rate card and need every field of it
  const openTrip = async (it, then) => {
    setOpening(`${it.kind}${it.id}`);
    try { const r = await api(`/corporate/trips/${it.id}`); then({ ...r.trip, customer: r.trip.customer || { name: it.client } }); }
    catch (e) { flash(e.message); }
    finally { setOpening(""); }
  };
  const onAllot = (it) => (it.kind === "booking"
    ? setAllotBooking({ id: it.id, grand_total: it.amount, pickup_city: it.pickup_city, pickup_address: it.pickup, ref: it.ref })
    : openTrip(it, setAllotTrip));
  const onClose = (it) => openTrip(it, setCloseTrip);

  const groups = tab === "attention" ? [["all", ""]] : GROUPS;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Allotment Board</h1>
          <div className="sub">Every booking that needs a driver: website, phone, WhatsApp and corporate, the trip leaving soonest first.</div>
        </div>
        <div className="ab-head-act">
          <Link className="btn ghost small" to="/bookings">Trip bookings</Link>
          <Link className="btn ghost small" to="/corporate/bookings">Corporate bookings</Link>
          <button className="btn ghost small" onClick={reload} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
        </div>
      </div>
      {error && <div className="error-note">{error}</div>}
      {msg && <div className="pill ok" style={{ marginBottom: 12, display: "inline-block" }}>{msg}</div>}

      <div className="ab-summary" aria-label="Allotment summary">
        <button className={tab === "needs" ? "on" : ""} onClick={() => setTab("needs")}>
          <div className="k">Needs a driver</div>
          <div className={`v${c.needs_driver ? " warn" : ""}`}>{c.needs_driver ?? "-"}</div>
          <div className="s">{(c.by_bucket?.today || 0) + (c.by_bucket?.tomorrow || 0)} leave today or tomorrow</div>
        </button>
        <button onClick={() => setTab("needs")}>
          <div className="k">Overdue</div>
          <div className={`v${c.by_bucket?.overdue ? " bad" : ""}`}>{c.by_bucket?.overdue ?? "-"}</div>
          <div className="s">travel date passed, never allotted</div>
        </button>
        <button className={tab === "attention" ? "on" : ""} onClick={() => setTab("attention")}>
          <div className="k">Needs attention</div>
          <div className={`v${c.attention ? " warn" : ""}`}>{c.attention ?? "-"}</div>
          <div className="s">trips that stopped moving</div>
        </button>
        <button className={tab === "allotted" ? "on" : ""} onClick={() => setTab("allotted")}>
          <div className="k">Allotted, next 48 h</div>
          <div className="v ok">{c.allotted_48h ?? "-"}</div>
          <div className="s">{c.allotted ?? 0} in the next 7 days</div>
        </button>
      </div>

      <div className="ab-toolbar">
        <div className="tabs">
          {TABS.map(([k, l]) => (
            <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
              {l} <span className="ab-count">{k === "needs" ? c.needs_driver ?? 0 : k === "attention" ? c.attention ?? 0 : c.allotted ?? 0}</span>
            </button>
          ))}
        </div>
        <span className="ab-grow" />
        <select className="input" style={{ width: 160 }} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Booking source">
          <option value="">All sources</option>
          {sources.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <input className="input" style={{ width: 240 }} placeholder="Search ref, guest, place, driver…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the board" />
      </div>

      {loading && !data ? <div className="empty">Loading the board…</div> : !rows.length ? (
        <div className="empty">
          {tab === "needs" ? "Every booking has a driver. New bookings without one appear here."
            : tab === "attention" ? "Nothing is stuck: every allotted trip is moving."
              : "Nothing is allotted for the next 7 days."}
        </div>
      ) : (
        <div className="ab-list">
          {groups.map(([key, label]) => {
            const g = key === "all" ? rows : rows.filter((r) => r.bucket === key);
            if (!g.length) return null;
            return (
              <section key={key} className="ab-group">
                {label && <h2 className={`ab-group__h${key === "overdue" ? " bad" : ""}`}>{label} <span>{g.length}</span></h2>}
                {g.map((it) => (
                  <div key={`${it.kind}${it.id}${it.issue || ""}`} aria-busy={opening === `${it.kind}${it.id}`}>
                    <Row it={it} tab={tab} onAllot={onAllot} onClose={onClose} />
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      )}

      {allotBooking && (
        <BookingAssign booking={allotBooking} onClose={() => setAllotBooking(null)}
          onDone={() => { flash(`Driver allotted to ${allotBooking.ref}.`); setAllotBooking(null); reload(); }} />
      )}
      {allotTrip && (
        <TripAssign trip={allotTrip} onClose={() => setAllotTrip(null)}
          onDone={(res) => { setDispatch({ trip: allotTrip, res }); setAllotTrip(null); reload(); }} />
      )}
      {dispatch && <DispatchModal trip={dispatch.trip} res={dispatch.res} onClose={() => setDispatch(null)} />}
      {closeTrip && (
        <CloseTripModal trip={closeTrip} onClose={() => setCloseTrip(null)}
          onDone={() => { flash(`${closeTrip.trip_code} closed.`); setCloseTrip(null); reload(); }} />
      )}
    </>
  );
}
