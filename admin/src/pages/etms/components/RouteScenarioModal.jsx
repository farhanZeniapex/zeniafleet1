import React, { useState } from "react";

export default function RouteScenarioModal({
  open = false,
  loading = false,
  applying = false,
  error = null,
  scenarios = [],
  lockedCount = 0,
  unlockedCount = 0,
  unlockedRoutes = [],
  onClose = () => {},
  onApplyPlan = () => {},
  onSaveCustomScenario = () => {},
  onDeleteCustomScenario = () => {},
}) {
  const [builderOpen, setBuilderOpen] = useState(false);
  const [customName, setCustomName] = useState("My 60m Plan");
  const [maxRideMin, setMaxRideMin] = useState(60);
  const [maxCabs, setMaxCabs] = useState("auto");
  const [allowShuttleWait, setAllowShuttleWait] = useState(0);

  if (!open) return null;
  const effectiveUnlockedCount = unlockedCount || (Array.isArray(unlockedRoutes) ? unlockedRoutes.length : 0);

  const handleCreateCustom = (e) => {
    e.preventDefault();
    if (!customName.trim()) return;
    onSaveCustomScenario({
      id: `cust-${Date.now()}`,
      name: customName.trim(),
      max_ride_min: Number(maxRideMin) || 60,
      max_cabs: maxCabs,
      allow_shuttle_wait: Number(allowShuttleWait) || 0,
    });
    setBuilderOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgba(15, 23, 42, 0.55)",
        backdropFilter: "blur(2px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(980px, 100%)",
          maxHeight: "88vh",
          overflowY: "auto",
          background: "var(--surface, #ffffff)",
          borderRadius: 12,
          border: "1px solid var(--line, #e2e8f0)",
          boxShadow: "0 20px 50px rgba(15, 23, 42, 0.25)",
          padding: 18,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            marginBottom: 12,
            paddingBottom: 10,
            borderBottom: "1px solid var(--line, #e2e8f0)",
          }}
        >
          <div>
            <div style={{ fontSize: 15, fontWeight: 800, color: "var(--ink, #0f172a)" }}>
              Compare Routing Scenarios
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-3, #64748b)", marginTop: 2 }}>
              <strong>{effectiveUnlockedCount}</strong> unlocked corridor{effectiveUnlockedCount === 1 ? "" : "s"}
              {lockedCount > 0 ? ` · ${lockedCount} locked frozen` : ""}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              onClick={() => setBuilderOpen((v) => !v)}
              style={{
                height: 28,
                padding: "0 10px",
                borderRadius: 6,
                border: "1px solid #c7d2fe",
                background: builderOpen ? "#4f46e5" : "#eef2ff",
                color: builderOpen ? "#ffffff" : "#4338ca",
                fontSize: 11.5,
                fontWeight: 750,
                cursor: "pointer",
              }}
            >
              + Custom Scenario
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{
                height: 28,
                padding: "0 10px",
                borderRadius: 6,
                border: "1px solid var(--line, #cbd5e1)",
                background: "var(--surface-2, #f8fafc)",
                color: "var(--text-2, #334155)",
                fontSize: 11.5,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Close
            </button>
          </div>
        </div>

        {/* Inline 4-field Custom Scenario Builder */}
        {builderOpen && (
          <form
            onSubmit={handleCreateCustom}
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "flex-end",
              gap: 8,
              padding: "10px 12px",
              marginBottom: 14,
              borderRadius: 8,
              background: "#eef2ff",
              border: "1px solid #c7d2fe",
            }}
          >
            <div style={{ flex: "1 1 160px" }}>
              <div style={{ fontSize: 10, fontWeight: 750, color: "#4338ca", marginBottom: 3 }}>Scenario Name</div>
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="My 60m Plan"
                style={{ width: "100%", height: 28, padding: "0 8px", fontSize: 11.5, borderRadius: 6, border: "1px solid #c7d2fe", boxSizing: "border-box" }}
              />
            </div>
            <div>
              <div style={{ fontSize: 10, fontWeight: 750, color: "#4338ca", marginBottom: 3 }}>Max Ride (min)</div>
              <select
                value={maxRideMin}
                onChange={(e) => setMaxRideMin(Number(e.target.value))}
                style={{ height: 28, padding: "0 8px", fontSize: 11.5, borderRadius: 6, border: "1px solid #c7d2fe", background: "#fff" }}
              >
                {[30, 45, 60, 75, 90].map((m) => (
                  <option key={m} value={m}>{m}m</option>
                ))}
              </select>
            </div>
            <div>
              <div style={{ fontSize: 10, fontWeight: 750, color: "#4338ca", marginBottom: 3 }}>Max Cabs</div>
              <select
                value={maxCabs}
                onChange={(e) => setMaxCabs(e.target.value)}
                style={{ height: 28, padding: "0 8px", fontSize: 11.5, borderRadius: 6, border: "1px solid #c7d2fe", background: "#fff" }}
              >
                <option value="auto">Auto</option>
                <option value="1">1</option>
                <option value="2">2</option>
                <option value="3">3</option>
                <option value="4">4</option>
              </select>
            </div>
            <div>
              <div style={{ fontSize: 10, fontWeight: 750, color: "#4338ca", marginBottom: 3 }}>Evening Wait</div>
              <select
                value={allowShuttleWait}
                onChange={(e) => setAllowShuttleWait(Number(e.target.value))}
                style={{ height: 28, padding: "0 8px", fontSize: 11.5, borderRadius: 6, border: "1px solid #c7d2fe", background: "#fff" }}
              >
                <option value={0}>0m (Direct)</option>
                <option value={15}>15m (2-Round Shuttle)</option>
              </select>
            </div>
            <button
              type="submit"
              style={{
                height: 28,
                padding: "0 12px",
                borderRadius: 6,
                border: "none",
                background: "#4f46e5",
                color: "#ffffff",
                fontSize: 11.5,
                fontWeight: 750,
                cursor: "pointer",
              }}
            >
              Simulate &amp; Save
            </button>
          </form>
        )}

        {loading ? (
          <div style={{ padding: "36px 16px", textAlign: "center", color: "var(--text-3)", fontSize: 12.5 }}>
            Simulating fleet scenarios...
          </div>
        ) : error ? (
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#b91c1c",
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            {error}
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(265px, 1fr))",
              gap: 12,
            }}
          >
            {scenarios.map((sc) => {
              const isRec = Boolean(sc.is_recommended && sc.cost_valid);
              const cabDelta = Number(sc.cab_delta ?? 0);
              const cabBadgeText =
                cabDelta > 0
                  ? `Saves ${cabDelta} Cab${cabDelta > 1 ? "s" : ""}`
                  : cabDelta < 0
                  ? `+${Math.abs(cabDelta)} Extra Cab${Math.abs(cabDelta) > 1 ? "s" : ""}`
                  : "Same Cabs";

              return (
                <div
                  key={sc.key}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    background: isRec ? "#fff7ed" : sc.is_custom ? "#f5f3ff" : "var(--surface-2, #f8fafc)",
                    border: isRec ? "1.5px solid #ea580c" : sc.is_custom ? "1px solid #c4b5fd" : "1px solid var(--line, #e2e8f0)",
                    borderRadius: 10,
                    padding: 12,
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 800, color: "var(--ink, #0f172a)" }}>
                        {sc.title}
                      </div>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        {isRec && (
                          <span
                            style={{
                              fontSize: 9.5,
                              fontWeight: 800,
                              padding: "2px 7px",
                              borderRadius: 99,
                              background: "#ea580c",
                              color: "#ffffff",
                            }}
                          >
                            RECOMMENDED
                          </span>
                        )}
                        {sc.is_custom && sc.custom_id && (
                          <button
                            type="button"
                            onClick={() => onDeleteCustomScenario(sc.custom_id)}
                            title="Delete saved custom scenario"
                            style={{
                              width: 20,
                              height: 20,
                              borderRadius: 99,
                              border: "1px solid #cbd5e1",
                              background: "#ffffff",
                              color: "#64748b",
                              fontSize: 12,
                              fontWeight: 800,
                              lineHeight: 1,
                              cursor: "pointer",
                            }}
                          >
                            &times;
                          </button>
                        )}
                      </div>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 9 }}>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 750,
                          padding: "3px 7px",
                          borderRadius: 5,
                          background: cabDelta >= 0 ? "#ecfdf5" : "#fef3c7",
                          color: cabDelta >= 0 ? "#065f46" : "#b45309",
                          border: `1px solid ${cabDelta >= 0 ? "#a7f3d0" : "#fde68a"}`,
                        }}
                      >
                        Cabs: {sc.total_cabs} ({cabBadgeText})
                      </span>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 750,
                          padding: "3px 7px",
                          borderRadius: 5,
                          background: "var(--surface, #ffffff)",
                          color: sc.max_ride_mins > 90 ? "#b45309" : "var(--ink, #0f172a)",
                          border: "1px solid var(--line, #e2e8f0)",
                        }}
                      >
                        Max Ride: {sc.max_ride_mins}m
                      </span>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 750,
                          padding: "3px 7px",
                          borderRadius: 5,
                          background: "var(--surface, #ffffff)",
                          color: sc.evening_wait_mins > 0 ? "#b45309" : "#065f46",
                          border: "1px solid var(--line, #e2e8f0)",
                        }}
                      >
                        Eve Wait: {sc.evening_wait_mins || 0}m
                      </span>
                    </div>

                    {sc.consolidation_diff && (
                      <div
                        style={{
                          marginTop: 8,
                          fontSize: 11,
                          fontWeight: 700,
                          color: "var(--text-2, #334155)",
                          background: "var(--surface, #ffffff)",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 6,
                          padding: "5px 8px",
                        }}
                      >
                        {sc.consolidation_diff}
                      </div>
                    )}

                    <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
                      {(sc.routes || []).slice(0, 2).map((rt, rIdx) => (
                        <div
                          key={rIdx}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            fontSize: 10.5,
                            padding: "4px 7px",
                            borderRadius: 5,
                            background: "var(--surface, #ffffff)",
                            border: "1px solid var(--line, #e2e8f0)",
                            color: "var(--text-2)",
                          }}
                        >
                          <span style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {rt.direction === "logout" ? "OUT" : "IN"} · {rt.display_title || rt.belt_label || rt.route_name}
                            {rt.round_number > 1 ? ` (R${rt.round_number})` : ""}
                          </span>
                          <span style={{ fontFamily: "'IBM Plex Mono', monospace", flexShrink: 0, marginLeft: 6 }}>
                            {rt.seats_assigned}/{rt.seats_capacity} · {rt.est_duration_mins}m
                          </span>
                        </div>
                      ))}
                      {(sc.routes || []).length > 2 && (
                        <div style={{ fontSize: 10, color: "var(--text-3)", textAlign: "right" }}>
                          +{sc.routes.length - 2} more leg(s)
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => onApplyPlan(sc)}
                    style={{
                      width: "100%",
                      height: 32,
                      borderRadius: 7,
                      border: "none",
                      background: isRec ? "#ea580c" : sc.is_custom ? "#4f46e5" : sc.cost_valid ? "#0f172a" : "#64748b",
                      color: "#ffffff",
                      fontSize: 11.5,
                      fontWeight: 750,
                      cursor: applying ? "wait" : "pointer",
                      opacity: applying ? 0.7 : 1,
                    }}
                  >
                    {applying ? "Applying..." : "Apply Plan"}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
