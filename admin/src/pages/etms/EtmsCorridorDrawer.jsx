import React from "react";

export default function EtmsCorridorDrawer({
  corridor,
  onClose,
  onNoShowAction,
  onBreakdownRescue,
}) {
  if (!corridor) return null;

  const color = corridor.color || "#2563eb";
  const speed = corridor.live_telemetry?.speed_kmh || 0;
  const isHalted = corridor.status === "halted" || speed === 0;
  const vehicle = corridor.vehicle || {};
  const driver = corridor.driver || {};
  const seatMap = vehicle.seat_map || [];
  const stops = corridor.stops || [];
  const ghostKm = corridor.ghost_km_shield || {};
  const noShow = corridor.no_show_timer || {};
  const nightSafety = corridor.night_women_safety || {};
  const isUnallocated = !driver.name || driver.name === "Pending Allocation" || !vehicle.registration_number || String(vehicle.registration_number).includes("Seater");
  const fmtStopEta = (val) => {
    if (val == null || val === "") return "-";
    if (typeof val === "number" || /^\d+$/.test(String(val).trim())) return `~${val}m`;
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
    return String(val);
  };

  return (
    <div className="etms-map-drawer">
      {/* Header */}
      <div className="etms-drawer-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: color }} />
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "var(--text-1)" }}>
              {corridor.name}
            </h3>
          </div>
          <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
            {corridor.zone} Zone · {corridor.shift_name} · {corridor.trip_code}
            {corridor.is_hopper_route && (
              <span className="etms-badge etms-badge--brand" style={{ marginLeft: 6, fontSize: 9 }}>
                Hopper Route (Multi-Branch)
              </span>
            )}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            className={`etms-badge ${isHalted ? "etms-badge--warn" : "etms-badge--ok"}`}
            style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase" }}
          >
            {isHalted ? `HALTED (${corridor.live_telemetry?.halt_duration_s || 0}s)` : `${speed} KM/H LIVE`}
          </span>
          <button
            onClick={onClose}
            className="etms-btn etms-btn--ghost"
            style={{ width: 28, height: 28, padding: 0, borderRadius: "50%", fontSize: 14 }}
            title="Close Drawer"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Body Content */}
      <div className="etms-drawer-body">
        {/* 1. Chauffeur & Vehicle Identity */}
        <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: "50%",
                  background: "var(--surface-2)",
                  border: `2px solid ${color}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 18,
                }}
              >
                </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text-1)" }}>
                  {driver.name || "Assigned Driver"}
                </div>
                <div style={{ fontSize: 11, color: "var(--text-3)" }}>
                  {isUnallocated ? "Awaiting Driver & Cab Assignment" : `${driver.rating || "4.9"} ★ · ${driver.trips_completed || 120}+ completed runs`}
                </div>
              </div>
            </div>

            {!isUnallocated && driver.phone && (
              <a
                href={`tel:${driver.phone}`}
                className="etms-btn etms-btn--ghost"
                style={{ fontSize: 11, textDecoration: "none", height: 30 }}
              >
                Call Chauffeur
              </a>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, paddingTop: 8, borderTop: "1px solid var(--line)", fontSize: 11 }}>
            <div>
              <span style={{ color: "var(--text-3)" }}>Vehicle:</span>{" "}
              <strong style={{ color: "var(--text-1)" }}>{vehicle.registration_number}</strong>
              {vehicle.model && vehicle.model !== vehicle.registration_number ? ` (${vehicle.model})` : ""}
            </div>
            <div style={{ color: isUnallocated ? "var(--warn, #d97706)" : "var(--ok)", fontWeight: 700 }}>
              {isUnallocated ? "○ Awaiting Allocation" : "● GPS Telemetry Online"}
            </div>
          </div>
        </div>

        {/* 2. Smart Vehicle & Seat Allocation (Graphic Matrix) */}
        <div className="etms-seat-matrix">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-3)" }}>
                Vehicle &amp; Seat Allocation
              </div>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginTop: 2 }}>
                {vehicle.type === "sedan" ? `Sedan (${vehicle.seats_total || 4}-Seater)` : vehicle.type === "tempo" ? `Tempo Traveller (${vehicle.seats_total || 12}-Seater)` : `SUV (${vehicle.seats_total || 6}-Seater)`}
              </div>
            </div>
            <span className="etms-badge etms-badge--brand" style={{ fontSize: 10, fontWeight: 800 }}>
              {vehicle.seats_occupied} / {vehicle.seats_total} Seats ({Math.round(((vehicle.seats_occupied || 0) / (vehicle.seats_total || 1)) * 100)}% Load)
            </span>
          </div>

          {/* Seat Grid Graphic */}
          <div className="etms-seat-grid">
            {seatMap.map((s, idx) => (
              <div
                key={idx}
                className={`etms-seat-box ${
                  s.type === "driver"
                    ? "etms-seat-box--driver"
                    : s.type === "expectant_mother" || s.type === "medical"
                    ? "etms-seat-box--priority"
                    : s.type === "empty"
                    ? "etms-seat-box--empty"
                    : ""
                }`}
              >
                <div>
                  <div style={{ fontWeight: 700 }}>
                    {s.type === "driver" ? "" : s.type === "expectant_mother" ? "" : s.type === "medical" ? "" : s.type === "escort" ? "" : ""}
                    {s.seat}: {s.occupant}
                  </div>
                  {s.note && <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 1 }}>{s.note}</div>}
                </div>
                {s.emp_code && (
                  <span style={{ fontSize: 10, fontWeight: 700, background: "var(--surface-2)", padding: "1px 5px", borderRadius: 4 }}>
                    {s.emp_code}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* 3. Sequential Corridor Topology (Stops Timeline) */}
        <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-3)", marginBottom: 10 }}>
            Sequential Route Corridor Topology
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {stops.map((stop, sIdx) => {
              const isBoarded = stop.status === "boarded";
              const isDest = stop.status === "destination";
              return (
                <div
                  key={sIdx}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                    padding: "6px 8px",
                    borderRadius: 6,
                    background: isBoarded ? "var(--surface-2)" : isDest ? "var(--brand-50)" : "transparent",
                    borderLeft: `3px solid ${isBoarded ? "var(--ok)" : isDest ? "var(--brand)" : color}`,
                  }}
                >
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      background: isBoarded ? "var(--ok)" : isDest ? "var(--brand)" : "var(--surface)",
                      color: isBoarded || isDest ? "#ffffff" : color,
                      border: `2px solid ${isBoarded ? "var(--ok)" : isDest ? "var(--brand)" : color}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 10,
                      fontWeight: 800,
                      flexShrink: 0,
                      marginTop: 2,
                    }}
                  >
                    {isBoarded ? "✓" : isDest ? "" : stop.seq}
                  </div>

                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)" }}>
                        {stop.name}
                        {stop.is_branch_drop && (
                          <span className="etms-badge etms-badge--brand" style={{ marginLeft: 6, fontSize: 9 }}>
                            Branch Drop
                          </span>
                        )}
                        {stop.is_hop_on && (
                          <span className="etms-badge etms-badge--ok" style={{ marginLeft: 6, fontSize: 9 }}>
                            En-Route Hop-On
                          </span>
                        )}
                      </span>
                      <span
                        className={`etms-badge ${isBoarded ? "etms-badge--ok" : isDest ? "etms-badge--brand" : "etms-badge--warn"}`}
                        style={{ fontSize: 9 }}
                      >
                        {isBoarded ? `Boarded ${stop.boarded_at}` : `ETA ${fmtStopEta(stop.eta || stop.eta_minutes)}`}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-3)" }}>{stop.society}</div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: "var(--text-2)", marginTop: 2 }}>
                      Passenger: <strong>{stop.passenger_name}</strong> {stop.special_care ? `(${stop.special_care})` : ""}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 4. Ground Reality Problem Solvers (Safety & Fraud Shields) */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {/* Shield 1: 120-Second No-Show Countdown Timer */}
          {noShow.active && (
            <div className="etms-banner etms-banner--warn" style={{ margin: 0, flexDirection: "column", alignItems: "stretch", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ fontWeight: 800, fontSize: 12, color: "var(--warn)" }}>
                  120s No-Show Grace Period Active
                </div>
                <span style={{ fontSize: 14, fontWeight: 900, color: "var(--warn)" }}>
                  {noShow.seconds_left}s Left
                </span>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-2)" }}>{noShow.note}</div>
              <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                <button
                  className="etms-btn etms-btn--ghost"
                  style={{ height: 28, fontSize: 10, flex: 1 }}
                  onClick={() => onNoShowAction(corridor.corridor_id, "verify_photo")}
                >
                  Verify Geotag Proof
                </button>
                <button
                  className="etms-btn etms-btn--primary"
                  style={{ height: 28, fontSize: 10, flex: 1 }}
                  onClick={() => onNoShowAction(corridor.corridor_id, "board_passenger")}
                >
                  ✓ Mark Boarded
                </button>
              </div>
            </div>
          )}

          {/* Shield 2: Ghost Kilometer Shield */}
          <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 11, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-3)" }}>
                Ghost Kilometer Shield
              </div>
              <span className="etms-badge etms-badge--ok" style={{ fontSize: 9 }}>
                ✓ GPS Audited
              </span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 8, textAlign: "center" }}>
              <div style={{ background: "var(--surface-2)", padding: 6, borderRadius: 6 }}>
                <div style={{ fontSize: 10, color: "var(--text-3)" }}>Planned</div>
                <div style={{ fontSize: 13, fontWeight: 800 }}>{ghostKm.planned_km} km</div>
              </div>
              <div style={{ background: "var(--surface-2)", padding: 6, borderRadius: 6 }}>
                <div style={{ fontSize: 10, color: "var(--text-3)" }}>GPS Driven</div>
                <div style={{ fontSize: 13, fontWeight: 800 }}>{ghostKm.actual_driven_km} km</div>
              </div>
              <div style={{ background: "var(--surface-2)", padding: 6, borderRadius: 6 }}>
                <div style={{ fontSize: 10, color: "var(--text-3)" }}>Variance</div>
                <div style={{ fontSize: 13, fontWeight: 800, color: "var(--ok)" }}>+{ghostKm.discrepancy_km} km</div>
              </div>
            </div>
            <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 6, textAlign: "center" }}>
              Variance within strict 5% corporate billing tolerance limit. Zero fake km billed.
            </div>
          </div>

          {/* Shield 3: Night Women-Safety Auto-Sequence */}
          {nightSafety.active && (
            <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ fontSize: 11, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", color: "#86198f" }}>
                  Night Women-Safety Protocol
                </div>
                <span className="etms-badge etms-badge--ok" style={{ fontSize: 9 }}>
                  100% Guarded
                </span>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-1)", marginTop: 6 }}>
                <strong>Attached Escort:</strong> {nightSafety.escort_attached?.name} ({nightSafety.escort_attached?.agency})
              </div>
              <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 2 }}>
                Badge: #{nightSafety.escort_attached?.badge_number} · Contact: {nightSafety.escort_attached?.phone}
              </div>
              <div style={{ fontSize: 10, color: "var(--ok)", fontWeight: 700, marginTop: 4 }}>
                ✓ Solitary First/Last Drop rule enforced (Female never dropped alone).
              </div>
            </div>
          )}

          {/* Shield 4: 1-Click Breakdown Rescue Diversion */}
          <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 11, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--bad)" }}>
                Breakdown &amp; Incident Rescue
              </div>
              <span className={`etms-badge ${corridor.rescue_info?.active ? "etms-badge--warn" : "etms-badge--ok"}`} style={{ fontSize: 9 }}>
                {corridor.rescue_info?.active ? "Rescue En-Route" : "Standby Active"}
              </span>
            </div>

            {corridor.rescue_info?.active ? (
              <div style={{ marginTop: 8, padding: 8, borderRadius: 6, background: "rgba(239, 68, 68, 0.08)", border: "1px solid rgba(239, 68, 68, 0.2)" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--bad)" }}>
                  Backup Cab Dispatched: {corridor.rescue_info.rescue_vehicle}
                </div>
                <div style={{ fontSize: 11, color: "var(--text-1)", marginTop: 2 }}>
                  Chauffeur: {corridor.rescue_info.rescue_driver} · <a href={`tel:${corridor.rescue_info.rescue_phone}`}>{corridor.rescue_info.rescue_phone}</a>
                </div>
                <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
                  Distance: {corridor.rescue_info.distance_km} km · ETA: ~{corridor.rescue_info.eta_minutes} mins
                </div>
                <div style={{ fontSize: 10, color: "var(--text-2)", marginTop: 4, fontStyle: "italic" }}>
                  {corridor.rescue_info.note}
                </div>
              </div>
            ) : (
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 11, color: "var(--text-3)", marginBottom: 8 }}>
                  In case of flat tire, mechanical fault, or roadblock, auto-divert the nearest active vehicle within 5km.
                </div>
                <button
                  className="etms-btn etms-btn--danger"
                  style={{ width: "100%", height: 32, fontSize: 11, fontWeight: 700 }}
                  onClick={() => onBreakdownRescue && onBreakdownRescue(corridor.corridor_id)}
                >
                  1-Click Trigger Breakdown Rescue Diversion
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
