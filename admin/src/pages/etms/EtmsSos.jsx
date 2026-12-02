import React, { useState, useEffect, useMemo } from "react";
import { api, istDateTime } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { statusPill, VehicleBadge, fmtPhone, EscortPill } from "./_shared.jsx";
import "./etms.css";

export default function EtmsSos() {
  const [activeTab, setActiveTab] = useState("incidents"); // incidents | night_board | escorts
  const [err, setErr] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Modals state
  const [resolveModalEv, setResolveModalEv] = useState(null);
  const [resolveNote, setResolveNote] = useState("Spoke with passenger and driver; detour verified; passenger reached safely.");
  const [isFalseAlarm, setIsFalseAlarm] = useState(false);
  const [addEscortModal, setAddEscortModal] = useState(false);
  const [escortForm, setEscortForm] = useState({ name: "", phone: "", gender: "M" });
  const [simulating, setSimulating] = useState(false);

  // Queries
  const sosQ = useAsync(() => api("/etms/sos"), []);
  const nightQ = useAsync(() => api("/etms/sos/night-board"), []);
  const escortsQ = useAsync(() => api("/etms/escorts"), []);

  const sosRows = sosQ.data?.sos || [];
  const nightTrips = nightQ.data?.night_board || [];
  const escorts = escortsQ.data?.escorts || [];

  // Active unacknowledged SOS events (Siren trigger)
  const activeRaised = sosRows.filter((s) => s.status === "raised");
  const criticalNightRuns = nightTrips.filter((n) => n.at_risk);

  // Auto-refresh every 10 seconds for real-time safety monitoring
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      sosQ.reload();
      nightQ.reload();
      escortsQ.reload();
    }, 10000);
    return () => clearInterval(interval);
  }, [autoRefresh]);

  const act = async (fn) => {
    try {
      setErr("");
      await fn();
      sosQ.reload();
      nightQ.reload();
    } catch (e) {
      setErr(e.message);
    }
  };

  // Acknowledge SOS
  const handleAck = async (id) => {
    await act(() => api(`/etms/sos/${id}/ack`, { method: "POST" }));
  };

  // Resolve SOS
  const handleResolve = async () => {
    if (!resolveModalEv) return;
    await act(() =>
      api(`/etms/sos/${resolveModalEv.id}/resolve`, {
        method: "POST",
        body: { note: resolveNote, false_alarm: isFalseAlarm },
      })
    );
    setResolveModalEv(null);
  };

  // 1-Click Simulate Test SOS
  const handleSimulateSos = async () => {
    setSimulating(true);
    await act(() =>
      api("/etms/sos/simulate-trigger", {
        method: "POST",
        body: {
          trip_id: nightTrips[0]?.trip_id || null,
          kind: "employee",
        },
      })
    );
    setSimulating(false);
  };

  // Add Escort Guard
  const handleAddEscort = async (e) => {
    e.preventDefault();
    if (!escortForm.name.trim()) return;
    try {
      await api("/etms/escorts", { method: "POST", body: escortForm });
      setEscortForm({ name: "", phone: "", gender: "M" });
      setAddEscortModal(false);
      escortsQ.reload();
    } catch (err) {
      setErr(err.message);
    }
  };

  const statusBadge = (s) => {
    const map = {
      raised: { bg: "var(--bad-50, rgba(217, 54, 62, 0.08))", color: "var(--bad)", border: "#fecaca", label: "PANIC RAISED" },
      acknowledged: { bg: "var(--warn-50, rgba(217, 122, 6, 0.08))", color: "var(--warn)", border: "var(--warn-50, rgba(217, 122, 6, 0.15))", label: "⏳ ACKNOWLEDGED" },
      resolved: { bg: "var(--ok-50, rgba(30, 142, 90, 0.08))", color: "var(--ok)", border: "var(--ok-50, rgba(30, 142, 90, 0.15))", label: "✓ RESOLVED" },
      false_alarm: { bg: "var(--surface-2)", color: "var(--text-3)", border: "var(--line)", label: "FALSE ALARM" },
    };
    const b = map[s] || { bg: "var(--surface-2)", color: "var(--text-3)", border: "var(--line)", label: s };
    return (
      <span
        style={{
          background: b.bg,
          color: b.color,
          border: `1px solid ${b.border}`,
          borderRadius: 6,
          padding: "2px 8px",
          fontSize: 11,
          fontWeight: 800,
          letterSpacing: "0.03em",
        }}
      >
        {b.label}
      </span>
    );
  };

  return (
    <>
      {/* PAGE HEADER */}
      <div className="page-head" style={{ marginBottom: 16 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 style={{ margin: 0 }}>SOS Incident Center &amp; Women-Safety Shield</h1>
            <span className="pill bad" style={{ fontSize: 11, fontWeight: 700 }}>
              24x7 MONITOR
            </span>
          </div>
          <div className="sub" style={{ marginTop: 4 }}>
            Panic alert broadcasts · Next-of-kin emergency contact fanout · Night women-safety escort compliance · Resolution audit
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer", marginRight: 6 }}>
            <input
              type="checkbox" className="etms-checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            Live Monitor (10s)
          </label>
          <button
            className="etms-btn etms-btn--ghost"
            disabled={simulating}
            onClick={handleSimulateSos}
            title="Simulate realistic panic signal from employee app"
          >
            {simulating ? "Triggering…" : <><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>Simulate Panic SOS</>}
          </button>
          <button
            className="etms-btn etms-btn--primary"
            onClick={() => setAddEscortModal(true)}
          >
            + Add Security Escort
          </button>
        </div>
      </div>

      {/* ERROR NOTICE */}
      {err && (
        <div className="etms-banner etms-banner--bad" style={{ marginBottom: 16 }}>
          <div>
            <strong style={{ color: "var(--bad)" }}>Safety Alert:</strong> <span>{err}</span>
          </div>
        </div>
      )}

      {/* FLASHING PANIC ALERT BANNER (Clean Ledger Light Banner) */}
      {activeRaised.length > 0 && (
        <div className="etms-banner etms-banner--bad" style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ fontSize: 22 }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, color: "var(--text-1)" }}>
                CRITICAL: {activeRaised.length} Active Panic Alert(s) Unacknowledged!
              </div>
              <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
                SLA target: Acknowledge within 60 seconds. Emergency location broadcast dispatched to passenger's next-of-kin.
              </div>
            </div>
          </div>

          <button
            className="etms-btn etms-btn--danger"
            onClick={() => handleAck(activeRaised[0].id)}
          >
            Acknowledge SOS #{activeRaised[0].id}
          </button>
        </div>
      )}

      {/* TOP KPI CARDS (Standardized to Ledger Light Grid) */}
      <div className="etms-kpi-grid" style={{ marginBottom: 16 }}>
        <div className="etms-kpi">
          <div className="etms-kpi__top">
            <span className="etms-kpi__label">Active SOS Incidents</span>
            <span className="etms-kpi__icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span>
          </div>
          <div className="etms-kpi__value">
            {activeRaised.length} <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-3)" }}>/ {sosRows.length} Total</span>
          </div>
          <div className="etms-kpi__foot">
            <span className={`etms-dot ${activeRaised.length > 0 ? "etms-dot--bad" : "etms-dot--ok"}`} />
            <span>{activeRaised.length > 0 ? "Action required" : "All Incidents Resolved"}</span>
          </div>
        </div>

        <div className="etms-kpi">
          <div className="etms-kpi__top">
            <span className="etms-kpi__label">Night Trips Monitored</span>
            <span className="etms-kpi__icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg></span>
          </div>
          <div className="etms-kpi__value">
            {nightTrips.length}
          </div>
          <div className="etms-kpi__foot">
            <span className="etms-dot etms-dot--ok" />
            <span>Shift window: 20:00 - 06:00</span>
          </div>
        </div>

        <div className="etms-kpi">
          <div className="etms-kpi__top">
            <span className="etms-kpi__label">Escort Missing (At-Risk)</span>
            <span className="etms-kpi__icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>
          </div>
          <div className="etms-kpi__value">
            {criticalNightRuns.length}
          </div>
          <div className="etms-kpi__foot">
            <span className={`etms-dot ${criticalNightRuns.length > 0 ? "etms-dot--bad" : "etms-dot--ok"}`} />
            <span>{criticalNightRuns.length > 0 ? "Solitary female first/last stop" : "100% Escort Compliant"}</span>
          </div>
        </div>

        <div className="etms-kpi">
          <div className="etms-kpi__top">
            <span className="etms-kpi__label">Licensed Security Escorts</span>
            <span className="etms-kpi__icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span>
          </div>
          <div className="etms-kpi__value">
            {escorts.length}
          </div>
          <div className="etms-kpi__foot">
            <span className="etms-dot etms-dot--ok" />
            <span>Authorized security guards</span>
          </div>
        </div>
      </div>

      {/* NAVIGATION TABS (Standardized to .etms-tabs) */}
      <div className="etms-tabs">
        <button
          className={`etms-tab ${activeTab === "incidents" ? "active" : ""}`}
          onClick={() => setActiveTab("incidents")}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>Panic Incidents &amp; SLA Logs ({sosRows.length})
        </button>
        <button
          className={`etms-tab ${activeTab === "night_board" ? "active" : ""}`}
          onClick={() => setActiveTab("night_board")}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>Night Women-Safety Board ({nightTrips.length})
        </button>
        <button
          className={`etms-tab ${activeTab === "escorts" ? "active" : ""}`}
          onClick={() => setActiveTab("escorts")}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>Security Escort Registry ({escorts.length})
        </button>
      </div>

      {/* TAB 1: SOS INCIDENTS TABLE & ACTION CARDS */}
      {activeTab === "incidents" && (
        <div className="card" style={{ padding: 18 }}>
          <h3 style={{ margin: "0 0 12px", fontSize: 16 }}>Emergency SOS Log &amp; Response SLA</h3>

          {!sosRows.length ? (
            <div className="empty" style={{ padding: "30px 0" }}>
              No emergency panic alerts recorded. System is quiet and safe. Click "<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>Simulate Panic SOS" to test response SLA.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Status</th>
                    <th>Passenger &amp; Emergency Contact</th>
                    <th>Trip &amp; Vehicle</th>
                    <th>Time Raised</th>
                    <th>Response SLA</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sosRows.map((s) => (
                    <tr
                      key={s.id}
                      style={{
                        background: s.status === "raised" ? "var(--bad-50, rgba(217, 54, 62, 0.08))" : undefined,
                      }}
                    >
                      <td>
                        <strong>#{s.id}</strong>
                      </td>
                      <td>{statusBadge(s.status)}</td>
                      <td>
                        <div style={{ fontWeight: 700 }}>
                          {s.employee?.name || `Passenger #${s.employee_id || s.byId || "-"}`}
                          {s.employee?.gender === "F" && (
                            <span
                              className="pill"
                              style={{
                                background: "#fdf2f8",
                                color: "#9d174d",
                                border: "1px solid #fbcfe8",
                                fontSize: 9,
                                marginLeft: 6,
                              }}
                            >
                              Female
                            </span>
                          )}
                        </div>
                        <div className="sub" style={{ fontSize: 11 }}>
                          � {s.employee?.phone || "-"}
                        </div>
                        {s.employee?.emergency_contact && (
                          <div style={{ fontSize: 11, color: "var(--brand)", marginTop: 2 }}>
                            � Next-of-Kin: <strong>{s.employee.emergency_contact}</strong>
                          </div>
                        )}
                        {s.map_url && (
                          <a
                            href={s.map_url}
                            target="_blank"
                            rel="noreferrer"
                            style={{ fontSize: 11, color: "var(--brand)", textDecoration: "underline", display: "inline-block", marginTop: 2 }}
                          >
                            � View Live GPS Pin on Google Maps ↗
                          </a>
                        )}
                      </td>
                      <td>
                        {s.trip ? (
                          <>
                            <div><code>{s.trip.slip_code}</code></div>
                            <div style={{ marginTop: 4 }}>
                              <VehicleBadge reg={s.trip.fleet_vehicle?.registration_number} model={s.trip.fleet_vehicle?.brand_model || s.trip.vehicle_label} />
                            </div>
                            <div className="sub" style={{ fontSize: 11, marginTop: 2 }}>
                              <strong>{s.trip.driver?.name || "-"}</strong> · {fmtPhone(s.trip.driver?.phone_number)}
                            </div>
                          </>
                        ) : (
                          <span className="sub">Trip #{s.trip_id || "-"}</span>
                        )}
                      </td>
                      <td>
                        <div style={{ fontSize: 12 }}>{istDateTime(s.raised_at)}</div>
                      </td>
                      <td>
                        {s.ack_secs != null ? (
                          <span className="pill ok" style={{ fontSize: 11 }}>
                            Ack in {s.ack_secs}s
                          </span>
                        ) : s.status === "raised" ? (
                          <span className="pill bad" style={{ fontSize: 11 }}>
                            Awaiting Ack
                          </span>
                        ) : (
                          "-"
                        )}
                        {s.note && (
                          <div className="sub" style={{ fontSize: 10, marginTop: 4, maxWidth: 180 }}>
                            Note: {s.note}
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {s.status === "raised" && (
                          <button
                            className="btn small"
                            style={{ background: "var(--bad)", color: "var(--surface)", fontWeight: 700 }}
                            onClick={() => handleAck(s.id)}
                          >
                            Acknowledge
                          </button>
                        )}
                        {["acknowledged", "raised"].includes(s.status) && (
                          <div style={{ display: "inline-flex", gap: 6, marginLeft: 6 }}>
                            <button
                              className="btn small"
                              style={{ background: "var(--ok)", color: "var(--surface)", fontWeight: 700 }}
                              onClick={() => {
                                setResolveModalEv(s);
                                setIsFalseAlarm(false);
                              }}
                            >
                              Resolve
                            </button>
                            <button
                              className="btn small"
                              onClick={() => {
                                setResolveModalEv(s);
                                setIsFalseAlarm(true);
                              }}
                            >
                              False Alarm
                            </button>
                          </div>
                        )}
                        {["resolved", "false_alarm"].includes(s.status) && (
                          <span style={{ fontSize: 11, color: "var(--ok)", fontWeight: 700 }}>
                            ✓ Closed
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: NIGHT WOMEN-SAFETY BOARD (GOVT ESCORT MANDATE) */}
      {activeTab === "night_board" && (
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>Night Shift Women-Safety &amp; Escort Compliance Monitor</h3>
              <div className="sub" style={{ fontSize: 11 }}>
                State labor laws &amp; police guidelines mandate licensed security escorts if a woman passenger is first pickup or last drop (20:00 - 06:00)
              </div>
            </div>
          </div>

          {!nightTrips.length ? (
            <div className="empty" style={{ padding: "30px 0" }}>
              No night shift trips scheduled for today.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {nightTrips.map((n) => (
                <div
                  key={n.trip_id}
                  className="card"
                  style={{
                    borderLeft: `5px solid ${n.at_risk ? "var(--bad)" : "var(--ok)"}`,
                    background: n.at_risk ? "var(--bad-50, rgba(217, 54, 62, 0.08))" : undefined,
                    padding: "14px 18px",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <strong style={{ fontSize: 15 }}>Trip #{n.trip_id}</strong>
                        <code>{n.slip_code}</code>
                        <span className="pill warn" style={{ fontSize: 10 }}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>Night Shift
                        </span>
                        {n.has_escort ? (
                          <span className="pill ok" style={{ fontSize: 10, fontWeight: 700 }}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>Escort Assigned
                          </span>
                        ) : (
                          <span className="pill muted" style={{ fontSize: 10 }}>
                            No Escort
                          </span>
                        )}
                      </div>

                      <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12 }}>
                        <VehicleBadge reg={n.vehicle?.registration_number} model={n.vehicle?.brand_model} />
                        <span><strong>{n.driver?.name || "Driver"}</strong> · {fmtPhone(n.driver?.phone_number)}</span>
                      </div>

                      {n.at_risk && (
                        <div
                          style={{
                            marginTop: 8,
                            color: "var(--bad)",
                            background: "var(--bad-50, rgba(217, 54, 62, 0.08))",
                            padding: "6px 10px",
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 700,
                            display: "inline-block",
                          }}
                        >
                          ⚠️ {n.risk_alert}
                        </div>
                      )}
                    </div>

                    <div style={{ textAlign: "right" }}>
                      <span className="etms-badge etms-badge--brand" style={{ fontWeight: 700 }}>
                        {n.female_count} Female Passenger(s)
                      </span>
                    </div>
                  </div>

                  {/* Passengers Roster Timeline */}
                  <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
                    <div className="sub" style={{ fontSize: 11, textTransform: "uppercase", fontWeight: 700, marginBottom: 6 }}>
                      Passenger Sequence:
                    </div>
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                      {(n.passengers || []).map((p, pIdx) => (
                        <div
                          key={pIdx}
                          style={{
                            background: "var(--surface-2)",
                            border: "1px solid var(--line)",
                            borderRadius: 6,
                            padding: "4px 8px",
                            fontSize: 11,
                          }}
                        >
                          <strong>{p.name}</strong>{" "}
                          {p.gender === "F" && (
                            <span style={{ color: "var(--brand)", fontWeight: 700 }}>[F]</span>
                          )}
                          {p.is_first && <span style={{ color: "var(--text-3)", marginLeft: 4 }}>(First)</span>}
                          {p.is_last && <span style={{ color: "var(--text-3)", marginLeft: 4 }}>(Last)</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: LICENSED SECURITY ESCORTS REGISTRY */}
      {activeTab === "escorts" && (
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>Security Escort Guard Registry</h3>
              <div className="sub" style={{ fontSize: 11 }}>
                Roster of trained security guards deputed for night women-safety compliance
              </div>
            </div>
            <button
              className="btn small"
              style={{ background: "var(--brand)", color: "var(--surface)", fontWeight: 700 }}
              onClick={() => setAddEscortModal(true)}
            >
              + Add Security Guard
            </button>
          </div>

          {!escorts.length ? (
            <div className="empty" style={{ padding: "30px 0" }}>
              No security guards registered. Click "+ Add Security Guard" to add trained personnel.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Guard Name</th>
                    <th>Phone Number</th>
                    <th>Gender</th>
                    <th>Security Agency</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {escorts.map((esc) => (
                    <tr key={esc.id}>
                      <td>#{esc.id}</td>
                      <td><strong>{esc.name}</strong></td>
                      <td>� {esc.phone || "-"}</td>
                      <td><span className="pill muted">{esc.gender === "F" ? "Female Guard" : "Male Guard"}</span></td>
                      <td>{esc.vendor_id ? `Agency #${esc.vendor_id}` : "Pulpit Security Services"}</td>
                      <td><span className="pill ok">Active on Roster</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: RESOLVE INCIDENT */}
      {resolveModalEv && (
        <Modal
          title={isFalseAlarm ? `Mark False Alarm: Incident #${resolveModalEv.id}` : `Resolve Emergency SOS #${resolveModalEv.id}`}
          onClose={() => setResolveModalEv(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setResolveModalEv(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                style={{ background: isFalseAlarm ? "var(--ink)" : "var(--ok)", color: "var(--surface)", fontWeight: 700 }}
                onClick={handleResolve}
              >
                {isFalseAlarm ? "Confirm False Alarm" : "Close & Mark Resolved"}
              </button>
            </>
          }
        >
          <div className="field-block">
            <label>Incident Resolution Notes &amp; Actions Taken</label>
            <textarea
              className="input"
              rows={4}
              value={resolveNote}
              onChange={(e) => setResolveNote(e.target.value)}
              placeholder="Detail conversation with passenger, driver, and safety verification..."
            />
          </div>
          <div className="sub" style={{ fontSize: 11 }}>
            This note will be recorded permanently in the corporate safety compliance audit trail.
          </div>
        </Modal>
      )}

      {/* MODAL 2: ADD SECURITY ESCORT GUARD */}
      {addEscortModal && (
        <Modal
          title="Register Security Escort Guard"
          onClose={() => setAddEscortModal(false)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setAddEscortModal(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                style={{ background: "var(--brand)", color: "var(--surface)", fontWeight: 700 }}
                onClick={handleAddEscort}
              >
                Save Escort Guard
              </button>
            </>
          }
        >
          <form onSubmit={handleAddEscort}>
            <div className="field-block">
              <label>Guard Full Name *</label>
              <input
                type="text"
                className="etms-input"
                required
                value={escortForm.name}
                onChange={(e) => setEscortForm({ ...escortForm, name: e.target.value })}
                placeholder="e.g. Vikram Singh"
              />
            </div>

            <div className="field-block">
              <label>Contact Phone Number *</label>
              <input
                type="text"
                className="etms-input"
                required
                value={escortForm.phone}
                onChange={(e) => setEscortForm({ ...escortForm, phone: e.target.value })}
                placeholder="e.g. 9825012345"
              />
            </div>

            <div className="field-block">
              <label>Gender</label>
              <select
                className="etms-select"
                value={escortForm.gender}
                onChange={(e) => setEscortForm({ ...escortForm, gender: e.target.value })}
              >
                <option value="M">Male Guard</option>
                <option value="F">Female Guard</option>
              </select>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
