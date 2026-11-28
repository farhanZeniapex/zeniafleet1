import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import * as XLSX from "xlsx";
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
import EtmsSmartCalendar from "./EtmsSmartCalendar.jsx";
import { classifyShift, ShiftIcon, EtmsShiftDropdown } from "./components/shiftUtils.jsx";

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
  const navigate = useNavigate();
  const cust = useCustomer();
  const savedActiveDate = (() => {
    try {
      return localStorage.getItem("etms_active_date") || "2026-12-11";
    } catch (_) {
      return "2026-12-11";
    }
  })();
  const [from, setFromState] = useState(savedActiveDate);
  const [to, setToState] = useState(plusDays(savedActiveDate, 6));

  const setFrom = (newFrom) => {
    setFromState(newFrom);
    if (newFrom) {
      try { localStorage.setItem("etms_active_date", newFrom); } catch (_) {}
    }
  };
  const setTo = (newTo) => {
    setToState(newTo);
  };
  const [statusTab, setStatusTab] = useState("all"); // 'all' | 'planned' | 'booked' | 'adhoc' | 'leaves'
  const [directionFilter, setDirectionFilter] = useState("all"); // 'all' | 'login' | 'logout' | 'escort'
  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  const manageMenuRef = useRef(null);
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
      if (manageMenuRef.current && !manageMenuRef.current.contains(event.target)) {
        setManageMenuOpen(false);
      }
    }
    if (shiftDropdownOpen || manageMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [shiftDropdownOpen, manageMenuOpen]);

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

  // Shift Transfer & Passenger Allocation States
  const [selectedRowKeys, setSelectedRowKeys] = useState(new Set());
  const [bulkTargetShiftId, setBulkTargetShiftId] = useState("");
  const [transferringShift, setTransferringShift] = useState(false);
  const [addPassengerOpen, setAddPassengerOpen] = useState(false);
  const [addPassengerShiftId, setAddPassengerShiftId] = useState(null);
  const [addPassengerRideDate, setAddPassengerRideDate] = useState(null);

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

    // Filter by Direction Segment & Escort Safety
    if (directionFilter === "login") list = list.filter((r) => r.direction === "login");
    else if (directionFilter === "logout") list = list.filter((r) => r.direction === "logout");
    else if (directionFilter === "escort") list = list.filter((r) => r.etms_employee?.gender === "F" || r.requires_escort || r.etms_shift?.is_night);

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
  }, [rosterList, selectedShiftId, statusTab, searchQuery, directionFilter]);

  const directionCounts = useMemo(() => {
    let base = rosterList;
    if (selectedShiftId !== "all") {
      base = base.filter((r) => r.shift_id === Number(selectedShiftId));
    }
    const all = base.length;
    const login = base.filter(r => r.direction === "login").length;
    const logout = base.filter(r => r.direction === "logout").length;
    const escort = base.filter(r => r.etms_employee?.gender === "F" || r.requires_escort || r.etms_shift?.is_night).length;
    return { all, login, logout, escort };
  }, [rosterList, selectedShiftId]);

  const exportRosterToExcel = () => {
    try {
      const rows = (displayRosters || []).map((r) => ({
        "Emp Code": r.employee?.emp_code || r.employee_id,
        "Passenger Name": r.employee?.name || "-",
        "Department": r.employee?.department || "-",
        "Gender": r.employee?.gender || "-",
        "Date": r.ride_date,
        "Shift Code": r.shift?.code || "-",
        "Shift Name": r.shift?.name || "-",
        "Pickup Address": r.loginRoster?.pickup_point || r.employee?.pickup_point || "-",
        "Drop Address": r.logoutRoster?.drop_point || r.employee?.drop_point || "-",
        "Status": r.loginRoster?.status || r.logoutRoster?.status || "planned"
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Roster Demand");
      XLSX.writeFile(wb, `ZeniaFleet_Roster_${from || today()}.xlsx`);
      setSuccessMsg("Exported Roster Demand to Excel successfully.");
    } catch (err) {
      console.error("Excel export error:", err);
      setErr("Failed to export Excel file.");
    }
  };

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

  // Multi-select toggle helpers
  const toggleSelectRow = (key) => {
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedRowKeys((prev) => {
      const pageKeys = paginatedList.map((r) => r.key);
      const allSelected = pageKeys.length > 0 && pageKeys.every((k) => prev.has(k));
      const next = new Set(prev);
      if (allSelected) {
        pageKeys.forEach((k) => next.delete(k));
      } else {
        pageKeys.forEach((k) => next.add(k));
      }
      return next;
    });
  };

  // Quick single-employee shift change
  const handleSingleShiftChange = async (row, newShiftId) => {
    if (!newShiftId || String(newShiftId) === String(row.shift?.id)) return;
    const rosterIds = (row.rosters || [row.loginRoster, row.logoutRoster]).filter(Boolean).map((r) => r.id);
    if (!rosterIds.length) {
      alert("No active commute records found for this employee to transfer.");
      return;
    }
    try {
      await api("/etms/roster/transfer-shift", {
        method: "POST",
        body: { roster_ids: rosterIds, target_shift_id: Number(newShiftId) },
      });
      const targetShift = shiftList.find((s) => Number(s.id) === Number(newShiftId));
      setSuccessMsg(`✓ Shift updated to ${targetShift?.name || targetShift?.code || "new shift"} for ${row.employee?.name || "employee"}.`);
      setTimeout(() => setSuccessMsg(""), 5000);
      roster.reload();
    } catch (e) {
      alert("Failed to update shift: " + e.message);
    }
  };

  // Bulk shift transfer for all checked employees
  const handleBulkTransferShift = async () => {
    if (!bulkTargetShiftId) {
      alert("Please select a target shift from the dropdown.");
      return;
    }
    const selectedRows = displayRosters.filter((r) => selectedRowKeys.has(r.key));
    const rosterIds = [];
    selectedRows.forEach((row) => {
      (row.rosters || [row.loginRoster, row.logoutRoster]).filter(Boolean).forEach((r) => {
        rosterIds.push(r.id);
      });
    });

    if (!rosterIds.length) {
      alert("No active roster lines selected.");
      return;
    }

    setTransferringShift(true);
    try {
      const res = await api("/etms/roster/transfer-shift", {
        method: "POST",
        body: { roster_ids: rosterIds, target_shift_id: Number(bulkTargetShiftId) },
      });
      const targetShift = shiftList.find((s) => Number(s.id) === Number(bulkTargetShiftId));
      setSuccessMsg(`✓ Successfully transferred ${selectedRows.length} employees (${res.updated_rosters_count || rosterIds.length} commute legs) to ${targetShift?.name || targetShift?.code || "new shift"}!`);
      setTimeout(() => setSuccessMsg(""), 6000);
      setSelectedRowKeys(new Set());
      setBulkTargetShiftId("");
      roster.reload();
    } catch (e) {
      alert("Shift transfer failed: " + e.message);
    } finally {
      setTransferringShift(false);
    }
  };

  // Selection Analytics & Batch Operations Data
  const selectedRows = useMemo(() => {
    return displayRosters.filter((r) => selectedRowKeys.has(r.key));
  }, [displayRosters, selectedRowKeys]);

  const selectedStats = useMemo(() => {
    let draftCount = 0;
    let confirmedCount = 0;
    const rosterIds = [];
    const draftRosterIds = [];
    const empIds = [];

    selectedRows.forEach((row) => {
      if (row.employee_id) empIds.push(row.employee_id);
      const rowRosters = (row.rosters || [row.loginRoster, row.logoutRoster]).filter(Boolean);
      rowRosters.forEach((r) => {
        rosterIds.push(r.id);
        if (r.status === "planned") {
          draftCount++;
          draftRosterIds.push(r.id);
        } else if (r.status === "booked") {
          confirmedCount++;
        }
      });
    });

    return {
      staffCount: selectedRows.length,
      draftCount,
      confirmedCount,
      totalLegs: rosterIds.length,
      rosterIds,
      draftRosterIds,
      empIds,
      firstDate: selectedRows[0]?.ride_date,
      firstShiftId: selectedRows[0]?.shift?.id,
    };
  }, [selectedRows]);

  // Bulk Publish / Lock ONLY Selected Employees
  const handlePublishSelected = async () => {
    if (!siteId) return;
    if (!selectedStats.draftRosterIds.length) {
      alert("All selected employees are already confirmed/published! No pending draft rides.");
      return;
    }
    setPublishing(true);
    try {
      const res = await api("/etms/roster/publish", {
        method: "POST",
        body: {
          site_id: siteId,
          roster_ids: selectedStats.draftRosterIds,
        },
      });
      setSuccessMsg(`✓ Successfully published and locked ${res.published || selectedStats.draftRosterIds.length} rides for ${selectedStats.staffCount} selected employees! Now confirmed and ready for routing.`);
      setTimeout(() => setSuccessMsg(""), 6000);
      roster.reload();
      setSelectedRowKeys(new Set());
    } catch (e) {
      alert("Publish failed: " + e.message);
    } finally {
      setPublishing(false);
    }
  };

  // Route Planning for Selected Employees
  const handleRouteSelected = () => {
    if (!selectedStats.staffCount) return;
    const targetDate = selectedStats.firstDate || (selectedDateTab !== "all" ? selectedDateTab : "2026-12-11");
    const targetShiftId = selectedStats.firstShiftId || (selectedShiftId !== "all" ? selectedShiftId : "");
    const empIdsParam = selectedStats.empIds.join(",");

    try {
      localStorage.setItem("etms_active_date", targetDate);
      if (targetShiftId) localStorage.setItem("etms_active_shift", String(targetShiftId));
      localStorage.setItem("etms_route_planning_emp_filter", empIdsParam);
    } catch (_) {}

    navigate(`/w/corporate_live/route-planning?date=${targetDate}${targetShiftId ? `&shift_id=${targetShiftId}` : ""}&emp_ids=${empIdsParam}`);
  };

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

  // Add a missing commute leg (IN or OUT) for an employee
  const handleAddLeg = async (emp, s, rideDate, direction) => {
    try {
      const targetSiteId = siteId || emp?.site_id || s?.site_id || (sitesList[0]?.id);
      if (!targetSiteId) {
        alert("Please select a Campus site first.");
        return;
      }
      const sId = s?.id || shiftList[0]?.id;
      if (!sId) {
        alert("No valid shift found for this employee.");
        return;
      }
      await api("/etms/roster", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: targetSiteId,
          employee_id: emp.id,
          shift_id: sId,
          ride_date: rideDate,
          direction: direction,
        },
      });
      setSuccessMsg(`✓ Added ${direction.toUpperCase()} commute for ${emp.name || emp.emp_code} on ${rideDate}.`);
      setTimeout(() => setSuccessMsg(""), 4000);
      roster.reload();
    } catch (e) {
      alert("Failed to add commute: " + e.message);
    }
  };

  // Bulk enable both commute legs (IN & OUT) for all staff on this date
  const handleBulkEnableBothLegs = async (rideDate, dayRides) => {
    try {
      const targetSiteId = siteId || (sitesList[0]?.id);
      if (!targetSiteId) {
        alert("Please select a Campus site first.");
        return;
      }

      // Group rides by unique employee
      const empMap = new Map();
      dayRides.forEach((r) => {
        const empId = r.employee_id || r.etms_employee?.id;
        if (!empMap.has(empId)) {
          empMap.set(empId, { emp: r.etms_employee, shift: r.etms_shift, hasLogin: false, hasLogout: false });
        }
        const item = empMap.get(empId);
        if (r.direction === "login") item.hasLogin = true;
        if (r.direction === "logout") item.hasLogout = true;
      });

      let addedCount = 0;
      for (const [empId, data] of empMap.entries()) {
        const sId = data.shift?.id || shiftList[0]?.id;
        if (!sId) continue;
        if (!data.hasLogin) {
          await api("/etms/roster", {
            method: "POST",
            body: {
              customer_id: cust.customerId,
              site_id: targetSiteId,
              employee_id: empId,
              shift_id: sId,
              ride_date: rideDate,
              direction: "login",
            },
          }).catch(() => null);
          addedCount++;
        }
        if (!data.hasLogout) {
          await api("/etms/roster", {
            method: "POST",
            body: {
              customer_id: cust.customerId,
              site_id: targetSiteId,
              employee_id: empId,
              shift_id: sId,
              ride_date: rideDate,
              direction: "logout",
            },
          }).catch(() => null);
          addedCount++;
        }
      }

      setSuccessMsg(`✓ Successfully enabled ${addedCount} missing commute legs for ${rideDate}. Both IN & OUT active!`);
      setTimeout(() => setSuccessMsg(""), 5000);
      roster.reload();
    } catch (e) {
      alert("Bulk enable failed: " + e.message);
    }
  };

  // KPIs
  const totalRosters = rosterList.length;
  const bookedCount = rosterList.filter((r) => r.status === "booked" || r.status === "allocated").length;
  const plannedCount = rosterList.filter((r) => r.status === "planned").length;
  const adhocCount = rosterList.filter((r) => r.source === "adhoc").length;
  const rawCampus = sitesList.find((s) => s.id === siteId)?.name || "All Campuses";
  const currentCampusName = rawCampus.includes(" - ") ? rawCampus.split(" - ")[1].replace(/\(.*?\)/g, "").trim() : rawCampus.replace(/\(.*?\)/g, "").trim();

  // Shift counts map for Roster
  const countsByShiftId = useMemo(() => {
    const m = {};
    (rosterList || []).forEach((r) => {
      if (r.shift_id) m[r.shift_id] = (m[r.shift_id] || 0) + 1;
    });
    return m;
  }, [rosterList]);

  return (
    <>
      {/* 1. Ultra-Compact Linear Command Bar - Row 1 (Header, Scope & CTAs) */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          marginBottom: 10,
        }}
      >
        {/* Left: Title, Badge, Client & Campus Dropdowns */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: "var(--text-1)", letterSpacing: "-0.02em", whiteSpace: "nowrap" }}>
              Roster &amp; Shifts
            </h1>
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: 12,
                background: "var(--surface-2)",
                color: "var(--text-2)",
                border: "1px solid var(--line)",
                display: "inline-flex",
                alignItems: "center",
                whiteSpace: "nowrap",
              }}
              title="Passenger changes freeze automatically 2 hours prior to shift commencement"
            >
              2h Cut-off Lock Enforced
            </span>
          </div>

          <div style={{ width: 1, height: 22, background: "var(--line)", margin: "0 2px" }} />

          {/* Corporate Client Selector */}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase" }}>Client:</span>
            <select
              className="etms-select"
              value={cust.customerId || ""}
              onChange={(e) => cust.setCustomerId(Number(e.target.value))}
              style={{ height: 32, padding: "0 8px", fontSize: 12, fontWeight: 650, borderRadius: 6, minWidth: 150, maxWidth: 200 }}
            >
              {cust.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Campus Selector */}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase" }}>Campus:</span>
            <select
              className="etms-select"
              value={siteId || ""}
              onChange={(e) => setSelectedSiteId(Number(e.target.value))}
              disabled={!sitesList.length}
              style={{ height: 32, padding: "0 8px", fontSize: 12, fontWeight: 650, borderRadius: 6, minWidth: 150, maxWidth: 220 }}
            >
              {sitesList.length === 0 ? (
                <option value="">No Campus</option>
              ) : (
                sitesList.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} {st.code ? `(${st.code})` : ""}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => setSiteOpen(true)}
              className="btn small"
              style={{
                height: 32,
                padding: "0 10px",
                fontSize: 11.5,
                fontWeight: 650,
                borderRadius: 6,
                background: "var(--surface)",
                border: "1px solid var(--line)",
                color: "var(--brand, #0284c7)",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
              title="Register new office campus"
            >
              <span style={{ fontWeight: 800 }}>+</span>
              <span>New Campus</span>
            </button>
          </div>
        </div>

        {/* Right: Consolidated Action Buttons Strip */}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {/* 1. Manage Commute Grouped Dropdown */}
          <div ref={manageMenuRef} style={{ position: "relative" }}>
            <button
              type="button"
              className="btn small"
              onClick={() => setManageMenuOpen(!manageMenuOpen)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: "var(--surface)",
                border: "1px solid var(--line)",
                fontWeight: 650,
                color: "var(--text-1)",
                height: 32,
                padding: "0 12px",
                fontSize: 12,
                borderRadius: 7,
                cursor: "pointer",
              }}
            >
              <SvgPlus size={12} color="var(--text-2)" />
              <span>Manage Commute</span>
              <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
            </button>
            {manageMenuOpen && (
              <div
                style={{
                  position: "absolute",
                  right: 0,
                  top: "100%",
                  marginTop: 4,
                  width: 210,
                  background: "var(--surface)",
                  border: "1px solid var(--line)",
                  borderRadius: 10,
                  boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
                  zIndex: 100,
                  padding: 4,
                  fontSize: 12,
                }}
              >
                <button
                  type="button"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "8px 12px",
                    border: "none",
                    background: "none",
                    borderRadius: 6,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontWeight: 600,
                    color: "var(--text-1)",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
                  onClick={() => {
                    setManageMenuOpen(false);
                    setAddPassengerShiftId(selectedShiftId !== "all" ? Number(selectedShiftId) : (shiftList[0]?.id || null));
                    setAddPassengerRideDate(selectedDateTab !== "all" ? selectedDateTab : today());
                    setAddPassengerOpen(true);
                  }}
                >
                  <SvgPlus size={12} color="var(--text-3)" />
                  <span>Add Passenger to Shift</span>
                </button>
                <button
                  type="button"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "8px 12px",
                    border: "none",
                    background: "none",
                    borderRadius: 6,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontWeight: 600,
                    color: "var(--text-1)",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
                  onClick={() => {
                    setManageMenuOpen(false);
                    setAdhocOpen(true);
                  }}
                >
                  <SvgBolt size={12} color="var(--text-3)" />
                  <span>Book Ad-Hoc Commute</span>
                </button>
                <button
                  type="button"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "8px 12px",
                    border: "none",
                    background: "none",
                    borderRadius: 6,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontWeight: 600,
                    color: "var(--text-1)",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
                  onClick={() => {
                    setManageMenuOpen(false);
                    setLeaveOpen(true);
                  }}
                >
                  <SvgCalendar size={12} color="var(--text-3)" />
                  <span>Grant Employee Leave</span>
                </button>
                <div style={{ height: 1, background: "var(--line)", margin: "4px 0" }} />
                <button
                  type="button"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "8px 12px",
                    border: "none",
                    background: "none",
                    borderRadius: 6,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontWeight: 700,
                    color: "var(--text-1)",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
                  onClick={() => {
                    setManageMenuOpen(false);
                    setShiftOpen(true);
                  }}
                >
                  <SvgClock size={12} color="var(--text-2)" />
                  <span>Shift Master (Edit / Delete)</span>
                </button>
              </div>
            )}
          </div>

          {/* 2. Export Excel Button */}
          <button
            type="button"
            className="btn small"
            onClick={exportRosterToExcel}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              background: "var(--surface)",
              border: "1px solid var(--line)",
              fontWeight: 650,
              color: "var(--text-1)",
              height: 32,
              padding: "0 12px",
              fontSize: 12,
              borderRadius: 7,
              cursor: "pointer",
            }}
            title="Export roster demand sheet as XLSX"
          >
            <span>Export Excel</span>
          </button>

          {/* 3. Generate Weekly Roster Button */}
          <button
            type="button"
            className="btn small"
            disabled={!siteId}
            onClick={() => setGenOpen(true)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              background: "#191922",
              color: "#ffffff",
              border: "1px solid #191922",
              fontWeight: 700,
              padding: "0 14px",
              height: 32,
              fontSize: 12,
              borderRadius: 7,
              cursor: siteId ? "pointer" : "not-allowed",
              boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
            }}
          >
            <span>Generate Weekly</span>
          </button>

          {/* 4. Publish Day Button (Primary Orange #F94F10) */}
          <button
            type="button"
            className="btn small primary"
            disabled={publishing || !activeScopePlanned}
            onClick={() => {
              if (selectedDateTab === "all") {
                publishAll();
              } else {
                publish(selectedDateTab);
              }
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              background: activeScopePlanned ? "#F94F10" : "var(--surface-2)",
              color: activeScopePlanned ? "#ffffff" : "var(--text-4)",
              border: activeScopePlanned ? "1px solid #F94F10" : "1px solid var(--line)",
              fontWeight: 800,
              padding: "0 16px",
              height: 32,
              fontSize: 12,
              borderRadius: 7,
              cursor: activeScopePlanned && !publishing ? "pointer" : "not-allowed",
              boxShadow: activeScopePlanned ? "0 2px 6px rgba(249, 79, 16, 0.3)" : "none",
            }}
          >
            <SvgCheck size={13} color={activeScopePlanned ? "#ffffff" : "var(--text-4)"} />
            <span>
              {publishing
                ? "Publishing…"
                : selectedDateTab !== "all"
                ? `Publish ${selectedDateTab}`
                : `Publish All (${activeScopePlanned} Draft)`}
            </span>
          </button>
        </div>
      </div>

      {/* 2. Success & Error Banners */}
      {successMsg && (
        <div className="etms-banner etms-banner--ok" style={{ marginBottom: 10 }}>
          {successMsg}
        </div>
      )}
      {err && (
        <div className="etms-banner etms-banner--bad" style={{ marginBottom: 10 }}>
          {err}
        </div>
      )}

      {/* 2.5 Unified Enterprise Operational KPI Strip (4 Equal Cards, Matching Dashboard Style) */}
      <div className="etms-kpi-strip" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginBottom: 14 }}>
        {/* Card 1: Total Demand */}
        <div
          className={`etms-kpi-card ${statusTab === "all" ? "is-active" : ""}`}
          onClick={() => setStatusTab("all")}
          style={{ borderRadius: 10, background: "var(--surface)", border: "1px solid var(--line)", borderLeft: "4px solid #F94F10", padding: "12px 16px", minHeight: 100, height: "auto", cursor: "pointer" }}
          title="Click to view all scheduled passenger demands"
        >
          <div className="etms-kpi-card__head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="etms-kpi-card__label" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "var(--text-2)" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#F94F10", display: "inline-block" }} />
              <span>TOTAL DEMAND</span>
            </span>
            <span className="etms-kpi-card__badge" style={{ background: "rgba(249, 79, 16, 0.08)", color: "#F94F10", fontWeight: 700, fontSize: 10, padding: "2px 6px", borderRadius: 4 }}>
              ALL
            </span>
          </div>
          <div className="etms-kpi-card__body" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 6 }}>
            <div className="etms-kpi-card__val" style={{ fontSize: 22, fontWeight: 850, color: "var(--text-1)" }}>
              {totalRosters} <span className="etms-kpi-card__unit" style={{ fontSize: 12, fontWeight: 500, color: "var(--text-3)" }}>pax</span>
            </div>
            <span style={{ fontSize: "11px", color: "var(--text-2)", fontWeight: 700 }}>
              {totalAllRidesCount} Rides
            </span>
          </div>
          <div className="etms-kpi-card__sub" style={{ fontSize: 11, color: "var(--text-3)", marginTop: 6 }}>{currentCampusName}</div>
        </div>

        {/* Card 2: Confirmed & Ready */}
        <div
          className={`etms-kpi-card ${statusTab === "booked" ? "is-active" : ""}`}
          onClick={() => setStatusTab("booked")}
          style={{ borderRadius: 10, background: "var(--surface)", border: "1px solid var(--line)", borderLeft: "4px solid #1E8E5A", padding: "12px 16px", minHeight: 100, height: "auto", cursor: "pointer" }}
          title="Click to filter rides confirmed & ready for cab routing"
        >
          <div className="etms-kpi-card__head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="etms-kpi-card__label" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "var(--text-2)" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#1E8E5A", display: "inline-block" }} />
              <span>CONFIRMED</span>
            </span>
            <span className="etms-kpi-card__badge" style={{ background: "rgba(30, 142, 90, 0.1)", color: "#1E8E5A", fontWeight: 700, fontSize: 10, padding: "2px 6px", borderRadius: 4 }}>
              READY
            </span>
          </div>
          <div className="etms-kpi-card__body" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 6 }}>
            <div className="etms-kpi-card__val" style={{ fontSize: 22, fontWeight: 850, color: "var(--text-1)" }}>
              {bookedCount} <span className="etms-kpi-card__unit" style={{ fontSize: 12, fontWeight: 500, color: "var(--text-3)" }}>pax</span>
            </div>
            <span style={{ fontSize: "11px", color: "#1E8E5A", fontWeight: 700 }}>
              Ready for AI
            </span>
          </div>
          <div className="etms-kpi-card__sub" style={{ fontSize: 11, color: "var(--text-3)", marginTop: 6 }}>Shift requirements locked</div>
        </div>

        {/* Card 3: Draft / Pending */}
        <div
          className={`etms-kpi-card ${statusTab === "planned" ? "is-active" : ""}`}
          onClick={() => setStatusTab("planned")}
          style={{ borderRadius: 10, background: "var(--surface)", border: "1px solid var(--line)", borderLeft: "4px solid #D97A06", padding: "12px 16px", minHeight: 100, height: "auto", cursor: "pointer" }}
          title="Click to filter draft shifts awaiting cut-off freeze"
        >
          <div className="etms-kpi-card__head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="etms-kpi-card__label" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "var(--text-2)" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#D97A06", display: "inline-block" }} />
              <span>DRAFT / PENDING</span>
            </span>
            <span className="etms-kpi-card__badge" style={{ background: "rgba(217, 122, 6, 0.1)", color: "#D97A06", fontWeight: 700, fontSize: 10, padding: "2px 6px", borderRadius: 4 }}>
              2H FREEZE
            </span>
          </div>
          <div className="etms-kpi-card__body" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 6 }}>
            <div className="etms-kpi-card__val" style={{ fontSize: 22, fontWeight: 850, color: "var(--text-1)" }}>
              {plannedCount} <span className="etms-kpi-card__unit" style={{ fontSize: 12, fontWeight: 500, color: "var(--text-3)" }}>pax</span>
            </div>
            <span style={{ fontSize: "11px", color: "#D97A06", fontWeight: 700 }}>
              Pending Freeze
            </span>
          </div>
          <div className="etms-kpi-card__sub" style={{ fontSize: 11, color: "var(--text-3)", marginTop: 6 }}>2-hour cut-off rule enforced</div>
        </div>

        {/* Card 4: Leaves & Exempted */}
        <div
          className={`etms-kpi-card ${statusTab === "leaves" ? "is-active" : ""}`}
          onClick={() => setStatusTab("leaves")}
          style={{ borderRadius: 10, background: "var(--surface)", border: "1px solid var(--line)", borderLeft: "4px solid #D9363E", padding: "12px 16px", minHeight: 100, height: "auto", cursor: "pointer" }}
          title="Click to view approved employee leaves"
        >
          <div className="etms-kpi-card__head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="etms-kpi-card__label" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "var(--text-2)" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#D9363E", display: "inline-block" }} />
              <span>LEAVES &amp; EXEMPT</span>
            </span>
            <span className="etms-kpi-card__badge" style={{ background: "rgba(217, 54, 62, 0.1)", color: "#D9363E", fontWeight: 700, fontSize: 10, padding: "2px 6px", borderRadius: 4 }}>
              EXEMPT
            </span>
          </div>
          <div className="etms-kpi-card__body" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 6 }}>
            <div className="etms-kpi-card__val" style={{ fontSize: 22, fontWeight: 850, color: "var(--text-1)" }}>
              {leavesList.length} <span className="etms-kpi-card__unit" style={{ fontSize: 12, fontWeight: 500, color: "var(--text-3)" }}>staff</span>
            </div>
            <span style={{ fontSize: "11px", color: "#D9363E", fontWeight: 700 }}>
              Auto-excluded
            </span>
          </div>
          <div className="etms-kpi-card__sub" style={{ fontSize: 11, color: "var(--text-3)", marginTop: 6 }}>Zero dead-mileage guaranteed</div>
        </div>
      </div>

      {/* 3. Linear Filter Deck - All Controls in Exactly One Clean Row */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 8,
          padding: "6px 10px",
          marginBottom: 12,
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "nowrap",
          overflow: "visible",
          boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
          position: "relative",
          zIndex: 100,
        }}
      >
        {/* Commute Dates (Smart Range Calendar) */}
        <EtmsSmartCalendar
          isRange={true}
          from={from}
          to={to}
          onChangeRange={({ from: newFrom, to: newTo }) => {
            setFrom(newFrom);
            setTo(newTo);
          }}
          customerId={cust.customerId}
          siteId={siteId}
        />

        {/* Quick Date Pills */}
        <div style={{ display: "inline-flex", background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 6, padding: 2, flexShrink: 0 }}>
          <button
            type="button"
            style={{
              background: from === today() && to === today() ? "#F94F10" : "transparent",
              color: from === today() && to === today() ? "#ffffff" : "var(--text-2)",
              border: "none",
              borderRadius: 4,
              padding: "2px 7px",
              fontSize: 10,
              fontWeight: 700,
              cursor: "pointer",
              transition: "all 0.12s ease",
            }}
            onClick={() => { setFrom(today()); setTo(today()); }}
          >
            Today
          </button>
          <button
            type="button"
            style={{
              background: from === today() && to === plusDays(today(), 6) ? "#F94F10" : "transparent",
              color: from === today() && to === plusDays(today(), 6) ? "#ffffff" : "var(--text-2)",
              border: "none",
              borderRadius: 4,
              padding: "2px 7px",
              fontSize: 10,
              fontWeight: 700,
              cursor: "pointer",
              transition: "all 0.12s ease",
            }}
            onClick={() => { setFrom(today()); setTo(plusDays(today(), 6)); }}
          >
            Next 7D
          </button>
        </div>

        <div style={{ width: 1, height: 18, background: "var(--line)", flexShrink: 0 }} />

        {/* Shift Filter Dropdown + Mini Quick Add Shift Button */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 3, flexShrink: 0 }}>
          <EtmsShiftDropdown
            shifts={shiftList}
            selectedShiftId={selectedShiftId}
            onSelectShift={(val) => setSelectedShiftId(val)}
            totalCount={totalRosters}
            countsByShiftId={countsByShiftId}
            buttonTitle="Filter Roster by Shift"
            fullViewLabel="All Shifts (Full View)"
            height={28}
            onAddNewShift={() => setShiftOpen(true)}
          />
          <button
            type="button"
            onClick={() => setShiftOpen(true)}
            style={{
              width: 26,
              height: 26,
              borderRadius: 6,
              border: "1px dashed var(--line)",
              background: "var(--surface-2)",
              color: "var(--text-2)",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 13,
              fontWeight: 700,
              padding: 0,
            }}
            title="Create New Shift"
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = "var(--brand, #F94F10)";
              e.currentTarget.style.color = "var(--brand, #F94F10)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = "var(--line)";
              e.currentTarget.style.color = "var(--text-2)";
            }}
          >
            +
          </button>
        </div>

        <div style={{ width: 1, height: 18, background: "var(--line)", flexShrink: 0 }} />

        {/* Direction Segment Pills: All | Pickup | Drop | Escort */}
        <div style={{ display: "inline-flex", background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 6, padding: 2, fontSize: 10.5, fontWeight: 700, flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => setDirectionFilter("all")}
            style={{
              padding: "2px 7px",
              borderRadius: 4,
              border: "none",
              background: directionFilter === "all" ? "var(--surface)" : "transparent",
              color: directionFilter === "all" ? "var(--text-1)" : "var(--text-3)",
              boxShadow: directionFilter === "all" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
              cursor: "pointer",
              fontWeight: directionFilter === "all" ? 800 : 600,
            }}
          >
            All ({directionCounts.all})
          </button>
          <button
            type="button"
            onClick={() => setDirectionFilter("login")}
            style={{
              padding: "2px 7px",
              borderRadius: 4,
              border: "none",
              background: directionFilter === "login" ? "var(--surface)" : "transparent",
              color: directionFilter === "login" ? "var(--text-1)" : "var(--text-3)",
              boxShadow: directionFilter === "login" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
              cursor: "pointer",
              fontWeight: directionFilter === "login" ? 800 : 600,
            }}
          >
            Pickup ({directionCounts.login})
          </button>
          <button
            type="button"
            onClick={() => setDirectionFilter("logout")}
            style={{
              padding: "2px 7px",
              borderRadius: 4,
              border: "none",
              background: directionFilter === "logout" ? "var(--surface)" : "transparent",
              color: directionFilter === "logout" ? "var(--text-1)" : "var(--text-3)",
              boxShadow: directionFilter === "logout" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
              cursor: "pointer",
              fontWeight: directionFilter === "logout" ? 800 : 600,
            }}
          >
            Drop ({directionCounts.logout})
          </button>
          <button
            type="button"
            onClick={() => setDirectionFilter("escort")}
            style={{
              padding: "2px 7px",
              borderRadius: 4,
              border: "none",
              background: directionFilter === "escort" ? "var(--surface)" : "transparent",
              color: directionFilter === "escort" ? "#F94F10" : "var(--text-3)",
              boxShadow: directionFilter === "escort" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
              cursor: "pointer",
              fontWeight: directionFilter === "escort" ? 800 : 600,
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              borderLeft: "1px solid var(--line)",
              marginLeft: 2,
            }}
          >
            <SvgShield size={10} color={directionFilter === "escort" ? "#F94F10" : "var(--text-3)"} />
            <span>Escort ({directionCounts.escort})</span>
          </button>
        </div>

        <div style={{ width: 1, height: 18, background: "var(--line)", flexShrink: 0 }} />

        {/* Passenger Search Box (Compact) */}
        <div style={{ position: "relative", width: 160, minWidth: 110, flex: "0 1 160px", flexShrink: 0 }}>
          <input
            type="text"
            className="etms-input"
            placeholder="Search pax, code…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ paddingLeft: 24, paddingRight: 18, height: 28, borderRadius: 6, fontSize: 11, width: "100%", boxSizing: "border-box" }}
          />
          <span style={{ position: "absolute", left: 7, top: 7, pointerEvents: "none" }}>
            <SvgSearch size={11} color="var(--text-3)" />
          </span>
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              style={{ position: "absolute", right: 5, top: 5, border: "none", background: "none", cursor: "pointer", color: "var(--text-4)", fontSize: 10 }}
            >
              ✕
            </button>
          )}
        </div>

        {/* Route Planning (AI) Link (Right Aligned on the SAME line!) */}
        <Link
          to="/w/corporate_live/route-planning"
          style={{
            marginLeft: "auto",
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            height: 28,
            padding: "0 10px",
            background: "var(--surface)",
            border: "1px solid var(--line)",
            color: "var(--text-1)",
            borderRadius: 6,
            fontSize: 11,
            fontWeight: 700,
            textDecoration: "none",
            whiteSpace: "nowrap",
            flexShrink: 0,
            transition: "all 0.12s ease",
          }}
          title="Jump to AI Route Planning & Dispatch"
        >
          <span>Route Planning (AI)</span>
          <span style={{ fontSize: 10, color: "var(--text-3)" }}>➔</span>
        </Link>
      </div>

      {!siteId && (
        <div className="etms-banner etms-banner--warn" style={{ marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <strong>Campus Required:</strong> This client does not have an active office campus registered yet. Add a campus to configure shifts and generate weekly employee rosters.
          </div>
          <button className="btn small primary" onClick={() => setSiteOpen(true)} style={{ background: "var(--brand)", color: "var(--on-brand, #fff)", fontWeight: 700, border: "none" }}>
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
              padding: "48px 24px",
              textAlign: "center",
              background: "var(--surface)",
              borderRadius: 12,
              border: "1px dashed var(--line)",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 44,
                height: 44,
                borderRadius: "50%",
                background: "var(--surface-2)",
                border: "1px solid var(--line)",
                color: "var(--text-3)",
                marginBottom: 12,
              }}
            >
              <SvgCalendar size={20} color="var(--text-3)" />
            </div>
            <div style={{ fontWeight: 800, fontSize: 16, color: "var(--text-1)", marginBottom: 6 }}>
              {selectedShiftId !== "all"
                ? `Ready to Schedule: ${shiftList.find((s) => String(s.id) === selectedShiftId)?.name || "Shift"} (${shiftList.find((s) => String(s.id) === selectedShiftId)?.code || ""})`
                : shiftList.length > 0
                ? "Shifts Configured · Ready for Commute Generation"
                : "No Commute Rosters in Selected Date Range"}
            </div>
            <div style={{ fontSize: 13, color: "var(--text-3)", maxWidth: 520, margin: "0 auto 18px", lineHeight: 1.5 }}>
              {shiftList.length > 0 ? (
                <>
                  Office shifts are active for <strong>{sitesList.find((st) => st.id === siteId)?.name || "Main Campus"}</strong>. Click below to generate automated Monday–Friday ride rosters.
                </>
              ) : (
                "Configure client shifts or book an ad-hoc commute to start dispatching rides."
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
              {shiftList.length > 0 ? (
                <button
                  type="button"
                  className="btn primary"
                  style={{
                    background: "var(--brand)",
                    color: "var(--on-brand, #ffffff)",
                    border: "1px solid var(--brand)",
                    padding: "8px 18px",
                    fontSize: 12,
                    fontWeight: 700,
                    borderRadius: 7,
                    display: "inline-flex",
                    alignItems: "center",
                    cursor: "pointer",
                  }}
                  onClick={() => {
                    if (selectedShiftId !== "all") setGenInitialShiftId(Number(selectedShiftId));
                    setGenOpen(true);
                  }}
                >
                  <span>Generate Mon–Fri Roster</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn primary"
                  style={{
                    background: "var(--brand)",
                    color: "var(--on-brand, #ffffff)",
                    border: "1px solid var(--brand)",
                    padding: "8px 18px",
                    fontSize: 12,
                    fontWeight: 700,
                    borderRadius: 7,
                    display: "inline-flex",
                    alignItems: "center",
                    cursor: "pointer",
                  }}
                  onClick={() => setShiftOpen(true)}
                >
                  <span>+ Configure Shift</span>
                </button>
              )}
              <button
                type="button"
                className="btn"
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--line)",
                  padding: "8px 16px",
                  fontSize: 12,
                  fontWeight: 650,
                  borderRadius: 7,
                  display: "inline-flex",
                  alignItems: "center",
                  color: "var(--text-1)",
                  cursor: "pointer",
                }}
                onClick={() => setAdhocOpen(true)}
              >
                <span>Book Ad-Hoc Commute</span>
              </button>
            </div>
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

                {/* Unified Smart Day Stepper & Selector (Merged & Shortened) */}
                <div
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    background: "var(--surface)",
                    border: "1px solid var(--line)",
                    borderRadius: 6,
                    padding: "2px 4px",
                    gap: 2,
                  }}
                >
                  <button
                    type="button"
                    title="Previous Day"
                    onClick={handlePrevDay}
                    disabled={allSortedDates.length === 0 || selectedDateTab === allSortedDates[0]}
                    style={{
                      background: "var(--surface-2)",
                      border: "none",
                      borderRadius: 4,
                      width: 22,
                      height: 22,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                      color: "var(--text-2)",
                      fontSize: 9,
                      opacity: allSortedDates.length === 0 || selectedDateTab === allSortedDates[0] ? 0.35 : 1,
                    }}
                  >
                    ◀
                  </button>

                  <select
                    value={selectedDateTab}
                    onChange={(e) => setSelectedDateTab(e.target.value)}
                    style={{
                      height: 24,
                      fontSize: 11.5,
                      fontWeight: 750,
                      borderRadius: 4,
                      padding: "0 6px",
                      border: "none",
                      background: "transparent",
                      color: selectedDateTab !== "all" ? "var(--brand, #F94F10)" : "var(--text-1)",
                      cursor: "pointer",
                      outline: "none",
                    }}
                  >
                    <option value="all">
                      All Days ({totalAllStaffCount} Staff · {totalAllRidesCount} Rides)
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

                  <button
                    type="button"
                    title="Next Day"
                    onClick={handleNextDay}
                    disabled={allSortedDates.length === 0 || selectedDateTab === allSortedDates[allSortedDates.length - 1]}
                    style={{
                      background: "var(--surface-2)",
                      border: "none",
                      borderRadius: 4,
                      width: 22,
                      height: 22,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                      color: "var(--text-2)",
                      fontSize: 9,
                      opacity: allSortedDates.length === 0 || selectedDateTab === allSortedDates[allSortedDates.length - 1] ? 0.35 : 1,
                    }}
                  >
                    ▶
                  </button>
                </div>

                {/* Real-time Status Badge */}
                {activeScopePlanned > 0 ? (
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      padding: "2px 8px",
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
                      padding: "2px 8px",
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
                {activeScopeBooked > 0 && (
                  <Link
                    to={`/w/corporate_live/route-planning?date=${selectedDateTab !== "all" ? selectedDateTab : (allSortedDates[0] || today())}${selectedShiftId !== "all" ? `&shift_id=${selectedShiftId}` : ""}`}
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
                    <span>AI Route Planning ({activeScopeBooked}) →</span>
                  </Link>
                )}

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

            {/* Active Bulk Selection Command Banner */}
            {selectedRowKeys.size > 0 && (
              <div
                style={{
                  marginBottom: 10,
                  padding: "8px 14px",
                  borderRadius: 8,
                  background: "#191922",
                  color: "#ffffff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  flexWrap: "wrap",
                  boxShadow: "0 4px 14px rgba(0,0,0,0.15)",
                  animation: "fadeInUp 0.15s ease",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span
                    style={{
                      background: "var(--brand, #F94F10)",
                      color: "#ffffff",
                      fontWeight: 800,
                      fontSize: 11,
                      padding: "3px 10px",
                      borderRadius: 20,
                    }}
                  >
                    {selectedStats.staffCount} Staff Selected
                  </span>
                  <span style={{ fontSize: 12, color: "rgba(255,255,255,0.85)", fontWeight: 500 }}>
                    {selectedStats.draftCount > 0 ? (
                      <span><strong>{selectedStats.draftCount}</strong> Draft Commute Legs pending</span>
                    ) : (
                      <span style={{ color: "#34d399", fontWeight: 700 }}>✓ All Selected are Confirmed</span>
                    )}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  {/* 1. Publish Selected Button */}
                  <button
                    type="button"
                    onClick={handlePublishSelected}
                    disabled={publishing || selectedStats.draftCount === 0}
                    style={{
                      height: 30,
                      padding: "0 14px",
                      borderRadius: 6,
                      background: selectedStats.draftCount > 0 ? "var(--brand, #F94F10)" : "rgba(255,255,255,0.15)",
                      color: "#ffffff",
                      border: "none",
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: selectedStats.draftCount > 0 && !publishing ? "pointer" : "not-allowed",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      boxShadow: selectedStats.draftCount > 0 ? "0 2px 8px rgba(249, 79, 16, 0.4)" : "none",
                      transition: "all 0.15s ease",
                    }}
                    title="Publish & Lock only selected draft employees so they are confirmed and ready for routing"
                  >
                    <span>{publishing ? "Publishing..." : `✓ Publish Selected (${selectedStats.draftCount} Draft)`}</span>
                  </button>

                  {/* 2. Route Planning (AI) for Selected */}
                  <button
                    type="button"
                    onClick={handleRouteSelected}
                    style={{
                      height: 30,
                      padding: "0 14px",
                      borderRadius: 6,
                      background: "#0284c7",
                      color: "#ffffff",
                      border: "none",
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      boxShadow: "0 2px 8px rgba(2, 132, 199, 0.4)",
                      transition: "all 0.15s ease",
                    }}
                    title="Send selected employees directly to AI Route Planning to generate their vehicle route"
                  >
                    <span>🗺️ Plan Route for Selected ({selectedStats.staffCount}) ➔</span>
                  </button>

                  {/* 3. Shift Transfer Selector */}
                  <div style={{ display: "flex", alignItems: "center", gap: 6, background: "rgba(255,255,255,0.08)", padding: "2px 6px", borderRadius: 6 }}>
                    <span style={{ fontSize: 11, color: "rgba(255,255,255,0.7)" }}>Transfer:</span>
                    <select
                      value={bulkTargetShiftId}
                      onChange={(e) => setBulkTargetShiftId(e.target.value)}
                      style={{
                        height: 26,
                        fontSize: 11,
                        fontWeight: 600,
                        borderRadius: 4,
                        border: "1px solid rgba(255,255,255,0.2)",
                        background: "#242430",
                        color: "#ffffff",
                        padding: "0 6px",
                        maxWidth: 180,
                      }}
                    >
                      <option value="">-- Target Shift --</option>
                      {shiftList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} ({fmt12h(s.login_time)}-{fmt12h(s.logout_time)})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleBulkTransferShift}
                      disabled={transferringShift || !bulkTargetShiftId}
                      style={{
                        height: 26,
                        padding: "0 8px",
                        borderRadius: 4,
                        background: bulkTargetShiftId ? "var(--brand, #F94F10)" : "rgba(255,255,255,0.1)",
                        color: "#ffffff",
                        border: "none",
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: bulkTargetShiftId ? "pointer" : "not-allowed",
                      }}
                    >
                      {transferringShift ? "..." : "⚡ Transfer"}
                    </button>
                  </div>

                  {/* 4. Clear Selection */}
                  <button
                    type="button"
                    onClick={() => setSelectedRowKeys(new Set())}
                    style={{
                      height: 26,
                      padding: "0 8px",
                      borderRadius: 4,
                      background: "transparent",
                      color: "rgba(255,255,255,0.7)",
                      border: "1px solid rgba(255,255,255,0.2)",
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                    title="Deselect all rows"
                  >
                    ✕ Clear
                  </button>
                </div>
              </div>
            )}

            {/* Roster Main View */}
            {viewMode === "table" ? (
              <div ref={rosterTableScrollRef} className="table-wrap" style={{ borderRadius: 8, border: "1px solid var(--line)", background: "var(--surface)", maxHeight: "65vh", overflowY: "auto" }}>
                <table className="table" style={{ fontSize: 12 }}>
                  <thead style={{ position: "sticky", top: 0, zIndex: 2 }}>
                    <tr style={{ background: "var(--surface-2)" }}>
                      <th style={{ width: 40, textAlign: "center", padding: "6px 8px" }}>
                        <input
                          type="checkbox"
                          checked={paginatedList.length > 0 && paginatedList.every((r) => selectedRowKeys.has(r.key))}
                          onChange={toggleSelectAll}
                          title="Select all on this page"
                          style={{ cursor: "pointer", width: 15, height: 15, accentColor: "var(--brand, #ea580c)" }}
                        />
                      </th>
                      <th style={{ width: 85 }}>Emp Code</th>
                      <th style={{ minWidth: 160 }}>Passenger Name</th>
                      <th style={{ width: 150 }}>Date &amp; Shift</th>
                      <th style={{ minWidth: 320 }}>Commute Legs (Pickup &amp; Drop Flow)</th>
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
                                    <button
                                      type="button"
                                      onClick={() => handleBulkEnableBothLegs(row.ride_date, dayRides)}
                                      style={{
                                        background: "#f0fdf4",
                                        color: "#166534",
                                        border: "1px solid #bbf7d0",
                                        borderRadius: 4,
                                        padding: "3px 9px",
                                        fontSize: 10.5,
                                        fontWeight: 700,
                                        cursor: "pointer",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 4,
                                      }}
                                      title="Automatically schedule both IN pickup & OUT drop for all staff on this day"
                                    >
                                      ⚡ Enable Both (IN &amp; OUT)
                                    </button>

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
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                          <tr key={row.key} style={{ verticalAlign: "middle", background: selectedRowKeys.has(row.key) ? "rgba(234, 88, 12, 0.04)" : "transparent" }}>
                          {/* 0. Multi-select Row Checkbox */}
                          <td style={{ textAlign: "center", padding: "6px 8px" }}>
                            <input
                              type="checkbox"
                              checked={selectedRowKeys.has(row.key)}
                              onChange={() => toggleSelectRow(row.key)}
                              style={{ cursor: "pointer", width: 15, height: 15, accentColor: "var(--brand, #ea580c)" }}
                              title="Select employee for shift transfer"
                            />
                          </td>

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

                          {/* 3. Date & Shift with Inline Quick-Changer */}
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                              <span style={{ fontWeight: 700, color: isNight ? "#7c3aed" : "var(--text-1)" }}>
                                {s.code || `Shift #${s.id || "-"}`}
                              </span>
                              <span style={{ fontSize: 10, color: "var(--text-3)", background: "var(--surface-2)", padding: "1px 5px", borderRadius: 3 }}>
                                {row.ride_date}
                              </span>
                            </div>

                            {/* Inline Shift Quick-Changer Dropdown */}
                            <div style={{ marginTop: 4 }}>
                              <select
                                value={s.id || ""}
                                onChange={(e) => handleSingleShiftChange(row, e.target.value)}
                                style={{
                                  fontSize: 10,
                                  fontWeight: 650,
                                  padding: "2px 4px",
                                  borderRadius: 4,
                                  border: "1px solid var(--line)",
                                  background: "var(--surface-2)",
                                  color: isNight ? "#7c3aed" : "var(--text-2)",
                                  cursor: "pointer",
                                  maxWidth: 135,
                                  outline: "none",
                                }}
                                title="Click to instantly reassign this employee to a different shift"
                              >
                                {shiftList.map((sh) => (
                                  <option key={sh.id} value={sh.id}>
                                    {sh.code} ({sh.login_time?.slice(0, 5) || ""}-{sh.logout_time?.slice(0, 5) || ""})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </td>

                          {/* 4. Dual-Leg Commute Flow (Equal 88px IN & OUT Badges) */}
                          <td>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "2px 0" }}>
                              {/* Leg 1: Morning Pickup (IN) */}
                              {loginRoster ? (
                                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5 }}>
                                  <span
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      width: 88,
                                      minWidth: 88,
                                      maxWidth: 88,
                                      textAlign: "center",
                                      boxSizing: "border-box",
                                      padding: "3px 0",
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
                                    IN: {inTimeStr}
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
                                  <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 88, minWidth: 88, maxWidth: 88, boxSizing: "border-box", padding: "3px 0", borderRadius: 4, background: isLoginLapsed ? "rgba(220, 38, 38, 0.08)" : "var(--surface-2)", color: isLoginLapsed ? "#dc2626" : "var(--text-3)", fontSize: 9.5, fontWeight: isLoginLapsed ? 700 : 500 }}>IN</span>
                                  <span style={{ color: isLoginLapsed ? "#dc2626" : "var(--text-3)", fontStyle: isLoginLapsed ? "normal" : "italic" }}>
                                    {isLoginLapsed ? `Time Over (${inTimeStr} Passed)` : "No Pickup Scheduled"}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleAddLeg(emp, s, row.ride_date, "login")}
                                    style={{
                                      background: "rgba(2, 132, 199, 0.08)",
                                      color: "#0284c7",
                                      border: "1px solid rgba(2, 132, 199, 0.25)",
                                      borderRadius: 4,
                                      padding: "1px 7px",
                                      fontSize: 10,
                                      fontWeight: 700,
                                      cursor: "pointer",
                                    }}
                                    title={`Schedule IN pickup commute at ${inTimeStr}`}
                                  >
                                    + Add IN
                                  </button>
                                </div>
                              )}

                              {/* Leg 2: Evening Drop (OUT) */}
                              {logoutRoster ? (
                                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5 }}>
                                  <span
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      width: 88,
                                      minWidth: 88,
                                      maxWidth: 88,
                                      textAlign: "center",
                                      boxSizing: "border-box",
                                      padding: "3px 0",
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
                                    OUT: {outTimeStr}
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
                                  <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 88, minWidth: 88, maxWidth: 88, boxSizing: "border-box", padding: "3px 0", borderRadius: 4, background: isLogoutLapsed ? "rgba(220, 38, 38, 0.08)" : "var(--surface-2)", color: isLogoutLapsed ? "#dc2626" : "var(--text-3)", fontSize: 9.5, fontWeight: isLogoutLapsed ? 700 : 500 }}>OUT</span>
                                  <span style={{ color: isLogoutLapsed ? "#dc2626" : "var(--text-3)", fontStyle: isLogoutLapsed ? "normal" : "italic" }}>
                                    {isLogoutLapsed ? `Time Over (${outTimeStr} Passed)` : "No Drop Scheduled"}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleAddLeg(emp, s, row.ride_date, "logout")}
                                    style={{
                                      background: "rgba(16, 185, 129, 0.08)",
                                      color: "#059669",
                                      border: "1px solid rgba(16, 185, 129, 0.25)",
                                      borderRadius: 4,
                                      padding: "1px 7px",
                                      fontSize: 10,
                                      fontWeight: 700,
                                      cursor: "pointer",
                                    }}
                                    title={`Schedule OUT drop commute at ${outTimeStr}`}
                                  >
                                    + Add OUT
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 5. Status with inline cut-off indicator */}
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

                          {/* 6. Actions (Equal 96px Buttons) */}
                          <td style={{ textAlign: "right" }}>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                              {loginRoster ? (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  {loginRoster.status !== "cancelled" ? (
                                    <button
                                      type="button"
                                      onClick={() => handleCancelRoster(loginRoster)}
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        width: 96,
                                        minWidth: 96,
                                        maxWidth: 96,
                                        boxSizing: "border-box",
                                        background: "rgba(239, 68, 68, 0.08)",
                                        color: "#ef4444",
                                        border: "1px solid rgba(239, 68, 68, 0.2)",
                                        borderRadius: 4,
                                        padding: "3px 0",
                                        fontSize: 10.5,
                                        fontWeight: 650,
                                        cursor: "pointer",
                                      }}
                                      title="Cancel morning pickup schedule"
                                    >
                                      ✕ Cancel IN
                                    </button>
                                  ) : (
                                    <span className="muted" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 96, minWidth: 96, fontSize: 10.5 }}>IN Cancelled</span>
                                  )}
                                </div>
                              ) : (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  <button
                                    type="button"
                                    onClick={() => handleAddLeg(emp, s, row.ride_date, "login")}
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      width: 96,
                                      minWidth: 96,
                                      maxWidth: 96,
                                      boxSizing: "border-box",
                                      background: "#f0fdf4",
                                      color: "#166534",
                                      border: "1px solid #bbf7d0",
                                      borderRadius: 4,
                                      padding: "3px 0",
                                      fontSize: 10.5,
                                      fontWeight: 700,
                                      cursor: "pointer",
                                    }}
                                    title="Add IN pickup schedule"
                                  >
                                    + Add IN
                                  </button>
                                </div>
                              )}
                              {logoutRoster ? (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  {logoutRoster.status !== "cancelled" ? (
                                    <button
                                      type="button"
                                      onClick={() => handleCancelRoster(logoutRoster)}
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        width: 96,
                                        minWidth: 96,
                                        maxWidth: 96,
                                        boxSizing: "border-box",
                                        background: "rgba(239, 68, 68, 0.08)",
                                        color: "#ef4444",
                                        border: "1px solid rgba(239, 68, 68, 0.2)",
                                        borderRadius: 4,
                                        padding: "3px 0",
                                        fontSize: 10.5,
                                        fontWeight: 650,
                                        cursor: "pointer",
                                      }}
                                      title="Cancel evening drop schedule"
                                    >
                                      ✕ Cancel OUT
                                    </button>
                                  ) : (
                                    <span className="muted" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 96, minWidth: 96, fontSize: 10.5 }}>OUT Cancelled</span>
                                  )}
                                </div>
                              ) : (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  <button
                                    type="button"
                                    onClick={() => handleAddLeg(emp, s, row.ride_date, "logout")}
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      width: 96,
                                      minWidth: 96,
                                      maxWidth: 96,
                                      boxSizing: "border-box",
                                      background: "#f0fdf4",
                                      color: "#166534",
                                      border: "1px solid #bbf7d0",
                                      borderRadius: 4,
                                      padding: "3px 0",
                                      fontSize: 10.5,
                                      fontWeight: 700,
                                      cursor: "pointer",
                                    }}
                                    title="Add OUT drop schedule"
                                  >
                                    + Add OUT
                                  </button>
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

      {/* Floating Smart Batch Action Dock */}
      {selectedRowKeys.size > 0 && (
        <div
          style={{
            position: "fixed",
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 9999,
            background: "#191922",
            color: "#ffffff",
            padding: "8px 18px",
            borderRadius: 50,
            boxShadow: "0 16px 40px rgba(0,0,0,0.4), 0 0 0 1px rgba(255,255,255,0.15)",
            display: "flex",
            alignItems: "center",
            gap: 12,
            animation: "fadeInUp 0.2s cubic-bezier(0.16, 1, 0.3, 1)",
            flexWrap: "wrap",
            maxWidth: "92vw",
            backdropFilter: "blur(12px)",
          }}
        >
          {/* Badge */}
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                background: "var(--brand, #F94F10)",
                color: "#ffffff",
                fontWeight: 800,
                fontSize: 11,
                padding: "3px 10px",
                borderRadius: 20,
              }}
            >
              {selectedStats.staffCount} Selected
            </span>
            <span style={{ fontSize: 11.5, color: "rgba(255,255,255,0.7)", fontWeight: 500 }}>
              {selectedStats.draftCount > 0 ? `${selectedStats.draftCount} Draft` : "Confirmed"}
            </span>
          </div>

          <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.2)" }} />

          {/* 1. Publish Selected */}
          <button
            type="button"
            onClick={handlePublishSelected}
            disabled={publishing || selectedStats.draftCount === 0}
            style={{
              height: 30,
              padding: "0 12px",
              borderRadius: 20,
              background: selectedStats.draftCount > 0 ? "var(--brand, #F94F10)" : "rgba(255,255,255,0.15)",
              color: "#ffffff",
              border: "none",
              fontSize: 11.5,
              fontWeight: 700,
              cursor: selectedStats.draftCount > 0 && !publishing ? "pointer" : "not-allowed",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              boxShadow: selectedStats.draftCount > 0 ? "0 2px 8px rgba(249, 79, 16, 0.4)" : "none",
            }}
            title="Publish & Lock selected draft employees so they are ready for routing"
          >
            <span>{publishing ? "Publishing..." : `✓ Publish (${selectedStats.draftCount})`}</span>
          </button>

          {/* 2. Route Planning */}
          <button
            type="button"
            onClick={handleRouteSelected}
            style={{
              height: 30,
              padding: "0 12px",
              borderRadius: 20,
              background: "#0284c7",
              color: "#ffffff",
              border: "none",
              fontSize: 11.5,
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              boxShadow: "0 2px 8px rgba(2, 132, 199, 0.4)",
            }}
            title="Create route for selected employees in AI Route Planning"
          >
            <span>🗺️ Plan Route ({selectedStats.staffCount}) ➔</span>
          </button>

          <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.2)" }} />

          {/* 3. Transfer Shift Selector */}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <select
              value={bulkTargetShiftId}
              onChange={(e) => setBulkTargetShiftId(e.target.value)}
              style={{
                height: 28,
                fontSize: 11,
                fontWeight: 600,
                borderRadius: 14,
                border: "1px solid rgba(255,255,255,0.2)",
                background: "#242430",
                color: "#ffffff",
                padding: "0 8px",
                maxWidth: 180,
              }}
            >
              <option value="">-- Shift Transfer --</option>
              {shiftList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} ({fmt12h(s.login_time)}-{fmt12h(s.logout_time)})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleBulkTransferShift}
              disabled={transferringShift || !bulkTargetShiftId}
              style={{
                height: 28,
                padding: "0 10px",
                borderRadius: 14,
                background: bulkTargetShiftId ? "var(--brand, #F94F10)" : "rgba(255,255,255,0.1)",
                color: "#ffffff",
                border: "none",
                fontSize: 11,
                fontWeight: 700,
                cursor: bulkTargetShiftId ? "pointer" : "not-allowed",
              }}
            >
              {transferringShift ? "..." : "⚡ Transfer"}
            </button>
          </div>

          <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.2)" }} />

          {/* 4. Clear Selection */}
          <button
            type="button"
            onClick={() => setSelectedRowKeys(new Set())}
            style={{
              height: 26,
              padding: "0 8px",
              borderRadius: 14,
              background: "transparent",
              color: "rgba(255,255,255,0.7)",
              border: "1px solid rgba(255,255,255,0.2)",
              fontSize: 11,
              fontWeight: 600,
              cursor: "pointer",
            }}
            title="Deselect all rows"
          >
            ✕ Clear
          </button>
        </div>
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
          onAddShift={() => setShiftOpen(true)}
          setErr={setErr}
        />
      )}

      {/* 3. Ad-Hoc Commute Booking Modal (Emergency & Spot Rides) */}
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

      {/* 3b. Dedicated Add Passenger to Shift Modal (Regular Shift Scheduling) */}
      {addPassengerOpen && (
        <AddPassengerToShiftModal
          customerId={cust.customerId}
          siteId={siteId}
          shifts={shiftList}
          initialShiftId={addPassengerShiftId}
          initialRideDate={addPassengerRideDate}
          onClose={() => {
            setAddPassengerOpen(false);
            setAddPassengerShiftId(null);
            setAddPassengerRideDate(null);
          }}
          onDone={() => {
            setAddPassengerOpen(false);
            setAddPassengerShiftId(null);
            setAddPassengerRideDate(null);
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
      maxWidth={660}
      actions={
        <button className="btn" style={{ background: "var(--brand)", color: "#fff", fontWeight: 700, padding: "8px 20px" }} onClick={save} disabled={busy}>
          {busy ? "Saving Campus…" : "Save Office Campus"}
        </button>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 16 }}>
        <div style={{ gridColumn: "span 2", display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Campus Name *</label>
          <input className="etms-input" value={f.name} onChange={up("name")} placeholder="e.g. Zeniapex - Capitol Icon Campus or HQ" style={{ width: "100%", boxSizing: "border-box", minWidth: 0, height: 36 }} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Campus Code</label>
          <input className="etms-input" value={f.code} onChange={up("code")} placeholder="e.g. SITE-01" style={{ width: "100%", boxSizing: "border-box", minWidth: 0, height: 36 }} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Geofence Radius (meters)</label>
          <input className="etms-input" type="number" value={f.geofence_radius_m} onChange={up("geofence_radius_m")} placeholder="200" style={{ width: "100%", boxSizing: "border-box", minWidth: 0, height: 36 }} />
        </div>
        <div style={{ gridColumn: "span 2", display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Office Address (Auto-Geocoded for drop-offs &amp; route hub)</label>
          <textarea className="etms-input" rows={3} value={f.address} onChange={up("address")} placeholder="e.g. Capitol Icon, Sargasan Cross Roads, Gandhinagar, Gujarat" style={{ width: "100%", boxSizing: "border-box", minWidth: 0, resize: "vertical", lineHeight: 1.4, padding: "8px 10px" }} />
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
      maxWidth={700}
      actions={
        <button className="btn" style={{ background: "var(--indigo, var(--brand))", color: "var(--surface)", fontWeight: 700, padding: "8px 20px" }} onClick={save}>
          Save Shift Master
        </button>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 16 }}>
        {sites.length > 1 && (
          <div style={{ gridColumn: "span 2", display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Office Campus (Site) *</label>
            <select className="etms-select" value={f.site_id || siteId} onChange={up("site_id")} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, textOverflow: "ellipsis" }}>
              {sites.map((st) => (
                <option key={st.id} value={st.id}>{st.name} ({st.code || `SITE-${st.id}`})</option>
              ))}
            </select>
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Shift Code *</label>
          <input className="etms-input" value={f.code} onChange={up("code")} placeholder="e.g. GEN-0900 or NIGHT-2200" style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Shift Description / Name</label>
          <input className="etms-input" value={f.name} onChange={up("name")} placeholder="e.g. General Day Shift" style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Login Time (Arrival at Hub)</label>
          <input className="etms-input" type="time" value={f.login_time} onChange={up("login_time")} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Logout Time (Departure from Hub)</label>
          <input className="etms-input" type="time" value={f.logout_time} onChange={up("logout_time")} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Direction</label>
          <select className="etms-select" value={f.direction} onChange={up("direction")} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }}>
            <option value="both">Both (Login &amp; Logout)</option>
            <option value="login">Login Only (Pick-up)</option>
            <option value="logout">Logout Only (Drop-off)</option>
          </select>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Compliance Rule Pack</label>
          <select className="etms-select" value={f.rule_pack} onChange={up("rule_pack")} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, textOverflow: "ellipsis" }}>
            <option value="KA">Karnataka (KA) · 20:00 - 06:00 Escort</option>
            <option value="TG">Telangana (TG) · Standard Escort</option>
            <option value="MH">Maharashtra (MH) · Women Safety Act</option>
            <option value="DL">Delhi NCR (DL) · Night Mandate</option>
          </select>
        </div>
      </div>

      <div style={{ marginTop: 16, padding: "12px 14px", background: "var(--warn-50, rgba(217, 122, 6, 0.08))", borderRadius: 8, border: "1px solid var(--warn-50, rgba(217, 122, 6, 0.2))" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, cursor: "pointer", fontWeight: 650, color: "var(--warn)" }}>
          <input type="checkbox" className="etms-checkbox" checked={f.is_night} onChange={(e) => setF({ ...f, is_night: e.target.checked })} style={{ width: 16, height: 16, accentColor: "var(--brand, #ea580c)" }} />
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

  const deleteShift = async () => {
    if (!window.confirm(`Permanently delete shift ${shift.code}? Shifts with active rosters cannot be deleted.`)) return;
    setBusy(true);
    try {
      await api(`/etms/shifts/${shift.id}`, { method: "DELETE" });
      onDone();
    } catch (e) {
      alert("Delete failed: " + (e.message || "Failed to delete shift"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Edit Shift: ${shift.code}`}
      onClose={onClose}
      maxWidth={700}
      actions={
        <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center" }}>
          <button
            type="button"
            className="btn small"
            style={{
              background: "#fef2f2",
              color: "#dc2626",
              border: "1px solid #fecaca",
              fontWeight: 700,
              padding: "6px 14px",
              borderRadius: 6,
              cursor: "pointer",
            }}
            onClick={deleteShift}
            disabled={busy}
          >
            Delete Shift
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn small" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              className="btn"
              style={{ background: "#F94F10", color: "#fff", fontWeight: 700, padding: "8px 20px", border: "none" }}
              onClick={save}
              disabled={busy}
            >
              {busy ? "Saving…" : "Save Shift Changes"}
            </button>
          </div>
        </div>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 16 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Shift Code</label>
          <input className="etms-input" value={f.code} disabled style={{ opacity: 0.7, width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Shift Description / Name</label>
          <input className="etms-input" value={f.name} onChange={up("name")} placeholder="e.g. Morning Shift" style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Login Time (Arrival at Hub)</label>
          <input className="etms-input" type="time" value={f.login_time} onChange={up("login_time")} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Logout Time (Departure from Hub)</label>
          <input className="etms-input" type="time" value={f.logout_time} onChange={up("logout_time")} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Commute Direction</label>
          <select className="etms-select" value={f.direction} onChange={up("direction")} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }}>
            <option value="both">Both (Login &amp; Logout)</option>
            <option value="login">Login Only (Pick-up)</option>
            <option value="logout">Logout Only (Drop-off)</option>
          </select>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Compliance Rule Pack</label>
          <select className="etms-select" value={f.rule_pack} onChange={up("rule_pack")} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, textOverflow: "ellipsis" }}>
            <option value="KA">Karnataka (KA) · 20:00 - 06:00 Escort</option>
            <option value="TG">Telangana (TG) · Standard Escort</option>
            <option value="MH">Maharashtra (MH) · Women Safety Act</option>
            <option value="DL">Delhi NCR (DL) · Night Mandate</option>
          </select>
        </div>
      </div>

      <div style={{ marginTop: 16, padding: "12px 14px", background: "var(--warn-50, rgba(217, 122, 6, 0.08))", borderRadius: 8, border: "1px solid var(--warn-50, rgba(217, 122, 6, 0.2))" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, cursor: "pointer", fontWeight: 650, color: "var(--warn)" }}>
          <input type="checkbox" className="etms-checkbox" checked={f.is_night} onChange={up("is_night")} style={{ width: 16, height: 16, accentColor: "var(--brand, #ea580c)" }} />
          <span>Night Shift (Mandatory Women-Safety First/Last Guard Escort Rules Apply)</span>
        </label>
      </div>
    </Modal>
  );
}

// ============================================================================
// GENERATE WEEKLY ROSTER MODAL
// ============================================================================
function GenerateRoster({ customerId, siteId, shifts, initialShiftId = null, onClose, onDone, onAddShift, setErr }) {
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
    direction: "both",
    from: getNextMonFri().from,
    to: getNextMonFri().to,
    activePreset: "next_week",
  });
  const [selectedShiftIds, setSelectedShiftIds] = useState(
    initialShiftId ? [Number(initialShiftId)] : shifts.map((s) => s.id)
  );
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [activeEmpCount, setActiveEmpCount] = useState(null);

  const toggleShift = (id) => {
    setSelectedShiftIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };
  const selectAllShifts = () => setSelectedShiftIds(shifts.map((s) => s.id));
  const deselectAllShifts = () => setSelectedShiftIds([]);
  const selectNightOnly = () => setSelectedShiftIds(shifts.filter((s) => s.is_night).map((s) => s.id));
  const selectDayOnly = () => setSelectedShiftIds(shifts.filter((s) => !s.is_night).map((s) => s.id));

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

  const applyPreset = (preset) => {
    if (preset === "next_week") {
      const dates = getNextMonFri();
      setF((prev) => ({ ...prev, from: dates.from, to: dates.to, activePreset: preset }));
    } else if (preset === "this_week") {
      const dates = getThisMonFri();
      setF((prev) => ({ ...prev, from: dates.from, to: dates.to, activePreset: preset }));
    } else if (preset === "next_7") {
      setF((prev) => ({ ...prev, from: today(), to: plusDays(today(), 6), activePreset: preset }));
    } else if (preset === "next_14") {
      setF((prev) => ({ ...prev, from: today(), to: plusDays(today(), 13), activePreset: preset }));
    }
  };

  const calculateWorkingDays = (fromStr, toStr) => {
    if (!fromStr || !toStr) return 0;
    const start = new Date(fromStr);
    const end = new Date(toStr);
    let count = 0;
    let cur = new Date(start);
    while (cur <= end) {
      const day = cur.getDay();
      if (day !== 0 && day !== 6) count++;
      cur.setDate(cur.getDate() + 1);
    }
    return count;
  };

  const workingDays = calculateWorkingDays(f.from, f.to);
  const legsMultiplier = f.direction === "both" ? 2 : 1;
  const estimatedRides = activeEmpCount && shifts.length > 0
    ? Math.round(activeEmpCount * (selectedShiftIds.length / shifts.length) * workingDays * legsMultiplier)
    : 0;

  const run = async () => {
    if (selectedShiftIds.length === 0) {
      alert("Please select at least 1 shift to generate weekly roster.");
      return;
    }
    setBusy(true);
    try {
      const emps = await api(`/etms/employees?customer_id=${customerId}&limit=1000`);
      const employee_ids = (emps.employees || []).map((e) => e.id);
      if (employee_ids.length === 0) {
        alert("No active employees found for this client. Please import employees from Employee Master first!");
        setBusy(false);
        return;
      }

      const targetShifts = shifts.filter((s) => selectedShiftIds.includes(s.id));
      if (targetShifts.length === 0) {
        alert("No shifts available to generate roster.");
        setBusy(false);
        return;
      }

      let totalCreated = 0;
      let totalSuppressed = 0;
      let totalConflicts = 0;
      let totalExisting = 0;

      for (const s of targetShifts) {
        const basePayload = {
          customer_id: customerId,
          site_id: siteId,
          shift_id: Number(s.id),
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
          totalCreated += (r1.created || 0) + (r2.created || 0);
          totalSuppressed += (r1.suppressed || 0) + (r2.suppressed || 0);
          totalConflicts += (r1.conflicts || 0) + (r2.conflicts || 0);
          totalExisting += (r1.existing || 0) + (r2.existing || 0);
        } else {
          const r = await api("/etms/roster/generate", {
            method: "POST",
            body: { ...basePayload, direction: f.direction },
          });
          totalCreated += r.created || 0;
          totalSuppressed += r.suppressed || 0;
          totalConflicts += r.conflicts || 0;
          totalExisting += r.existing || 0;
        }
      }

      setRes({
        created: totalCreated,
        suppressed: totalSuppressed,
        conflicts: totalConflicts,
        existing: totalExisting,
        shiftsCount: targetShifts.length,
      });
    } catch (e) {
      alert("Generation failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Generate Commute Roster"
      onClose={onClose}
      maxWidth={720}
      actions={
        res ? (
          <button className="btn primary" style={{ background: "var(--brand, #F94F10)", color: "#fff", border: "none", fontWeight: 700, padding: "8px 24px", borderRadius: 8 }} onClick={onDone}>
            Done &amp; View Schedule
          </button>
        ) : (
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button type="button" className="btn" style={{ background: "transparent", border: "1px solid var(--line)", color: "var(--text-2)", fontWeight: 600, padding: "8px 18px", borderRadius: 8 }} onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button className="btn primary" style={{ background: "var(--brand, #F94F10)", color: "#fff", fontWeight: 700, padding: "8px 22px", border: "none", borderRadius: 8, display: "inline-flex", alignItems: "center", gap: 8, boxShadow: "0 2px 8px rgba(249,79,16,0.3)" }} onClick={run} disabled={busy}>
              {busy ? (
                <>
                  <span className="etms-spinner" style={{ width: 14, height: 14, border: "2px solid #fff", borderTopColor: "transparent", borderRadius: "50%", display: "inline-block", animation: "spin 0.8s linear infinite" }} />
                  Auto-Scheduling…
                </>
              ) : (
                <>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                  Generate Weekly Roster
                </>
              )}
            </button>
          </div>
        )
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {/* 1. Date Range Presets & Date Inputs */}
        <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.06em", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              Schedule Window
            </span>
            <span style={{ fontSize: 11, color: "var(--ok, #1E8E5A)", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 4, background: "rgba(30,142,90,0.08)", padding: "2px 8px", borderRadius: 4 }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
              Auto-skips Sat &amp; Sun ({workingDays} Active Days)
            </span>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            {[
              { id: "next_week", label: "Next Week (Mon–Fri)" },
              { id: "this_week", label: "Current Week (Mon–Fri)" },
              { id: "next_7", label: "Next 7 Days" },
              { id: "next_14", label: "Next 14 Days" },
            ].map((p) => {
              const isAct = f.activePreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  style={{
                    borderRadius: 6,
                    fontWeight: isAct ? 750 : 600,
                    fontSize: 12,
                    padding: "6px 14px",
                    background: isAct ? "var(--brand, #F94F10)" : "var(--surface)",
                    color: isAct ? "#ffffff" : "var(--text-1)",
                    border: isAct ? "1px solid var(--brand, #F94F10)" : "1px solid var(--line)",
                    cursor: "pointer",
                    transition: "all 0.15s ease",
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", display: "block", marginBottom: 4 }}>Start Date</label>
              <input
                className="etms-input"
                type="date"
                value={f.from}
                onChange={(e) => setF({ ...f, from: e.target.value, activePreset: "" })}
                style={{ width: "100%", padding: "7px 10px", fontSize: 12.5, borderRadius: 6, border: "1px solid var(--line)", background: "var(--surface)", boxSizing: "border-box" }}
              />
            </div>
            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", display: "block", marginBottom: 4 }}>End Date</label>
              <input
                className="etms-input"
                type="date"
                value={f.to}
                onChange={(e) => setF({ ...f, to: e.target.value, activePreset: "" })}
                style={{ width: "100%", padding: "7px 10px", fontSize: 12.5, borderRadius: 6, border: "1px solid var(--line)", background: "var(--surface)", boxSizing: "border-box" }}
              />
            </div>
          </div>
        </div>

        {/* 2. Target Shifts & Commute Direction (Side-by-Side Clean Controls) */}
        <div style={{ display: "grid", gridTemplateColumns: "1.2fr 0.8fr", gap: 14 }}>
          {/* Target Shift Selector (Multi-Select List of All Shifts) */}
          <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  Target Shifts
                </span>
                <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: selectedShiftIds.length > 0 ? "rgba(249,79,16,0.08)" : "rgba(217,119,6,0.1)", color: selectedShiftIds.length > 0 ? "var(--brand, #F94F10)" : "#d97706" }}>
                  {selectedShiftIds.length === shifts.length
                    ? `All ${shifts.length} Shifts Selected`
                    : selectedShiftIds.length > 0
                    ? `${selectedShiftIds.length} of ${shifts.length} Selected`
                    : "No shift selected"}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {onAddShift && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onAddShift();
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--brand, #F94F10)",
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: "pointer",
                      padding: 0,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 2,
                    }}
                    title="Create a new corporate shift"
                  >
                    <span>+ New Shift</span>
                  </button>
                )}
              </div>
            </div>

            {/* Quick Filter & Selection Preset Buttons */}
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="button"
                onClick={selectAllShifts}
                style={{
                  padding: "3px 8px",
                  borderRadius: 5,
                  fontSize: 10.5,
                  fontWeight: selectedShiftIds.length === shifts.length ? 750 : 600,
                  background: selectedShiftIds.length === shifts.length ? "var(--brand, #F94F10)" : "var(--surface-2)",
                  color: selectedShiftIds.length === shifts.length ? "#ffffff" : "var(--text-2)",
                  border: "none",
                  cursor: "pointer",
                }}
              >
                Select All ({shifts.length})
              </button>
              <button
                type="button"
                onClick={selectNightOnly}
                style={{
                  padding: "3px 8px",
                  borderRadius: 5,
                  fontSize: 10.5,
                  fontWeight: 600,
                  background: "var(--surface-2)",
                  color: "var(--text-2)",
                  border: "none",
                  cursor: "pointer",
                }}
              >
                Night Shifts
              </button>
              <button
                type="button"
                onClick={selectDayOnly}
                style={{
                  padding: "3px 8px",
                  borderRadius: 5,
                  fontSize: 10.5,
                  fontWeight: 600,
                  background: "var(--surface-2)",
                  color: "var(--text-2)",
                  border: "none",
                  cursor: "pointer",
                }}
              >
                Day Shifts
              </button>
              {selectedShiftIds.length > 0 && selectedShiftIds.length < shifts.length && (
                <button
                  type="button"
                  onClick={deselectAllShifts}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 5,
                    fontSize: 10.5,
                    fontWeight: 600,
                    background: "none",
                    color: "var(--text-3)",
                    border: "none",
                    cursor: "pointer",
                    textDecoration: "underline",
                    marginLeft: "auto",
                  }}
                >
                  Clear
                </button>
              )}
            </div>

            {/* Compact Scrollable Shifts Multi-Select List */}
            <div
              style={{
                maxHeight: 140,
                overflowY: "auto",
                border: "1px solid var(--line)",
                borderRadius: 7,
                padding: 4,
                background: "var(--surface-2)",
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 4,
              }}
            >
              {shifts.map((s) => {
                const isSelected = selectedShiftIds.includes(s.id);
                return (
                  <div
                    key={s.id}
                    onClick={() => toggleShift(s.id)}
                    style={{
                      padding: "5px 7px",
                      borderRadius: 5,
                      background: isSelected ? "var(--surface)" : "transparent",
                      border: isSelected ? "1.5px solid var(--brand, #F94F10)" : "1px solid transparent",
                      boxShadow: isSelected ? "0 1px 3px rgba(249,79,16,0.12)" : "none",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 4,
                      userSelect: "none",
                      transition: "all 0.12s ease",
                      minWidth: 0,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0, overflow: "hidden" }}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => {}}
                        style={{ accentColor: "var(--brand, #F94F10)", cursor: "pointer", width: 12, height: 12, flexShrink: 0 }}
                      />
                      <span
                        style={{
                          fontSize: 8.5,
                          padding: "1px 3px",
                          borderRadius: 3,
                          fontWeight: 700,
                          background: s.is_night ? "rgba(124, 58, 237, 0.1)" : "rgba(217, 119, 6, 0.1)",
                          color: s.is_night ? "#7c3aed" : "#d97706",
                          flexShrink: 0,
                        }}
                      >
                        {s.is_night ? "Night" : "Day"}
                      </span>
                      <span style={{ fontSize: 10.5, fontWeight: 750, fontFamily: "monospace", color: "var(--text-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {s.code}
                      </span>
                    </div>

                    <span style={{ fontSize: 9.5, color: "var(--text-3)", whiteSpace: "nowrap", flexShrink: 0 }}>
                      {fmt12h(s.login_time)} → {fmt12h(s.logout_time)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Commute Direction Segmented Control */}
          <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
              Commute Direction
            </span>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {[
                { id: "both", label: "Both (Pickup IN + Drop OUT)", hint: "2 Rides / Employee" },
                { id: "login", label: "Pickup Only (Login to Campus)", hint: "1 Ride / Employee" },
                { id: "logout", label: "Drop Only (Logout to Home)", hint: "1 Ride / Employee" },
              ].map((d) => {
                const isAct = f.direction === d.id;
                return (
                  <div
                    key={d.id}
                    onClick={() => setF((prev) => ({ ...prev, direction: d.id }))}
                    style={{
                      padding: "6px 10px",
                      borderRadius: 6,
                      border: isAct ? "1.5px solid var(--brand, #F94F10)" : "1px solid var(--line)",
                      background: isAct ? "rgba(249,79,16,0.06)" : "var(--surface-2)",
                      cursor: "pointer",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      transition: "all 0.15s ease",
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: isAct ? 750 : 600, color: isAct ? "var(--brand, #F94F10)" : "var(--text-1)" }}>
                      {d.label}
                    </span>
                    <span style={{ fontSize: 10, color: isAct ? "var(--brand, #F94F10)" : "var(--text-3)", fontWeight: 700 }}>
                      {d.hint}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* 3. Futuristic Pre-Flight Demand & Safety Indicator */}
        <div
          style={{
            background: "linear-gradient(135deg, rgba(249,79,16,0.04) 0%, rgba(30,142,90,0.04) 100%)",
            border: "1px solid var(--line)",
            borderRadius: 10,
            padding: "12px 16px",
            display: "grid",
            gridTemplateColumns: "1.2fr 1fr 1fr",
            gap: 12,
            alignItems: "center",
          }}
        >
          <div>
            <div style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Active Workforce
            </div>
            <div style={{ fontSize: 18, fontWeight: 900, color: "var(--text-1)", marginTop: 2, display: "flex", alignItems: "baseline", gap: 6 }}>
              {activeEmpCount != null ? activeEmpCount : "369"} <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-2)" }}>Employees</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--ok, #1E8E5A)", fontWeight: 700, marginTop: 2, display: "inline-flex", alignItems: "center", gap: 4 }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              Leave Suppression Enforced
            </div>
          </div>

          <div style={{ borderLeft: "1px solid var(--line)", paddingLeft: 14 }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Estimated Demand
            </div>
            <div style={{ fontSize: 18, fontWeight: 900, color: "var(--brand, #F94F10)", marginTop: 2, display: "flex", alignItems: "baseline", gap: 6 }}>
              ~{estimatedRides ? estimatedRides.toLocaleString() : "0"} <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-2)" }}>Commute Legs</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
              {selectedShiftIds.length} shift(s) &bull; {workingDays} days &bull; {legsMultiplier} leg(s)/day
            </div>
          </div>

          <div style={{ borderLeft: "1px solid var(--line)", paddingLeft: 14 }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Roster Policy
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginTop: 3 }}>
              2-Hour Cut-off Rule
            </div>
            <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
              Zero Dead-Mileage Auto-Route
            </div>
          </div>
        </div>

        {/* 4. Generation Result Notification */}
        {res && (
          <div style={{ background: "rgba(30, 142, 90, 0.08)", border: "1px solid rgba(30, 142, 90, 0.2)", borderRadius: 8, padding: "12px 16px" }}>
            <div style={{ fontWeight: 800, color: "var(--ok, #1E8E5A)", fontSize: 13, marginBottom: 4, display: "flex", alignItems: "center", gap: 6 }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
              Weekly Commute Roster Generated Successfully
            </div>
            <div style={{ fontSize: 12, color: "var(--text-1)", lineHeight: 1.5 }}>
              Generated across <strong>{res.shiftsCount || 1}</strong> shift(s) &bull; Created: <strong style={{ color: "var(--ok, #1E8E5A)" }}>{res.created}</strong> new schedules &bull; Already Scheduled: <strong>{res.existing || 0}</strong> &bull; Excluded on Leave: <strong>{res.suppressed || 0}</strong>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ============================================================================
// AD-HOC COMMUTE BOOKING MODAL (Emergency / Spot On-Demand Commute)
// ============================================================================
function AdhocBookingModal({ customerId, siteId, shifts, onClose, onDone, setErr }) {
  const [empQ, setEmpQ] = useState("");
  const [selectedEmp, setSelectedEmp] = useState(null);
  const [shiftId, setShiftId] = useState(shifts[0]?.id ? String(shifts[0].id) : "");
  const [rideDate, setRideDate] = useState(today());
  const [direction, setDirection] = useState("login");
  const [pickupPoint, setPickupPoint] = useState("");
  const [adhocReason, setAdhocReason] = useState("Overtime / Urgent Client Deployment");
  const [busy, setBusy] = useState(false);

  const empsAsync = useAsync(
    () => (customerId ? api(`/etms/employees?customer_id=${customerId}&limit=1000`) : Promise.resolve({ employees: [] })),
    [customerId]
  );
  const employeeList = empsAsync.data?.employees || [];

  const filteredEmployees = useMemo(() => {
    if (!empQ.trim()) return employeeList;
    const q = empQ.toLowerCase();
    return employeeList.filter(
      (e) =>
        e.name?.toLowerCase().includes(q) ||
        e.emp_code?.toLowerCase().includes(q) ||
        e.department?.toLowerCase().includes(q)
    );
  }, [employeeList, empQ]);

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
          pickup_point: pickupPoint || selectedEmp.pickup_point || selectedEmp.home_address,
          status: "booked",
          notes: adhocReason,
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
      title="Book Ad-Hoc Commute (Emergency / Spot Ride)"
      onClose={onClose}
      maxWidth={720}
      actions={
        <button className="btn" style={{ background: "#7e22ce", color: "#ffffff", fontWeight: 700, padding: "8px 20px" }} onClick={handleBook} disabled={busy || !selectedEmp}>
          {busy ? "Booking Spot Ride…" : "🚗 Confirm Ad-Hoc Spot Ride"}
        </button>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ background: "rgba(126, 34, 206, 0.06)", border: "1px solid rgba(126, 34, 206, 0.2)", borderRadius: 8, padding: "10px 14px", fontSize: 11.5, color: "#6b21a8" }}>
          ⚡ <strong>On-Demand Commute Booking:</strong> Creates an immediate confirmed spot ride tagged as Ad-Hoc for unscheduled employee travel.
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 16 }}>
          <div style={{ gridColumn: "span 2", display: "flex", flexDirection: "column", gap: 6, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)" }}>Select Passenger *</label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10, width: "100%", boxSizing: "border-box" }}>
              <input
                type="text"
                className="etms-input"
                placeholder="Search name, emp code, dept..."
                value={empQ}
                onChange={(e) => setEmpQ(e.target.value)}
                style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, fontSize: 12 }}
              />
              <select
                className="etms-select"
                value={selectedEmp?.id || ""}
                onChange={(e) => {
                  const emp = employeeList.find((x) => x.id === Number(e.target.value));
                  setSelectedEmp(emp || null);
                  if (emp) setPickupPoint(emp.pickup_point || emp.home_address || "");
                }}
                style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, fontSize: 12, textOverflow: "ellipsis" }}
              >
                <option value="">-- Choose Employee ({filteredEmployees.length} available) --</option>
                {filteredEmployees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} ({e.emp_code}) · {e.department || "No Dept"}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Commute Date</label>
            <input type="date" className="etms-input" value={rideDate} onChange={(e) => setRideDate(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Shift Window</label>
            <select className="etms-select" value={shiftId} onChange={(e) => setShiftId(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, textOverflow: "ellipsis" }}>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {formatShiftTimeLabel(s)}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Trip Direction</label>
            <select className="etms-select" value={direction} onChange={(e) => setDirection(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }}>
              <option value="login">Login (Pick-up from Home/Custom Point)</option>
              <option value="logout">Logout (Drop-off from Campus/Hub)</option>
            </select>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Custom Pickup / Drop Point</label>
            <input className="etms-input" value={pickupPoint} onChange={(e) => setPickupPoint(e.target.value)} placeholder="e.g. Airport T2, SG Highway, Bodakdev" style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
          </div>

          <div style={{ gridColumn: "span 2", display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Reason for Ad-Hoc Request (Audited)</label>
            <input className="etms-input" value={adhocReason} onChange={(e) => setAdhocReason(e.target.value)} placeholder="e.g. Client visit, Emergency server downtime, Overtime shift" style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================
// ADD PASSENGER TO SHIFT MODAL (Regular Shift Schedule Allocation)
// ============================================================================
function AddPassengerToShiftModal({ customerId, siteId, shifts, initialShiftId, initialRideDate, onClose, onDone, setErr }) {
  const [empQ, setEmpQ] = useState("");
  const [selectedEmp, setSelectedEmp] = useState(null);
  const [shiftId, setShiftId] = useState(initialShiftId ? String(initialShiftId) : (shifts[0]?.id ? String(shifts[0].id) : ""));
  const [rideDate, setRideDate] = useState(initialRideDate || today());
  const [directionMode, setDirectionMode] = useState("both"); // "both" | "login" | "logout"
  const [pickupPoint, setPickupPoint] = useState("");
  const [busy, setBusy] = useState(false);

  const empsAsync = useAsync(
    () => (customerId ? api(`/etms/employees?customer_id=${customerId}&limit=1000`) : Promise.resolve({ employees: [] })),
    [customerId]
  );
  const employeeList = empsAsync.data?.employees || [];

  const filteredEmployees = useMemo(() => {
    if (!empQ.trim()) return employeeList;
    const q = empQ.toLowerCase();
    return employeeList.filter(
      (e) =>
        e.name?.toLowerCase().includes(q) ||
        e.emp_code?.toLowerCase().includes(q) ||
        e.department?.toLowerCase().includes(q)
    );
  }, [employeeList, empQ]);

  const activeShift = shifts.find((s) => String(s.id) === String(shiftId)) || shifts[0] || {};

  const handleAssign = async () => {
    if (!selectedEmp) {
      alert("Please select an employee.");
      return;
    }
    setBusy(true);
    try {
      const targetSiteId = siteId || selectedEmp.site_id || activeShift.site_id;
      if (!targetSiteId) {
        alert("Please select a Campus first.");
        return;
      }
      const legsToAdd = directionMode === "both" ? ["login", "logout"] : [directionMode];
      for (const dir of legsToAdd) {
        await api("/etms/roster", {
          method: "POST",
          body: {
            customer_id: customerId,
            site_id: targetSiteId,
            employee_id: selectedEmp.id,
            shift_id: Number(shiftId),
            ride_date: rideDate,
            direction: dir,
            pickup_point: pickupPoint || selectedEmp.pickup_point || selectedEmp.home_address,
            source: "manual",
          },
        });
      }
      onDone();
    } catch (e) {
      alert("Failed to allocate passenger to shift: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Assign Passenger to Shift: ${activeShift.code || "Shift"}`}
      onClose={onClose}
      maxWidth={720}
      actions={
        <button
          className="btn"
          style={{ background: "var(--brand, #ea580c)", color: "#ffffff", fontWeight: 700, padding: "8px 22px" }}
          onClick={handleAssign}
          disabled={busy || !selectedEmp}
        >
          {busy ? "Assigning to Shift…" : `+ Add to Shift (${directionMode === "both" ? "Both Legs" : directionMode.toUpperCase()})`}
        </button>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* Shift Details Banner */}
        <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontWeight: 800, fontSize: 13, color: "var(--text-1)" }}>{activeShift.name || "Shift"} ({activeShift.code})</span>
            <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: activeShift.is_night ? "rgba(124, 58, 237, 0.1)" : "rgba(217, 119, 6, 0.1)", color: activeShift.is_night ? "#7c3aed" : "#d97706" }}>
              {activeShift.is_night ? "🌙 Night Shift" : "☀️ Day Shift"}
            </span>
          </div>
          <div style={{ fontSize: 11, fontFamily: "monospace", color: "var(--text-2)", fontWeight: 700 }}>
            <span>IN: {fmt12h(activeShift.login_time)}</span> &bull; <span>OUT: {fmt12h(activeShift.logout_time)}</span>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 16 }}>
          {/* Employee Selection */}
          <div style={{ gridColumn: "span 2", display: "flex", flexDirection: "column", gap: 6, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)" }}>Select Passenger to Schedule *</label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10, width: "100%", boxSizing: "border-box" }}>
              <input
                type="text"
                className="etms-input"
                placeholder="Search name, code, dept..."
                value={empQ}
                onChange={(e) => setEmpQ(e.target.value)}
                style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, fontSize: 12 }}
              />
              <select
                className="etms-select"
                value={selectedEmp?.id || ""}
                onChange={(e) => {
                  const emp = employeeList.find((x) => x.id === Number(e.target.value));
                  setSelectedEmp(emp || null);
                  if (emp) setPickupPoint(emp.pickup_point || emp.home_address || "");
                }}
                style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, fontSize: 12, textOverflow: "ellipsis" }}
              >
                <option value="">-- Choose Employee ({filteredEmployees.length} available) --</option>
                {filteredEmployees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} ({e.emp_code}) · {e.department || "No Dept"}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Shift Selector */}
          <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Target Shift</label>
            <select className="etms-select" value={shiftId} onChange={(e) => setShiftId(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, textOverflow: "ellipsis" }}>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {formatShiftTimeLabel(s)}
                </option>
              ))}
            </select>
          </div>

          {/* Schedule Date */}
          <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Schedule Date</label>
            <input type="date" className="etms-input" value={rideDate} onChange={(e) => setRideDate(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
          </div>

          {/* Direction Mode (Both legs vs single) */}
          <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Commute Legs to Schedule</label>
            <select className="etms-select" value={directionMode} onChange={(e) => setDirectionMode(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }}>
              <option value="both">Both Legs (Morning Pickup IN + Evening Drop OUT)</option>
              <option value="login">Login Only (Pickup from Home)</option>
              <option value="logout">Logout Only (Drop-off from Office)</option>
            </select>
          </div>

          {/* Registered Pickup Point */}
          <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
            <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Pickup / Stop Location</label>
            <input className="etms-input" value={pickupPoint} onChange={(e) => setPickupPoint(e.target.value)} placeholder="Auto-filled from Employee Master" style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
          </div>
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
      maxWidth={680}
      actions={
        <button className="btn" style={{ background: "var(--text-1)", color: "var(--surface)", fontWeight: 700, padding: "8px 20px" }} onClick={handleGrant} disabled={busy || !empId}>
          {busy ? "Saving…" : "Save Leave"}
        </button>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 16 }}>
        <div style={{ gridColumn: "span 2", display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)" }}>Employee *</label>
          <select className="etms-select" value={empId} onChange={(e) => setEmpId(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36, textOverflow: "ellipsis" }}>
            <option value="">-- Choose Employee ({employeeList.length} total) --</option>
            {employeeList.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} ({e.emp_code}) · {e.department || "No Dept"}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>From Date</label>
          <input type="date" className="etms-input" value={fromDate} onChange={(e) => setFromDate(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>To Date</label>
          <input type="date" className="etms-input" value={toDate} onChange={(e) => setToDate(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Leave Type</label>
          <select className="etms-select" value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }}>
            <option value="annual_leave">Annual / Casual Leave</option>
            <option value="sick_leave">Sick Leave</option>
            <option value="work_from_home">Work From Home (WFH)</option>
            <option value="non_travel">Non-Travel Request</option>
          </select>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, margin: 0 }}>
          <label style={{ fontSize: 12, fontWeight: 650, color: "var(--text-1)" }}>Reason / Note</label>
          <input className="etms-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Out of station" style={{ width: "100%", minWidth: 0, boxSizing: "border-box", height: 36 }} />
        </div>
      </div>
      <div style={{ marginTop: 14, padding: "10px 14px", background: "var(--surface-2)", borderRadius: 6, border: "1px solid var(--line)", fontSize: 11.5, color: "var(--text-2)", lineHeight: 1.4 }}>
        ℹ️ During this date window, the employee will automatically be excluded from cab roster generation to prevent empty vehicle runs.
      </div>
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
      maxWidth={620}
      actions={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn"
            style={{ background: "var(--bad)", color: "var(--surface)", fontWeight: 700, padding: "8px 18px" }}
            onClick={onConfirm}
          >
            Authorize Supervisor Override &amp; Cancel
          </button>
        </>
      }
    >
      <div style={{ background: "var(--bad-50, rgba(217, 54, 62, 0.08))", border: "1px solid var(--bad-50, rgba(217, 54, 62, 0.15))", borderRadius: 8, padding: 14, marginBottom: 16 }}>
        <div style={{ fontWeight: 800, color: "var(--bad)", fontSize: 13, marginBottom: 4 }}>
          Security Notice: Shift Starts in Less Than 2 Hours
        </div>
        <div style={{ fontSize: 12, color: "var(--bad)", lineHeight: 1.4 }}>
          MoveInSync Policy: Normal cancellations are locked 120 minutes prior to shift start to prevent routing disruptions and cab re-allocation delays.
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
        <label style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)" }}>Supervisor Override Reason (Audited)</label>
        <input
          className="etms-input"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Employee informed illness, manager approved"
          style={{ width: "100%", boxSizing: "border-box", minWidth: 0, height: 36 }}
        />
      </div>
    </Modal>
  );
}