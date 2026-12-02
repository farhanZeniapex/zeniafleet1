import React, { useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import "./etms.css";

export default function EtmsEscortDesk() {
  const [activeTab, setActiveTab] = useState("trips"); // 'trips' | 'guards' | 'signoffs'
  const [assignModalTrip, setAssignModalTrip] = useState(null);
  const [selectedEscortId, setSelectedEscortId] = useState("");
  const [addGuardModalOpen, setAddGuardModalOpen] = useState(false);
  const [newGuard, setNewGuard] = useState({ name: "", phone: "", gender: "M", agency: "SIS Security Services" });
  const [signOffStop, setSignOffStop] = useState(null);
  const [signOffNote, setSignOffNote] = useState("Doorstep arrival verified. Passenger entered residential premises safely.");
  const [guardName, setGuardName] = useState("Vikram Singh (SIS Security)");
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [tripSearch, setTripSearch] = useState("");
  const [tripFilter, setTripFilter] = useState("all");
  const [tripPage, setTripPage] = useState(1);

  // Fetch escort desk data
  const deskQ = useAsync(() => api("/etms/escorts/desk"), []);
  const data = deskQ.data || {};
  const escorts = data.escorts || [];
  const nightTrips = data.night_trips || [];
  const metrics = data.metrics || {
    total_escorts: 0,
    active_escorts: 0,
    night_trips_count: 0,
    guarded_trips_count: 0,
    non_compliant_count: 0,
  };

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 4500);
  };

  // Assign Escort to Trip
  const handleAssignEscort = async () => {
    if (!assignModalTrip) return;
    setBusy(true);
    try {
      await api("/etms/escorts/assign", {
        method: "POST",
        body: { trip_id: assignModalTrip.id, escort_id: selectedEscortId ? Number(selectedEscortId) : null },
      });
      setAssignModalTrip(null);
      showToast("�️ Security Escort successfully assigned to nocturnal trip!");
      deskQ.reload();
    } catch (e) {
      alert(e.message || "Failed to assign escort");
    } finally {
      setBusy(false);
    }
  };

  // Add New Escort Guard
  const handleAddGuard = async (e) => {
    e.preventDefault();
    if (!newGuard.name) return;
    setBusy(true);
    try {
      await api("/etms/escorts", {
        method: "POST",
        body: {
          name: `${newGuard.name} (${newGuard.agency})`,
          phone: newGuard.phone,
          gender: newGuard.gender,
        },
      });
      setAddGuardModalOpen(false);
      setNewGuard({ name: "", phone: "", gender: "M", agency: "SIS Security Services" });
      showToast("✅ Security Guard registered into ETMS roster!");
      deskQ.reload();
    } catch (err) {
      alert(err.message || "Failed to register guard");
    } finally {
      setBusy(false);
    }
  };

  // Safe Drop Sign-Off
  const handleSafeDropSignOff = async () => {
    if (!signOffStop) return;
    setBusy(true);
    try {
      await api("/etms/escorts/sign-off", {
        method: "POST",
        body: {
          trip_id: signOffStop.trip_id,
          stop_id: signOffStop.id,
          guard_name: guardName,
          notes: signOffNote,
        },
      });
      setSignOffStop(null);
      showToast("✅ Digital Safe-Drop Sign-off recorded with tamper-proof audit trail!");
      deskQ.reload();
    } catch (e) {
      alert(e.message || "Failed to sign-off safe drop");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: "100%", paddingBottom: 40 }}>
      {/* Top Header */}
      <div className="etms-header">
        <div>
          <h1>
            Security Escort Guard Desk &amp; Safe Drop Verification
            <span className="etms-badge etms-badge--brand" style={{ textTransform: "uppercase" }}>
              WOMEN-SAFETY SHIELD
            </span>
          </h1>
          <div className="sub">
            Nocturnal Fleet Compliance · Guard Check-in &amp; Roster · Doorstep Safe Drop Digital Sign-Off
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            className="etms-btn etms-btn--primary"
            onClick={() => setAddGuardModalOpen(true)}
          >
            <span>➕</span> Register Security Guard
          </button>
          <button
            className="etms-btn etms-btn--ghost"
            onClick={() => deskQ.reload()}
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Toast Alert */}
      {toastMsg && (
        <div className="etms-banner etms-banner--ok" style={{ marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>{toastMsg}</div>
          <button className="etms-btn etms-btn--ghost" style={{ height: 26, padding: "0 8px" }} onClick={() => setToastMsg("")}>✕</button>
        </div>
      )}

      {/* KPI Cards Row */}
      <div className="etms-kpi-grid" style={{ marginBottom: 20 }}>
        {/* Total Escorts */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--brand" />
            Registered Guards
          </div>
          <div className="etms-kpi__val">{metrics.total_escorts}</div>
          <div className="etms-kpi__sub">
            {metrics.active_escorts} Guards Active &amp; Licensed
          </div>
        </div>

        {/* Night Trips */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--warn" />
            Nocturnal Trips (Night)
          </div>
          <div className="etms-kpi__val">{metrics.night_trips_count}</div>
          <div className="etms-kpi__sub">Shifts: 20:00 - 06:00 hrs</div>
        </div>

        {/* Guarded Trips */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--ok" />
            Guarded &amp; Protected
          </div>
          <div className="etms-kpi__val">{metrics.guarded_trips_count}</div>
          <div className="etms-kpi__sub">
            Escort Onboard Verified
          </div>
        </div>

        {/* Compliance Risk Gate */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className={`etms-kpi__dot ${metrics.non_compliant_count > 0 ? "etms-dot--bad" : "etms-dot--ok"}`} />
            Safety Compliance Gate
          </div>
          <div className="etms-kpi__val" style={{ fontSize: 18, paddingTop: 4 }}>
            {metrics.non_compliant_count === 0 ? "100% COMPLIANT" : `${metrics.non_compliant_count} AT RISK`}
          </div>
          <div className="etms-kpi__sub">
            {metrics.non_compliant_count === 0 ? "Zero unattended female drops" : "Escort required immediately!"}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="etms-tabs" style={{ marginBottom: 18 }}>
        <button
          onClick={() => setActiveTab("trips")}
          className={`etms-tab ${activeTab === "trips" ? "active" : ""}`}
        >
          � Nocturnal Trips &amp; Guard Allocation ({nightTrips.length})
        </button>

        <button
          onClick={() => setActiveTab("guards")}
          className={`etms-tab ${activeTab === "guards" ? "active" : ""}`}
        >
          � Security Guards Master ({escorts.length})
        </button>
      </div>

      {/* Tab 1: Nocturnal Trips & Guard Allocation */}
      {activeTab === "trips" && (
        <div style={{ background: "var(--surface)", borderRadius: 12, border: "1px solid var(--line)", overflow: "hidden" }}>
          <div style={{ padding: "14px 18px", background: "var(--surface-2)", borderBottom: "1px solid var(--line)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: "var(--text-1)" }}>
              Nocturnal Commute Runs Requiring Escort Verification
            </span>
            <span style={{ fontSize: 12, color: "var(--text-3)" }}>
              Benchmark: MoveInSync Women-Safety Escort Protocol
            </span>
          </div>

          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
            <thead>
              <tr style={{ background: "var(--surface-2)", color: "#475569", fontWeight: 700, borderBottom: "1px solid var(--line)" }}>
                <th style={{ padding: "10px 14px" }}>Trip / Run</th>
                <th style={{ padding: "10px 14px" }}>Shift & Direction</th>
                <th style={{ padding: "10px 14px" }}>Driver & Vehicle</th>
                <th style={{ padding: "10px 14px" }}>Female Passengers</th>
                <th style={{ padding: "10px 14px" }}>Assigned Security Escort</th>
                <th style={{ padding: "10px 14px" }}>Safety Compliance</th>
                <th style={{ padding: "10px 14px", textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {nightTrips.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: 30, color: "var(--text-3)" }}>
                    No nocturnal trips scheduled right now.
                  </td>
                </tr>
              ) : (() => {
                const filteredTrips = nightTrips.filter((t) => {
                  if (tripFilter === "needs_guard" && t.escort_id) return false;
                  if (tripFilter === "guarded" && !t.escort_id) return false;
                  if (tripSearch.trim()) {
                    const q = tripSearch.toLowerCase();
                    if (!`trip #${t.id} ${t.route_name || ""}`.toLowerCase().includes(q)) return false;
                  }
                  return true;
                });
                const pageSize = 10;
                const totalPages = Math.max(1, Math.ceil(filteredTrips.length / pageSize));
                const safePage = Math.min(tripPage, totalPages);
                const pageTrips = filteredTrips.slice((safePage - 1) * pageSize, safePage * pageSize);
                return pageTrips.map((t) => (
                  <tr key={t.id} style={{ borderBottom: "1px solid var(--surface-2)" }}>
                    {/* Trip / Run */}
                    <td style={{ padding: "12px 14px" }}>
                      <div style={{ fontWeight: 800, color: "var(--text-1)" }}>Trip #{t.id}</div>
                      <div style={{ fontSize: 11, color: "var(--text-3)" }}>{t.slip_code || "Slip PND"} · {t.ride_date}</div>
                    </td>

                    {/* Shift & Direction */}
                    <td style={{ padding: "12px 14px" }}>
                      <div style={{ fontWeight: 700, color: "var(--text-1)" }}>
                        {t.shift?.code || "NIGHT"} ({t.direction === "login" ? "Pick-up" : "Drop"})
                      </div>
                      <div style={{ fontSize: 11, color: "#86198f", fontWeight: 600 }}>
                        � {t.shift?.name || "Nocturnal Shift"}
                      </div>
                    </td>

                    {/* Driver & Vehicle */}
                    <td style={{ padding: "12px 14px" }}>
                      <div style={{ fontWeight: 700, color: "var(--text-1)" }}>{t.driver?.name || "Unassigned"}</div>
                      <div style={{ fontSize: 11, color: "var(--text-3)" }}>
                        {t.vehicle?.registration_number || "No Cab"} ({t.vehicle?.brand_model || "Sedan"})
                      </div>
                    </td>

                    {/* Female Passengers */}
                    <td style={{ padding: "12px 14px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontWeight: 800, color: t.female_count > 0 ? "#c026d3" : "var(--text-3)" }}>
                          � {t.female_count} Female{t.female_count === 1 ? "" : "s"}
                        </span>
                      </div>
                      {t.female_first_or_last && (
                        <div style={{ fontSize: 10, background: "#fdf2f8", color: "#be185d", padding: "2px 6px", borderRadius: 4, marginTop: 4, fontWeight: 700, display: "inline-block" }}>
                          ⚠️ First Pick / Last Drop
                        </div>
                      )}
                    </td>

                    {/* Assigned Escort */}
                    <td style={{ padding: "12px 14px" }}>
                      {t.escort ? (
                        <div>
                          <div style={{ fontWeight: 700, color: "var(--ok)", display: "flex", alignItems: "center", gap: 4 }}>
                            <span>�️</span>
                            <span>{t.escort.name}</span>
                          </div>
                          <div style={{ fontSize: 11, color: "var(--text-3)" }}>Mobile: {t.escort.phone || "On File"}</div>
                        </div>
                      ) : (
                        <span style={{ color: "var(--bad)", fontWeight: 700, fontSize: 12 }}>
                          ❌ No Escort Guard
                        </span>
                      )}
                    </td>

                    {/* Safety Compliance */}
                    <td style={{ padding: "12px 14px" }}>
                      <span style={{
                        padding: "3px 8px",
                        borderRadius: 12,
                        fontSize: 11,
                        fontWeight: 800,
                        background: t.is_compliant ? "var(--ok-50, rgba(30, 142, 90, 0.08))" : "var(--bad-50, rgba(217, 54, 62, 0.08))",
                        color: t.is_compliant ? "var(--ok)" : "var(--bad)",
                      }}>
                        {t.is_compliant ? "✓ COMPLIANT" : "⚠️ ESCORT REQUIRED"}
                      </span>
                    </td>

                    {/* Actions */}
                    <td style={{ padding: "12px 14px", textAlign: "right" }}>
                      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                        <button
                          className="btn"
                          style={{
                            background: t.escort ? "var(--surface-2)" : "#86198f",
                            color: t.escort ? "var(--text-1)" : "var(--surface)",
                            fontSize: 12,
                            fontWeight: 700,
                            padding: "4px 10px",
                          }}
                          onClick={() => {
                            setAssignModalTrip(t);
                            setSelectedEscortId(t.escort_id ? String(t.escort_id) : (escorts[0]?.id ? String(escorts[0].id) : ""));
                          }}
                        >
                          {t.escort ? "Change Guard" : "�️ Assign Guard"}
                        </button>

                        {/* Sign-off button if stops available */}
                        {t.stops && t.stops.length > 0 && (
                          <button
                            className="btn"
                            style={{ background: "var(--ok)", color: "var(--surface)", fontSize: 12, fontWeight: 700, padding: "4px 10px" }}
                            onClick={() => {
                              const femaleStop = t.stops.find((s) => s.gender === "F") || t.stops[t.stops.length - 1];
                              setSignOffStop({ ...femaleStop, trip_id: t.id });
                            }}
                          >
                            ✍️ Sign-Off Drop
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ));
              })()}
            </tbody>
          </table>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", borderTop: "1px solid var(--line, #E2E8F0)", fontSize: 12 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                type="text"
                placeholder="Search Trip # or route..."
                value={tripSearch}
                onChange={(e) => { setTripSearch(e.target.value); setTripPage(1); }}
                style={{ height: 28, padding: "0 8px", borderRadius: 6, border: "1px solid var(--line, #E2E8F0)", fontSize: 11.5 }}
              />
              {[
                { id: "all", label: "All" },
                { id: "needs_guard", label: "No Guard" },
                { id: "guarded", label: "Guarded" },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => { setTripFilter(f.id); setTripPage(1); }}
                  className={`etms-btn ${tripFilter === f.id ? "etms-btn--primary" : "etms-btn--ghost"}`}
                  style={{ height: 26, padding: "0 10px", fontSize: 11 }}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <button
                type="button"
                disabled={tripPage <= 1}
                onClick={() => setTripPage((p) => Math.max(1, p - 1))}
                className="etms-btn etms-btn--ghost"
                style={{ height: 26, padding: "0 10px", fontSize: 11 }}
              >
                Prev
              </button>
              <span style={{ fontWeight: 700, fontSize: 11.5 }}>
                Page {tripPage} of {Math.max(1, Math.ceil(nightTrips.length / 10))}
              </span>
              <button
                type="button"
                disabled={tripPage >= Math.ceil(nightTrips.length / 10)}
                onClick={() => setTripPage((p) => p + 1)}
                className="etms-btn etms-btn--ghost"
                style={{ height: 26, padding: "0 10px", fontSize: 11 }}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Security Guards Master */}
      {activeTab === "guards" && (
        <div style={{ background: "var(--surface)", borderRadius: 12, border: "1px solid var(--line)", overflow: "hidden" }}>
          <div style={{ padding: "14px 18px", background: "var(--surface-2)", borderBottom: "1px solid var(--line)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: "var(--text-1)" }}>
              Registered Security Escorts & Marshals
            </span>
            <button
              className="btn"
              style={{ background: "var(--text-1)", color: "var(--surface)", fontWeight: 700, fontSize: 12, padding: "6px 12px" }}
              onClick={() => setAddGuardModalOpen(true)}
            >
              ➕ Add New Guard
            </button>
          </div>

          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
            <thead>
              <tr style={{ background: "var(--surface-2)", color: "#475569", fontWeight: 700, borderBottom: "1px solid var(--line)" }}>
                <th style={{ padding: "10px 14px" }}>Guard Name & Agency</th>
                <th style={{ padding: "10px 14px" }}>Gender</th>
                <th style={{ padding: "10px 14px" }}>Contact Phone</th>
                <th style={{ padding: "10px 14px" }}>License / Status</th>
                <th style={{ padding: "10px 14px" }}>Registered Date</th>
              </tr>
            </thead>
            <tbody>
              {escorts.map((esc) => (
                <tr key={esc.id} style={{ borderBottom: "1px solid var(--surface-2)" }}>
                  <td style={{ padding: "12px 14px" }}>
                    <div style={{ fontWeight: 800, color: "var(--text-1)", display: "flex", alignItems: "center", gap: 6 }}>
                      <span>�️</span>
                      <span>{esc.name}</span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-3)" }}>Guard ID: SEC-{esc.id}-NOC</div>
                  </td>
                  <td style={{ padding: "12px 14px" }}>
                    <span style={{ fontWeight: 600 }}>{esc.gender === "F" ? "� Female Guard" : "� Male Guard"}</span>
                  </td>
                  <td style={{ padding: "12px 14px", fontWeight: 600 }}>
                    {esc.phone || "9825099887"}
                  </td>
                  <td style={{ padding: "12px 14px" }}>
                    <span style={{
                      padding: "2px 8px",
                      borderRadius: 10,
                      fontSize: 11,
                      fontWeight: 700,
                      background: esc.status === "active" ? "var(--ok-50, rgba(30, 142, 90, 0.08))" : "var(--bad-50, rgba(217, 54, 62, 0.08))",
                      color: esc.status === "active" ? "var(--ok)" : "var(--bad)",
                    }}>
                      {esc.status === "active" ? "Active / Licensed" : "Inactive"}
                    </span>
                  </td>
                  <td style={{ padding: "12px 14px", color: "var(--text-3)" }}>
                    {new Date(esc.created_at).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Assign Guard Modal */}
      {assignModalTrip && (
        <Modal
          title={`�️ Assign Security Escort to Trip #${assignModalTrip.id}`}
          onClose={() => setAssignModalTrip(null)}
          actions={
            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn" onClick={() => setAssignModalTrip(null)}>Cancel</button>
              <button
                className="btn"
                style={{ background: "#86198f", color: "var(--surface)", fontWeight: 800 }}
                onClick={handleAssignEscort}
                disabled={busy}
              >
                {busy ? "Assigning…" : "Confirm Guard Assignment"}
              </button>
            </div>
          }
        >
          <div style={{ padding: "10px 0" }}>
            <div style={{ fontSize: 13, color: "#475569", marginBottom: 12 }}>
              Select an authorized, licensed security guard from the roster to accompany this nocturnal commute:
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 6 }}>
                Security Guard:
              </label>
              <select
                value={selectedEscortId}
                onChange={(e) => setSelectedEscortId(e.target.value)}
                style={{
                  width: "100%",
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid var(--line)",
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                <option value="">-- None (Unassigned) --</option>
                {escorts.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} ({e.gender === "F" ? "Female" : "Male"} · {e.phone || "No phone"})
                  </option>
                ))}
              </select>
            </div>

            <div style={{ background: "#fdf4ff", border: "1px solid #f0abfc", padding: "10px 14px", borderRadius: 8, fontSize: 12, color: "#86198f" }}>
              <strong>Compliance Guarantee:</strong>
              <div style={{ marginTop: 4 }}>
                Assigning this licensed escort satisfies Government BPO & IT nocturnal women-safety labor compliance.
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Add Guard Modal */}
      {addGuardModalOpen && (
        <Modal
          title="➕ Register New Security Escort Guard"
          onClose={() => setAddGuardModalOpen(false)}
          actions={
            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn" onClick={() => setAddGuardModalOpen(false)}>Cancel</button>
              <button
                className="btn"
                style={{ background: "var(--text-1)", color: "var(--surface)", fontWeight: 800 }}
                onClick={handleAddGuard}
                disabled={busy || !newGuard.name}
              >
                {busy ? "Registering…" : "Save Guard"}
              </button>
            </div>
          }
        >
          <form onSubmit={handleAddGuard} style={{ padding: "10px 0" }}>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 4 }}>
                Guard Full Name:
              </label>
              <input
                type="text"
                required
                value={newGuard.name}
                onChange={(e) => setNewGuard({ ...newGuard, name: e.target.value })}
                placeholder="e.g. Vikram Singh"
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 13, boxSizing: "border-box" }}
              />
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 4 }}>
                Security Agency / Provider:
              </label>
              <input
                type="text"
                required
                value={newGuard.agency}
                onChange={(e) => setNewGuard({ ...newGuard, agency: e.target.value })}
                placeholder="e.g. SIS Security Services Pvt Ltd"
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 13, boxSizing: "border-box" }}
              />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 4 }}>
                  Mobile Phone:
                </label>
                <input
                  type="tel"
                  value={newGuard.phone}
                  onChange={(e) => setNewGuard({ ...newGuard, phone: e.target.value })}
                  placeholder="9825099887"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 4 }}>
                  Gender:
                </label>
                <select
                  value={newGuard.gender}
                  onChange={(e) => setNewGuard({ ...newGuard, gender: e.target.value })}
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 13 }}
                >
                  <option value="M">Male Guard</option>
                  <option value="F">Female Guard (Special Shift)</option>
                </select>
              </div>
            </div>
          </form>
        </Modal>
      )}

      {/* Safe Drop Sign-Off Modal */}
      {signOffStop && (
        <Modal
          title="✍️ Digital Doorstep Safe-Drop Sign-Off"
          onClose={() => setSignOffStop(null)}
          actions={
            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn" onClick={() => setSignOffStop(null)}>Cancel</button>
              <button
                className="btn"
                style={{ background: "var(--ok)", color: "var(--surface)", fontWeight: 800 }}
                onClick={handleSafeDropSignOff}
                disabled={busy}
              >
                {busy ? "Signing off…" : "Submit Official Safe-Drop Sign-Off"}
              </button>
            </div>
          }
        >
          <div style={{ padding: "10px 0" }}>
            <div style={{ fontSize: 13, color: "#475569", marginBottom: 12 }}>
              Confirm that passenger <strong>{signOffStop.employee_name}</strong> has been safely accompanied to her doorstep:
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 4 }}>
                Verifying Security Escort Name:
              </label>
              <input
                type="text"
                value={guardName}
                onChange={(e) => setGuardName(e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 13, boxSizing: "border-box" }}
              />
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 4 }}>
                Verification Observations & Remarks:
              </label>
              <textarea
                value={signOffNote}
                onChange={(e) => setSignOffNote(e.target.value)}
                rows={3}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 13, boxSizing: "border-box" }}
              />
            </div>

            <div style={{ background: "var(--ok-50, rgba(30, 142, 90, 0.08))", border: "1px solid var(--ok-50, rgba(30, 142, 90, 0.15))", padding: "10px 14px", borderRadius: 8, fontSize: 12, color: "#065f46" }}>
              ✓ Timestamp and GPS breadcrumbs are digitally sealed into the ETMS audit log upon submission.
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
