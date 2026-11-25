import React from "react";
import {
  SvgSearch,
  SvgRefresh,
  SvgCross,
  SvgRadar,
} from "./DispatcherIcons.jsx";

const todayStr = () => new Date().toISOString().slice(0, 10);

export default function DispatcherCommandBar({
  customerId,
  setCustomerId,
  customers = [],
  date,
  setDate,
  sites = [],
  selectedSiteId = null,
  onSelectSite,
  tripCountsBySite = {},
  shifts = [],
  shiftFilter,
  setShiftFilter,
  statusFilter,
  setStatusFilter,
  searchQuery,
  setSearchQuery,
  autoRefresh,
  setAutoRefresh,
  countdownSeconds = 15,
  onRefresh,
  isRefreshing = false,
  totalTripsCount = 0,
  liveTripsCount = 0,
  metrics = {},
}) {
  const isToday = date === todayStr();

  // Jump by days: Prev Day (-1) or Next Day (+1)
  const shiftDate = (deltaDays) => {
    try {
      const [y, m, d] = (date || todayStr()).split("-").map(Number);
      const dt = new Date(y, m - 1, d);
      dt.setDate(dt.getDate() + deltaDays);
      const newStr = dt.toISOString().slice(0, 10);
      setDate(newStr);
    } catch (_) {}
  };

  return (
    <div style={{ marginBottom: 12 }}>
      {/* 1. TOP HEADER: TITLE, BADGE, SEARCH & TELEMETRY CONTROLS */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          marginBottom: 10,
          flexWrap: "wrap",
        }}
      >
        {/* Left: Branding & Status */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              background: "#0f172a",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#38bdf8",
              boxShadow: "0 2px 6px rgba(15, 23, 42, 0.15)",
              flexShrink: 0,
            }}
          >
            <SvgRadar size={18} color="#38bdf8" />
          </div>

          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h1
                style={{
                  margin: 0,
                  fontSize: 18,
                  fontWeight: 850,
                  color: "var(--ink)",
                  letterSpacing: "-0.01em",
                  lineHeight: 1.2,
                }}
              >
                Dispatcher Tower
              </h1>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  background: "rgba(16, 185, 129, 0.12)",
                  border: "1px solid rgba(16, 185, 129, 0.35)",
                  borderRadius: 12,
                  padding: "2px 8px",
                  fontSize: 10,
                  fontWeight: 800,
                  color: "#059669",
                  letterSpacing: "0.04em",
                }}
              >
                <span
                  style={{
                    width: 5,
                    height: 5,
                    borderRadius: "50%",
                    background: "#10b981",
                    boxShadow: "0 0 6px #10b981",
                  }}
                />
                LIVE NOC
              </span>
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-3)", fontWeight: 500, marginTop: 1 }}>
              Real-Time Fleet Operations Console & Dispatch Desk
            </div>
          </div>
        </div>

        {/* Right: Universal Search, Auto-Refresh Toggle & Sync */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {/* Instant Search Bar */}
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              height: 34,
              padding: "0 10px",
              borderRadius: 7,
              border: "1px solid var(--line)",
              background: "var(--surface)",
              width: 220,
              boxSizing: "border-box",
              boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
            }}
          >
            <SvgSearch size={13} color="var(--text-3)" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search cab, driver, pax..."
              style={{
                border: "none",
                background: "transparent",
                fontSize: 12,
                color: "var(--ink)",
                outline: "none",
                width: "100%",
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "var(--text-3)",
                  fontSize: 12,
                  cursor: "pointer",
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                }}
              >
                <SvgCross size={10} />
              </button>
            )}
          </div>

          {/* Auto-Refresh Toggle Button */}
          <button
            type="button"
            onClick={() => setAutoRefresh(!autoRefresh)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              height: 34,
              padding: "0 11px",
              borderRadius: 7,
              border: autoRefresh ? "1px solid rgba(16, 185, 129, 0.4)" : "1px solid var(--line)",
              background: autoRefresh ? "rgba(16, 185, 129, 0.08)" : "var(--surface)",
              color: autoRefresh ? "#059669" : "var(--text-3)",
              fontSize: 11.5,
              fontWeight: 700,
              cursor: "pointer",
              userSelect: "none",
              transition: "all 0.15s ease",
            }}
            title={autoRefresh ? "Auto-refresh active every 15s" : "Auto-refresh paused"}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: autoRefresh ? "#10b981" : "var(--text-3)",
                boxShadow: autoRefresh ? "0 0 6px #10b981" : "none",
              }}
            />
            <span>{autoRefresh ? `Auto ${countdownSeconds}s` : "Auto Off"}</span>
          </button>

          {/* Sync Button */}
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              height: 34,
              padding: "0 14px",
              borderRadius: 7,
              border: "1px solid #0f172a",
              background: "#0f172a",
              color: "#ffffff",
              fontSize: 12,
              fontWeight: 700,
              cursor: isRefreshing ? "wait" : "pointer",
              boxShadow: "0 1px 3px rgba(0,0,0,0.12)",
              transition: "all 0.15s ease",
            }}
            title="Force telemetry refresh"
          >
            <span style={{ display: "inline-flex", animation: isRefreshing ? "spin 1s linear infinite" : "none" }}>
              <SvgRefresh size={12} color="#ffffff" />
            </span>
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* 2. ENTERPRISE FILTER TOOLBAR: PROPERLY SPACED, ZERO OVERLAPPING */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 8,
          padding: "10px 14px",
          display: "flex",
          alignItems: "center",
          gap: 16,
          boxShadow: "var(--sh-card)",
          flexWrap: "wrap",
        }}
      >
        {/* A. Corporate Client Dropdown */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <label
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: "var(--text-3)",
              textTransform: "uppercase",
              letterSpacing: "0.04em",
              whiteSpace: "nowrap",
            }}
          >
            Corporate Client
          </label>
          <select
            value={customerId || ""}
            onChange={(e) => setCustomerId(Number(e.target.value))}
            className="etms-input"
            style={{
              height: 32,
              fontSize: 12,
              fontWeight: 600,
              padding: "0 10px",
              borderRadius: 6,
              minWidth: 150,
              background: "var(--surface)",
              cursor: "pointer",
            }}
          >
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {/* B. Campus / Site Dropdown */}
        {sites && sites.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <label
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "var(--text-3)",
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                whiteSpace: "nowrap",
              }}
            >
              Campus / Site
            </label>
            <select
              value={selectedSiteId || ""}
              onChange={(e) => onSelectSite && onSelectSite(e.target.value ? Number(e.target.value) : null)}
              className="etms-input"
              style={{
                height: 32,
                fontSize: 12,
                fontWeight: 600,
                padding: "0 10px",
                borderRadius: 6,
                minWidth: 160,
                background: "var(--surface)",
                cursor: "pointer",
              }}
            >
              <option value="">All Campuses ({totalTripsCount})</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {tripCountsBySite?.[s.id] != null ? `(${tripCountsBySite[s.id]})` : ""}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* C. Ride Date with Quick Prev / Next / Today Navigation */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <label
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: "var(--text-3)",
              textTransform: "uppercase",
              letterSpacing: "0.04em",
              whiteSpace: "nowrap",
            }}
          >
            Ride Date
          </label>
          <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
            <button
              type="button"
              onClick={() => shiftDate(-1)}
              title="Previous Day"
              style={{
                border: "1px solid var(--line)",
                background: "var(--surface-2, #f8fafc)",
                color: "var(--text-2)",
                borderRadius: "6px 0 0 6px",
                height: 32,
                padding: "0 8px",
                fontSize: 11,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
              }}
            >
              ◀
            </button>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                if (e.target.value) setDate(e.target.value);
              }}
              style={{
                height: 32,
                fontSize: 12,
                fontWeight: 650,
                fontFamily: "'IBM Plex Mono', monospace",
                color: "var(--ink)",
                background: "var(--surface)",
                borderTop: "1px solid var(--line)",
                borderBottom: "1px solid var(--line)",
                borderLeft: "none",
                borderRight: "none",
                padding: "0 8px",
                outline: "none",
                cursor: "pointer",
                boxSizing: "border-box",
              }}
            />
            <button
              type="button"
              onClick={() => shiftDate(1)}
              title="Next Day"
              style={{
                border: "1px solid var(--line)",
                background: "var(--surface-2, #f8fafc)",
                color: "var(--text-2)",
                borderRadius: isToday ? "0 6px 6px 0" : "0",
                height: 32,
                padding: "0 8px",
                fontSize: 11,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
              }}
            >
              ▶
            </button>
            {!isToday && (
              <button
                type="button"
                onClick={() => setDate(todayStr())}
                title="Jump to today"
                style={{
                  border: "1px solid var(--line)",
                  borderLeft: "none",
                  background: "#0284c7",
                  color: "#ffffff",
                  borderRadius: "0 6px 6px 0",
                  height: 32,
                  padding: "0 9px",
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Today
              </button>
            )}
          </div>
        </div>

        {/* D. Shift Filter Dropdown */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <label
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: "var(--text-3)",
              textTransform: "uppercase",
              letterSpacing: "0.04em",
              whiteSpace: "nowrap",
            }}
          >
            Shift
          </label>
          <select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value)}
            className="etms-input"
            style={{
              height: 32,
              fontSize: 12,
              fontWeight: 600,
              padding: "0 10px",
              borderRadius: 6,
              minWidth: 150,
              background: "var(--surface)",
              cursor: "pointer",
            }}
          >
            <option value="all">All Shifts ({shifts.length})</option>
            {shifts.map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.code || `Shift #${s.id}`} {s.name ? `· ${s.name}` : ""}
              </option>
            ))}
          </select>
        </div>

        {/* E. Operational Status Filter Dropdown */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <label
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: "var(--text-3)",
              textTransform: "uppercase",
              letterSpacing: "0.04em",
              whiteSpace: "nowrap",
            }}
          >
            Status
          </label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="etms-input"
            style={{
              height: 32,
              fontSize: 12,
              fontWeight: 600,
              padding: "0 10px",
              borderRadius: 6,
              minWidth: 160,
              background: "var(--surface)",
              cursor: "pointer",
            }}
          >
            <option value="all">All Statuses ({totalTripsCount})</option>
            <option value="live">Live Runs ({metrics?.liveCount || liveTripsCount || 0})</option>
            <option value="allocated">Allocated ({metrics?.allocatedCount || 0})</option>
            <option value="dispatched">Dispatched</option>
            <option value="on_trip">On Trip</option>
            <option value="completed">Completed</option>
            <option value="issues">Exceptions &amp; Halts ({metrics?.issueCount || 0})</option>
            <option value="night">Night Escort ({metrics?.guardedCount || 0})</option>
          </select>
        </div>
      </div>
    </div>
  );
}
