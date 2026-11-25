import React from "react";
import { VehicleBadge, EscortPill, fmtPhone, cleanCorridorName } from "../_shared.jsx";
import {
  SvgCar,
  SvgUser,
  SvgCheck,
  SvgShield,
  SvgClock,
} from "./DispatcherIcons.jsx";

const ROUTE_PALETTE = [
  { stroke: "#ea580c", bg: "rgba(234, 88, 12, 0.08)", border: "#fdba74" },
  { stroke: "#2563eb", bg: "rgba(37, 99, 235, 0.08)", border: "#93c5fd" },
  { stroke: "#16a34a", bg: "rgba(22, 163, 74, 0.08)", border: "#86efac" },
  { stroke: "#9333ea", bg: "rgba(147, 51, 234, 0.08)", border: "#d8b4fe" },
  { stroke: "#0891b2", bg: "rgba(8, 145, 178, 0.08)", border: "#67e8f9" },
];

export function CapacityGauge({ assigned, capacity }) {
  const cap = Number(capacity) || 4;
  const asg = Number(assigned) || 0;
  const isOver = asg > cap;
  const pct = Math.min(100, Math.round((asg / cap) * 100));
  const isFull = asg === cap;
  const isLow = pct < 50;
  const color = isOver ? "#dc2626" : isFull ? "#16a34a" : isLow ? "#d97706" : "var(--brand)";

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }} title={isOver ? `OVERCAPACITY: ${asg}/${cap} Pax!` : `${asg}/${cap} Seats (${pct}%)`}>
      <div
        style={{
          width: 34,
          height: 5,
          background: isOver ? "rgba(220, 38, 38, 0.2)" : "var(--line)",
          borderRadius: 3,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: "100%",
            background: color,
            borderRadius: 3,
          }}
        />
      </div>
      <span
        style={{
          fontFamily: "'IBM Plex Mono', monospace",
          fontSize: 10.5,
          fontWeight: 700,
          color: isOver ? "#dc2626" : isFull ? "#16a34a" : "var(--text-1)",
        }}
      >
        {asg}/{cap} {isOver && "!"}
      </span>
    </div>
  );
}

export default function RoutePlanningLedger({
  routes = [],
  selectedRouteIdx = 0,
  onSelectRoute = () => {},
  viewMode = "split",
  selectedRoutes = new Set(),
  onToggleSelect = () => {},
  onSelectAll = () => {},
  onApproveRoute = () => {},
  committing = false,
}) {
  if (!routes.length) {
    return (
      <div
        style={{
          padding: "36px 20px",
          textAlign: "center",
          background: "var(--surface)",
          borderRadius: 10,
          border: "1px dashed var(--line)",
          color: "var(--text-3)",
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 13 }}>No corridors match the active filter or search</div>
        <div style={{ fontSize: 11, marginTop: 4 }}>Try clearing the search box or selecting "All Routes"</div>
      </div>
    );
  }

  // =========================================================================
  // VIEW MODE 1: SPLIT VIEW (HIGH-DENSITY COMPACT CORRIDOR CARDS)
  // =========================================================================
  if (viewMode === "split") {
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          maxHeight: "calc(100vh - 280px)",
          overflowY: "auto",
          paddingRight: 4,
        }}
      >
        {routes.map((r, idx) => {
          const isSelected = selectedRouteIdx === r.originalIndex;
          const palette = ROUTE_PALETTE[r.originalIndex % ROUTE_PALETTE.length];
          const hasEscort = (r.stops || []).some((s) => s.gender === "F" || s.is_female) || r.safety_alert;
          const assignedCount = r.seats_assigned || (r.stops || []).length;
          const cap = r.seats_capacity || r.suggested_vehicle?.seats || 4;
          const isOvercapacity = assignedCount > cap;
          const isLowOccupancy = !isOvercapacity && (assignedCount / cap) < 0.5;

          return (
            <div
              key={r.route_index || idx}
              onClick={() => onSelectRoute(r.originalIndex)}
              style={{
                background: isSelected ? "var(--brand-50, rgba(2, 132, 199, 0.08))" : "var(--surface)",
                border: isSelected ? "1.5px solid var(--brand)" : (isOvercapacity ? "1px solid #f87171" : "1px solid var(--line)"),
                borderLeft: `4px solid ${isOvercapacity ? "#dc2626" : palette.stroke}`,
                borderRadius: 8,
                padding: "8px 12px",
                cursor: "pointer",
                transition: "all 0.15s ease",
                boxShadow: isSelected ? "0 2px 8px rgba(2, 132, 199, 0.12)" : "none",
              }}
              onMouseEnter={(e) => {
                if (!isSelected) e.currentTarget.style.background = "var(--surface-2)";
              }}
              onMouseLeave={(e) => {
                if (!isSelected) e.currentTarget.style.background = "var(--surface)";
              }}
            >
              {/* Row 1: Checkbox · Corridor ID · Clean Corridor Name <---> Capacity & Distance */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                  <input
                    type="checkbox"
                    checked={selectedRoutes?.has(r.route_index) || false}
                    onChange={(e) => {
                      e.stopPropagation();
                      onToggleSelect(r.route_index);
                    }}
                    style={{
                      width: 14,
                      height: 14,
                      cursor: "pointer",
                      marginRight: 2,
                      flexShrink: 0,
                    }}
                    title={`Select Corridor #${r.route_index} for batch approval`}
                  />
                  <strong style={{ color: "var(--ink)", fontSize: 12.5, whiteSpace: "nowrap" }}>
                    Corridor {r.route_index}
                  </strong>
                  {r.direction && (
                    <span
                      style={{
                        background: "var(--surface-2)",
                        color: "var(--text-2)",
                        fontWeight: 700,
                        fontSize: 9.5,
                        padding: "1px 6px",
                        borderRadius: 4,
                        border: "1px solid var(--line)",
                        flexShrink: 0,
                      }}
                      title={r.direction === "login" ? "Pickup" : "Drop"}
                    >
                      {r.direction === "login" ? "Pickup" : "Drop"}
                    </span>
                  )}
                  <span style={{ color: "var(--text-3)" }}>·</span>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 650,
                      color: isSelected ? "var(--ink)" : "var(--text-1)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                    title={cleanCorridorName(r.route_name).replace(/\s*\(Auto-Optimized VRP\)/i, "")}
                  >
                    {cleanCorridorName(r.route_name).replace(/\s*\(Auto-Optimized VRP\)/i, "")}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                  <CapacityGauge assigned={assignedCount} capacity={cap} />
                  <span style={{ color: "var(--text-3)", fontSize: 11 }}>
                    {r.distance_km} km · {r.est_duration_mins}m
                  </span>
                </div>
              </div>

              {/* Row 2: Vehicle · Chauffeur <---> Escort / Health Tags */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  marginTop: 5,
                  fontSize: 11,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                  <VehicleBadge
                    reg={r.suggested_vehicle?.registration_number}
                    model={r.suggested_vehicle?.brand_model || r.vehicle_class}
                  />
                  <span style={{ color: "var(--text-3)" }}>·</span>
                  <span style={{ color: "var(--text-2)", fontWeight: 550, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {r.suggested_driver?.name || "Chauffeur Pending"}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  {isOvercapacity && (
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 800,
                        padding: "1px 6px",
                        borderRadius: 10,
                        background: "#fee2e2",
                        color: "#dc2626",
                        border: "1px solid #f87171",
                      }}
                    >
                      Overcap
                    </span>
                  )}
                  {hasEscort && (
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 700,
                        padding: "1px 6px",
                        borderRadius: 4,
                        background: "var(--surface-2)",
                        color: "var(--text-2)",
                        border: "1px solid var(--line)",
                      }}
                    >
                      Escort
                    </span>
                  )}
                  {isLowOccupancy && (
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 700,
                        padding: "1px 6px",
                        borderRadius: 10,
                        background: "rgba(217, 122, 6, 0.12)",
                        color: "#d97706",
                      }}
                    >
                      Low Pax
                    </span>
                  )}
                  {r.is_allocated ? (
                    <span
                      style={{
                        height: 22,
                        padding: "0 8px",
                        fontSize: 10,
                        fontWeight: 700,
                        background: "var(--surface-2)",
                        color: "var(--ink)",
                        border: "1px solid var(--line)",
                        borderRadius: 4,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        textTransform: "uppercase",
                      }}
                      title={`Trip #${r.trip_id || ""} is already allocated/dispatched`}
                    >
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: r.trip_status === "on_trip" ? "#16a34a" : "#ea580c" }} />
                      <span>{r.trip_status || "Allocated"}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isOvercapacity) return;
                        onApproveRoute(r);
                      }}
                      disabled={committing || isOvercapacity}
                      style={{
                        height: 22,
                        padding: "0 8px",
                        fontSize: 10.5,
                        fontWeight: 700,
                        background: isOvercapacity ? "var(--surface-2)" : "var(--surface)",
                        color: isOvercapacity ? "#9ca3af" : "var(--brand)",
                        border: isOvercapacity ? "1px solid #d1d5db" : "1px solid var(--line)",
                        borderRadius: 4,
                        cursor: isOvercapacity ? "not-allowed" : "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                      }}
                      title={isOvercapacity ? `Cannot approve: ${assignedCount} pax exceeds ${cap} seats capacity!` : "Approve and dispatch this single corridor"}
                    >
                      <SvgCheck size={10} color={isOvercapacity ? "#9ca3af" : "var(--brand)"} />
                      <span>{isOvercapacity ? "Overcap" : "Approve"}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // =========================================================================
  // VIEW MODE 2: FULL-WIDTH TABLE VIEW (ENTERPRISE HIGH-DENSITY LEDGER)
  // =========================================================================
  const allSelected = routes.length > 0 && routes.every((r) => selectedRoutes.has(r.route_index));

  return (
    <div className="table-wrap" style={{ borderRadius: 10, border: "1px solid var(--line)" }}>
      <table className="table" style={{ width: "100%", fontSize: 12 }}>
        <thead>
          <tr style={{ background: "var(--surface-2)" }}>
            <th style={{ width: 36, textAlign: "center" }}>
              <input
                type="checkbox"
                checked={allSelected}
                onChange={onSelectAll}
                title="Select all corridors for batch dispatch"
              />
            </th>
            <th>Corridor / Route Name</th>
            <th>Assigned Vehicle</th>
            <th>Chauffeur</th>
            <th>Capacity &amp; Occupancy</th>
            <th>Distance</th>
            <th>Est. Transit</th>
            <th>Compliance</th>
            <th style={{ textAlign: "right" }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {routes.map((r, idx) => {
            const isSelected = selectedRouteIdx === r.originalIndex;
            const isChecked = selectedRoutes.has(r.route_index);
            const palette = ROUTE_PALETTE[r.originalIndex % ROUTE_PALETTE.length];
            const hasEscort = (r.stops || []).some((s) => s.gender === "F" || s.is_female) || r.safety_alert;
            const assignedCount = r.seats_assigned || (r.stops || []).length;
            const cap = r.seats_capacity || r.suggested_vehicle?.seats || 4;
            const isOvercapacity = assignedCount > cap;
            const isLowOccupancy = !isOvercapacity && (assignedCount / cap) < 0.5;

            return (
              <tr
                key={r.route_index || idx}
                onClick={() => onSelectRoute(r.originalIndex)}
                style={{
                  background: isSelected ? "var(--brand-50, rgba(2, 132, 199, 0.08))" : (isOvercapacity ? "#fef2f2" : undefined),
                  cursor: "pointer",
                }}
              >
                <td style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => onToggleSelect(r.route_index)}
                  />
                </td>

                <td>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: palette.stroke,
                        flexShrink: 0,
                      }}
                    />
                    <strong>Corridor {r.route_index}</strong>
                    {r.direction && (
                      <span
                        style={{
                          background: r.direction === "login" ? "rgba(2, 132, 199, 0.12)" : "rgba(234, 88, 12, 0.12)",
                          color: r.direction === "login" ? "#0284c7" : "#ea580c",
                          fontWeight: 800,
                          fontSize: 9.5,
                          padding: "1px 6px",
                          borderRadius: 4,
                          border: r.direction === "login" ? "1px solid rgba(2, 132, 199, 0.2)" : "1px solid rgba(234, 88, 12, 0.2)",
                          letterSpacing: "0.02em",
                          flexShrink: 0,
                        }}
                        title={r.direction === "login" ? "Morning Pickup (IN)" : "Evening Drop (OUT)"}
                      >
                        {r.direction === "login" ? "Pickup (IN)" : "Drop (OUT)"}
                      </span>
                    )}
                    <span style={{ color: "var(--text-2)" }}>· {cleanCorridorName(r.route_name)}</span>
                  </div>
                </td>

                <td>
                  <VehicleBadge
                    reg={r.suggested_vehicle?.registration_number}
                    model={r.suggested_vehicle?.brand_model || r.vehicle_class}
                  />
                </td>

                <td>
                  <span style={{ fontWeight: 600, color: "var(--text-1)" }}>
                    {r.suggested_driver?.name || "Pending Chauffeur"}
                  </span>
                  {r.suggested_driver?.phone && (
                    <span style={{ color: "var(--text-3)", fontSize: 10.5, marginLeft: 4 }}>
                      · {fmtPhone(r.suggested_driver.phone)}
                    </span>
                  )}
                </td>

                <td>
                  <CapacityGauge assigned={assignedCount} capacity={cap} />
                </td>

                <td>
                  <strong>{r.distance_km}</strong> <span style={{ color: "var(--text-3)", fontSize: 10.5 }}>km</span>
                </td>

                <td>
                  <strong>{r.est_duration_mins}</strong> <span style={{ color: "var(--text-3)", fontSize: 10.5 }}>mins</span>
                </td>

                <td>
                  <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
                    {isOvercapacity && (
                      <span style={{ fontSize: 9.5, fontWeight: 800, padding: "1px 5px", borderRadius: 4, background: "#fee2e2", color: "#dc2626", border: "1px solid #f87171" }}>
                        Overcap
                      </span>
                    )}
                    {hasEscort ? (
                      <EscortPill label="ESCORT" />
                    ) : (
                      <span style={{ color: "#16a34a", fontSize: 10.5, fontWeight: 700 }}>● Standard</span>
                    )}
                    {isLowOccupancy && (
                      <span style={{ fontSize: 9.5, fontWeight: 700, padding: "1px 5px", borderRadius: 4, background: "rgba(217, 122, 6, 0.12)", color: "#d97706" }}>
                        Low
                      </span>
                    )}
                  </div>
                </td>

                <td style={{ textAlign: "right" }} onClick={(e) => e.stopPropagation()}>
                  {r.is_allocated ? (
                    <span
                      style={{
                        height: 24,
                        padding: "0 10px",
                        fontSize: 10.5,
                        fontWeight: 750,
                        background: r.trip_status === "on_trip" ? "rgba(2, 132, 199, 0.12)" : "rgba(22, 163, 74, 0.12)",
                        color: r.trip_status === "on_trip" ? "#0284c7" : "#16a34a",
                        border: r.trip_status === "on_trip" ? "1px solid rgba(2, 132, 199, 0.25)" : "1px solid rgba(22, 163, 74, 0.25)",
                        borderRadius: 4,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        textTransform: "uppercase",
                      }}
                      title={`Trip #${r.trip_id || ""} is already allocated/dispatched`}
                    >
                      <SvgCheck size={11} color="currentColor" />
                      <span>{r.trip_status || "Allocated"}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (isOvercapacity) return;
                        onApproveRoute(r);
                      }}
                      disabled={committing || isOvercapacity}
                      style={{
                        height: 24,
                        padding: "0 10px",
                        fontSize: 11,
                        fontWeight: 700,
                        background: isOvercapacity ? "#9ca3af" : "var(--brand)",
                        color: "#fff",
                        border: "none",
                        borderRadius: 4,
                        cursor: isOvercapacity ? "not-allowed" : "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                      }}
                      title={isOvercapacity ? `Cannot approve: ${assignedCount} pax exceeds ${cap} seats capacity!` : "Approve"}
                    >
                      <SvgCheck size={11} color="#fff" />
                      <span>{isOvercapacity ? "Overcap" : "Approve"}</span>
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
