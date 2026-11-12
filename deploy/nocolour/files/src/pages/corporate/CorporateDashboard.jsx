import React from "react";
import { useNavigate, Link } from "react-router-dom";
import { api, inr } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";

// friendly pipeline labels + colours (from the design's statusMeta)
const STAGE_UI = {
  assign_pending: { label: "Driver assign pending", color: "#e4572e" },
  assigned: { label: "Driver assigned", color: "#4f46e5" },
  on_trip: { label: "On trip", color: "#d97706" },
  awaiting_slip: { label: "Awaiting duty slip", color: "#7c3aed" },
  completed: { label: "Trip completed", color: "#0b8f80" },
};
const STRIP = ["assign_pending", "assigned", "on_trip", "awaiting_slip", "completed"];
const ATT_TONE = { bad: "#e4572e", accent: "#7c3aed", warn: "#d97706" };

export default function CorporateDashboard() {
  const { loading, data, error } = useAsync(() => api("/corporate/dashboard"), []);
  const navigate = useNavigate();
  if (loading) return <div className="empty">Loading…</div>;
  if (error) return <div className="error-note">{error}</div>;
  const { pipeline, kpis, clientsThisMonth, attention } = data;
  const countOf = (k) => pipeline.find((p) => p.key === k)?.count ?? 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Corporate Dashboard</h1>
          <div className="sub">Contract bookings · live pipeline</div>
        </div>
      </div>

      {/* pipeline strip */}
      <div className="ops-panel" style={{ marginBottom: 16 }}>
        <div className="ops-panel__head"><span className="dot" style={{ background: "#4f46e5" }} /> Corporate trip pipeline <span className="muted-label">Live · today</span></div>
        <div className="corp-pipe">
          {STRIP.map((k) => (
            <button key={k} className="corp-pipe__cell"
              onClick={() => navigate(`/corporate/bookings?phase=${{ assign_pending: 1, assigned: 2, on_trip: 2, awaiting_slip: 2, completed: 3 }[k] || "all"}`)}>
              <div className="corp-pipe__label">{STAGE_UI[k].label}</div>
              <div className="corp-pipe__count" style={{ color: STAGE_UI[k].color }}>{countOf(k)}</div>
            </button>
          ))}
        </div>
      </div>

      {/* KPI cards */}
      <div className="kpi-row">
        <div className="kpi kpi--danger">
          <div className="kpi__top"><span className="kpi__label">Needs driver</span><span className="kpi__icon" style={{ background: "#fde5e5", color: "#e4572e" }}>!</span></div>
          <div className="kpi__value">{kpis.needsDriver}</div>
          <div className="kpi__foot" style={{ color: "#e4572e", fontWeight: 700 }}>Assign now to dispatch</div>
        </div>
        <div className="kpi">
          <div className="kpi__top"><span className="kpi__label">Invoice pending</span><span className="kpi__icon" style={{ background: "#e3edfd", color: "#1d4ed8" }}>▤</span></div>
          <div className="kpi__value">{inr(kpis.invoicePending)}</div>
          <div className="kpi__foot">{kpis.invoiceTrips} completed trip{kpis.invoiceTrips === 1 ? "" : "s"}</div>
        </div>
        <div className="kpi">
          <div className="kpi__top"><span className="kpi__label">Payment pending</span><span className="kpi__icon kpi__icon--warn">◷</span></div>
          <div className="kpi__value">{inr(kpis.paymentPending)}</div>
          <div className="kpi__foot">Across {kpis.paymentClients} client{kpis.paymentClients === 1 ? "" : "s"} · 30-day terms</div>
        </div>
        <div className="kpi kpi--good">
          <div className="kpi__top"><span className="kpi__label">Profit · this month</span><span className="kpi__icon" style={{ background: "#dcf5ec", color: "#0b8f80" }}>％</span></div>
          <div className="kpi__value" style={{ color: "#0b8f80" }}>{inr(kpis.profitThisMonth)}</div>
          <div className="kpi__foot" style={{ color: "#0b8f80", fontWeight: 700 }}>{kpis.profitMargin}% margin</div>
        </div>
      </div>

      <div className="ops-grid-2">
        {/* clients this month */}
        <div className="ops-panel">
          <div className="ops-panel__head--spread">
            <span>Clients this month</span>
            <Link to="/corporate/clients" className="muted-label" style={{ color: "var(--indigo-dark)", fontWeight: 700 }}>View all →</Link>
          </div>
          <div className="cl-rows">
            {clientsThisMonth.map((c) => (
              <div key={c.client_id} className="cl-row">
                <span className="cl-mark">{c.mark}</span>
                <div className="cl-row__id">
                  <div className="cl-row__name">{c.name}</div>
                  {c.has_rate_card ? <span className="pill ok" style={{ fontSize: 10 }}>Rate card live</span> : <span className="pill warn" style={{ fontSize: 10 }}>Manual billing</span>}
                </div>
                <div className="cl-row__stat"><span className="k">Trips</span><span className="v">{c.trips}</span></div>
                <div className="cl-row__stat"><span className="k">Billed</span><span className="v">{inr(c.billed)}</span></div>
                <div className="cl-row__stat"><span className="k">Margin</span><span className="v" style={{ color: "#0b8f80" }}>{c.margin}%</span></div>
              </div>
            ))}
            {!clientsThisMonth.length && <div className="empty">No client trips this month.</div>}
          </div>
        </div>

        {/* needs attention */}
        <div className="ops-panel">
          <div className="ops-panel__head--spread"><span>Needs attention</span></div>
          <div className="att-list">
            {attention.map((a, i) => (
              <button key={i} className="att-item" onClick={() => navigate(a.link)}>
                <span className="att-badge" style={{ background: ATT_TONE[a.tone] }}>{a.count}</span>
                <div>
                  <div className="att-title">{a.title}</div>
                  <div className="att-detail">{a.detail}</div>
                </div>
              </button>
            ))}
            {!attention.length && <div className="empty">All clear 🎉</div>}
          </div>
        </div>
      </div>
    </>
  );
}
