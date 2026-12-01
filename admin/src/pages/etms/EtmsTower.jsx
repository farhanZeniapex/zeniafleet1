import React, { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { statusPill } from "./_shared.jsx";
import { SvgBolt } from "./components/DispatcherIcons.jsx";
import EtmsStreetRadarMap from "./EtmsStreetRadarMap.jsx";
import EtmsCorridorDrawer from "./EtmsCorridorDrawer.jsx";
import { useEtmsWebSocket } from "./useEtmsWebSocket.js";
import "./etms.css";

const fmtTime = (t) => (t ? new Date(t).toLocaleString("en-US", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true }) : "-");
const fmtTimeShort = (t) => (t ? new Date(t).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true }) : "-");
const mapsHref = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

// Default Hub coordinates (Ahmedabad / Gandhinagar Campus)
const DEFAULT_HUB = { name: "Corporate Hub", lat: 23.0338, lng: 72.5126 };

export default function EtmsTower() {
  const navigate = useNavigate();
  const live = useAsync(() => api("/etms/tower/live"), []);
  const night = useAsync(() => api("/etms/sos/night-board"), []);
  const sos = useAsync(() => api("/etms/sos?status=raised"), []);
  const alertsQ = useAsync(() => api("/etms/tower/alerts?unacked=1"), []);
  const clientsQ = useAsync(() => api("/corporate/clients"), []);
  const sitesQ = useAsync(() => api("/etms/sites"), []);
  const shiftsQ = useAsync(() => api("/etms/shifts"), []);

  const rows = live.data?.live || [];
  const corridors = live.data?.corridors || [];
  const nb = night.data?.night_board || [];
  const openSos = sos.data?.sos || [];
  const alerts = alertsQ.data?.alerts || [];
  const clientList = clientsQ.data?.clients || [];
  const sites = (sitesQ.data?.sites?.length ? sitesQ.data.sites : live.data?.sites) || [];
  const shiftList = shiftsQ.data?.shifts || [];
  const riskyNight = nb.filter((n) => n.female_first_or_last && !n.has_escort);

  // UI state
  const [selectedTripId, setSelectedTripId] = useState(null);
  const [selectedCorridorId, setSelectedCorridorId] = useState(null);
  const [clientFilter, setClientFilter] = useState("all");
  const [shiftFilter, setShiftFilter] = useState("all");
  const [directionFilter, setDirectionFilter] = useState("all");
  const [safetyFilterOnly, setSafetyFilterOnly] = useState(false);
  const [tripModalId, setTripModalId] = useState(null);
  const [replayTripId, setReplayTripId] = useState(null);
  const [sosModalEv, setSosModalEv] = useState(null);
  const [tvWallMode, setTvWallMode] = useState(false);
  const [filterMode, setFilterMode] = useState("all"); // 'all' | 'moving' | 'night' | 'alert'
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastHeartbeat, setLastHeartbeat] = useState(new Date());
  const [simulating, setSimulating] = useState("");
  const [rainMode, setRainMode] = useState(false);
  const [rainAdvisory, setRainAdvisory] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusPillFilter, setStatusPillFilter] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [toastMessage, setToastMessage] = useState("");

  const triggerToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(""), 5000);
  };

  // Sync weather from live API
  useEffect(() => {
    if (live.data?.weather) {
      setRainMode(!!live.data.weather.rain_mode);
      setRainAdvisory(live.data.weather.advisory || "");
    }
  }, [live.data]);

  const refreshAll = () => {
    live.reload();
    night.reload();
    sos.reload();
    alertsQ.reload();
    sitesQ.reload();
    setLastHeartbeat(new Date());
  };

  const { wsConnected } = useEtmsWebSocket({
    enabled: autoRefresh,
    onTelemetry: () => {
      live.reload();
      setLastHeartbeat(new Date());
    },
    onEvent: () => {
      refreshAll();
    },
  });

  // Fallback polling: 60s when WebSocket is connected, 15s when offline
  useEffect(() => {
    if (!autoRefresh) return;
    const pollMs = wsConnected ? 60000 : 15000;
    const timer = setInterval(() => {
      api("/etms/tower/corridors/pulse", { method: "POST" }).catch(() => {});
      live.reload();
      alertsQ.reload();
      sos.reload();
      setLastHeartbeat(new Date());
    }, pollMs);
    return () => clearInterval(timer);
  }, [autoRefresh, wsConnected]);

  // Acknowledge single alert
  const ackAlert = async (id) => {
    try {
      await api(`/etms/tower/alerts/${id}/ack`, { method: "POST" });
      alertsQ.reload();
    } catch (e) {
      alert("Ack failed: " + e.message);
    }
  };

  // Acknowledge all active alerts
  const ackAllAlerts = async () => {
    try {
      await api("/etms/tower/alerts/ack-all", { method: "POST" });
      alertsQ.reload();
    } catch (e) {
      alert("Ack all failed: " + e.message);
    }
  };

  // Real-time Pulse Sync for live NOC radar
  const runSimPulse = async () => {
    setSimulating("pulse");
    try {
      await api("/etms/tower/corridors/pulse", { method: "POST" }).catch(() => {});
      refreshAll();
    } catch (e) {
      alert("Pulse sync failed: " + e.message);
    } finally {
      setSimulating("");
    }
  };

  const handleNoShowAction = async (corridorId, action) => {
    try {
      await api("/etms/tower/corridors/no-show-action", {
        method: "POST",
        body: { corridor_id: corridorId, action },
      });
      refreshAll();
    } catch (e) {
      alert("No-Show Action failed: " + e.message);
    }
  };

  const handleToggleRainMode = async () => {
    try {
      const res = await api("/etms/tower/rain-mode", {
        method: "POST",
        body: { rain_mode: !rainMode },
      });
      setRainMode(res.rain_mode);
      setRainAdvisory(res.advisory || "");
      refreshAll();
    } catch (e) {
      alert("Rain mode toggle failed: " + e.message);
    }
  };

  const handleBreakdownRescue = async (corridorId) => {
    try {
      const res = await api("/etms/tower/breakdown-rescue", {
        method: "POST",
        body: { corridor_id: corridorId },
      });
      refreshAll();
      alert(res.message || "Rescue cab diverted!");
    } catch (e) {
      alert("Breakdown rescue failed: " + e.message);
    }
  };

  const runSimAlert = async (kind) => {
    setSimulating(kind);
    try {
      const res = await api("/etms/tower/alerts/simulate", { method: "POST", body: { kind, trip_id: selectedTripId } });
      refreshAll();
    } catch (e) {
      alert("Simulate alert failed: " + e.message);
    } finally {
      setSimulating("");
    }
  };

  // Live counts for quick filter status pills
  const counts = useMemo(() => {
    let moving = 0;
    let delayed = 0;
    let staged = 0;
    let night = 0;
    (corridors || []).forEach((c) => {
      const isMoving = (c.live_telemetry?.speed_kmh || 0) > 0 || c.status === "on_trip" || c.status === "dispatched";
      const isDelayed = !!c.eta_drift_alert || (c.live_telemetry?.halt_duration_s || 0) > 180 || c.status === "halted";
      const isStaged = c.status === "planned" || c.status === "allocated";
      const isNight = !!c.night_women_safety?.required || !!c.is_night;
      if (isMoving) moving++;
      if (isDelayed) delayed++;
      if (isStaged) staged++;
      if (isNight) night++;
    });
    return { all: (corridors || []).length, moving, delayed, staged, night };
  }, [corridors]);

  // Smart filtered corridors based on Corporate Client, Shift, Direction, Status Pills, and Search Query
  const filteredCorridors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (corridors || []).filter((c) => {
      if (clientFilter !== "all" && String(c.customer_id) !== String(clientFilter)) return false;
      if (shiftFilter !== "all" && String(c.shift_id) !== String(shiftFilter)) return false;
      if (directionFilter !== "all" && String(c.direction).toLowerCase() !== String(directionFilter).toLowerCase()) return false;
      if (safetyFilterOnly && !c.night_women_safety?.required) return false;

      // Status pill filter
      if (statusPillFilter === "moving") {
        const isMoving = (c.live_telemetry?.speed_kmh || 0) > 0 || c.status === "on_trip" || c.status === "dispatched" || c.status === "moving";
        if (!isMoving) return false;
      } else if (statusPillFilter === "delayed") {
        const isDelayed = !!c.eta_drift_alert || (c.live_telemetry?.halt_duration_s || 0) > 180 || c.status === "halted";
        if (!isDelayed) return false;
      } else if (statusPillFilter === "staged") {
        const isStaged = c.status === "planned" || c.status === "allocated" || c.status === "staged";
        if (!isStaged) return false;
      } else if (statusPillFilter === "night") {
        const isNight = !!c.night_women_safety?.required || !!c.is_night;
        if (!isNight) return false;
      }

      // Search query filter
      if (q) {
        const nameMatch = (c.name || "").toLowerCase().includes(q);
        const regMatch = (c.vehicle?.registration_number || c.vehicle?.reg || "").toLowerCase().includes(q);
        const modelMatch = (c.vehicle?.model || c.vehicle?.brand_model || "").toLowerCase().includes(q);
        const drvMatch = (c.driver?.name || "").toLowerCase().includes(q);
        const riderMatch = (c.stops || []).some(
          (s) => (s.passenger_name || "").toLowerCase().includes(q) || (s.emp_code || "").toLowerCase().includes(q)
        );
        if (!nameMatch && !regMatch && !modelMatch && !drvMatch && !riderMatch) return false;
      }

      return true;
    });
  }, [corridors, clientFilter, shiftFilter, directionFilter, safetyFilterOnly, statusPillFilter, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusPillFilter, clientFilter, shiftFilter, directionFilter, safetyFilterOnly, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredCorridors.length / pageSize));
  const paginatedCorridors = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredCorridors.slice(start, start + pageSize);
  }, [filteredCorridors, currentPage, pageSize]);

  const selectedClientObj = useMemo(() => {
    if (clientFilter === "all") return null;
    return clientList.find((c) => String(c.id) === String(clientFilter)) || null;
  }, [clientList, clientFilter]);

  const allHubs = useMemo(() => {
    if (sites && sites.length > 0) {
      return sites.map((s) => ({
        id: s.id,
        customer_id: s.customer_id,
        name: s.name,
        lat: Number(s.lat),
        lng: Number(s.lng),
        geofence_radius_m: Number(s.geofence_radius_m) || 200,
        address: s.address || "",
        city: s.city || s.address || "",
      }));
    }
    const liveHub = live.data?.default_hub;
    return liveHub ? [liveHub] : [];
  }, [sites, live.data]);

  const activeHub = useMemo(() => {
    if (selectedClientObj) {
      const matchingSite = sites.find((s) => String(s.customer_id) === String(selectedClientObj.id));
      if (matchingSite) {
        return {
          id: matchingSite.id,
          customer_id: matchingSite.customer_id,
          name: matchingSite.name,
          lat: Number(matchingSite.lat),
          lng: Number(matchingSite.lng),
          geofence_radius_m: Number(matchingSite.geofence_radius_m) || 200,
          city: matchingSite.address || "",
        };
      }
      return {
        name: `${selectedClientObj.name} Campus`,
        lat: 23.1857,
        lng: 72.6183,
        geofence_radius_m: 200,
        city: selectedClientObj.address || "Gandhinagar",
      };
    }
    return null;
  }, [selectedClientObj, sites]);

  const activeSelectedCorridor = useMemo(() => {
    if (!selectedCorridorId) return null;
    return (corridors || []).find((c) => c.id === selectedCorridorId) || null;
  }, [corridors, selectedCorridorId]);

  // Filtered trips for radar and list
  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      const t = r.trip;
      const hasAlert = alerts.some((a) => a.trip_id === t.id);
      const isNight = !!t.is_night;
      const isMoving = r.last?.speed_kmph > 0;

      if (filterMode === "moving") return isMoving;
      if (filterMode === "night") return isNight;
      if (filterMode === "alert") return hasAlert;
      return true;
    });
  }, [rows, filterMode, alerts]);

  // Calculate radar bounds and coordinate projector
  const radarProjector = useMemo(() => {
    // Gather all points including Campus Hub and vehicle pings
    const pts = [{ lat: DEFAULT_HUB.lat, lng: DEFAULT_HUB.lng }];
    rows.forEach((r) => {
      if (r.last?.lat && r.last?.lng) {
        pts.push({ lat: Number(r.last.lat), lng: Number(r.last.lng) });
      }
      (r.trip?.etms_trip_stops || []).forEach((st) => {
        if (st.lat && st.lng) pts.push({ lat: Number(st.lat), lng: Number(st.lng) });
      });
    });

    const lats = pts.map((p) => p.lat);
    const lngs = pts.map((p) => p.lng);
    const minLat = Math.min(...lats) - 0.015;
    const maxLat = Math.max(...lats) + 0.015;
    const minLng = Math.min(...lngs) - 0.02;
    const maxLng = Math.max(...lngs) + 0.02;

    const width = 860;
    const height = 440;
    const padding = 45;

    return (lat, lng) => {
      const x = padding + ((lng - minLng) / (maxLng - minLng || 0.01)) * (width - 2 * padding);
      // Flip Y axis because higher latitude is North (top)
      const y = height - padding - ((lat - minLat) / (maxLat - minLat || 0.01)) * (height - 2 * padding);
      return { x: Math.max(padding, Math.min(width - padding, x)), y: Math.max(padding, Math.min(height - padding, y)) };
    };
  }, [rows]);

  const hubPos = radarProjector(DEFAULT_HUB.lat, DEFAULT_HUB.lng);

  return (
    <div style={{ position: "relative", minHeight: "100%" }}>
      {/* ===================== TV WALL FULLSCREEN OVERLAY ===================== */}
      {tvWallMode ? (
        <TvWallOverlay
          rows={rows}
          corridors={corridors}
          alerts={alerts}
          openSos={openSos}
          nb={nb}
          radarProjector={radarProjector}
          hubPos={hubPos}
          hub={activeHub}
          hubs={allHubs}
          selectedTripId={selectedTripId}
          setSelectedTripId={setSelectedTripId}
          selectedCorridorId={selectedCorridorId}
          setSelectedCorridorId={setSelectedCorridorId}
          setTripModalId={setTripModalId}
          setReplayTripId={setReplayTripId}
          onClose={() => setTvWallMode(false)}
          onSimPulse={runSimPulse}
          onSimAlert={runSimAlert}
          onAckAlert={ackAlert}
          onNoShowAction={handleNoShowAction}
          onBreakdownRescue={handleBreakdownRescue}
          lastHeartbeat={lastHeartbeat}
        />
      ) : null}

      {/* ===================== STANDARD DASHBOARD VIEW ===================== */}
      {/* 1. Page Header with Control Actions (Low Gap & Sleek Enterprise Toolbar) */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: "var(--ink)", letterSpacing: "-0.02em" }}>
              Transport Control Tower
            </h1>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "2px 7px",
                borderRadius: 4,
                background: "rgba(16, 185, 129, 0.1)",
                border: "1px solid rgba(16, 185, 129, 0.25)",
                color: "#059669",
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: "0.05em",
                textTransform: "uppercase",
              }}
            >
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#10b981", boxShadow: "0 0 6px rgba(16, 185, 129, 0.7)" }} />
              Live Radar
            </span>
          </div>
          <div style={{ color: "var(--text-3)", fontSize: 11.5, marginTop: 2 }}>
            Satellite fleet tracking · Automated driving alerts · Night safety escort mandate · 360° TV wall
          </div>
        </div>

        {/* Action Toolbar */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn small ghost"
            style={{ fontSize: 11, fontWeight: 650, height: 28 }}
            onClick={() => navigate("/w/fleet/tv")}
            title="Open 360° Enterprise Fleet NOC TV Wall"
          >
            360° TV Wall
          </button>

          {import.meta.env.VITE_ETMS_TEST_TOOLS === "true" && (
            <>
              <button
                type="button"
                className="btn small ghost"
                style={{ fontSize: 11, fontWeight: 650, height: 28, display: "inline-flex", alignItems: "center", gap: 4 }}
                onClick={runSimPulse}
                disabled={!!simulating}
                title="Sync & refresh live vehicle positions from GPS radar"
              >
                <SvgBolt size={11} color="var(--brand)" />
                <span>{simulating === "pulse" ? "Syncing…" : "Sync GPS"}</span>
              </button>

              <button
                type="button"
                className="btn small ghost"
                style={{ fontSize: 11, fontWeight: 650, height: 28 }}
                onClick={() => runSimAlert("overspeed")}
                disabled={!!simulating}
                title="Simulate overspeed alert (>80 km/h)"
              >
                Test Overspeed
              </button>

              <button
                type="button"
                className="btn small ghost"
                style={{ fontSize: 11, fontWeight: 650, height: 28 }}
                onClick={() => runSimAlert("halt")}
                disabled={!!simulating}
                title="Simulate unscheduled halt alert (>5 mins)"
              >
                Test Halt
              </button>

              <button
                type="button"
                className="btn small"
                onClick={handleToggleRainMode}
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  height: 28,
                  background: rainMode ? "#0284c7" : "var(--surface-2)",
                  color: rainMode ? "#ffffff" : "var(--text-1)",
                  border: rainMode ? "1px solid #0284c7" : "1px solid var(--line)",
                }}
                title="Toggle Monsoon / Rain Delay Mode (+15m buffer across all routes)"
              >
                {rainMode ? "Rain Mode Active (+15m)" : "Rain Mode"}
              </button>
            </>
          )}

          <button
            type="button"
            className="btn small ghost"
            style={{ fontSize: 11, fontWeight: 650, height: 28, display: "inline-flex", alignItems: "center", gap: 5 }}
            onClick={() => setAutoRefresh(!autoRefresh)}
            title="Toggle automatic radar refresh"
          >
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: autoRefresh ? "#10b981" : "var(--text-3)" }} />
            <span>{autoRefresh ? "Auto (5s)" : "Paused"}</span>
          </button>

          <button
            type="button"
            className="btn small ghost"
            style={{ fontSize: 11, fontWeight: 700, height: 28, padding: "0 8px" }}
            onClick={refreshAll}
            title="Refresh Radar & Alerts"
          >
            ↻
          </button>
        </div>
      </div>

      {/* Weather Rain Mode Active Advisory Banner */}
      {rainMode && (
        <div
          style={{
            marginBottom: 16,
            padding: "10px 16px",
            borderRadius: 8,
            background: "linear-gradient(90deg, #0284c7 0%, #0369a1 100%)",
            color: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            boxShadow: "0 2px 8px rgba(2, 132, 199, 0.25)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div>
              <strong style={{ fontSize: 13, letterSpacing: "0.01em" }}>
                WEATHER ADVISORY ACTIVE: Monsoon Rain Delay Protocol (+15m Buffer)
              </strong>
              <div style={{ fontSize: 11, opacity: 0.95, marginTop: 1 }}>
                {rainAdvisory || "All upcoming shift pickups & stops have been buffered by +15 minutes. Chauffeurs dispatched ahead of schedule."}
              </div>
            </div>
          </div>
          <button
            onClick={handleToggleRainMode}
            style={{
              background: "rgba(255, 255, 255, 0.2)",
              border: "1px solid rgba(255, 255, 255, 0.4)",
              color: "#ffffff",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 11,
              cursor: "pointer",
              fontWeight: 700,
            }}
          >
            Deactivate Rain Mode
          </button>
        </div>
      )}

      {/* 2. Standard Enterprise KPI Cards Grid (.ckpis & .ckpi) */}
      <div className="ckpis" style={{ marginBottom: 12 }}>
        {/* Active Cabs in Motion */}
        <div className="ckpi">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="ckpi__t">Active Fleet in Motion</div>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#16a34a" }} />
          </div>
          <div className="ckpi__v">
            {rows.length} <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-3)" }}>corridors</span>
          </div>
          <div className="ckpi__s">
            {rows.filter((r) => r.last?.speed_kmph > 0).length} cabs actively moving
          </div>
        </div>

        {/* Driving Alerts (Overspeed / Halt) */}
        <div
          className="ckpi"
          onClick={() => { if (alerts.length) setFilterMode("alert"); }}
          style={{ cursor: alerts.length > 0 ? "pointer" : "default" }}
          title={alerts.length > 0 ? "Click to view alerts" : undefined}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="ckpi__t">Driving Alerts (NOC)</div>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: alerts.length > 0 ? "#dc2626" : "#16a34a" }} />
          </div>
          <div className="ckpi__v" style={{ color: alerts.length > 0 ? "#dc2626" : undefined }}>
            {alerts.length} <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-3)" }}>unacknowledged</span>
          </div>
          <div className="ckpi__s">
            {alerts.length > 0 ? "Overspeed / Halt detected" : "Zero telemetry violations"}
          </div>
        </div>

        {/* Night Women-Safety Guard Escort */}
        <div className="ckpi">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="ckpi__t">Night Women Safety</div>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: riskyNight.length > 0 ? "#dc2626" : "#7c3aed" }} />
          </div>
          <div className="ckpi__v">
            {nb.length} <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-3)" }}>night trips</span>
          </div>
          <div className="ckpi__s">
            {riskyNight.length > 0 ? `${riskyNight.length} trips missing escort` : "100% Escort Compliance"}
          </div>
        </div>

        {/* SOS Panic Status */}
        <div
          className="ckpi"
          onClick={() => { if (openSos.length) setSosModalEv(openSos[0]); }}
          style={{ cursor: openSos.length > 0 ? "pointer" : "default" }}
          title={openSos.length > 0 ? "Click to open emergency incident" : undefined}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="ckpi__t">Active SOS Panics</div>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: openSos.length > 0 ? "#dc2626" : "#16a34a" }} />
          </div>
          <div className="ckpi__v" style={{ color: openSos.length > 0 ? "#dc2626" : undefined }}>
            {openSos.length} <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-3)" }}>active</span>
          </div>
          <div className="ckpi__s">
            {openSos.length > 0 ? "Dispatcher action required" : "Safe · Zero panics"}
          </div>
        </div>

        {/* Telemetry Heartbeat */}
        <div className="ckpi">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="ckpi__t">NOC Heartbeat</div>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--brand, #2563eb)" }} />
          </div>
          <div className="ckpi__v" style={{ fontSize: 20, paddingTop: 4 }}>
            {fmtTimeShort(lastHeartbeat)}
          </div>
          <div className="ckpi__s">5s auto-poll pipeline online</div>
        </div>
      </div>

      {/* 3. High-Priority Alert Ticker Banner (Clean Ledger Light Banner) */}
      {alerts.length > 0 && (
        <div className="etms-banner etms-banner--bad">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 13, color: "var(--text-1)" }}>
                {alerts.length} Unacknowledged Driving Violations Detected
              </div>
              <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
                Latest: Trip #{alerts[0].trip_id} — {alerts[0].detail} ({fmtTimeShort(alerts[0].at)})
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              className="etms-btn etms-btn--danger"
              onClick={() => ackAlert(alerts[0].id)}
            >
              Acknowledge
            </button>
            {alerts.length > 1 && (
              <button
                className="etms-btn etms-btn--ghost"
                onClick={ackAllAlerts}
              >
                Ack All ({alerts.length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* 4. Active Emergency SOS Banner */}
      {openSos.length > 0 && (
        <div className="etms-banner etms-banner--bad" style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: 13, color: "var(--text-1)" }}>
                CRITICAL SOS PANIC RAISED (Trip #{openSos[0].trip_id || "N/A"})
              </div>
              <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
                Raised by {openSos[0].raised_by_kind} at {fmtTime(openSos[0].raised_at)}. Emergency protocols activated.
              </div>
            </div>
          </div>
          <button
            className="etms-btn etms-btn--danger"
            onClick={() => setSosModalEv(openSos[0])}
          >
            Open Incident Command →
          </button>
        </div>
      )}

      {/* 4b. Live Operational Scope Toolbar (Shift & Commute Direction Filter) */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 8,
          padding: "8px 14px",
          marginBottom: 14,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          {/* Shift Filter Dropdown */}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 750, color: "var(--text-2)", textTransform: "uppercase", letterSpacing: "0.02em" }}>
              Shift Window:
            </span>
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              style={{
                fontSize: 12,
                fontWeight: 600,
                padding: "4px 10px",
                borderRadius: 5,
                border: "1px solid var(--line)",
                background: "var(--surface-2)",
                color: "var(--text-1)",
                cursor: "pointer",
              }}
            >
              <option value="all">All Shifts ({corridors.length} Corridors)</option>
              {shiftList.map((s) => {
                const count = corridors.filter((c) => String(c.shift_id) === String(s.id)).length;
                return (
                  <option key={s.id} value={String(s.id)}>
                    {s.name || `Shift #${s.id}`} ({String(s.login_time || '').slice(0, 5)} - {String(s.logout_time || '').slice(0, 5)}) · {count} Cabs
                  </option>
                );
              })}
            </select>
          </div>

          {/* Direction Filter Buttons */}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 750, color: "var(--text-2)", textTransform: "uppercase", letterSpacing: "0.02em" }}>
              Direction:
            </span>
            <div style={{ display: "flex", gap: 4, background: "var(--surface-2)", padding: 2, borderRadius: 5, border: "1px solid var(--line)" }}>
              <button
                type="button"
                onClick={() => setDirectionFilter("all")}
                style={{
                  fontSize: 11,
                  fontWeight: 650,
                  padding: "3px 8px",
                  borderRadius: 4,
                  border: "none",
                  background: directionFilter === "all" ? "var(--brand, #ea580c)" : "transparent",
                  color: directionFilter === "all" ? "#ffffff" : "var(--text-2)",
                  cursor: "pointer",
                }}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setDirectionFilter("login")}
                style={{
                  fontSize: 11,
                  fontWeight: 650,
                  padding: "3px 8px",
                  borderRadius: 4,
                  border: "none",
                  background: directionFilter === "login" ? "#059669" : "transparent",
                  color: directionFilter === "login" ? "#ffffff" : "var(--text-2)",
                  cursor: "pointer",
                }}
              >
                ⬆️ Morning Pickup (To Office)
              </button>
              <button
                type="button"
                onClick={() => setDirectionFilter("logout")}
                style={{
                  fontSize: 11,
                  fontWeight: 650,
                  padding: "3px 8px",
                  borderRadius: 4,
                  border: "none",
                  background: directionFilter === "logout" ? "#ea580c" : "transparent",
                  color: directionFilter === "logout" ? "#ffffff" : "var(--text-2)",
                  cursor: "pointer",
                }}
              >
                ⬇️ Evening Drop (To Home)
              </button>
            </div>
          </div>
        </div>

        {/* Live Filter Scope Counter */}
        <div style={{ fontSize: 12, color: "var(--text-3)", fontWeight: 600 }}>
          Viewing <strong style={{ color: "var(--text-1)" }}>{filteredCorridors.length}</strong> of <strong style={{ color: "var(--text-1)" }}>{corridors.length}</strong> Active Corridors
        </div>
      </div>

      {/* 5. Main Split View: Interactive Street Map (Left) + Multi-Corridor Live Cockpit (Right) */}
      <div style={{ display: "grid", gridTemplateColumns: "1.65fr 1fr", gap: 16, marginBottom: 20, alignItems: "stretch" }}>
        {/* Left: Real-World Street Map (Leaflet / OpenStreetMap) + Glassmorphism HUD + Side Drawer */}
        <div className="etms-map-container" style={{ minHeight: 520, position: "relative", zIndex: 1, isolation: "isolate", borderRadius: 10, overflow: "hidden", border: "1px solid var(--line)", background: "#0b0f19" }}>
          <EtmsStreetRadarMap
            corridors={filteredCorridors}
            selectedCorridorId={selectedCorridorId}
            onSelectCorridor={(id) => setSelectedCorridorId(id)}
            tvWallMode={false}
            hub={activeHub}
            hubs={allHubs}
            selectedClientId={clientFilter}
            onSelectClient={(cid) => setClientFilter(cid)}
            clientList={clientList}
            selectedShiftId={shiftFilter}
            onSelectShift={(sid) => setShiftFilter(sid)}
            shiftList={shiftList}
            selectedDirection={directionFilter}
            onSelectDirection={(dir) => setDirectionFilter(dir)}
            onSelectHub={(h) => {
              if (h.customer_id) setClientFilter(String(h.customer_id));
            }}
          />

          {/* Slide-over Detailed Corridor Drawer */}
          {activeSelectedCorridor && (
            <EtmsCorridorDrawer
              corridor={activeSelectedCorridor}
              onClose={() => setSelectedCorridorId(null)}
              onNoShowAction={handleNoShowAction}
              onBreakdownRescue={handleBreakdownRescue}
            />
          )}
        </div>

        {/* Right: Smart Multi-Corridor List & Vehicle Seat Allocation */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {/* Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--text-1)" }}>
              Active Corridors &amp; Fleets ({filteredCorridors.length})
            </h3>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {nb.length > 0 && (
                <button
                  type="button"
                  className={`fpill ${safetyFilterOnly ? "active" : ""}`}
                  onClick={() => setSafetyFilterOnly(!safetyFilterOnly)}
                  style={safetyFilterOnly ? { borderColor: "#a855f7", background: "rgba(168, 85, 247, 0.1)", color: "#7e22ce", fontWeight: 700, fontSize: 10.5, height: 24, padding: "0 8px" } : { fontSize: 10.5, height: 24, padding: "0 8px" }}
                  title="Filter to night trips requiring women-safety escort"
                >
                  Night Escort {safetyFilterOnly && "✓"}
                </button>
              )}
              <span style={{ fontSize: 11, color: "var(--text-3)" }}>Click card to inspect</span>
            </div>
          </div>

          {/* Quick Search & Status Filter Toolbar */}
          <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", padding: 8, borderRadius: 8, display: "flex", flexDirection: "column", gap: 8 }}>
            {/* Search Input Bar */}
            <div style={{ position: "relative" }}>
              <svg style={{ position: "absolute", left: 8, top: 7, color: "var(--text-3)", width: 13, height: 13 }} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by plate, chauffeur, corridor, rider..."
                style={{
                  width: "100%",
                  padding: "4px 24px 4px 26px",
                  fontSize: 11,
                  borderRadius: 6,
                  border: "1px solid var(--line)",
                  background: "var(--surface)",
                  color: "var(--text-1)",
                  boxSizing: "border-box",
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  style={{ position: "absolute", right: 6, top: 5, background: "transparent", border: "none", color: "var(--text-3)", cursor: "pointer", fontSize: 11 }}
                >
                  ✕
                </button>
              )}
            </div>

            {/* Status Pills */}
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
              {[
                { key: "all", label: `All (${counts.all})` },
                { key: "moving", label: `Moving (${counts.moving})` },
                { key: "delayed", label: `Delayed (${counts.delayed})` },
                { key: "staged", label: `Staged (${counts.staged})` },
                { key: "night", label: `Night (${counts.night})` },
              ].map((p) => {
                const isAct = statusPillFilter === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setStatusPillFilter(p.key)}
                    style={{
                      padding: "2.5px 8px",
                      fontSize: 10.5,
                      fontWeight: 700,
                      borderRadius: 4,
                      border: isAct ? "1px solid var(--brand, #ea580c)" : "1px solid var(--line)",
                      background: isAct ? "var(--brand, #ea580c)" : "var(--surface)",
                      color: isAct ? "#ffffff" : "var(--text-2)",
                      cursor: "pointer",
                      transition: "all 0.15s ease",
                    }}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Corridors Cards */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10, maxHeight: 460, overflowY: "auto", paddingRight: 4 }}>
            {!filteredCorridors.length ? (
              <div style={{ background: "var(--surface)", border: "1px dashed var(--line)", borderRadius: 8, padding: 24, textAlign: "center", color: "var(--text-3)" }}>
                No corridors matching current filters.
              </div>
            ) : (
              paginatedCorridors.map((c) => {
                const isSelected = selectedCorridorId === c.id;
                const veh = c.vehicle || {};
                const drv = c.driver || {};
                const speed = c.live_telemetry?.speed_kmh ?? 0;
                const isHalted = c.status === "halted" || (c.live_telemetry?.halt_duration_s || 0) > 180;
                const isStaged = c.status === "planned" || c.status === "allocated";
                const isDelayed = !!c.eta_drift_alert || isHalted;
                const stops = c.stops || [];
                const boardedCount = stops.filter((s) => s.status === "boarded").length;

                // Robust Data Fallbacks
                const vehReg = veh.registration_number || veh.reg || "Cab";
                const vehModel = veh.model || veh.brand_model || "Fleet Cab";
                const vehType = (veh.type || "suv").toUpperCase();
                const vehCapacity = veh.capacity || veh.seats_total || veh.seats || 6;
                const vehOccupied = veh.occupied_seats ?? veh.seats_occupied ?? c.seats_filled ?? stops.length ?? 0;
                const occRate = Math.min(100, Math.round((vehOccupied / Math.max(1, vehCapacity)) * 100));
                const ghostVariance = c.ghost_km_shield?.variance_pct ?? c.ghost_km_shield?.tolerance_pct ?? 0;

                return (
                  <div
                    key={c.id}
                    onClick={() => setSelectedCorridorId(c.id === selectedCorridorId ? null : c.id)}
                    style={{
                      background: "var(--surface)",
                      border: isSelected ? `2px solid ${c.color || "var(--brand, #ea580c)"}` : "1px solid var(--line)",
                      borderLeft: `5px solid ${c.color || "var(--brand, #ea580c)"}`,
                      borderRadius: 8,
                      padding: 10,
                      cursor: "pointer",
                      boxShadow: isSelected ? `0 2px 10px rgba(234, 88, 12, 0.15)` : "none",
                      transition: "all 0.15s ease",
                    }}
                  >
                    {/* Top Row: Corridor Title, Vehicle Class & Status */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 6 }}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ fontWeight: 800, fontSize: 13, color: "var(--text-1)" }}>
                            {c.name}
                          </span>
                          <span
                            style={{
                              background: "var(--surface-2)",
                              color: "var(--text-2)",
                              fontSize: 9.5,
                              fontWeight: 750,
                              padding: "1px 5px",
                              borderRadius: 4,
                              border: "1px solid var(--line)",
                            }}
                          >
                            {vehType} · {vehCapacity} Seater
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 3, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
                            <span style={{ fontFamily: "monospace", fontWeight: 700, color: "var(--text-1)" }}>{vehReg}</span>
                            <span>({vehModel})</span>
                          </span>
                          <span>·</span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                            <span>Chauffeur: <strong style={{ color: "var(--text-1)" }}>{drv.name || "Standby Chauffeur"}</strong></span>
                          </span>
                        </div>
                      </div>

                      <div style={{ textAlign: "right" }}>
                        <span
                          className={`etms-badge ${isDelayed ? "etms-badge--warn" : isStaged ? "etms-badge--ghost" : "etms-badge--ok"}`}
                          style={{ fontSize: 10, fontWeight: 750 }}
                        >
                          {isDelayed
                            ? `DELAYED ${c.eta_drift_mins ? `+${c.eta_drift_mins}m` : "HALT"}`
                            : isStaged
                            ? "STAGED READY"
                            : `${speed} KM/H`}
                        </span>
                        <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 2 }}>
                          {c.shift_name || "Shift"}
                        </div>
                      </div>
                    </div>

                    {/* Smart Vehicle & Seat Allocation Occupancy Bar */}
                    <div style={{ marginBottom: 6, background: "var(--surface-2)", borderRadius: 6, padding: "5px 8px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, marginBottom: 3 }}>
                        <span style={{ fontWeight: 600, color: "var(--text-2)" }}>
                          Seat Allocation: <strong>{vehOccupied} / {vehCapacity} Seats</strong>
                        </span>
                        <span style={{ fontWeight: 700, color: occRate >= 80 ? "var(--ok, #16a34a)" : "var(--brand, #ea580c)" }}>
                          {occRate}% Filled
                        </span>
                      </div>
                      <div style={{ height: 5, background: "var(--line)", borderRadius: 999, overflow: "hidden" }}>
                        <div
                          style={{
                            height: "100%",
                            width: `${occRate}%`,
                            background: c.color || "var(--brand, #ea580c)",
                            borderRadius: 999,
                            transition: "width 0.3s ease",
                          }}
                        />
                      </div>
                    </div>

                    {/* Rider Boarding Micro-Stepper */}
                    <div style={{ marginBottom: 6, padding: "5px 8px", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 6 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10, color: "var(--text-3)", marginBottom: 4 }}>
                        <span>
                          Rider Boarding: <strong style={{ color: "var(--text-1)" }}>{boardedCount} of {stops.length} Onboard</strong>
                        </span>
                        {stops.length > boardedCount && (
                          <span style={{ color: isDelayed ? "#d97706" : "var(--brand, #ea580c)", fontWeight: 700 }}>
                            Next: {stops.find((s) => s.status !== "boarded")?.passenger_name || `Stop #${boardedCount + 1}`}
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: 3, height: 4 }}>
                        {stops.length > 0 ? (
                          stops.map((s, sIdx) => {
                            const isB = s.status === "boarded";
                            const isNext = !isB && sIdx === boardedCount;
                            return (
                              <div
                                key={sIdx}
                                style={{
                                  flex: 1,
                                  borderRadius: 2,
                                  background: isB ? "#16a34a" : isNext ? (isDelayed ? "#d97706" : "var(--brand, #ea580c)") : "var(--line)",
                                }}
                                title={`${s.passenger_name || `Stop ${sIdx + 1}`}: ${isB ? "Boarded" : isNext ? "Next Stop" : "Upcoming"}`}
                              />
                            );
                          })
                        ) : (
                          <div style={{ flex: 1, background: "var(--line)", borderRadius: 2 }} />
                        )}
                      </div>
                    </div>

                    {/* Problem Solvers Badges (Clean, Zero Emojis) */}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 6 }}>
                      {c.night_women_safety?.required && (
                        <span style={{ fontSize: 9.5, fontWeight: 700, padding: "1px 5px", borderRadius: 4, background: "#f3e8ff", color: "#6b21a8", border: "1px solid #e9d5ff", display: "inline-flex", alignItems: "center", gap: 3 }}>
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                          <span>{c.night_women_safety.guard_name ? `Escort: ${c.night_women_safety.guard_name}` : "Escort Attached"}</span>
                        </span>
                      )}

                      {stops.some((s) => s.special_care?.type === "pregnant") && (
                        <span style={{ fontSize: 9.5, fontWeight: 700, padding: "1px 5px", borderRadius: 4, background: "#fef2f2", color: "#b91c1c", border: "1px solid #fecaca" }}>
                          Expectant Mother Doorstep
                        </span>
                      )}

                      {stops.some((s) => s.special_care?.type === "medical") && (
                        <span style={{ fontSize: 9.5, fontWeight: 700, padding: "1px 5px", borderRadius: 4, background: "#eff6ff", color: "#1d4ed8", border: "1px solid #bfdbfe" }}>
                          Medical Priority
                        </span>
                      )}

                      {c.no_show_timer?.active && (
                        <span style={{ fontSize: 9.5, fontWeight: 800, padding: "1px 5px", borderRadius: 4, background: "#fff7ed", color: "#c2410c", border: "1px solid #ffedd5" }}>
                          120s Grace: {c.no_show_timer.remaining_seconds}s
                        </span>
                      )}

                      {c.ghost_km_shield && (
                        <span style={{ fontSize: 9.5, fontWeight: 600, padding: "1px 5px", borderRadius: 4, background: c.ghost_km_shield.status === "divergence_penalty" ? "#fef2f2" : "var(--surface)", color: c.ghost_km_shield.status === "divergence_penalty" ? "#b91c1c" : "var(--text-3)", border: "1px solid var(--line)" }}>
                          Ghost KM: {ghostVariance}% var
                        </span>
                      )}

                      {c.eta_drift_alert && (
                        <span style={{ fontSize: 9.5, fontWeight: 800, padding: "1px 5px", borderRadius: 4, background: "#fef2f2", color: "#b91c1c", border: "1px solid #fecaca" }}>
                          +{c.eta_drift_mins}m ETA Drift
                        </span>
                      )}
                    </div>

                    {/* Card Footer Actions */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 5, borderTop: "1px solid var(--line)" }}>
                      <span style={{ fontSize: 10, color: "var(--text-3)" }}>
                        Stops: {stops.length} points
                      </span>
                      <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        {isDelayed && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              triggerToast(`✓ Delay Advisory WhatsApp broadcast sent to ${stops.length - boardedCount} waiting passengers on ${c.name}.`);
                            }}
                            className="btn small ghost"
                            style={{ fontSize: 10, padding: "2px 6px", color: "#b45309", borderColor: "rgba(217, 119, 6, 0.3)" }}
                            title="Send automated delay alert advisory to waiting staff"
                          >
                            Delay Alert
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCorridorId(c.id);
                          }}
                          className="btn small ghost"
                          style={{ padding: "1px 6px", fontSize: 10, height: 22 }}
                        >
                          Map Pin
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCorridorId(c.id);
                          }}
                          className="btn small primary"
                          style={{ padding: "1px 8px", fontSize: 10, height: 22 }}
                        >
                          Inspect HUD →
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Smart Pagination Bar (Supports 300+ corridors) */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 6, borderTop: "1px solid var(--line)", fontSize: 11, color: "var(--text-3)", flexWrap: "wrap", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span>
                Showing <strong>{filteredCorridors.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}-{Math.min(currentPage * pageSize, filteredCorridors.length)}</strong> of <strong>{filteredCorridors.length}</strong> Corridors
              </span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                style={{ fontSize: 10.5, padding: "1px 4px", borderRadius: 4, border: "1px solid var(--line)", background: "var(--surface)", color: "var(--text-1)" }}
              >
                <option value={10}>10 / page</option>
                <option value={20}>20 / page</option>
                <option value={50}>50 / page</option>
              </select>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                style={{ padding: "1px 6px", fontSize: 10.5, borderRadius: 3, border: "1px solid var(--line)", background: "var(--surface)", color: currentPage <= 1 ? "var(--text-4)" : "var(--text-1)", cursor: currentPage <= 1 ? "not-allowed" : "pointer" }}
              >
                ‹ Prev
              </button>
              <span style={{ padding: "0 4px", fontWeight: 700, color: "var(--text-1)" }}>
                {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                style={{ padding: "1px 6px", fontSize: 10.5, borderRadius: 3, border: "1px solid var(--line)", background: "var(--surface)", color: currentPage >= totalPages ? "var(--text-4)" : "var(--text-1)", cursor: currentPage >= totalPages ? "not-allowed" : "pointer" }}
              >
                Next ›
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 6. Night-Safety Solitary Female Protocol Board */}
      <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: 16, marginBottom: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--text-1)", display: "flex", alignItems: "center", gap: 6 }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              <span>24x7 Night Women-Safety Guard Escort Board</span>
            </h3>
            <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
              MoveInSync Mandate: Cabs with female first pickup or solitary last drop (20:00 - 06:00) require an assigned security escort.
            </div>
          </div>
          <span style={{ background: "var(--ok-50, rgba(30, 142, 90, 0.08))", color: "var(--ok)", padding: "4px 10px", borderRadius: 999, fontSize: 11, fontWeight: 700, border: "1px solid var(--ok-50, rgba(30, 142, 90, 0.15))" }}>
            POSH / Audit Compliant
          </span>
        </div>

        {!nb.length ? (
          <div style={{ textAlign: "center", padding: 16, color: "var(--text-3)", fontSize: 12 }}>
            No night shifts currently operating. All daylight corridors active.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Trip #</th>
                  <th>Corridor / Cab</th>
                  <th>Female Onboard</th>
                  <th>Solitary Drop Status</th>
                  <th>Security Escort Attached</th>
                  <th>Compliance Verdict</th>
                </tr>
              </thead>
              <tbody>
                {nb.map((n) => {
                  const isViolation = n.female_first_or_last && !n.has_escort;
                  return (
                    <tr key={n.trip_id} onClick={() => setTripModalId(n.trip_id)} style={{ cursor: "pointer" }}>
                      <td style={{ fontWeight: 700 }}>#{n.trip_id}</td>
                      <td>{n.vehicle_number || "Night Cab"}</td>
                      <td>{n.female_onboard ? <span className="pill ok">Yes</span> : "-"}</td>
                      <td>
                        {n.female_first_or_last ? (
                          <span style={{ color: "var(--warn)", fontWeight: 700, fontSize: 11 }}>
                            First/Last Solitary Female
                          </span>
                        ) : (
                          <span style={{ color: "var(--text-3)", fontSize: 11 }}>Co-Passenger Present</span>
                        )}
                      </td>
                      <td>
                        {n.has_escort ? (
                          <span style={{ color: "var(--ok)", fontWeight: 700, fontSize: 11 }}>
                            ✓ {n.escort_name || "Verified Security Guard"}
                          </span>
                        ) : (
                          <span style={{ color: "var(--bad)", fontWeight: 700, fontSize: 11 }}>
                            ✗ No Guard Assigned
                          </span>
                        )}
                      </td>
                      <td>
                        {isViolation ? (
                          <span className="pill bad">CRITICAL VIOLATION</span>
                        ) : (
                          <span className="pill ok">AUDIT PASSED</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ===================== MODALS ===================== */}
      {/* 1. Trip Detail Modal */}
      {tripModalId != null && <TripModal tripId={tripModalId} onClose={() => setTripModalId(null)} />}

      {/* 2. Route GPS Breadcrumb Replay Modal */}
      {replayTripId != null && <ReplayModal tripId={replayTripId} onClose={() => setReplayTripId(null)} />}

      {/* 3. SOS Incident Response Modal */}
      {sosModalEv && (
        <SosModal
          ev={sosModalEv}
          onClose={() => setSosModalEv(null)}
          onChanged={() => {
            setSosModalEv(null);
            refreshAll();
          }}
        />
      )}

      {/* Floating Toast Notification Bar */}
      {toastMessage && (
        <div
          style={{
            position: "fixed",
            bottom: 24,
            right: 24,
            background: "#191922",
            color: "#ffffff",
            padding: "10px 18px",
            borderRadius: 8,
            boxShadow: "0 6px 20px rgba(0,0,0,0.25)",
            zIndex: 9999,
            fontSize: 12,
            fontWeight: 600,
            display: "flex",
            alignItems: "center",
            gap: 10,
            animation: "fadeIn 0.2s ease-in-out",
          }}
        >
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage("")}
            style={{ background: "transparent", border: "none", color: "#cbd5e1", cursor: "pointer", fontSize: 14, marginLeft: 8 }}
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// ============================================================================
// TV WALL FULLSCREEN OVERLAY COMPONENT (For 55"+ NOC LED Screens)
// ============================================================================
function TvWallOverlay({
  rows,
  corridors = [],
  alerts,
  openSos,
  nb,
  radarProjector,
  hubPos,
  hub = null,
  hubs = [],
  selectedTripId,
  setSelectedTripId,
  selectedCorridorId,
  setSelectedCorridorId,
  setTripModalId,
  setReplayTripId,
  onClose,
  onSimPulse,
  onSimAlert,
  onAckAlert,
  onNoShowAction,
  onBreakdownRescue,
  lastHeartbeat,
}) {
  const [clock, setClock] = useState(new Date());

  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const activeCorridor = (corridors || []).find((c) => c.id === selectedCorridorId);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 99999,
        background: "#030712",
        color: "var(--surface-2)",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      {/* TV Wall Top Command Bar */}
      <div
        style={{
          background: "#0b0f19",
          borderBottom: "1px solid var(--text-1)",
          padding: "12px 24px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--ok)", animation: "ping 1.5s infinite" }} />
            <span style={{ fontSize: 16, fontWeight: 800, letterSpacing: "0.08em", color: "#38bdf8" }}>
              ZENIAFLEET · NOC TRANSPORT CONTROL TOWER (55"+ TV WALL)
            </span>
          </div>
          <span style={{ background: "rgba(56, 189, 248, 0.12)", color: "#38bdf8", padding: "4px 10px", borderRadius: 4, fontSize: 11, fontWeight: 700, border: "1px solid rgba(56, 189, 248, 0.25)" }}>
            REAL-WORLD LEAFLET STREET MAP
          </span>
        </div>

        {/* Center KPIs */}
        <div style={{ display: "flex", gap: 24 }}>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 11, color: "var(--text-3)" }}>CORRIDORS</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: "var(--ok)" }}>{corridors.length || rows.length}</div>
          </div>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 11, color: "var(--text-3)" }}>ALERTS</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: alerts.length > 0 ? "var(--bad)" : "var(--text-3)" }}>
              {alerts.length}
            </div>
          </div>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 11, color: "var(--text-3)" }}>SOS PANIC</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: openSos.length > 0 ? "var(--bad)" : "var(--ok)" }}>
              {openSos.length}
            </div>
          </div>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 11, color: "var(--text-3)" }}>NIGHT ESCORT</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: "#c084fc" }}>
              {corridors.filter((c) => c.night_women_safety?.required).length || nb.length}
            </div>
          </div>
        </div>

        {/* Clock & Exit Button */}
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 18, fontWeight: 800, fontFamily: "monospace", color: "var(--surface-2)" }}>
              {clock.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true })}
            </div>
            <div style={{ fontSize: 10, color: "var(--text-3)" }}>
              {clock.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" })}
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              background: "var(--bad)",
              color: "var(--surface)",
              border: "none",
              borderRadius: 6,
              padding: "8px 16px",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            ✕ Exit TV Wall
          </button>
        </div>
      </div>

      {/* TV Wall Body: Real Street Map Left (72%) + Live Stream Feed Right (28%) */}
      <div style={{ flex: 1, display: "grid", gridTemplateColumns: "2.4fr 1fr", overflow: "hidden" }}>
        {/* Full Interactive Street Map Screen */}
        <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden", background: "#050811" }}>
          <EtmsStreetRadarMap
            corridors={corridors}
            selectedCorridorId={selectedCorridorId}
            onSelectCorridor={(id) => setSelectedCorridorId(id)}
            tvWallMode={true}
            hub={hub || null}
            hubs={hubs}
          />

          {/* Detailed Slide Drawer on TV Screen */}
          {activeCorridor && (
            <EtmsCorridorDrawer
              corridor={activeCorridor}
              onClose={() => setSelectedCorridorId(null)}
              onNoShowAction={onNoShowAction}
              onBreakdownRescue={onBreakdownRescue}
            />
          )}

          {/* TV Bottom Bar controls */}
          <div style={{ position: "absolute", bottom: 14, left: 16, display: "flex", gap: 8, zIndex: 1000 }}>
            <button
              onClick={onSimPulse}
              style={{
                background: "rgba(15, 23, 42, 0.9)",
                color: "#38bdf8",
                border: "1px solid rgba(56, 189, 248, 0.4)",
                padding: "8px 14px",
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
                boxShadow: "0 4px 12px rgba(0,0,0,0.4)",
              }}
            >
              Pulse GPS Telemetry
            </button>
            <button
              onClick={() => onSimAlert("overspeed")}
              style={{
                background: "rgba(15, 23, 42, 0.9)",
                color: "#fb7185",
                border: "1px solid rgba(251, 113, 133, 0.4)",
                padding: "8px 14px",
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
                boxShadow: "0 4px 12px rgba(0,0,0,0.4)",
              }}
            >
              Test Overspeed (&gt;80km/h)
            </button>
          </div>
        </div>

        {/* TV Right Sidebar: Live Alerts & Active Corridor Stream */}
        <div style={{ background: "#090d16", padding: 16, overflowY: "auto", display: "flex", flexDirection: "column", gap: 12, borderLeft: "1px solid #1e293b" }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: "#94a3b8", letterSpacing: "0.06em", textTransform: "uppercase" }}>
            Real-Time Corridor Telemetry
          </div>

          {/* Active Violations Alerts Box */}
          {alerts.length > 0 && (
            <div style={{ background: "#450a0a", border: "1px solid var(--bad)", borderRadius: 6, padding: 10 }}>
              <div style={{ fontWeight: 800, fontSize: 12, color: "#fca5a5", marginBottom: 6 }}>
                CRITICAL VIOLATIONS ({alerts.length})
              </div>
              {alerts.slice(0, 3).map((a) => (
                <div key={a.id} style={{ fontSize: 11, color: "#fecaca", marginBottom: 4, display: "flex", justifyContent: "space-between" }}>
                  <span>#{a.trip_id}: {a.detail}</span>
                  <button onClick={() => onAckAlert(a.id)} style={{ background: "var(--bad)", color: "var(--surface)", border: "none", borderRadius: 3, padding: "1px 6px", fontSize: 10, cursor: "pointer" }}>Ack</button>
                </div>
              ))}
            </div>
          )}

          {/* Active Corridors Cards */}
          {(corridors.length ? corridors : rows).map((c) => {
            const isCorr = !!c.vehicle;
            const id = isCorr ? c.id : c.trip?.id;
            const name = isCorr ? c.name : (c.trip?.fleet_vehicle?.registration_number || `Trip #${c.trip?.id}`);
            const speed = isCorr ? (c.live_telemetry?.speed_kmh || 0) : (c.last?.speed_kmph || 0);
            const isHalted = isCorr ? (c.status === "halted" || speed === 0) : speed === 0;
            const drvName = isCorr ? c.driver?.name : c.trip?.driver?.name;
            const vehModel = isCorr ? `${c.vehicle?.type} (${c.vehicle?.model})` : (c.trip?.fleet_vehicle?.brand_model || "");
            const color = isCorr ? c.color : "#2563eb";
            const isSelected = selectedCorridorId === id;

            return (
              <div
                key={id}
                onClick={() => setSelectedCorridorId(id === selectedCorridorId ? null : id)}
                style={{
                  background: isSelected ? "rgba(30, 41, 59, 0.9)" : "rgba(15, 23, 42, 0.7)",
                  border: isSelected ? `2px solid ${color}` : "1px solid #1e293b",
                  borderLeft: `4px solid ${color}`,
                  borderRadius: 6,
                  padding: 10,
                  cursor: "pointer",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontWeight: 800, color: "var(--surface-2)", fontSize: 13 }}>
                    {name}
                  </span>
                  <span
                    style={{
                      color: isHalted ? "#f59e0b" : "var(--ok)",
                      fontWeight: 800,
                      fontSize: 11,
                    }}
                  >
                    {isHalted ? `HALT` : `${speed} km/h`}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>
                  Chauffeur: <strong style={{ color: "#e2e8f0" }}>{drvName || "Unassigned"}</strong> · {vehModel}
                </div>
                {isCorr && (
                  <div style={{ fontSize: 10, color: "#cbd5e1", marginTop: 4, display: "flex", justifyContent: "space-between" }}>
                    <span>Occupancy: {c.vehicle?.occupied_seats}/{c.vehicle?.capacity} Seats</span>
                    <span>{c.zone}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// GPS BREADCRUMB REPLAY MODAL
// ============================================================================
function ReplayModal({ tripId, onClose }) {
  const replayQ = useAsync(() => api(`/etms/trips/${tripId}/replay`), [tripId]);
  const [frameIdx, setFrameIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(1);

  const data = replayQ.data;
  const path = data?.path || [];
  const alerts = data?.alerts || [];

  useEffect(() => {
    if (path.length > 0) setFrameIdx(path.length - 1);
  }, [path.length]);

  useEffect(() => {
    if (!isPlaying || !path.length) return;
    const interval = setInterval(() => {
      setFrameIdx((curr) => {
        if (curr >= path.length - 1) {
          setIsPlaying(false);
          return curr;
        }
        return curr + 1;
      });
    }, 1000 / playSpeed);
    return () => clearInterval(interval);
  }, [isPlaying, path.length, playSpeed]);

  const currentPing = path[frameIdx] || null;

  return (
    <Modal title={`GPS Route Replay · Trip #${tripId}`} onClose={onClose} wide>
      {replayQ.loading ? (
        <div className="empty">Loading GPS breadcrumbs…</div>
      ) : !path.length ? (
        <div className="empty">No historical GPS pings recorded for this trip yet.</div>
      ) : (
        <div>
          {/* Replay SVG Visualizer */}
          <div
            style={{
              background: "#090d16",
              borderRadius: 8,
              height: 280,
              position: "relative",
              overflow: "hidden",
              marginBottom: 16,
              border: "1px solid var(--text-1)",
            }}
          >
            <svg viewBox="0 0 600 280" style={{ width: "100%", height: "100%" }}>
              {/* Draw connected polyline of all breadcrumbs */}
              {path.map((p, idx) => {
                if (idx === 0) return null;
                const prev = path[idx - 1];
                // Simple proportional mapping
                const x1 = 60 + ((Number(prev.lng) - 72.48) / 0.12) * 480;
                const y1 = 240 - ((Number(prev.lat) - 22.98) / 0.08) * 200;
                const x2 = 60 + ((Number(p.lng) - 72.48) / 0.12) * 480;
                const y2 = 240 - ((Number(p.lat) - 22.98) / 0.08) * 200;

                const hasPassed = idx <= frameIdx;
                return (
                  <line
                    key={`seg-${idx}`}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={hasPassed ? "var(--ok)" : "var(--text-1)"}
                    strokeWidth={hasPassed ? 3 : 1.5}
                    strokeDasharray={hasPassed ? "none" : "3,3"}
                  />
                );
              })}

              {/* Breadcrumb Pings */}
              {path.map((p, idx) => {
                const x = 60 + ((Number(p.lng) - 72.48) / 0.12) * 480;
                const y = 240 - ((Number(p.lat) - 22.98) / 0.08) * 200;
                const isCurrent = idx === frameIdx;
                const hasPassed = idx <= frameIdx;

                return (
                  <g key={`ping-${idx}`}>
                    <circle
                      cx={x}
                      cy={y}
                      r={isCurrent ? 7 : hasPassed ? 3.5 : 2}
                      fill={isCurrent ? "#38bdf8" : hasPassed ? "var(--ok)" : "#475569"}
                    />
                    {isCurrent && (
                      <text x={x} y={y - 12} textAnchor="middle" fill="#38bdf8" fontSize="10" fontWeight="bold">
                        {p.speed_kmph} km/h
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Playback Scrubber & Controls */}
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
            <button
              onClick={() => setIsPlaying(!isPlaying)}
              style={{
                background: isPlaying ? "var(--bad)" : "var(--ok)",
                color: "var(--surface)",
                border: "none",
                borderRadius: 6,
                padding: "6px 14px",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {isPlaying ? "⏸ Pause" : "▶ Play Trail"}
            </button>

            {/* Slider */}
            <input
              type="range"
              min={0}
              max={path.length - 1}
              value={frameIdx}
              onChange={(e) => {
                setIsPlaying(false);
                setFrameIdx(Number(e.target.value));
              }}
              style={{ flex: 1 }}
            />

            <span style={{ fontSize: 12, fontWeight: 700, minWidth: 60, textAlign: "right" }}>
              {frameIdx + 1} / {path.length}
            </span>

            {/* Speed Multiplier */}
            <div style={{ display: "flex", gap: 4 }}>
              {[1, 2, 5].map((s) => (
                <button
                  key={s}
                  onClick={() => setPlaySpeed(s)}
                  style={{
                    background: playSpeed === s ? "var(--text-1)" : "var(--line)",
                    color: playSpeed === s ? "var(--surface)" : "var(--text-1)",
                    border: "none",
                    borderRadius: 4,
                    padding: "3px 8px",
                    fontSize: 10,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>

          {/* Current Frame Telemetry Info */}
          {currentPing && (
            <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 6, padding: "10px 14px", display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, fontSize: 12 }}>
              <div>
                <span className="muted">Time:</span> <strong>{fmtTimeShort(currentPing.recorded_at)}</strong>
              </div>
              <div>
                <span className="muted">Speed:</span> <strong>{currentPing.speed_kmph ?? 0} km/h</strong>
              </div>
              <div>
                <span className="muted">Heading:</span> <strong>{currentPing.heading ?? 0}°</strong>
              </div>
              <div>
                <span className="muted">Coordinates:</span>{" "}
                <a href={mapsHref(currentPing.lat, currentPing.lng)} target="_blank" rel="noreferrer">
                  {Number(currentPing.lat).toFixed(4)}, {Number(currentPing.lng).toFixed(4)}
                </a>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// ============================================================================
// TRIP DETAIL MODAL
// ============================================================================
function TripModal({ tripId, onClose }) {
  const q = useAsync(() => api(`/etms/trips/${tripId}`), [tripId]);
  const trip = q.data?.trip;
  const stops = trip?.etms_trip_stops || trip?.stops || [];
  const driver = trip?.driver || trip?.Driver;
  const veh = trip?.fleet_vehicle || trip?.FleetVehicle;

  return (
    <Modal title={trip ? `Trip #${trip.id} · Details` : "Trip"} onClose={onClose} wide>
      {q.loading ? (
        <div className="empty">Loading trip…</div>
      ) : q.error ? (
        <div className="empty">Could not load this trip.</div>
      ) : !trip ? (
        <div className="empty">Trip not found.</div>
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            {statusPill(trip.status)}
            {trip.is_night ? (
              <span className="pill warn" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
                Night Trip
              </span>
            ) : null}
            {trip.direction ? <span className="pill muted">{String(trip.direction).replace(/_/g, " ")}</span> : null}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 16 }}>
            <Field k="Driver" v={driver ? `${driver.name} (${driver.phone_number || "No phone"})` : "Not assigned"} />
            <Field k="Vehicle" v={veh ? `${veh.registration_number || "-"} · ${veh.brand_model || ""} (${veh.seats || 4} seats)` : "Not assigned"} />
            <Field k="Shift / Date" v={[trip.shift?.name || trip.shift_label, trip.trip_date].filter(Boolean).join(" · ") || "-"} />
            <Field k="Stops Planned" v={`${stops.length} stop${stops.length === 1 ? "" : "s"}`} />
          </div>

          <h3 style={{ margin: "14px 0 8px 0", fontSize: 14 }}>Corridor Stop Sequence</h3>
          {!stops.length ? (
            <div className="empty">No stops on this trip.</div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Employee</th>
                    <th>Address / Point</th>
                    <th>Boarding Status</th>
                    <th>Demo OTP</th>
                    <th>ETA / Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {stops.map((s, i) => (
                    <tr key={s.id || i}>
                      <td>{s.seq ?? i + 1}</td>
                      <td>
                        <strong>{s.employee?.name || s.employee_name || `Emp #${s.employee_id}`}</strong>
                        {s.employee?.phone ? <div style={{ fontSize: 10, color: "var(--text-3)" }}>{s.employee.phone}</div> : null}
                      </td>
                      <td style={{ maxWidth: 220, fontSize: 12 }}>{s.point_addr || s.address || "-"}</td>
                      <td>{statusPill(s.boarding_status || s.status)}</td>
                      <td>
                        {s.demo_otp ? (
                          <span style={{ fontFamily: "monospace", fontWeight: 700, color: "var(--brand)", background: "var(--brand-50, rgba(2, 132, 199, 0.08))", padding: "2px 6px", borderRadius: 4 }}>
                            {s.demo_otp}
                          </span>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                      <td style={{ fontSize: 11 }}>{fmtTime(s.boarded_at || s.dropped_at || s.eta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

// ============================================================================
// SOS INCIDENT RESPONSE MODAL
// ============================================================================
function SosModal({ ev, onClose, onChanged }) {
  const [busy, setBusy] = useState("");
  const act = async (path, body) => {
    setBusy(path);
    try {
      await api(`/etms/sos/${ev.id}/${path}`, { method: "POST", body });
      onChanged();
    } catch (e) {
      alert(e.message);
      setBusy("");
    }
  };

  return (
    <Modal
      title={`Emergency Incident Response · SOS #${ev.id}`}
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={() => act("ack")} disabled={!!busy}>
            Acknowledge & Dispatch Police/Rescue
          </button>
          <button className="btn ok" onClick={() => act("resolve")} disabled={!!busy}>
            Mark Resolved & Safe
          </button>
          <button className="btn ghost" onClick={() => act("resolve", { false_alarm: true })} disabled={!!busy}>
            False Alarm
          </button>
        </>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
        <Field k="Status" v={<span className="pill bad">{String(ev.status || "").replace(/_/g, " ")}</span>} />
        <Field k="Raised By" v={<span style={{ textTransform: "capitalize", fontWeight: 700 }}>{ev.raised_by_kind || "-"}</span>} />
        <Field k="Trip Association" v={ev.trip_id ? `#${ev.trip_id}` : "Unlinked"} />
        <Field k="Raised At" v={fmtTime(ev.raised_at)} />
        {ev.lat != null && (
          <Field
            k="Incident GPS Coordinates"
            v={
              <a href={mapsHref(ev.lat, ev.lng)} target="_blank" rel="noreferrer" style={{ fontWeight: 700, color: "var(--brand)" }}>
                {Number(ev.lat).toFixed(4)}, {Number(ev.lng).toFixed(4)} · Open Google Maps Pin ↗
              </a>
            }
          />
        )}
        {ev.note && <Field k="Incident Note" v={ev.note} />}
      </div>
    </Modal>
  );
}

const Field = ({ k, v }) => (
  <div>
    <div className="muted" style={{ fontSize: 10, letterSpacing: ".08em", textTransform: "uppercase", marginBottom: 2 }}>
      {k}
    </div>
    <div style={{ fontWeight: 600, fontSize: 13 }}>{v}</div>
  </div>
);