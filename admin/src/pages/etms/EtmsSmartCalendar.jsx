import React, { useState, useEffect, useRef } from "react";
import { api } from "../../api.js";

function SvgCalIcon({ size = 13 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

function SvgMiniCar({ color = "currentColor", size = 11 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 17h14v-5l-2-5H7l-2 5v5z" />
      <circle cx="7.5" cy="17" r="1.5" />
      <circle cx="16.5" cy="17" r="1.5" />
    </svg>
  );
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK_DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export default function EtmsSmartCalendar({
  value,
  onChange = () => {},
  from,
  to,
  onChangeRange = () => {},
  isRange = false,
  customerId,
  siteId,
}) {
  const [open, setOpen] = useState(false);
  const baseDate = isRange ? (from || value || new Date().toISOString().slice(0, 10)) : (value || new Date().toISOString().slice(0, 10));
  const [viewMonth, setViewMonth] = useState(() => (baseDate ? baseDate.slice(0, 7) : new Date().toISOString().slice(0, 7)));
  const [summary, setSummary] = useState({});
  const [rangeSelecting, setRangeSelecting] = useState(false);
  const [tempFrom, setTempFrom] = useState(from || null);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (baseDate && baseDate.length >= 7) {
      setViewMonth(baseDate.slice(0, 7));
    }
  }, [baseDate]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
        setRangeSelecting(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({ month: viewMonth });
    if (customerId) qs.set("customer_id", String(customerId));
    if (siteId && siteId !== "all") qs.set("site_id", String(siteId));

    api(`/etms/routes/calendar-summary?${qs.toString()}`)
      .then((r) => {
        if (active && r?.days) setSummary(r.days);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [viewMonth, customerId, siteId, open]);

  const shiftMonth = (delta) => {
    const [y, m] = viewMonth.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setViewMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };

  const shiftSelectedDay = (delta) => {
    if (isRange) return;
    const base = value ? new Date(`${value}T00:00:00`) : new Date();
    base.setDate(base.getDate() + delta);
    onChange(base.toISOString().slice(0, 10));
  };

  const todayStr = new Date().toISOString().slice(0, 10);
  const selectedDayInfo = summary[value] || null;

  // Build month grid
  const [vy, vm] = viewMonth.split("-").map(Number);
  const firstDow = new Date(vy, vm - 1, 1).getDay();
  const daysInMonth = new Date(vy, vm, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${vy}-${String(vm).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }

  // Label formatting
  const formattedLabel = isRange
    ? `${from ? new Date(`${from}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : ""} → ${to ? new Date(`${to}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : ""}`
    : value
      ? new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
      : "Select Date";

  const handleCellClick = (dateStr) => {
    if (!isRange) {
      onChange(dateStr);
      setOpen(false);
      return;
    }

    // Range selection logic
    if (!rangeSelecting) {
      setTempFrom(dateStr);
      setRangeSelecting(true);
    } else {
      if (dateStr >= tempFrom) {
        onChangeRange({ from: tempFrom, to: dateStr });
        setRangeSelecting(false);
        setOpen(false);
      } else {
        // Clicked date is earlier than tempFrom, make it new start
        setTempFrom(dateStr);
      }
    }
  };

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 4, zIndex: open ? 99999 : "auto" }}>
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          border: "1px solid var(--line)",
          borderRadius: 6,
          background: "var(--surface)",
          height: 32,
          boxSizing: "border-box",
        }}
      >
        {!isRange && (
          <button
            type="button"
            onClick={() => shiftSelectedDay(-1)}
            style={{
              border: "none",
              background: "transparent",
              padding: "0 8px",
              height: "100%",
              cursor: "pointer",
              color: "var(--text-2)",
              fontWeight: 700,
              borderRight: "1px solid var(--line)",
            }}
            title="Previous day"
          >
            &lsaquo;
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setOpen((o) => !o);
            setRangeSelecting(false);
            setTempFrom(from || null);
          }}
          style={{
            border: "none",
            background: "transparent",
            padding: isRange ? "0 10px" : "0 9px",
            height: "100%",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            color: "var(--text-1)",
            fontSize: 12,
            fontWeight: 650,
            whiteSpace: "nowrap",
          }}
          title={isRange ? "Select commute roster date range" : "Select ride date"}
        >
          <SvgCalIcon size={13} />
          <span>{formattedLabel}</span>

          {!isRange && selectedDayInfo && ((selectedDayInfo.trips_count || 0) + (selectedDayInfo.pending_roster_count || 0) > 0) && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                fontSize: 10,
                fontWeight: 750,
                padding: "1px 5px",
                borderRadius: 4,
                background: "var(--surface-2, #f1f5f9)",
                color: "var(--text-2, #334155)",
                border: "1px solid var(--line)",
              }}
              title={`${(selectedDayInfo.trips_count || 0) + (selectedDayInfo.pending_roster_count || 0)} Bookings`}
            >
              <SvgMiniCar size={10} color="var(--text-2, #475569)" />
              <span>{(selectedDayInfo.trips_count || 0) + (selectedDayInfo.pending_roster_count || 0)}</span>
            </span>
          )}
        </button>

        {!isRange && (
          <button
            type="button"
            onClick={() => shiftSelectedDay(1)}
            style={{
              border: "none",
              background: "transparent",
              padding: "0 8px",
              height: "100%",
              cursor: "pointer",
              color: "var(--text-2)",
              fontWeight: 700,
              borderLeft: "1px solid var(--line)",
            }}
            title="Next day"
          >
            &rsaquo;
          </button>
        )}
      </div>

      {!isRange && (
        <button
          type="button"
          onClick={() => onChange(todayStr)}
          style={{
            height: 32,
            padding: "0 10px",
            borderRadius: 6,
            border: value === todayStr ? "1px solid var(--brand, #0284c7)" : "1px solid var(--line)",
            background: value === todayStr ? "var(--brand, #0284c7)" : "var(--surface)",
            color: value === todayStr ? "var(--on-brand, #ffffff)" : "var(--text-2)",
            fontSize: 11,
            fontWeight: 800,
            cursor: "pointer",
            letterSpacing: "0.03em",
            transition: "all 0.12s ease",
          }}
        >
          TODAY
        </button>
      )}

      {/* FLOATING CALENDAR POPOVER (Guaranteed Top Z-Index) */}
      {open && (
        <div
          style={{
            position: "absolute",
            top: 38,
            left: 0,
            zIndex: 99999,
            width: 310,
            background: "var(--surface, #ffffff)",
            border: "1px solid var(--line, #e2e8f0)",
            borderRadius: 10,
            boxShadow: "0 18px 45px rgba(15, 23, 42, 0.22)",
            padding: 12,
            boxSizing: "border-box",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Calendar Month Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              style={{
                border: "1px solid var(--line)",
                background: "var(--surface-2)",
                borderRadius: 5,
                padding: "2px 8px",
                fontSize: 13,
                cursor: "pointer",
                fontWeight: 700,
                color: "var(--text-2)",
              }}
            >
              &lsaquo;
            </button>
            <div style={{ fontWeight: 800, fontSize: 13, color: "var(--text-1)" }}>
              {MONTH_NAMES[vm - 1]} {vy}
            </div>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              style={{
                border: "1px solid var(--line)",
                background: "var(--surface-2)",
                borderRadius: 5,
                padding: "2px 8px",
                fontSize: 13,
                cursor: "pointer",
                fontWeight: 700,
                color: "var(--text-2)",
              }}
            >
              &rsaquo;
            </button>
          </div>

          {/* Weekday Row */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2, textAlign: "center", marginBottom: 3 }}>
            {WEEK_DAYS.map((w) => (
              <div key={w} style={{ fontSize: 10, fontWeight: 700, color: "var(--text-3)", padding: "2px 0" }}>
                {w}
              </div>
            ))}
          </div>

          {/* Days Grid */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2 }}>
            {cells.map((dateStr, idx) => {
              if (!dateStr) return <div key={`empty-${idx}`} style={{ minHeight: 38 }} />;
              const info = summary[dateStr] || { trips_count: 0, live_count: 0, pending_roster_count: 0 };
              const totalBookings = (info.trips_count || 0) + (info.pending_roster_count || 0);
              const hasAnyBooking = totalBookings > 0;

              // Selection / Range matching
              const isSel = !isRange && dateStr === value;
              const inRange = isRange && (
                rangeSelecting
                  ? dateStr === tempFrom
                  : (from && to && dateStr >= from && dateStr <= to)
              );
              const isRangeBoundary = isRange && (dateStr === from || dateStr === to || (rangeSelecting && dateStr === tempFrom));
              const isToday = dateStr === todayStr;
              const dayNum = Number(dateStr.slice(8, 10));

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => handleCellClick(dateStr)}
                  style={{
                    border: isSel || isRangeBoundary
                      ? "1.5px solid var(--brand, #0284c7)"
                      : isToday
                        ? "1px solid #94a3b8"
                        : "1px solid transparent",
                    background: isSel || isRangeBoundary
                      ? "rgba(2, 132, 199, 0.12)"
                      : inRange
                        ? "rgba(2, 132, 199, 0.05)"
                        : hasAnyBooking
                          ? "var(--surface-2, #f8fafc)"
                          : "transparent",
                    borderRadius: 6,
                    padding: "3px 1px",
                    minHeight: 38,
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "space-between",
                    color: "var(--text-1)",
                    transition: "all 0.1s ease",
                  }}
                  title={`${dateStr}${hasAnyBooking ? `: ${totalBookings} commute booking(s)` : ""}`}
                >
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: isSel || isRangeBoundary || isToday ? 800 : 600,
                      color: isSel || isRangeBoundary ? "var(--brand, #0284c7)" : "var(--text-1)",
                      lineHeight: 1,
                    }}
                  >
                    {dayNum}
                  </span>

                  {/* Clean Simple Car Logo for dates with active bookings */}
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: 13 }}>
                    {hasAnyBooking ? (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 2,
                          fontSize: 9,
                          fontWeight: 700,
                          color: isSel || inRange ? "var(--brand, #0284c7)" : "var(--text-2, #475569)",
                        }}
                      >
                        <SvgMiniCar size={10} color={isSel || inRange ? "var(--brand, #0284c7)" : "var(--text-2, #475569)"} />
                        {totalBookings > 1 && <span>{totalBookings}</span>}
                      </span>
                    ) : (
                      <span style={{ fontSize: 9, opacity: 0 }}>·</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Simple Clean Legend (Non-colorful, professional) */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginTop: 8,
              paddingTop: 8,
              borderTop: "1px solid var(--line, #e2e8f0)",
              fontSize: 10.5,
              color: "var(--text-3)",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <SvgMiniCar size={11} color="var(--text-2, #475569)" />
              <strong style={{ color: "var(--text-2)" }}>Car Logo:</strong> Active Commute Booking
            </span>

            {isRange && rangeSelecting && (
              <span style={{ color: "var(--brand, #0284c7)", fontWeight: 700, fontSize: 10 }}>
                Click End Date
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
