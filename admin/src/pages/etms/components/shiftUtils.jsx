import React, { useState, useRef, useEffect } from "react";

/**
 * Universal ETMS Shift Utilities
 * Standardizes shift classification (Night/Day/Evening), monochrome SVG icons,
 * unified label formatting, and responsive popover dropdown across all ETMS screens.
 */

export function formatDurationHm(totalMins) {
  const m = Math.max(0, Math.round(Number(totalMins) || 0));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${String(rem).padStart(2, "0")}m` : `${h}h`;
}

export const classifyShift = (shiftOrLabel) => {
  let sStr = "";
  let login = "";
  let logout = "";

  if (typeof shiftOrLabel === "object" && shiftOrLabel !== null) {
    sStr = `${shiftOrLabel.code || ""} ${shiftOrLabel.name || ""} ${shiftOrLabel.login_time || ""} ${shiftOrLabel.logout_time || ""} ${shiftOrLabel.shift_time || ""}`;
    login = shiftOrLabel.login_time ? String(shiftOrLabel.login_time).slice(0, 5) : "";
    logout = shiftOrLabel.logout_time ? String(shiftOrLabel.logout_time).slice(0, 5) : "";
  } else {
    sStr = String(shiftOrLabel || "");
  }

  const m = sStr.match(/(\d{1,2}):(\d{2})\s*(?:to|-|–)\s*(\d{1,2}):(\d{2})/i);
  let startH = 12;
  let endH = 12;

  if (m) {
    startH = parseInt(m[1], 10);
    endH = parseInt(m[3], 10);
  } else if (login && logout) {
    startH = parseInt(login.split(":")[0], 10);
    endH = parseInt(logout.split(":")[0], 10);
  } else {
    const single = sStr.match(/(\d{1,2}):(\d{2})/);
    if (single) {
      startH = parseInt(single[1], 10);
      endH = startH;
    }
  }

  // Overnight or night start (>=17:00 or <05:00) or crosses midnight ending before 11:30 -> Night
  const isNight = (startH >= 17 || startH < 5) || (startH > endH && endH <= 11);
  if (isNight) {
    return { type: "night", label: "Night" };
  }
  // Evening: 12:00 to 17:00
  if (startH >= 12 && startH < 17) {
    return { type: "evening", label: "Evening" };
  }
  // Day: 05:00 to 12:00
  return { type: "day", label: "Day" };
};

export const ShiftIcon = ({ type, size = 12, color = "#475569", style = {} }) => {
  if (type === "night") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ flexShrink: 0, ...style }}
        title="Night Shift"
      >
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    );
  }
  if (type === "day") {
    return (
      <svg
        width={size + 1}
        height={size + 1}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ flexShrink: 0, ...style }}
        title="Day Shift"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    );
  }
  // Evening
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0, ...style }}
      title="Evening Shift"
    >
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
};

export const formatShiftLabel = (s) => {
  if (!s) return "";
  const code = s.code || `Shift #${s.id}`;
  let times = "";
  if (s.login_time && s.logout_time) {
    times = `${s.login_time.slice(0, 5)} to ${s.logout_time.slice(0, 5)}`;
  } else if (s.name && /\d{1,2}:\d{2}/.test(s.name)) {
    const m = s.name.match(/(\d{1,2}:\d{2}\s*(?:to|-|–)\s*\d{1,2}:\d{2})/i);
    times = m ? m[1] : s.name.replace(/shift/i, "").trim();
  }
  const cat = classifyShift(s);
  return times ? `${code} · ${times} [${cat.label}]` : `${code} [${cat.label}]`;
};

/**
 * Universal Unified Shift Dropdown Component
 * Displays exactly according to @[Quote]:
 * [Icon] [Shift Code] [Time Window] [Category Badge] [Pax Count Pill]
 * - Auto-detects screen edge to prevent right-edge overflow/clipping
 * - Works identically across Employee Master, Roster, Route Planning, and Dispatcher Tower
 */
export function EtmsShiftDropdown({
  shifts = [],              // Array of shift objects or records
  selectedShiftId = "all",  // "all" or specific shift ID
  onSelectShift,            // (shiftId, shiftObj) => void
  totalCount = 0,           // Total count for "All Shifts"
  countsByShiftId = {},     // Map or object of counts { [shiftId]: count }
  buttonTitle = "Filter by Shift Schedule",
  fullViewLabel = "All Shifts (Full View)",
  rightAlign = false,       // force right alignment if desired
  height = 30,
  onAddNewShift = null,     // optional callback to trigger + Add Shift modal
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [alignDir, setAlignDir] = useState("left");
  const containerRef = useRef(null);
  const btnRef = useRef(null);

  // Auto-detect boundary position on open so it NEVER goes outside the screen edge
  const toggleOpen = () => {
    if (!isOpen && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      if (rightAlign || rect.left + 360 > window.innerWidth) {
        setAlignDir("right");
      } else {
        setAlignDir("left");
      }
    }
    setIsOpen(!isOpen);
  };

  // Close on click outside
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  // Find active shift
  const activeShift = shifts.find((s) => String(s.id) === String(selectedShiftId) || String(s.code) === String(selectedShiftId));
  const isFilterActive = selectedShiftId !== "all" && Boolean(activeShift || selectedShiftId);
  const displayLabel = activeShift ? activeShift.code : `All Shifts (${totalCount})`;

  return (
    <div style={{ position: "relative", display: "inline-block" }} ref={containerRef}>
      {/* Trigger Button */}
      <button
        ref={btnRef}
        type="button"
        onClick={toggleOpen}
        style={{
          height: height,
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          padding: "0 10px",
          fontSize: 11.5,
          fontWeight: 650,
          background: isFilterActive ? "#fff7ed" : "var(--surface, #ffffff)",
          border: isFilterActive ? "1.5px solid var(--brand, #ea580c)" : "1px solid var(--line, #e2e8f0)",
          borderRadius: 6,
          cursor: "pointer",
          whiteSpace: "nowrap",
          color: isFilterActive ? "var(--brand, #ea580c)" : "var(--text-1, #1e293b)",
        }}
        title={buttonTitle}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ color: isFilterActive ? "var(--brand, #ea580c)" : "var(--text-2, #475569)" }}
        >
          <circle cx="12" cy="12" r="10" />
          <polyline points="12 6 12 12 16 14" />
        </svg>
        <span style={{ fontWeight: 700 }}>{displayLabel}</span>
        <span
          style={{
            fontSize: 8,
            color: "var(--text-3, #94a3b8)",
            transform: isOpen ? "rotate(180deg)" : "none",
            transition: "transform 0.15s ease",
          }}
        >
          ▼
        </span>
      </button>

      {/* Popover Dropdown (Smart edge detection: Left vs Right) */}
      {isOpen && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            ...(alignDir === "right" ? { right: 0, left: "auto" } : { left: 0, right: "auto" }),
            minWidth: 350,
            maxWidth: "calc(100vw - 24px)",
            maxHeight: 280,
            overflowY: "auto",
            background: "var(--surface, #ffffff)",
            border: "1px solid var(--line, #e2e8f0)",
            borderRadius: 8,
            boxShadow: "0 10px 25px -5px rgba(0,0,0,0.18), 0 8px 10px -6px rgba(0,0,0,0.1)",
            zIndex: 9999,
            padding: 4,
            boxSizing: "border-box",
          }}
        >
          {/* All Shifts Item */}
          <div
            onClick={() => {
              onSelectShift("all", null);
              setIsOpen(false);
            }}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "7px 10px",
              borderRadius: 6,
              cursor: "pointer",
              fontSize: 12,
              fontWeight: selectedShiftId === "all" ? 750 : 500,
              background: selectedShiftId === "all" ? "var(--surface-2, #f1f5f9)" : "transparent",
              color: selectedShiftId === "all" ? "var(--brand, #ea580c)" : "var(--text-1, #1e293b)",
              whiteSpace: "nowrap",
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2, #f1f5f9)")}
            onMouseLeave={(e) =>
              (e.currentTarget.style.background = selectedShiftId === "all" ? "var(--surface-2, #f1f5f9)" : "transparent")
            }
          >
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ color: "var(--text-2, #475569)" }}
              >
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              <span>{fullViewLabel}</span>
            </div>
            <span
              style={{
                fontSize: 11,
                color: "var(--text-3)",
                background: "var(--surface)",
                border: "1px solid var(--line)",
                padding: "1px 6px",
                borderRadius: 10,
                fontWeight: 700,
              }}
            >
              {totalCount}
            </span>
          </div>

          <div style={{ height: 1, background: "var(--line, #e2e8f0)", margin: "4px 0" }} />

          {/* Shift Rows */}
          {shifts.map((s) => {
            const isSelected = String(selectedShiftId) === String(s.id) || String(selectedShiftId) === String(s.code);
            const cat = classifyShift(s);
            
            // Format time window
            let timeStr = "";
            if (s.login_time && s.logout_time) {
              timeStr = `${s.login_time.slice(0, 5)} to ${s.logout_time.slice(0, 5)}`;
            } else if (s.shift_time) {
              timeStr = s.shift_time.trim();
            } else if (s.name && /\d{1,2}:\d{2}/.test(s.name)) {
              const m = s.name.match(/(\d{1,2}:\d{2}\s*(?:to|-|–)\s*\d{1,2}:\d{2})/i);
              timeStr = m ? m[1].replace(/[-–]/, "to") : s.name.replace(/shift/i, "").trim();
            }

            // Standardize code
            let code = s.code;
            if (!code && timeStr) {
              const nums = timeStr.replace(/[^0-9]/g, "");
              code = `SFT-${nums.slice(0, 4)}-${nums.slice(4, 8)}`;
            } else if (!code) {
              code = `SFT #${s.id}`;
            }

            // Determine count
            const count = countsByShiftId[s.id] ?? countsByShiftId[code] ?? countsByShiftId[s.code] ?? countsByShiftId[timeStr] ?? s.count ?? 0;

            return (
              <div
                key={s.id || code}
                onClick={() => {
                  onSelectShift(s.id || code, s);
                  setIsOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "6px 10px",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: 11.5,
                  fontWeight: isSelected ? 750 : 500,
                  background: isSelected ? "rgba(234, 88, 12, 0.08)" : "transparent",
                  color: isSelected ? "var(--brand, #ea580c)" : "var(--text-1, #1e293b)",
                  transition: "background 0.1s ease",
                  whiteSpace: "nowrap",
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = isSelected ? "rgba(234, 88, 12, 0.12)" : "var(--surface-2, #f1f5f9)")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = isSelected ? "rgba(234, 88, 12, 0.08)" : "transparent")
                }
              >
                {/* Left: Icon, Code, Time, Badge */}
                <div style={{ display: "flex", alignItems: "center", gap: 7, whiteSpace: "nowrap" }}>
                  <ShiftIcon type={cat.type} size={12} color="#475569" />
                  <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 11.5 }}>
                    {code}
                  </span>
                  <span style={{ color: "var(--text-3)", fontSize: 11, fontFamily: "monospace" }}>
                    {timeStr}
                  </span>
                  <span
                    style={{
                      fontSize: 9,
                      fontWeight: 700,
                      padding: "1px 4px",
                      borderRadius: 3,
                      background: "var(--surface-2, #f1f5f9)",
                      color: "var(--text-3, #64748b)",
                      border: "1px solid var(--line, #e2e8f0)",
                      textTransform: "uppercase",
                    }}
                  >
                    {cat.label}
                  </span>
                </div>

                {/* Right: Pax Count Pill */}
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    color: "var(--text-2, #334155)",
                    background: "var(--surface-2, #f1f5f9)",
                    border: "1px solid var(--line, #e2e8f0)",
                    padding: "1px 6px",
                    borderRadius: 10,
                    whiteSpace: "nowrap",
                    marginLeft: 8,
                  }}
                >
                  {count} pax
                </span>
              </div>
            );
          })}

          {onAddNewShift && (
            <div style={{ borderTop: "1px solid var(--line, #e2e8f0)", marginTop: 4, paddingTop: 4 }}>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onAddNewShift();
                }}
                style={{
                  width: "100%",
                  textAlign: "left",
                  padding: "7px 10px",
                  borderRadius: 6,
                  border: "none",
                  background: "var(--surface-2, #f1f5f9)",
                  cursor: "pointer",
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: "var(--brand, #ea580c)",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "#fff7ed")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "var(--surface-2, #f1f5f9)")}
              >
                <span style={{ fontSize: 13, lineHeight: 1 }}>+</span>
                <span>Create / Add New Shift</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
