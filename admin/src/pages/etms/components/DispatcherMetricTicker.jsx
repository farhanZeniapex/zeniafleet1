import React from "react";
import { SvgShield, SvgWarning, SvgCheck } from "./DispatcherIcons.jsx";

export default function DispatcherMetricTicker({
  metrics = {
    liveCount: 0,
    allocatedCount: 0,
    boardedCount: 0,
    totalStops: 0,
    boardedPct: 0,
    issueCount: 0,
    guardedCount: 0,
    totalTrips: 0,
  },
  activeMetricFilter = "all",
  onFilterByMetric,
}) {
  const { liveCount, allocatedCount, boardedCount, totalStops, boardedPct, issueCount, guardedCount } = metrics;

  const cards = [
    {
      key: "live",
      title: "Live on route",
      value: liveCount,
      sub: "Active GPS tracked",
      accent: "#16a34a",
      icon: <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#16a34a", display: "inline-block" }} />,
    },
    {
      key: "allocated",
      title: "Allocated",
      value: allocatedCount,
      sub: "Ready for dispatch",
      accent: "var(--wl-primary, #0284c7)",
      icon: <span style={{ width: 8, height: 8, borderRadius: "50%", border: "2px solid var(--wl-primary, #0284c7)", display: "inline-block", boxSizing: "border-box" }} />,
    },
    {
      key: "boarded",
      title: "Boarding progress",
      value: `${boardedPct}%`,
      sub: `${boardedCount} of ${totalStops} passengers`,
      accent: "#0d9488",
      icon: <SvgCheck size={14} color="#0d9488" />,
    },
    {
      key: "issues",
      title: "Exceptions & halts",
      value: issueCount,
      sub: issueCount > 0 ? "Requires attention" : "Zero delays recorded",
      accent: issueCount > 0 ? "#dc2626" : "var(--text-3)",
      icon: <SvgWarning size={14} color={issueCount > 0 ? "#dc2626" : "var(--text-3)"} />,
    },
    {
      key: "night",
      title: "Night safety shield",
      value: guardedCount > 0 ? `${guardedCount}` : "100%",
      sub: "Escort & sequencing valid",
      accent: "#7c3aed",
      icon: <SvgShield size={14} color="#7c3aed" />,
    },
  ];

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(5, 1fr)",
        gap: 12,
        marginBottom: 14,
      }}
    >
      {cards.map((c) => {
        const isActive = activeMetricFilter === c.key;
        return (
          <div
            key={c.key}
            onClick={() => onFilterByMetric && onFilterByMetric(isActive ? "all" : c.key)}
            style={{
              cursor: "pointer",
              userSelect: "none",
              position: "relative",
              border: isActive ? "1.5px solid var(--wl-primary, #0284c7)" : "1px solid var(--line)",
              background: isActive ? "rgba(2, 132, 199, 0.05)" : "var(--surface)",
              boxShadow: isActive ? "0 0 0 1px var(--wl-primary, #0284c7), var(--sh-card)" : "var(--sh-card)",
              borderRadius: 8,
              padding: "14px 18px 12px",
              boxSizing: "border-box",
              transition: "transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease",
            }}
            onMouseEnter={(e) => {
              if (!isActive) {
                e.currentTarget.style.transform = "translateY(-2px)";
                e.currentTarget.style.boxShadow = "0 4px 12px rgba(0,0,0,0.06)";
              }
            }}
            onMouseLeave={(e) => {
              if (!isActive) {
                e.currentTarget.style.transform = "none";
                e.currentTarget.style.boxShadow = "var(--sh-card)";
              }
            }}
            title={isActive ? `Click to reset filter and show all trips` : `Click to filter by ${c.title}`}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: "var(--text-3)",
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                }}
              >
                {c.title}
              </div>
              <div style={{ display: "flex", alignItems: "center" }}>{c.icon}</div>
            </div>

            <div
              style={{
                fontSize: 26,
                fontWeight: 850,
                color: isActive ? "var(--wl-primary, #0284c7)" : "var(--ink)",
                letterSpacing: "-0.02em",
                lineHeight: 1.15,
                margin: "6px 0 3px",
              }}
            >
              {c.value}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 11.5, color: "var(--text-3)", fontWeight: 500 }}>
                {c.sub}
              </div>
              {isActive && (
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    color: "var(--wl-primary, #0284c7)",
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    background: "rgba(2, 132, 199, 0.12)",
                    padding: "1px 5px",
                    borderRadius: 3,
                  }}
                >
                  Filtered ✕
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
