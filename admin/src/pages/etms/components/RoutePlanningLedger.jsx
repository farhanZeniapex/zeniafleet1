import React, { useMemo } from "react";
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
  const color = isOver ? "#dc2626" : "var(--brand, #ea580c)";

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }} title={isOver ? `OVERCAPACITY: ${asg}/${cap} Pax!` : `${asg}/${cap} Seats (${pct}%)`}>
      <div
        style={{
          width: 32,
          height: 4,
          background: isOver ? "rgba(220, 38, 38, 0.2)" : "var(--line)",
          borderRadius: 2,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: "100%",
            background: color,
            borderRadius: 2,
          }}
        />
      </div>
      <span
        style={{
          fontFamily: "'IBM Plex Mono', monospace",
          fontSize: 10,
          fontWeight: 700,
          color: isOver ? "#dc2626" : "var(--text-2)",
        }}
      >
        {asg}/{cap}{isOver && "!"}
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
  onSplitRoute = () => {},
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
          const cap = r.seats_capacity || 4;
          const isOvercapacity = assignedCount > cap;
          const isLowOccupancy = !isOvercapacity && (assignedCount / cap) < 0.5;

          return (
            <div
              key={r.route_index || idx}
              onClick={() => onSelectRoute(r.originalIndex)}
              style={{
                background: isSelected
                  ? "#fff7ed"
                  : isOvercapacity
                  ? "#fef2f2"
                  : "var(--surface)",
                border: isSelected
                  ? "1.5px solid #ea580c"
                  : isOvercapacity
                  ? "1px solid #fca5a5"
                  : "1px solid var(--line)",
                borderLeft: isSelected
                  ? "4px solid #ea580c"
                  : isOvercapacity
                  ? "3px solid #dc2626"
                  : "3px solid transparent",
                borderRadius: 8,
                padding: "7px 11px",
                cursor: "pointer",
                transition: "all 0.18s cubic-bezier(0.16, 1, 0.3, 1)",
                transform: isSelected ? "translateX(3px)" : "none",
                boxShadow: isSelected
                  ? "0 3px 10px rgba(234, 88, 12, 0.16)"
                  : "none",
              }}
              onMouseEnter={(e) => {
                if (!isSelected) {
                  e.currentTarget.style.background = "var(--surface-2)";
                  e.currentTarget.style.transform = "translateX(2px)";
                }
              }}
              onMouseLeave={(e) => {
                if (!isSelected) {
                  e.currentTarget.style.background = isOvercapacity ? "#fef2f2" : "var(--surface)";
                  e.currentTarget.style.transform = "none";
                }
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
                  <strong style={{ color: isSelected ? "#ea580c" : "var(--ink)", fontSize: 12.5, whiteSpace: "nowrap" }}>
                    Corridor {r.route_index}
                  </strong>
                  {isSelected && (
                    <span
                      style={{
                        background: "rgba(234, 88, 12, 0.12)",
                        color: "#ea580c",
                        fontSize: 9,
                        fontWeight: 800,
                        padding: "1px 5px",
                        borderRadius: 3,
                        letterSpacing: "0.04em",
                        flexShrink: 0,
                      }}
                    >
                      ACTIVE
                    </span>
                  )}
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

              {/* Row 2: Required Vehicle Sizing Category & Stops Flow <---> Escort / Health / Quick Action */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  marginTop: 6,
                  fontSize: 11,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1, flexWrap: "wrap" }}>
                  {/* Dynamic Multi-Round Rotation Pill */}
                  {r.round_number && (
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 800,
                        padding: "1px 6px",
                        borderRadius: 3,
                        background: r.round_number === 1 ? "#ecfdf5" : r.round_number === 2 ? "#eff6ff" : "#fef3c7",
                        color: r.round_number === 1 ? "#065f46" : r.round_number === 2 ? "#1e40af" : "#92400e",
                        border: `1px solid ${r.round_number === 1 ? "#a7f3d0" : r.round_number === 2 ? "#bfdbfe" : "#fde68a"}`,
                        whiteSpace: "nowrap",
                      }}
                      title={`Driver Duty Compliant: ${r.cab_rotation_label} (Max 3 rounds / 8h daily limit enforced)`}
                    >
                      Round {r.round_number} / 3
                    </span>
                  )}
                  {r.is_market_adhoc && (
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 800,
                        padding: "1px 6px",
                        borderRadius: 3,
                        background: "#fef2f2",
                        color: "#b91c1c",
                        border: "1px solid #fca5a5",
                        whiteSpace: "nowrap",
                      }}
                      title={r.market_adhoc_reason || "Driver duty hours / active garage vehicles exhausted. Market Spot Cab required."}
                    >
                      ⚠️ Market Spot Cab Needed
                    </span>
                  )}
                  {r.isolated_feeder_warning && (
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 750,
                        padding: "1px 5px",
                        borderRadius: 3,
                        background: "#fffbeb",
                        color: "#b45309",
                        border: "1px solid #fde68a",
                        whiteSpace: "nowrap",
                      }}
                      title={r.isolated_feeder_warning.message}
                    >
                      ⚡ 1-Pax Small Feeder
                    </span>
                  )}
                  <span
                    style={{
                      fontFamily: "inherit",
                      fontWeight: 650,
                      fontSize: 10.5,
                      padding: "2px 7px",
                      borderRadius: 4,
                      background: "var(--surface-2)",
                      color: "var(--text-2)",
                      border: "1px solid var(--line)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      whiteSpace: "nowrap",
                    }}
                    title={`Required Vehicle Fleet Category: ${r.vehicle_class || "8-Seater MPV"}`}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 17h14v-5l-2-6H7L5 12v5z"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/></svg>
                    <span>{r.suggested_vehicle?.registration_number ? `${r.suggested_vehicle.registration_number} (${cap}S)` : (r.vehicle_class || `${cap}-Seater Fleet Cab`)}</span>
                  </span>
                  <span style={{ color: "var(--text-3)" }}>·</span>
                  <span style={{ color: "var(--text-2)", fontWeight: 600, fontSize: 11, whiteSpace: "nowrap" }}>
                    {(r.stops || []).length} Stops Flow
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
                        background: "rgba(147, 51, 234, 0.1)",
                        color: "#9333ea",
                        border: "1px solid #d8b4fe",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                      }}
                    >
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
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
                  {isOvercapacity ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSplitRoute(r);
                      }}
                      style={{
                        height: 22,
                        padding: "0 8px",
                        fontSize: 10,
                        fontWeight: 700,
                        background: "var(--brand, #ea580c)",
                        color: "#ffffff",
                        border: "none",
                        borderRadius: 4,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        boxShadow: "0 1px 2px rgba(0,0,0,0.12)",
                      }}
                      title={`Split overloaded corridor (${assignedCount} pax) into 2 balanced cabs`}
                    >
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
                      <span>Split Corridor</span>
                    </button>
                  ) : r.is_allocated ? (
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
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: r.trip_status === "on_trip" ? "#16a34a" : "#ea580c",
                        }}
                      />
                      <span>{r.trip_status || "Allocated"}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onApproveRoute(r);
                      }}
                      disabled={committing}
                      style={{
                        height: 22,
                        padding: "0 8px",
                        fontSize: 10.5,
                        fontWeight: 700,
                        background: "rgba(234, 88, 12, 0.08)",
                        color: "var(--brand, #ea580c)",
                        border: "1px solid rgba(234, 88, 12, 0.35)",
                        borderRadius: 4,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                        transition: "all 0.12s ease",
                      }}
                      title="Approve this corridor and send to Cab Allocation Desk"
                    >
                      <SvgCheck size={10} color="var(--brand, #ea580c)" />
                      <span>Approve →</span>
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
            <th>Required Fleet Category</th>
            <th>Stops Sequence</th>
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
                  background: isSelected
                    ? "rgba(234, 88, 12, 0.08)"
                    : (isOvercapacity ? "#fef2f2" : undefined),
                  boxShadow: isSelected ? "inset 4px 0 0 #ea580c" : "none",
                  cursor: "pointer",
                  transition: "background 0.15s ease",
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
                    <strong style={{ color: isSelected ? "#ea580c" : "inherit" }}>Corridor {r.route_index}</strong>
                    {isSelected && (
                      <span
                        style={{
                          background: "rgba(234, 88, 12, 0.12)",
                          color: "#ea580c",
                          fontSize: 9,
                          fontWeight: 800,
                          padding: "1px 5px",
                          borderRadius: 3,
                          letterSpacing: "0.04em",
                        }}
                      >
                        ACTIVE
                      </span>
                    )}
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
                  <span
                    style={{
                      fontFamily: "inherit",
                      fontWeight: 650,
                      fontSize: 10.5,
                      padding: "2px 7px",
                      borderRadius: 4,
                      background: "var(--surface-2)",
                      color: "var(--text-2)",
                      border: "1px solid var(--line)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 17h14v-5l-2-6H7L5 12v5z"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/></svg>
                    <span>{r.vehicle_class || `${cap}-Seater Fleet Cab`}</span>
                  </span>
                </td>

                <td>
                  <span style={{ fontWeight: 600, color: "var(--text-1)", fontSize: 11.5 }}>
                    {(r.stops || []).length} Passengers Flow
                  </span>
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
                  {isOvercapacity ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSplitRoute(r);
                      }}
                      style={{
                        height: 24,
                        padding: "0 10px",
                        fontSize: 11,
                        fontWeight: 700,
                        background: "var(--brand, #f94f10)",
                        color: "#ffffff",
                        border: "none",
                        borderRadius: 4,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        boxShadow: "0 1px 2px rgba(0,0,0,0.12)",
                      }}
                      title={`Split overloaded corridor (${assignedCount} pax) into 2 balanced cabs`}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
                      <span>Split Corridor</span>
                    </button>
                  ) : r.is_allocated ? (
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
                      onClick={() => onApproveRoute(r)}
                      disabled={committing}
                      style={{
                        height: 24,
                        padding: "0 10px",
                        fontSize: 11,
                        fontWeight: 700,
                        background: "rgba(234, 88, 12, 0.08)",
                        color: "var(--brand, #ea580c)",
                        border: "1px solid rgba(234, 88, 12, 0.35)",
                        borderRadius: 4,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        transition: "all 0.12s ease",
                      }}
                      title="Approve corridor and send to Cab Allocation Desk"
                    >
                      <SvgCheck size={11} color="var(--brand, #ea580c)" />
                      <span>Approve →</span>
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
