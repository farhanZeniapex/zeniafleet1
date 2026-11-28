import React, { useMemo } from "react";
import { statusPill, VehicleBadge, fmtPhone, EscortPill } from "../_shared.jsx";
import { SvgBolt, SvgPlay, SvgFlag, SvgWarning, SvgCheck } from "./DispatcherIcons.jsx";

export default function DispatcherTripLedger({
  trips = [],
  activeTripId = null,
  isSplitView = false,
  onSelectTrip,
  onAction,
  selectedTripIds = new Set(),
  onToggleSelectTrip,
  onToggleSelectAll,
}) {
  // Exception-first sorting: Breakdown/halts first, unassigned assets next, live runs, then allocated/completed
  const sortedTrips = useMemo(() => {
    return [...trips].sort((a, b) => {
      const getPriority = (t) => {
        if (t.status === "breakdown_halted") return 1;
        if (t.status === "rescue_dispatched") return 2;
        if (!t.vehicle_id || !t.driver_id) return 3;
        if (t.status === "on_trip") return 4;
        if (t.status === "dispatched") return 5;
        if (t.status === "allocated") return 6;
        if (t.status === "completed") return 8;
        return 7;
      };
      const pA = getPriority(a);
      const pB = getPriority(b);
      if (pA !== pB) return pA - pB;
      return b.id - a.id;
    });
  }, [trips]);

  const allocatedTrips = useMemo(() => {
    return sortedTrips.filter((t) => t.status === "allocated");
  }, [sortedTrips]);

  const isAllAllocatedSelected =
    allocatedTrips.length > 0 &&
    allocatedTrips.every((t) => selectedTripIds.has(t.id));

  if (!sortedTrips.length) {
    return (
      <div
        style={{
          padding: "36px 16px",
          textAlign: "center",
          background: "var(--surface)",
          border: "1px dashed var(--line)",
          borderRadius: 8,
          color: "var(--text-3)",
          fontSize: 12,
        }}
      >
        No trips matching the active criteria. Adjust filters or build new runs in Route Planning.
      </div>
    );
  }

  // =========================================================================
  // VIEW MODE A: SPLIT VIEW (HIGH-DENSITY 2-LINE COMPACT CARD LIST)
  // When right Cockpit is active, auto-morph to avoid table squashing!
  // =========================================================================
  if (isSplitView) {
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          maxHeight: "calc(100vh - 180px)",
          overflowY: "auto",
          paddingRight: 2,
        }}
      >
        {sortedTrips.map((t) => {
          const isSelected = activeTripId === t.id;
          const stops = t.etms_trip_stops || [];
          const boardedCount = stops.filter((s) => ["boarded", "dropped"].includes(s.boarding_status)).length;
          const totalPax = t.seats_filled || stops.length || 0;
          const isHalted = t.status === "breakdown_halted" || t.status === "rescue_dispatched";
          const vehReg = t.fleet_vehicle?.registration_number;
          const vehModel = t.fleet_vehicle?.brand_model || t.vehicle_label;
          const vehSeats = Number(t.fleet_vehicle?.seats) || Number(t.seats_total) || 6;
          const isOverload = totalPax > vehSeats;

          return (
            <div
              key={t.id}
              onClick={() => onSelectTrip(t.id)}
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                minHeight: 52,
                padding: "8px 10px",
                borderRadius: 6,
                border: "1px solid var(--line)",
                borderLeft: isSelected
                  ? "4px solid #0284c7"
                  : isHalted
                  ? "4px solid #ef4444"
                  : t.status === "on_trip"
                  ? "4px solid #10b981"
                  : t.status === "allocated"
                  ? "4px solid #64748b"
                  : "4px solid var(--line)",
                background: isSelected
                  ? "rgba(2, 132, 199, 0.08)"
                  : isHalted
                  ? "rgba(239, 68, 68, 0.04)"
                  : "var(--surface)",
                cursor: "pointer",
                transition: "all 0.1s ease",
                fontSize: 11.5,
                boxShadow: isSelected ? "0 2px 6px rgba(0,0,0,0.06)" : "none",
              }}
              onMouseEnter={(e) => {
                if (!isSelected) e.currentTarget.style.background = "var(--surface-2)";
              }}
              onMouseLeave={(e) => {
                if (!isSelected) e.currentTarget.style.background = isHalted ? "rgba(239, 68, 68, 0.04)" : "var(--surface)";
              }}
            >
              {/* Line 1: Trip #ID · Vehicle (Registration) <---> Status Pill */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0, overflow: "hidden" }}>
                  <strong style={{ color: "var(--ink)", fontSize: 12, flexShrink: 0 }}>
                    Trip #{t.id}
                  </strong>
                  <span style={{ color: "var(--text-3)", flexShrink: 0 }}>·</span>
                  <span
                    style={{
                      fontFamily: "'IBM Plex Mono', monospace",
                      fontSize: 11,
                      fontWeight: 600,
                      color: vehReg ? "var(--text-1)" : "#d97706",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                    title={vehReg ? `${vehModel} · ${vehReg}` : "Unassigned Cab"}
                  >
                    {vehReg ? (
                      <>
                        <span style={{ fontWeight: 550, color: "var(--text-2)" }}>
                          {vehModel ? vehModel.replace("Toyota ", "") : "Cab"}
                        </span>
                        <span style={{ margin: "0 3px", color: "var(--text-3)" }}>·</span>
                        <span style={{ fontWeight: 700 }}>{vehReg}</span>
                      </>
                    ) : (
                      "Unassigned Cab"
                    )}
                  </span>
                  {t.is_night && (
                    <span style={{ flexShrink: 0 }}>
                      <EscortPill label="ESCORT" />
                    </span>
                  )}
                </div>

                <div style={{ flexShrink: 0 }}>
                  {isOverload ? (
                    <span
                      style={{
                        background: "#fee2e2",
                        color: "#dc2626",
                        border: "1px solid #fca5a5",
                        fontSize: 9.5,
                        fontWeight: 800,
                        padding: "1px 6px",
                        borderRadius: 4,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                      }}
                      title={`Trip #${t.id} has ${totalPax} pax in a ${vehSeats}S cab. Overload lock active.`}
                    >
                      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                      OVERLOAD BLOCKED
                    </span>
                  ) : (
                    statusPill(t.status)
                  )}
                </div>
              </div>

              {/* Line 2: Chauffeur (+Phone) · Pax · Km <---> Quick Action */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontSize: 11,
                  color: "var(--text-3)",
                  marginTop: 4,
                  gap: 6,
                }}
              >
                <div style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <span style={{ fontWeight: 600, color: "var(--text-2)" }}>
                    {t.driver?.name || "No Driver"}
                  </span>
                  {t.driver?.phone_number && (
                    <span style={{ fontSize: 10, marginLeft: 4 }}>
                      ({fmtPhone(t.driver.phone_number)})
                    </span>
                  )}
                  <span style={{ margin: "0 4px" }}>·</span>
                  <span style={{ fontWeight: 600, color: "var(--text-2)" }}>
                    {boardedCount}/{totalPax} Pax
                  </span>
                  {t.distance_km && (
                    <>
                      <span style={{ margin: "0 4px" }}>·</span>
                      <span>{t.distance_km}km</span>
                    </>
                  )}
                </div>

                {/* Compact Action Button in Split View */}
                <div style={{ flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
                  {t.status === "allocated" && (
                    <button
                      type="button"
                      style={{
                        height: 22,
                        padding: "0 7px",
                        fontSize: 10,
                        fontWeight: 700,
                        background: "var(--brand)",
                        color: "#ffffff",
                        borderRadius: 3,
                        border: "none",
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                      }}
                      onClick={() => onAction("dispatch", t.id)}
                      title="Dispatch cab run"
                    >
                      <SvgBolt size={9} color="#fff" />
                      <span>Run</span>
                    </button>
                  )}

                  {t.status === "dispatched" && (
                    <div style={{ display: "inline-flex", gap: 3, alignItems: "center" }}>
                      {isOverload ? (
                        <>
                          <button
                            type="button"
                            disabled={true}
                            style={{
                              height: 22,
                              padding: "0 6px",
                              fontSize: 9.5,
                              fontWeight: 700,
                              background: "#fee2e2",
                              color: "#dc2626",
                              borderRadius: 3,
                              border: "1px solid #fca5a5",
                              cursor: "not-allowed",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                              opacity: 0.95,
                            }}
                            title={`Capacity Safety Lockout: ${totalPax} passengers exceeds ${vehSeats} seats capacity. Cannot start trip until resolved at Cab Allocation Desk!`}
                          >
                            <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                            <span>Locked</span>
                          </button>
                          <a
                            href="/w/corporate_live/cab-allocation"
                            style={{
                              fontSize: 9.5,
                              fontWeight: 700,
                              color: "#ea580c",
                              textDecoration: "none",
                              padding: "2px 5px",
                              border: "1px solid #fed7aa",
                              background: "#fff7ed",
                              borderRadius: 3,
                              display: "inline-flex",
                              alignItems: "center",
                            }}
                            title="Split corridor or reassign vehicle at Cab Allocation Desk"
                          >
                            Split ↗
                          </a>
                        </>
                      ) : (
                        <button
                          type="button"
                          style={{
                            height: 22,
                            padding: "0 7px",
                            fontSize: 10,
                            fontWeight: 700,
                            background: "#10b981",
                            color: "#ffffff",
                            borderRadius: 3,
                            border: "none",
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 3,
                          }}
                          onClick={() => onAction("start", t.id)}
                          title="Start trip"
                        >
                          <SvgPlay size={8} color="#fff" />
                          <span>Start</span>
                        </button>
                      )}
                    </div>
                  )}

                  {t.status === "on_trip" && (
                    <button
                      type="button"
                      style={{
                        height: 22,
                        padding: "0 7px",
                        fontSize: 10,
                        fontWeight: 650,
                        background: "var(--surface-2)",
                        color: "var(--text-1)",
                        borderRadius: 3,
                        border: "1px solid var(--line)",
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                      }}
                      onClick={() => onAction("end", t.id)}
                      title="End trip"
                    >
                      <SvgFlag size={9} />
                      <span>End</span>
                    </button>
                  )}

                  {t.status === "breakdown_halted" && (
                    <button
                      type="button"
                      style={{
                        height: 22,
                        padding: "0 7px",
                        fontSize: 10,
                        fontWeight: 800,
                        background: "#dc2626",
                        color: "#ffffff",
                        borderRadius: 3,
                        border: "none",
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                      }}
                      onClick={() => onAction("dispatch-rescue", t.id)}
                      title="Auto rescue"
                    >
                      <SvgWarning size={9} color="#fff" />
                      <span>Rescue</span>
                    </button>
                  )}

                  {t.status === "rescue_dispatched" && (
                    <button
                      type="button"
                      style={{
                        height: 22,
                        padding: "0 7px",
                        fontSize: 10,
                        fontWeight: 800,
                        background: "#059669",
                        color: "#ffffff",
                        borderRadius: 3,
                        border: "none",
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                      }}
                      onClick={() => onAction("confirm-handover", t.id)}
                      title="Confirm handover"
                    >
                      <SvgCheck size={9} color="#fff" />
                      <span>Handover</span>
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
  // VIEW MODE B: FULL VIEW (SPACIOUS 100% WIDTH 7-COLUMN LEDGER + CHECKBOXES)
  // =========================================================================
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        background: "var(--surface)",
        border: "1px solid var(--line)",
        borderRadius: 8,
        overflow: "hidden",
      }}
    >
      {/* Ledger Sticky Header */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "32px 55px 160px 150px 95px 130px 115px 1fr",
          alignItems: "center",
          gap: 8,
          height: 32,
          padding: "0 10px",
          background: "var(--surface-2)",
          borderBottom: "1px solid var(--line)",
          fontSize: 10.5,
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
          color: "var(--text-3)",
          userSelect: "none",
        }}
      >
        <div style={{ display: "flex", alignItems: "center" }}>
          <input
            type="checkbox"
            checked={isAllAllocatedSelected}
            onChange={(e) => onToggleSelectAll && onToggleSelectAll(e.target.checked)}
            title="Select all allocated trips for bulk dispatch"
            style={{ width: 13, height: 13, cursor: "pointer", accentColor: "var(--brand)" }}
          />
        </div>
        <div>#Trip</div>
        <div>Vehicle</div>
        <div>Chauffeur</div>
        <div>Pax</div>
        <div>Shift</div>
        <div>Status</div>
        <div style={{ textAlign: "right" }}>Actions</div>
      </div>

      {/* High-Density 48px Rows Container */}
      <div
        style={{
          maxHeight: "calc(100vh - 190px)",
          overflowY: "auto",
        }}
      >
        {sortedTrips.map((t) => {
          const isSelected = activeTripId === t.id;
          const isChecked = selectedTripIds.has(t.id);
          const stops = t.etms_trip_stops || [];
          const boardedCount = stops.filter((s) => ["boarded", "dropped"].includes(s.boarding_status)).length;
          const totalPax = t.seats_filled || stops.length || 0;
          const isHalted = t.status === "breakdown_halted" || t.status === "rescue_dispatched";
          const isAllocated = t.status === "allocated";
          const vehReg = t.fleet_vehicle?.registration_number;
          const vehSeats = Number(t.fleet_vehicle?.seats) || Number(t.seats_total) || 6;
          const isOverload = totalPax > vehSeats;

          return (
            <div
              key={t.id}
              onClick={() => onSelectTrip(t.id)}
              style={{
                display: "grid",
                gridTemplateColumns: "32px 55px 160px 150px 95px 130px 115px 1fr",
                alignItems: "center",
                gap: 8,
                minHeight: 48,
                padding: "4px 10px",
                borderBottom: "1px solid var(--line)",
                borderLeft: isSelected
                  ? "4px solid var(--brand)"
                  : isHalted
                  ? "4px solid #ef4444"
                  : t.status === "on_trip"
                  ? "4px solid #10b981"
                  : "4px solid transparent",
                background: isChecked
                  ? "rgba(2, 132, 199, 0.05)"
                  : isSelected
                  ? "var(--brand-50, rgba(2, 132, 199, 0.08))"
                  : isHalted
                  ? "rgba(239, 68, 68, 0.04)"
                  : "transparent",
                cursor: "pointer",
                transition: "background 0.1s ease",
                fontSize: 11.5,
              }}
              onMouseEnter={(e) => {
                if (!isSelected && !isChecked) e.currentTarget.style.background = "var(--surface-2)";
              }}
              onMouseLeave={(e) => {
                if (!isSelected && !isChecked) e.currentTarget.style.background = isHalted ? "rgba(239, 68, 68, 0.04)" : "transparent";
              }}
            >
              {/* Column 0: Row Checkbox for Bulk Actions */}
              <div style={{ display: "flex", alignItems: "center" }} onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={isChecked}
                  disabled={!isAllocated}
                  onChange={() => onToggleSelectTrip && onToggleSelectTrip(t.id)}
                  style={{
                    width: 13,
                    height: 13,
                    cursor: isAllocated ? "pointer" : "not-allowed",
                    accentColor: "var(--brand)",
                    opacity: isAllocated ? 1 : 0.25,
                  }}
                  title={isAllocated ? "Select for bulk dispatch" : "Only allocated cabs can be dispatched"}
                />
              </div>

              {/* Column 1: #Trip ID & Slip */}
              <div style={{ display: "flex", flexDirection: "column" }}>
                <span style={{ fontWeight: 800, color: "var(--ink)", fontSize: 12 }}>
                  #{t.id}
                </span>
                <span style={{ fontSize: 9.5, color: "var(--text-3)", fontFamily: "monospace" }}>
                  {t.slip_code?.replace(/^DUTY-/, "") || "SLIP"}
                </span>
              </div>

              {/* Column 2: Vehicle Monospace Badge */}
              <div style={{ minWidth: 0, overflow: "hidden" }}>
                {t.fleet_vehicle?.registration_number ? (
                  <VehicleBadge
                    reg={t.fleet_vehicle.registration_number}
                    model={t.fleet_vehicle.brand_model || t.vehicle_label}
                  />
                ) : (
                  <span style={{ color: "#d97706", fontSize: 10.5, fontWeight: 600 }}>
                    Unassigned Cab
                  </span>
                )}
              </div>

              {/* Column 3: Driver & Phone */}
              <div style={{ minWidth: 0, overflow: "hidden" }}>
                <div style={{ fontWeight: 650, color: "var(--text-1)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {t.driver?.name || "Unassigned"}
                </div>
                {t.driver?.phone_number && (
                  <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 1 }}>
                    {fmtPhone(t.driver.phone_number)}
                  </div>
                )}
              </div>

              {/* Column 4: Pax Boarding Fulfillment */}
              <div>
                <span style={{ fontWeight: 700, color: "var(--text-1)" }}>
                  {boardedCount} / {totalPax}
                </span>
                <span style={{ fontSize: 10, color: "var(--text-3)", marginLeft: 3 }}>Pax</span>
                {totalPax > 0 && (
                  <div style={{ height: 3, background: "var(--line)", borderRadius: 2, marginTop: 3, overflow: "hidden" }}>
                    <div
                      style={{
                        height: "100%",
                        width: `${Math.min(100, (boardedCount / totalPax) * 100)}%`,
                        background: boardedCount === totalPax ? "#10b981" : "var(--brand)",
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Column 5: Shift & Escort Safety */}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, color: "var(--text-1)", fontSize: 11, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {t.etms_shift?.code || "GEN"}
                  <span style={{ fontSize: 9.5, color: "var(--text-3)", textTransform: "capitalize", marginLeft: 4 }}>
                    ({t.direction || "commute"})
                  </span>
                </div>
                {t.is_night ? (
                  <div style={{ marginTop: 2 }}>
                    <EscortPill label="ESCORT" />
                  </div>
                ) : null}
              </div>

              {/* Column 6: Status Pill with 6px dot */}
              <div>
                {statusPill(t.status)}
              </div>

              {/* Column 7: Inline Quick Actions */}
              <div style={{ display: "flex", gap: 5, justifyContent: "flex-end", alignItems: "center" }} onClick={(e) => e.stopPropagation()}>
                {t.status === "allocated" && (
                  <button
                    type="button"
                    className="btn small"
                    style={{
                      height: 24,
                      padding: "0 8px",
                      fontSize: 10.5,
                      fontWeight: 700,
                      background: "var(--brand)",
                      color: "#ffffff",
                      borderRadius: 4,
                      border: "none",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      cursor: "pointer",
                    }}
                    onClick={() => onAction("dispatch", t.id)}
                    title="Dispatch driver duty"
                  >
                    <SvgBolt size={10} color="#ffffff" />
                    <span>Dispatch</span>
                  </button>
                )}

                {t.status === "dispatched" && (
                  <div style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                    {isOverload ? (
                      <>
                        <button
                          type="button"
                          disabled={true}
                          style={{
                            height: 24,
                            padding: "0 8px",
                            fontSize: 10,
                            fontWeight: 700,
                            background: "#fee2e2",
                            color: "#dc2626",
                            borderRadius: 4,
                            border: "1px solid #fca5a5",
                            cursor: "not-allowed",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            opacity: 0.95,
                          }}
                          title={`Capacity Hard Lockout: ${totalPax} passengers exceeds ${vehSeats} seats. Cannot start trip!`}
                        >
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                          <span>Start Blocked</span>
                        </button>
                        <a
                          href="/w/corporate_live/cab-allocation"
                          className="btn small"
                          style={{
                            height: 24,
                            padding: "0 8px",
                            fontSize: 10,
                            background: "var(--brand, #f94f10)",
                            color: "#ffffff",
                            textDecoration: "none",
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            border: "none",
                            borderRadius: 4,
                          }}
                          title="Auto-Split corridor at Cab Allocation Desk"
                        >
                          Auto-Split ↗
                        </a>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn small"
                        style={{
                          height: 24,
                          padding: "0 8px",
                          fontSize: 10.5,
                          fontWeight: 700,
                          background: "#10b981",
                          color: "#ffffff",
                          borderRadius: 4,
                          border: "none",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          cursor: "pointer",
                        }}
                        onClick={() => onAction("start", t.id)}
                        title="Start cab trip"
                      >
                        <SvgPlay size={9} color="#ffffff" />
                        <span>Start</span>
                      </button>
                    )}
                  </div>
                )}

                {t.status === "breakdown_halted" && (
                  <button
                    type="button"
                    className="btn small"
                    style={{
                      height: 24,
                      padding: "0 8px",
                      fontSize: 10.5,
                      fontWeight: 800,
                      background: "#dc2626",
                      color: "#ffffff",
                      borderRadius: 4,
                      border: "none",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      cursor: "pointer",
                    }}
                    onClick={() => onAction("dispatch-rescue", t.id)}
                    title="Dispatch emergency relief cab"
                  >
                    <SvgWarning size={10} color="#ffffff" />
                    <span>Rescue</span>
                  </button>
                )}

                {t.status === "rescue_dispatched" && (
                  <button
                    type="button"
                    className="btn small"
                    style={{
                      height: 24,
                      padding: "0 8px",
                      fontSize: 10.5,
                      fontWeight: 800,
                      background: "#059669",
                      color: "#ffffff",
                      borderRadius: 4,
                      border: "none",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      cursor: "pointer",
                    }}
                    onClick={() => onAction("confirm-handover", t.id)}
                    title="Confirm relief cab passenger transfer"
                  >
                    <SvgCheck size={10} color="#ffffff" />
                    <span>Handover</span>
                  </button>
                )}

                {t.status === "on_trip" && (
                  <button
                    type="button"
                    className="btn small"
                    style={{
                      height: 24,
                      padding: "0 8px",
                      fontSize: 10.5,
                      fontWeight: 650,
                      background: "var(--surface-2)",
                      color: "var(--text-1)",
                      borderRadius: 4,
                      border: "1px solid var(--line)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      cursor: "pointer",
                    }}
                    onClick={() => onAction("end", t.id)}
                    title="Complete trip"
                  >
                    <SvgFlag size={10} />
                    <span>End</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
