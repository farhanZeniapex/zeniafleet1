import React, { useState } from "react";
import {
  WL,
  IconCar,
  IconAlertTriangle,
  IconGripVertical,
  IconTrash2,
  IconSparkles,
  IconSplit,
  IconMerge,
  IconShieldCheck,
} from "./routeStudioTheme.jsx";

export default React.memo(function RouteStudioRightDock({
  corridor,
  corridors = [],
  vehicles = [],
  onSwapVehicle,
  onRemoveStop,
  onReorderStop,
  onRecalcTsp,
  onSplitCorridor,
  onMergeCorridor,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}) {
  const [rightTab, setRightTab] = useState("cab");
  const [scope, setScope] = useState("today");
  const [dragIdx, setDragIdx] = useState(null);

  const stops = corridor?.etms_trip_stops || corridor?.stops || [];
  const veh = corridor?.fleet_vehicle || corridor?.vehicle;
  const cap = Number(corridor?.seats_capacity || veh?.seats || 4);
  const bookedVehicleIds = new Set(corridors.filter((c) => c.id !== corridor?.id && c.vehicle_id).map((c) => c.vehicle_id));
  const bookedDriverIds = new Set(corridors.filter((c) => c.id !== corridor?.id && (c.driver_id || c.driver?.id)).map((c) => c.driver_id || c.driver?.id));
  const alerts = [];
  if (corridor) {
    if (stops.length > cap) {
      alerts.push({
        id: "overcap",
        title: `Overcapacity (${stops.length}/${cap} Seats)`,
        desc: `${corridor.route_name || "Corridor"} has ${stops.length} pax for a ${cap}-seater. Select a larger cab (e.g. 8S/12S) or split route.`,
        showCabSelect: true,
        actionLabel: "Split Route",
        onAction: () => onSplitCorridor?.(corridor.id),
      });
    }
    if (corridor.needs_escort || corridor.safety_alert) {
      alerts.push({
        id: "escort",
        title: "Escort Mandate",
        desc: `${corridor.route_name || "Corridor"} requires night female escort compliance.`,
      });
    }
    if (!corridor.vehicle_id && !veh) {
      alerts.push({
        id: "nocab",
        title: "Unassigned Cab",
        desc: `${corridor.route_name || "Corridor"} (${stops.length} pax) has no vehicle assigned. Pick a cab below:`,
        showCabSelect: true,
      });
    }
  }

  return (
    <aside
      style={{
        width: 310,
        flexShrink: 0,
        background: WL.bgCard,
        borderLeft: `1px solid ${WL.border}`,
        display: "flex",
        flexDirection: "column",
        height: "100%",
        overflow: "hidden",
        minHeight: 0,
      }}
    >
      {/* Header */}
      <div style={{ padding: "10px 12px", borderBottom: `1px solid ${WL.border}` }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
          <strong style={{ fontSize: 13, color: WL.text }}>{corridor ? (corridor.route_name || `Corridor ${corridor.id}`) : "No Corridor Selected"}</strong>
          <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 6px", borderRadius: 4, background: WL.bgBand, color: WL.info }}>
            {corridor ? `Trip #${corridor.id}` : "Draft"}
          </span>
        </div>
        <div style={{ marginTop: 4, display: "flex", alignItems: "center", gap: 8, fontSize: 10.5, color: WL.success, fontWeight: 700 }}>
          <span>{corridor ? "Live On-Road" : "Standby"}</span>
          <span style={{ color: WL.textMuted, fontVariantNumeric: "tabular-nums" }}>
            {(() => {
              const km = Number(corridor?.distance_km || 0);
              const mins = Number(corridor?.est_duration_mins || 0) || Math.round(km * 2);
              const dur = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
              return `${km} km · ${dur}`;
            })()}
          </span>
        </div>
      </div>

      {/* 2-Tab Bar: Assigned Cab | Alerts & Issues */}
      <div style={{ display: "flex", borderBottom: `1px solid ${WL.border}`, background: WL.bgCard, flexShrink: 0 }}>
        <button
          type="button"
          onClick={() => setRightTab("cab")}
          style={{
            flex: 1,
            padding: "8px 6px",
            border: "none",
            borderBottom: rightTab === "cab" ? `2px solid ${WL.accent}` : "2px solid transparent",
            background: "transparent",
            color: rightTab === "cab" ? WL.accent : WL.textMuted,
            fontSize: 11,
            fontWeight: 700,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
          }}
        >
          <IconCar size={13} color={rightTab === "cab" ? WL.accent : WL.textMuted} />
          <span>Assigned Cab</span>
        </button>
        <button
          type="button"
          onClick={() => setRightTab("alerts")}
          style={{
            flex: 1,
            padding: "8px 6px",
            border: "none",
            borderBottom: rightTab === "alerts" ? `2px solid ${WL.danger}` : "2px solid transparent",
            background: "transparent",
            color: rightTab === "alerts" ? WL.danger : WL.textMuted,
            fontSize: 11,
            fontWeight: 700,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
          }}
        >
          <IconAlertTriangle size={13} color={alerts.length > 0 ? WL.danger : WL.textMuted} />
          <span>Alerts &amp; Issues ({alerts.length})</span>
        </button>
      </div>

      {rightTab === "alerts" ? (
        <div style={{ flex: 1, overflowY: "auto", padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {alerts.length === 0 ? (
            <div style={{ padding: 16, textAlign: "center", fontSize: 11, color: WL.textMuted, border: `1px dashed ${WL.border}`, borderRadius: 6 }}>
              No active alerts or issues for this corridor.
            </div>
          ) : (
            alerts.map((a) => (
              <div key={a.id} style={{ padding: "8px 10px", borderRadius: 6, border: `1px solid ${WL.border}`, background: WL.bgBand }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, color: WL.danger }}>
                  <IconAlertTriangle size={13} color={WL.danger} />
                  <span>{a.title}</span>
                </div>
                <div style={{ marginTop: 3, fontSize: 10.5, color: WL.textMuted }}>{a.desc}</div>
                {a.showCabSelect && (
                  <select
                    value={corridor?.vehicle_id || ""}
                    onChange={(e) => e.target.value && onSwapVehicle?.(corridor.id, Number(e.target.value))}
                    style={{ marginTop: 6, width: "100%", height: 26, fontSize: 10.5, borderRadius: 4, border: `1px solid ${WL.border}`, background: WL.bgCard, color: WL.text }}
                  >
                    <option value="">Select Cab ({stops.length}+ Seats)...</option>
                    {vehicles.map((v) => {
                      const isBooked = bookedVehicleIds.has(v.id) || (v.driver_id && bookedDriverIds.has(v.driver_id));
                      return (
                        <option key={v.id} value={v.id} disabled={isBooked}>
                          {v.registration_number} ({v.model || "Cab"} · {v.seats || 4} Seats){isBooked ? " [Booked]" : ""}
                        </option>
                      );
                    })}
                  </select>
                )}
                {a.actionLabel && a.onAction && (
                  <button
                    type="button"
                    onClick={a.onAction}
                    style={{
                      marginTop: 6,
                      padding: "4px 8px",
                      borderRadius: 4,
                      border: `1px solid ${WL.accent}`,
                      background: WL.bgCard,
                      color: WL.accent,
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {a.actionLabel}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      ) : (
        <>
          {/* Assigned Cab Card */}
      <div style={{ padding: 10, borderBottom: `1px solid ${WL.border}`, background: WL.bgBand }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 700, color: WL.text }}>
            <IconCar size={14} />
            <span>{veh?.registration_number || "Unassigned Cab"}</span>
          </div>
          <span style={{ fontSize: 11, fontWeight: 800, color: stops.length > cap ? WL.danger : WL.text, fontVariantNumeric: "tabular-nums" }}>
            {stops.length}/{cap} Seats
          </span>
        </div>
        <div style={{ fontSize: 10.5, color: WL.textMuted, marginBottom: 6 }}>
          {(() => {
            const drv = corridor?.driver || veh?.driver || veh?.fleet_driver;
            const dName = drv?.name || veh?.driver_name || corridor?.driver_name;
            const dPhone = drv?.phone_number || drv?.phone || veh?.driver_phone || corridor?.driver_phone;
            if (dName) return `${dName} · ${dPhone || "-"}`;
            return veh ? "Driver Assigned (Cab Ready)" : "No driver assigned";
          })()}
        </div>
        <select
          value={corridor?.vehicle_id || ""}
          disabled={!corridor}
          onChange={(e) => onSwapVehicle?.(corridor.id, Number(e.target.value))}
          style={{ width: "100%", height: 28, fontSize: 11, borderRadius: 5, border: `1px solid ${WL.border}`, background: WL.bgCard, color: WL.text }}
        >
          <option value="">
            {veh ? `Current: ${veh.registration_number} (${veh.model || "Cab"} · ${veh.seats || 4} Seats)` : "Switch / Upgrade Cab..."}
          </option>
          {vehicles.map((v) => {
            const isBooked = bookedVehicleIds.has(v.id) || (v.driver_id && bookedDriverIds.has(v.driver_id));
            return (
              <option key={v.id} value={v.id} disabled={isBooked}>
                Switch to: {v.registration_number} ({v.model || "Cab"} · {v.seats || 4} Seats){isBooked ? " [Booked]" : ""}
              </option>
            );
          })}
        </select>
        {corridor && stops.length > cap && (
          <div style={{ marginTop: 6, padding: "6px 8px", borderRadius: 5, background: "#FEF2F2", border: `1px solid ${WL.danger}`, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: WL.danger }}>
              Overcapacity ({stops.length}/{cap})
            </span>
            <div style={{ display: "flex", gap: 4 }}>
              {vehicles.find((v) => Number(v.seats || 4) > cap) && (
                <button
                  type="button"
                  onClick={() => {
                    const larger = vehicles.find((v) => Number(v.seats || 4) > cap);
                    if (larger) onSwapVehicle?.(corridor.id, larger.id);
                  }}
                  style={{ padding: "2px 6px", borderRadius: 4, border: `1px solid ${WL.accent}`, background: WL.bgCard, color: WL.accent, fontSize: 9.5, fontWeight: 700, cursor: "pointer" }}
                >
                  Upgrade
                </button>
              )}
              <button
                type="button"
                onClick={() => onSplitCorridor?.(corridor.id)}
                style={{ padding: "2px 6px", borderRadius: 4, border: `1px solid ${WL.danger}`, background: WL.bgCard, color: WL.danger, fontSize: 9.5, fontWeight: 700, cursor: "pointer" }}
              >
                Split
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Sequential Stop Dock */}
      <div style={{ padding: "6px 10px 4px", borderBottom: `1px solid ${WL.border}`, display: "flex", alignItems: "center", justifyContent: "space-between", background: WL.bgBand, flexShrink: 0 }}>
        <span style={{ fontSize: 10, fontWeight: 700, color: WL.text, letterSpacing: "0.03em" }}>SEQUENTIAL STOP DOCK</span>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            disabled={!canUndo}
            onClick={() => onUndo?.()}
            style={{ padding: "1px 6px", fontSize: 9.5, fontWeight: 700, borderRadius: 4, border: `1px solid ${WL.border}`, background: WL.bgCard, color: canUndo ? WL.text : WL.textMuted, cursor: canUndo ? "pointer" : "default", opacity: canUndo ? 1 : 0.45 }}
            title="Undo last stop edit"
          >
            Undo
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={() => onRedo?.()}
            style={{ padding: "1px 6px", fontSize: 9.5, fontWeight: 700, borderRadius: 4, border: `1px solid ${WL.border}`, background: WL.bgCard, color: canRedo ? WL.text : WL.textMuted, cursor: canRedo ? "pointer" : "default", opacity: canRedo ? 1 : 0.45 }}
            title="Redo stop edit"
          >
            Redo
          </button>
        </div>
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 5 }}>
        {stops.map((s, idx) => {
          const empName = s.etms_employee?.name || s.employee_name || s.name || "Stop";
          const empCode = s.etms_employee?.emp_code || s.emp_code || "";
          const addr = s.address || s.etms_employee?.pickup_point || s.etms_employee?.home_address || "";
          const etaStr = s.eta && !isNaN(Date.parse(s.eta))
            ? new Date(s.eta).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true })
            : (s.eta || "--:--");
          return (
          <div
            key={s.id || idx}
            draggable
            onDragStart={() => setDragIdx(idx)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragIdx !== null && dragIdx !== idx) {
                onReorderStop?.(corridor.id, dragIdx, idx);
              }
              setDragIdx(null);
            }}
            onDragEnd={() => setDragIdx(null)}
            style={{
              padding: "6px 8px",
              borderRadius: 6,
              border: `1px solid ${dragIdx === idx ? WL.accent : WL.border}`,
              background: WL.bgCard,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
              fontSize: 11,
              cursor: "grab",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <IconGripVertical size={12} color={WL.textMuted} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 650, color: WL.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {idx + 1}. {empName} {empCode && <span style={{ fontWeight: 500, fontSize: 9.5, color: WL.info }}>({empCode})</span>}
                </div>
                <div style={{ fontSize: 9.5, color: WL.textMuted, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {etaStr} {addr ? `· ${addr}` : ""} {s.needs_escort && <IconShieldCheck size={10} color={WL.info} />}
                </div>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
              <button
                type="button"
                disabled={idx === 0}
                onClick={() => onReorderStop?.(corridor.id, idx, idx - 1)}
                title="Move up"
                style={{ background: "none", border: `1px solid ${WL.border}`, borderRadius: 4, color: idx === 0 ? WL.border : WL.textMuted, cursor: idx === 0 ? "default" : "pointer", fontSize: 8.5, lineHeight: 1, padding: "3px 4px" }}
              >
                ▲
              </button>
              <button
                type="button"
                disabled={idx === stops.length - 1}
                onClick={() => onReorderStop?.(corridor.id, idx, idx + 1)}
                title="Move down"
                style={{ background: "none", border: `1px solid ${WL.border}`, borderRadius: 4, color: idx === stops.length - 1 ? WL.border : WL.textMuted, cursor: idx === stops.length - 1 ? "default" : "pointer", fontSize: 8.5, lineHeight: 1, padding: "3px 4px" }}
              >
                ▼
              </button>
              <button
                type="button"
                onClick={() => onRemoveStop?.(corridor.id, s)}
                title="Remove stop"
                style={{ background: "none", border: "none", color: WL.danger, cursor: "pointer", padding: 2 }}
              >
                <IconTrash2 size={13} />
              </button>
            </div>
          </div>
          );
        })}
      </div>
        </>
      )}

      {/* Footer Actions */}
      <div style={{ padding: "10px 10px 12px", borderTop: `1px solid ${WL.border}`, display: "flex", flexDirection: "column", gap: 8, background: WL.bgBand, flexShrink: 0 }}>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            onClick={() => onRecalcTsp?.(corridor.id)}
            style={{ flex: 1.3, height: 32, borderRadius: 6, border: "none", background: WL.text, color: "#FFFFFF", fontSize: 11.5, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}
          >
            <IconSparkles size={13} color="#FFFFFF" />
            <span>AI Recalc</span>
          </button>
          <button
            type="button"
            onClick={() => onSplitCorridor?.(corridor.id)}
            style={{ flex: 1, height: 32, padding: "0 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: WL.bgCard, color: WL.text, fontSize: 11, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 4 }}
          >
            <IconSplit size={12} />
            <span>Split</span>
          </button>
          <button
            type="button"
            onClick={() => onMergeCorridor?.(corridor.id)}
            style={{ flex: 1, height: 32, padding: "0 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: WL.bgCard, color: WL.text, fontSize: 11, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 4 }}
          >
            <IconMerge size={12} />
            <span>Merge</span>
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <span style={{ fontSize: 10.5, fontWeight: 600, color: WL.textMuted }}>Scope:</span>
          <div style={{ display: "inline-flex", borderRadius: 6, border: "1px solid #CBD5E1", background: WL.bgCard, padding: 2, gap: 2 }}>
            <button
              type="button"
              onClick={() => setScope("today")}
              style={{
                padding: "3px 8px",
                borderRadius: 4,
                border: "none",
                background: scope === "today" ? WL.text : "transparent",
                color: scope === "today" ? "#FFFFFF" : WL.textMuted,
                fontWeight: 700,
                cursor: "pointer",
                fontSize: 10,
              }}
            >
              Today Only
            </button>
            <button
              type="button"
              onClick={() => setScope("master")}
              style={{
                padding: "3px 8px",
                borderRadius: 4,
                border: "none",
                background: scope === "master" ? WL.text : "transparent",
                color: scope === "master" ? "#FFFFFF" : WL.textMuted,
                fontWeight: 700,
                cursor: "pointer",
                fontSize: 10,
              }}
            >
              Master Template
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
});
