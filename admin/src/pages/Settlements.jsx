import React from "react";
import { Link } from "react-router-dom";
import { api, inr } from "../api.js";
import { useAsync } from "../components/bits.jsx";

const MODE_TONE = { Online: "info", Cash: "ok", UPI: "accent", Card: "muted", Manual: "warn" }; // QA-2026-11: mark-paid rows are "Manual"

export default function Settlements() {
  const { loading, data, error, reload } = useAsync(() => api("/settlements"), []);
  const rows = data?.settlements || [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Invoices & Settlements</h1>
          <div className="sub">Every payment received on confirmed bookings</div>
        </div>
        <button className="btn ghost small" onClick={reload}>Refresh</button>
      </div>

      <div className="stat-row">
        <div className="stat accent"><div className="k">Total collected</div><div className="v">{inr(data?.total)}</div></div>
        {Object.entries(data?.byMode || {}).map(([mode, amt]) => (
          <div className="stat" key={mode}><div className="k">{mode}</div><div className="v">{inr(amt)}</div></div>
        ))}
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>When</th><th>Order</th><th>Customer</th><th>Mode</th><th>Payment ID / UTR / reference</th><th>Amount</th></tr></thead>
            <tbody>
              {rows.map((s) => {
                const bk = s.trip_bookings_offline;
                return (
                  <tr key={s.id}>
                    <td className="num">{String(s.created_at).replace("T", " ").slice(0, 16)}</td>
                    <td>{bk ? <Link to={`/bookings/${s.trip_bookings_offline_id}`}>{bk.order_id}</Link> : `#${s.trip_bookings_offline_id}`}</td>
                    <td>{bk?.first_name ? `${bk.first_name} ${bk.last_name || ""}` : bk?.phone_number || "-"}</td>
                    <td><span className={`pill ${MODE_TONE[s.payment_mode] || "muted"}`}>{s.payment_mode}</span></td>
                    {/* The proof of the rupee: a Razorpay id, a bank UTR, the UPI
                        id + payer, or who handed over the cash. */}
                    <td className="small mono">{s.reference_text || <span style={{ color: "var(--ink-faint)" }}>-</span>}</td>
                    <td className="num">{inr(s.amount)}</td>
                  </tr>
                );
              })}
              {!rows.length && <tr><td colSpan="6" className="empty">No settlements yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
