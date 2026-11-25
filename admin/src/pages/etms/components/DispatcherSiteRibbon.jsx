import React from "react";
import { SvgPin } from "./DispatcherIcons.jsx";

const SELECTED_CHIP = {
  borderColor: "#0f172a",
  background: "#0f172a",
  color: "#ffffff",
  fontWeight: 600,
};

export default function DispatcherSiteRibbon({
  sites = [],
  selectedSiteId = null,
  onSelectSite,
  tripCountsBySite = {},
  totalTripsCount = 0,
}) {
  return (
    <div
      className="core__toolbar"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        marginBottom: 10,
        padding: "2px 0",
      }}
    >
      <div
        className="core__pills"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "wrap",
        }}
      >
        {/* "All Campuses" Pill */}
        <button
          type="button"
          className={`fpill ${selectedSiteId == null ? "active" : ""}`}
          style={selectedSiteId == null ? SELECTED_CHIP : undefined}
          onClick={() => onSelectSite(null)}
          title="Show trips across all client campuses"
        >
          All Campuses
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              padding: "1px 6px",
              borderRadius: 10,
              background: selectedSiteId == null ? "rgba(255, 255, 255, 0.2)" : "var(--surface-3, #f1f5f9)",
              color: selectedSiteId == null ? "#ffffff" : "var(--text-3)",
              marginLeft: 6,
            }}
          >
            {totalTripsCount}
          </span>
        </button>

        {/* Dynamic Sites Pills */}
        {sites.map((s) => {
          const isSelected = selectedSiteId === s.id;
          const count = tripCountsBySite[s.id] || 0;
          return (
            <button
              key={s.id}
              type="button"
              className={`fpill ${isSelected ? "active" : ""}`}
              style={isSelected ? SELECTED_CHIP : undefined}
              onClick={() => onSelectSite(s.id)}
              title={`Filter trips for campus: ${s.name}`}
            >
              {s.name}
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "1px 6px",
                  borderRadius: 10,
                  background: isSelected ? "rgba(255, 255, 255, 0.2)" : "var(--surface-3, #f1f5f9)",
                  color: isSelected ? "#ffffff" : "var(--text-3)",
                  marginLeft: 6,
                }}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
