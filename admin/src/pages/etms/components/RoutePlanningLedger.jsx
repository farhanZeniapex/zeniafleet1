import React, { useMemo } from "react";
import { VehicleBadge, EscortPill, fmtPhone, cleanCorridorName } from "../_shared.jsx";
import { formatDurationHm } from "./shiftUtils.jsx";
import { validateSeatCapacity } from "../services/routeEngine.js";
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

const renderCabStatusPill = (rt) => {
  const plate =
    rt?.vehicle_plate ||
    rt?.cab_number ||
    rt?.suggested_vehicle?.registration_number ||
    null;
  const hasCab = Boolean(plate || rt?.assigned_vehicle_id || rt?.suggested_vehicle?.id || rt?.driver_name);
  if (hasCab) {
    return (
      <span
        style={{
          fontSize: 9.5,
          fontWeight: 750,
          padding: "1px 6px",
          borderRadius: 4,
          background: "#ecfdf5",
          color: "#065f46",
          border: "1px solid #a7f3d0",
          fontFamily: "'IBM Plex Mono', monospace",
          whiteSpace: "nowrap",
        }}
      >
        {plate || "Cab Assigned"}
      </span>
    );
  }
  return (
    <span
      style={{
        fontSize: 9.5,
        fontWeight: 750,
        padding: "1px 6px",
        borderRadius: 4,
        background: "#fff1f2",
        color: "#be123c",
        border: "1px solid #fecdd3",
        whiteSpace: "nowrap",
      }}
    >
      Cab Missing
    </span>
  );
};

const LockSvg = ({ locked }) =>
  locked ? (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="#F59E0B" stroke="#B45309" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" fill="none" />
    </svg>
  ) : (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#64748B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 7.6-1.7" />
    </svg>
  );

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
  pairedMode = false,
  pairedGroups = [],
  lockedRouteIds = new Set(),
  selectedRouteIds = new Set(),
  onToggleLock = () => {},
  onToggleSelectRoute = null,
  formatRouteTitle = (r, n) => `Route ${n} · ${r?.display_title || r?.belt_label || "Zone"}`,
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
  const getRouteUid = (r, fallbackIdx = 0) =>
    String(r?.id ?? r?.trip_id ?? `${r?.direction || "login"}-${r?.route_index ?? fallbackIdx}`);

  const uniquePairedGroups = [];
  const seenPairKeys = new Set();
  for (const grp of pairedGroups || []) {
    const k = grp?.key || getRouteUid(grp?.inRoute || grp?.outRoute);
    if (seenPairKeys.has(k)) continue;
    seenPairKeys.add(k);
    uniquePairedGroups.push(grp);
  }

  const uniqueRoutes = [];
  const seenRouteKeys = new Set();
  for (let i = 0; i < routes.length; i++) {
    const rk = getRouteUid(routes[i], i);
    if (seenRouteKeys.has(rk)) continue;
    seenRouteKeys.add(rk);
    uniqueRoutes.push(routes[i]);
  }

  if (false && viewMode === "split" && pairedMode && uniquePairedGroups.length > 0) {
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 7,
          maxHeight: "calc(100vh - 280px)",
          overflowY: "auto",
          paddingRight: 4,
        }}
      >
        {uniquePairedGroups.map((grp, gIdx) => {
          const inR = grp.inRoute;
          const outR = grp.outRoute;
          const primary = inR || outR;
          const inIdx = grp.inOriginalIndex;
          const outIdx = grp.outOriginalIndex;
          const isInActive = inIdx != null && selectedRouteIdx === inIdx;
          const isOutActive = outIdx != null && selectedRouteIdx === outIdx;
          const isSelected = isInActive || isOutActive;
          const activeLeg = isOutActive && outR ? outR : primary;
          const assignedCount = activeLeg.seats_assigned || (activeLeg.stops || []).length;
          const cap = activeLeg.seats_capacity || 4;
          const { isOvercapacity } = validateSeatCapacity(assignedCount, cap);
          const beltLabel = activeLeg.belt_label || cleanCorridorName(activeLeg.route_name).replace(/\s*\([^)]*\)/g, "");
          const inTime = inR?.leg_time || "10:00 AM";
          const outTime = outR?.leg_time || "07:01 PM";

          return (
            <div
              key={grp.key || gIdx}
              onClick={() => onSelectRoute(isSelected ? selectedRouteIdx : (inIdx ?? outIdx ?? 0))}
              style={{
                background: isSelected ? "#fff7ed" : isOvercapacity ? "#fef2f2" : "var(--surface)",
                border: isSelected ? "1.5px solid #ea580c" : "1px solid var(--line)",
                borderLeft: isSelected ? "4px solid #ea580c" : "3px solid transparent",
                borderRadius: 8,
                padding: "8px 11px",
                cursor: "pointer",
                transition: "all 0.16s ease",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                  <input
                    type="checkbox"
                    disabled={Boolean(activeLeg.is_approved)}
                    title={activeLeg.is_approved ? `Already approved as Trip #${activeLeg.trip_id || activeLeg.trip_number}` : "Select route"}
                    checked={Boolean(
                      !activeLeg.is_approved &&
                      (onToggleSelectRoute
                        ? (inR && selectedRouteIds?.has(getRouteUid(inR))) ||
                          (outR && selectedRouteIds?.has(getRouteUid(outR)))
                        : selectedRoutes?.has(activeLeg.route_index))
                    )}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      if (activeLeg.is_approved) return;
                      e.stopPropagation();
                      const nextChecked = e.target.checked;
                      const uids = [inR ? getRouteUid(inR) : null, outR ? getRouteUid(outR) : null].filter(Boolean);
                      if (onToggleSelectRoute) {
                        onToggleSelectRoute(uids, nextChecked);
                      } else {
                        const uniqIdx = Array.from(new Set([inR?.route_index, outR?.route_index].filter((x) => x != null)));
                        uniqIdx.forEach((ri) => onToggleSelect(ri));
                      }
                    }}
                    style={{ width: 14, height: 14, cursor: activeLeg.is_approved ? "not-allowed" : "pointer", opacity: activeLeg.is_approved ? 0.35 : 1, flexShrink: 0 }}
                  />
                  <strong style={{ color: isSelected ? "#ea580c" : "var(--ink)", fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {formatRouteTitle(activeLeg, gIdx + 1)}
                  </strong>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  {activeLeg.is_approved ? (
                    <span
                      style={{
                        height: 20,
                        padding: "0 6px",
                        borderRadius: 4,
                        fontSize: 9.5,
                        fontWeight: 750,
                        border: "1px solid #a7f3d0",
                        background: "#ecfdf5",
                        color: "#065f46",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        whiteSpace: "nowrap",
                      }}
                    >
                      Approved · Trip #{activeLeg.trip_id || activeLeg.trip_number || gIdx + 1}
                    </span>
                  ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (inR) onToggleLock(getRouteUid(inR));
                      if (outR) onToggleLock(getRouteUid(outR));
                    }}
                    title="Lock/unlock corridor from scenario re-optimization"
                    style={{
                      height: 20,
                      padding: "0 6px",
                      borderRadius: 4,
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: "pointer",
                      border: (inR && lockedRouteIds?.has(getRouteUid(inR))) || (outR && lockedRouteIds?.has(getRouteUid(outR)))
                        ? "1px solid #d97706"
                        : "1px solid var(--line)",
                      background: (inR && lockedRouteIds?.has(getRouteUid(inR))) || (outR && lockedRouteIds?.has(getRouteUid(outR)))
                        ? "#fef3c7"
                        : "var(--surface-2)",
                      color: (inR && lockedRouteIds?.has(getRouteUid(inR))) || (outR && lockedRouteIds?.has(getRouteUid(outR)))
                        ? "#b45309"
                        : "var(--text-3)",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <LockSvg locked={Boolean((inR && lockedRouteIds?.has(getRouteUid(inR))) || (outR && lockedRouteIds?.has(getRouteUid(outR))))} />
                      <span>{(inR && lockedRouteIds?.has(getRouteUid(inR))) || (outR && lockedRouteIds?.has(getRouteUid(outR))) ? "Locked" : "Lock"}</span>
                    </span>
                  </button>
                  )}
                  <CapacityGauge assigned={assignedCount} capacity={cap} />
                  <span style={{ color: "var(--text-3)", fontSize: 11, whiteSpace: "nowrap", flexShrink: 0 }}>
                    {activeLeg.distance_km} km · {formatDurationHm(activeLeg.duration_min ?? activeLeg.est_duration_mins)}
                  </span>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginTop: 6, flexWrap: "nowrap", minWidth: 0 }}>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                  {inR && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onSelectRoute(inIdx); }}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 10,
                        fontWeight: 700,
                        padding: "2px 7px",
                        borderRadius: 4,
                        cursor: "pointer",
                        background: isInActive ? "#059669" : "#ecfdf5",
                        color: isInActive ? "#ffffff" : "#065f46",
                        border: "1px solid #a7f3d0",
                      }}
                    >
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: isInActive ? "#ffffff" : "#10b981" }} />
                      IN {inTime}
                    </button>
                  )}
                  {outR && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onSelectRoute(outIdx); }}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 10,
                        fontWeight: 700,
                        padding: "2px 7px",
                        borderRadius: 4,
                        cursor: "pointer",
                        background: isOutActive ? "#ea580c" : "#fff7ed",
                        color: isOutActive ? "#ffffff" : "#c2410c",
                        border: "1px solid #fdba74",
                      }}
                    >
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: isOutActive ? "#ffffff" : "#f97316" }} />
                      OUT {outTime}
                    </button>
                  )}
                </div>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 10.5, fontWeight: 700, color: "var(--text-2)", whiteSpace: "nowrap", flexShrink: 0 }}>
                  <span>{activeLeg.vehicle_class || `${cap}-Seater`}</span>
                  {renderCabStatusPill(activeLeg)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  if (viewMode === "split") {
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 7,
          maxHeight: "calc(100vh - 280px)",
          overflowY: "auto",
          paddingRight: 4,
        }}
      >
        {uniqueRoutes.map((r, idx) => {
          const uid = getRouteUid(r, idx);
          const isSelected = selectedRouteIdx === r.originalIndex;
          const isLocked = Boolean(lockedRouteIds?.has(uid));
          const assignedCount = r.seats_assigned || (r.stops || []).length;
          const cap = r.seats_capacity || 4;
          const { isOvercapacity } = validateSeatCapacity(assignedCount, cap);
          const beltLabel = r.belt_label || cleanCorridorName(r.route_name).replace(/\s*\([^)]*\)/g, "");
          const isOut = String(r.direction || "").toLowerCase() === "logout";
          const legTime = r.leg_time || (isOut ? "07:01 PM" : "10:00 AM");

          return (
            <div
              key={uid}
              onClick={() => onSelectRoute(r.originalIndex)}
              style={{
                background: isSelected ? "#fff7ed" : isOvercapacity ? "#fef2f2" : "var(--surface)",
                border: isSelected ? "1.5px solid #ea580c" : isOvercapacity ? "1px solid #fca5a5" : "1px solid var(--line)",
                borderLeft: isSelected ? "4px solid #ea580c" : isOvercapacity ? "3px solid #dc2626" : "3px solid transparent",
                borderRadius: 8,
                padding: "8px 11px",
                cursor: "pointer",
                transition: "all 0.16s ease",
              }}
            >
              {/* Line 1: Checkbox · Route N · Belt <---> Lock + Capacity + Distance/Duration */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                  <input
                    type="checkbox"
                    disabled={Boolean(r.is_approved)}
                    title={r.is_approved ? `Already approved as Trip #${r.trip_id || r.trip_number}` : "Select route"}
                    checked={Boolean(
                      !r.is_approved &&
                      (onToggleSelectRoute ? selectedRouteIds?.has(uid) : selectedRoutes?.has(r.route_index))
                    )}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      if (r.is_approved) return;
                      e.stopPropagation();
                      if (onToggleSelectRoute) {
                        onToggleSelectRoute([uid], e.target.checked);
                      } else {
                        onToggleSelect(r.route_index);
                      }
                    }}
                    style={{ width: 14, height: 14, cursor: r.is_approved ? "not-allowed" : "pointer", opacity: r.is_approved ? 0.35 : 1, flexShrink: 0 }}
                  />
                  <strong style={{ color: isSelected ? "#ea580c" : "var(--ink)", fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {formatRouteTitle(r, r.route_index || idx + 1)}
                  </strong>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  {r.is_approved ? (
                    <span
                      style={{
                        height: 20,
                        padding: "0 6px",
                        borderRadius: 4,
                        fontSize: 9.5,
                        fontWeight: 750,
                        border: "1px solid #a7f3d0",
                        background: "#ecfdf5",
                        color: "#065f46",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        whiteSpace: "nowrap",
                      }}
                    >
                      Approved · Trip #{r.trip_id || r.trip_number || idx + 1}
                    </span>
                  ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleLock(uid);
                    }}
                    title="Lock/unlock corridor from scenario re-optimization"
                    style={{
                      height: 20,
                      padding: "0 6px",
                      borderRadius: 4,
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: "pointer",
                      border: isLocked ? "1px solid #d97706" : "1px solid var(--line)",
                      background: isLocked ? "#fef3c7" : "var(--surface-2)",
                      color: isLocked ? "#b45309" : "var(--text-3)",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <LockSvg locked={isLocked} />
                      <span>{isLocked ? "Locked" : "Lock"}</span>
                    </span>
                  </button>
                  )}
                  <CapacityGauge assigned={assignedCount} capacity={cap} />
                  <span style={{ color: "var(--text-3)", fontSize: 11, whiteSpace: "nowrap", flexShrink: 0 }}>
                    {r.distance_km} km · {formatDurationHm(r.duration_min ?? r.est_duration_mins)}
                  </span>
                </div>
              </div>

              {/* Line 2: Direction Pill <---> Vehicle Class */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginTop: 6, flexWrap: "nowrap", minWidth: 0 }}>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    fontSize: 10,
                    fontWeight: 700,
                    padding: "2px 7px",
                    borderRadius: 4,
                    background: isSelected ? (isOut ? "#ea580c" : "#059669") : (isOut ? "#fff7ed" : "#ecfdf5"),
                    color: isSelected ? "#ffffff" : (isOut ? "#c2410c" : "#065f46"),
                    border: `1px solid ${isOut ? "#fdba74" : "#a7f3d0"}`,
                  }}
                >
                  <span style={{ width: 6, height: 6, borderRadius: "50%", background: isSelected ? "#ffffff" : (isOut ? "#f97316" : "#10b981") }} />
                  {isOut ? `OUT ${legTime}` : `IN ${legTime}`}
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 10.5, fontWeight: 700, color: "var(--text-2)", whiteSpace: "nowrap", flexShrink: 0 }}>
                  <span>{r.vehicle_class || `${cap}-Seater`}</span>
                  {renderCabStatusPill(r)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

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
                  <strong>{formatDurationHm(r.est_duration_mins)}</strong>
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
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
