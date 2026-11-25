import React, { useState, useEffect } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { SvgCar, SvgUser, SvgPin, SvgShield, SvgPhone, SvgSos, SvgWarning, SvgCheck, SvgCross, SvgBolt, SvgRadar } from "./components/DispatcherIcons.jsx";
import EtmsEmployeeLeafletMap from "./EtmsEmployeeLeafletMap.jsx";
import "./etms.css";

const fmtTimeShort = (t) => (t ? new Date(t).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true }) : "-");

export default function EtmsEmployeeTracking() {
  const [selectedTripId, setSelectedTripId] = useState(null);
  const [selectedEmpId, setSelectedEmpId] = useState("all");
  const [isPhoneFrame, setIsPhoneFrame] = useState(true);
  const [sosModalOpen, setSosModalOpen] = useState(false);
  const [safeDropModalOpen, setSafeDropModalOpen] = useState(false);
  const [fullMapOpen, setFullMapOpen] = useState(false);
  const [rating, setRating] = useState(5);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [clock, setClock] = useState(new Date());

  // Live clock
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Escape key closes full screen map modal
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") setFullMapOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Fetch commute data
  const commuteQ = useAsync(
    () => api(`/etms/commute/my-ride?employee_id=${selectedEmpId || "all"}${selectedTripId ? `&trip_id=${selectedTripId}` : ""}`),
    [selectedEmpId, selectedTripId]
  );

  const data = commuteQ.data || {};
  const isAll = selectedEmpId === "all" || data.is_all_view;
  const corridors = data.corridors || [];
  const employee = data.employee || {};
  const trip = data.trip || {};
  const stop = data.stop || {};
  const driver = trip.driver || {};
  const vehicle = trip.vehicle || {};
  const escort = trip.escort || null;
  const coPassengers = data.co_passengers || [];
  const driverGps = data.driver_gps || {};
  const allEmployees = data.all_employees || [];
  const tripStops = data.trip_stops || [];
  const breakdown = data.breakdown_info || trip.breakdown_info || null;
  const isBreakdown = trip.status === "breakdown_halted" || trip.status === "rescue_dispatched";

  // Auto-sync selectedTripId with returned trip
  useEffect(() => {
    if (!selectedTripId && trip?.id) {
      setSelectedTripId(trip.id);
    }
  }, [trip?.id, selectedTripId]);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 4500);
  };

  // Safe drop confirmation
  const handleConfirmSafeDrop = async () => {
    if (!stop.id) return;
    setBusy(true);
    try {
      await api("/etms/commute/safe-drop-confirm", {
        method: "POST",
        body: { stop_id: stop.id, rating, feedback },
      });
      setSafeDropModalOpen(false);
      showToast("Safe drop confirmed. Management & Family Guardian notified.");
      commuteQ.reload();
    } catch (e) {
      alert(e.message || "Could not confirm safe drop");
    } finally {
      setBusy(false);
    }
  };

  // Emergency SOS
  const handleTriggerSos = async () => {
    setBusy(true);
    try {
      await api("/etms/sos", {
        method: "POST",
        body: {
          trip_id: trip.id,
          employee_id: employee.id,
          kind: "employee",
          lat: driverGps.lat,
          lng: driverGps.lng,
          note: `Panic alert pressed by ${employee.name} from Passenger Commute App`,
        },
      });
      setSosModalOpen(false);
      showToast("EMERGENCY SOS BROADCAST: Control Tower NOC, Police Escort & Family Guardian Alerted!");
      commuteQ.reload();
    } catch (e) {
      alert(e.message || "Failed to trigger SOS");
    } finally {
      setBusy(false);
    }
  };

  // Status mapping
  const isBoarded = stop.boarding_status === "boarded";
  const isDropped = stop.boarding_status === "dropped";
  const isNoShow = stop.boarding_status === "no_show";
  const isMidRouteDrop = isDropped && Boolean(stop.is_mid_route || (stop.no_show_reason && String(stop.no_show_reason).toLowerCase().includes("mid-route")));
  const isStranded = stop.boarding_status === "stranded" || stop.boarding_status === "stranded_en_route";
  const isReliefAwaited = stop.boarding_status === "relief_awaited" || stop.boarding_status === "cab_failed";
  const isRescued = stop.boarding_status === "transferred_to_rescue";

  return (
    <div style={{ minHeight: "100%", paddingBottom: 40 }}>
      {/* Top Header & Simulation Controls */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 12 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>Employee Commute &amp; Live Cab Tracking</h1>
            <span className="etms-badge etms-badge--ok" style={{ textTransform: "uppercase" }}>
              PASSENGER PWA
            </span>
          </div>
          <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
            Real-time GPS cab radar · 4-Digit Boarding OTP · Nocturnal Safety Shield · Emergency SOS
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {/* Corridor / Trip Switcher Bar */}
          {corridors.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)" }}>Corridor:</span>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                {corridors.map((c) => {
                  const isSel = (trip?.id === c.id) || (selectedTripId === c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedTripId(c.id);
                        setSelectedEmpId("all");
                      }}
                      style={{
                        background: isSel ? "var(--brand, #0284c7)" : "var(--surface-2)",
                        color: isSel ? "#ffffff" : "var(--text-1)",
                        border: isSel ? "1px solid var(--brand, #0284c7)" : "1px solid var(--line)",
                        borderRadius: 6,
                        padding: "5px 10px",
                        fontSize: 11,
                        fontWeight: isSel ? 800 : 600,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        boxShadow: isSel ? "0 1px 3px rgba(2,132,199,0.25)" : "none",
                      }}
                    >
                      <SvgCar size={12} color={isSel ? "#ffffff" : "var(--brand)"} />
                      <span>Trip #{c.id}</span>
                      <span style={{ opacity: isSel ? 0.9 : 0.7, fontSize: 10 }}>
                        ({c.seats_filled || 5} Pax · {c.distance_km ? `${Number(c.distance_km).toFixed(0)}km` : "Direct"})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Employee Switcher */}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)" }}>Passenger:</span>
            <select
              className="etms-select"
              style={{ width: "auto", fontWeight: 700 }}
              value={selectedEmpId || "all"}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedEmpId(val);
                if (val !== "all") {
                  const emp = allEmployees.find((x) => String(x.id) === val);
                  if (emp?.assigned_trip_id) {
                    setSelectedTripId(emp.assigned_trip_id);
                  }
                }
              }}
            >
              <option value="all">
                All Passengers · Combined Route ({tripStops.length || 5} Stops)
              </option>
              {allEmployees.map((e) => {
                const isInCurrentTrip = trip?.id && e.assigned_trip_id === trip.id;
                return (
                  <option key={e.id} value={String(e.id)}>
                    {e.assigned_trip_id ? `[Trip #${e.assigned_trip_id}] ` : ""}{e.name} ({e.gender === "F" ? "Female" : "Male"} · {e.department || "Staff"}){isInCurrentTrip ? " (In Cab)" : ""}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Toggle Phone frame */}
          <button
            className="etms-btn etms-btn--ghost"
            onClick={() => setIsPhoneFrame(!isPhoneFrame)}
          >
            {isPhoneFrame ? "Split View" : "Full Screen View"}
          </button>
        </div>
      </div>

      {/* Toast Alert */}
      {toastMsg && (
        <div className="etms-banner etms-banner--bad" style={{ marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>{toastMsg}</div>
          <button className="etms-btn etms-btn--ghost" style={{ height: 26, padding: "0 8px" }} onClick={() => setToastMsg("")}>✕</button>
        </div>
      )}

      {/* ===================== 2-COLUMN DESKTOP + MOBILE SIMULATOR GRID ===================== */}
      <div style={{ display: "grid", gridTemplateColumns: isPhoneFrame ? "1fr 400px" : "1fr", gap: 20, alignItems: "start" }}>
        {/* Left Column: Live Commute & Safety Overview (Desktop View) */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Card 1: Passenger Commute Manifest */}
          <div className="etms-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                  {isAll ? "Combined Corridor Manifest" : "Commute Manifest"}
                </div>
                <h2 style={{ margin: "2px 0 0", fontSize: 16, fontWeight: 800, color: "var(--text-1)" }}>
                  {isAll
                    ? `Combined Route · ${trip.slip_code || "Active Corridor"} (${tripStops.length || 4} Passengers)`
                    : employee.name ? `${employee.name} · ${employee.department || "Staff"} (${employee.emp_code || ""})` : "No Active Passenger Selected"}
                </h2>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {!isAll && (
                  <button
                    className="etms-btn etms-btn--ghost"
                    style={{ height: 26, fontSize: 11, padding: "0 8px" }}
                    onClick={() => setSelectedEmpId("all")}
                  >
                    All Passengers Route
                  </button>
                )}
                <span className={`etms-badge ${isAll ? "etms-badge--brand" : isBreakdown ? "etms-badge--warn" : isStranded ? "etms-badge--bad" : isReliefAwaited ? "etms-badge--warn" : isRescued ? "etms-badge--ok" : isNoShow ? "etms-badge--bad" : isMidRouteDrop ? "etms-badge--warn" : isDropped ? "etms-badge--ok" : isBoarded ? "etms-badge--brand" : trip.status === "arriving" ? "etms-badge--warn" : trip.id ? "etms-badge--brand" : "etms-badge--ghost"}`}>
                  {isAll ? "ALL PASSENGERS ROUTE" : isBreakdown ? (trip.status === "rescue_dispatched" ? "Rescue Cab En-Route" : "Breakdown Halted") : isStranded ? "Stranded En-Route" : isReliefAwaited ? "Relief Awaited" : isRescued ? "Transferred to Rescue" : isNoShow ? "No-Show Recorded" : isMidRouteDrop ? "Deboarded Mid-Route" : isDropped ? "Safe Dropped" : isBoarded ? "In Transit" : trip.status === "arriving" ? "Cab Arrived" : trip.id ? "Cab En-Route" : "Not Dispatched"}
                </span>
              </div>
            </div>

            {isAll ? (
              /* All Passengers Sequence Manifest Table */
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-2)", marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
                  <span>Corridor Passenger Stops Sequence:</span>
                  <span style={{ fontSize: 11, color: "var(--text-3)" }}>Click 'Focus' or map pin to inspect single passenger</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {tripStops.map((s, idx) => {
                    const isMid = s.is_mid_route || (s.boarding_status === "dropped" && s.no_show_reason?.toLowerCase().includes("mid-route"));
                    const isBoarded = s.boarding_status === "boarded";
                    const isDropped = s.boarding_status === "dropped";
                    const isNoShow = s.boarding_status === "no_show";

                    return (
                      <div
                        key={s.id || idx}
                        style={{
                          background: isMid
                            ? "rgba(245, 158, 11, 0.08)"
                            : isNoShow
                            ? "rgba(239, 68, 68, 0.08)"
                            : isBoarded
                            ? "rgba(16, 185, 129, 0.08)"
                            : "var(--surface-2)",
                          border: `1px solid ${
                            isMid ? "#f59e0b" : isNoShow ? "#ef4444" : isBoarded ? "#10b981" : "var(--line)"
                          }`,
                          borderRadius: 8,
                          padding: "10px 14px",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 12,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              width: 28,
                              height: 28,
                              borderRadius: "50%",
                              background: isMid ? "#f59e0b" : isNoShow ? "#ef4444" : isBoarded ? "#10b981" : "#2563eb",
                              color: "#fff",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontWeight: 800,
                              fontSize: 11,
                              flexShrink: 0,
                            }}
                          >
                            {isMid ? "!" : isNoShow ? "✕" : isBoarded ? "✓" : `#${s.seq || idx + 1}`}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                              <span style={{ fontWeight: 800, fontSize: 13, color: "var(--text-1)" }}>
                                {s.passenger_name}
                              </span>
                              <span style={{ fontSize: 11, color: "var(--text-3)" }}>
                                ({s.department || "Staff"})
                              </span>
                              {s.otp_code && (
                                <span style={{ fontSize: 10, background: "var(--surface)", border: "1px solid var(--line)", padding: "1px 6px", borderRadius: 4, fontFamily: "monospace", fontWeight: 700 }}>
                                  OTP: {s.otp_code}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 2, display: "flex", alignItems: "center", gap: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              <SvgPin size={11} color="var(--text-3)" />
                              <span>{s.point_addr || "Designated Pickup Stop"}</span>
                            </div>
                            {s.no_show_reason && (
                              <div style={{ fontSize: 10, color: isMid ? "#d97706" : "#ef4444", fontWeight: 600, marginTop: 1 }}>
                                Note: {s.no_show_reason}
                              </div>
                            )}
                          </div>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                          <span
                            className={`etms-badge ${
                              isNoShow
                                ? "etms-badge--bad"
                                : isMid
                                ? "etms-badge--warn"
                                : isBoarded || isDropped
                                ? "etms-badge--ok"
                                : "etms-badge--brand"
                            }`}
                            style={{ fontSize: 11, textTransform: "capitalize" }}
                          >
                            {isMid ? "Mid-Drop" : isNoShow ? "No-Show" : isBoarded ? "Boarded" : isDropped ? "Safe Dropped" : "Next Target"}
                          </span>
                          <button
                            className="etms-btn etms-btn--ghost"
                            style={{ fontSize: 11, height: 28, padding: "0 8px" }}
                            onClick={() => setSelectedEmpId(String(s.employee_id))}
                          >
                            Focus
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* Single Passenger Details */
              <>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, padding: "10px 14px", background: "var(--surface-2)", borderRadius: 8, border: "1px solid var(--line)", marginBottom: 14 }}>
                  <div>
                    <span style={{ fontSize: 11, color: "var(--text-3)" }}>Assigned Trip:</span>
                    <div style={{ fontWeight: 700, fontSize: 13, color: "var(--text-1)" }}>
                      {trip.id ? `Trip #${trip.id} (${trip.direction === "login" ? "Morning Login" : "Evening Logout"})` : "None"}
                    </div>
                  </div>
                  <div>
                    <span style={{ fontSize: 11, color: "var(--text-3)" }}>Pickup Stop:</span>
                    <div style={{ fontWeight: 700, fontSize: 13, color: "var(--text-1)" }}>{stop.address || employee.home_address || "Designated Safe Stop"}</div>
                  </div>
                  <div>
                    <span style={{ fontSize: 11, color: "var(--text-3)" }}>Boarding Status:</span>
                    <div style={{ fontWeight: 700, fontSize: 13, color: isNoShow || isStranded ? "var(--bad)" : isMidRouteDrop || isReliefAwaited ? "#d97706" : isBoarded || isDropped || isRescued ? "var(--ok)" : "var(--text-1)", textTransform: "capitalize" }}>
                      {isStranded ? "🚨 Stranded En-Route" : isReliefAwaited ? "🔄 Relief Awaited" : isRescued ? "🚑 Transferred to Rescue" : isNoShow ? "No-Show (Missed)" : isMidRouteDrop ? "⚠️ Mid-Route Drop" : stop.boarding_status || "Pending"}
                    </div>
                    {(isMidRouteDrop || isStranded || isReliefAwaited) && (
                      <div style={{ fontSize: 10, color: isStranded ? "#ef4444" : "#d97706", marginTop: 2, fontWeight: 600 }}>
                        {stop.no_show_reason || (isStranded ? "Cab halted before campus" : "Cab failed en-route")}
                      </div>
                    )}
                  </div>
                </div>

                {/* Visual Progress Bar (Smart No-Show / Boarded / Dropped / Mid-Route Awareness) */}
                <div style={{ display: "flex", alignItems: "center", position: "relative", margin: "16px 8px 8px" }}>
                  <div style={{ position: "absolute", top: 10, left: 20, right: 20, height: 2, background: "var(--line)", zIndex: 1 }} />
                  <div
                    style={{
                      position: "absolute",
                      top: 10,
                      left: 20,
                      width: isDropped ? "calc(100% - 40px)" : isNoShow ? "66%" : isBoarded ? "66%" : "33%",
                      height: 2,
                      background: isNoShow ? "var(--bad)" : isMidRouteDrop ? "#f59e0b" : "var(--ok)",
                      zIndex: 2,
                      transition: "width 0.4s ease",
                    }}
                  />

                  {(isNoShow
                    ? ["Dispatched", "Arrived", "No-Show", "Closed"]
                    : isMidRouteDrop
                    ? ["Dispatched", "Arrived", "Boarded", "Mid-Route Drop"]
                    : ["Dispatched", "Arrived", "Boarded", "Dropped"]
                  ).map((label, i) => {
                    const active = (i === 0) ||
                      (i === 1 && (trip.status === "arriving" || isBoarded || isDropped || isNoShow)) ||
                      (i === 2 && (isBoarded || isDropped || isNoShow)) ||
                      (i === 3 && isDropped);
                    const isFailStep = isNoShow && i === 2;
                    const isMidRouteStep = isMidRouteDrop && i === 3;

                    return (
                      <div key={label} style={{ flex: 1, textAlign: "center", position: "relative", zIndex: 3 }}>
                        <div
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: "50%",
                            background: isFailStep ? "var(--bad)" : isMidRouteStep ? "#f59e0b" : active ? "var(--ok)" : "var(--surface)",
                            border: `2px solid ${isFailStep ? "var(--bad)" : isMidRouteStep ? "#d97706" : active ? "var(--ok)" : "var(--line)"}`,
                            color: active || isFailStep || isMidRouteStep ? "#ffffff" : "var(--text-3)",
                            margin: "0 auto",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: 10,
                            fontWeight: 800,
                          }}
                        >
                          {isFailStep ? "✕" : isMidRouteStep ? "⚠️" : active ? "✓" : i + 1}
                        </div>
                        <div style={{ fontSize: 11, marginTop: 4, fontWeight: active || isFailStep || isMidRouteStep ? 700 : 500, color: isFailStep ? "var(--bad)" : isMidRouteStep ? "#d97706" : active ? "var(--text-1)" : "var(--text-3)" }}>
                          {label}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Full Screen Desktop Mode Real Map */}
          {!isPhoneFrame && trip.id && (
            <div className="etms-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <div
                  onClick={() => setFullMapOpen(true)}
                  style={{ cursor: "pointer" }}
                  title="Click to view map in full screen modal"
                >
                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase" }}>
                    Live Satellite GPS Radar (OpenStreetMap)
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text-1)", marginTop: 2 }}>
                    {isAll ? "Full Corridor Route Map (All 4 Stops to Campus Hub)" : `Cab Route to ${employee.name || "Passenger"}'s Stop`}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button
                    type="button"
                    className="etms-btn etms-btn--ghost"
                    style={{ height: 26, fontSize: 11, padding: "0 8px", display: "inline-flex", alignItems: "center", gap: 4 }}
                    onClick={() => setFullMapOpen(true)}
                    title="Open map in fullscreen view"
                  >
                    <span>⛶</span> Fullscreen Map
                  </button>
                  <span className="etms-badge etms-badge--ok">● Live Telemetry Tracked</span>
                </div>
              </div>
              <EtmsEmployeeLeafletMap
                employeeStop={isAll ? null : stop}
                stops={tripStops}
                driverGps={driverGps}
                trip={trip}
                site={data.site}
                height={360}
                isAllView={isAll}
                onExpand={() => setFullMapOpen(true)}
                onStopSelect={(s) => {
                  if (s.employee_id) setSelectedEmpId(String(s.employee_id));
                }}
              />
            </div>
          )}

          {/* Card 2: Driver & Cab Details */}
          <div className="etms-card">
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 12 }}>
              Assigned Chauffeur &amp; Vehicle
            </div>
            {trip.id && driver.name ? (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: "50%",
                      background: "var(--brand-50, rgba(2, 132, 199, 0.08))",
                      border: "1px solid var(--brand-200, var(--line))",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 13,
                      fontWeight: 800,
                      color: "var(--brand)",
                      fontFamily: "'IBM Plex Mono', monospace",
                    }}
                  >
                    {driver.name ? driver.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase() : "DR"}
                  </div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 800, color: "var(--text-1)" }}>
                      {driver.name}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
                      Rating: {driver.rating || "5.0"} · DL: {driver.licence_number || "-"}
                    </div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginTop: 4 }}>
                      {vehicle.registration_number || "-"} ({vehicle.brand_model || "Cab"})
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 8 }}>
                  {driver.phone_number && (
                    <a
                      href={`tel:${driver.phone_number}`}
                      className="etms-btn etms-btn--ghost"
                      style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}
                    >
                      <SvgPhone size={11} color="currentColor" /> Call Driver (Masked IVR)
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div style={{ padding: "16px", background: "var(--surface-2)", borderRadius: 8, border: "1px dashed var(--line)", textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
                No cab or chauffeur allotted for this commute yet.
              </div>
            )}

            <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 12, background: "var(--surface-2)", padding: "6px 10px", borderRadius: 6, border: "1px solid var(--line)" }}>
              Virtual Telephony Masking Active: Employee and driver phone numbers are never exposed to each other.
            </div>
          </div>

          {/* Card 3: Nocturnal Safety Shield & Security Escort */}
          <div className="etms-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                Women Night Safety &amp; Guardian Shield
              </div>
              <span className={`etms-badge ${trip.is_night ? "etms-badge--brand" : "etms-badge--ok"}`}>
                {trip.is_night ? "Night Protocol Active" : "Daytime Shift"}
              </span>
            </div>

            {escort ? (
              <div style={{ background: "var(--surface-2)", padding: "10px 14px", borderRadius: 8, border: "1px solid var(--line)", marginBottom: 10 }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: "var(--text-1)" }}>
                  Security Guard Attached: {escort.name} ({escort.agency || "SIS Security Services"})
                </div>
                <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
                  Badge #{escort.badge_number || "SEC-01-NOC"} · Phone: {escort.phone || "9825099887"}
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 12, color: "var(--text-2)", marginBottom: 10 }}>
                Automatic GPS boundary monitoring active. Telemetry deviations are flagged immediately to the Central Control Room.
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "var(--text-2)", paddingTop: 8, borderTop: "1px solid var(--line)" }}>
              <span>Next-of-Kin Emergency Contact:</span>
              <span style={{ fontWeight: 700, color: "var(--text-1)" }}>
                {employee.emergency_contact_phone ? `${employee.emergency_contact_name || "Emergency Contact"} (${employee.emergency_contact_phone})` : "Not Registered"}
              </span>
            </div>
          </div>

          {/* Card 4: Co-Passengers in this Cab */}
          {coPassengers.length > 0 && (
            <div className="etms-card">
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 12 }}>
                Co-Passengers in this Cab ({coPassengers.length})
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {coPassengers.map((cp, idx) => (
                  <div
                    key={cp.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "8px 12px",
                      borderRadius: 6,
                      background: cp.is_current_user ? "var(--brand-50, rgba(2, 132, 199, 0.08))" : "var(--surface-2)",
                      border: cp.is_current_user ? "1px solid var(--brand)" : "1px solid var(--line)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: "50%",
                          background: cp.gender === "F" ? "rgba(236, 72, 153, 0.1)" : "var(--surface)",
                          border: cp.gender === "F" ? "1px solid rgba(236, 72, 153, 0.3)" : "1px solid var(--line)",
                          color: cp.gender === "F" ? "#db2777" : "var(--text-2)",
                          fontSize: 10,
                          fontWeight: 800,
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {cp.gender === "F" ? "F" : "M"}
                      </span>
                      <span style={{ fontSize: 13, fontWeight: cp.is_current_user ? 800 : 600, color: "var(--text-1)" }}>
                        {cp.name} {cp.is_current_user && "(Current)"}
                      </span>
                    </div>
                    <span
                      className={`etms-badge ${
                        cp.is_mid_route || (cp.status === "dropped" && cp.no_show_reason?.toLowerCase().includes("mid-route"))
                          ? "etms-badge--warn"
                          : cp.status === "no_show"
                          ? "etms-badge--bad"
                          : cp.status === "boarded" || cp.status === "dropped"
                          ? "etms-badge--ok"
                          : "etms-badge--brand"
                      }`}
                      style={{ fontSize: 11 }}
                    >
                      {cp.is_mid_route || (cp.status === "dropped" && cp.no_show_reason?.toLowerCase().includes("mid-route"))
                        ? "Mid-Route Drop"
                        : cp.status === "boarded"
                        ? "Boarded"
                        : cp.status === "dropped"
                        ? "Dropped"
                        : cp.status === "no_show"
                        ? "No-Show"
                        : `Stop #${idx + 1}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: 390px Smartphone Shell Frame (Mobile Preview) */}
        <div>
          <div
            style={{
              width: "100%",
              maxWidth: 390,
              margin: "0 auto",
              background: "var(--surface)",
              borderRadius: 32,
              border: "8px solid var(--text-1)",
              boxShadow: "0 20px 40px rgba(0,0,0,0.15)",
              overflow: "hidden",
              position: "relative",
            }}
          >
            {/* Phone Speaker Notch */}
            <div
              style={{
                width: 120,
                height: 18,
                background: "var(--text-1)",
                margin: "0 auto",
                borderBottomLeftRadius: 12,
                borderBottomRightRadius: 12,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
              }}
            >
              <div style={{ width: 34, height: 3, background: "rgba(255,255,255,0.2)", borderRadius: 2 }} />
              <div style={{ width: 6, height: 6, background: "var(--brand)", borderRadius: "50%" }} />
            </div>

            {/* Smartphone Status Bar */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "6px 16px",
                fontSize: 11,
                fontWeight: 700,
                color: "var(--text-2)",
                background: "var(--surface-2)",
                borderBottom: "1px solid var(--line)",
              }}
            >
              <div>{clock.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })}</div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span>5G</span>
                <span>100%</span>
              </div>
            </div>

            {/* App Topbar */}
            <div
              style={{
                background: "var(--surface)",
                padding: "14px 16px",
                borderBottom: "1px solid var(--line)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <div>
                <div style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-3)", fontWeight: 700 }}>
                  ZENIAFLEET COMMUTE
                </div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text-1)" }}>
                  {isAll ? "All Passengers Route" : `Hi, ${employee.name || "Employee"}`}
                </div>
              </div>

              {/* Quick SOS Panic Button */}
              <button
                className="etms-btn etms-btn--danger"
                style={{ height: 30, padding: "0 10px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 }}
                onClick={() => setSosModalOpen(true)}
              >
                <SvgSos size={11} color="#fff" />
                <span>SOS</span>
              </button>
            </div>

            {/* Smartphone Body */}
            <div style={{ padding: "14px 16px", background: "var(--surface-2)", minHeight: 460 }}>
              {trip.id ? (
                isAll ? (
                  /* ================= ALL PASSENGERS COMBINED MOBILE VIEW ================= */
                  <>
                    {/* Top Corridor Pill */}
                    <div
                      style={{
                        background: "var(--surface)",
                        borderRadius: 10,
                        padding: "8px 12px",
                        marginBottom: 10,
                        border: "1px solid var(--line)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 11, fontWeight: 800, color: "var(--text-1)" }}>
                          Trip #{trip.id} ({trip.direction === "login" ? "Morning Login" : "Evening Logout"})
                        </div>
                        <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 1 }}>
                          Destination: {data.site?.name?.split("-")[0]?.trim() || "Campus Hub"}
                        </div>
                      </div>
                      <span className="etms-badge etms-badge--ok" style={{ fontSize: 9.5 }}>
                        {tripStops.length} Stops Active
                      </span>
                    </div>

                    {/* Live Satellite GPS Radar Map with All 4 Stops */}
                    <div style={{ marginBottom: 12 }}>
                      <div
                        onClick={() => setFullMapOpen(true)}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 6,
                          padding: "6px 8px",
                          background: "var(--surface)",
                          borderRadius: 8,
                          border: "1px solid var(--line)",
                          cursor: "pointer",
                          userSelect: "none",
                        }}
                        title="Click to expand map to full screen"
                      >
                        <div>
                          <div style={{ fontWeight: 800, color: "var(--text-1)", fontSize: 11 }}>
                            Live Satellite GPS Radar
                          </div>
                          <div style={{ fontSize: 9.5, color: "var(--brand)", fontWeight: 700 }}>
                            Tap to expand to Fullscreen Map
                          </div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ color: "var(--ok)", fontSize: 10, fontWeight: 700 }}>● Combined Route Map</span>
                          <span
                            style={{
                              background: "#2563eb",
                              color: "#fff",
                              fontSize: 9.5,
                              padding: "2px 6px",
                              borderRadius: 4,
                              fontWeight: 800,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                            }}
                          >
                            <span>⛶</span> Fullscreen
                          </span>
                        </div>
                      </div>
                      <EtmsEmployeeLeafletMap
                        employeeStop={null}
                        stops={tripStops}
                        driverGps={driverGps}
                        trip={trip}
                        site={data.site}
                        height={205}
                        isAllView={true}
                        onExpand={() => setFullMapOpen(true)}
                        onStopSelect={(s) => {
                          if (s.employee_id) setSelectedEmpId(String(s.employee_id));
                        }}
                      />
                    </div>

                    {/* Passenger Stops Sequence List (Matching Driver Mobile View!) */}
                    <div style={{ background: "var(--surface)", borderRadius: 12, border: "1px solid var(--line)", padding: "10px 12px", marginBottom: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                        <div style={{ fontSize: 11, fontWeight: 800, color: "var(--text-1)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                          Stop Sequence ({tripStops.length || 4})
                        </div>
                        <span style={{ fontSize: 10, color: "var(--text-3)" }}>Tap passenger to inspect</span>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {tripStops.map((s, idx) => {
                          const isMid = s.is_mid_route || (s.boarding_status === "dropped" && s.no_show_reason?.toLowerCase().includes("mid-route"));
                          const isBoarded = s.boarding_status === "boarded";
                          const isNoShow = s.boarding_status === "no_show";

                          return (
                            <div
                              key={s.id || idx}
                              onClick={() => setSelectedEmpId(String(s.employee_id))}
                              style={{
                                background: isMid
                                  ? "rgba(245, 158, 11, 0.12)"
                                  : isBoarded
                                  ? "rgba(16, 185, 129, 0.12)"
                                  : isNoShow
                                  ? "rgba(239, 68, 68, 0.12)"
                                  : "var(--surface-2)",
                                border: `1px solid ${
                                  isMid ? "#f59e0b" : isBoarded ? "#10b981" : isNoShow ? "#ef4444" : "var(--line)"
                                }`,
                                borderRadius: 8,
                                padding: "8px 10px",
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 8,
                                transition: "all 0.15s ease",
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                                <span
                                  style={{
                                    width: 22,
                                    height: 22,
                                    borderRadius: "50%",
                                    background: isMid ? "#d97706" : isBoarded ? "#10b981" : isNoShow ? "#ef4444" : "#2563eb",
                                    color: "#fff",
                                    fontSize: 10,
                                    fontWeight: 800,
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    flexShrink: 0,
                                  }}
                                >
                                  {isMid ? "!" : isBoarded ? "✓" : isNoShow ? "✕" : s.seq || idx + 1}
                                </span>
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ fontSize: 12, fontWeight: 800, color: "var(--text-1)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                    {s.passenger_name}
                                  </div>
                                  <div style={{ fontSize: 10, color: "var(--text-3)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                    {s.point_addr || "Designated Pickup Point"}
                                  </div>
                                </div>
                              </div>

                              <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                                <span
                                  className={`etms-badge ${
                                    isNoShow
                                      ? "etms-badge--bad"
                                      : isMid
                                      ? "etms-badge--warn"
                                      : isBoarded
                                      ? "etms-badge--ok"
                                      : "etms-badge--brand"
                                  }`}
                                  style={{ fontSize: 9.5, padding: "2px 6px" }}
                                >
                                  {isMid ? "Mid-Drop" : isNoShow ? "✕ No-Show" : isBoarded ? "✓ Boarded" : "Next Stop"}
                                </span>
                                <span style={{ fontSize: 11, color: "var(--text-3)" }}>›</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Assigned Chauffeur & Vehicle Card */}
                    <div style={{ background: "var(--surface)", borderRadius: 10, border: "1px solid var(--line)", padding: "10px 12px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <SvgCar size={16} color="var(--brand)" />
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 800, color: "var(--text-1)" }}>
                            {driver.name || "Gopal Bhai"} · {vehicle.registration_number || "GJ18AB5678"}
                          </div>
                          <div style={{ fontSize: 10, color: "var(--text-3)" }}>
                            {driverGps.speed_kmh > 0 ? `Moving at ${driverGps.speed_kmh} km/h` : "Cab Stopped (0 km/h)"}
                          </div>
                        </div>
                      </div>
                      {driver.phone_number && (
                        <a href={`tel:${driver.phone_number}`} className="etms-btn etms-btn--ghost" style={{ fontSize: 10, height: 26, padding: "0 8px", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <SvgPhone size={10} color="currentColor" /> Call
                        </a>
                      )}
                    </div>
                  </>
                ) : (
                  /* ================= SINGLE PASSENGER INDIVIDUAL MOBILE VIEW ================= */
                  <>
                    {/* Switch back to All Passengers Banner */}
                    <div
                      style={{
                        background: "rgba(37, 99, 235, 0.08)",
                        border: "1px solid rgba(37, 99, 235, 0.25)",
                        borderRadius: 8,
                        padding: "6px 10px",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: 10,
                      }}
                    >
                      <span style={{ fontSize: 11, fontWeight: 700, color: "var(--brand)" }}>
                        Stop #{stop.seq || 1}: {employee.name}
                      </span>
                      <button
                        className="etms-btn etms-btn--ghost"
                        style={{ height: 24, fontSize: 10, padding: "0 6px" }}
                        onClick={() => setSelectedEmpId("all")}
                      >
                        All Route Map
                      </button>
                    </div>

                    {/* 1. NO-SHOW HERO CARD (When 120s timer elapsed and driver departed) */}
                    {isNoShow && (
                      <div
                        style={{
                          background: "var(--surface)",
                          border: "2px solid var(--bad)",
                          borderRadius: 14,
                          padding: "18px 14px",
                          textAlign: "center",
                          marginBottom: 12,
                          boxShadow: "0 6px 20px rgba(239, 68, 68, 0.15)",
                        }}
                      >
                        <div style={{ fontSize: 16, fontWeight: 900, color: "var(--bad)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                          No-Show Recorded
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-2)", marginTop: 6, lineHeight: 1.5 }}>
                          The cab departed from <strong>{stop.point_addr || employee.home_address || "pickup point"}</strong> after the 120s grace timer elapsed.
                        </div>
                        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
                          <a
                            href="tel:07940001234"
                            className="etms-btn etms-btn--danger"
                            style={{
                              textDecoration: "none",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 6,
                              fontSize: 12,
                              height: 38,
                              fontWeight: 800,
                              borderRadius: 8,
                            }}
                          >
                            <SvgPhone size={13} color="#fff" /> Call Central Transport Desk
                          </a>
                          <button
                            className="etms-btn etms-btn--ghost"
                            style={{ fontSize: 11, height: 32 }}
                            onClick={() => showToast("Rescue cab request broadcast to Dispatcher Tower.")}
                          >
                            Request Alternative Rescue Cab
                          </button>
                        </div>
                      </div>
                    )}

                    {/* 2. BREAKDOWN & AUTO-RESCUE NOTIFICATION HUD */}
                    {isBreakdown && (
                      <div
                        style={{
                          background: "var(--surface)",
                          border: "2px solid #ea580c",
                          borderRadius: 14,
                          padding: "16px 14px",
                          marginBottom: 12,
                          boxShadow: "0 6px 20px rgba(234, 88, 12, 0.2)",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                          <span style={{ background: "#ea580c", color: "#fff", fontSize: 10, fontWeight: 900, padding: "2px 8px", borderRadius: 4 }}>
                            {trip.status === "rescue_dispatched" ? "RESCUE CAB ALLOCATED" : "CAB HALTED · BREAKDOWN"}
                          </span>
                          <span style={{ fontSize: 10, color: "var(--ok)", fontWeight: 700 }}>● Central NOC Active</span>
                        </div>

                        <div style={{ fontSize: 14, fontWeight: 800, color: "var(--text-1)", marginTop: 4 }}>
                          {trip.status === "rescue_dispatched" ? "Rescue Chauffeur is En-Route" : "Vehicle Puncture / Mechanical Handoff"}
                        </div>

                        <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 4, lineHeight: 1.4 }}>
                          {trip.status === "rescue_dispatched" ? (
                            <>
                              Rescue Cab <strong>{breakdown?.rescue_vehicle?.reg_no || "GJ01-XY-9988"}</strong> has been dispatched to your exact GPS location. Arriving in ~{breakdown?.eta_minutes || 6} mins.
                            </>
                          ) : (
                            "Your chauffeur reported a mechanical halt. Please remain safely inside the cab. Central Control Room is dispatching a rescue cab."
                          )}
                        </div>

                        {trip.status === "rescue_dispatched" && breakdown?.handover_otp && (
                          <div style={{ marginTop: 10, background: "var(--surface-2)", border: "1px dashed var(--ok)", padding: "10px", borderRadius: 8, textAlign: "center" }}>
                            <div style={{ fontSize: 10, textTransform: "uppercase", fontWeight: 700, color: "var(--text-3)" }}>
                              Your Rescue Handover OTP
                            </div>
                            <div style={{ fontSize: 28, fontWeight: 900, fontFamily: "monospace", letterSpacing: "0.2em", color: "var(--ok)", margin: "4px 0" }}>
                              {breakdown.handover_otp}
                            </div>
                            <div style={{ fontSize: 10, color: "var(--text-2)" }}>
                              Share with rescue chauffeur <strong>{breakdown?.rescue_driver?.name || "Rescue Driver"}</strong> upon boarding.
                            </div>
                          </div>
                        )}

                        <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
                          <a
                            href="tel:07940001234"
                            className="etms-btn etms-btn--ghost"
                            style={{ flex: 1, textDecoration: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5, fontSize: 11, height: 34 }}
                          >
                            <SvgPhone size={11} color="currentColor" /> NOC Helpdesk
                          </a>
                          <button
                            className="etms-btn etms-btn--danger"
                            style={{ height: 34, padding: "0 10px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 }}
                            onClick={() => setSosModalOpen(true)}
                          >
                            <SvgSos size={11} color="#fff" /> SOS Panic
                          </button>
                        </div>
                      </div>
                    )}

                    {/* 3. 4-Digit Boarding OTP Hero Card (Only when waiting to board and not in breakdown) */}
                    {!isNoShow && !isBoarded && !isDropped && !isBreakdown && (
                      <div
                        style={{
                          background: "var(--surface)",
                          border: "1px solid var(--line)",
                          borderRadius: 12,
                          padding: "16px 14px",
                          textAlign: "center",
                          marginBottom: 12,
                        }}
                      >
                        <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-3)", fontWeight: 700 }}>
                          Your Boarding Pass OTP
                        </div>
                        <div
                          style={{
                            fontSize: 34,
                            fontWeight: 900,
                            letterSpacing: "0.2em",
                            margin: "6px 0",
                            color: "var(--text-1)",
                            fontFamily: "monospace",
                          }}
                        >
                          {stop.otp_code || "4821"}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--text-2)" }}>
                          Share with driver <strong>{driver.name || "Chauffeur"}</strong> when cab arrives.
                        </div>
                      </div>
                    )}

                    {/* 4. Live ETA Card */}
                    {!isNoShow && !isDropped && (
                      <div
                        style={{
                          background: "var(--surface)",
                          borderRadius: 12,
                          padding: "12px 14px",
                          marginBottom: 12,
                          border: "1px solid var(--line)",
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                        }}
                      >
                        <div
                          style={{
                            width: 38,
                            height: 38,
                            borderRadius: 8,
                            background: "var(--surface-2)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <SvgCar size={18} color="var(--brand)" />
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase" }}>
                            {isBoarded ? "Estimated Campus Arrival" : "Cab Arriving in"}
                          </div>
                          <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text-1)" }}>
                            ~{driverGps.eta_minutes || 8} mins
                          </div>
                          <div style={{ fontSize: 11, color: "var(--text-3)" }}>
                            {driverGps.distance_km || 2.1} km away · {driverGps.speed_kmh > 0 ? `${driverGps.speed_kmh} km/h` : "Cab Stopped (0 km/h)"}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* 5. REAL OPENSTREETMAP LIVE SATELLITE RADAR */}
                    <div style={{ marginBottom: 12 }}>
                      <div
                        onClick={() => setFullMapOpen(true)}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 6,
                          padding: "6px 8px",
                          background: "var(--surface)",
                          borderRadius: 8,
                          border: "1px solid var(--line)",
                          cursor: "pointer",
                          userSelect: "none",
                        }}
                        title="Click to expand map to full screen"
                      >
                        <div>
                          <div style={{ fontWeight: 800, color: "var(--text-1)", fontSize: 11 }}>
                            Live Satellite GPS Radar
                          </div>
                          <div style={{ fontSize: 9.5, color: "var(--brand)", fontWeight: 700 }}>
                            Tap to expand to Fullscreen Map
                          </div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ color: "var(--ok)", fontSize: 10, fontWeight: 700 }}>● OpenStreetMap Live</span>
                          <span
                            style={{
                              background: "#2563eb",
                              color: "#fff",
                              fontSize: 9.5,
                              padding: "2px 6px",
                              borderRadius: 4,
                              fontWeight: 800,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                            }}
                          >
                            <span>⛶</span> Fullscreen
                          </span>
                        </div>
                      </div>
                      <EtmsEmployeeLeafletMap
                        employeeStop={stop}
                        stops={tripStops}
                        driverGps={driverGps}
                        trip={trip}
                        site={data.site}
                        height={190}
                        isAllView={false}
                        onExpand={() => setFullMapOpen(true)}
                        onStopSelect={(s) => {
                          if (s.employee_id) setSelectedEmpId(String(s.employee_id));
                        }}
                      />
                    </div>

                    {/* Safe Drop Action Button */}
                    {isBoarded && !isDropped && (
                      <button
                        className="etms-btn etms-btn--primary"
                        style={{ width: "100%", height: 38 }}
                        onClick={() => setSafeDropModalOpen(true)}
                      >
                        ✓ I Have Reached Safely (Confirm Drop)
                      </button>
                    )}

                    {/* Drop Status Result */}
                    {isStranded ? (
                      <div
                        style={{
                          background: "var(--surface)",
                          border: "2px solid #ef4444",
                          borderRadius: 14,
                          padding: "16px 14px",
                          textAlign: "center",
                          marginBottom: 12,
                          boxShadow: "0 6px 20px rgba(239, 68, 68, 0.2)",
                        }}
                      >
                        <div style={{ fontSize: 14, fontWeight: 900, color: "#dc2626", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                          Cab Halted En-Route (Relief Awaited)
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-1)", fontWeight: 700, marginTop: 4 }}>
                          Passenger did NOT reach campus / office destination
                        </div>
                        <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 6, lineHeight: 1.5, background: "var(--surface-2)", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)" }}>
                          <strong>Deboarding Location &amp; Reason:</strong><br />
                          {stop.no_show_reason || "Cab experienced an unexpected halt before Campus Hub. Central Control Tower is actively dispatching a relief vehicle."}
                        </div>
                        <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 8 }}>
                          Automated Incident Registered: Standby at safe spot until relief cab arrives.
                        </div>
                        <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
                          <a
                            href="tel:07940001234"
                            className="etms-btn etms-btn--ghost"
                            style={{
                              flex: 1,
                              textDecoration: "none",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 5,
                              fontSize: 11,
                              height: 34,
                              fontWeight: 700,
                            }}
                          >
                            <SvgPhone size={11} color="currentColor" /> NOC Helpdesk
                          </a>
                          <button
                            className="etms-btn etms-btn--danger"
                            style={{ height: 34, padding: "0 10px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 }}
                            onClick={() => setSosModalOpen(true)}
                          >
                            <SvgSos size={11} color="#fff" /> SOS Panic
                          </button>
                        </div>
                      </div>
                    ) : isReliefAwaited ? (
                      <div
                        style={{
                          background: "var(--surface)",
                          border: "2px solid #f59e0b",
                          borderRadius: 14,
                          padding: "16px 14px",
                          textAlign: "center",
                          marginBottom: 12,
                          boxShadow: "0 6px 20px rgba(245, 158, 11, 0.2)",
                        }}
                      >
                        <div style={{ fontSize: 14, fontWeight: 900, color: "#d97706", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                          Pickup Cab En-Route Delay
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-1)", fontWeight: 700, marginTop: 4 }}>
                          Your scheduled cab encountered an issue before reaching your pickup spot.
                        </div>
                        <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 6, lineHeight: 1.5, background: "var(--surface-2)", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)" }}>
                          {stop.no_show_reason || "A backup cab is being assigned to your pickup spot automatically."}
                        </div>
                        <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 8 }}>
                          You were NOT marked No-Show. Please wait at your designated spot.
                        </div>
                      </div>
                    ) : isMidRouteDrop ? (
                      <div
                        style={{
                          background: "var(--surface)",
                          border: "2px solid #f59e0b",
                          borderRadius: 14,
                          padding: "16px 14px",
                          textAlign: "center",
                          marginBottom: 12,
                          boxShadow: "0 6px 20px rgba(245, 158, 11, 0.2)",
                        }}
                      >
                        <div style={{ fontSize: 14, fontWeight: 900, color: "#d97706", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                          Mid-Route De-Boarding Recorded
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-1)", fontWeight: 700, marginTop: 4 }}>
                          Passenger did NOT reach campus / office destination
                        </div>
                        <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 6, lineHeight: 1.5, background: "var(--surface-2)", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)" }}>
                          <strong>De-Boarding Landmark / Reason:</strong><br />
                          {stop.no_show_reason || "Mid-Route Drop: Personal emergency informed by employee"}
                        </div>
                        <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 8 }}>
                          Logged in Central Control Tower NOC &amp; POSH Safety Audit Trail.
                        </div>
                        <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
                          <a
                            href="tel:07940001234"
                            className="etms-btn etms-btn--ghost"
                            style={{
                              flex: 1,
                              textDecoration: "none",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 5,
                              fontSize: 11,
                              height: 34,
                              fontWeight: 700,
                            }}
                          >
                            <SvgPhone size={11} color="currentColor" /> NOC Helpdesk
                          </a>
                          <button
                            className="etms-btn etms-btn--danger"
                            style={{ height: 34, padding: "0 10px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 }}
                            onClick={() => setSosModalOpen(true)}
                          >
                            <SvgSos size={11} color="#fff" /> SOS Panic
                          </button>
                        </div>
                      </div>
                    ) : isDropped ? (
                      <div
                        style={{
                          background: "var(--surface)",
                          border: "1px solid var(--line)",
                          borderRadius: 10,
                          padding: "12px",
                          textAlign: "center",
                          color: "var(--ok)",
                          fontWeight: 700,
                          fontSize: 12,
                        }}
                      >
                        ✓ Safe drop confirmed! Have a great day.
                      </div>
                    ) : null}
                  </>
                )
              ) : (
                <div style={{ textAlign: "center", padding: "40px 10px", color: "var(--text-3)" }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-1)" }}>No Scheduled Commute</div>
                  <div style={{ fontSize: 11, marginTop: 4 }}>
                    Your upcoming roster shift ride will appear here once allocated.
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Emergency SOS Modal */}
      {sosModalOpen && (
        <Modal
          title="TRIGGER EMERGENCY SOS BROADCAST"
          onClose={() => setSosModalOpen(false)}
          actions={
            <div style={{ display: "flex", gap: 10 }}>
              <button className="etms-btn etms-btn--ghost" onClick={() => setSosModalOpen(false)}>Cancel</button>
              <button
                className="etms-btn etms-btn--danger"
                onClick={handleTriggerSos}
                disabled={busy}
              >
                {busy ? "Broadcasting…" : "CONFIRM SOS EMERGENCY"}
              </button>
            </div>
          }
        >
          <div style={{ padding: "8px 0", color: "var(--text-1)" }}>
            <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>
              Are you sure you want to trigger an immediate panic alert?
            </div>
            <div className="etms-banner etms-banner--bad">
              <strong>Immediate Actions Activated:</strong>
              <ul style={{ margin: "6px 0 0 16px", padding: 0, fontSize: 12 }}>
                <li>Loud siren triggered at Corporate Transport Control Tower</li>
                <li>Live GPS pin broadcast to 24x7 Emergency Response Team</li>
                <li>Automatic SMS sent to Family Guardian: {employee.emergency_contact_phone || "9825001122"}</li>
                <li>Nearest company patrol escort dispatched to your coordinates</li>
              </ul>
            </div>
          </div>
        </Modal>
      )}

      {/* Safe Drop Feedback Modal */}
      {safeDropModalOpen && (
        <Modal
          title="Confirm Safe Arrival"
          onClose={() => setSafeDropModalOpen(false)}
          actions={
            <div style={{ display: "flex", gap: 10 }}>
              <button className="etms-btn etms-btn--ghost" onClick={() => setSafeDropModalOpen(false)}>Cancel</button>
              <button
                className="etms-btn etms-btn--primary"
                onClick={handleConfirmSafeDrop}
                disabled={busy}
              >
                {busy ? "Confirming…" : "Submit & Confirm Safe Arrival"}
              </button>
            </div>
          }
        >
          <div style={{ padding: "8px 0" }}>
            <div style={{ fontSize: 13, color: "var(--text-2)", marginBottom: 12 }}>
              Please confirm that you have safely entered your home/office premises:
            </div>

            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 6 }}>
                Rate your commute experience:
              </div>
              <div style={{ display: "flex", gap: 10 }}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    style={{
                      fontSize: 22,
                      background: "transparent",
                      border: "none",
                      cursor: "pointer",
                      filter: star <= rating ? "grayscale(0%)" : "grayscale(100%) opacity(30%)",
                    }}
                  >
                    ⭐
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 6 }}>
                Optional feedback / comments:
              </div>
              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Comfortable drive, punctual pickup..."
                rows={3}
                className="etms-input"
                style={{ width: "100%", height: "auto" }}
              />
            </div>
          </div>
        </Modal>
      )}

      {/* ================= FULLSCREEN SATELLITE GPS RADAR MODAL ================= */}
      {fullMapOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(15, 23, 42, 0.85)",
            backdropFilter: "blur(8px)",
            zIndex: 99999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setFullMapOpen(false);
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 1280,
              height: "92vh",
              background: "var(--surface)",
              borderRadius: 16,
              border: "1px solid var(--line)",
              boxShadow: "0 25px 60px rgba(0, 0, 0, 0.5)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            {/* 1. Modal Top Bar */}
            <div
              style={{
                padding: "12px 18px",
                background: "var(--surface)",
                borderBottom: "1px solid var(--line)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: "rgba(37, 99, 235, 0.12)",
                    color: "#2563eb",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <SvgRadar size={18} color="#2563eb" />
                </div>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 900, color: "var(--text-1)", display: "flex", alignItems: "center", gap: 8 }}>
                    <span>Live Satellite GPS Radar · Fullscreen Route Map</span>
                    <span className="etms-badge etms-badge--ok" style={{ fontSize: 10 }}>
                      ● Real-time OpenStreetMap
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
                    {isAll
                      ? `Corridor Route · All ${tripStops.length} Passenger Stops ➔ Campus Hub · Driver: ${driver.name || "Gopal Bhai"} (${vehicle.registration_number || "GJ18AB5678"})`
                      : `Focusing on Passenger: ${employee.name} (Stop #${stop.seq}) · Driver: ${driver.name || "Gopal Bhai"}`}
                  </div>
                </div>
              </div>

              {/* Action Controls in Header */}
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {/* Passenger Selector Dropdown in Fullscreen */}
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)" }}>Passenger:</span>
                  <select
                    className="etms-select"
                    style={{ fontSize: 12, height: 32 }}
                    value={selectedEmpId || "all"}
                    onChange={(e) => setSelectedEmpId(e.target.value)}
                  >
                    <option value="all">All Passengers Route ({tripStops.length} Stops)</option>
                    {allEmployees.map((e) => (
                      <option key={e.id} value={String(e.id)}>
                        {e.name} ({e.gender === "F" ? "Female" : "Male"} · {e.department || "Staff"})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Close button */}
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{
                    height: 32,
                    padding: "0 12px",
                    fontWeight: 800,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    background: "var(--surface-2)",
                  }}
                  onClick={() => setFullMapOpen(false)}
                >
                  <span>✕</span> Close Fullscreen [Esc]
                </button>
              </div>
            </div>

            {/* 2. Fullscreen Map Container */}
            <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
              <EtmsEmployeeLeafletMap
                employeeStop={isAll ? null : stop}
                stops={tripStops}
                driverGps={driverGps}
                trip={trip}
                site={data.site}
                height="100%"
                isAllView={isAll}
                onStopSelect={(s) => {
                  if (s.employee_id) setSelectedEmpId(String(s.employee_id));
                }}
              />
            </div>

            {/* 3. Modal Bottom Quick Passenger Toolbar */}
            <div
              style={{
                padding: "10px 16px",
                background: "var(--surface)",
                borderTop: "1px solid var(--line)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, overflowX: "auto", maxWidth: "100%", paddingBottom: 2 }}>
                <span style={{ fontSize: 11, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", whiteSpace: "nowrap" }}>
                  Stops:
                </span>
                {tripStops.map((s, idx) => {
                  const isMid = s.is_mid_route || (s.boarding_status === "dropped" && s.no_show_reason?.toLowerCase().includes("mid-route"));
                  const isBoarded = s.boarding_status === "boarded";
                  const isNoShow = s.boarding_status === "no_show";
                  const isCurrent = !isAll && employee.id === s.employee_id;

                  return (
                    <button
                      key={s.id || idx}
                      type="button"
                      onClick={() => setSelectedEmpId(String(s.employee_id))}
                      style={{
                        background: isCurrent
                          ? "#2563eb"
                          : isMid
                          ? "rgba(245, 158, 11, 0.15)"
                          : isBoarded
                          ? "rgba(16, 185, 129, 0.15)"
                          : isNoShow
                          ? "rgba(239, 68, 68, 0.15)"
                          : "var(--surface-2)",
                        color: isCurrent
                          ? "#ffffff"
                          : isMid
                          ? "#d97706"
                          : isBoarded
                          ? "#059669"
                          : isNoShow
                          ? "#dc2626"
                          : "var(--text-1)",
                        border: `1px solid ${
                          isCurrent
                            ? "#2563eb"
                            : isMid
                            ? "#f59e0b"
                            : isBoarded
                            ? "#10b981"
                            : isNoShow
                            ? "#ef4444"
                            : "var(--line)"
                        }`,
                        borderRadius: 6,
                        padding: "4px 8px",
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        whiteSpace: "nowrap",
                      }}
                    >
                      <span>{isMid ? "⚠️" : isBoarded ? "✓" : isNoShow ? "✕" : `#${s.seq || idx + 1}`}</span>
                      <span>{s.passenger_name?.split(" ")[0]}</span>
                      {s.otp_code && <span style={{ opacity: 0.7, fontSize: 10 }}>({s.otp_code})</span>}
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setSelectedEmpId("all")}
                  style={{
                    background: isAll ? "#2563eb" : "var(--surface-2)",
                    color: isAll ? "#ffffff" : "var(--text-1)",
                    border: `1px solid ${isAll ? "#2563eb" : "var(--line)"}`,
                    borderRadius: 6,
                    padding: "4px 8px",
                    fontSize: 11,
                    fontWeight: 800,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  👥 Show All (Combined)
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 11, color: "var(--text-2)" }}>
                <span>🚕 <strong>{driver.name || "Gopal Bhai"}</strong> ({vehicle.registration_number || "GJ18AB5678"})</span>
                <span className="etms-badge etms-badge--ok" style={{ fontSize: 10 }}>
                  {driverGps.speed_kmh > 0 ? `🟢 ${driverGps.speed_kmh} km/h` : "⏹️ Cab Stopped"}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
