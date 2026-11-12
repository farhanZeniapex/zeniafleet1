import React, { useState } from "react";
import { api, inr } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { currentUser } from "../../api.js";

const monthEdge = (shift) => {
  const d = new Date();
  const a = new Date(d.getFullYear(), d.getMonth() + shift, 1);
  const b = new Date(d.getFullYear(), d.getMonth() + shift + 1, 0);
  const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  return [iso(a), iso(b)];
};

export default function CorporateProfitAnalytics() {
  // period: all | this | last | custom, the margin question is almost always
  // "for which month", so the month chips come first
  const [period, setPeriod] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [clientId, setClientId] = useState("");
  const [service, setService] = useState("");

  const [lo, hi] = period === "this" ? monthEdge(0) : period === "last" ? monthEdge(-1)
    : period === "custom" ? [from, to] : ["", ""];
  const qs = new URLSearchParams();
  if (lo) qs.set("from", lo);
  if (hi) qs.set("to", hi);
  if (clientId) qs.set("client_id", clientId);
  if (service) qs.set("service", service);

  const { loading, data, error } = useAsync(() => api(`/corporate/profit-analytics${qs.toString() ? `?${qs}` : ""}`),
    [period, from, to, clientId, service]);
  const { data: cl } = useAsync(() => api("/corporate/clients"), []);
  const allClients = cl?.clients || [];

  const role = sessionStorage.getItem("fleet_ops_view_role") || currentUser()?.role;
  const locked = role === "dispatcher" || role === "ops_manager";

  if (locked) {
    return (
      <>
        <div className="page-head"><div><h1>Profit Analytics</h1><div className="sub">P&amp;L per client</div></div></div>
        <div className="card" style={{ maxWidth: 480, textAlign: "center", padding: 40 }}>
          <div style={{ fontSize: 30 }}>🔒</div>
          <p style={{ fontWeight: 700, marginTop: 8 }}>Margins hidden for this role</p>
          <p style={{ color: "var(--ink-soft)", fontSize: 13 }}>Switch "Viewing as" to Super Admin to see profit analytics.</p>
        </div>
      </>
    );
  }

  const clients = data?.clients || [];
  const totals = data?.totals || { billed: 0, vendorCost: 0, grossProfit: 0, blendedMargin: 0 };
  const maxProfit = Math.max(1, ...clients.map((c) => c.grossProfit));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Profit Analytics</h1>
          <div className="sub">P&amp;L per corporate client · duty date basis · excludes cancelled &amp; archived</div>
        </div>
      </div>

      <div className="statebar" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {[["all", "All time"], ["this", "This month"], ["last", "Last month"], ["custom", "Custom"]].map(([k, label]) => (
          <button key={k} className={`ph-chip ${period === k ? "on" : ""}`} onClick={() => setPeriod(k)}>{label}</button>
        ))}
        {period === "custom" && (
          <>
            <input className="input" type="date" style={{ width: 150 }} value={from} onChange={(e) => setFrom(e.target.value)} />
            <span style={{ color: "var(--ink-faint)" }}>→</span>
            <input className="input" type="date" style={{ width: 150 }} value={to} onChange={(e) => setTo(e.target.value)} />
          </>
        )}
        <select className="input" style={{ width: 220 }} value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">All clients</option>
          {allClients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input" style={{ width: 150 }} value={service} onChange={(e) => setService(e.target.value)}>
          <option value="">All services</option>
          <option value="airport">Airport</option>
          <option value="rental">Rental</option>
          <option value="outstation">Outstation</option>
        </select>
        {(period !== "all" || clientId || service) && (
          <button className="btn ghost small" onClick={() => { setPeriod("all"); setClientId(""); setService(""); setFrom(""); setTo(""); }}>Clear</button>
        )}
      </div>

      {loading && <div className="empty">Loading…</div>}
      {error && <div className="error-note">{error}</div>}
      {!loading && !error && (
        <>
          <div className="stat-row">
            <div className="stat"><div className="k">Billed</div><div className="v">{inr(totals.billed)}</div></div>
            <div className="stat"><div className="k">Vendor cost</div><div className="v">{inr(totals.vendorCost)}</div></div>
            <div className="stat accent"><div className="k">Gross profit</div><div className="v">{inr(totals.grossProfit)}</div></div>
            <div className="stat"><div className="k">Blended margin</div><div className="v">{totals.blendedMargin}%</div></div>
          </div>

          <div className="section-title">Margin by client</div>
          <div className="card">
            {clients.map((c) => (
              <div key={c.client_id} style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, fontWeight: 600 }}>
                  <span>{c.client_name} <span style={{ color: "var(--ink-faint)", fontWeight: 500, fontSize: 12 }}>· {c.trips} trips</span></span>
                  <span>{inr(c.grossProfit)} <span style={{ color: "var(--ink-faint)", fontWeight: 500, fontSize: 12 }}>({c.marginPct}%)</span></span>
                </div>
                <div className="margin-bar">
                  <div className="margin-bar__fill" style={{ width: `${(c.grossProfit / maxProfit) * 100}%` }} />
                </div>
                <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 3 }}>billed {inr(c.billed)} · vendor {inr(c.vendorCost)}</div>
              </div>
            ))}
            {!clients.length && <div className="empty">No trips match this filter.</div>}
          </div>
        </>
      )}
    </>
  );
}
