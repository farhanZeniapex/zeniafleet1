import React from "react";
import { SvgClock, SvgUser, SvgCar, SvgShield, SvgCalendar } from "./DispatcherIcons.jsx";

export default function DayDemandMatrixModal({
  isOpen = false,
  onClose = () => {},
  shifts = [],
  dayRoster = [],
  currentDate = "",
  onSelectAndRoute = () => {},
}) {
  if (!isOpen) return null;

  const shiftRows = shifts.map((sh) => {
    const rosters = (dayRoster || []).filter((r) => r.shift_id === sh.id);
    const unassigned = rosters.filter((r) => !r.trip_id).length;
    const routed = rosters.filter((r) => r.trip_id).length;
    const getGender = (r) => (r.employee?.gender || r.etms_employee?.gender || r.gender || "").toUpperCase();
    const maleCount = rosters.filter((r) => getGender(r) === "M").length;
    const femaleCount = rosters.filter((r) => getGender(r) === "F").length;
    const isOut = (sh.code || "").includes("-OUT") || sh.direction === "logout";
    const dir = isOut ? "logout" : "login";
    const cleanTime = (sh.logout_time || sh.login_time || "00:00").slice(0, 5);
    const hr = Number(cleanTime.split(":")[0] || 0);
    const isNight = !!sh.is_night || hr >= 20 || hr < 6;
    const escortRequired = isNight && femaleCount > 0 ? Math.ceil(femaleCount / 6) : 0;
    const estCabs = rosters.length > 0 ? Math.ceil(rosters.length / 6.5) : 0;

    return {
      shift: sh,
      total: rosters.length,
      unassigned,
      routed,
      maleCount,
      femaleCount,
      escortRequired,
      direction: dir,
      estCabs,
      cleanTime,
    };
  });

  const totalDayPax = shiftRows.reduce((acc, s) => acc + s.total, 0);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(15, 23, 42, 0.65)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 16,
          width: "100%",
          maxWidth: 960,
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 20px 50px rgba(0,0,0,0.3)",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: "16px 22px",
            borderBottom: "1px solid var(--line)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            background: "var(--surface-2)",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <SvgClock size={16} color="var(--text-1)" />
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--ink)" }}>
                Day Demand Matrix &amp; Fleet Requirements
              </h3>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  background: "var(--surface)",
                  border: "1px solid var(--line)",
                  color: "var(--text-1)",
                  fontSize: 11,
                  fontWeight: 700,
                  padding: "2px 8px",
                  borderRadius: 6,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <SvgCalendar size={12} color="currentColor" />
                <span>{currentDate}</span>
              </span>
            </div>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--text-2)" }}>
              Real-time rider demand per shift, vehicle requirements, and female night escort protection.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close matrix"
            style={{
              background: "transparent",
              border: "none",
              color: "var(--text-3)",
              cursor: "pointer",
              padding: "4px 8px",
              display: "inline-flex",
              alignItems: "center",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Table Body */}
        <div style={{ overflowY: "auto", padding: "16px 22px" }}>
          <table className="etms-table" style={{ width: "100%", fontSize: 12 }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left" }}>Shift Time</th>
                <th style={{ textAlign: "left" }}>Shift Name</th>
                <th style={{ textAlign: "center" }}>Direction</th>
                <th style={{ textAlign: "center" }}>Passengers</th>
                <th style={{ textAlign: "center" }}>Gender Breakdown</th>
                <th style={{ textAlign: "center" }}>Est. Cabs</th>
                <th style={{ textAlign: "center" }}>Status</th>
                <th style={{ textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {shiftRows.map((sr) => {
                const isPending = sr.unassigned > 0;
                return (
                  <tr key={sr.shift.id}>
                    <td>
                      <span style={{ fontFamily: "monospace", fontWeight: 800, fontSize: 12.5, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
                        {sr.cleanTime}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 700, color: "var(--ink)" }}>{sr.shift.name}</div>
                      <div style={{ fontSize: 10, color: "var(--text-3)", fontFamily: "monospace" }}>{sr.shift.code}</div>
                    </td>
                    <td style={{ textAlign: "center" }}>
                      <span
                        style={{
                          background: sr.direction === "logout" ? "rgba(234, 88, 12, 0.1)" : "rgba(34, 197, 94, 0.1)",
                          color: sr.direction === "logout" ? "var(--wl-primary, #ea580c)" : "#16a34a",
                          padding: "2px 7px",
                          borderRadius: 6,
                          fontWeight: 700,
                          fontSize: 10.5,
                          textTransform: "uppercase",
                        }}
                      >
                        {sr.direction === "logout" ? "Drop (Logout)" : "Pick (Login)"}
                      </span>
                    </td>
                    <td style={{ textAlign: "center", fontVariantNumeric: "tabular-nums" }}>
                      <span style={{ fontWeight: 800, fontSize: 13, color: sr.total >= 40 ? "var(--wl-primary, #ea580c)" : "var(--ink)" }}>
                        {sr.total} Pax
                      </span>
                    </td>
                    <td style={{ textAlign: "center", fontVariantNumeric: "tabular-nums" }}>
                      <span style={{ fontSize: 11, color: "var(--text-2)", display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <SvgUser size={12} color="currentColor" />
                        <span>{sr.maleCount}M · {sr.femaleCount}F</span>
                        {sr.escortRequired > 0 && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 3, color: "#7e22ce", fontWeight: 700 }}>
                            <SvgShield size={12} color="currentColor" />
                            <span>{sr.escortRequired} Escort</span>
                          </span>
                        )}
                      </span>
                    </td>
                    <td style={{ textAlign: "center", fontVariantNumeric: "tabular-nums" }}>
                      <span style={{ fontWeight: 700, fontFamily: "monospace", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <SvgCar size={13} color="currentColor" />
                        <span>{sr.estCabs} {sr.estCabs === 1 ? "Cab" : "Cabs"}</span>
                      </span>
                    </td>
                    <td style={{ textAlign: "center" }}>
                      {sr.total === 0 ? (
                        <span style={{ background: "#f1f5f9", color: "#64748b", padding: "2px 8px", borderRadius: 4, fontWeight: 700, fontSize: 10.5 }}>
                          No Demand
                        </span>
                      ) : isPending ? (
                        <span style={{ background: "#fef3c7", color: "#b45309", padding: "2px 8px", borderRadius: 4, fontWeight: 700, fontSize: 10.5 }}>
                          {sr.unassigned} Waiting
                        </span>
                      ) : (
                        <span style={{ background: "#dcfce7", color: "#15803d", padding: "2px 8px", borderRadius: 4, fontWeight: 700, fontSize: 10.5 }}>
                          Dispatched
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <button
                        type="button"
                        className={`btn small ${isPending ? "primary" : ""}`}
                        style={{
                          fontSize: 11,
                          padding: "3px 10px",
                          fontWeight: 700,
                        }}
                        onClick={() => {
                          onSelectAndRoute(sr.shift.id, sr.direction);
                          onClose();
                        }}
                      >
                        {isPending ? "Auto-Route" : "Inspect Map"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "12px 22px",
            borderTop: "1px solid var(--line)",
            background: "var(--surface-2)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: 11.5,
            color: "var(--text-2)",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <div>
            Total Day Demand: <strong>{totalDayPax} Passengers</strong> across {shiftRows.length} active shifts.
          </div>
          <button type="button" className="btn small" onClick={onClose}>
            Close Matrix
          </button>
        </div>
      </div>
    </div>
  );
}
