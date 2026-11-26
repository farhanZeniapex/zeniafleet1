import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { useCustomer, CustomerBar, statusPill, EscortPill, fmtPhone } from "./_shared.jsx";
import {
  SvgCalendar,
  SvgClock,
  SvgPlus,
  SvgBuilding,
  SvgBolt,
  SvgCheck,
  SvgShield,
  SvgSun,
  SvgMoon,
  SvgPin,
  SvgPhone,
  SvgGrid,
  SvgTable,
  SvgEdit,
  SvgSearch,
} from "./components/DispatcherIcons.jsx";
import "./etms.css";

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x.toISOString().slice(0, 10);
};

export const fmt12h = (timeStr) => {
  if (!timeStr) return "-";
  const str = String(timeStr).trim();
  if (str.includes("T") || (str.includes("-") && str.includes(":"))) {
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
    }
  }
  const parts = str.split(":");
  if (parts.length >= 2) {
    let h = parseInt(parts[0], 10);
    const m = parts[1].slice(0, 2);
    if (isNaN(h)) return str;
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    const hStr = h < 10 ? `0${h}` : `${h}`;
    return `${hStr}:${m} ${ampm}`;
  }
  return str;
};

export const formatShiftTimeLabel = (s) => {
  if (!s) return "";
  const inTime = fmt12h(s.login_time);
  const outTime = fmt12h(s.logout_time);

  // Clean raw 24h suffixes (like " 18:00", " 09:00", " 22:00", " 1800", " 0900") if present in custom names
  let cleanName = (s.name || "")
    .replace(/\b\d{1,2}:\d{2}\b/g, "")
    .replace(/\b(0[0-9]|1[0-9]|2[0-3])[0-5][0-9]\b/g, "")
    .trim();

  const title = cleanName && cleanName.toLowerCase() !== (s.code || "").toLowerCase()
    ? `${s.code} · ${cleanName}`
    : s.code;

  if (s.direction === "both") {
    return `${title} · IN: ${inTime} | OUT: ${outTime}`;
  }
  if (s.direction === "login") {
    return `${title} · IN (Pickup): ${inTime}`;
  }
  if (s.direction === "logout") {
    const dropTime = inTime !== "-" ? inTime : outTime;
    return `${title} · OUT (Drop): ${dropTime}`;
  }
  return `${title} · IN: ${inTime} | OUT: ${outTime}`;
};

export default function EtmsRoster() {
  const cust = useCustomer();
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(plusDays(today(), 6));
  const [statusTab, setStatusTab] = useState("all"); // 'all' | 'planned' | 'booked' | 'adhoc' | 'leaves'
  const [selectedShiftId, setSelectedShiftId] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [showShiftConfig, setShowShiftConfig] = useState(false);
  const [shiftDropdownOpen, setShiftDropdownOpen] = useState(false);
  const shiftDropdownRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (shiftDropdownRef.current && !shiftDropdownRef.current.contains(event.target)) {
        setShiftDropdownOpen(false);
      }
    }
    if (shiftDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [shiftDropdownOpen]);

  const [siteOpen, setSiteOpen] = useState(false);
  const [selectedSiteId, setSelectedSiteId] = useState(null);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [adhocOpen, setAdhocOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [overrideTarget, setOverrideTarget] = useState(null); // for 2-hour cut-off unlock
  const [editShiftTarget, setEditShiftTarget] = useState(null);
  const [genInitialShiftId, setGenInitialShiftId] = useState(null);
  const [viewMode, setViewMode] = useState("table"); // "table" | "smart"
  const [selectedDateTab, setSelectedDateTab] = useState("all");
  const [err, setErr] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const sites = useAsync(
    () => (cust.customerId ? api(`/etms/sites?customer_id=${cust.customerId}`) : Promise.resolve({ sites: [] })),
    [cust.customerId]
  );
  const sitesList = sites.data?.sites || [];
  const siteId = selectedSiteId || sitesList[0]?.id || null;

  const shifts = useAsync(
    () => (siteId ? api(`/etms/shifts?site_id=${siteId}&customer_id=${cust.customerId}`) : Promise.resolve({ shifts: [] })),
    [siteId, cust.customerId]
  );

  const roster = useAsync(
    () => (siteId && cust.customerId ? api(`/etms/roster?customer_id=${cust.customerId}&site_id=${siteId}&from=${from}&to=${to}`) : Promise.resolve({ roster: [] })),
    [siteId, cust.customerId, from, to]
  );

  const leavesQ = useAsync(
    () => (cust.customerId ? api(`/etms/leaves?customer_id=${cust.customerId}`) : Promise.resolve({ leaves: [] })),
    [cust.customerId]
  );

  // Automatically reset site & shift filter when customer changes
  useEffect(() => {
    setSelectedSiteId(null);
    setSelectedShiftId("all");
    setPage(1);
  }, [cust.customerId]);

  // Reset shift filter when site changes
  useEffect(() => {
    setSelectedShiftId("all");
    setPage(1);
  }, [siteId]);

  const rosterList = roster.data?.roster || [];
  const shiftList = shifts.data?.shifts || [];
  const leavesList = leavesQ.data?.leaves || [];

  const selectedShiftObj = useMemo(() => {
    if (selectedShiftId === "all") return null;
    return shiftList.find((s) => String(s.id) === String(selectedShiftId)) || null;
  }, [selectedShiftId, shiftList]);

  // Filtered roster list taking into account selectedShiftId, statusTab, and searchQuery
  const filteredRosterList = useMemo(() => {
    let list = rosterList;

    // Filter by Shift
    if (selectedShiftId !== "all") {
      list = list.filter((r) => r.shift_id === Number(selectedShiftId));
    }

    // Filter by Status Tab
    if (statusTab === "planned") list = list.filter((r) => r.status === "planned");
    else if (statusTab === "booked") list = list.filter((r) => r.status === "booked" || r.status === "allocated");
    else if (statusTab === "adhoc") list = list.filter((r) => r.source === "adhoc");

    // Filter by Search Query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter((r) => {
        const name = String(r.etms_employee?.name || "").toLowerCase();
        const code = String(r.etms_employee?.emp_code || r.employee_id || "").toLowerCase();
        const phone = String(r.etms_employee?.phone || "").toLowerCase();
        const dept = String(r.etms_employee?.department || "").toLowerCase();
        const addr = String(r.pickup_point || r.etms_employee?.pickup_point || r.etms_employee?.home_address || "").toLowerCase();
        return name.includes(q) || code.includes(q) || phone.includes(q) || dept.includes(q) || addr.includes(q);
      });
    }

    // Natural Sort: ride_date -> emp_code -> direction (Pickup/Login first, Drop/Logout second)
    return [...list].sort((a, b) => {
      if (a.ride_date !== b.ride_date) {
        return (a.ride_date || "").localeCompare(b.ride_date || "");
      }
      const codeA = String(a.etms_employee?.emp_code || a.employee_id || "");
      const codeB = String(b.etms_employee?.emp_code || b.employee_id || "");
      const cmpCode = codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: "base" });
      if (cmpCode !== 0) return cmpCode;
      if (a.direction === "login" && b.direction !== "login") return -1;
      if (a.direction !== "login" && b.direction === "login") return 1;
      return 0;
    });
  }, [rosterList, selectedShiftId, statusTab, searchQuery]);

  // Group filtered roster by ride_date
  const byDate = useMemo(() => {
    const map = {};
    filteredRosterList.forEach((r) => {
      (map[r.ride_date] = map[r.ride_date] || []).push(r);
    });
    return map;
  }, [filteredRosterList]);

  // All dates roster map (filtered by selectedShiftId, but NOT by statusTab or search query)
  // so the Day tabs always show full counts and accurate locked/draft status badges
  const allDatesRosterMap = useMemo(() => {
    let list = rosterList;
    if (selectedShiftId !== "all") {
      list = list.filter((r) => r.shift_id === Number(selectedShiftId));
    }
    const map = {};
    list.forEach((r) => {
      if (r.ride_date) {
        (map[r.ride_date] = map[r.ride_date] || []).push(r);
      }
    });
    return map;
  }, [rosterList, selectedShiftId]);

  const allSortedDates = useMemo(() => Object.keys(allDatesRosterMap).sort(), [allDatesRosterMap]);

  const totalAllRidesCount = useMemo(() => {
    let list = rosterList;
    if (selectedShiftId !== "all") {
      list = list.filter((r) => r.shift_id === Number(selectedShiftId));
    }
    return list.length;
  }, [rosterList, selectedShiftId]);

  const totalAllStaffCount = useMemo(() => {
    let list = rosterList;
    if (selectedShiftId !== "all") {
      list = list.filter((r) => r.shift_id === Number(selectedShiftId));
    }
    return new Set(list.map((r) => r.employee_id || r.etms_employee?.id)).size;
  }, [rosterList, selectedShiftId]);

  const totalAllPlanned = useMemo(() => {
    let list = rosterList;
    if (selectedShiftId !== "all") {
      list = list.filter((r) => r.shift_id === Number(selectedShiftId));
    }
    return list.filter((r) => r.status === "planned").length;
  }, [rosterList, selectedShiftId]);

  const totalAllBooked = useMemo(() => {
    let list = rosterList;
    if (selectedShiftId !== "all") {
      list = list.filter((r) => r.shift_id === Number(selectedShiftId));
    }
    return list.filter((r) => r.status === "booked" || r.status === "allocated").length;
  }, [rosterList, selectedShiftId]);

  // Active scope rides based on selected date & shift
  const activeScopeRides = useMemo(() => {
    let list = rosterList;
    if (selectedShiftId !== "all") {
      list = list.filter((r) => r.shift_id === Number(selectedShiftId));
    }
    if (selectedDateTab !== "all") {
      list = list.filter((r) => r.ride_date === selectedDateTab);
    }
    return list;
  }, [rosterList, selectedDateTab, selectedShiftId]);

  const activeScopePlanned = useMemo(() => {
    return activeScopeRides.filter((r) => r.status === "planned").length;
  }, [activeScopeRides]);

  const activeScopeBooked = useMemo(() => {
    return activeScopeRides.filter((r) => r.status === "booked" || r.status === "allocated").length;
  }, [activeScopeRides]);

  // Stepper handlers for day navigation (works seamlessly with 1 to 60+ days)
  const handlePrevDay = () => {
    if (!allSortedDates.length) return;
    if (selectedDateTab === "all") {
      setSelectedDateTab(allSortedDates[0]);
      return;
    }
    const idx = allSortedDates.indexOf(selectedDateTab);
    if (idx > 0) setSelectedDateTab(allSortedDates[idx - 1]);
    else setSelectedDateTab("all");
  };

  const handleNextDay = () => {
    if (!allSortedDates.length) return;
    if (selectedDateTab === "all") {
      setSelectedDateTab(allSortedDates[0]);
      return;
    }
    const idx = allSortedDates.indexOf(selectedDateTab);
    if (idx >= 0 && idx < allSortedDates.length - 1) {
      setSelectedDateTab(allSortedDates[idx + 1]);
    }
  };

  // Group filtered roster by (employee_id + ride_date) into 1 Smart Row per employee per day
  const groupedRosterList = useMemo(() => {
    const map = new Map();
    filteredRosterList.forEach((r) => {
      const empId = r.employee_id || r.etms_employee?.id;
      const key = `${empId}_${r.ride_date}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          id: r.id,
          employee_id: empId,
          employee: r.etms_employee,
          ride_date: r.ride_date,
          shift: r.etms_shift || shiftList.find((sh) => sh.id === r.shift_id) || {},
          loginRoster: null,
          logoutRoster: null,
          rosters: [],
        });
      }
      const entry = map.get(key);
      entry.rosters.push(r);
      if (r.direction === "login") {
        entry.loginRoster = r;
      } else if (r.direction === "logout") {
        entry.logoutRoster = r;
      } else {
        if (!entry.loginRoster) entry.loginRoster = r;
        else if (!entry.logoutRoster) entry.logoutRoster = r;
      }
      if (!entry.shift?.id && (r.etms_shift || r.shift_id)) {
        entry.shift = r.etms_shift || shiftList.find((sh) => sh.id === r.shift_id) || {};
      }
    });

    return Array.from(map.values()).sort((a, b) => {
      if (a.ride_date !== b.ride_date) {
        return (a.ride_date || "").localeCompare(b.ride_date || "");
      }
      const codeA = String(a.employee?.emp_code || a.employee_id || "");
      const codeB = String(b.employee?.emp_code || b.employee_id || "");
      return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: "base" });
    });
  }, [filteredRosterList, shiftList]);

  // Active items for displayed date tab (1 row per employee per day)
  const displayRosters = useMemo(() => {
    if (selectedDateTab === "all") return groupedRosterList;
    return groupedRosterList.filter((r) => r.ride_date === selectedDateTab);
  }, [groupedRosterList, selectedDateTab]);

  // Pagination slice
  const totalFilteredCount = displayRosters.length;
  const totalPages = Math.ceil(totalFilteredCount / pageSize) || 1;
  const paginatedList = useMemo(() => {
    const start = (page - 1) * pageSize;
    return displayRosters.slice(start, start + pageSize);
  }, [displayRosters, page, pageSize]);

  const rosterTableScrollRef = useRef(null);
  const rosterVirtualizer = useVirtualizer({
    count: paginatedList.length,
    getScrollElement: () => rosterTableScrollRef.current,
    estimateSize: () => 68,
    overscan: 6,
  });

  // Reset page to 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [selectedDateTab, selectedShiftId, statusTab, searchQuery, pageSize]);

  const [publishing, setPublishing] = useState(false);

  // Publish / Freeze with custom Date and Shift scope
  const publishRosterScope = async (targetDate = selectedDateTab, targetShiftId = selectedShiftId) => {
    if (!siteId) return;
    setPublishing(true);
    try {
      const body = { site_id: siteId };
      if (targetDate && targetDate !== "all") body.ride_date = targetDate;
      else body.ride_date = "all";
      if (targetShiftId && targetShiftId !== "all") body.shift_id = Number(targetShiftId);

      const res = await api("/etms/roster/publish", { method: "POST", body });
      const dateText = targetDate && targetDate !== "all"
        ? new Date(targetDate).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" })
        : "all scheduled days";
      const shiftText = targetShiftId && targetShiftId !== "all"
        ? ` (${shiftList.find((s) => String(s.id) === String(targetShiftId))?.name || "Shift"})`
        : "";

      setSuccessMsg(`✓ Successfully published and frozen ${res.published} passenger schedules for ${dateText}${shiftText}! Ready for cab dispatch.`);
      setTimeout(() => setSuccessMsg(""), 6000);
      roster.reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setPublishing(false);
    }
  };

  // Backwards-compatible aliases
  const publish = (date) => publishRosterScope(date, selectedShiftId);
  const publishAll = () => publishRosterScope("all", selectedShiftId);

  // Cancel / Remove Roster Line with Cut-Off Lock Check
  const handleCancelRoster = async (r, supervisorOverride = false) => {
    try {
      await api(`/etms/roster/${r.id}`, {
        method: "PATCH",
        body: { status: "cancelled", supervisor_override: supervisorOverride },
      });
      setSuccessMsg(`✓ Passenger #${r.employee_id} removed from ${r.ride_date} roster.`);
      setTimeout(() => setSuccessMsg(""), 5000);
      setOverrideTarget(null);
      roster.reload();
    } catch (e) {
      if (e.message?.includes("Cut-off") || e.message?.includes("2 hours") || e.status === 422) {
        // Trigger Supervisor Override Modal
        setOverrideTarget(r);
      } else {
        alert("Action failed: " + e.message);
      }
    }
  };

  // KPIs
  const totalRosters = rosterList.length;
  const bookedCount = rosterList.filter((r) => r.status === "booked" || r.status === "allocated").length;
  const plannedCount = rosterList.filter((r) => r.status === "planned").length;
  const adhocCount = rosterList.filter((r) => r.source === "adhoc").length;

  return (
    <>
      {/* 1. Page Header */}
      <div className="etms-header">
        <div>
          <h1>
            Roster &amp; Shifts Master
            <span className="etms-badge etms-badge--warn" style={{ textTransform: "uppercase" }}>
              2-HR CUT-OFF LOCK ENFORCED
            </span>
          </h1>
          <div className="sub">
            Weekly recurring schedules · Pre-shift freeze window · Ad-hoc ride requests &amp; Leave suppressions
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            className="btn small"
            style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "var(--surface)", border: "1px solid var(--line)", fontWeight: 650, color: "var(--text-1)" }}
            onClick={() => setLeaveOpen(true)}
          >
            <SvgCalendar size={12} color="var(--text-3)" />
            <span>Grant Leave</span>
          </button>

          <button
            className="btn small"
            style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "var(--surface)", border: "1px solid var(--line)", fontWeight: 650, color: "var(--text-1)" }}
            onClick={() => setAdhocOpen(true)}
          >
            <SvgPlus size={11} color="var(--brand)" />
            <span>Ad-Hoc Commute</span>
          </button>

          <button
            className="btn small"
            style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "var(--surface)", border: "1px solid var(--line)", fontWeight: 650, color: "var(--text-1)" }}
            onClick={() => setSiteOpen(true)}
          >
            <SvgBuilding size={12} color="var(--text-3)" />
            <span>Campus</span>
          </button>

          <button
            className="btn small"
            style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "var(--surface)", border: "1px solid var(--line)", fontWeight: 650, color: "var(--text-1)" }}
            onClick={() => setShiftOpen(true)}
          >
            <SvgClock size={12} color="var(--text-3)" />
            <span>Shift</span>
          </button>

          <button
            className="btn small"
            disabled={!siteId}
            onClick={() => setGenOpen(true)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              background: "#0f172a",
              color: "#ffffff",
              border: "1px solid #0f172a",
              fontWeight: 700,
              padding: "0 12px",
              height: 32,
              borderRadius: 6,
              boxShadow: "0 1px 2px rgba(0,0,0,0.08)",
              cursor: siteId ? "pointer" : "not-allowed",
            }}
          >
            <SvgBolt size={12} color="#38bdf8" />
            <span>Generate Weekly (Mon-Fri)</span>
          </button>
        </div>
      </div>

      {/* 2. Success & Error Banners */}
      {successMsg && (
        <div className="etms-banner etms-banner--ok" style={{ marginBottom: 14 }}>
          {successMsg}
        </div>
      )}
      {err && (
        <div className="etms-banner etms-banner--bad" style={{ marginBottom: 14 }}>
          {err}
        </div>
      )}

      {/* 3. Executive KPI Cards Bar */}
      <div className="etms-kpi-grid" style={{ marginBottom: 16 }}>
        {/* Total Bookings */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--brand" />
            Weekly Scheduled Rides
          </div>
          <div className="etms-kpi__val">{totalRosters}</div>
          <div className="etms-kpi__sub">In selected date window</div>
        </div>

        {/* Published & Frozen */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--ok" />
            Published &amp; Locked
          </div>
          <div className="etms-kpi__val">{bookedCount}</div>
          <div className="etms-kpi__sub">Frozen for cab dispatch</div>
        </div>

        {/* Planned / Draft */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className={`etms-kpi__dot ${plannedCount > 0 ? "etms-dot--warn" : "etms-dot--ok"}`} />
            Unpublished (Draft)
          </div>
          <div className="etms-kpi__val">{plannedCount}</div>
          <div className="etms-kpi__sub">Needs 1-click Publish</div>
        </div>

        {/* Ad-Hoc Requests */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--brand" />
            Ad-Hoc Commutes
          </div>
          <div className="etms-kpi__val">{adhocCount}</div>
          <div className="etms-kpi__sub">Emergency / Late night</div>
        </div>
      </div>

      {/* 4. Customer Bar & Date Controls */}
      <CustomerBar {...cust}>
        <div className="field-block" style={{ marginBottom: 0 }}>
          <label>From Date</label>
          <input
            type="date"
            className="etms-input"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            onClick={(e) => {
              try {
                e.target.showPicker?.();
              } catch (_) {}
            }}
            style={{ cursor: "pointer" }}
          />
        </div>
        <div className="field-block" style={{ marginBottom: 0 }}>
          <label>To Date</label>
          <input
            type="date"
            className="etms-input"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            onClick={(e) => {
              try {
                e.target.showPicker?.();
              } catch (_) {}
            }}
            style={{ cursor: "pointer" }}
          />
        </div>
        <div style={{ display: "flex", gap: 6, alignSelf: "flex-end" }}>
          <button
            type="button"
            className="btn small"
            style={{
              background: from === today() && to === today() ? "#0f172a" : "var(--surface-2)",
              color: from === today() && to === today() ? "#ffffff" : "var(--text-1)",
              border: "1px solid var(--line)",
              padding: "6px 10px",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
            onClick={() => {
              setFrom(today());
              setTo(today());
            }}
          >
            Today
          </button>
          <button
            type="button"
            className="btn small"
            style={{
              background: from === today() && to === plusDays(today(), 6) ? "#0f172a" : "var(--surface-2)",
              color: from === today() && to === plusDays(today(), 6) ? "#ffffff" : "var(--text-1)",
              border: "1px solid var(--line)",
              padding: "6px 10px",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
            onClick={() => {
              setFrom(today());
              setTo(plusDays(today(), 6));
            }}
          >
            Next 7 Days
          </button>
        </div>

        {/* Compact Shift Dropdown Selector - Fixed Downward Opening */}
        <div className="field-block" ref={shiftDropdownRef} style={{ marginBottom: 0, minWidth: 200, position: "relative" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
            <label style={{ margin: 0 }}>Shift Filter</label>
            <div style={{ display: "flex", gap: 6, fontSize: 10.5 }}>
              <button
                type="button"
                onClick={() => setShiftOpen(true)}
                style={{ background: "none", border: "none", color: "var(--brand)", fontWeight: 700, cursor: "pointer", padding: 0 }}
              >
                + Add
              </button>
              {shiftList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowShiftConfig(!showShiftConfig)}
                  style={{ background: "none", border: "none", color: "var(--text-3)", fontWeight: 650, cursor: "pointer", padding: 0 }}
                >
                  {showShiftConfig ? "Hide ▲" : `${shiftList.length} Shifts ▼`}
                </button>
              )}
            </div>
          </div>

          {/* Trigger Button (Always clean, same height as inputs) */}
          <button
            type="button"
            onClick={() => setShiftDropdownOpen(!shiftDropdownOpen)}
            className="etms-select"
            style={{
              width: "100%",
              height: 36,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              textAlign: "left",
              padding: "0 10px",
              fontSize: 12,
              fontWeight: 600,
              background: "var(--surface)",
              border: shiftDropdownOpen ? "1.5px solid var(--brand, #0284c7)" : "1px solid var(--line)",
              borderRadius: 8,
              boxShadow: shiftDropdownOpen ? "0 0 0 3px var(--brand-50, rgba(2, 132, 199, 0.15))" : "none",
              cursor: "pointer",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              <span style={{ fontSize: 12 }}>⏱️</span>
              <span style={{ color: selectedShiftId === "all" ? "var(--text-2)" : "var(--text-1)", fontWeight: selectedShiftId === "all" ? 600 : 700 }}>
                {selectedShiftObj ? `${selectedShiftObj.code} (${fmt12h(selectedShiftObj.login_time || selectedShiftObj.logout_time)})` : `All Shifts (${totalRosters})`}
              </span>
            </div>
            <span style={{ fontSize: 9, color: "var(--text-3)", transform: shiftDropdownOpen ? "rotate(180deg)" : "none", transition: "transform 0.15s ease" }}>
              ▼
            </span>
          </button>

          {/* Guaranteed Downward-Opening Popover */}
          {shiftDropdownOpen && (
            <div
              style={{
                position: "absolute",
                top: "calc(100% + 4px)",
                left: 0,
                width: "100%",
                minWidth: 260,
                maxHeight: 280,
                overflowY: "auto",
                background: "var(--surface, #ffffff)",
                border: "1px solid var(--line, #e2e8f0)",
                borderRadius: 8,
                boxShadow: "0 10px 25px -5px rgba(0,0,0,0.18), 0 8px 10px -6px rgba(0,0,0,0.1)",
                zIndex: 9999,
                padding: 4,
              }}
            >
              {/* Option: All Shifts */}
              <div
                onClick={() => {
                  setSelectedShiftId("all");
                  setShiftDropdownOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: selectedShiftId === "all" ? 700 : 500,
                  background: selectedShiftId === "all" ? "var(--surface-2, #f1f5f9)" : "transparent",
                  color: selectedShiftId === "all" ? "var(--brand, #0284c7)" : "var(--text-1)",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2, #f1f5f9)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = selectedShiftId === "all" ? "var(--surface-2, #f1f5f9)" : "transparent")}
              >
                <span>All Shifts (Full View)</span>
                <span style={{ fontSize: 11, color: "var(--text-3)", background: "var(--surface)", border: "1px solid var(--line)", padding: "1px 6px", borderRadius: 10 }}>
                  {totalRosters}
                </span>
              </div>

              <div style={{ height: 1, background: "var(--line, #e2e8f0)", margin: "4px 0" }} />

              {/* List of Shifts */}
              {shiftList.map((s) => {
                const count = rosterList.filter((r) => r.shift_id === s.id).length;
                const isSelected = String(selectedShiftId) === String(s.id);
                const isNight = s.logout_time && (s.logout_time < "06:00" || s.logout_time > "20:00");
                return (
                  <div
                    key={s.id}
                    onClick={() => {
                      setSelectedShiftId(String(s.id));
                      setShiftDropdownOpen(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "7px 10px",
                      borderRadius: 6,
                      cursor: "pointer",
                      fontSize: 12,
                      fontWeight: isSelected ? 700 : 500,
                      background: isSelected ? "var(--surface-2, #f1f5f9)" : "transparent",
                      color: isSelected ? "var(--brand, #0284c7)" : "var(--text-1)",
                      transition: "background 0.1s ease",
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2, #f1f5f9)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = isSelected ? "var(--surface-2, #f1f5f9)" : "transparent")}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span>{isNight ? "🌙" : "☀️"}</span>
                      <div>
                        <span style={{ fontFamily: "var(--mono, monospace)", fontWeight: 700 }}>{s.code}</span>
                        <span style={{ marginLeft: 6, color: "var(--text-2)", fontSize: 11 }}>
                          {fmt12h(s.login_time || s.logout_time)}
                        </span>
                      </div>
                    </div>
                    {count > 0 && (
                      <span style={{ fontSize: 10.5, fontWeight: 700, color: "#0284c7", background: "rgba(2, 132, 199, 0.1)", padding: "1px 6px", borderRadius: 10 }}>
                        {count} pax
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Real-time Search Box */}
        <div className="field-block" style={{ marginBottom: 0, minWidth: 200, flex: "1 1 200px" }}>
          <label>Search Passenger</label>
          <div style={{ position: "relative" }}>
            <input
              type="text"
              className="etms-input"
              placeholder="Name, emp code, phone, area…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ paddingLeft: 28, height: 36 }}
            />
            <span style={{ position: "absolute", left: 8, top: 10, pointerEvents: "none" }}>
              <SvgSearch size={12} color="var(--text-3)" />
            </span>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                style={{ position: "absolute", right: 8, top: 8, border: "none", background: "none", cursor: "pointer", color: "var(--text-4)", fontSize: 12 }}
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Status Filter Tabs */}
        <div style={{ display: "flex", gap: 4, marginLeft: "auto", flexWrap: "wrap", alignSelf: "flex-end" }}>
          {[
            { id: "all", label: "All Rides" },
            { id: "planned", label: `Draft (${plannedCount})` },
            { id: "booked", label: `Published (${bookedCount})` },
            { id: "adhoc", label: `Ad-Hoc (${adhocCount})` },
            { id: "leaves", label: `Leaves (${leavesList.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setStatusTab(t.id)}
              style={{
                background: statusTab === t.id ? "#0f172a" : "var(--surface-2)",
                color: statusTab === t.id ? "#ffffff" : "var(--text-2)",
                border: "1px solid var(--line)",
                borderRadius: 5,
                padding: "6px 12px",
                fontSize: 11,
                fontWeight: 650,
                cursor: "pointer",
                transition: "all 0.1s ease",
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </CustomerBar>

      {!siteId && (
        <div className="etms-banner etms-banner--warn" style={{ marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <strong>Campus Required:</strong> This client does not have an active office campus registered yet. Add a campus to configure shifts and generate weekly employee rosters.
          </div>
          <button className="btn small" onClick={() => setSiteOpen(true)} style={{ background: "#0f172a", color: "#fff", fontWeight: 700 }}>
            + Add Campus
          </button>
        </div>
      )}

      {/* 5. Expanded Shift Configuration Cards (When toggled from CustomerBar) */}
      {showShiftConfig && shiftList.length > 0 && (
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--line)",
            borderRadius: 10,
            padding: "14px 18px",
            marginBottom: 16,
            boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
          }}
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 10 }}>
            {shiftList.map((s) => (
              <div
                key={s.id}
                style={{
                  border: "1px solid var(--line)",
                  borderRadius: 8,
                  padding: "10px 14px",
                  background: "var(--surface-2)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <div style={{ fontWeight: 750, fontSize: 12.5, color: "var(--text-1)", display: "flex", alignItems: "center", gap: 5 }}>
                    {s.is_night ? <SvgMoon size={12} color="#7c3aed" /> : <SvgSun size={12} color="#d97706" />}
                    <span>{s.name || "Shift"} ({s.code})</span>
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      padding: "2px 6px",
                      borderRadius: 4,
                      background: s.direction === "both" ? "rgba(16, 185, 129, 0.1)" : "rgba(2, 132, 199, 0.1)",
                      color: s.direction === "both" ? "#059669" : "#0284c7",
                    }}
                  >
                    {s.direction === "both" ? "Two-Way" : s.direction === "login" ? "Login Pick-up" : "Logout Drop"}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 11, color: "var(--text-2)" }}>
                  <div>
                    <span style={{ color: "var(--text-3)", fontSize: 10, fontWeight: 700 }}>LOGIN:</span> <strong>{fmt12h(s.login_time)}</strong>
                  </div>
                  <div>
                    <span style={{ color: "var(--text-3)", fontSize: 10, fontWeight: 700 }}>LOGOUT:</span> <strong>{s.direction === "logout" ? fmt12h(s.login_time || s.logout_time) : fmt12h(s.logout_time)}</strong>
                  </div>
                  <div style={{ marginLeft: "auto" }}>
                    <button
                      className="btn tiny"
                      style={{ padding: "2px 8px", fontSize: 10, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 3 }}
                      onClick={() => setEditShiftTarget(s)}
                    >
                      <SvgEdit size={10} />
                      <span>Edit</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. Leave Records Tab View */}
      {statusTab === "leaves" ? (
        <div className="card" style={{ padding: 16, marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Employee Leaves &amp; Week-Off Records</h3>
            <button className="btn small" onClick={() => setLeaveOpen(true)}>+ Add Leave</button>
          </div>
          {!leavesList.length ? (
            <div className="empty">No leaves registered. All employees active for scheduling.</div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Employee</th>
                    <th>From Date</th>
                    <th>To Date</th>
                    <th>Kind</th>
                    <th>Reason</th>
                    <th>Auto-Suppression</th>
                  </tr>
                </thead>
                <tbody>
                  {leavesList.map((l) => (
                    <tr key={l.id}>
                      <td>#{l.id}</td>
                      <td><strong>{l.employee?.name || `Emp #${l.employee_id}`}</strong></td>
                      <td>{l.from_date}</td>
                      <td>{l.to_date}</td>
                      <td><span className="pill muted">{l.kind}</span></td>
                      <td>{l.reason || "-"}</td>
                      <td><span className="pill ok">✓ Cab Booking Blocked</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* 7. Weekly Shift Matrix & Dates Accordion */}
      {statusTab !== "leaves" && (
        roster.loading ? (
          <div className="empty">Loading roster schedules…</div>
        ) : Object.keys(byDate).length === 0 ? (
          <div
            style={{
              padding: "36px 24px",
              textAlign: "center",
              background: "var(--surface)",
              borderRadius: 12,
              border: "1px dashed var(--line)",
              boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
            }}
          >
            <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 44, height: 44, borderRadius: "50%", background: "rgba(2, 132, 199, 0.1)", color: "#0284c7", marginBottom: 10 }}>
              <SvgCalendar size={22} color="#0284c7" />
            </div>
            <div style={{ fontWeight: 800, fontSize: 16, color: "var(--text-1)", marginBottom: 6 }}>
              {selectedShiftId !== "all"
                ? `Ready to Schedule: ${shiftList.find((s) => String(s.id) === selectedShiftId)?.name || "Shift"} (${shiftList.find((s) => String(s.id) === selectedShiftId)?.code || ""})`
                : shiftList.length > 0
                ? "Shifts Active: Ready for Weekly Commute Generation"
                : "No roster found in this date range"}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-3)", maxWidth: 580, margin: "0 auto 16px", lineHeight: 1.5 }}>
              {shiftList.length > 0 ? (
                <>
                  Shift created successfully! Click below to generate automated Monday–Friday ride rosters for office campus <strong>{sitesList.find((st) => st.id === siteId)?.name || "Main Campus"}</strong>.
                </>
              ) : (
                "Click '+ Shift' to configure your office commute shifts."
              )}
            </div>

            {shiftList.length > 0 && (
              <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
                <button
                  className="btn"
                  style={{ background: "#0f172a", color: "#ffffff", padding: "8px 18px", fontSize: 12, fontWeight: 700, borderRadius: 6, display: "inline-flex", alignItems: "center", gap: 5 }}
                  onClick={() => {
                    if (selectedShiftId !== "all") setGenInitialShiftId(Number(selectedShiftId));
                    setGenOpen(true);
                  }}
                >
                  <SvgBolt size={12} color="#38bdf8" />
                  <span>Generate Weekly Roster (Mon–Fri)</span>
                </button>
                <button
                  className="btn"
                  style={{ background: "var(--surface)", border: "1px solid var(--line)", padding: "8px 16px", fontSize: 12, fontWeight: 650, display: "inline-flex", alignItems: "center", gap: 5 }}
                  onClick={() => setAdhocOpen(true)}
                >
                  <SvgPlus size={11} color="var(--brand)" />
                  <span>Book Single Ad-Hoc Ride</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div>
            {/* Unified Roster Controller Bar */}
            <div
              style={{
                background: "var(--surface)",
                border: "1px solid var(--line)",
                borderRadius: 8,
                padding: "8px 14px",
                marginBottom: 14,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
                boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
              }}
            >
              {/* Left: Day & Date Selector (Compact, handles 1 to 30 days) */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <SvgCalendar size={13} color="var(--text-3)" />
                  <span>Day:</span>
                </span>

                {/* Quick All Days Pill */}
                <button
                  type="button"
                  onClick={() => setSelectedDateTab("all")}
                  style={{
                    background: selectedDateTab === "all" ? "#0f172a" : "var(--surface-2)",
                    color: selectedDateTab === "all" ? "#ffffff" : "var(--text-2)",
                    border: selectedDateTab === "all" ? "1px solid #0f172a" : "1px solid var(--line)",
                    borderRadius: 5,
                    padding: "4px 10px",
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    transition: "all 0.15s ease",
                  }}
                >
                  <span>All Days ({totalAllStaffCount} Staff · {totalAllRidesCount} Rides)</span>
                </button>

                {/* Day Stepper: Prev */}
                <button
                  type="button"
                  title="Previous Day"
                  onClick={handlePrevDay}
                  disabled={allSortedDates.length === 0 || selectedDateTab === allSortedDates[0]}
                  style={{
                    background: "var(--surface-2)",
                    border: "1px solid var(--line)",
                    borderRadius: 4,
                    width: 26,
                    height: 26,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    color: "var(--text-2)",
                    fontSize: 10,
                    opacity: allSortedDates.length === 0 || selectedDateTab === allSortedDates[0] ? 0.4 : 1,
                  }}
                >
                  ◀
                </button>

                {/* Smart Date Selector Dropdown */}
                <select
                  value={selectedDateTab}
                  onChange={(e) => setSelectedDateTab(e.target.value)}
                  style={{
                    height: 28,
                    fontSize: 11.5,
                    fontWeight: 650,
                    borderRadius: 5,
                    padding: "0 8px",
                    border: selectedDateTab !== "all" ? "1.5px solid #0284c7" : "1px solid var(--line)",
                    background: selectedDateTab !== "all" ? "rgba(2, 132, 199, 0.05)" : "var(--surface)",
                    color: selectedDateTab !== "all" ? "#0284c7" : "var(--text-1)",
                    cursor: "pointer",
                  }}
                >
                  <option value="all">
                    All Scheduled Days ({totalAllRidesCount} Rides {totalAllPlanned > 0 ? `· ${totalAllPlanned} Draft` : "· Locked"})
                  </option>
                  {allSortedDates.map((d) => {
                    const isToday = d === today();
                    const dayName = new Date(d).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });
                    const ridesOnDay = allDatesRosterMap[d] || [];
                    const staffOnDay = new Set(ridesOnDay.map((r) => r.employee_id || r.etms_employee?.id)).size;
                    const plannedOnDay = ridesOnDay.filter((r) => r.status === "planned").length;
                    const statusText = plannedOnDay > 0 ? `● ${plannedOnDay} Draft` : "✓ Locked";
                    return (
                      <option key={d} value={d}>
                        {dayName} ({staffOnDay} Staff · {ridesOnDay.length} Rides) · {statusText} {isToday ? "(Today)" : ""}
                      </option>
                    );
                  })}
                </select>

                {/* Day Stepper: Next */}
                <button
                  type="button"
                  title="Next Day"
                  onClick={handleNextDay}
                  disabled={allSortedDates.length === 0 || selectedDateTab === allSortedDates[allSortedDates.length - 1]}
                  style={{
                    background: "var(--surface-2)",
                    border: "1px solid var(--line)",
                    borderRadius: 4,
                    width: 26,
                    height: 26,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    color: "var(--text-2)",
                    fontSize: 10,
                    opacity: allSortedDates.length === 0 || selectedDateTab === allSortedDates[allSortedDates.length - 1] ? 0.4 : 1,
                  }}
                >
                  ▶
                </button>

                {/* Real-time Status Badge */}
                {activeScopePlanned > 0 ? (
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      padding: "3px 8px",
                      borderRadius: 4,
                      background: "rgba(245, 158, 11, 0.12)",
                      color: "#d97706",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <span>●</span>
                    <span>{activeScopePlanned} Draft {selectedDateTab !== "all" ? "on this date" : "total"}</span>
                  </span>
                ) : activeScopeBooked > 0 ? (
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      padding: "3px 8px",
                      borderRadius: 4,
                      background: "rgba(16, 185, 129, 0.12)",
                      color: "#059669",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <SvgCheck size={11} color="#059669" />
                    <span>{activeScopeBooked} Locked &amp; Pushed</span>
                  </span>
                ) : null}
              </div>

              {/* Right: Actions & View Switcher */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {activeScopePlanned > 0 ? (
                  <>
                    <button
                      onClick={() => publishRosterScope(selectedDateTab, selectedShiftId)}
                      disabled={publishing}
                      style={{
                        background: "#0284c7",
                        color: "#ffffff",
                        border: "none",
                        borderRadius: 5,
                        padding: "5px 12px",
                        fontWeight: 700,
                        fontSize: 11,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                        opacity: publishing ? 0.7 : 1,
                      }}
                    >
                      <SvgCheck size={11} color="#ffffff" />
                      <span>
                        {publishing
                          ? "Freezing..."
                          : selectedDateTab !== "all"
                          ? `Publish ${new Date(selectedDateTab).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" })} (${activeScopePlanned})`
                          : `Publish All (${activeScopePlanned} Rides)`}
                      </span>
                    </button>

                    {selectedDateTab !== "all" && totalAllPlanned > activeScopePlanned && (
                      <button
                        onClick={() => publishRosterScope("all", selectedShiftId)}
                        disabled={publishing}
                        style={{
                          background: "var(--surface-2)",
                          color: "#0284c7",
                          border: "1px solid var(--line)",
                          borderRadius: 5,
                          padding: "5px 10px",
                          fontWeight: 650,
                          fontSize: 10.5,
                          cursor: "pointer",
                        }}
                      >
                        <span>Publish All ({totalAllPlanned})</span>
                      </button>
                    )}
                  </>
                ) : activeScopeBooked > 0 ? (
                  <Link
                    to={`/w/corporate_live/route-planning?date=${selectedDateTab !== "all" ? selectedDateTab : today()}${selectedShiftId !== "all" ? `&shift_id=${selectedShiftId}` : ""}`}
                    style={{
                      background: "#059669",
                      color: "#ffffff",
                      border: "none",
                      borderRadius: 5,
                      padding: "5px 12px",
                      fontWeight: 700,
                      fontSize: 11,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      textDecoration: "none",
                      boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                    }}
                  >
                    <SvgBolt size={11} color="#ffffff" />
                    <span>
                      Go to Route Planning ({selectedDateTab !== "all" ? new Date(selectedDateTab).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" }) : "All"}) →
                    </span>
                  </Link>
                ) : null}

                {/* Divider */}
                <div style={{ width: 1, height: 18, background: "var(--line)" }} />

                {/* View Switcher */}
                <div style={{ display: "inline-flex", background: "var(--surface-2)", padding: 2, borderRadius: 5, border: "1px solid var(--line)", gap: 2 }}>
                  <button
                    onClick={() => setViewMode("table")}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      background: viewMode === "table" ? "var(--surface)" : "transparent",
                      color: viewMode === "table" ? "var(--text-1)" : "var(--text-3)",
                      border: "none",
                      borderRadius: 4,
                      padding: "4px 8px",
                      fontSize: 10.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      boxShadow: viewMode === "table" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
                    }}
                  >
                    <SvgTable size={11} color="currentColor" />
                    <span>Ledger</span>
                  </button>
                  <button
                    onClick={() => setViewMode("smart")}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      background: viewMode === "smart" ? "var(--surface)" : "transparent",
                      color: viewMode === "smart" ? "var(--text-1)" : "var(--text-3)",
                      border: "none",
                      borderRadius: 4,
                      padding: "4px 8px",
                      fontSize: 10.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      boxShadow: viewMode === "smart" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
                    }}
                  >
                    <SvgGrid size={11} color="currentColor" />
                    <span>Cards</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Roster Main View */}
            {viewMode === "table" ? (
              <div ref={rosterTableScrollRef} className="table-wrap" style={{ borderRadius: 8, border: "1px solid var(--line)", background: "var(--surface)", maxHeight: "65vh", overflowY: "auto" }}>
                <table className="table" style={{ fontSize: 12 }}>
                  <thead style={{ position: "sticky", top: 0, zIndex: 2 }}>
                    <tr style={{ background: "var(--surface-2)" }}>
                      <th style={{ width: 85 }}>Emp Code</th>
                      <th style={{ minWidth: 160 }}>Passenger Name</th>
                      <th style={{ width: 140 }}>Date &amp; Shift</th>
                      <th style={{ minWidth: 320 }}>Commute Legs (Pickup &amp; Drop Flow)</th>
                      <th style={{ width: 95 }}>Cut-Off</th>
                      <th style={{ width: 90 }}>Status</th>
                      <th style={{ width: 120, textAlign: "right" }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const vItems = rosterVirtualizer.getVirtualItems();
                      const padTop = vItems.length > 0 ? vItems[0].start : 0;
                      const padBottom = vItems.length > 0 ? Math.max(0, rosterVirtualizer.getTotalSize() - vItems[vItems.length - 1].end) : 0;
                      return (
                        <>
                          {padTop > 0 && (
                            <tr aria-hidden="true"><td colSpan={7} style={{ height: padTop, padding: 0, border: 0 }} /></tr>
                          )}
                          {vItems.map((vRow) => {
                            const idx = vRow.index;
                            const row = paginatedList[idx];
                      const emp = row.employee || {};
                      const s = row.shift || {};
                      const isNight = !!s.is_night;
                      const isF = emp.gender === "F";
                      const currentCampusName = sitesList.find((st) => st.id === siteId)?.name || "Office Campus";

                      const isNewDay = idx === 0 || paginatedList[idx - 1].ride_date !== row.ride_date;
                      const dayRides = allDatesRosterMap[row.ride_date] || [];
                      const dayStaffCount = new Set(dayRides.map((r) => r.employee_id || r.etms_employee?.id)).size;
                      const dayPlannedCount = dayRides.filter((r) => r.status === "planned").length;
                      const dayBookedCount = dayRides.filter((r) => r.status === "booked").length;
                      const dayFormatted = row.ride_date
                        ? new Date(row.ride_date).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" })
                        : "Scheduled Date";

                      const loginRoster = row.loginRoster;
                      const logoutRoster = row.logoutRoster;

                      const loginShift = loginRoster?.etms_shift || s;
                      const logoutShift = logoutRoster?.etms_shift || s;

                      const inTimeStr = fmt12h(loginShift?.login_time || (loginShift?.direction === "logout" ? loginShift?.logout_time : "-"));
                      const outTimeStr = fmt12h(logoutShift?.logout_time || (logoutShift?.direction === "login" ? logoutShift?.login_time : "-"));

                      const pickupAddr = loginRoster?.pickup_point || emp.pickup_point || emp.home_address || "Home";
                      const dropAddr = logoutRoster?.pickup_point || emp.pickup_point || emp.home_address || "Home";

                      const loginTimeRaw = loginShift?.login_time || "10:00:00";
                      const isLoginLapsed = (() => {
                        if (!row.ride_date) return false;
                        const now = new Date();
                        const todayStr = now.toISOString().slice(0, 10);
                        if (row.ride_date < todayStr) return true;
                        if (row.ride_date > todayStr) return false;
                        const [h, m] = loginTimeRaw.split(":").map(Number);
                        const shiftDt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h || 0, m || 0, 0);
                        return now.getTime() > shiftDt.getTime();
                      })();

                      const logoutTimeRaw = logoutShift?.logout_time || "19:00:00";
                      const isLogoutLapsed = (() => {
                        if (!row.ride_date) return false;
                        const now = new Date();
                        const todayStr = now.toISOString().slice(0, 10);
                        if (row.ride_date < todayStr) return true;
                        if (row.ride_date > todayStr) return false;
                        const [h, m] = logoutTimeRaw.split(":").map(Number);
                        const shiftDt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h || 0, m || 0, 0);
                        return now.getTime() > shiftDt.getTime();
                      })();

                      return (
                        <React.Fragment key={row.key}>
                          {isNewDay && (
                            <tr key={`day-hdr-${row.ride_date}`} style={{ background: "var(--surface-2)" }}>
                              <td
                                colSpan={7}
                                style={{
                                  padding: "8px 14px",
                                  borderTop: idx > 0 ? "2px solid var(--line)" : "none",
                                  borderBottom: "1px solid var(--line)",
                                  background: "var(--surface-2)",
                                }}
                              >
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                                  {/* Left: Date Title, Counts, and Status Badge */}
                                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 13, fontWeight: 750, color: "var(--text-1)" }}>
                                      <SvgCalendar size={14} color="var(--brand)" />
                                      <span>{dayFormatted}</span>
                                    </span>
                                    <span
                                      style={{
                                        fontSize: 11,
                                        fontWeight: 650,
                                        color: "var(--text-2)",
                                        background: "var(--surface)",
                                        border: "1px solid var(--line)",
                                        padding: "2px 8px",
                                        borderRadius: 12,
                                      }}
                                    >
                                      {dayStaffCount} Staff · {dayRides.length} Commute Legs
                                    </span>
                                    {dayPlannedCount > 0 ? (
                                      <span
                                        style={{
                                          fontSize: 10.5,
                                          fontWeight: 700,
                                          color: "#0284c7",
                                          background: "rgba(2, 132, 199, 0.1)",
                                          border: "1px solid rgba(2, 132, 199, 0.25)",
                                          padding: "2px 8px",
                                          borderRadius: 12,
                                          display: "inline-flex",
                                          alignItems: "center",
                                          gap: 4,
                                        }}
                                      >
                                        <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#0284c7" }} />
                                        <span>{dayPlannedCount} Draft</span>
                                      </span>
                                    ) : (
                                      <span
                                        style={{
                                          fontSize: 10.5,
                                          fontWeight: 700,
                                          color: "#059669",
                                          background: "rgba(16, 185, 129, 0.1)",
                                          border: "1px solid rgba(16, 185, 129, 0.25)",
                                          padding: "2px 8px",
                                          borderRadius: 12,
                                          display: "inline-flex",
                                          alignItems: "center",
                                          gap: 4,
                                        }}
                                      >
                                        <SvgCheck size={11} color="#059669" />
                                        <span>Locked &amp; Pushed ({dayBookedCount})</span>
                                      </span>
                                    )}
                                  </div>

                                  {/* Right: Quick Actions for this Day */}
                                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    {selectedDateTab === "all" && (
                                      <button
                                        type="button"
                                        onClick={() => setSelectedDateTab(row.ride_date)}
                                        title={`Isolate table to ${dayFormatted}`}
                                        style={{
                                          background: "var(--surface)",
                                          border: "1px solid var(--line)",
                                          borderRadius: 4,
                                          padding: "3px 8px",
                                          fontSize: 10.5,
                                          fontWeight: 650,
                                          color: "var(--text-2)",
                                          cursor: "pointer",
                                        }}
                                      >
                                        Filter this Day
                                      </button>
                                    )}
                                    {dayPlannedCount > 0 ? (
                                      <button
                                        type="button"
                                        onClick={() => publishRosterScope(row.ride_date, selectedShiftId)}
                                        disabled={publishing}
                                        style={{
                                          background: "#0284c7",
                                          color: "#ffffff",
                                          border: "none",
                                          borderRadius: 4,
                                          padding: "4px 10px",
                                          fontSize: 11,
                                          fontWeight: 700,
                                          cursor: "pointer",
                                          display: "inline-flex",
                                          alignItems: "center",
                                          gap: 4,
                                          boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                                        }}
                                      >
                                        <SvgCheck size={11} color="#ffffff" />
                                        <span>Publish Day ({dayPlannedCount})</span>
                                      </button>
                                    ) : (
                                      <Link
                                        to={`/w/corporate_live/route-planning?date=${row.ride_date}${selectedShiftId !== "all" ? `&shift_id=${selectedShiftId}` : ""}`}
                                        style={{
                                          background: "#059669",
                                          color: "#ffffff",
                                          border: "none",
                                          borderRadius: 4,
                                          padding: "4px 10px",
                                          fontSize: 11,
                                          fontWeight: 700,
                                          cursor: "pointer",
                                          display: "inline-flex",
                                          alignItems: "center",
                                          gap: 4,
                                          textDecoration: "none",
                                          boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                                        }}
                                      >
                                        <SvgBolt size={11} color="#ffffff" />
                                        <span>AI Route Planning →</span>
                                      </Link>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                          <tr key={row.key} style={{ verticalAlign: "middle" }}>
                          {/* 1. Emp Code */}
                          <td>
                            <code style={{ fontSize: 11, fontWeight: 700, background: "var(--surface-2)", padding: "2px 5px", borderRadius: 4 }}>
                              {emp.emp_code || row.employee_id}
                            </code>
                          </td>

                          {/* 2. Passenger Name & Department */}
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <strong>{emp.name || `Employee #${row.employee_id}`}</strong>
                              {isF && <EscortPill label="ESCORT" />}
                            </div>
                            <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 2 }}>
                              {emp.department || "Operations"}
                              {emp.phone && (
                                <span style={{ marginLeft: 6, fontFamily: "monospace" }}>
                                  · {fmtPhone(emp.phone)}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 3. Date & Shift */}
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                              <span style={{ fontWeight: 700, color: isNight ? "#7c3aed" : "var(--text-1)" }}>
                                {s.code || `Shift #${s.id || "-"}`}
                              </span>
                              <span style={{ fontSize: 10, color: "var(--text-3)", background: "var(--surface-2)", padding: "1px 5px", borderRadius: 3 }}>
                                {row.ride_date}
                              </span>
                            </div>
                            <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 2, whiteSpace: "nowrap" }}>
                              {s.name || "Standard Shift"}
                            </div>
                          </td>

                          {/* 4. Dual-Leg Commute Flow (Option 2 with Real-Time Timing Validation) */}
                          <td>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "2px 0" }}>
                              {/* Leg 1: Morning Pickup (IN) */}
                              {loginRoster ? (
                                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5 }}>
                                  <span
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      padding: "2px 7px",
                                      borderRadius: 4,
                                      fontSize: 10,
                                      fontWeight: 750,
                                      background: isLoginLapsed && !loginRoster.trip_id && loginRoster.status !== "completed" ? "rgba(220, 38, 38, 0.08)" : "rgba(2, 132, 199, 0.08)",
                                      color: isLoginLapsed && !loginRoster.trip_id && loginRoster.status !== "completed" ? "#dc2626" : "#0284c7",
                                      border: isLoginLapsed && !loginRoster.trip_id && loginRoster.status !== "completed" ? "1px solid rgba(220, 38, 38, 0.25)" : "1px solid rgba(2, 132, 199, 0.2)",
                                      whiteSpace: "nowrap",
                                    }}
                                    title={isLoginLapsed && !loginRoster.trip_id ? "Scheduled pickup time has passed today without vehicle allocation" : `Pickup at ${inTimeStr}`}
                                  >
                                    IN: {inTimeStr} {isLoginLapsed && !loginRoster.trip_id && loginRoster.status !== "completed" ? "(Time Over)" : ""}
                                  </span>
                                  <span style={{ fontWeight: 600, color: "var(--text-1)", maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={pickupAddr}>
                                    {pickupAddr}
                                  </span>
                                  <span style={{ color: "var(--text-3)", fontSize: 11 }}>➔</span>
                                  <span style={{ color: "var(--text-2)", fontSize: 11, maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={currentCampusName}>
                                    {currentCampusName}
                                  </span>
                                </div>
                              ) : (
                                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11 }}>
                                  <span style={{ padding: "2px 6px", borderRadius: 4, background: isLoginLapsed ? "rgba(220, 38, 38, 0.08)" : "var(--surface-2)", color: isLoginLapsed ? "#dc2626" : "var(--text-3)", fontSize: 9.5, fontWeight: isLoginLapsed ? 700 : 500 }}>IN</span>
                                  <span style={{ color: isLoginLapsed ? "#dc2626" : "var(--text-3)", fontStyle: isLoginLapsed ? "normal" : "italic" }}>
                                    {isLoginLapsed ? `Time Over (${inTimeStr} Passed) · Not Scheduled` : "No Morning Pickup Scheduled"}
                                  </span>
                                </div>
                              )}

                              {/* Leg 2: Evening Drop (OUT) */}
                              {logoutRoster ? (
                                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5 }}>
                                  <span
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      padding: "2px 7px",
                                      borderRadius: 4,
                                      fontSize: 10,
                                      fontWeight: 750,
                                      background: isLogoutLapsed && !logoutRoster.trip_id && logoutRoster.status !== "completed" ? "rgba(220, 38, 38, 0.08)" : "rgba(16, 185, 129, 0.08)",
                                      color: isLogoutLapsed && !logoutRoster.trip_id && logoutRoster.status !== "completed" ? "#dc2626" : "#059669",
                                      border: isLogoutLapsed && !logoutRoster.trip_id && logoutRoster.status !== "completed" ? "1px solid rgba(220, 38, 38, 0.25)" : "1px solid rgba(16, 185, 129, 0.2)",
                                      whiteSpace: "nowrap",
                                    }}
                                    title={isLogoutLapsed && !logoutRoster.trip_id ? "Scheduled drop time has passed today without vehicle allocation" : `Drop at ${outTimeStr}`}
                                  >
                                    OUT: {outTimeStr} {isLogoutLapsed && !logoutRoster.trip_id && logoutRoster.status !== "completed" ? "(Time Over)" : ""}
                                  </span>
                                  <span style={{ color: "var(--text-2)", fontSize: 11, maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={currentCampusName}>
                                    {currentCampusName}
                                  </span>
                                  <span style={{ color: "var(--text-3)", fontSize: 11 }}>➔</span>
                                  <span style={{ fontWeight: 600, color: "var(--text-1)", maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={dropAddr}>
                                    {dropAddr}
                                  </span>
                                </div>
                              ) : (
                                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11 }}>
                                  <span style={{ padding: "2px 6px", borderRadius: 4, background: isLogoutLapsed ? "rgba(220, 38, 38, 0.08)" : "var(--surface-2)", color: isLogoutLapsed ? "#dc2626" : "var(--text-3)", fontSize: 9.5, fontWeight: isLogoutLapsed ? 700 : 500 }}>OUT</span>
                                  <span style={{ color: isLogoutLapsed ? "#dc2626" : "var(--text-3)", fontStyle: isLogoutLapsed ? "normal" : "italic" }}>
                                    {isLogoutLapsed ? `Time Over (${outTimeStr} Passed) · Not Scheduled` : "No Evening Drop Scheduled"}
                                  </span>
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 5. Cut-Off */}
                          <td>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              {loginRoster && (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  {isLoginLapsed && !loginRoster.trip_id ? (
                                    <span style={{ fontSize: 10, fontWeight: 700, color: "#dc2626" }}>IN Time Over</span>
                                  ) : loginRoster.cutoff_at && new Date() >= new Date(loginRoster.cutoff_at) ? (
                                    <span style={{ fontSize: 10, fontWeight: 700, color: "var(--warn)", display: "inline-flex", alignItems: "center", gap: 3 }}>
                                      <SvgShield size={9} color="var(--warn)" /> IN Locked
                                    </span>
                                  ) : (
                                    <span style={{ fontSize: 10.5, color: "var(--ok)", fontWeight: 700 }}>IN Open</span>
                                  )}
                                </div>
                              )}
                              {logoutRoster && (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  {isLogoutLapsed && !logoutRoster.trip_id ? (
                                    <span style={{ fontSize: 10, fontWeight: 700, color: "#dc2626" }}>OUT Time Over</span>
                                  ) : logoutRoster.cutoff_at && new Date() >= new Date(logoutRoster.cutoff_at) ? (
                                    <span style={{ fontSize: 10, fontWeight: 700, color: "var(--warn)", display: "inline-flex", alignItems: "center", gap: 3 }}>
                                      <SvgShield size={9} color="var(--warn)" /> OUT Locked
                                    </span>
                                  ) : (
                                    <span style={{ fontSize: 10.5, color: "var(--ok)", fontWeight: 700 }}>OUT Open</span>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 6. Status */}
                          <td>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              {loginRoster && (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  {isLoginLapsed && loginRoster.status !== "completed" && !loginRoster.trip_id && loginRoster.status !== "cancelled" ? (
                                    <span style={{ fontSize: 10, fontWeight: 700, color: "#dc2626", background: "rgba(220, 38, 38, 0.08)", padding: "1px 6px", borderRadius: 4 }}>
                                      Lapsed
                                    </span>
                                  ) : (
                                    statusPill(loginRoster.status)
                                  )}
                                </div>
                              )}
                              {logoutRoster && (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  {isLogoutLapsed && logoutRoster.status !== "completed" && !logoutRoster.trip_id && logoutRoster.status !== "cancelled" ? (
                                    <span style={{ fontSize: 10, fontWeight: 700, color: "#dc2626", background: "rgba(220, 38, 38, 0.08)", padding: "1px 6px", borderRadius: 4 }}>
                                      Lapsed
                                    </span>
                                  ) : (
                                    statusPill(logoutRoster.status)
                                  )}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 7. Actions */}
                          <td style={{ textAlign: "right" }}>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                              {loginRoster && (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  {loginRoster.status !== "cancelled" ? (
                                    <button
                                      type="button"
                                      onClick={() => handleCancelRoster(loginRoster)}
                                      style={{
                                        background: "rgba(239, 68, 68, 0.08)",
                                        color: "#ef4444",
                                        border: "1px solid rgba(239, 68, 68, 0.2)",
                                        borderRadius: 4,
                                        padding: "2px 7px",
                                        fontSize: 10.5,
                                        fontWeight: 650,
                                        cursor: "pointer",
                                      }}
                                      title="Cancel morning pickup schedule"
                                    >
                                      ✕ Cancel IN
                                    </button>
                                  ) : (
                                    <span className="muted" style={{ fontSize: 10.5 }}>IN Cancelled</span>
                                  )}
                                </div>
                              )}
                              {logoutRoster && (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  {logoutRoster.status !== "cancelled" ? (
                                    <button
                                      type="button"
                                      onClick={() => handleCancelRoster(logoutRoster)}
                                      style={{
                                        background: "rgba(239, 68, 68, 0.08)",
                                        color: "#ef4444",
                                        border: "1px solid rgba(239, 68, 68, 0.2)",
                                        borderRadius: 4,
                                        padding: "2px 7px",
                                        fontSize: 10.5,
                                        fontWeight: 650,
                                        cursor: "pointer",
                                      }}
                                      title="Cancel evening drop schedule"
                                    >
                                      ✕ Cancel OUT
                                    </button>
                                  ) : (
                                    <span className="muted" style={{ fontSize: 10.5 }}>OUT Cancelled</span>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      </React.Fragment>
                    );
                          })}
                          {padBottom > 0 && (
                            <tr aria-hidden="true"><td colSpan={7} style={{ height: padBottom, padding: 0, border: 0 }} /></tr>
                          )}
                        </>
                      );
                    })()}
                  </tbody>
                </table>
              </div>
            ) : (
              /* SMART CARDS VIEW */
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: 14 }}>
                {(() => {
                  const shiftMap = {};
                  paginatedList.forEach((row) => {
                    (row.rosters || []).forEach((r) => {
                      const rDate = r.ride_date || row.ride_date;
                      const sKey = (selectedDateTab === "all" ? (rDate + "___") : "") + (r.shift_id || "unassigned");
                      if (!shiftMap[sKey]) {
                        const sObj = r.etms_shift || shiftList.find((s) => s.id === r.shift_id) || null;
                        shiftMap[sKey] = { date: rDate, shift: sObj, rides: [] };
                      }
                      shiftMap[sKey].rides.push(r);
                    });
                  });

                  return Object.values(shiftMap).map((sg, idx) => {
                    const s = sg.shift || {};
                    const rides = sg.rides;
                    const rDate = sg.date;
                    const isNight = !!s.is_night;
                    const dateFormatted = rDate
                      ? new Date(rDate).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" })
                      : "";
                    const plannedInWave = rides.filter((r) => r.status === "planned").length;

                    // Group rides in this shift wave by unique passenger (employee)
                    const passengerMap = {};
                    rides.forEach((r) => {
                      const empId = r.employee_id || r.etms_employee?.id;
                      if (!passengerMap[empId]) {
                        passengerMap[empId] = {
                          employee: r.etms_employee,
                          pickupPoint: r.pickup_point || r.etms_employee?.pickup_point || r.etms_employee?.home_address || "-",
                          legs: {},
                        };
                      }
                      passengerMap[empId].legs[r.direction] = r;
                    });

                    const passengers = Object.entries(passengerMap);

                    return (
                      <div key={rDate ? `${rDate}_${s.id || idx}` : (s.id || idx)} style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: 14 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                          <div style={{ fontWeight: 750, fontSize: 13, color: "var(--text-1)", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            {isNight ? <SvgMoon size={14} color="#7c3aed" /> : <SvgSun size={14} color="#d97706" />}
                            {dateFormatted && (
                              <span style={{ color: "var(--brand)", background: "var(--surface-2)", border: "1px solid var(--line)", padding: "1px 6px", borderRadius: 4, fontSize: 11, fontWeight: 750 }}>
                                {dateFormatted}
                              </span>
                            )}
                            <span>{s.name || s.code || `Shift Wave`}</span>
                            <span style={{ fontSize: 11, fontWeight: 500, color: "var(--text-3)" }}>({s.code})</span>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{ fontSize: 10.5, fontWeight: 750, padding: "2px 8px", borderRadius: 4, background: "var(--surface-2)", color: "var(--text-2)", border: "1px solid var(--line)" }}>
                              {passengers.length} Passengers
                            </span>
                            <span style={{ fontSize: 10.5, fontWeight: 650, padding: "2px 7px", borderRadius: 4, background: "rgba(2, 132, 199, 0.08)", color: "#0284c7" }}>
                              {rides.length} Commutes
                            </span>
                          </div>
                        </div>

                        <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 420, overflowY: "auto" }}>
                          {passengers.map(([empId, p]) => {
                            const emp = p.employee || {};
                            const isFemale = emp.gender === "F";
                            const loginLeg = p.legs.login;
                            const logoutLeg = p.legs.logout;

                            return (
                              <div
                                key={empId}
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  padding: "8px 12px",
                                  background: "var(--surface-2)",
                                  borderRadius: 7,
                                  fontSize: 12,
                                  border: "1px solid var(--line)",
                                  gap: 12,
                                  flexWrap: "wrap",
                                }}
                              >
                                {/* Left: Passenger Info */}
                                <div style={{ minWidth: 0, flex: "1 1 180px" }}>
                                  <div style={{ fontWeight: 750, display: "flex", alignItems: "center", gap: 6 }}>
                                    <span style={{ color: "var(--text-1)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                      {emp.name || `Passenger #${empId}`}
                                    </span>
                                    <code
                                      style={{
                                        fontSize: 10,
                                        background: "var(--surface)",
                                        border: "1px solid var(--line)",
                                        padding: "1px 5px",
                                        borderRadius: 3,
                                        fontWeight: 700,
                                        fontFamily: "monospace",
                                        flexShrink: 0,
                                      }}
                                    >
                                      {emp.emp_code || empId}
                                    </code>
                                    {isFemale && <EscortPill label="ESCORT" />}
                                  </div>
                                  <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "flex", alignItems: "center", gap: 4 }}>
                                    <SvgPin size={10} color="var(--text-3)" />
                                    <span>{p.pickupPoint}</span>
                                  </div>
                                </div>

                                {/* Right: Side-by-Side Commute Leg Pills */}
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0, flexWrap: "wrap" }}>
                                  {/* Pickup (IN) Pill */}
                                  {loginLeg ? (
                                    <div
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 5,
                                        background: "rgba(2, 132, 199, 0.08)",
                                        border: "1px solid rgba(2, 132, 199, 0.25)",
                                        color: "#0284c7",
                                        padding: "4px 8px",
                                        borderRadius: 5,
                                        fontSize: 11,
                                        fontWeight: 700,
                                        fontFamily: "monospace",
                                      }}
                                    >
                                      <span>IN: {fmt12h(s.login_time)}</span>
                                      <span
                                        style={{
                                          fontSize: 9.5,
                                          fontWeight: 800,
                                          textTransform: "uppercase",
                                          background: loginLeg.status === "booked" ? "rgba(2, 132, 199, 0.18)" : "rgba(245, 158, 11, 0.18)",
                                          padding: "1px 5px",
                                          borderRadius: 3,
                                        }}
                                      >
                                        {loginLeg.status}
                                      </span>
                                      {loginLeg.status !== "cancelled" && (
                                        <button
                                          type="button"
                                          onClick={() => handleCancelRoster(loginLeg)}
                                          title="Cancel Morning Pickup Leg"
                                          style={{
                                            border: "none",
                                            background: "none",
                                            cursor: "pointer",
                                            color: "#ef4444",
                                            fontSize: 12,
                                            fontWeight: 800,
                                            padding: "0 2px",
                                            lineHeight: 1,
                                          }}
                                        >
                                          ✕
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <span style={{ fontSize: 10.5, color: "var(--text-4)", fontStyle: "italic", padding: "4px 6px" }}>
                                      No Pickup
                                    </span>
                                  )}

                                  {/* Drop (OUT) Pill */}
                                  {logoutLeg ? (
                                    <div
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 5,
                                        background: "rgba(16, 185, 129, 0.08)",
                                        border: "1px solid rgba(16, 185, 129, 0.25)",
                                        color: "#059669",
                                        padding: "4px 8px",
                                        borderRadius: 5,
                                        fontSize: 11,
                                        fontWeight: 700,
                                        fontFamily: "monospace",
                                      }}
                                    >
                                      <span>OUT: {fmt12h(s.logout_time || s.login_time)}</span>
                                      <span
                                        style={{
                                          fontSize: 9.5,
                                          fontWeight: 800,
                                          textTransform: "uppercase",
                                          background: logoutLeg.status === "booked" ? "rgba(16, 185, 129, 0.18)" : "rgba(245, 158, 11, 0.18)",
                                          padding: "1px 5px",
                                          borderRadius: 3,
                                        }}
                                      >
                                        {logoutLeg.status}
                                      </span>
                                      {logoutLeg.status !== "cancelled" && (
                                        <button
                                          type="button"
                                          onClick={() => handleCancelRoster(logoutLeg)}
                                          title="Cancel Evening Drop Leg"
                                          style={{
                                            border: "none",
                                            background: "none",
                                            cursor: "pointer",
                                            color: "#ef4444",
                                            fontSize: 12,
                                            fontWeight: 800,
                                            padding: "0 2px",
                                            lineHeight: 1,
                                          }}
                                        >
                                          ✕
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <span style={{ fontSize: 10.5, color: "var(--text-4)", fontStyle: "italic", padding: "4px 6px" }}>
                                      No Drop
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div
                          style={{
                            marginTop: 10,
                            paddingTop: 8,
                            borderTop: "1px solid var(--line)",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: 10.5, color: plannedInWave > 0 ? "#0284c7" : "var(--text-3)", fontWeight: plannedInWave > 0 ? 650 : 400 }}>
                            {plannedInWave > 0 ? `${plannedInWave} in Draft` : `All ${rides.length} rides locked`}
                          </span>
                          {plannedInWave > 0 ? (
                            <button
                              type="button"
                              onClick={() => publishRosterScope(rDate || "all", s.id || "all")}
                              disabled={publishing}
                              style={{
                                background: "#0284c7",
                                color: "#ffffff",
                                border: "none",
                                borderRadius: 4,
                                padding: "4px 10px",
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: "pointer",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 4,
                              }}
                            >
                              <SvgCheck size={11} color="#ffffff" />
                              <span>Publish ({plannedInWave})</span>
                            </button>
                          ) : (
                            <Link
                              to={`/w/corporate_live/route-planning?date=${rDate || from}&shift_id=${s.id || ""}`}
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                color: "#059669",
                                textDecoration: "none",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 4,
                              }}
                            >
                              <SvgBolt size={11} color="#059669" />
                              <span>Plan Routes (AI) →</span>
                            </Link>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            )}

            {/* Smart Pagination Controls */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 12,
                marginTop: 14,
                padding: "10px 14px",
                background: "var(--surface)",
                border: "1px solid var(--line)",
                borderRadius: 8,
                fontSize: 12,
                color: "var(--text-2)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span>Rows per page:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="etms-select"
                  style={{ padding: "3px 8px", fontSize: 11, height: 28 }}
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
                <span style={{ color: "var(--text-3)", marginLeft: 6 }}>
                  Showing {totalFilteredCount === 0 ? 0 : (page - 1) * pageSize + 1}–{Math.min(page * pageSize, totalFilteredCount)} of {totalFilteredCount} rides
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  className="btn small"
                  disabled={page <= 1}
                  onClick={() => setPage(1)}
                  style={{ padding: "3px 8px", fontSize: 11 }}
                >
                  « First
                </button>
                <button
                  type="button"
                  className="btn small"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  style={{ padding: "3px 8px", fontSize: 11 }}
                >
                  ‹ Prev
                </button>
                <span style={{ fontWeight: 700, padding: "0 6px", fontSize: 11.5 }}>
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  className="btn small"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  style={{ padding: "3px 8px", fontSize: 11 }}
                >
                  Next ›
                </button>
                <button
                  type="button"
                  className="btn small"
                  disabled={page >= totalPages}
                  onClick={() => setPage(totalPages)}
                  style={{ padding: "3px 8px", fontSize: 11 }}
                >
                  Last »
                </button>
              </div>
            </div>
          </div>
        )
      )}

      {/* ===================== MODALS ===================== */}
      {/* 0. Add Office Campus (Site) Modal */}
      {siteOpen && (
        <AddSiteModal
          customerId={cust.customerId}
          onClose={() => setSiteOpen(false)}
          onDone={() => {
            setSiteOpen(false);
            sites.reload();
          }}
          setErr={setErr}
        />
      )}

      {/* 1. Add Shift Modal */}
      {shiftOpen && (
        <AddShift
          customerId={cust.customerId}
          siteId={siteId}
          sites={sitesList}
          onClose={() => setShiftOpen(false)}
          onDone={() => {
            setShiftOpen(false);
            shifts.reload();
          }}
          setErr={setErr}
        />
      )}

      {/* 1b. Edit Shift Modal */}
      {editShiftTarget && (
        <EditShiftModal
          shift={editShiftTarget}
          customerId={cust.customerId}
          siteId={siteId}
          sites={sitesList}
          onClose={() => setEditShiftTarget(null)}
          onDone={() => {
            setEditShiftTarget(null);
            shifts.reload();
          }}
          setErr={setErr}
        />
      )}

      {/* 2. Generate Weekly Roster Modal */}
      {genOpen && (
        <GenerateRoster
          customerId={cust.customerId}
          siteId={siteId}
          shifts={shiftList}
          initialShiftId={genInitialShiftId}
          onClose={() => {
            setGenOpen(false);
            setGenInitialShiftId(null);
          }}
          onDone={() => {
            setGenOpen(false);
            setGenInitialShiftId(null);
            roster.reload();
          }}
          setErr={setErr}
        />
      )}

      {/* 3. Ad-Hoc Commute Booking Modal */}
      {adhocOpen && (
        <AdhocBookingModal
          customerId={cust.customerId}
          siteId={siteId}
          shifts={shiftList}
          onClose={() => setAdhocOpen(false)}
          onDone={() => {
            setAdhocOpen(false);
            roster.reload();
          }}
          setErr={setErr}
        />
      )}

      {/* 4. Leave Application Modal */}
      {leaveOpen && (
        <LeaveModal
          customerId={cust.customerId}
          onClose={() => setLeaveOpen(false)}
          onDone={() => {
            setLeaveOpen(false);
            leavesQ.reload();
          }}
          setErr={setErr}
        />
      )}

      {/* 5. Supervisor Cut-off Override Modal */}
      {overrideTarget && (
        <SupervisorOverrideModal
          rosterItem={overrideTarget}
          onClose={() => setOverrideTarget(null)}
          onConfirm={() => handleCancelRoster(overrideTarget, true)}
        />
      )}
    </>
  );
}

// ============================================================================
// ADD SITE MODAL
// ============================================================================
function AddSiteModal({ customerId, onClose, onDone, setErr }) {
  const [f, setF] = useState({
    name: "",
    code: "",
    address: "",
    geofence_radius_m: 200,
    timezone: "Asia/Kolkata",
  });
  const [busy, setBusy] = useState(false);

  const up = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    if (!f.name.trim()) {
      alert("Campus name is required (e.g. Zeniapex - HQ)");
      return;
    }
    setBusy(true);
    try {
      await api("/etms/sites", {
        method: "POST",
        body: { customer_id: customerId, ...f },
      });
      onDone();
    } catch (e) {
      alert("Save failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Add Office Campus (Site)"
      onClose={onClose}
      actions={
        <button className="btn" style={{ background: "var(--brand)", color: "#fff", fontWeight: 700 }} onClick={save} disabled={busy}>
          {busy ? "Saving Campus…" : "Save Office Campus"}
        </button>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div className="field-block" style={{ gridColumn: "span 2" }}>
          <label>Campus Name *</label>
          <input className="etms-input" value={f.name} onChange={up("name")} placeholder="e.g. Zeniapex - Capitol Icon Campus or HQ" />
        </div>
        <div className="field-block">
          <label>Campus Code</label>
          <input className="etms-input" value={f.code} onChange={up("code")} placeholder="e.g. SITE-01" />
        </div>
        <div className="field-block">
          <label>Geofence Radius (meters)</label>
          <input className="etms-input" type="number" value={f.geofence_radius_m} onChange={up("geofence_radius_m")} placeholder="200" />
        </div>
        <div className="field-block" style={{ gridColumn: "span 2" }}>
          <label>Office Address (Auto-Geocoded for drop-offs & route hub)</label>
          <textarea className="etms-input" rows={2} value={f.address} onChange={up("address")} placeholder="e.g. Capitol Icon, Sargasan Cross Roads, Gandhinagar, Gujarat" />
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================
// ADD SHIFT MODAL
// ============================================================================
function AddShift({ customerId, siteId, sites = [], onClose, onDone, setErr }) {
  const [f, setF] = useState({
    code: "",
    name: "",
    site_id: siteId || sites[0]?.id || "",
    direction: "both",
    login_time: "09:00",
    logout_time: "18:00",
    is_night: false,
    rule_pack: "KA",
  });

  const up = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    const targetSiteId = f.site_id || siteId;
    if (!targetSiteId) {
      alert("Office Campus (Site) is required. Please add a campus first.");
      return;
    }
    if (!f.code.trim()) {
      alert("Shift code is required (e.g. MOR-0700)");
      return;
    }
    try {
      await api("/etms/shifts", {
        method: "POST",
        body: { customer_id: customerId, ...f, site_id: targetSiteId },
      });
      onDone();
    } catch (e) {
      alert("Save failed: " + e.message);
    }
  };

  return (
    <Modal
      title="Create New Shift Master"
      onClose={onClose}
      actions={
        <button className="btn" style={{ background: "var(--indigo, var(--brand))", color: "var(--surface)", fontWeight: 700 }} onClick={save}>
          Save Shift Master
        </button>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        {sites.length > 1 && (
          <div className="field-block" style={{ gridColumn: "span 2" }}>
            <label>Office Campus (Site) *</label>
            <select className="etms-select" value={f.site_id || siteId} onChange={up("site_id")}>
              {sites.map((st) => (
                <option key={st.id} value={st.id}>{st.name} ({st.code || `SITE-${st.id}`})</option>
              ))}
            </select>
          </div>
        )}

        <div className="field-block">
          <label>Shift Code *</label>
          <input className="etms-input" value={f.code} onChange={up("code")} placeholder="e.g. GEN-0900 or NIGHT-2200" />
        </div>

        <div className="field-block">
          <label>Shift Description / Name</label>
          <input className="etms-input" value={f.name} onChange={up("name")} placeholder="e.g. General Day Shift" />
        </div>

        <div className="field-block">
          <label>Login Time (Arrival at Hub)</label>
          <input className="etms-input" type="time" value={f.login_time} onChange={up("login_time")} />
        </div>

        <div className="field-block">
          <label>Logout Time (Departure from Hub)</label>
          <input className="etms-input" type="time" value={f.logout_time} onChange={up("logout_time")} />
        </div>

        <div className="field-block">
          <label>Direction</label>
          <select className="etms-select" value={f.direction} onChange={up("direction")}>
            <option value="both">Both (Login &amp; Logout)</option>
            <option value="login">Login Only (Pick-up)</option>
            <option value="logout">Logout Only (Drop-off)</option>
          </select>
        </div>

        <div className="field-block">
          <label>Compliance Rule Pack</label>
          <select className="etms-select" value={f.rule_pack} onChange={up("rule_pack")}>
            <option value="KA">Karnataka (KA) · 20:00 - 06:00 Escort</option>
            <option value="TG">Telangana (TG) · Standard Escort</option>
            <option value="MH">Maharashtra (MH) · Women Safety Act</option>
            <option value="DL">Delhi NCR (DL) · Night Mandate</option>
          </select>
        </div>
      </div>

      <div style={{ marginTop: 12, padding: 12, background: "var(--warn-50, rgba(217, 122, 6, 0.08))", borderRadius: 6, border: "1px solid var(--warn-50, rgba(217, 122, 6, 0.15))" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", fontWeight: 600, color: "var(--warn)" }}>
          <input type="checkbox" className="etms-checkbox" checked={f.is_night} onChange={(e) => setF({ ...f, is_night: e.target.checked })} />
          <span>Night Shift (Mandatory Women-Safety First/Last Guard Escort Rules Apply)</span>
        </label>
      </div>
    </Modal>
  );
}

// ============================================================================
// EDIT SHIFT MODAL
// ============================================================================
function EditShiftModal({ shift, customerId, siteId, sites = [], onClose, onDone, setErr }) {
  const [f, setF] = useState({
    code: shift.code || "",
    name: shift.name || "",
    direction: shift.direction || "both",
    login_time: shift.login_time?.slice(0, 5) || "09:00",
    logout_time: shift.logout_time?.slice(0, 5) || "18:00",
    is_night: !!shift.is_night,
    rule_pack: shift.rule_pack || "KA",
  });
  const [busy, setBusy] = useState(false);

  const up = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  const save = async () => {
    setBusy(true);
    try {
      await api(`/etms/shifts/${shift.id}`, {
        method: "PATCH",
        body: {
          name: f.name,
          direction: f.direction,
          login_time: f.login_time,
          logout_time: f.logout_time,
          is_night: f.is_night ? 1 : 0,
          rule_pack: f.rule_pack,
        },
      });
      onDone();
    } catch (e) {
      alert("Update failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Edit Shift: ${shift.code}`}
      onClose={onClose}
      actions={
        <button
          className="btn"
          style={{ background: "var(--brand)", color: "#fff", fontWeight: 700 }}
          onClick={save}
          disabled={busy}
        >
          {busy ? "Saving…" : "Save Shift Changes"}
        </button>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div className="field-block">
          <label>Shift Code</label>
          <input className="etms-input" value={f.code} disabled style={{ opacity: 0.7 }} />
        </div>

        <div className="field-block">
          <label>Shift Description / Name</label>
          <input className="etms-input" value={f.name} onChange={up("name")} placeholder="e.g. Morning Shift" />
        </div>

        <div className="field-block">
          <label>Login Time (Arrival at Hub)</label>
          <input className="etms-input" type="time" value={f.login_time} onChange={up("login_time")} />
        </div>

        <div className="field-block">
          <label>Logout Time (Departure from Hub)</label>
          <input className="etms-input" type="time" value={f.logout_time} onChange={up("logout_time")} />
        </div>

        <div className="field-block">
          <label>Commute Direction</label>
          <select className="etms-select" value={f.direction} onChange={up("direction")}>
            <option value="both">Both (Login &amp; Logout)</option>
            <option value="login">Login Only (Pick-up)</option>
            <option value="logout">Logout Only (Drop-off)</option>
          </select>
        </div>

        <div className="field-block">
          <label>Compliance Rule Pack</label>
          <select className="etms-select" value={f.rule_pack} onChange={up("rule_pack")}>
            <option value="KA">Karnataka (KA) · 20:00 - 06:00 Escort</option>
            <option value="TG">Telangana (TG) · Standard Escort</option>
            <option value="MH">Maharashtra (MH) · Women Safety Act</option>
            <option value="DL">Delhi NCR (DL) · Night Mandate</option>
          </select>
        </div>
      </div>

      <div style={{ marginTop: 12, padding: 12, background: "var(--warn-50, rgba(217, 122, 6, 0.08))", borderRadius: 6, border: "1px solid var(--warn-50, rgba(217, 122, 6, 0.15))" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", fontWeight: 600, color: "var(--warn)" }}>
          <input type="checkbox" className="etms-checkbox" checked={f.is_night} onChange={up("is_night")} />
          <span>Night Shift (Mandatory Women-Safety First/Last Guard Escort Rules Apply)</span>
        </label>
      </div>
    </Modal>
  );
}

// ============================================================================
// GENERATE WEEKLY ROSTER MODAL
// ============================================================================
function GenerateRoster({ customerId, siteId, shifts, initialShiftId = null, onClose, onDone, setErr }) {
  const getNextMonFri = () => {
    const d = new Date();
    const day = d.getDay();
    const daysUntilNextMon = (8 - day) % 7 || 7;
    const nextMon = new Date(d);
    nextMon.setDate(d.getDate() + daysUntilNextMon);
    const nextFri = new Date(nextMon);
    nextFri.setDate(nextMon.getDate() + 4);
    return { from: nextMon.toISOString().slice(0, 10), to: nextFri.toISOString().slice(0, 10) };
  };

  const getThisMonFri = () => {
    const d = new Date();
    const day = d.getDay();
    const diffToMon = day === 0 ? -6 : 1 - day;
    const thisMon = new Date(d);
    thisMon.setDate(d.getDate() + diffToMon);
    const thisFri = new Date(thisMon);
    thisFri.setDate(thisMon.getDate() + 4);
    return { from: thisMon.toISOString().slice(0, 10), to: thisFri.toISOString().slice(0, 10) };
  };

  const [f, setF] = useState({
    shift_id: initialShiftId || shifts[0]?.id || "",
    direction: "both",
    from: today(),
    to: plusDays(today(), 4),
  });
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [activeEmpCount, setActiveEmpCount] = useState(null);

  useEffect(() => {
    let cancel = false;
    api(`/etms/employees?customer_id=${customerId}&limit=1000`)
      .then((data) => {
        if (!cancel && data?.employees) {
          setActiveEmpCount(data.employees.length);
        }
      })
      .catch(() => {});
    return () => {
      cancel = true;
    };
  }, [customerId]);

  const selectedShift = shifts.find((s) => String(s.id) === String(f.shift_id)) || shifts[0];

  const applyPreset = (preset) => {
    if (preset === "next_week") {
      const dates = getNextMonFri();
      setF((prev) => ({ ...prev, from: dates.from, to: dates.to }));
    } else if (preset === "this_week") {
      const dates = getThisMonFri();
      setF((prev) => ({ ...prev, from: dates.from, to: dates.to }));
    } else if (preset === "next_7") {
      setF((prev) => ({ ...prev, from: today(), to: plusDays(today(), 6) }));
    } else if (preset === "next_14") {
      setF((prev) => ({ ...prev, from: today(), to: plusDays(today(), 13) }));
    }
  };

  const run = async () => {
    setBusy(true);
    try {
      const emps = await api(`/etms/employees?customer_id=${customerId}&limit=1000`);
      const employee_ids = (emps.employees || []).map((e) => e.id);
      if (employee_ids.length === 0) {
        alert("No active employees found for this client. Please import employees from Employee Master first!");
        setBusy(false);
        return;
      }
      const basePayload = {
        customer_id: customerId,
        site_id: siteId,
        shift_id: Number(f.shift_id),
        from: f.from,
        to: f.to,
        employee_ids,
        weekdays: [1, 2, 3, 4, 5], // Mon to Fri
      };

      if (f.direction === "both") {
        const r1 = await api("/etms/roster/generate", {
          method: "POST",
          body: { ...basePayload, direction: "login" },
        });
        const r2 = await api("/etms/roster/generate", {
          method: "POST",
          body: { ...basePayload, direction: "logout" },
        });
        setRes({
          created: (r1.created || 0) + (r2.created || 0),
          suppressed: (r1.suppressed || 0) + (r2.suppressed || 0),
          conflicts: (r1.conflicts || 0) + (r2.conflicts || 0),
          existing: (r1.existing || 0) + (r2.existing || 0),
        });
      } else {
        const r = await api("/etms/roster/generate", {
          method: "POST",
          body: { ...basePayload, direction: f.direction },
        });
        setRes(r);
      }
    } catch (e) {
      alert("Generation failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Generate Weekly Roster (Mon–Fri)"
      onClose={onClose}
      maxWidth={820}
      actions={
        res ? (
          <button className="btn" style={{ background: "#0f172a", color: "#fff" }} onClick={onDone}>
            Done &amp; View Schedule
          </button>
        ) : (
          <button className="btn" style={{ background: "#0f172a", color: "#fff", fontWeight: 700, padding: "8px 20px" }} onClick={run} disabled={busy}>
            {busy ? "Generating…" : "Generate Weekly Roster"}
          </button>
        )
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* 1. Smart 1-Click Preset Shortcuts */}
        <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px" }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <SvgBolt size={12} color="#0284c7" /> Date Range Presets
            </span>
            <span style={{ fontSize: 10, color: "var(--ok)", fontWeight: 700 }}>Auto-skips Saturday &amp; Sunday</span>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn tiny"
              style={{ borderRadius: 6, fontWeight: 700, padding: "5px 12px", background: "var(--surface)", border: "1px solid var(--line)" }}
              onClick={() => applyPreset("next_week")}
            >
              Next Week (Mon–Fri)
            </button>
            <button
              type="button"
              className="btn tiny"
              style={{ borderRadius: 6, fontWeight: 700, padding: "5px 12px", background: "var(--surface)", border: "1px solid var(--line)" }}
              onClick={() => applyPreset("this_week")}
            >
              Current Week (Mon–Fri)
            </button>
            <button
              type="button"
              className="btn tiny"
              style={{ borderRadius: 6, fontWeight: 700, padding: "5px 12px", background: "var(--surface)", border: "1px solid var(--line)" }}
              onClick={() => applyPreset("next_7")}
            >
              Next 7 Days
            </button>
            <button
              type="button"
              className="btn tiny"
              style={{ borderRadius: 6, fontWeight: 700, padding: "5px 12px", background: "var(--surface)", border: "1px solid var(--line)" }}
              onClick={() => applyPreset("next_14")}
            >
              Next 14 Days
            </button>
          </div>
        </div>

        {/* 2. Visual Shift Selector Cards (Everything visible at a single glance) */}
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>
            <SvgClock size={12} /> Select Shift (Click any card to select):
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 8 }}>
            {shifts.map((s) => {
              const isSel = String(s.id) === String(f.shift_id);
              return (
                <div
                  key={s.id}
                  onClick={() => setF((prev) => ({ ...prev, shift_id: s.id }))}
                  style={{
                    border: isSel ? "2px solid #0f172a" : "1px solid var(--line)",
                    background: isSel ? "var(--surface-2)" : "var(--surface)",
                    borderRadius: 8,
                    padding: "10px 12px",
                    cursor: "pointer",
                    boxShadow: isSel ? "0 2px 8px rgba(15,23,42,0.08)" : "none",
                    transition: "all 0.15s ease",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: 800, fontSize: 12, color: "var(--text-1)", display: "inline-flex", alignItems: "center", gap: 5 }}>
                      {s.is_night ? <SvgMoon size={11} color="#6366f1" /> : <SvgSun size={11} color="#d97706" />} {s.code}
                    </span>
                    {isSel && (
                      <span style={{ background: "#0f172a", color: "#fff", fontSize: 9, fontWeight: 800, padding: "1px 6px", borderRadius: 4 }}>
                        SELECTED
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 2, fontWeight: 500 }}>
                    {s.name || "Shift"}
                  </div>
                  <div style={{ display: "flex", gap: 6, marginTop: 6, fontSize: 10, fontWeight: 700, flexWrap: "wrap", fontFamily: "var(--font-mono, monospace)" }}>
                    <span style={{ color: "#065f46", background: "#d1fae5", border: "1px solid #a7f3d0", padding: "1px 6px", borderRadius: 4 }}>
                      IN {fmt12h(s.login_time)}
                    </span>
                    <span style={{ color: "#0f172a", background: "var(--surface-2)", border: "1px solid var(--line)", padding: "1px 6px", borderRadius: 4 }}>
                      OUT {s.direction === "logout" ? fmt12h(s.login_time || s.logout_time) : fmt12h(s.logout_time)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Shift Dropdown & Direction */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 14 }}>
          <div className="field-block" style={{ minWidth: 0 }}>
            <label>Shift Dropdown</label>
            <select
              className="etms-select"
              value={f.shift_id}
              onChange={(e) => setF({ ...f, shift_id: e.target.value })}
              style={{ width: "100%", maxWidth: "100%", minWidth: 0, textOverflow: "ellipsis", boxSizing: "border-box" }}
            >
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {formatShiftTimeLabel(s)}
                </option>
              ))}
            </select>
          </div>

          <div className="field-block" style={{ minWidth: 0 }}>
            <label>Direction Mode *</label>
            <select
              className="etms-select"
              value={f.direction}
              onChange={(e) => setF({ ...f, direction: e.target.value })}
              style={{ width: "100%", maxWidth: "100%", minWidth: 0, textOverflow: "ellipsis", boxSizing: "border-box" }}
            >
              <option value="both">Both (Morning Pick-up + Evening Drop)</option>
              <option value="login">Login Only (Pick-up from Home)</option>
              <option value="logout">Logout Only (Drop-off from Campus)</option>
            </select>
          </div>
        </div>

        {/* 4. Date Range Inputs */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14 }}>
          <div className="field-block" style={{ minWidth: 0 }}>
            <label>Start Date</label>
            <input className="etms-input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} type="date" style={{ width: "100%", boxSizing: "border-box" }} />
          </div>

          <div className="field-block" style={{ minWidth: 0 }}>
            <label>End Date</label>
            <input className="etms-input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} type="date" style={{ width: "100%", boxSizing: "border-box" }} />
          </div>
        </div>

        {/* 5. Smart Pre-Flight Calculation Box */}
        {selectedShift && (
          <div
            style={{
              background: "var(--surface-2)",
              border: "1px solid var(--line)",
              borderRadius: 8,
              padding: "12px 16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: 11,
              flexWrap: "wrap",
              gap: 12,
              minWidth: 0,
              boxSizing: "border-box",
              overflow: "hidden",
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {selectedShift.is_night ? <SvgMoon size={14} color="#6366f1" /> : <SvgSun size={14} color="#d97706" />}
                <span style={{ fontWeight: 800, fontSize: 13, color: "var(--text-1)" }}>
                  {selectedShift.code} &bull; {selectedShift.name || "Shift"}
                </span>
                <span style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4, background: "var(--surface)", border: "1px solid var(--line)", color: "var(--text-1)", fontWeight: 700 }}>
                  {f.direction === "both" ? "Two-Way Commute" : f.direction === "login" ? "Login Pick-up Only" : "Logout Drop Only"}
                </span>
              </div>

              <div style={{ display: "flex", gap: 10, marginTop: 6, flexWrap: "wrap", alignItems: "center", fontFamily: "var(--font-mono, monospace)" }}>
                <span style={{ background: "#ecfdf5", border: "1px solid #a7f3d0", color: "#065f46", padding: "3px 8px", borderRadius: 5, fontWeight: 700 }}>
                  IN (Arrival / Pickup): {fmt12h(selectedShift.login_time)}
                </span>
                <span style={{ background: "var(--surface)", border: "1px solid var(--line)", color: "var(--text-1)", padding: "3px 8px", borderRadius: 5, fontWeight: 700 }}>
                  OUT (Departure / Drop): {selectedShift.direction === "logout" ? fmt12h(selectedShift.login_time || selectedShift.logout_time) : fmt12h(selectedShift.logout_time)}
                </span>
              </div>
            </div>

            {activeEmpCount != null && (
              <div style={{ textAlign: "right", borderLeft: "1px solid var(--line)", paddingLeft: 14 }}>
                <div style={{ fontWeight: 800, color: "var(--text-1)", fontSize: 15 }}>{activeEmpCount} Staff</div>
                <div style={{ color: "var(--text-3)", fontSize: 10 }}>Active Enrolled</div>
                <div style={{ color: "var(--ok)", fontSize: 10, fontWeight: 700, marginTop: 2, display: "inline-flex", alignItems: "center", gap: 3 }}>
                  <SvgShield size={10} color="var(--ok)" /> Leave Protection
                </div>
              </div>
            )}
          </div>
        )}

        {res && (
          <div style={{ background: "var(--ok-50, rgba(30, 142, 90, 0.08))", border: "1px solid var(--ok-50, rgba(30, 142, 90, 0.15))", borderRadius: 8, padding: 12 }}>
            <div style={{ fontWeight: 800, color: "#065f46", fontSize: 13, marginBottom: 4 }}>
              Weekly Roster Generated Successfully
            </div>
            <div style={{ fontSize: 12, color: "var(--ok)" }}>
              Created: <strong>{res.created}</strong> new schedules | Existing: <strong>{res.existing || 0}</strong> | Excluded on Leave: <strong>{res.suppressed || 0}</strong>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ============================================================================
// AD-HOC COMMUTE BOOKING MODAL
// ============================================================================
function AdhocBookingModal({ customerId, siteId, shifts, onClose, onDone, setErr }) {
  const [empQ, setEmpQ] = useState("");
  const [selectedEmp, setSelectedEmp] = useState(null);
  const [shiftId, setShiftId] = useState(shifts[0]?.id || "");
  const [rideDate, setRideDate] = useState(today());
  const [direction, setDirection] = useState("login");
  const [pickupPoint, setPickupPoint] = useState("");
  const [busy, setBusy] = useState(false);

  const empsAsync = useAsync(
    () => (customerId ? api(`/etms/employees?customer_id=${customerId}&limit=1000`) : Promise.resolve({ employees: [] })),
    [customerId]
  );
  const employeeList = empsAsync.data?.employees || [];

  const handleBook = async () => {
    if (!selectedEmp) {
      alert("Please select an employee.");
      return;
    }
    setBusy(true);
    try {
      await api("/etms/roster/adhoc", {
        method: "POST",
        body: {
          customer_id: customerId,
          site_id: siteId,
          employee_id: selectedEmp.id,
          shift_id: Number(shiftId),
          ride_date: rideDate,
          direction,
          pickup_point: pickupPoint || selectedEmp.home_address,
          status: "booked",
        },
      });
      onDone();
    } catch (e) {
      alert("Ad-hoc booking failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Book Ad-Hoc Commute"
      onClose={onClose}
      actions={
        <button className="btn" style={{ background: "#7e22ce", color: "var(--surface)", fontWeight: 700 }} onClick={handleBook} disabled={busy || !selectedEmp}>
          {busy ? "Booking…" : "Confirm Ad-Hoc Ride"}
        </button>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div className="field-block" style={{ gridColumn: "span 2" }}>
          <label>Select Passenger *</label>
          <select
            className="etms-select"
            value={selectedEmp?.id || ""}
            onChange={(e) => {
              const emp = employeeList.find((x) => x.id === Number(e.target.value));
              setSelectedEmp(emp || null);
              if (emp) setPickupPoint(emp.home_address || "");
            }}
          >
            <option value="">-- Choose Employee --</option>
            {employeeList.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} ({e.emp_code}) · {e.department || "No Dept"}
              </option>
            ))}
          </select>
        </div>

        <div className="field-block">
          <label>Date</label>
          <input type="date" className="etms-input" value={rideDate} onChange={(e) => setRideDate(e.target.value)} />
        </div>

        <div className="field-block">
          <label>Shift</label>
          <select className="etms-select" value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
            {shifts.map((s) => (
              <option key={s.id} value={s.id}>
                {formatShiftTimeLabel(s)}
              </option>
            ))}
          </select>
        </div>

        <div className="field-block">
          <label>Direction</label>
          <select className="etms-select" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="login">Login (Pick-up from Home)</option>
            <option value="logout">Logout (Drop-off from Campus)</option>
          </select>
        </div>

        <div className="field-block">
          <label>Custom Pickup / Drop Point</label>
          <input className="etms-input" value={pickupPoint} onChange={(e) => setPickupPoint(e.target.value)} placeholder="e.g. SG Highway, Bodakdev" />
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================
// LEAVE GRANT MODAL
// ============================================================================
function LeaveModal({ customerId, onClose, onDone, setErr }) {
  const [empId, setEmpId] = useState("");
  const [fromDate, setFromDate] = useState(today());
  const [toDate, setToDate] = useState(today());
  const [kind, setKind] = useState("annual_leave");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const emps = useAsync(
    () => (customerId ? api(`/etms/employees?customer_id=${customerId}&limit=1000`) : Promise.resolve({ employees: [] })),
    [customerId]
  );
  const employeeList = emps.data?.employees || [];

  const handleGrant = async () => {
    if (!empId) {
      alert("Please select an employee.");
      return;
    }
    setBusy(true);
    try {
      await api("/etms/leaves", {
        method: "POST",
        body: {
          customer_id: customerId,
          employee_id: Number(empId),
          from_date: fromDate,
          to_date: toDate,
          kind,
          reason,
        },
      });
      onDone();
    } catch (e) {
      alert("Leave grant failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Grant Employee Leave (Auto-Suppression)"
      onClose={onClose}
      actions={
        <button className="btn" style={{ background: "var(--text-1)", color: "var(--surface)", fontWeight: 700 }} onClick={handleGrant} disabled={busy || !empId}>
          {busy ? "Saving…" : "Save Leave"}
        </button>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div className="field-block" style={{ gridColumn: "span 2" }}>
          <label>Employee *</label>
          <select className="etms-select" value={empId} onChange={(e) => setEmpId(e.target.value)}>
            <option value="">-- Choose Employee --</option>
            {employeeList.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} ({e.emp_code}) · {e.department || ""}
              </option>
            ))}
          </select>
        </div>

        <div className="field-block">
          <label>From Date</label>
          <input type="date" className="etms-input" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </div>

        <div className="field-block">
          <label>To Date</label>
          <input type="date" className="etms-input" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>

        <div className="field-block">
          <label>Leave Type</label>
          <select className="etms-select" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="annual_leave">Annual / Casual Leave</option>
            <option value="sick_leave">Sick Leave</option>
            <option value="work_from_home">Work From Home (WFH)</option>
            <option value="non_travel">Non-Travel Request</option>
          </select>
        </div>

        <div className="field-block">
          <label>Reason / Note</label>
          <input className="etms-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Out of station" />
        </div>
      </div>
      <p className="sub" style={{ marginTop: 8 }}>
        During this date window, the employee will automatically be excluded from cab roster generation to prevent empty vehicle runs.
      </p>
    </Modal>
  );
}

// ============================================================================
// SUPERVISOR CUT-OFF OVERRIDE MODAL
// ============================================================================
function SupervisorOverrideModal({ rosterItem, onClose, onConfirm }) {
  const [reason, setReason] = useState("Medical emergency / Manager approval");

  return (
    <Modal
      title="2-Hour Pre-Shift Cut-Off Lock Active"
      onClose={onClose}
      actions={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn"
            style={{ background: "var(--bad)", color: "var(--surface)", fontWeight: 700 }}
            onClick={onConfirm}
          >
            Authorize Supervisor Override &amp; Cancel
          </button>
        </>
      }
    >
      <div style={{ background: "var(--bad-50, rgba(217, 54, 62, 0.08))", border: "1px solid var(--bad-50, rgba(217, 54, 62, 0.15))", borderRadius: 8, padding: 12, marginBottom: 14 }}>
        <div style={{ fontWeight: 800, color: "var(--bad)", fontSize: 13, marginBottom: 4 }}>
          Security Notice: Shift Starts in Less Than 2 Hours
        </div>
        <div style={{ fontSize: 12, color: "var(--bad)" }}>
          MoveInSync Policy: Normal cancellations are locked 120 minutes prior to shift start to prevent routing disruptions and cab re-allocation delays.
        </div>
      </div>

      <div className="field-block">
        <label>Supervisor Override Reason (Audited)</label>
        <input
          className="etms-input"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Employee informed illness, manager approved"
        />
      </div>
    </Modal>
  );
}