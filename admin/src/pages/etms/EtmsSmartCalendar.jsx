import React, { useState, useEffect, useRef } from "react";
import { api } from "../../api.js";

function SvgCalIcon({ size = 14 }) {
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

export default function EtmsSmartCalendar({ value, onChange, customerId }) {
  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => (value ? value.slice(0, 7) : new Date().toISOString().slice(0, 7)));
  const [summary, setSummary] = useState({});
  const wrapRef = useRef(null);

  useEffect(() => {
    if (value && value.length >= 7) setViewMonth(value.slice(0, 7));
  }, [value]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({ month: viewMonth });
    if (customerId) qs.set("customer_id", String(customerId));
    api(`/etms/routes/calendar-summary?${qs.toString()}`)
      .then((r) => {
        if (active && r?.days) setSummary(r.days);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [viewMonth, customerId, open]);

  const shiftMonth = (delta) => {
    const [y, m] = viewMonth.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setViewMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };

  const shiftSelectedDay = (delta) => {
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

  const formattedLabel = value
    ? new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
    : "Select Date";

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 4 }}>
      <style>{`
        @keyframes zfCalPulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(1.25); } }
      `}</style>
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          border: "1px solid var(--line)",
          borderRadius: 8,
          background: "var(--surface)",
          overflow: "hidden",
          height: 36,
        }}
      >
        <button
          type="button"
          onClick={() => shiftSelectedDay(-1)}
          style={{ border: "none", background: "transparent", padding: "0 9px", height: "100%", cursor: "pointer", color: "var(--text-2)", fontWeight: 700, borderRight: "1px solid var(--line)" }}
          title="Previous day"
        >
          &lsaquo;
        </button>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          style={{
            border: "none",
            background: "transparent",
            padding: "0 11px",
            height: "100%",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            color: "var(--text-1)",
            fontSize: 12.5,
            fontWeight: 700,
          }}
        >
          <SvgCalIcon size={13} />
          <span>{formattedLabel}</span>
          {selectedDayInfo?.trips_count > 0 && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: 10.5,
                fontWeight: 800,
                padding: "1px 6px",
                borderRadius: 99,
                background: selectedDayInfo.live_count > 0 ? "rgba(16,185,129,0.14)" : "rgba(37,99,235,0.12)",
                color: selectedDayInfo.live_count > 0 ? "#059669" : "#2563eb",
              }}
            >
              {selectedDayInfo.live_count > 0 && (
                <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#10b981", animation: "zfCalPulse 1.4s infinite" }} />
              )}
              <SvgMiniCar size={11} />
              {selectedDayInfo.trips_count}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => shiftSelectedDay(1)}
          style={{ border: "none", background: "transparent", padding: "0 9px", height: "100%", cursor: "pointer", color: "var(--text-2)", fontWeight: 700, borderLeft: "1px solid var(--line)" }}
          title="Next day"
        >
          &rsaquo;
        </button>
      </div>

      <button
        type="button"
        onClick={() => onChange(todayStr)}
        style={{
          height: 36,
          padding: "0 11px",
          borderRadius: 8,
          border: "1px solid var(--line)",
          background: value === todayStr ? "#0f172a" : "var(--surface)",
          color: value === todayStr ? "#ffffff" : "var(--text-2)",
          fontSize: 11,
          fontWeight: 800,
          cursor: "pointer",
          letterSpacing: "0.03em",
        }}
      >
        TODAY
      </button>

      {open && (
        <div
          style={{
            position: "absolute",
            top: 42,
            left: 0,
            zIndex: 1200,
            width: 310,
            background: "var(--surface)",
            border: "1px solid var(--line)",
            borderRadius: 12,
            boxShadow: "0 16px 36px rgba(15, 23, 42, 0.18)",
            padding: 12,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <button type="button" onClick={() => shiftMonth(-1)} className="etms-btn etms-btn--ghost" style={{ padding: "2px 8px", fontSize: 13 }}>&lsaquo;</button>
            <div style={{ fontWeight: 800, fontSize: 13, color: "var(--text-1)" }}>
              {MONTH_NAMES[vm - 1]} {vy}
            </div>
            <button type="button" onClick={() => shiftMonth(1)} className="etms-btn etms-btn--ghost" style={{ padding: "2px 8px", fontSize: 13 }}>&rsaquo;</button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 3, textAlign: "center", marginBottom: 4 }}>
            {WEEK_DAYS.map((w) => (
              <div key={w} style={{ fontSize: 10, fontWeight: 700, color: "var(--text-3)", padding: "2px 0" }}>{w}</div>
            ))}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 3 }}>
            {cells.map((dateStr, idx) => {
              if (!dateStr) return <div key={`empty-${idx}`} />;
              const info = summary[dateStr] || { trips_count: 0, live_count: 0, pending_roster_count: 0 };
              const isSel = dateStr === value;
              const isToday = dateStr === todayStr;
              const dayNum = Number(dateStr.slice(8, 10));
              const hasLive = info.live_count > 0;
              const hasTrips = info.trips_count > 0;
              const hasPending = info.pending_roster_count > 0;

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => {
                    onChange(dateStr);
                    setOpen(false);
                  }}
                  style={{
                    border: isSel ? "1.5px solid #2563eb" : isToday ? "1px solid #94a3b8" : "1px solid transparent",
                    background: isSel ? "rgba(37,99,235,0.1)" : hasLive ? "rgba(16,185,129,0.06)" : "transparent",
                    borderRadius: 7,
                    padding: "4px 2px",
                    minHeight: 40,
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "space-between",
                    color: "var(--text-1)",
                  }}
                  title={`${dateStr}: ${info.trips_count} booked cab(s), ${info.pending_roster_count} pending roster`}
                >
                  <span style={{ fontSize: 11.5, fontWeight: isSel || isToday ? 800 : 600, color: isSel ? "#2563eb" : "var(--text-1)" }}>
                    {dayNum}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 2, minHeight: 12 }}>
                    {hasTrips && (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 1,
                          fontSize: 9,
                          fontWeight: 800,
                          color: hasLive ? "#059669" : "#2563eb",
                        }}
                      >
                        {hasLive && (
                          <span style={{ width: 5, height: 5, borderRadius: "50%", background: "#10b981", animation: "zfCalPulse 1.4s infinite" }} />
                        )}
                        <SvgMiniCar size={10} color={hasLive ? "#059669" : "#2563eb"} />
                        <span>{info.trips_count}</span>
                      </span>
                    )}
                    {!hasTrips && hasPending && (
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#d97706" }} />
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, paddingTop: 8, borderTop: "1px solid var(--line)", fontSize: 10, color: "var(--text-3)" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#10b981" }} /> Live
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <SvgMiniCar size={10} color="#2563eb" /> Booked
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#d97706" }} /> Pending
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
