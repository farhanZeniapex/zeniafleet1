import React, { useState, useMemo } from "react";
import { statusPill, VehicleBadge, fmtPhone, EscortPill } from "../_shared.jsx";
import EtmsTripLeafletMap from "../EtmsTripLeafletMap.jsx";
import {
  SvgKey,
  SvgClock,
  SvgCheck,
  SvgCross,
  SvgCar,
  SvgWarning,
  SvgMap,
  SvgMessage,
  SvgCopy,
} from "./DispatcherIcons.jsx";

const NO_SHOW_WAIT_SECS = 120;

function formatStopEta(stop, detail, allStops) {
  const raw = stop?.eta || stop?.pickup_time;
  const dir = String(detail?.direction || detail?.trip_type || "").toUpperCase();
  const isOut = dir === "OUT" || dir === "LOGOUT";

  if (isOut) {
    const shiftTime = String(detail?.etms_shift?.logout_time || detail?.etms_shift?.end_time || "19:00");
    const m = shiftTime.match(/(\d{1,2}):(\d{2})/);
    const shiftEndMins = m ? (Number(m[1]) * 60 + Number(m[2])) : (19 * 60);
    const parsed = raw ? new Date(raw) : null;
    const isValidDate = parsed && !Number.isNaN(parsed.getTime());

    // If stored ETA is clearly before the evening shift end (e.g. 16:36 vs 19:00), anchor to 19:01 + stop offset
    if (!isValidDate || (parsed.getHours() * 60 + parsed.getMinutes()) < shiftEndMins) {
      const firstRaw = allStops?.[0]?.eta || allStops?.[0]?.pickup_time;
      const firstParsed = firstRaw ? new Date(firstRaw) : null;
      let offsetMins = Math.max(0, (Number(stop?.seq || 1) - 1) * 5);
      if (isValidDate && firstParsed && !Number.isNaN(firstParsed.getTime())) {
        const diff = Math.round((parsed.getTime() - firstParsed.getTime()) / 60000);
        if (diff >= 0 && diff <= 240) offsetMins = diff;
      }
      const totalMins = shiftEndMins + 1 + offsetMins;
      const hh = Math.floor(totalMins / 60) % 24;
      const mm = totalMins % 60;
      const d = new Date();
      d.setHours(hh, mm, 0, 0);
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
  }

  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function parseSmartAudit(stop, isMidRoute) {
  const norm = String(stop?.boarding_status || "").toLowerCase();
  const raw = String(stop?.no_show_reason || "").trim();

  if (isMidRoute) {
    let loc = "Intermediate Drop";
    if (/metro/i.test(raw)) loc = "Metro Station";
    else if (/kudasan/i.test(raw)) loc = "Kudasan Rd";
    else if (/sargasan/i.test(raw)) loc = "Sargasan";
    else if (/raysan/i.test(raw)) loc = "Raysan Circle";
    else if (raw) {
      const match = raw.match(/\(([^)]+)\)/);
      if (match) loc = match[1].replace(/junction|cross|road/gi, "").trim();
    }

    return {
      title: loc,
      badge: "Off-Campus Drop",
      bg: "#fef3c7",
      border: "#fde68a",
      color: "#92400e",
      full: raw ? `Mid-Route Drop: ${raw}` : "Deboarded mid-route before reaching office campus",
    };
  }

  if (norm === "stranded") {
    let dist = "Halted en-route";
    const m = raw.match(/([0-9.]+\s*km)/i);
    if (m) dist = `${m[1]} to Campus`;

    return {
      title: dist,
      badge: "Relief Needed",
      bg: "#fee2e2",
      border: "#fca5a5",
      color: "#991b1b",
      full: raw || "Vehicle breakdown reported. Relief vehicle requested.",
    };
  }

  if (norm === "relief_awaited") {
    return {
      title: "Relief Assigned",
      badge: "Relief En-Route",
      bg: "#e0f2fe",
      border: "#bae6fd",
      color: "#0369a1",
      full: raw || "Primary cab halted; relief cab en-route to transfer passengers.",
    };
  }

  if (norm === "transferred_to_rescue") {
    return {
      title: "Handover Done",
      badge: "Transferred",
      bg: "#d1fae5",
      border: "#6ee7b7",
      color: "#065f46",
      full: raw || "Passenger successfully transferred to relief rescue vehicle.",
    };
  }

  if (norm === "no_show") {
    return {
      title: "Unreachable (3 Calls)",
      badge: "120s Expired",
      bg: "#f1f5f9",
      border: "#cbd5e1",
      color: "#475569",
      full: raw || "Passenger unreachable after 120s wait at geofenced stop point.",
    };
  }

  if (norm === "dropped") {
    return {
      title: "Campus Reached",
      badge: "Safe Drop",
      bg: "#ecfdf5",
      border: "#a7f3d0",
      color: "#15803d",
      full: "Verified dropped safely inside campus hub geofence boundary.",
    };
  }

  return null;
}

export default function DispatcherActiveCockpit({
  detail,
  site = null,
  nowTs = Date.now(),
  onClose,
  onAction,
  onBoardStop,
  onNoShowStop,
  onMidDropStop,
  simulatingGps = false,
  onSimulateGps,
}) {
  const [viewTab, setViewTab] = useState("manifest"); // "manifest" | "map" | "split"
  const [mapMode, setMapMode] = useState("street"); // "street" | "topo"
  const [demoMenuOpen, setDemoMenuOpen] = useState(false);

  const stops = useMemo(() => {
    return [...(detail?.etms_trip_stops || [])].sort((a, b) => a.seq - b.seq);
  }, [detail]);

  // Map coordinates projection for topology grid mode
  const activeMapData = useMemo(() => {
    if (!detail) return null;
    const validStops = stops.filter((s) => s.lat != null && s.lng != null);
    if (!validStops.length) return null;

    const allPts = validStops.map((s) => ({ lat: Number(s.lat), lng: Number(s.lng) }));
    const lats = allPts.map((p) => p.lat);
    const lngs = allPts.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);

    const latSpan = Math.max(maxLat - minLat, 0.02);
    const lngSpan = Math.max(maxLng - minLng, 0.02);

    const PADDING = 36;
    const WIDTH = 480;
    const HEIGHT = 300;

    const project = (lat, lng) => ({
      x: Math.round(PADDING + ((Number(lng) - minLng) / lngSpan) * (WIDTH - PADDING * 2)),
      y: Math.round(HEIGHT - PADDING - ((Number(lat) - minLat) / latSpan) * (HEIGHT - PADDING * 2)),
    });

    const stopsWithPos = validStops.map((s) => ({ ...s, pos: project(s.lat, s.lng) }));

    let pathD = "";
    if (stopsWithPos.length > 0) {
      pathD = `M ${stopsWithPos[0].pos.x} ${stopsWithPos[0].pos.y}`;
      for (let i = 1; i < stopsWithPos.length; i++) {
        const prev = stopsWithPos[i - 1].pos;
        const curr = stopsWithPos[i].pos;
        const midX = (prev.x + curr.x) / 2;
        const midY = (prev.y + curr.y) / 2;
        pathD += ` Q ${midX} ${midY} ${curr.x} ${curr.y}`;
      }
    }

    const nextPending = stopsWithPos.find((s) => s.boarding_status === "pending") || stopsWithPos[stopsWithPos.length - 1];
    const vehPos = nextPending ? { x: nextPending.pos.x - 12, y: nextPending.pos.y - 10 } : stopsWithPos[0]?.pos;

    return { WIDTH, HEIGHT, stopsWithPos, pathD, vehPos, nextPending };
  }, [detail, stops]);

  if (!detail) return null;

  // Responsive, locked column table for manifest stops
  const renderManifestTable = (isSplit = false) => (
    <div
      style={{
        overflowX: "hidden",
        maxHeight: isSplit ? 240 : undefined,
        overflowY: isSplit ? "auto" : undefined,
        border: "1px solid var(--line)",
        borderRadius: 6,
      }}
    >
      <table
        className="w-full table-auto"
        style={{
          width: "100%",
          tableLayout: "auto",
          borderCollapse: "collapse",
          fontSize: 11.5,
          background: "var(--surface)",
        }}
      >
        <thead>
          <tr style={{ background: "var(--surface-2)", borderBottom: "1px solid var(--line)", height: 30 }}>
            <th className="pl-4 w-10" style={{ width: 38, textAlign: "center", padding: "4px 6px 4px 14px" }}>#</th>
            <th style={{ padding: "4px 8px", textAlign: "left" }}>Passenger</th>
            <th style={{ padding: "4px 8px", textAlign: "left" }}>Stop Point</th>
            <th style={{ padding: "4px 8px", textAlign: "left" }}>Status &amp; OTP</th>
            <th className="pr-4" style={{ padding: "4px 14px 4px 8px", textAlign: "right", whiteSpace: "nowrap" }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {stops.map((s) => {
            let remainingSecs = 0;
            if (s.wait_started_at && s.boarding_status === "pending") {
              const elapsed = Math.floor((nowTs - new Date(s.wait_started_at).getTime()) / 1000);
              remainingSecs = Math.max(0, NO_SHOW_WAIT_SECS - elapsed);
            }
            const isMidRoute = s.boarding_status === "dropped" && Boolean(s.is_mid_route || s.no_show_reason?.toLowerCase().includes("mid-route"));
            const audit = parseSmartAudit(s, isMidRoute);

            return (
              <tr
                key={s.id}
                style={{
                  borderBottom: "1px solid var(--line)",
                  background: remainingSecs > 0 ? "rgba(245, 158, 11, 0.06)" : undefined,
                }}
              >
                {/* 1. Seq */}
                <td className="pl-4" style={{ textAlign: "center", fontWeight: 700, color: "var(--text-3)", verticalAlign: "middle", padding: "6px 6px 6px 14px" }}>
                  {s.seq}
                </td>

                {/* 2. Passenger & Escort Badge */}
                <td style={{ padding: "6px 8px", verticalAlign: "middle" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                    <span style={{ fontWeight: 700, color: "var(--text-1)" }}>
                      {s.etms_employee?.name || `Passenger #${s.employee_id}`}
                    </span>
                    {s.etms_employee?.gender === "F" && <EscortPill label="ESCORT" />}
                  </div>
                  <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 2, whiteSpace: "nowrap" }}>
                    {s.etms_employee?.emp_code || `EMP-${s.employee_id}`} · {fmtPhone(s.etms_employee?.phone)}
                  </div>
                </td>

                {/* 3. Stop Address & ETA */}
                <td style={{ padding: "6px 8px", verticalAlign: "middle" }}>
                  <div style={{ fontWeight: 550, color: "var(--text-1)", lineHeight: 1.25 }} title={s.point_addr}>
                    {s.point_addr || "-"}
                  </div>
                  <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 2, whiteSpace: "nowrap" }}>
                    ETA: <strong>{formatStopEta(s, detail, stops)}</strong>
                  </div>
                </td>

                {/* 4. Status & Clean Monospace OTP Chip */}
                <td style={{ padding: "6px 8px", verticalAlign: "middle" }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, alignItems: "flex-start" }}>
                    {statusPill(s.boarding_status, isMidRoute)}

                    {/* Monospace Boarding OTP chip under status */}
                    {s.demo_otp && s.boarding_status === "pending" && (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                          fontSize: 10.5,
                          fontWeight: 700,
                          letterSpacing: "0.04em",
                          padding: "1px 6px",
                          borderRadius: 4,
                          background: "#f1f5f9",
                          border: "1px solid #cbd5e1",
                          color: "#0f172a",
                          marginTop: 2,
                        }}
                      >
                        OTP {s.demo_otp}
                      </span>
                    )}

                    {audit && (
                      <div
                        title={audit.full}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          padding: "1px 6px",
                          borderRadius: 3,
                          background: audit.bg,
                          border: `1px solid ${audit.border}`,
                          color: audit.color,
                          fontSize: 9.5,
                          fontWeight: 600,
                          cursor: "help",
                        }}
                      >
                        <span>{audit.title}</span>
                      </div>
                    )}

                    {remainingSecs > 0 && (
                      <div style={{ fontSize: 10, color: "#d97706", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 3 }}>
                        <SvgClock size={10} color="#d97706" />
                        <span>Grace: {Math.floor(remainingSecs / 60)}:{String(remainingSecs % 60).padStart(2, "0")}</span>
                      </div>
                    )}
                  </div>
                </td>

                {/* 5. Action Buttons (Locked width with right padding) */}
                <td className="pr-4" style={{ textAlign: "right", padding: "6px 14px 6px 8px", verticalAlign: "middle", whiteSpace: "nowrap" }}>
                  {s.boarding_status === "pending" && (
                    <div style={{ display: "inline-flex", gap: 4, alignItems: "center", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn small"
                        style={{ background: "#10b981", color: "#fff", fontWeight: 700, fontSize: 10.5, padding: "3px 8px" }}
                        disabled={!["dispatched", "on_trip"].includes(detail.status)}
                        onClick={() => onBoardStop(s)}
                        title="Enter passenger OTP"
                      >
                        <SvgKey size={10} color="#fff" />
                        <span style={{ marginLeft: 3 }}>Board</span>
                      </button>

                      {remainingSecs > 0 ? (
                        <button
                          type="button"
                          className="btn small"
                          style={{ background: "rgba(217, 122, 6, 0.1)", color: "#b45309", border: "1px solid #fde68a", fontSize: 10, padding: "3px 6px", fontWeight: 700 }}
                          disabled
                        >
                          {remainingSecs}s
                        </button>
                      ) : s.wait_started_at ? (
                        <button
                          type="button"
                          className="btn small"
                          style={{ background: "#ef4444", color: "#fff", fontSize: 10, padding: "3px 6px", fontWeight: 700 }}
                          onClick={() => onNoShowStop(s)}
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn small"
                          style={{ fontSize: 10, padding: "3px 6px" }}
                          disabled={!["dispatched", "on_trip"].includes(detail.status)}
                          onClick={() => onNoShowStop(s)}
                          title="Start 120s Grace Period"
                        >
                          No-Show
                        </button>
                      )}
                    </div>
                  )}

                  {s.boarding_status === "boarded" && (
                    <div style={{ display: "inline-flex", gap: 4, justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn small"
                        style={{ background: "#10b981", color: "#fff", fontSize: 10.5, padding: "3px 8px", fontWeight: 700 }}
                        onClick={() => onAction("drop-stop", s.id)}
                      >
                        Drop
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        style={{ background: "var(--surface-2)", border: "1px solid var(--line)", fontSize: 10, padding: "3px 6px" }}
                        onClick={() => onMidDropStop(s)}
                        title="Emergency early de-boarding"
                      >
                        Mid-Drop
                      </button>
                    </div>
                  )}

                  {s.boarding_status === "dropped" && !isMidRoute && (
                    <span style={{ fontSize: 10.5, color: "#16a34a", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 3 }}>
                      <SvgCheck size={11} color="#16a34a" /> Dropped
                    </span>
                  )}

                  {s.boarding_status === "no_show" && (
                    <span style={{ fontSize: 10, color: "#dc2626", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 3 }}>
                      <SvgCross size={10} color="#dc2626" /> No-Show
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        background: "var(--surface)",
        border: "1px solid var(--line)",
        borderRadius: 8,
        padding: "12px 14px",
        boxSizing: "border-box",
      }}
    >
      {/* 1. Header & View Tabs */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div
          style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}
          title={detail.slip_code ? `Route Code: ${detail.slip_code}` : undefined}
        >
          <span style={{ fontWeight: 800, fontSize: 14, color: "var(--ink)" }}>
            Trip #{detail.id} Cockpit
          </span>
          {statusPill(detail.status)}
        </div>

        {/* View Switcher: Manifest / Map / Split */}
        <div
          style={{
            display: "inline-flex",
            background: "var(--surface-2)",
            borderRadius: 5,
            padding: 2,
            border: "1px solid var(--line)",
            gap: 2,
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            onClick={() => setViewTab("manifest")}
            style={{
              padding: "2px 8px",
              fontSize: 11,
              fontWeight: viewTab === "manifest" ? 700 : 500,
              background: viewTab === "manifest" ? "#191922" : "transparent",
              color: viewTab === "manifest" ? "#ffffff" : "var(--text-2)",
              border: "none",
              borderRadius: 3,
              cursor: "pointer",
            }}
          >
            Manifest ({stops.length})
          </button>
          <button
            type="button"
            onClick={() => setViewTab("split")}
            style={{
              padding: "2px 8px",
              fontSize: 11,
              fontWeight: viewTab === "split" ? 700 : 500,
              background: viewTab === "split" ? "#191922" : "transparent",
              color: viewTab === "split" ? "#ffffff" : "var(--text-2)",
              border: "none",
              borderRadius: 3,
              cursor: "pointer",
            }}
          >
            Unified Split View
          </button>
        </div>

        {/* Header Right Actions: WhatsApp to Driver, Copy Link, Demo Tools & Close */}
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
          {/* 1-Click WhatsApp Driver (Zenia Theme Button) */}
          <button
            type="button"
            onClick={() => {
              const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3016";
              const link = `${origin}/m/driver?trip_id=${detail.id}`;
              const phone = detail.driver?.phone_number ? String(detail.driver.phone_number).replace(/\D/g, "") : "";
              const cleanPhone = phone.length === 10 ? `91${phone}` : phone;
              const shiftCode = detail.etms_shift?.code || "GEN";
              const veh = detail.fleet_vehicle?.registration_number || "";
              const msg = `*ZeniaFleet Driver Run Sheet*\nTrip #${detail.id} · Shift ${shiftCode} (${detail.direction})\nVehicle: ${veh}\nStops: ${stops.length} Passengers\n\n*Open Mobile Cockpit & GPS Navigation:*\n${link}`;
              const waUrl = cleanPhone
                ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(msg)}`
                : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
              window.open(waUrl, "_blank");
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              height: 24,
              padding: "0 8px",
              fontSize: 11,
              fontWeight: 600,
              background: "#191922",
              color: "#ffffff",
              border: "1px solid #191922",
              borderRadius: 4,
              cursor: "pointer",
            }}
            title="Send Run Sheet link to Driver on WhatsApp"
          >
            <SvgMessage size={11} color="#ffffff" />
            <span>WhatsApp</span>
          </button>

          {/* Copy Standalone Link */}
          <button
            type="button"
            onClick={() => {
              const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3016";
              const link = `${origin}/m/driver?trip_id=${detail.id}`;
              if (navigator?.clipboard?.writeText) {
                navigator.clipboard.writeText(link);
                alert(`✓ Copied Driver Link: ${link}`);
              } else {
                prompt("Driver Mobile Link:", link);
              }
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              height: 24,
              padding: "0 8px",
              fontSize: 11,
              fontWeight: 600,
              background: "var(--surface-2)",
              color: "var(--text-1)",
              border: "1px solid var(--line)",
              borderRadius: 4,
              cursor: "pointer",
            }}
            title="Copy standalone Driver Mobile Link"
          >
            <SvgCopy size={11} color="currentColor" />
            <span>Copy Link</span>
          </button>

          {detail.status === "on_trip" && (
            <div style={{ position: "relative" }}>
              <button
                type="button"
                onClick={() => setDemoMenuOpen((prev) => !prev)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  height: 24,
                  padding: "0 8px",
                  fontSize: 11,
                  fontWeight: 500,
                  background: "var(--surface-2)",
                  color: "var(--text-3)",
                  border: "1px solid var(--line)",
                  borderRadius: 4,
                  cursor: "pointer",
                }}
              >
                <span>Demo Tools</span>
                <span style={{ fontSize: 9 }}>▾</span>
              </button>

              {demoMenuOpen && (
                <div
                  style={{
                    position: "absolute",
                    top: "100%",
                    right: 0,
                    marginTop: 4,
                    background: "var(--surface)",
                    border: "1px solid var(--line)",
                    borderRadius: 6,
                    boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
                    padding: 4,
                    zIndex: 50,
                    minWidth: 180,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setDemoMenuOpen(false);
                      onSimulateGps();
                    }}
                    disabled={simulatingGps}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      padding: "6px 8px",
                      fontSize: 11,
                      fontWeight: 600,
                      background: "transparent",
                      border: "none",
                      borderRadius: 4,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      color: "var(--text-1)",
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <SvgCar size={12} color="var(--brand)" />
                    <span>{simulatingGps ? "Pinging Telemetry…" : "Simulate GPS Advance"}</span>
                  </button>
                </div>
              )}
            </div>
          )}


        </div>
      </div>

      {/* 2. Driver & Vehicle Information Bar (Strict Single Row, Clean 2nd Row) */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          background: "var(--surface-2)",
          padding: "6px 12px",
          borderRadius: 6,
          fontSize: 11,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
          <span style={{ color: "var(--text-3)", fontSize: 9.5, textTransform: "uppercase", fontWeight: 700 }}>Driver: </span>
          <strong>{detail.driver?.name || "Assigned Driver"}</strong>
          {detail.driver?.phone_number && (
            <span style={{ color: "var(--text-3)", fontSize: 10.5 }}>· {fmtPhone(detail.driver.phone_number)}</span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
          <span style={{ color: "var(--text-3)", fontSize: 9.5, textTransform: "uppercase", fontWeight: 700 }}>Vehicle: </span>
          <VehicleBadge
            reg={detail.fleet_vehicle?.registration_number}
            model={detail.fleet_vehicle?.brand_model || detail.vehicle_label}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <div>
            <span style={{ color: "var(--text-3)", fontSize: 9.5, textTransform: "uppercase", fontWeight: 700 }}>Shift: </span>
            <strong>{detail.etms_shift?.code || "GEN"}</strong> ({detail.direction})
          </div>
          {detail.is_night ? (
            <EscortPill label="ESCORT MANDATED" />
          ) : (
            <span style={{ color: "#16a34a", fontSize: 10, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 3 }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#10b981" }} /> Daylight
            </span>
          )}
        </div>
      </div>

      {/* 3. Emergency Breakdown / Auto-Rescue Alert Bar */}
      {(detail.status === "breakdown_halted" || detail.status === "rescue_dispatched") && (
        <div
          style={{
            background: detail.status === "rescue_dispatched" ? "rgba(2, 132, 199, 0.08)" : "rgba(239, 68, 68, 0.08)",
            border: `1.5px solid ${detail.status === "rescue_dispatched" ? "var(--brand)" : "#ef4444"}`,
            borderRadius: 6,
            padding: "8px 12px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <SvgWarning size={14} color={detail.status === "rescue_dispatched" ? "var(--brand)" : "#dc2626"} />
              <strong style={{ color: detail.status === "rescue_dispatched" ? "var(--brand)" : "#b91c1c", fontSize: 11.5 }}>
                {detail.status === "rescue_dispatched"
                  ? "RELIEF CAB EN-ROUTE TO TRANSFER PASSENGERS"
                  : "CRITICAL HALT: CAB BREAKDOWN REPORTED"}
              </strong>
            </div>
            <div style={{ fontSize: 10.5, color: "var(--text-2)", marginTop: 2 }}>
              {detail.status === "rescue_dispatched"
                ? "Relief Cab is en-route. Confirm passenger handover when reached."
                : "Cab stopped on road. Dispatch emergency relief vehicle to complete passenger commute."}
            </div>
          </div>

          <div style={{ display: "flex", gap: 6 }}>
            {detail.status === "breakdown_halted" && (
              <button
                type="button"
                className="btn small"
                style={{ background: "#ea580c", color: "#ffffff", fontWeight: 800, padding: "4px 10px", fontSize: 11 }}
                onClick={() => onAction("dispatch-rescue", detail.id)}
              >
                Dispatch Auto-Rescue
              </button>
            )}
            {detail.status === "rescue_dispatched" && (
              <button
                type="button"
                className="btn small"
                style={{ background: "#059669", color: "#ffffff", fontWeight: 800, padding: "4px 10px", fontSize: 11 }}
                onClick={() => onAction("confirm-handover", detail.id)}
              >
                Confirm Handover
              </button>
            )}
          </div>
        </div>
      )}

      {/* 4. Body: Manifest / Map / Split View */}
      {viewTab === "manifest" && renderManifestTable(false)}

      {viewTab === "map" && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-3)" }}>
              Live Telemetry Corridor
            </span>
            <div style={{ display: "inline-flex", background: "var(--surface-2)", borderRadius: 4, padding: 2, border: "1px solid var(--line)" }}>
              <button
                type="button"
                style={{
                  padding: "1px 6px",
                  fontSize: 10,
                  fontWeight: mapMode === "street" ? 700 : 500,
                  background: mapMode === "street" ? "#0f172a" : "transparent",
                  color: mapMode === "street" ? "#ffffff" : "var(--text-2)",
                  border: "none",
                  borderRadius: 3,
                  cursor: "pointer",
                }}
                onClick={() => setMapMode("street")}
              >
                Street Map
              </button>
              <button
                type="button"
                style={{
                  padding: "1px 6px",
                  fontSize: 10,
                  fontWeight: mapMode === "topo" ? 700 : 500,
                  background: mapMode === "topo" ? "#0f172a" : "transparent",
                  color: mapMode === "topo" ? "#ffffff" : "var(--text-2)",
                  border: "none",
                  borderRadius: 3,
                  cursor: "pointer",
                }}
                onClick={() => setMapMode("topo")}
              >
                Topology Grid
              </button>
            </div>
          </div>

          {mapMode === "street" ? (
            <EtmsTripLeafletMap
              detail={detail}
              height={320}
              site={site || detail.etms_site || null}
              onStopClick={(s) => onBoardStop(s)}
            />
          ) : (
            activeMapData && (
              <div
                style={{
                  background: "#0b1120",
                  borderRadius: 6,
                  overflow: "hidden",
                  border: "1px solid var(--line)",
                  position: "relative",
                }}
              >
                <svg viewBox={`0 0 ${activeMapData.WIDTH} ${activeMapData.HEIGHT}`} style={{ width: "100%", height: "auto", display: "block" }}>
                  <defs>
                    <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
                      <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="0.8" />
                    </pattern>
                  </defs>
                  <rect width={activeMapData.WIDTH} height={activeMapData.HEIGHT} fill="#0b1120" />
                  <rect width={activeMapData.WIDTH} height={activeMapData.HEIGHT} fill="url(#grid)" />
                  <path d={activeMapData.pathD} fill="none" stroke="var(--brand)" strokeWidth="2.5" strokeDasharray="4,4" strokeLinecap="round" />

                  {activeMapData.stopsWithPos.map((s) => {
                    const isBoarded = ["boarded", "dropped"].includes(s.boarding_status);
                    const isNoShow = s.boarding_status === "no_show";
                    const isNext = activeMapData.nextPending?.id === s.id;
                    const pinColor = isBoarded ? "#10b981" : isNoShow ? "#ef4444" : isNext ? "#f59e0b" : "#64748b";

                    return (
                      <g key={s.seq} transform={`translate(${s.pos.x}, ${s.pos.y})`}>
                        {isNext && <circle r="10" fill="#f59e0b" opacity="0.3" />}
                        <circle r="6" fill={pinColor} stroke="#ffffff" strokeWidth="1.5" />
                        <text y="-8" textAnchor="middle" fill="#cbd5e1" fontSize="8.5" fontWeight="700">
                          #{s.seq} {s.etms_employee?.name?.split(" ")[0]}
                        </text>
                      </g>
                    );
                  })}

                  {activeMapData.vehPos && detail.status === "on_trip" && (
                    <g transform={`translate(${activeMapData.vehPos.x}, ${activeMapData.vehPos.y})`}>
                      <circle r="12" fill="#0284c7" opacity="0.25" />
                      <circle r="7" fill="#0284c7" stroke="#ffffff" strokeWidth="1.5" />
                      <text y="15" textAnchor="middle" fill="#38bdf8" fontSize="9" fontWeight="800">
                        Live Cab
                      </text>
                    </g>
                  )}
                </svg>
              </div>
            )
          )}
        </div>
      )}

      {viewTab === "split" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ borderRadius: 6, overflow: "hidden", border: "1px solid var(--line)" }}>
            <EtmsTripLeafletMap
              detail={detail}
              height={240}
              site={site || detail.etms_site || null}
              onStopClick={(s) => onBoardStop(s)}
              compactHud={true}
            />
          </div>
          {renderManifestTable(true)}
        </div>
      )}
    </div>
  );
}
