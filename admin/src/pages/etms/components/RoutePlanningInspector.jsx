import React from "react";
import { useNavigate } from "react-router-dom";
import { VehicleBadge, EscortPill, fmtPhone, cleanCorridorName } from "../_shared.jsx";
import {
  SvgCar,
  SvgUser,
  SvgPin,
  SvgPhone,
  SvgCheck,
  SvgShield,
  SvgClock,
  SvgMap,
} from "./DispatcherIcons.jsx";
import EtmsRouteLeafletMap from "../EtmsRouteLeafletMap.jsx";

function fmtEtaShort(eta) {
  if (!eta) return "08:30 AM";
  const str = String(eta).trim();
  if (/^\d{1,2}:\d{2}(\s?[AP]M)?$/i.test(str)) return str;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
}

const ROUTE_PALETTE = [
  { stroke: "#ea580c", bg: "rgba(234, 88, 12, 0.08)", border: "#fdba74" },
  { stroke: "#2563eb", bg: "rgba(37, 99, 235, 0.08)", border: "#93c5fd" },
  { stroke: "#16a34a", bg: "rgba(22, 163, 74, 0.08)", border: "#86efac" },
  { stroke: "#9333ea", bg: "rgba(147, 51, 234, 0.08)", border: "#d8b4fe" },
  { stroke: "#0891b2", bg: "rgba(8, 145, 178, 0.08)", border: "#67e8f9" },
];

export default function RoutePlanningInspector({
  route,
  routeIndex = 0,
  plan,
  hoveredStop = null,
  onHoverStop = () => {},
  onApproveRoute = () => {},
  committing = false,
  mapMode = "street",
  setMapMode = () => {},
  mapData = null,
  onSelectRoute = () => {},
  availableVehicles = [],
  availableDrivers = [],
  onUpdateVehicleDriver = () => {},
  isLedgerCollapsed = false,
  onToggleLedgerCollapse = null,
}) {
  const navigate = useNavigate();
  const [focusedStop, setFocusedStop] = React.useState(null);
  const [inspectorView, setInspectorView] = React.useState("map"); // "map" | "manifest" | "split"
  const [spotlightPassenger, setSpotlightPassenger] = React.useState(null);
  const [isDockCollapsed, setIsDockCollapsed] = React.useState(true);

  if (!route) {
    return (
      <div
        style={{
          height: 400,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "var(--surface)",
          borderRadius: 12,
          border: "1px dashed var(--line)",
          color: "var(--text-3)",
        }}
      >
        Select a corridor from the ledger to inspect route map and stop sequence
      </div>
    );
  }

  const palette = ROUTE_PALETTE[routeIndex % ROUTE_PALETTE.length];
  const dir = String(route.direction || plan?.direction || "").toLowerCase();
  const isLogout = dir === "logout" || dir === "drop" || dir === "out";

  const stops = React.useMemo(() => {
    const raw = (route.stops || []).filter((s) => s.kind !== "site_drop" && s.kind !== "site_pickup");
    const site = plan?.site;
    const campusStop = site && site.lat && site.lng ? {
      name: site.name || "Corporate Campus Hub",
      address: site.address || "Campus Hub Terminus",
      lat: Number(site.lat),
      lng: Number(site.lng),
      kind: isLogout ? "site_pickup" : "site_drop",
      eta: isLogout ? "Departure" : (route.est_duration_mins ? `+${route.est_duration_mins}m` : "Office Arrival"),
    } : null;

    if (!campusStop) return raw;
    return isLogout ? [campusStop, ...raw] : [...raw, campusStop];
  }, [route.stops, plan?.site, isLogout, route.est_duration_mins]);

  const assignedCount = route.seats_assigned || (route.stops || []).filter((s) => s.kind !== "site_drop" && s.kind !== "site_pickup").length;
  const seatsCapacity = route.seats_capacity || route.suggested_vehicle?.seats || 4;
  const isOvercapacity = assignedCount > seatsCapacity;
  const hasEscort = stops.some((s) => s.gender === "F" || s.is_female) || route.safety_alert;

  const hasBlocker = isOvercapacity;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        width: "100%",
        maxWidth: "100%",
        minWidth: 0,
        boxSizing: "border-box",
      }}
    >
      {/* 1. ULTRA-COMPACT SMART CONTROL STRIP (Single Line, 0 Wasted Space) */}
      <div
        style={{
          background: "var(--surface)",
          borderRadius: 8,
          border: isOvercapacity ? "1.5px solid #f87171" : "1px solid var(--line)",
          padding: "5px 10px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 6,
          minHeight: 36,
          width: "100%",
          maxWidth: "100%",
          minWidth: 0,
          boxSizing: "border-box",
          boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
        }}
      >
        {/* Left: Corridor Identity · Direction · Capacity · Sized Vehicle */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: palette.stroke,
              flexShrink: 0,
            }}
          />
          <strong style={{ color: "var(--ink)", fontSize: 12.5, whiteSpace: "nowrap" }}>
            Corridor {route.route_index}
          </strong>
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              background: "var(--surface-2)",
              color: "var(--text-2)",
              border: "1px solid var(--line)",
              padding: "1px 6px",
              borderRadius: 4,
              flexShrink: 0,
            }}
          >
            {isLogout ? "Drop" : "Pickup"}
          </span>
          <span
            style={{
              fontFamily: "'IBM Plex Mono', monospace",
              fontWeight: 700,
              fontSize: 10.5,
              color: isOvercapacity ? "#dc2626" : "var(--ink)",
              background: isOvercapacity ? "#fee2e2" : "var(--surface-2)",
              border: isOvercapacity ? "1px solid #f87171" : "1px solid var(--line)",
              padding: "1px 6px",
              borderRadius: 4,
            }}
          >
            {assignedCount}/{seatsCapacity} Pax
          </span>
          <span style={{ color: "var(--text-3)", fontSize: 11 }}>
            {route.distance_km} km · {route.est_duration_mins}m
          </span>
          <span
            style={{
              fontFamily: "inherit",
              fontWeight: 650,
              fontSize: 10.5,
              padding: "1px 6px",
              borderRadius: 4,
              background: "var(--surface-2)",
              color: "var(--text-2)",
              border: "1px solid var(--line)",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              whiteSpace: "nowrap",
            }}
            title="Vehicle sized for this corridor by AI router"
          >
            <span>{seatsCapacity >= 8 ? "🚐" : seatsCapacity >= 6 ? "🚙" : "🚗"}</span>
            <span>{route.vehicle_class || `${seatsCapacity}S Fleet`}</span>
          </span>
          {hasEscort && (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                color: "#9333ea",
                background: "rgba(147, 51, 234, 0.1)",
                border: "1px solid #d8b4fe",
                padding: "1px 5px",
                borderRadius: 4,
              }}
            >
              Escort
            </span>
          )}
        </div>

        {/* Right: View Switchers · Map Mode · Corridor Action */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => setIsDockCollapsed((prev) => !prev)}
            style={{
              height: 24,
              padding: "0 8px",
              fontSize: 10.5,
              fontWeight: 700,
              borderRadius: 4,
              border: "1px solid var(--line)",
              background: "var(--surface)",
              color: "var(--text-1)",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
            title="Toggle Sequential Stop Dock"
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              {isDockCollapsed ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
            </svg>
            <span>{isDockCollapsed ? "Show Stops" : "Hide Stops"}</span>
          </button>

          {/* View Mode */}
          <div style={{ display: "inline-flex", background: "var(--surface-2)", borderRadius: 5, padding: 1.5, border: "1px solid var(--line)" }}>
            <button
              type="button"
              style={{
                padding: "2px 7px",
                fontSize: 10.5,
                fontWeight: 700,
                background: inspectorView === "map" ? "var(--brand, #0284c7)" : "transparent",
                color: inspectorView === "map" ? "#ffffff" : "var(--text-2)",
                border: "none",
                borderRadius: 3.5,
                cursor: "pointer",
              }}
              onClick={() => setInspectorView("map")}
              title="Full Map View"
            >
              Map
            </button>
            <button
              type="button"
              style={{
                padding: "2px 7px",
                fontSize: 10.5,
                fontWeight: 700,
                background: inspectorView === "split" ? "var(--brand, #ea580c)" : "transparent",
                color: inspectorView === "split" ? "#ffffff" : "var(--text-2)",
                border: "none",
                borderRadius: 3.5,
                cursor: "pointer",
              }}
              onClick={() => setInspectorView("split")}
              title="Side-by-Side Map & Stop Timeline"
            >
              Map + Stops
            </button>
            <button
              type="button"
              style={{
                padding: "2px 7px",
                fontSize: 10.5,
                fontWeight: 700,
                background: inspectorView === "manifest" ? "var(--brand, #0284c7)" : "transparent",
                color: inspectorView === "manifest" ? "#ffffff" : "var(--text-2)",
                border: "none",
                borderRadius: 3.5,
                cursor: "pointer",
              }}
              onClick={() => setInspectorView("manifest")}
              title="Passenger Boarding Manifest"
            >
              Manifest ({stops.length})
            </button>
          </div>

          {/* Street / Topo */}
          <div style={{ display: "inline-flex", background: "var(--surface-2)", borderRadius: 5, padding: 1.5, border: "1px solid var(--line)" }}>
            <button
              type="button"
              style={{
                padding: "2px 7px",
                fontSize: 10.5,
                fontWeight: 700,
                background: mapMode === "street" ? "var(--ink)" : "transparent",
                color: mapMode === "street" ? "#ffffff" : "var(--text-2)",
                border: "none",
                borderRadius: 3.5,
                cursor: "pointer",
              }}
              onClick={() => setMapMode("street")}
            >
              Street
            </button>
            <button
              type="button"
              style={{
                padding: "2px 7px",
                fontSize: 10.5,
                fontWeight: 700,
                background: mapMode === "topo" ? "var(--ink)" : "transparent",
                color: mapMode === "topo" ? "#ffffff" : "var(--text-2)",
                border: "none",
                borderRadius: 3.5,
                cursor: "pointer",
              }}
              onClick={() => setMapMode("topo")}
            >
              Topo
            </button>
          </div>

          {/* Action */}
          {route.is_allocated ? (
            <span
              style={{
                background: "var(--surface-2)",
                color: "var(--ink)",
                border: "1px solid var(--line)",
                fontWeight: 700,
                padding: "2px 8px",
                fontSize: 10.5,
                borderRadius: 4,
                textTransform: "uppercase",
                letterSpacing: "0.03em",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              <span style={{ width: 5, height: 5, borderRadius: "50%", background: route.trip_status === "on_trip" ? "#16a34a" : "#ea580c" }} />
              <span>{route.trip_status || "Allocated"} · #{route.trip_id}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (hasBlocker) return;
                onApproveRoute(route);
              }}
              disabled={committing || hasBlocker}
              style={{
                background: hasBlocker ? "var(--surface-2)" : "var(--brand, #ea580c)",
                color: hasBlocker ? "var(--text-4, #94a3b8)" : "#ffffff",
                fontWeight: 700,
                padding: "3px 12px",
                fontSize: 11,
                border: "none",
                borderRadius: 4,
                cursor: hasBlocker ? "not-allowed" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                boxShadow: hasBlocker ? "none" : "0 1px 3px rgba(234, 88, 12, 0.25)",
              }}
              title="Approve corridor and send to Cab Allocation Desk"
            >
              <SvgCheck size={11} color={hasBlocker ? "var(--text-4)" : "#ffffff"} />
              <span>{committing ? "Sending…" : "Approve →"}</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. MAIN INSPECTOR CONTENT: MAP / MANIFEST / SPLIT 50-50 */}
      {inspectorView === "manifest" ? (
        /* =========================================================================
           VIEW MODE A: FULL PASSENGER BOARDING MANIFEST TABLE
           ========================================================================= */
        <div
          style={{
            background: "var(--surface)",
            borderRadius: 12,
            border: "1px solid var(--line)",
            padding: "16px",
            boxShadow: "0 2px 8px rgba(0,0,0,0.03)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
            <div>
              <strong style={{ fontSize: 13, color: "var(--ink)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                Corridor {route.route_index} · Boarding & Passenger Manifest ({stops.length} Pax)
              </strong>
              <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
                {isLogout ? "Office Departure Hub:" : "Campus Arrival Hub:"} <strong>{plan?.site?.name || "Capitol Icon Campus"}</strong> · Flow: {isLogout ? "Office ➔ Evening Drops" : "Morning Pickups ➔ Office"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setInspectorView("map")}
              style={{
                background: "var(--surface-2)",
                color: "var(--brand, #0284c7)",
                border: "1px solid var(--line)",
                borderRadius: 6,
                padding: "4px 10px",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <SvgMap size={11} color="currentColor" />
              <span>Back to Map View</span>
            </button>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
              <thead>
                <tr style={{ background: "var(--surface-2)", borderBottom: "1.5px solid var(--line)", textAlign: "left", color: "var(--text-2)" }}>
                  <th style={{ padding: "8px 10px", width: 45 }}>#</th>
                  <th style={{ padding: "8px 10px" }}>Passenger & Code</th>
                  <th style={{ padding: "8px 10px" }}>Stop Point Address</th>
                  <th style={{ padding: "8px 10px", width: 110 }}>Scheduled ETA</th>
                  <th style={{ padding: "8px 10px", width: 90 }}>Safety</th>
                  <th style={{ padding: "8px 10px", width: 160, textAlign: "right" }}>Direct Actions</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  let passSeq = 0;
                  return stops.map((s, idx) => {
                    const isCampus = s.kind === "site_drop" || s.kind === "site_pickup";
                    if (!isCampus) passSeq++;
                    const displaySeq = isCampus ? "Hub" : (s.seq > 0 ? s.seq : passSeq);
                    const isFemale = s.gender === "F" || s.is_female;
                    const stopAddr = s.address || s.point_addr || "Pickup Point";
                    const formattedTime = fmtEtaShort(s.eta);

                    return (
                      <tr
                        key={s.id || idx}
                        style={{
                          borderBottom: "1px solid var(--line)",
                          background: isCampus ? "rgba(34, 197, 94, 0.04)" : idx % 2 === 0 ? "transparent" : "var(--surface-2)",
                          transition: "background 0.15s ease",
                        }}
                      >
                        <td style={{ padding: "8px 10px", fontWeight: 800 }}>
                          <span
                            style={{
                              background: isCampus ? "#22c55e" : palette.stroke,
                              color: "#ffffff",
                              borderRadius: "50%",
                              width: 22,
                              height: 22,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: 10,
                            }}
                          >
                            {displaySeq}
                          </span>
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          <div style={{ fontWeight: 750, color: "var(--ink)", display: "flex", alignItems: "center", gap: 5 }}>
                            <span>{s.name}</span>
                            {s.emp_code && (
                              <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, color: "var(--text-3)" }}>
                                ({s.emp_code})
                              </span>
                            )}
                          </div>
                          {s.phone && (
                            <div style={{ color: "var(--text-3)", fontSize: 10.5, marginTop: 1 }}>
                              {fmtPhone(s.phone)}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: "8px 10px", color: "var(--text-2)" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <SvgPin size={11} color="var(--text-3)" />
                            <span>{stopAddr}</span>
                          </div>
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          <span
                            style={{
                              fontFamily: "'IBM Plex Mono', monospace",
                              fontSize: 11,
                              fontWeight: 750,
                              color: isCampus ? "#16a34a" : "var(--brand, #0284c7)",
                              background: isCampus ? "rgba(22, 163, 74, 0.08)" : "var(--brand-50, rgba(2, 132, 199, 0.08))",
                              padding: "2px 7px",
                              borderRadius: 4,
                            }}
                          >
                            {formattedTime}
                          </span>
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          {isFemale ? (
                            <span
                              style={{
                                background: "#f3e8ff",
                                color: "#7e22ce",
                                border: "1px solid #d8b4fe",
                                padding: "2px 6px",
                                borderRadius: 4,
                                fontSize: 9.5,
                                fontWeight: 800,
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 3,
                              }}
                            >
                              <SvgShield size={10} color="#7e22ce" />
                              <span>ESCORT</span>
                            </span>
                          ) : (
                            <span style={{ color: "var(--text-3)", fontSize: 10 }}>Standard</span>
                          )}
                        </td>
                        <td style={{ padding: "8px 10px", textAlign: "right" }}>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                            {s.phone && (
                              <>
                                <a
                                  href={`tel:${s.phone}`}
                                  style={{
                                    background: "var(--surface)",
                                    border: "1px solid var(--line)",
                                    color: "var(--text-1)",
                                    borderRadius: 5,
                                    padding: "3px 7px",
                                    fontSize: 10.5,
                                    fontWeight: 650,
                                    textDecoration: "none",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 3,
                                  }}
                                  title={`Call ${s.name} (${s.phone})`}
                                >
                                  <SvgPhone size={10} color="var(--text-2)" />
                                  <span>Call</span>
                                </a>
                                <a
                                  href={`https://wa.me/${String(s.phone).replace(/\D/g, "")}?text=${encodeURIComponent(`Hello ${s.name}, your ZeniaFleet ETMS trip for ${isLogout ? "evening drop" : "morning pickup"} is scheduled at ${formattedTime}. Pickup spot: ${stopAddr}.`)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{
                                    background: "#25d366",
                                    border: "none",
                                    color: "#ffffff",
                                    borderRadius: 5,
                                    padding: "3px 7px",
                                    fontSize: 10.5,
                                    fontWeight: 700,
                                    textDecoration: "none",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 3,
                                  }}
                                  title={`WhatsApp ${s.name}`}
                                >
                                  <span>💬</span>
                                  <span>WA</span>
                                </a>
                              </>
                            )}
                            {!isCampus && s.lat && s.lng && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFocusedStop({ ...s, _ts: Date.now() });
                                  setInspectorView("map");
                                }}
                                style={{
                                  background: "var(--brand, #0284c7)",
                                  border: "none",
                                  color: "#ffffff",
                                  borderRadius: 5,
                                  padding: "3px 8px",
                                  fontSize: 10.5,
                                  fontWeight: 700,
                                  cursor: "pointer",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 3,
                                }}
                                title="Zoom to stop on map"
                              >
                                <SvgPin size={10} color="#ffffff" />
                                <span>Focus</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        </div>
      ) : inspectorView === "split" ? (
        /* =========================================================================
           VIEW MODE B: SIDE-BY-SIDE 50/50 VIEW (Zero Page Scroll)
           ========================================================================= */
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
            gap: 12,
            background: "var(--surface)",
            borderRadius: 12,
            border: "1px solid var(--line)",
            padding: 12,
            minWidth: 0,
          }}
        >
          {/* Left Column: Map */}
          <div style={{ borderRadius: 8, overflow: "hidden", border: "1px solid var(--line)", height: 420, minWidth: 0 }}>
            {mapMode === "street" ? (
              <EtmsRouteLeafletMap
                plan={plan}
                selectedRouteIdx={routeIndex}
                onSelectRoute={onSelectRoute}
                hoveredStop={hoveredStop}
                onHoverStop={onHoverStop}
                focusedStop={focusedStop}
              />
            ) : (
              mapData && (
                <div style={{ background: "#0b1120", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <svg viewBox={`0 0 ${mapData.WIDTH} ${mapData.HEIGHT}`} style={{ width: "100%", height: "100%" }}>
                    {mapData.projectedRoutes.map((r, rIdx) => (
                      <path key={rIdx} d={r.pathD} fill="none" stroke={r.color.stroke} strokeWidth={routeIndex === rIdx ? 4 : 1.5} />
                    ))}
                  </svg>
                </div>
              )
            )}
          </div>

          {/* Right Column: Scrollable Stop Sequence */}
          <div style={{ display: "flex", flexDirection: "column", height: 420, minWidth: 0 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, paddingBottom: 6, borderBottom: "1px solid var(--line)" }}>
              <span style={{ fontSize: 11.5, fontWeight: 750, color: "var(--ink)", textTransform: "uppercase" }}>
                Sequential Timeline ({stops.length} Stops)
              </span>
              <span style={{ fontSize: 10.5, color: "var(--text-3)" }}>
                {isLogout ? "Departure Hub" : "Arrival Hub"}
              </span>
            </div>

            <div style={{ flex: 1, overflowY: "auto", paddingRight: 4, display: "flex", flexDirection: "column", gap: 7 }}>
              {(() => {
                let passSeq = 0;
                return stops.map((s, idx) => {
                  const isCampus = s.kind === "site_drop" || s.kind === "site_pickup";
                  if (!isCampus) passSeq++;
                  const displaySeq = isCampus ? "Hub" : (s.seq > 0 ? s.seq : passSeq);
                  const isFemale = s.gender === "F" || s.is_female;
                  const isStopHovered = hoveredStop?.employee_id === s.employee_id;
                  const formattedTime = fmtEtaShort(s.eta);

                  return (
                    <div
                      key={s.id || idx}
                      onClick={() => {
                        if (!isCampus && s.lat && s.lng) {
                          setFocusedStop({ ...s, _ts: Date.now() });
                          setSpotlightPassenger(s);
                        }
                      }}
                      onMouseEnter={() => onHoverStop(s)}
                      onMouseLeave={() => onHoverStop(null)}
                      style={{
                        background: isStopHovered ? palette.bg : "var(--surface-2)",
                        border: isStopHovered ? `1px solid ${palette.border}` : "1px solid var(--line)",
                        borderRadius: 7,
                        padding: "7px 10px",
                        cursor: isCampus ? "default" : "pointer",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        transition: "all 0.15s ease",
                      }}
                      title={isCampus ? "" : "Click to spotlight & zoom on map"}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                        <span
                          style={{
                            width: 20,
                            height: 20,
                            borderRadius: "50%",
                            background: isCampus ? "#22c55e" : palette.stroke,
                            color: "#ffffff",
                            fontSize: 10,
                            fontWeight: 800,
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          {displaySeq}
                        </span>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                            <strong style={{ fontSize: 11.5, color: "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {s.name}
                            </strong>
                            {isFemale && <span style={{ color: "#7e22ce", fontSize: 9.5 }}>🛡️</span>}
                          </div>
                          <div style={{ fontSize: 10, color: "var(--text-3)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {s.address || s.point_addr || "Pickup Point"}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10.5, fontWeight: 700, color: "var(--brand, #0284c7)" }}>
                          {formattedTime}
                        </span>
                        {s.phone && (
                          <a
                            href={`https://wa.me/${String(s.phone).replace(/\D/g, "")}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            style={{ textDecoration: "none", fontSize: 11 }}
                            title="Chat on WhatsApp"
                          >
                            💬
                          </a>
                        )}
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      ) : (
        /* =========================================================================
           VIEW MODE C: DEFAULT INTERACTIVE MAP VIEW WITH COMPACT HORIZONTAL STOP DOCK
           ========================================================================= */
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          {/* Map Viewport */}
          <div
            style={{
              background: "var(--surface)",
              borderRadius: 12,
              border: "1px solid var(--line)",
              position: "relative",
              overflow: "hidden",
            }}
          >
            {mapMode === "street" ? (
              <EtmsRouteLeafletMap
                plan={plan}
                selectedRouteIdx={routeIndex}
                onSelectRoute={onSelectRoute}
                hoveredStop={hoveredStop}
                onHoverStop={onHoverStop}
                focusedStop={focusedStop}
              />
            ) : (
              mapData && (
                <div
                  style={{
                    background: "#0b1120",
                    position: "relative",
                    height: 380,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <svg
                    viewBox={`0 0 ${mapData.WIDTH} ${mapData.HEIGHT}`}
                    style={{ width: "100%", height: "100%", display: "block" }}
                  >
                    <defs>
                      <pattern id="insp_grid" width="30" height="30" patternUnits="userSpaceOnUse">
                        <path d="M 30 0 L 0 0 0 30" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="0.8" />
                      </pattern>
                    </defs>
                    <rect width={mapData.WIDTH} height={mapData.HEIGHT} fill="#0b1120" />
                    <rect width={mapData.WIDTH} height={mapData.HEIGHT} fill="url(#insp_grid)" />

                    {mapData.projectedRoutes.map((r, rIdx) => {
                      const isSel = routeIndex === rIdx;
                      return (
                        <g key={r.route_index || rIdx}>
                          <path
                            d={r.pathD}
                            fill="none"
                            stroke={r.color.stroke}
                            strokeWidth={isSel ? 4 : 1.5}
                            strokeOpacity={isSel ? 1 : 0.25}
                            strokeDasharray={isSel ? undefined : "4 4"}
                          />
                          {(r.stopsWithPos || []).map((s) => (
                            <circle
                              key={s.seq}
                              cx={s.pos.x}
                              cy={s.pos.y}
                              r={isSel ? 5 : 3}
                              fill={s.is_last ? "#22c55e" : r.color.stroke}
                              opacity={isSel ? 1 : 0.3}
                            />
                          ))}
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )
            )}
          </div>

          {/* Compact Stop Dock (Collapsible Stepper) */}
          {isDockCollapsed ? (
            <div
              style={{
                background: "var(--surface)",
                borderRadius: 6,
                border: "1px solid var(--line)",
                padding: "6px 12px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: 11,
                color: "var(--text-2)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontWeight: 700, color: "var(--ink)" }}>Sequential Stop Dock ({stops.length} Stops)</span>
                <span style={{ color: "var(--text-3)", fontSize: 10 }}>· Hidden to maximize map view</span>
              </div>
              <button
                type="button"
                onClick={() => setIsDockCollapsed(false)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "var(--brand, #ea580c)",
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <span>Show Stops Dock</span>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
            </div>
          ) : (
            <div
              style={{
                background: "var(--surface)",
                borderRadius: 8,
                border: "1px solid var(--line)",
                padding: "7px 10px",
                boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 10.5, fontWeight: 800, color: "var(--ink)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    Sequential Stop Dock ({stops.length} Stops)
                  </span>
                  <span style={{ fontSize: 9.5, color: "var(--text-3)" }}>
                    · {isLogout ? "Departure from Campus Hub" : "Arrival at Campus Hub"}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setIsDockCollapsed(true)}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "var(--text-3)",
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 3,
                    }}
                  >
                    <span>Hide Dock</span>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="18 15 12 9 6 15"/></svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorView("manifest")}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "var(--brand, #0284c7)",
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 3,
                    }}
                  >
                    <span>View Full Manifest</span>
                    <span>↗</span>
                  </button>
                </div>
              </div>

              {/* Horizontal Cards Stepper */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  overflowX: "auto",
                  paddingBottom: 2,
                  scrollbarWidth: "thin",
                }}
              >
                {(() => {
                  let passSeq = 0;
                  return stops.map((s, idx) => {
                    const isCampus = s.kind === "site_drop" || s.kind === "site_pickup";
                    if (!isCampus) passSeq++;
                    const displaySeq = isCampus ? "Hub" : (s.seq > 0 ? s.seq : passSeq);
                    const isFemale = s.gender === "F" || s.is_female;
                    const isStopHovered = hoveredStop?.employee_id === s.employee_id;
                    const formattedTime = fmtEtaShort(s.eta);

                    return (
                      <div
                        key={s.id || idx}
                        onClick={() => {
                          if (!isCampus && s.lat && s.lng) {
                            setFocusedStop({ ...s, _ts: Date.now() });
                            setSpotlightPassenger(s);
                          }
                        }}
                        onMouseEnter={() => onHoverStop(s)}
                        onMouseLeave={() => onHoverStop(null)}
                        style={{
                          background: isStopHovered ? palette.bg : "var(--surface-2)",
                          border: isStopHovered ? `1.5px solid ${palette.stroke}` : "1px solid var(--line)",
                          borderRadius: 6,
                          padding: "5px 8px",
                          minWidth: 140,
                          maxWidth: 170,
                          flexShrink: 0,
                          cursor: isCampus ? "default" : "pointer",
                          transition: "all 0.15s ease",
                          display: "flex",
                          flexDirection: "column",
                          gap: 2,
                        }}
                        title={isCampus ? "Campus Hub" : "Click to view passenger details & spotlight on map"}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span
                            style={{
                              background: isCampus ? "#22c55e" : palette.stroke,
                              color: "#ffffff",
                              borderRadius: "50%",
                              width: 18,
                              height: 18,
                              fontSize: 9.5,
                              fontWeight: 800,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            {displaySeq}
                          </span>
                          <span
                            style={{
                              fontFamily: "'IBM Plex Mono', monospace",
                              fontSize: 10,
                              fontWeight: 750,
                              color: "var(--brand, #0284c7)",
                            }}
                          >
                            {formattedTime}
                          </span>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <strong style={{ fontSize: 11, color: "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {s.name?.split(" ")[0]}
                          </strong>
                          {isFemale && <span style={{ color: "#7e22ce", fontSize: 9, fontWeight: 700 }}>F</span>}
                        </div>

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 2 }}>
                          <span style={{ fontSize: 9.5, color: "var(--text-3)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 100 }}>
                            {s.address || s.point_addr || "Spot"}
                          </span>
                          {s.phone && (
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }} onClick={(e) => e.stopPropagation()}>
                              <a
                                href={`https://wa.me/${String(s.phone).replace(/\D/g, "")}?text=${encodeURIComponent(`Hello ${s.name}, your ZeniaFleet ETMS trip for ${isLogout ? "evening drop" : "morning pickup"} is scheduled at ${formattedTime}.`)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ textDecoration: "none", fontSize: 10, fontWeight: 700, color: "#16a34a" }}
                                title="Chat on WhatsApp"
                              >
                                WA
                              </a>
                              <a
                                href={`tel:${s.phone}`}
                                style={{ textDecoration: "none", fontSize: 10, color: "var(--text-2)" }}
                                title="Call"
                              >
                                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                              </a>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. FLOATING PASSENGER SPOTLIGHT MODAL (When clicked anywhere) */}
      {spotlightPassenger && (
        <div
          style={{
            position: "fixed",
            bottom: 24,
            right: 24,
            zIndex: 99999,
            background: "var(--surface)",
            border: "1.5px solid var(--brand, #0284c7)",
            borderRadius: 12,
            boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
            padding: "16px",
            width: 320,
            animation: "fadeIn 0.2s ease-out",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: 10, fontWeight: 800, color: "var(--brand, #0284c7)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                Stop #{spotlightPassenger.seq} Passenger Spotlight
              </div>
              <strong style={{ fontSize: 14, color: "var(--ink)" }}>{spotlightPassenger.name}</strong>
              {spotlightPassenger.emp_code && (
                <span style={{ fontSize: 11, color: "var(--text-3)", marginLeft: 5 }}>
                  ({spotlightPassenger.emp_code})
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSpotlightPassenger(null)}
              style={{
                background: "transparent",
                border: "none",
                fontSize: 14,
                cursor: "pointer",
                color: "var(--text-3)",
                padding: "2px 6px",
              }}
            >
              ✕
            </button>
          </div>

          <div style={{ fontSize: 11, color: "var(--text-2)", marginBottom: 12, display: "flex", flexDirection: "column", gap: 5 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <SvgClock size={11} color="var(--brand, #0284c7)" />
              <span>Scheduled ETA: <strong>{fmtEtaShort(spotlightPassenger.eta)}</strong></span>
            </div>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 5 }}>
              <SvgPin size={11} color="var(--text-3)" style={{ marginTop: 2 }} />
              <span>{spotlightPassenger.address || spotlightPassenger.point_addr || "Pickup Point"}</span>
            </div>
            {(spotlightPassenger.gender === "F" || spotlightPassenger.is_female) && (
              <div style={{ display: "flex", alignItems: "center", gap: 5, color: "#7e22ce", fontWeight: 700 }}>
                <SvgShield size={11} color="#7e22ce" />
                <span>Night Female Safety Protocol Mandated</span>
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 6 }}>
            {spotlightPassenger.phone && (
              <>
                <a
                  href={`tel:${spotlightPassenger.phone}`}
                  style={{
                    flex: 1,
                    background: "var(--surface-2)",
                    border: "1px solid var(--line)",
                    color: "var(--text-1)",
                    borderRadius: 6,
                    padding: "7px 10px",
                    fontSize: 11,
                    fontWeight: 700,
                    textDecoration: "none",
                    textAlign: "center",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                  }}
                >
                  <SvgPhone size={11} color="var(--text-1)" />
                  <span>Call</span>
                </a>
                <a
                  href={`https://wa.me/${String(spotlightPassenger.phone).replace(/\D/g, "")}?text=${encodeURIComponent(`Hello ${spotlightPassenger.name}, your ZeniaFleet ETMS cab has been dispatched for ${isLogout ? "evening drop" : "morning pickup"} at ${fmtEtaShort(spotlightPassenger.eta)}.`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    flex: 1.3,
                    background: "#25d366",
                    border: "none",
                    color: "#ffffff",
                    borderRadius: 6,
                    padding: "7px 10px",
                    fontSize: 11,
                    fontWeight: 700,
                    textDecoration: "none",
                    textAlign: "center",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                  }}
                >
                  <span>💬 WhatsApp</span>
                </a>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                if (spotlightPassenger.lat && spotlightPassenger.lng) {
                  setFocusedStop({ ...spotlightPassenger, _ts: Date.now() });
                  if (inspectorView !== "map") setInspectorView("map");
                }
              }}
              style={{
                background: "var(--brand, #0284c7)",
                border: "none",
                color: "#ffffff",
                borderRadius: 6,
                padding: "7px 10px",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
              }}
              title="Focus map on this passenger"
            >
              <SvgPin size={11} color="#ffffff" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
