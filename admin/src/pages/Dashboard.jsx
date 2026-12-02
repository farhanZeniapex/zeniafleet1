import React from "react";
import { Link } from "react-router-dom";
import { api, inr } from "../api.js";
import { useAsync } from "../components/bits.jsx";

const rupeeShort = (n) => {
  const v = Number(n) || 0;
  if (v >= 100000) return "₹" + (v / 100000).toFixed(2).replace(/\.00$/, "") + "L";
  return inr(Math.round(v));
};
const timeAgo = (d) => {
  const s = Math.floor((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " hr ago";
  return Math.floor(s / 86400) + " d ago";
};

export default function Dashboard() {
  const { loading, data, error } = useAsync(() => api("/dashboard"), []);
  if (loading) return <div className="empty">Loading dashboard…</div>;
  if (error && !data) return <div className="error-note">{error}</div>;

  const { inquiry, booked, kpis, dispatch, driverMoney, refunds, dailyBookings, cityWise, returningVisitors, unassigned } = data;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Operations Dashboard</h1>
          <div className="sub">Home · Live overview: every figure computed from real records</div>
        </div>
        {unassigned > 0 && (
          <Link to="/bookings?status=1" className="btn">{unassigned} awaiting driver →</Link>
        )}
      </div>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>Showing the last loaded figures: {error}</div>}

      {/* Enquiries vs bookings: the top of the funnel and what came out of it.
          Every number is a link, because the next question after "18 today" is
          always "which 18". */}
      <div className="ops-panel" style={{ marginBottom: 18 }}>
        <div className="ops-panel__head">
          <span className="dot dot--red" /> Enquiries <span className="vs-word">vs</span>
          <span className="dot dot--teal" style={{ marginLeft: 2 }} /> Bookings
          <span className="muted-label">website leads against confirmed trips, same period</span>
        </div>
        <div className="vs-row">
          <VsMetric k="Today" i={inquiry.today} b={booked.today} toI="/visitors?created=today" toB="/bookings?period=today" />
          <VsMetric k="Yesterday" i={inquiry.yesterday} b={booked.yesterday} toI="/visitors?created=yesterday" toB="/bookings?period=yesterday" />
          <VsMetric k="Weekly" i={inquiry.weekly} b={booked.weekly} toI="/visitors?created=week" toB="/bookings?period=week" />
          <VsMetric k="Monthly" i={inquiry.monthly} b={booked.monthly} toI="/visitors?created=month" toB="/bookings?period=month" />
          <Metric k="Manual / Push" v={booked.manual} to="/bookings?source=Manual" />
          <Metric k="Total booked" v={booked.total} to="/bookings" dark />
        </div>
      </div>

      {/* Dispatch board. This replaces the old "Bookings · Today" tile, which
          repeated the Booked Trips figure directly above it: where each trip
          has got to is the question that tile should have been answering. */}
      <div className="ops-panel dispatch-board">
        <div className="ops-panel__head--spread">
          <span><span className="dot dot--teal" /> Dispatch board <span className="muted-label">every confirmed trip, by where it has got to</span></span>
          <Link to="/bookings" className="muted-label" style={{ textDecoration: "underline" }}>open bookings →</Link>
        </div>
        <div className="dispatch-row">
          <DispatchTile label="To be allotted" v={dispatch.awaitingDriver} to="/bookings?status=1" tone="warn" foot="no driver yet" />
          <DispatchTile label="Driver allotted" v={dispatch.driverAllotted} to="/bookings?status=2" tone="accent" foot="on the road" />
          <DispatchTile label="Completed" v={dispatch.completed} to="/bookings?status=3" tone="ok" foot="trip finished" />
          <DispatchTile label="Cancelled" v={dispatch.cancelled} to="/bookings?status=4" tone="bad" foot={`${kpis.cancelledToday} today`} />
        </div>
      </div>

      {/* Money. Customer side and driver side next to each other, because the
          number that matters at the end of a day is the difference. */}
      <div className="kpi-row">
        <Kpi to="/settlements" label="Customer payments received" value={rupeeShort(kpis.revenueToday)} icon="₹"
          foot={kpis.revenueDeltaPct == null
            ? "today · no baseline yesterday"
            : <span className={kpis.revenueDeltaPct >= 0 ? "up" : "down"}>today · {kpis.revenueDeltaPct >= 0 ? "▲" : "▼"} {Math.abs(kpis.revenueDeltaPct)}% vs yesterday</span>} />
        <Kpi to="/bookings?payment_status=PAID&status=open" label="Balance to collect" value={rupeeShort(kpis.pendingAmount)} icon="⏳" warn
          foot={`${kpis.pendingCount} booking${kpis.pendingCount === 1 ? "" : "s"} part-paid`} />
        <Kpi to="/bookings?status=2" label="Owed to drivers" value={rupeeShort(driverMoney.outstanding)} icon="car"
          foot={driverMoney.trips
            ? `${rupeeShort(driverMoney.committed)} committed on ${driverMoney.trips} trip${driverMoney.trips === 1 ? "" : "s"} · ${rupeeShort(driverMoney.advanced)} advanced`
            : "no driver amounts recorded yet"} />
        <Kpi to="/bookings?status=4" label="Refunds awaiting approval" value={refunds.pending} icon="↩"
          warn={refunds.pending > 0}
          foot={refunds.pending ? `${rupeeShort(refunds.pendingAmount)} to go back` : "nothing waiting"} />
      </div>

      <div className="revenue-strip">
        <span className="revenue-strip__label">Money received</span>
        <RevenueCell k="Today" v={kpis.revenueToday} />
        <RevenueCell k="Yesterday" v={kpis.revenueYesterday} />
        <RevenueCell k="This week" v={kpis.revenueWeek} />
        <RevenueCell k="This month" v={kpis.revenueMonth} />
      </div>

      <div className="ops-grid-2">
        <div className="ops-panel">
          <div className="ops-panel__head--spread">
            <span>Daily Bookings</span>
            <span className="muted-label">Last 12 days</span>
          </div>
          <BarChart data={dailyBookings} />
        </div>
        <div className="ops-panel">
          <div className="ops-panel__head--spread">
            <span>Bookings by pickup city</span>
            <span className="muted-label">All time · top 5</span>
          </div>
          <CityBars data={cityWise} />
        </div>
      </div>

      {/* Returning visitors: the real intent signal */}
      <div className="ops-panel" style={{ marginTop: 18 }}>
        <div className="ops-panel__head--spread">
          <span><span className="dot dot--teal" /> Returning Website Visitors <span className="muted-label">same IP · repeat enquiries</span></span>
          <span className="pill warn">High intent</span>
        </div>
        <div className="table-wrap" style={{ border: "none" }}>
          <table>
            <thead><tr><th>IP address</th><th>Visitor</th><th>City</th><th>Visits</th><th>Booked</th><th>Last seen</th><th></th></tr></thead>
            <tbody>
              {returningVisitors.map((r) => (
                <tr key={r.ip_address}>
                  <td className="num" style={{ color: "var(--teal-dark)", fontWeight: 700 }}>{r.ip_address}</td>
                  <td>{r.name || "-"}{r.phone && <div style={{ fontSize: 12, color: "var(--ink-faint)" }}>+91 {r.phone}</div>}</td>
                  <td>{r.city || "-"}</td>
                  <td><span className="pill muted">{r.visits}×</span></td>
                  <td className="num" style={{ color: r.booked ? "var(--ok)" : "var(--ink-faint)", fontWeight: 700 }}>{r.booked}</td>
                  <td className="num">{timeAgo(r.last_seen)}</td>
                  <td>{r.phone && <Link className="btn ghost small" to={`/visitors?q=${encodeURIComponent(r.phone)}`}>Open</Link>}</td>
                </tr>
              ))}
              {!returningVisitors.length && <tr><td colSpan="7" className="empty">No repeat visitors yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/** A number nobody can click is a number nobody can act on. */
/* One period, both funnel ends: enquiries (coral) VS bookings (teal), each its
   own link, with the conversion rate telling the story between them. */
function VsMetric({ k, i, b, toI, toB }) {
  const pct = Number(i) > 0 ? Math.round((Number(b) / Number(i)) * 100) : null;
  return (
    <div className="ops-metric vs-cell">
      <div className="ops-metric__k">{k}</div>
      <div className="vs-nums">
        <Link className="vs-num vs-num--inq" to={toI} title="Enquiries: open the visitors list">{i}</Link>
        <span className="vs-sep">vs</span>
        <Link className="vs-num vs-num--bkd" to={toB} title="Bookings: open the bookings list">{b}</Link>
      </div>
      <div className="vs-conv">{pct == null ? "no enquiries" : `${pct}% converted`}</div>
    </div>
  );
}

function Metric({ k, v, dark, to }) {
  const inner = (
    <>
      <div className="ops-metric__k">{k}</div>
      <div className="ops-metric__v">{v}</div>
    </>
  );
  const cls = `ops-metric${dark ? " ops-metric--dark" : ""}${to ? " ops-metric--link" : ""}`;
  return to ? <Link to={to} className={cls}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

function DispatchTile({ label, v, to, tone, foot }) {
  return (
    <Link to={to} className={`dtile dtile--${tone}`}>
      <div className="dtile__v">{v}</div>
      <div className="dtile__k">{label}</div>
      <div className="dtile__foot">{foot}</div>
    </Link>
  );
}

function Kpi({ label, value, icon, foot, warn, to }) {
  const inner = (
    <>
      <div className="kpi__top">
        <span className="kpi__label">{label}</span>
        <span className={`kpi__icon${warn ? " kpi__icon--warn" : ""}`}>{icon}</span>
      </div>
      <div className="kpi__value">{value}</div>
      <div className="kpi__foot">{foot}</div>
    </>
  );
  return to ? <Link to={to} className="kpi kpi--link">{inner}</Link> : <div className="kpi">{inner}</div>;
}

function RevenueCell({ k, v }) {
  return (
    <div className="revenue-strip__cell">
      <div className="revenue-strip__k">{k}</div>
      <div className="revenue-strip__v">{inr(Math.round(v || 0))}</div>
    </div>
  );
}

/**
 * Inline SVG bar chart: last-day bar accented, no external libs.
 * The count sits above each bar: "how many on the 21st" is the question this
 * chart is opened to answer, and reading it off a gridline is a guess.
 */
function BarChart({ data }) {
  const w = 560, h = 210, padB = 26, padT = 22;
  const max = Math.max(1, ...data.map((d) => d.count));
  const bw = (w / data.length) * 0.52;
  const gap = w / data.length;
  return (
    <div style={{ overflowX: "auto" }}>
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label="Daily bookings, last 12 days">
        {[0.25, 0.5, 0.75, 1].map((g) => (
          <line key={g} x1="0" x2={w} y1={padT + (h - padT - padB) * (1 - g)} y2={padT + (h - padT - padB) * (1 - g)} stroke="var(--rule)" strokeWidth="1" />
        ))}
        {data.map((d, i) => {
          const bh = (d.count / max) * (h - padT - padB);
          const x = i * gap + (gap - bw) / 2;
          const y = h - padB - bh;
          const last = i === data.length - 1;
          return (
            <g key={d.date}>
              <rect x={x} y={y} width={bw} height={Math.max(bh, 1)} rx="4"
                fill={last ? "var(--coral, #E4572E)" : "var(--teal)"}>
                <title>{d.date}: {d.count} booking{d.count === 1 ? "" : "s"}</title>
              </rect>
              {d.count > 0 && (
                <text x={x + bw / 2} y={y - 5} textAnchor="middle" fontSize="11" fontWeight="700"
                  fill={last ? "var(--coral, #E4572E)" : "var(--ink-soft)"}>
                  {d.count}
                </text>
              )}
              <text x={x + bw / 2} y={h - 8} textAnchor="middle" fontSize="10" fill="var(--ink-faint)">
                {d.date.slice(8)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function CityBars({ data }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 6 }}>
      {data.map((c) => (
        <Link key={c.city} to={`/bookings?q=${encodeURIComponent(c.city)}`} className="citybar-row">
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5, fontWeight: 600 }}>
            <span>{c.city}</span><span className="num">{c.count}</span>
          </div>
          <div className="citybar"><div className="citybar__fill" style={{ width: `${(c.count / max) * 100}%` }} /></div>
        </Link>
      ))}
      {!data.length && <div className="empty">No bookings yet.</div>}
    </div>
  );
}
