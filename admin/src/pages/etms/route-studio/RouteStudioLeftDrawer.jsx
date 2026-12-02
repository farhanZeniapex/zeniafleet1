import React, { useState, useMemo } from "react";
import { WL, IconPlus, IconCar } from "./routeStudioTheme.jsx";

export default React.memo(function RouteStudioLeftDrawer({
  poolByLocality = new Map(),
  employees = [],
  corridors = [],
  vehicles = [],
  selectedCorridorId,
  onSelectCorridor,
  onAddEmployeeToCorridor,
  onRemoveEmployeeFromCorridor,
  onFocusEmployee,
  onDeleteCorridor,
  onDeleteVipEmployee,
}) {
  const [tab, setTab] = useState("pool");
  const [routeFilter, setRouteFilter] = useState("all");
  const [poolFilter, setPoolFilter] = useState("all");
  const [openLocalities, setOpenLocalities] = useState(() => new Set());

  const filteredCorridors = useMemo(() => {
    if (routeFilter === "needs_cab") return corridors.filter((c) => !c.vehicle_id && !c.suggested_vehicle);
    if (routeFilter === "low_seats") {
      return corridors.filter((c) => {
        const cap = Number(c.seats_capacity || 4);
        const pax = (c.stops || []).length;
        return cap > 0 && pax / cap < 0.5;
      });
    }
    if (routeFilter === "escort") return corridors.filter((c) => c.needs_escort || c.safety_alert);
    return corridors;
  }, [corridors, routeFilter]);

  const toggleLoc = (loc) => {
    setOpenLocalities((prev) => {
      const next = new Set(prev);
      if (next.has(loc)) next.delete(loc);
      else next.add(loc);
      return next;
    });
  };

  return (
    <aside
      style={{
        width: 280,
        flexShrink: 0,
        background: WL.bgCard,
        borderRight: `1px solid ${WL.border}`,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", borderBottom: `1px solid ${WL.border}`, background: WL.bgBand }}>
        {[
          { id: "pool", label: "Emp", count: employees.filter((e) => !e.vip).length },
          { id: "routes", label: "Routes", count: corridors.length },
          { id: "cars", label: "Cars", count: vehicles.length },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            style={{
              padding: "8px 4px",
              fontSize: 11,
              fontWeight: 700,
              border: "none",
              borderBottom: tab === t.id ? `2px solid ${WL.primary}` : "2px solid transparent",
              background: tab === t.id ? WL.bgCard : "transparent",
              color: tab === t.id ? WL.text : WL.textMuted,
              cursor: "pointer",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {t.label} ({t.count})
          </button>
        ))}
      </div>

      {/* Always-visible Search & Filter Controls */}
      <div style={{ padding: "8px 8px 4px", borderBottom: `1px solid ${WL.border}`, display: "flex", flexDirection: "column", gap: 6 }}>
        <input
          type="text"
          placeholder="Search employee, ID, route, plate..."
          style={{ width: "100%", height: 28, fontSize: 11, padding: "0 8px", borderRadius: 5, border: `1px solid ${WL.border}`, background: WL.bgBand, color: WL.text, boxSizing: "border-box" }}
        />
        {tab === "pool" && (
          <div style={{ display: "flex", gap: 4 }}>
            {["all", "female", "vip"].map((f) => {
              const vipCorridorList = (corridors || []).filter((c) => c.is_vip || c.route_type === "VIP" || String(c.route_name || "").startsWith("VIP"));
              const vipEmpIdSet = new Set();
              vipCorridorList.forEach((c) => (c.stops || []).forEach((st) => {
                const sid = st.employee_id || st.etms_employee?.id || st.id;
                if (sid) vipEmpIdSet.add(sid);
              }));
              const vipCount = employees.filter((e) => e.vip || e.is_vip || vipEmpIdSet.has(e.id)).length || vipEmpIdSet.size || vipCorridorList.length;
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => setPoolFilter(f)}
                  style={{
                    flex: 1,
                    fontSize: 10,
                    fontWeight: 700,
                    padding: "3px 4px",
                    borderRadius: 4,
                    border: `1px solid ${WL.border}`,
                    background: poolFilter === f ? WL.primary : WL.bgBand,
                    color: poolFilter === f ? "#FFFFFF" : WL.textMuted,
                    cursor: "pointer",
                    textTransform: "capitalize",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                  }}
                >
                  <span>{f}</span>
                  {f === "vip" && (
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 800,
                        padding: "0 4px",
                        borderRadius: 8,
                        background: poolFilter === "vip" ? "#F59E0B" : "#FEF3C7",
                        color: poolFilter === "vip" ? "#FFFFFF" : "#B45309",
                      }}
                    >
                      {vipCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 8 }}>
        {tab === "pool" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {employees
              .filter((emp) => {
                if (poolFilter === "female" && (emp.gender || "").toUpperCase() !== "F") return false;
                const isVipCorridorEmp = (corridors || []).some((c) => (c.is_vip || c.route_type === "VIP" || String(c.route_name || "").startsWith("VIP")) && (c.stops || []).some((st) => (st.employee_id || st.etms_employee?.id || st.id) === emp.id));
                if (poolFilter === "vip" && !emp.vip && !emp.is_vip && !isVipCorridorEmp) return false;
                return true;
              })
              .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
              .slice(0, 120)
              .map((emp) => {
                const isFemale = (emp.gender || "").toUpperCase() === "F";
                const activeStops = corridors.find((c) => c.id === selectedCorridorId)?.stops || [];
                const isAdded = activeStops.some((s) => s.employee_id === emp.id || s.etms_employee?.id === emp.id);
                const initials = String(emp.name || "EM").split(" ").filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
                return (
                  <div
                    key={emp.id}
                    draggable
                    onClick={() => isAdded && onFocusEmployee?.(emp)}
                    onDragStart={(e) => e.dataTransfer.setData("application/json", JSON.stringify(emp))}
                    style={{
                      padding: "6px 8px",
                      borderRadius: 6,
                      border: `1px solid ${isAdded ? WL.success : WL.border}`,
                      background: isAdded ? "#F0FDF4" : WL.bgCard,
                      display: "flex",
                      flexDirection: "column",
                      gap: 3,
                      cursor: isAdded ? "pointer" : "grab",
                      transition: "all 0.2s ease",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                        <div
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: "50%",
                            background: isFemale ? "#7C3AED" : WL.primary,
                            color: "#FFFFFF",
                            fontSize: 9.5,
                            fontWeight: 800,
                            display: "grid",
                            placeItems: "center",
                            flexShrink: 0,
                          }}
                        >
                          {initials}
                        </div>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: WL.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {emp.name}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                        {isAdded ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveEmployeeFromCorridor?.(emp);
                            }}
                            style={{
                              border: `1px solid ${WL.danger}`,
                              background: "#FEF2F2",
                              color: WL.danger,
                              borderRadius: 4,
                              padding: "2px 6px",
                              fontSize: 9.5,
                              fontWeight: 700,
                              cursor: "pointer",
                              whiteSpace: "nowrap",
                            }}
                          >
                            Remove
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddEmployeeToCorridor?.(emp);
                            }}
                            style={{
                              border: `1px solid ${WL.border}`,
                              background: WL.bgBand,
                              color: WL.text,
                              borderRadius: 4,
                              padding: "2px 6px",
                              fontSize: 9.5,
                              fontWeight: 700,
                              cursor: "pointer",
                              whiteSpace: "nowrap",
                            }}
                          >
                            + Add
                          </button>
                        )}
                        {String(emp.id).startsWith("vip-emp-") && (
                          <button
                            type="button"
                            title="Delete VIP guest"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteVipEmployee?.(emp.id);
                            }}
                            style={{
                              border: `1px solid ${WL.danger}`,
                              background: "#FEF2F2",
                              color: WL.danger,
                              borderRadius: 4,
                              padding: "2px 5px",
                              fontSize: 10,
                              fontWeight: 800,
                              lineHeight: 1,
                              cursor: "pointer",
                            }}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                    <div style={{ fontSize: 9.5, color: WL.textMuted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", paddingLeft: 28 }}>
                      <span style={{ fontWeight: 650, color: WL.info }}>{emp.emp_code}</span>
                      {" · "}
                      {emp.pickup_point || emp.home_address || "Location"}
                      {" · "}
                      <span style={{ fontWeight: 700, color: isFemale ? "#7C3AED" : WL.textMuted }}>{isFemale ? "F·Escort" : "M"}</span>
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        {tab === "routes" && (
          <>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 8 }}>
              {[
                { id: "all", label: "All" },
                { id: "needs_cab", label: "Needs Cab" },
                { id: "low_seats", label: "Low Seats" },
                { id: "escort", label: "Escort Alert" },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRouteFilter(f.id)}
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: "2px 7px",
                    borderRadius: 12,
                    border: `1px solid ${WL.border}`,
                    background: routeFilter === f.id ? WL.primary : WL.bgBand,
                    color: routeFilter === f.id ? "#FFFFFF" : WL.textMuted,
                    cursor: "pointer",
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              {filteredCorridors.map((c, cIdx) => {
                const active = c.id === selectedCorridorId;
                const stops = c.etms_trip_stops || c.stops || [];
                const veh = c.fleet_vehicle || c.vehicle;
                const cap = Number(c.seats_capacity || veh?.seats || 4);
                const km = c.distance_km || 0;
                const mins = c.est_duration_mins || 0;
                const isVip = Boolean(c.is_vip || String(c.route_name || "").startsWith("VIP"));
                const displayName = isVip ? `VIP Route #${cIdx + 1}` : (c.route_name || `Corridor #${c.id}`);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onSelectCorridor(c.id)}
                    style={{
                      textAlign: "left",
                      padding: "7px 9px",
                      borderRadius: 6,
                      border: `1px solid ${active ? WL.primary : (isVip ? "#F59E0B" : WL.border)}`,
                      background: active ? WL.bgBand : (isVip ? "#FFFBEB" : WL.bgCard),
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      gap: 3,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5, fontWeight: 700, color: WL.text, gap: 4 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                        <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{displayName}</span>
                        {isVip && (
                          <span style={{ fontSize: 8.5, fontWeight: 800, padding: "1px 5px", borderRadius: 4, background: "#FEF3C7", color: "#B45309", border: "1px solid #F59E0B", flexShrink: 0 }}>
                            VIP
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: WL.bgBand, color: WL.text, fontVariantNumeric: "tabular-nums" }}>
                          {stops.length}/{cap} Pax
                        </span>
                        <span
                          role="button"
                          tabIndex={0}
                          title="Delete route"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteCorridor?.(c.id);
                          }}
                          style={{
                            fontSize: 11,
                            fontWeight: 800,
                            lineHeight: 1,
                            padding: "2px 5px",
                            borderRadius: 4,
                            color: WL.danger,
                            background: "#FEF2F2",
                            border: `1px solid ${WL.danger}`,
                            cursor: "pointer",
                          }}
                        >
                          ×
                        </span>
                      </div>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10, color: WL.textMuted, fontVariantNumeric: "tabular-nums" }}>
                      <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {veh?.registration_number || "Unassigned"} {c.driver?.name ? `· ${c.driver.name}` : ""}
                      </span>
                      <span style={{ flexShrink: 0 }}>{km} km · {mins}m</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {tab === "cars" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            {vehicles.map((v) => (
              <div key={v.id} style={{ padding: "6px 8px", borderRadius: 6, border: `1px solid ${WL.border}`, display: "flex", alignItems: "center", gap: 7, fontSize: 11 }}>
                <IconCar size={14} color={WL.textMuted} />
                <div>
                  <div style={{ fontWeight: 700, color: WL.text }}>{v.registration_number}</div>
                  <div style={{ fontSize: 10, color: WL.textMuted }}>{v.brand_model} ({v.seats || 4}S)</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
});
