import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, inr } from "../api.js";
import { BookingStatusPill, PaymentPill, useAsync } from "../components/bits.jsx";

const PERIODS = [
  { key: "all", label: "Booked: all time" },
  { key: "today", label: "Booked today" },
  { key: "yesterday", label: "Booked yesterday" },
  { key: "week", label: "Booked this week" },
  { key: "month", label: "Booked this month" },
  { key: "quarter", label: "Booked this quarter" },
  { key: "year", label: "Booked this calendar year" },
  { key: "fy", label: "Booked this financial year" },
];

/**
 * WHEN THEY TRAVEL, not when they booked. The two get confused constantly, and
 * only this one answers "who still needs a driver": so the labels say
 * "travelling" out loud and the booked-date filter above says "booked".
 */
const TRAVEL = [
  { key: "any", label: "Any travel date" },
  { key: "upcoming", label: "Travelling: upcoming" },
  { key: "today", label: "Travelling today" },
  { key: "tomorrow", label: "Travelling tomorrow" },
  { key: "48h", label: "Travelling within 48 hours" },
  { key: "week", label: "Travelling this week" },
  { key: "next_week", label: "Travelling next week" },
  { key: "month", label: "Travelling this month" },
  { key: "next_month", label: "Travelling next month" },
  { key: "past", label: "Travel date passed" },
];

/** The stages a trip moves through, as the dispatcher thinks of them. */
const BOARD = [
  { key: "", label: "All bookings", count: "all" },
  { key: "1", label: "Needs driver", count: "needs_driver", urgent: true },
  { key: "2", label: "Driver allotted", count: "allotted" },
  { key: "3", label: "Completed", count: "completed" },
  { key: "4", label: "Cancelled", count: "cancelled" },
];

/**
 * How close the trip is, said the way the desk says it. Returns null for a trip
 * that has already gone: a countdown on a past date is noise.
 */
function daysAway(dateStr) {
  if (!dateStr) return null;
  const IST = 5.5 * 3600000;
  const today = new Date(new Date().getTime() + IST).toISOString().slice(0, 10);
  const diff = Math.round((Date.parse(`${dateStr}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (Number.isNaN(diff) || diff < 0) return null;
  return diff === 0 ? "today" : diff === 1 ? "tomorrow" : `in ${diff} days`;
}

/**
 * Trip type the way the desk says it out loud: "Outstation RT", "Outstation OW".
 * One pill instead of a type pill plus a ⟲ nobody reads: round trip changes the
 * price, the driver allowance and the return leg, so it belongs in the label.
 */
export function TypeCell({ b }) {
  const t = Number(b.trip_type);
  if (t !== 3) return <span className="pill muted">{t === 1 ? "Local" : t === 2 ? "Rental" : `Type ${t}`}</span>;
  const rt = Number(b.is_round_trip) === 1;
  return (
    <span className={`pill ${rt ? "accent" : "muted"}`} title={rt ? "Outstation round trip" : "Outstation one way"}>
      Outstation {rt ? "RT" : "OW"}
    </span>
  );
}

/** Trip Bookings: mirror of live trip_bookings_offline with the money header. */
export default function Bookings() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") || "");
  const [tripType, setTripType] = useState(params.get("trip_type") || "0");
  const [payment, setPayment] = useState(params.get("payment_status") || "");
  const [status, setStatus] = useState(params.get("status") || "");
  const [period, setPeriod] = useState(params.get("period") || "all");
  const [travel, setTravel] = useState(params.get("travel") || "any");
  const [source, setSource] = useState(params.get("source") || "");
  const [page, setPage] = useState(1);
  const [corpOnly, setCorpOnly] = useState(params.get("corporate_interest") === "1");

  // The dashboard links in with a filter already chosen; keeping the URL in step
  // means the filtered view is shareable and survives a reload.
  const setFilter = (setter, key) => (value) => {
    setter(value); setPage(1);
    const next = new URLSearchParams(params);
    if (value && value !== "0" && value !== "all") next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const query = new URLSearchParams({ q, trip_type: tripType, payment_status: payment, status, period, page });
  if (source) query.set("source", source);
  if (travel && travel !== "any") query.set("travel", travel);
  if (corpOnly) query.set("corporate_interest", "1");
  const { loading, data, error, reload } = useAsync(
    () => api(`/bookings?${query.toString()}`),
    [q, tripType, payment, status, period, travel, source, page, corpOnly]
  );

  const stats = data?.stats;
  const periodLabel = data?.period?.label || "All time";
  const board = data?.board;
  const travelLabel = data?.travel?.label;
  // The money follows every active filter, so the scope caption has to name
  // every active filter. Saying "all time" over a next-week total is the exact
  // way someone quotes the wrong number down a phone.
  const scopeLabel = [
    travel !== "any" ? travelLabel : null,
    period !== "all" ? periodLabel : null,
  ].filter(Boolean).join(" · ") || "All time";
  // The dashboard links in with status=open, which is two stages at once. Rather
  // than drop the highlight, the board grows a tab for it while it is in play.
  const tabs = status === "open"
    ? [{ key: "open", label: "Open: needs driver + allotted", count: "open" }, ...BOARD.slice(1)]
    : BOARD;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Trip Bookings</h1>
          <div className="sub">Confirmed bookings: online, ads and call bookings alike (order id present)</div>
        </div>
        <button className="btn ghost small" onClick={reload}>Refresh</button>
      </div>

      {stats && (
        <div className="stat-row">
          <div className="stat accent">
            <div className="k">Total booked value <span className="stat__scope">{scopeLabel}</span></div>
            <div className="v">{inr(stats.total_grand_amount)}</div>
            {/* The list shows cancelled trips; the money deliberately does not
                count them. Saying so is cheaper than someone re-adding the
                column by hand and finding it does not tally. */}
            {!status && stats.cancelled_count > 0 && (
              <div className="stat__note">excludes {stats.cancelled_count} cancelled booking{stats.cancelled_count === 1 ? "" : "s"} shown below</div>
            )}
          </div>
          <Link className="stat stat--link" to="/settlements" title="Every payment received, with its Razorpay id / UTR / UPI / cash reference">
            <div className="k">Received</div>
            <div className="v" style={{ color: "var(--ok)" }}>{inr(stats.total_paid_amount)}</div>
            <div className="stat__note">every payment with its reference →</div>
          </Link>
          <div className="stat">
            <div className="k">Pending</div>
            <div className="v" style={{ color: stats.pending_amount > 0.5 ? "var(--bad, #c0392b)" : "var(--ok)" }}>
              {inr(stats.pending_amount)}
            </div>
          </div>
        </div>
      )}

      {/* The dispatch board. Counts follow the travel window and the search but
          NOT the stage you are standing in, so the work you have not reached
          stays visible while you work the stage you are in. */}
      {board && (
        <div className="board">
          {tabs.map((t) => {
            const n = board[t.count] ?? 0;
            const on = String(status) === t.key;
            return (
              <button key={t.key} className={`bseg${on ? " is-on" : ""}${t.urgent && n > 0 ? " is-urgent" : ""}`}
                onClick={() => setFilter(setStatus, "status")(t.key)}>
                <span className="bseg__n">{n}</span>
                <span className="bseg__l">{t.label}</span>
              </button>
            );
          })}
          {travelLabel && travel !== "any" && <span className="board__scope">{travelLabel}</span>}
        </div>
      )}

      <div className="toolbar">
        <input className="input" placeholder="Search order id, name, phone, route…" value={q}
          onChange={(e) => setFilter(setQ, "q")(e.target.value)} />
        <select className="input" style={{ width: 205 }} value={travel} onChange={(e) => setFilter(setTravel, "travel")(e.target.value)}>
          {TRAVEL.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
        <select className="input" style={{ width: 190 }} value={period} onChange={(e) => setFilter(setPeriod, "period")(e.target.value)}>
          {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        <select className="input" style={{ width: 150 }} value={tripType} onChange={(e) => setFilter(setTripType, "trip_type")(e.target.value)}>
          <option value="0">All types</option>
          <option value="3">Outstation</option>
          <option value="1">Local</option>
          <option value="2">Rental</option>
        </select>
        <select className="input" style={{ width: 150 }} value={payment} onChange={(e) => setFilter(setPayment, "payment_status")(e.target.value)}>
          <option value="">Any payment</option>
          <option value="PAID">PAID</option>
          <option value="PENDING">PENDING</option>
          <option value="FAILED">FAILED</option>
        </select>
        <select className="input" style={{ width: 140 }} value={source} onChange={(e) => setFilter(setSource, "source")(e.target.value)}>
          <option value="">Any source</option>
          <option value="Website">Website</option>
          <option value="Manual">Manual / call</option>
          <option value="WhatsApp">WhatsApp</option>
        </select>
        <button className={`fpill ${corpOnly ? "active" : ""}`} onClick={() => { setPage(1); setCorpOnly(!corpOnly); }}>
          Corporate interest
        </button>
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order</th><th>Created</th><th>Type</th><th>Route</th><th>Travel</th>
                <th>Customer</th><th>Total</th><th>Received</th><th>Pending</th>
                <th>Payment</th><th>Driver</th><th>Status</th><th></th>
              </tr>
            </thead>
            <tbody>
              {(data?.bookings || []).map((b) => {
                const total = b.grand_total;
                const got = b.payment_amount || 0;
                const due = total == null ? null : Math.max(0, total - got);
                const away = daysAway(b.booked_date);
                return (
                  <tr key={b.id}>
                    <td className="num"><Link to={`/bookings/${b.id}`} className="orderlink">{b.order_id}</Link></td>
                    <td className="num">{String(b.created_at).slice(0, 10)}</td>
                    <td><TypeCell b={b} /></td>
                    <td>
                      {(b.pickup_address || "").split(",")[0]}
                      {b.drop_address ? ` → ${b.drop_address.split(",")[0]}` : ""}
                    </td>
                    <td className="num">
                      {b.booked_date || "-"}
                      {Number(b.is_round_trip) === 1 && b.return_date && (
                        <div style={{ fontSize: 11, color: "var(--ink-faint)" }}>back {b.return_date}</div>
                      )}
                      {/* A countdown is only worth the pixels when someone still
                          has to act on it, so it appears on open trips only:
                          and turns red when nobody is driving it yet. */}
                      {away && Number(b.status) !== 3 && Number(b.status) !== 4 && (
                        <div className={`away${Number(b.status) === 1 ? " away--none" : ""}`}>
                          {away}{Number(b.status) === 1 ? " · no driver" : ""}
                        </div>
                      )}
                    </td>
                    <td>
                      {b.first_name ? `${b.first_name} ${b.last_name || ""}` : b.phone_number || "-"}
                      {Number(b.corporate_interest) === 1 && (
                        <div className="pill accent" style={{ marginTop: 4, display: "inline-block" }}
                          title={b.corporate_interest_at ? `Asked ${String(b.corporate_interest_at).replace("T", " ").slice(0, 16)}` : undefined}>
                          Interested in corporate cabs
                        </div>
                      )}
                    </td>
                    <td className="num">{total == null ? <span className="pill bad">-</span> : inr(total)}</td>
                    <td className="num" style={{ color: got > 0 ? "var(--ok)" : "var(--ink-faint)" }}>{inr(got)}</td>
                    {/* The column the desk chases. Red only when money is genuinely
                        outstanding on a trip that is still live. */}
                    <td className="num" style={{
                      fontWeight: due > 0.5 ? 800 : 400,
                      color: due == null ? "var(--ink-faint)"
                        : due > 0.5 ? (Number(b.status) === 4 ? "var(--ink-faint)" : "var(--bad, #c0392b)")
                        : "var(--ok)",
                    }}>
                      {due == null ? "-" : due > 0.5 ? inr(due) : "-"}
                    </td>
                    <td><PaymentPill status={b.payment_status} /></td>
                    <td>{b.driver ? b.driver.name : "-"}</td>
                    <td><BookingStatusPill status={b.status} /></td>
                    <td><Link className="btn ghost small" to={`/bookings/${b.id}`}>Open</Link></td>
                  </tr>
                );
              })}
              {!(data?.bookings || []).length && <tr><td colSpan="13" className="empty">No bookings match.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <div className="toolbar" style={{ marginTop: 14, justifyContent: "flex-end" }}>
        <button className="btn ghost small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</button>
        <span style={{ color: "var(--ink-faint)" }}>Page {page} · {data?.total ?? 0} total</span>
        <button className="btn ghost small" disabled={(data?.total || 0) <= page * (data?.limit || 25)} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </>
  );
}
