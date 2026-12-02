import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import * as XLSX from "xlsx";
import { api } from "../../api.js";
import EtmsSmartCalendar from "./EtmsSmartCalendar.jsx";
import { useAsync, Modal } from "../../components/bits.jsx";
import { useCustomer, CustomerBar, statusPill, EscortPill, VehicleBadge, fmtPhone } from "./_shared.jsx";
import {
  SvgCar,
  SvgUser,
  SvgPin,
  SvgPhone,
  SvgShield,
  SvgBolt,
  SvgBuilding,
  SvgCheck,
  SvgMap,
  SvgClock,
  SvgSearch,
  SvgTable,
  SvgGrid,
  SvgUpload,
  SvgCalendar,
} from "./components/DispatcherIcons.jsx";
import RoutePlanningLedger from "./components/RoutePlanningLedger.jsx";
import RoutePlanningInspector from "./components/RoutePlanningInspector.jsx";
const RouteExportStudioLazy = lazy(() => import("./components/RouteExportStudio.jsx"));
const RouteExportStudio = (props) => (
  <Suspense fallback={null}><RouteExportStudioLazy {...props} /></Suspense>
);
const DayDemandMatrixModalLazy = lazy(() => import("./components/DayDemandMatrixModal.jsx"));
const DayDemandMatrixModal = (props) => (
  <Suspense fallback={null}><DayDemandMatrixModalLazy {...props} /></Suspense>
);
import { formatShiftLabel, EtmsShiftDropdown } from "./components/shiftUtils.jsx";
import "./etms.css";

const today = () => new Date().toISOString().slice(0, 10);

function shiftDateStr(dateStr, deltaDays) {
  if (!dateStr) return new Date().toISOString().slice(0, 10);
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function formatTime12(t) {
  if (!t) return "-";
  if (typeof t === "string" && (t.includes("AM") || t.includes("PM"))) return t;
  const parts = String(t).split(":");
  if (parts.length >= 2) {
    let h = parseInt(parts[0], 10);
    const m = parts[1];
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return `${String(h).padStart(2, "0")}:${m} ${ampm}`;
  }
  return t;
}

const ROUTE_COLORS = [
  { stroke: "#ea580c", bg: "rgba(234, 88, 12, 0.08)", border: "#fdba74" },
  { stroke: "#2563eb", bg: "rgba(37, 99, 235, 0.08)", border: "#93c5fd" },
  { stroke: "#16a34a", bg: "rgba(22, 163, 74, 0.08)", border: "#86efac" },
  { stroke: "#9333ea", bg: "rgba(147, 51, 234, 0.08)", border: "#d8b4fe" },
  { stroke: "#0891b2", bg: "rgba(8, 145, 178, 0.08)", border: "#67e8f9" },
];

export function isRosterRideLapsed(r, defaultShift) {
  if (!r?.ride_date) return false;
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  if (r.ride_date < todayStr) return true;
  if (r.ride_date > todayStr) return false;

  const s = r.etms_shift || defaultShift;
  const timeStr = r.direction === "login" ? (s?.login_time || "10:00:00") : (s?.logout_time || "19:00:00");
  const parts = String(timeStr).split(":");
  const h = parseInt(parts[0], 10) || 0;
  const m = parseInt(parts[1], 10) || 0;
  const shiftDt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0);
  return now.getTime() > shiftDt.getTime();
}

export function getRosterTimeBadge(r, defaultShift) {
  if (!r?.ride_date) return null;
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const s = r.etms_shift || defaultShift;
  const isLogin = r.direction === "login";
  const timeStr = isLogin ? (s?.login_time || "10:00:00") : (s?.logout_time || "19:00:00");
  const parts = String(timeStr).split(":");
  const h = parseInt(parts[0], 10) || 0;
  const m = parseInt(parts[1], 10) || 0;

  if (r.ride_date < todayStr) {
    return { isPast: true, text: "Past Date", bg: "rgba(220, 38, 38, 0.08)", color: "#dc2626" };
  }
  if (r.ride_date > todayStr) {
    return { isPast: false, text: "Upcoming Date", bg: "rgba(2, 132, 199, 0.08)", color: "#0284c7" };
  }

  // Today
  const shiftDt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0);
  const diffMs = shiftDt.getTime() - now.getTime();
  const diffMins = Math.round(diffMs / (60 * 1000));

  if (diffMins <= 0) {
    const elapsedHrs = Math.floor(Math.abs(diffMins) / 60);
    const elapsedMins = Math.abs(diffMins) % 60;
    const elapsedStr = elapsedHrs > 0 ? `${elapsedHrs}h ${elapsedMins}m ago` : `${elapsedMins}m ago`;
    return { isPast: true, text: `Time Over (${elapsedStr})`, bg: "rgba(220, 38, 38, 0.08)", color: "#dc2626" };
  }

  const leftHrs = Math.floor(diffMins / 60);
  const leftMins = diffMins % 60;
  const leftStr = leftHrs > 0 ? `${leftHrs}h ${leftMins}m left` : `${leftMins}m left`;
  return { isPast: false, text: `Ready · ${leftStr}`, bg: "rgba(16, 185, 129, 0.08)", color: "#059669" };
}

export default function EtmsRoutePlanning() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const cust = useCustomer();

  const [date, setDateState] = useState(() => {
    return (
      (searchParams.get("date") && searchParams.get("date") !== "all" ? searchParams.get("date") : null) ||
      localStorage.getItem("etms_active_date") ||
      "2026-12-11"
    );
  });
  const setDate = (newD) => {
    setDateState(newD);
    if (newD && newD !== "all") {
      try { localStorage.setItem("etms_active_date", newD); } catch (_) {}
    }
  };

  const [siteId, setSiteId] = useState(null);

  const [shiftId, setShiftIdState] = useState(() => {
    const s = searchParams.get("shift_id");
    if (s && s !== "all") return Number(s);
    const saved = localStorage.getItem("etms_active_shift");
    if (saved && saved !== "all") return Number(saved);
    return "all";
  });
  const setShiftId = (newShift) => {
    setShiftIdState(newShift);
    try { localStorage.setItem("etms_active_shift", String(newShift)); } catch (_) {}
  };

  const [direction, setDirectionState] = useState(() => {
    return (
      searchParams.get("direction") ||
      localStorage.getItem("etms_active_direction") ||
      "all"
    );
  });
  const setDirection = (newDir) => {
    setDirectionState(newDir);
    try { localStorage.setItem("etms_active_direction", newDir); } catch (_) {}
  };

  const savedFleetCfg = (() => {
    try {
      const raw = localStorage.getItem("etms_fleet_config_v1");
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  })();

  const [maxSeats, setMaxSeats] = useState(() => savedFleetCfg?.maxSeats || "auto");
  const [showFleetModal, setShowFleetModal] = useState(false);
  const [fleetMode, setFleetMode] = useState("mix"); // "mix" (allowed sizes) | "inventory" (exact stock count)
  const [fleetMix, setFleetMix] = useState(() => Array.isArray(savedFleetCfg?.fleetMix) ? savedFleetCfg.fleetMix : [12, 8, 4]);
  const [customSeaters, setCustomSeaters] = useState(() => Array.isArray(savedFleetCfg?.customSeaters) ? savedFleetCfg.customSeaters : [4, 6, 7, 8, 12]);
  const [newSeaterInput, setNewSeaterInput] = useState("");
  const [fleetInventory, setFleetInventory] = useState(() => (savedFleetCfg?.fleetInventory && typeof savedFleetCfg.fleetInventory === "object") ? savedFleetCfg.fleetInventory : { 12: 2, 8: 3, 7: 4, 6: 4, 4: 5 });

  useEffect(() => {
    try {
      localStorage.setItem("etms_fleet_config_v1", JSON.stringify({
        maxSeats,
        fleetMix,
        customSeaters,
        fleetInventory,
      }));
    } catch {}
  }, [maxSeats, fleetMix, customSeaters, fleetInventory]);
  const [showOverflowDrawer, setShowOverflowDrawer] = useState(false);
  const [selectedOutlierIds, setSelectedOutlierIds] = useState(() => new Set());
  const [assignModalState, setAssignModalState] = useState(null); // Collapsible smart alert for spillover demand
  const dateInputRef = useRef(null);
  const [showSizingCalc, setShowSizingCalc] = useState(false);
  const [calcEmployees, setCalcEmployees] = useState(1000);
  const [calcAbsence, setCalcAbsence] = useState(12);
  const [calcAvgCap, setCalcAvgCap] = useState(5.2);
  const [calcTurnaround, setCalcTurnaround] = useState(2.0);
  const [calcStandby, setCalcStandby] = useState(10);

  useEffect(() => {
    const d = searchParams.get("date");
    if (d && d !== "all") {
      setDateState(d);
      try { localStorage.setItem("etms_active_date", d); } catch (_) {}
    }
    const s = searchParams.get("shift_id");
    if (s) {
      const parsedS = s === "all" ? "all" : Number(s);
      setShiftIdState(parsedS);
      try { localStorage.setItem("etms_active_shift", String(parsedS)); } catch (_) {}
    }
    const dir = searchParams.get("direction");
    if (dir) {
      setDirectionState(dir);
      try { localStorage.setItem("etms_active_direction", dir); } catch (_) {}
    }
    const rawEmp = searchParams.get("emp_ids");
    if (rawEmp) {
      setEmpFilter(rawEmp.split(",").map(Number).filter(Boolean));
    }
  }, [searchParams]);

  const [empFilter, setEmpFilter] = useState(() => {
    const raw = searchParams.get("emp_ids") || localStorage.getItem("etms_route_planning_emp_filter");
    return raw ? raw.split(",").map(Number).filter(Boolean) : null;
  });

  const [optimizing, setOptimizing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [plan, setPlan] = useState(null);
  const [err, setErr] = useState("");
  const [successInfo, setSuccessInfo] = useState(null);
  const [splittingCorridor, setSplittingCorridor] = useState(false);

  // Storage key for keeping uncommitted AI route plan persistent across page refreshes and navigation
  const planStorageKey = useMemo(() => {
    if (!cust.customerId || !siteId || !date) return null;
    return `zenia_etms_draft_plan_${cust.customerId}_${siteId}_${date}_${direction}_${shiftId}`;
  }, [cust.customerId, siteId, date, direction, shiftId]);

  const [restoredFromDraft, setRestoredFromDraft] = useState(false);

  // Auto-save draft plan when it changes (routes, re-assignments, stops)
  useEffect(() => {
    if (!planStorageKey) return;
    if (plan && !plan.is_allocated_view && plan.routes?.length) {
      try {
        localStorage.setItem(planStorageKey, JSON.stringify(plan));
      } catch (e) {
        console.warn("Could not save draft plan to storage", e);
      }
    }
  }, [plan, planStorageKey]);

  // Restore draft plan on load or filter switch if exists
  useEffect(() => {
    if (!planStorageKey || plan) return;
    try {
      const saved = localStorage.getItem(planStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.routes?.length) {
          setPlan(parsed);
          setRestoredFromDraft(true);
        }
      }
    } catch (e) {
      console.warn("Could not restore draft plan", e);
    }
  }, [planStorageKey]);

  const handleDiscardPlan = () => {
    if (planStorageKey) {
      try { localStorage.removeItem(planStorageKey); } catch (_) {}
    }
    setPlan(null);
    setRestoredFromDraft(false);
    setSuccessInfo(null);
    setErr("");
  };

  // Pre-routing Roster Demand Table: Pagination & Search State
  const [demandPage, setDemandPage] = useState(1);
  const [demandPageSize, setDemandPageSize] = useState(25);
  const [demandSearch, setDemandSearch] = useState("");

  // Reset pagination when filter criteria change
  useEffect(() => {
    setDemandPage(1);
  }, [direction, shiftId, date, demandSearch]);

  // Smart Layout & Triage State
  const [selectedRouteIdx, setSelectedRouteIdx] = useState(0);
  const [hoveredStop, setHoveredStop] = useState(null);
  const [mapMode, setMapMode] = useState("street"); // "street" (Leaflet real map) | "topo" (SVG grid)
  const [viewMode, setViewMode] = useState("roster"); // "roster" (Unassigned default) | "split" (Corridors & Map) | "table"
  const [isLedgerCollapsed, setIsLedgerCollapsed] = useState(false);
  const [filterException, setFilterException] = useState("all"); // "all" | "escort" | "low_occupancy" | "long_transit"
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRoutesForBatch, setSelectedRoutesForBatch] = useState(new Set());
  const [demandMatrixOpen, setDemandMatrixOpen] = useState(false);
  const [showExportStudio, setShowExportStudio] = useState(false);

  // Fetch sites for this client
  const sites = useAsync(
    () => (cust.customerId ? api(`/etms/sites?customer_id=${cust.customerId}`) : Promise.resolve({ sites: [] })),
    [cust.customerId]
  );

  // Auto-select first site or reset if current siteId is invalid for this customer
  useEffect(() => {
    if (sites.data?.sites?.length) {
      const siteExists = sites.data.sites.some((s) => s.id === siteId);
      if (!siteId || !siteExists) {
        setSiteId(sites.data.sites[0].id);
      }
    }
  }, [sites.data, siteId]);

  // Fetch shifts for selected site & customer strictly
  const shifts = useAsync(
    () => (siteId && cust.customerId ? api(`/etms/shifts?site_id=${siteId}&customer_id=${cust.customerId}`) : Promise.resolve({ shifts: [] })),
    [siteId, cust.customerId]
  );

  // Ensure selected shift is valid, but preserve "all" as default
  useEffect(() => {
    if (shifts.data?.shifts?.length) {
      if (shiftId && shiftId !== "all") {
        const shiftExists = shifts.data.shifts.some((s) => s.id === Number(shiftId));
        if (!shiftExists) setShiftId("all");
      }
    }
  }, [shifts.data, shiftId]);

  // Fetch full day's roster demand to power Commute Legs & Matrix
  const dayRoster = useAsync(
    () => (siteId && cust.customerId ? api(`/etms/roster?customer_id=${cust.customerId}&site_id=${siteId}&from=${date}&to=${date}`) : Promise.resolve({ roster: [] })),
    [siteId, cust.customerId, date, successInfo]
  );

  // Fetch active fleet & drivers for manual re-assignment dropdowns
  const fleetComp = useAsync(() => api("/etms/compliance/fleet"), []);
  const availableVehiclesList = fleetComp.data?.vehicles || [];
  const availableDriversList = fleetComp.data?.drivers || [];

  // Fetch existing day trips to show dispatcher what is already allocated (excluding cancelled)
  const existingDayTrips = useAsync(
    () => (siteId && cust.customerId ? api(`/etms/trips?customer_id=${cust.customerId}&site_id=${siteId}&ride_date=${date}&status=planned,allocated,dispatched,on_trip,completed`) : Promise.resolve({ trips: [] })),
    [siteId, cust.customerId, date, successInfo]
  );

  // Fetch unassigned roster lines to show real-time pending demand for selected shift
  const roster = useAsync(
    () => {
      if (!siteId || !cust.customerId) return Promise.resolve({ roster: [] });
      if (shiftId === "all") {
        return api(`/etms/roster?customer_id=${cust.customerId}&site_id=${siteId}&from=${date}&to=${date}`);
      }
      return api(`/etms/roster?customer_id=${cust.customerId}&site_id=${siteId}&shift_id=${shiftId}&from=${date}&to=${date}`);
    },
    [siteId, cust.customerId, shiftId, date, direction, successInfo]
  );

  const unassigned = useMemo(() => {
    return (roster.data?.roster || []).filter((r) => {
      if (r.trip_id || r.status === "cancelled") return false;
      if (shiftId && shiftId !== "all" && r.shift_id !== Number(shiftId)) return false;
      if (direction && direction !== "all" && r.direction !== direction) return false;
      if (empFilter && empFilter.length > 0) {
        const empId = Number(r.employee_id || r.etms_employee?.id);
        if (!empFilter.includes(empId)) return false;
      }
      return true;
    });
  }, [roster.data, shiftId, direction, empFilter]);

  const selectedShift = (shifts.data?.shifts || []).find((s) => s.id === Number(shiftId));

  // Separate active routable demand from lapsed (time over) demand based on real-time clock
  const lapsedUnassigned = useMemo(() => {
    return unassigned.filter((r) => isRosterRideLapsed(r, (shifts.data?.shifts || []).find((s) => s.id === r.shift_id) || selectedShift));
  }, [unassigned, shifts.data, selectedShift]);

  const unassignedDropCount = useMemo(() => {
    return (dayRoster.data?.roster || []).filter(
      (r) => !r.trip_id && r.status !== "cancelled" && r.direction === "logout" && (shiftId === "all" || !shiftId || r.shift_id === Number(shiftId)) && !isRosterRideLapsed(r, (shifts.data?.shifts || []).find((s) => s.id === r.shift_id))
    ).length;
  }, [dayRoster.data, shifts.data, shiftId]);

  const unassignedLoginCount = useMemo(() => {
    return (dayRoster.data?.roster || []).filter(
      (r) => !r.trip_id && r.status !== "cancelled" && r.direction === "login" && (shiftId === "all" || !shiftId || r.shift_id === Number(shiftId)) && !isRosterRideLapsed(r, (shifts.data?.shifts || []).find((s) => s.id === r.shift_id))
    ).length;
  }, [dayRoster.data, shifts.data, shiftId]);

  const campusName = useMemo(() => {
    return (sites.data?.sites || []).find((s) => s.id === siteId)?.name || "Vishva Enterprise - Adalaj Corporate Campus";
  }, [sites.data, siteId]);

  // Group unassigned rides by Employee & Date for clean dual-leg commute roster display
  const groupedDemand = useMemo(() => {
    const list = dayRoster.data?.roster || [];
    const shiftList = shifts.data?.shifts || [];
    const map = new Map();

    list.forEach((r) => {
      if (r.trip_id || r.status === "cancelled") return;
      if (shiftId && shiftId !== "all" && r.shift_id !== Number(shiftId)) return;

      const empId = r.employee_id || r.etms_employee?.id;
      const key = `${empId}_${r.ride_date || date}`;

      if (!map.has(key)) {
        map.set(key, {
          key,
          id: r.id,
          employee_id: empId,
          employee: r.etms_employee,
          ride_date: r.ride_date || date,
          shift: r.etms_shift || shiftList.find((sh) => sh.id === r.shift_id) || selectedShift || {},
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

    let rows = Array.from(map.values());
    if (direction === "login") {
      rows = rows.filter((row) => !!row.loginRoster);
    } else if (direction === "logout") {
      rows = rows.filter((row) => !!row.logoutRoster);
    }
    if (empFilter && empFilter.length > 0) {
      rows = rows.filter((row) => empFilter.includes(Number(row.employee_id || row.employee?.id)));
    }

    return rows.sort((a, b) => {
      const codeA = a.employee?.emp_code || String(a.employee_id);
      const codeB = b.employee?.emp_code || String(b.employee_id);
      return codeA.localeCompare(codeB, undefined, { numeric: true });
    });
  }, [dayRoster.data, shifts.data, shiftId, direction, selectedShift, date]);

  const filteredDemand = useMemo(() => {
    let list = groupedDemand;
    if (demandSearch.trim()) {
      const q = demandSearch.toLowerCase();
      list = list.filter((row) => {
        const emp = row.employee || {};
        const name = String(emp.name || "").toLowerCase();
        const code = String(emp.emp_code || row.employee_id || "").toLowerCase();
        const dept = String(emp.department || "").toLowerCase();
        const phone = String(emp.phone || "").toLowerCase();
        const addr = String(row.loginRoster?.pickup_point || row.logoutRoster?.pickup_point || emp.pickup_point || emp.home_address || "").toLowerCase();
        const sCode = String(row.shift?.code || "").toLowerCase();
        return name.includes(q) || code.includes(q) || dept.includes(q) || phone.includes(q) || addr.includes(q) || sCode.includes(q);
      });
    }
    return list;
  }, [groupedDemand, demandSearch]);

  const totalDemandPages = Math.max(1, Math.ceil(filteredDemand.length / demandPageSize));
  const paginatedDemand = useMemo(() => {
    const start = (demandPage - 1) * demandPageSize;
    return filteredDemand.slice(start, start + demandPageSize);
  }, [filteredDemand, demandPage, demandPageSize]);

  // Dynamic Commute Legs Calculation based on Real Database Roster
  const allShifts = shifts.data?.shifts || [];
  const allRosterRides = dayRoster.data?.roster || [];
  const totalDayPax = allRosterRides.length;
  const unassignedRides = allRosterRides.filter((r) => !r.trip_id && r.status !== "cancelled");
  const totalUnassignedDay = unassignedRides.length;

  const countsByShiftId = useMemo(() => {
    const m = {};
    allRosterRides.forEach((r) => {
      if (r.shift_id) m[r.shift_id] = (m[r.shift_id] || 0) + 1;
    });
    return m;
  }, [allRosterRides]);

  // Derive Allocated Plan from existing day trips so dispatched corridors are visible even with 0 pending demand
  const allocatedPlan = useMemo(() => {
    const rawTrips = existingDayTrips.data?.trips || [];
    if (!rawTrips.length) return null;

    const filteredTrips = rawTrips.filter((t) => {
      if (direction && direction !== "all" && t.direction && t.direction !== "all" && t.direction !== direction) return false;
      if (shiftId && shiftId !== "all" && t.shift_id !== Number(shiftId)) return false;
      return true;
    });

    if (!filteredTrips.length) return null;

    let totalPax = 0;
    let totalKm = 0;
    let totalMins = 0;

    const routes = filteredTrips.map((t, idx) => {
      const stops = (t.etms_trip_stops || []).map((s) => ({
        id: s.id,
        stop_id: s.id,
        seq: s.seq,
        kind: s.kind,
        employee_id: s.employee_id,
        name: s.etms_employee?.name || `Passenger #${s.seq}`,
        emp_code: s.etms_employee?.emp_code,
        phone: s.etms_employee?.phone,
        gender: s.etms_employee?.gender || (s.is_female ? "F" : "M"),
        is_female: !!(s.is_female || s.etms_employee?.gender === "F"),
        point_addr: s.point_addr,
        address: s.point_addr || s.address,
        lat: Number(s.lat) || (t.etms_site?.lat ? Number(t.etms_site.lat) : 23.1857),
        lng: Number(s.lng) || (t.etms_site?.lng ? Number(t.etms_site.lng) : 72.6183),
        boarding_status: s.boarding_status,
        eta: (() => {
          if (s.eta) {
            const str = String(s.eta).trim();
            if (/^\d{1,2}:\d{2}(\s?[AP]M)?$/i.test(str)) return str;
            const d = new Date(str);
            if (!Number.isNaN(d.getTime())) {
              return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
            }
          }
          return t.etms_shift ? (t.direction === "login" ? formatTime12(t.etms_shift.login_time) : formatTime12(t.etms_shift.logout_time)) : "-";
        })(),
      }));

      const routePax = stops.length || t.seats_filled || 0;
      totalPax += routePax;

      const km = Number(t.distance_km) || Math.round((stops.length * 5.5 + 8) * 10) / 10;
      const mins = Number(t.duration_mins) || Math.round(km * 2.2 + stops.length * 4);
      totalKm += km;
      totalMins += mins;

      const rawNote = t.notes && !t.notes.startsWith("{") ? t.notes : null;
      const isGenericNote = !rawNote || /ahmedabad main corridor|gandhinagar city corridor/i.test(rawNote);
      const terminalLocality = (stops[stops.length - 1]?.point_addr || stops[0]?.point_addr || "").split(",")[0]?.trim() || `Corridor #${t.id}`;
      const shiftTm = (t.shift?.logout_time || t.shift?.login_time || "").slice(0, 5);
      const corridorName = isGenericNote
        ? `C-${String(idx + 1).padStart(2, "0")} · ${terminalLocality}${shiftTm ? ` (${shiftTm})` : ""}`
        : rawNote;

      return {
        route_index: idx + 1,
        route_name: corridorName,
        corridor_name: corridorName,
        direction: t.direction,
        shift_id: t.shift_id,
        shift_code: t.etms_shift?.code,
        shift_name: t.etms_shift?.name,
        distance_km: km,
        est_duration_mins: mins,
        seats_capacity: t.fleet_vehicle?.seats || t.seats_total || 6,
        seats_assigned: routePax,
        is_allocated: true,
        trip_id: t.id,
        trip_status: t.status,
        suggested_vehicle: t.fleet_vehicle ? {
          id: t.fleet_vehicle.id,
          registration_number: t.fleet_vehicle.registration_number,
          brand_model: t.fleet_vehicle.brand_model,
          seats: t.fleet_vehicle.seats,
          vehicle_class: t.fleet_vehicle.vehicle_class,
        } : null,
        suggested_driver: t.driver ? {
          id: t.driver.id,
          name: t.driver.name,
          phone: t.driver.phone_number,
          vehicle_label: t.driver.vehicle_label,
        } : null,
        stops,
      };
    });

    const firstSite = rawTrips[0]?.etms_site || (sites.data?.sites || []).find((s) => s.id === siteId);

    return {
      is_allocated_view: true,
      summary: {
        total_employees: totalPax,
        total_routes: routes.length,
        total_distance_km: Math.round(totalKm * 10) / 10,
        total_duration_mins: totalMins,
        co2_saved_kg: Math.round(totalPax * 3.8 * 10) / 10,
      },
      site: {
        id: firstSite?.id || siteId,
        name: firstSite?.name || "Corporate Hub",
        address: firstSite?.address,
        lat: Number(firstSite?.lat) || 23.1857,
        lng: Number(firstSite?.lng) || 72.6183,
      },
      ride_date: date,
      direction: direction || "all",
      routes,
    };
  }, [existingDayTrips.data, sites.data, siteId, date, direction, shiftId]);

  const activePlan = plan || allocatedPlan;

  const routedEmployeeSet = useMemo(() => {
    const set = new Set();
    (activePlan?.routes || []).forEach((rt) => {
      (rt.stops || []).forEach((st) => {
        if (st.employee_id) set.add(`id:${st.employee_id}`);
        if (st.id) set.add(`id:${st.id}`);
        if (st.emp_code) set.add(`code:${String(st.emp_code).toUpperCase()}`);
      });
    });
    return set;
  }, [activePlan?.routes]);

  const overflowEmployeeSet = useMemo(() => {
    const set = new Set();
    (activePlan?.overflow_employees || []).forEach((o) => {
      if (o.employee_id) set.add(`id:${o.employee_id}`);
      if (o.id) set.add(`id:${o.id}`);
      if (o.emp_code) set.add(`code:${String(o.emp_code).toUpperCase()}`);
    });
    return set;
  }, [activePlan?.overflow_employees]);

  const activeUnassigned = useMemo(() => {
    return unassigned.filter((r) => {
      const idKey = `id:${r.employee_id || r.id}`;
      const codeKey = r.emp_code ? `code:${String(r.emp_code).toUpperCase()}` : "";
      if (routedEmployeeSet.has(idKey) || (codeKey && routedEmployeeSet.has(codeKey))) return false;
      if (overflowEmployeeSet.has(idKey) || (codeKey && overflowEmployeeSet.has(codeKey))) return false;
      return !isRosterRideLapsed(r, (shifts.data?.shifts || []).find((s) => s.id === r.shift_id) || selectedShift);
    });
  }, [unassigned, routedEmployeeSet, overflowEmployeeSet, shifts.data, selectedShift]);



  // Detect any corridor exceeding vehicle capacity in the current plan / ledger
  const overloadedRoute = useMemo(() => {
    if (!activePlan?.routes?.length) return null;
    return (
      activePlan.routes.find((r) => {
        const assigned = r.seats_assigned || (r.stops || []).length || 0;
        const cap = r.seats_capacity || r.suggested_vehicle?.seats || 6;
        return assigned > cap;
      }) || null
    );
  }, [activePlan]);

  const overloadPax = overloadedRoute
    ? (overloadedRoute.seats_assigned || (overloadedRoute.stops || []).length || 0) -
      (overloadedRoute.seats_capacity || overloadedRoute.suggested_vehicle?.seats || 6)
    : 0;

  // Collision detection across corridors in current active plan
  const planConflictSummary = useMemo(() => {
    if (!activePlan?.routes || activePlan?.routes.length < 2) return null;
    const seenDrvs = new Map();
    const seenVehs = new Map();
    for (const r of activePlan.routes) {
      if (r.suggested_driver?.id) {
        if (seenDrvs.has(r.suggested_driver.id)) {
          return `Driver Collision: ${r.suggested_driver.name} is assigned to both Corridor ${seenDrvs.get(r.suggested_driver.id)} and Corridor ${r.route_index}! A chauffeur cannot drive two cabs at once.`;
        }
        seenDrvs.set(r.suggested_driver.id, r.route_index);
      }
      if (r.suggested_vehicle?.id) {
        if (seenVehs.has(r.suggested_vehicle.id)) {
          return `Vehicle Collision: ${r.suggested_vehicle.registration_number} is assigned to both Corridor ${seenVehs.get(r.suggested_vehicle.id)} and Corridor ${r.route_index}!`;
        }
        seenVehs.set(r.suggested_vehicle.id, r.route_index);
      }
    }
    return null;
  }, [activePlan?.routes]);

  // Commute selectors are now integrated into the primary selector toolbar

  // Date Stepper Handlers
  const handlePrevDay = () => {
    setDate((prev) => shiftDateStr(prev, -1));
    setPlan(null);
    setErr("");
  };

  const handleNextDay = () => {
    setDate((prev) => shiftDateStr(prev, 1));
    setPlan(null);
    setErr("");
  };

  const handleToday = () => {
    setDate(new Date().toISOString().slice(0, 10));
    setPlan(null);
    setErr("");
  };

  // Shift selection with auto direction sync
  const handleSelectShift = (newShiftId, autoDir) => {
    setShiftId(newShiftId);
    if (autoDir) {
      setDirection(autoDir);
    } else if (newShiftId !== "all") {
      const sh = (shifts.data?.shifts || []).find((s) => s.id === Number(newShiftId));
      if (sh) {
        if (sh.code?.includes("-OUT") || sh.direction === "logout") {
          setDirection("logout");
        } else if (sh.code?.includes("-IN") || sh.direction === "login") {
          setDirection("login");
        }
      }
    }
    setPlan(null);
    setErr("");
  };

  // Full-Day Multi-Shift Master Optimizer
  const handleOptimizeAll = async () => {
    if (!cust.customerId || !siteId) {
      setErr("Please select Client and Site to run full-day optimizer.");
      return;
    }
    setErr("");
    setSuccessInfo(null);
    setOptimizing(true);
    setShiftId("all");
    try {
      const activeMix = maxSeats === "custom_mix"
        ? fleetMix
        : null;
      // Always pass the configured garage inventory so multi-trip rotation strictly respects vehicle counts!
      const activeInventory = fleetInventory;

      const res = await api("/etms/routes/optimize", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: siteId,
          shift_id: "all",
          ride_date: date,
          direction: direction || "all",
          max_seats: maxSeats === "auto" || maxSeats === "custom_mix" ? "auto" : Number(maxSeats),
          fleet_mix: activeMix,
          fleet_inventory: activeInventory,
        },
      });
      if (!res.ok) throw new Error(res.message || "Full-day route optimization failed");
      setPlan(res);
      setSelectedRouteIdx(0);
      setFilterException("all");
      setSearchQuery("");
      setSelectedRoutesForBatch(new Set());
    } catch (e) {
      setErr(e.message);
    } finally {
      setOptimizing(false);
    }
  };

  // Run AI Optimization
  const handleOptimize = async () => {
    if (!cust.customerId || !siteId || !shiftId) {
      setErr("Please select Client, Site, and Shift to run optimizer.");
      return;
    }
    if (!activeUnassigned.length) {
      setErr("Zero upcoming roster demand found. Shift departure times that have already elapsed today cannot be auto-routed.");
      return;
    }
    if (shiftId === "all") {
      return handleOptimizeAll();
    }
    setErr("");
    setSuccessInfo(null);
    setOptimizing(true);
    try {
      const activeMix = maxSeats === "custom_mix"
        ? fleetMix
        : null;
      // Always pass the configured garage inventory so multi-trip rotation strictly respects vehicle counts!
      const activeInventory = fleetInventory;

      const optBody = {
        customer_id: cust.customerId,
        site_id: siteId,
        shift_id: shiftId,
        ride_date: date,
        direction,
        max_seats: maxSeats === "auto" || maxSeats === "custom_mix" ? "auto" : Number(maxSeats),
        fleet_mix: activeMix,
        fleet_inventory: activeInventory,
      };
      if (empFilter && empFilter.length > 0) {
        optBody.employee_ids = empFilter;
      }
      const res = await api("/etms/routes/optimize", {
        method: "POST",
        body: optBody,
      });
      if (!res.ok) throw new Error(res.message || "Route optimization failed");
      setPlan(res);
      setViewMode("split");
      setSelectedRouteIdx(0);
      setFilterException("all");
      setSearchQuery("");
      setSelectedRoutesForBatch(new Set());
    } catch (e) {
      setErr(e.message);
    } finally {
      setOptimizing(false);
    }
  };

  // Commit and Dispatch (Single route or batch routes -> sends to Cab Allocation Desk)
  const handleCommit = async (routesToCommit = null) => {
    const routes = routesToCommit || plan?.routes;
    if (!routes || !routes.length) return;

    // 1. Capacity validation
    for (const r of routes) {
      const assigned = r.seats_assigned || (r.stops || []).length || 0;
      const capacity = r.seats_capacity || r.suggested_vehicle?.seats || 8;
      if (assigned > capacity) {
        setErr(`[Overcapacity] Corridor ${r.route_index}: ${assigned} passengers assigned exceeds ${capacity} seats capacity! Please re-cluster or split corridor.`);
        return;
      }
    }

    // 2. Collision check ONLY IF physical vehicles/drivers were explicitly selected
    const seenVehicles = new Map();
    const seenDrivers = new Map();
    for (const r of routes) {
      const vehId = r.suggested_vehicle?.id;
      const drvId = r.suggested_driver?.id;
      if (vehId) {
        if (seenVehicles.has(vehId)) {
          setErr(`[Vehicle Collision] Physical vehicle ${r.suggested_vehicle.registration_number} is assigned to multiple corridors (${seenVehicles.get(vehId)} & ${r.route_index}).`);
          return;
        }
        seenVehicles.set(vehId, r.route_index);
      }
      if (drvId) {
        if (seenDrivers.has(drvId)) {
          setErr(`[Driver Collision] Chauffeur ${r.suggested_driver.name} is assigned to multiple corridors (${seenDrivers.get(drvId)} & ${r.route_index}).`);
          return;
        }
        seenDrivers.set(drvId, r.route_index);
      }
    }

    setCommitting(true);
    setErr("");
    try {
      const res = await api("/etms/routes/commit", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: siteId,
          shift_id: shiftId,
          ride_date: date,
          direction,
          routes,
        },
      });
      if (!res.ok) throw new Error(res.message || "Failed to commit routes");
      if (planStorageKey) {
        try { localStorage.removeItem(planStorageKey); } catch (_) {}
      }
      setSuccessInfo({
        ...res,
        message: `Successfully approved ${res.trips?.length || routes.length} corridors! Redirecting to Cab Allocation Desk...`,
      });
      setPlan(null);
      setRestoredFromDraft(false);
      roster.reload?.();
      dayRoster.reload?.();
      existingDayTrips.reload?.();
      // Auto-navigate to Cab Allocation Desk to assign vehicles and drivers
      setTimeout(() => {
        navigate(`/w/corporate_live/cab-allocation?date=${date}`);
      }, 500);
    } catch (e) {
      setErr(e.message || "Failed to commit corridors");
      // Scroll to error if occurred
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setCommitting(false);
    }
  };

  // Re-assign Vehicle or Chauffeur on a proposed route (with conflict prevention)
  const handleUpdateRouteVehicleDriver = (routeIndex, { vehicle, driver }) => {
    setPlan((prev) => {
      if (!prev?.routes) return prev;

      // Collect drivers & vehicles used in other corridors to prevent collisions
      const usedDriverIds = new Set(
        prev.routes
          .filter((_, oIdx) => oIdx !== routeIndex && prev.routes[oIdx]?.route_index !== (routeIndex + 1))
          .map((oR) => oR.suggested_driver?.id)
          .filter(Boolean)
      );
      const usedVehicleIds = new Set(
        prev.routes
          .filter((_, oIdx) => oIdx !== routeIndex && prev.routes[oIdx]?.route_index !== (routeIndex + 1))
          .map((oR) => oR.suggested_vehicle?.id)
          .filter(Boolean)
      );

      const updated = prev.routes.map((r, idx) => {
        if (idx !== routeIndex && r.route_index !== (routeIndex + 1)) return r;
        const copy = { ...r };
        if (vehicle) {
          copy.suggested_vehicle = {
            id: vehicle.id,
            registration_number: vehicle.registration_number,
            brand_model: vehicle.brand_model,
            seats: vehicle.seats,
            label: `${vehicle.registration_number} · ${vehicle.brand_model || vehicle.vehicle_class || "Fleet Cab"}`,
          };
          if (vehicle.seats) copy.seats_capacity = vehicle.seats;

          // Auto-link driver ONLY IF that driver is not already assigned in another corridor
          if (!driver && vehicle.assigned_driver_id && availableDriversList?.length) {
            const isAssignedDrvFree = !usedDriverIds.has(vehicle.assigned_driver_id);
            const matchedDriver = isAssignedDrvFree
              ? availableDriversList.find((d) => d.id === vehicle.assigned_driver_id)
              : availableDriversList.find((d) => !usedDriverIds.has(d.id));

            if (matchedDriver) {
              copy.suggested_driver = {
                id: matchedDriver.id,
                name: matchedDriver.name,
                phone: matchedDriver.phone || matchedDriver.phone_number,
              };
            }
          }
        }
        if (driver) {
          copy.suggested_driver = {
            id: driver.id,
            name: driver.name,
            phone: driver.phone || driver.phone_number,
          };
          // Auto-link vehicle ONLY IF that vehicle is not already assigned in another corridor
          if (!vehicle && driver.assigned_vehicle_id && availableVehiclesList?.length) {
            const isAssignedVehFree = !usedVehicleIds.has(driver.assigned_vehicle_id);
            const matchedVeh = isAssignedVehFree
              ? availableVehiclesList.find((v) => v.id === driver.assigned_vehicle_id)
              : availableVehiclesList.find((v) => !usedVehicleIds.has(v.id));

            if (matchedVeh) {
              copy.suggested_vehicle = {
                id: matchedVeh.id,
                registration_number: matchedVeh.registration_number,
                brand_model: matchedVeh.brand_model,
                seats: matchedVeh.seats,
                label: `${matchedVeh.registration_number} · ${matchedVeh.brand_model || matchedVeh.vehicle_class || "Fleet Cab"}`,
              };
              if (matchedVeh.seats) copy.seats_capacity = matchedVeh.seats;
            }
          }
        }
        return copy;
      });
      return { ...prev, routes: updated };
    });
  };

  // 1-Click Cancel all allocated trips for the selected day
  const handleCancelDayTrips = async () => {
    const tripCount = existingDayTrips.data?.trips?.length || 0;
    if (!window.confirm(`Are you sure you want to cancel all ${tripCount} allocated trip(s) for ${date}? All passengers will be returned to unassigned demand.`)) return;
    try {
      setErr("");
      const res = await api("/etms/trips/cancel-day", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: siteId,
          ride_date: date,
        },
      });
      if (!res.ok) throw new Error(res.message || "Failed to cancel trips");
      setPlan(null);
      setSuccessInfo({
        created_count: 0,
        trips: [],
        message: res.message || "All trips cancelled and passengers returned to unassigned demand.",
      });
      roster.reload?.();
      dayRoster.reload?.();
      existingDayTrips.reload?.();
    } catch (e) {
      setErr(e.message);
    }
  };

  // 1-Click Smart Corridor Split (Solves Overcapacity by dividing stops into 2 balanced compliant corridors)
  const handleSplitCorridor = async (route) => {
    if (!route) return;
    const paxCount = route.seats_assigned || (route.stops || []).length || 0;
    if (paxCount <= 1) {
      alert("Cannot split a corridor with 1 or fewer passengers.");
      return;
    }

    setErr("");
    setSplittingCorridor(true);

    // Case 1: Route is an existing allocated trip in DB
    if (route.is_allocated && route.trip_id) {
      try {
        const res = await api(`/etms/trips/${route.trip_id}/split`, {
          method: "POST",
          body: { num_parts: 2 },
        });
        if (!res.ok && res.message) throw new Error(res.message);
        setSuccessInfo({
          created_count: 2,
          trips: res.createdTrips || [],
          message: `Corridor #${route.route_index} split successfully into 2 balanced sub-corridors. Overload resolved to 0!`,
        });
        existingDayTrips.reload?.();
        dayRoster.reload?.();
        roster.reload?.();
      } catch (e) {
        setErr(`Failed to split corridor: ${e.message}`);
      } finally {
        setSplittingCorridor(false);
      }
      return;
    }

    // Case 2: Route is in draft plan
    if (activePlan && activePlan.routes) {
      try {
        const idx = activePlan.routes.findIndex((r) => r.route_index === route.route_index);
        if (idx === -1) return;

        const half = Math.ceil((route.stops || []).length / 2);
        const stops1 = (route.stops || []).slice(0, half);
        const stops2 = (route.stops || []).slice(half);

        const r1 = {
          ...route,
          route_name: `${(route.route_name || "Corridor").replace(/\s*\(Part \d+\)/g, "")} (Part 1)`,
          stops: stops1,
          seats_assigned: stops1.length,
          seats_capacity: route.seats_capacity || 6,
          distance_km: Math.round((route.distance_km * 0.6) * 10) / 10,
          est_duration_mins: Math.round(route.est_duration_mins * 0.6),
        };

        const r2 = {
          ...route,
          route_name: `${(route.route_name || "Corridor").replace(/\s*\(Part \d+\)/g, "")} (Part 2)`,
          stops: stops2,
          seats_assigned: stops2.length,
          seats_capacity: route.seats_capacity || 6,
          distance_km: Math.round((route.distance_km * 0.5) * 10) / 10,
          est_duration_mins: Math.round(route.est_duration_mins * 0.5),
        };

        const newRoutes = [...activePlan.routes];
        newRoutes.splice(idx, 1, r1, r2);
        const reindexed = newRoutes.map((r, i) => ({ ...r, route_index: i + 1, originalIndex: i }));

        const updatedPlan = {
          ...activePlan,
          routes: reindexed,
          summary: {
            ...activePlan.summary,
            total_routes: reindexed.length,
          },
        };

        setPlan(updatedPlan);
        setSelectedRouteIdx(idx);
        setSuccessInfo({
          created_count: 2,
          trips: [],
          message: `Corridor #${route.route_index} split into 2 compliant corridors (${stops1.length}S + ${stops2.length}S).`,
        });
      } finally {
        setSplittingCorridor(false);
      }
    }
  };

  // 1-Click Clear / Cancel pending unassigned roster demand for this day
  const handleClearDemand = async () => {
    if (!window.confirm(`Are you sure you want to cancel / clear all unassigned roster rides for ${date}?`)) return;
    try {
      setErr("");
      const res = await api("/etms/roster/clear-day", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: siteId,
          shift_id: shiftId,
          direction: direction || "all",
          from: date,
          to: date,
        },
      });
      if (!res.ok) throw new Error(res.message || "Failed to clear roster demand");
      setSuccessInfo({
        created_count: 0,
        trips: [],
        message: `Cleared ${res.count || 0} unassigned roster entries.`,
      });
      roster.reload?.();
      dayRoster.reload?.();
    } catch (e) {
      setErr(e.message);
    }
  };

  // Cancel single unassigned roster demand line
  const handleCancelSingleDemand = async (r) => {
    const empName = r.etms_employee?.name || `Employee #${r.employee_id}`;
    if (!window.confirm(`Cancel ride demand for ${empName} (${r.direction?.toUpperCase()})?`)) return;
    try {
      setErr("");
      await api(`/etms/roster/${r.id}`, {
        method: "PATCH",
        body: { status: "cancelled", supervisor_override: true },
      });
      setSuccessInfo({
        created_count: 0,
        trips: [],
        message: `Cancelled ride demand for ${empName}.`,
      });
      roster.reload?.();
      dayRoster.reload?.();
    } catch (e) {
      setErr(e.message || "Failed to cancel ride demand");
    }
  };

  // Clear all lapsed (time over) demands
  const handleClearLapsedDemand = async () => {
    if (!lapsedUnassigned.length) return;
    if (!window.confirm(`Cancel and clear ${lapsedUnassigned.length} lapsed (time over) ride demand(s)?`)) return;
    try {
      setErr("");
      let cleared = 0;
      for (const r of lapsedUnassigned) {
        await api(`/etms/roster/${r.id}`, {
          method: "PATCH",
          body: { status: "cancelled", supervisor_override: true },
        });
        cleared++;
      }
      setSuccessInfo({
        created_count: 0,
        trips: [],
        message: `Cleared ${cleared} lapsed (time over) demand entries.`,
      });
      roster.reload?.();
      dayRoster.reload?.();
    } catch (e) {
      setErr(e.message || "Failed to clear lapsed demand");
    }
  };

  // Instant Shift Quick-Changer for dual-leg employee roster rows
  const handleSingleShiftChange = async (row, newShiftId) => {
    try {
      const rosterIds = (row.rosters || [row.loginRoster, row.logoutRoster]).filter(Boolean).map((r) => r.id);
      if (!rosterIds.length) return;
      await api("/etms/roster/batch-shift-transfer", {
        method: "POST",
        body: {
          roster_ids: rosterIds,
          new_shift_id: Number(newShiftId),
        },
      });
      setSuccessInfo({
        created_count: 0,
        trips: [],
        message: `Reassigned ${row.employee?.name || "employee"} to selected shift.`,
      });
      roster.reload?.();
      dayRoster.reload?.();
    } catch (e) {
      alert("Shift change failed: " + (e.message || e));
    }
  };

  // Bulk enable both commute legs (IN & OUT) for all staff on this date
  const handleBulkEnableBothLegs = async () => {
    try {
      const targetSiteId = siteId || (sites.data?.sites?.[0]?.id);
      if (!targetSiteId) {
        alert("Please select a Campus site first.");
        return;
      }
      const dayRides = (dayRoster.data?.roster || []).filter((r) => !r.trip_id && r.status !== "cancelled");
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
        const sId = data.shift?.id || shifts.data?.shifts?.[0]?.id;
        if (!sId) continue;
        if (!data.hasLogin) {
          await api("/etms/roster", {
            method: "POST",
            body: {
              customer_id: cust.customerId,
              site_id: targetSiteId,
              employee_id: empId,
              shift_id: sId,
              ride_date: date,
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
              ride_date: date,
              direction: "logout",
            },
          }).catch(() => null);
          addedCount++;
        }
      }
      setSuccessInfo({
        created_count: addedCount,
        trips: [],
        message: `Successfully enabled ${addedCount} missing commute legs for ${date}. Both IN & OUT active!`,
      });
      roster.reload?.();
      dayRoster.reload?.();
    } catch (e) {
      alert("Bulk enable failed: " + e.message);
    }
  };

  // Filter routes based on search and exception criteria
  const filteredRoutes = useMemo(() => {
    if (!activePlan?.routes) return [];
    const drvUsage = new Map();
    const vehUsage = new Map();
    activePlan.routes.forEach((r) => {
      if (r.suggested_driver?.id) drvUsage.set(r.suggested_driver.id, (drvUsage.get(r.suggested_driver.id) || 0) + 1);
      if (r.suggested_vehicle?.id) vehUsage.set(r.suggested_vehicle.id, (vehUsage.get(r.suggested_vehicle.id) || 0) + 1);
    });

    return activePlan.routes
      .map((r, originalIndex) => ({ ...r, originalIndex }))
      .filter((r) => {
        const hasVeh = !!(r.suggested_vehicle?.id || r.suggested_vehicle?.registration_number);
        const hasDrv = !!(r.suggested_driver?.id || r.suggested_driver?.name);
        const isDrvConflict = r.suggested_driver?.id && (drvUsage.get(r.suggested_driver.id) || 0) > 1;
        const isVehConflict = r.suggested_vehicle?.id && (vehUsage.get(r.suggested_vehicle.id) || 0) > 1;

        // Direction / Exception Triage
        if (filterException === "login") {
          if (r.direction !== "login") return false;
        } else if (filterException === "logout") {
          if (r.direction !== "logout") return false;
        } else if (filterException === "escort") {
          const hasEscort = (r.stops || []).some((s) => s.gender === "F" || s.is_female) || r.safety_alert;
          if (!hasEscort) return false;
        } else if (filterException === "low_occupancy") {
          const cap = r.seats_capacity || 4;
          const asg = r.seats_assigned || (r.stops || []).length;
          if (asg / cap >= 0.5) return false;
        } else if (filterException === "long_transit") {
          if ((r.est_duration_mins || 0) <= 60) return false;
        } else if (filterException === "needs_cab") {
          if (hasVeh) return false;
        } else if (filterException === "needs_driver") {
          if (hasDrv) return false;
        } else if (filterException === "conflicts") {
          if (!isDrvConflict && !isVehConflict) return false;
        } else if (filterException === "ready") {
          if (!hasVeh || !hasDrv || isDrvConflict || isVehConflict) return false;
        }

        // Search text matching
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchName = String(r.route_name || "").toLowerCase().includes(q);
          const matchVeh = String(r.suggested_vehicle?.registration_number || "").toLowerCase().includes(q);
          const matchDriver = String(r.suggested_driver?.name || "").toLowerCase().includes(q);
          const matchStop = (r.stops || []).some(
            (s) =>
              String(s.name || "").toLowerCase().includes(q) ||
              String(s.emp_code || "").toLowerCase().includes(q) ||
              String(s.address || "").toLowerCase().includes(q)
          );
          if (!matchName && !matchVeh && !matchDriver && !matchStop) return false;
        }
        return true;
      });
  }, [activePlan?.routes, filterException, searchQuery]);

  // Compute stats for triage filter chips
  const handleMergeLowPax = () => {
    if (!activePlan?.routes?.length) return;
    const routes = activePlan.routes.map((r) => ({ ...r, stops: [...(r.stops || [])] }));
    const haversineKm = (aLat, aLng, bLat, bLng) => {
      const toRad = (v) => (v * Math.PI) / 180;
      const R = 6371;
      const dLat = toRad(bLat - aLat);
      const dLng = toRad(bLng - aLng);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };
    const removedIdx = new Set();
    let mergedCount = 0;
    for (let i = 0; i < routes.length; i++) {
      if (removedIdx.has(i)) continue;
      const r = routes[i];
      const paxStops = (r.stops || []).filter((st) => st.kind !== "site_drop" && st.kind !== "site_pickup");
      if (paxStops.length !== 1) continue;
      const p0 = paxStops[0];
      if (!p0.lat || !p0.lng) continue;
      let bestTarget = -1;
      let bestDist = 4.0;
      for (let j = 0; j < routes.length; j++) {
        if (i === j || removedIdx.has(j)) continue;
        const t = routes[j];
        if ((t.shift_code || "") !== (r.shift_code || "")) continue;
        const tPax = (t.stops || []).filter((st) => st.kind !== "site_drop" && st.kind !== "site_pickup");
        const cap = Number(t.seats_capacity || 4);
        if (tPax.length >= cap) continue;
        const nearDist = Math.min(...tPax.filter((st) => st.lat && st.lng).map((st) => haversineKm(Number(p0.lat), Number(p0.lng), Number(st.lat), Number(st.lng))));
        if (nearDist <= bestDist) {
          bestDist = nearDist;
          bestTarget = j;
        }
      }
      if (bestTarget !== -1) {
        routes[bestTarget].stops.push(p0);
        routes[bestTarget].passenger_count = (routes[bestTarget].passenger_count || 0) + 1;
        removedIdx.add(i);
        mergedCount++;
      }
    }
    if (mergedCount === 0) {
      setToast({ type: "info", message: "No 1-Pax feeder corridors within 4 km of another under-capacity cab in the same shift." });
      return;
    }
    const nextRoutes = routes.filter((_, idx) => !removedIdx.has(idx));
    setActivePlan({
      ...activePlan,
      routes: nextRoutes,
      summary: { ...activePlan.summary, total_routes: nextRoutes.length },
    });
    setToast({ type: "success", message: `Merged ${mergedCount} low-pax feeder route(s) into nearby cabs.` });
  };

  const filterCounts = useMemo(() => {
    const routes = activePlan?.routes || [];
    let loginCount = 0;
    let logoutCount = 0;
    let escortCount = 0;
    let lowOccCount = 0;
    let longTransitCount = 0;
    let needsCabCount = 0;
    let needsDriverCount = 0;
    let readyCount = 0;
    let conflictCount = 0;

    const drvUsage = new Map();
    const vehUsage = new Map();
    routes.forEach((r) => {
      if (r.suggested_driver?.id) drvUsage.set(r.suggested_driver.id, (drvUsage.get(r.suggested_driver.id) || 0) + 1);
      if (r.suggested_vehicle?.id) vehUsage.set(r.suggested_vehicle.id, (vehUsage.get(r.suggested_vehicle.id) || 0) + 1);
    });

    routes.forEach((r) => {
      if (r.direction === "login") loginCount++;
      if (r.direction === "logout") logoutCount++;
      if ((r.stops || []).some((s) => s.gender === "F" || s.is_female) || r.safety_alert) escortCount++;
      const cap = r.seats_capacity || 4;
      const asg = r.seats_assigned || (r.stops || []).length;
      if (asg / cap < 0.5) lowOccCount++;
      if ((r.est_duration_mins || 0) > 60) longTransitCount++;

      const hasVeh = !!(r.suggested_vehicle?.id || r.suggested_vehicle?.registration_number);
      const hasDrv = !!(r.suggested_driver?.id || r.suggested_driver?.name);
      const isDrvConflict = r.suggested_driver?.id && (drvUsage.get(r.suggested_driver.id) || 0) > 1;
      const isVehConflict = r.suggested_vehicle?.id && (vehUsage.get(r.suggested_vehicle.id) || 0) > 1;

      if (!hasVeh) needsCabCount++;
      if (!hasDrv) needsDriverCount++;
      if (isDrvConflict || isVehConflict) conflictCount++;
      if (hasVeh && hasDrv && !isDrvConflict && !isVehConflict) readyCount++;
    });

    return {
      all: routes.length,
      login: loginCount,
      logout: logoutCount,
      escort: escortCount,
      low_occupancy: lowOccCount,
      long_transit: longTransitCount,
      needs_cab: needsCabCount,
      needs_driver: needsDriverCount,
      conflicts: conflictCount,
      ready: readyCount,
    };
  }, [activePlan?.routes]);

  // Compute vendor fleet deficit by vehicle category (Sedan 4S, SUV 6S, MPV 7-8S)
  const fleetSourcingDeficit = useMemo(() => {
    const routes = activePlan?.routes || [];
    let sedansNeeded = 0; // <= 4 seats
    let suvsNeeded = 0;   // 6 seats
    let mpvsNeeded = 0;   // >= 7 seats
    let totalUnassignedCabs = 0;

    routes.forEach((r) => {
      const hasVeh = !!(r.suggested_vehicle?.id || r.suggested_vehicle?.registration_number);
      if (!hasVeh) {
        totalUnassignedCabs++;
        const cap = r.seats_capacity || 4;
        if (cap <= 4) sedansNeeded++;
        else if (cap <= 6) suvsNeeded++;
        else mpvsNeeded++;
      }
    });

    return { totalUnassignedCabs, sedansNeeded, suvsNeeded, mpvsNeeded };
  }, [activePlan?.routes]);

  // Validation for Selected corridors batch approval -> Cab Allocation Desk
  const selectedRoutesValidation = useMemo(() => {
    if (!activePlan?.routes || selectedRoutesForBatch.size === 0) {
      return { canDispatch: false, blockerText: null, reason: "No corridors selected" };
    }
    const selectedList = activePlan.routes.filter((r) => selectedRoutesForBatch.has(r.route_index));
    const overcapRoutes = selectedList.filter((r) => {
      const assigned = r.seats_assigned || (r.stops || []).length || 0;
      const capacity = r.seats_capacity || 8;
      return assigned > capacity;
    });

    if (overcapRoutes.length > 0) {
      return {
        canDispatch: false,
        blockerText: `Overcapacity (${overcapRoutes.length} Corridors)`,
        reason: `${overcapRoutes.length} corridor(s) have passengers exceeding seat capacity. Please re-cluster or split corridor.`
      };
    }
    return { canDispatch: true, blockerText: null, reason: null };
  }, [activePlan?.routes, selectedRoutesForBatch]);

  // Validation for Approve All corridors -> Cab Allocation Desk
  const planAllValidation = useMemo(() => {
    if (!activePlan?.routes || !activePlan.routes.length) {
      return { canDispatch: false, blockerText: null, reason: "No routes available" };
    }
    const overcapRoutes = activePlan.routes.filter((r) => {
      const assigned = r.seats_assigned || (r.stops || []).length || 0;
      const capacity = r.seats_capacity || 8;
      return assigned > capacity;
    });

    if (overcapRoutes.length > 0) {
      return {
        canDispatch: false,
        blockerText: `Overcapacity (${overcapRoutes.length} Corridors)`,
        reason: `${overcapRoutes.length} corridor(s) have passengers exceeding seat capacity. Please re-cluster or split corridor.`
      };
    }
    return { canDispatch: true, blockerText: null, reason: null };
  }, [activePlan?.routes]);

  // 5 Uniform Operational KPIs for Route Planning
  const routeKpis = useMemo(() => {
    const routes = activePlan?.routes || [];
    const hasRoutes = routes.length > 0;
    const rawCampus = (sites.data?.sites || []).find((s) => s.id === siteId)?.name || "Corporate Campus";
    const campusName = rawCampus.includes(" - ") ? rawCampus.split(" - ")[1].replace(/\(.*?\)/g, "").trim() : rawCampus.replace(/\(.*?\)/g, "").trim();

    // 1. Demand / Riders
    const routedRiders = routes.reduce((acc, r) => acc + Number(r.stops ? r.stops.filter((st) => !st.is_hub && st.kind !== "site_drop" && st.kind !== "site_pickup").length : (r.seats_assigned ?? 0)), 0);
    const demandCount = hasRoutes ? routedRiders : activeUnassigned.length;
    const demandLabel = hasRoutes ? "Routed Riders" : "Riders to Route";
    const demandBadge = hasRoutes ? "Clustered" : (demandCount > 0 ? "Demand" : "Idle");
    const demandSub = `${campusName} · ${date}`;

    // 2. Active Cabs / Vehicles
    const dispatchedCount = existingDayTrips.data?.trips?.length || 0;
    const cabsCount = hasRoutes ? routes.length : dispatchedCount;
    const cabsLabel = hasRoutes ? "Active Vehicles" : (dispatchedCount > 0 ? "Dispatched Cabs" : "Cabs Required");
    const cabsBadge = hasRoutes ? "Assigned" : (dispatchedCount > 0 ? "Dispatched" : "Standby");
    const cabsSub = hasRoutes ? `${routes.length} vehicle corridors` : (dispatchedCount > 0 ? `${dispatchedCount} active trips` : "Optimal auto-sizing ready");

    // 3. Occupancy
    let totalCap = 0;
    let totalAssigned = 0;
    routes.forEach((r) => {
      totalCap += (r.seats_capacity || 6);
      totalAssigned += (r.seats_assigned || r.stops?.length || 0);
    });
    const occPct = totalCap > 0 ? Math.round((totalAssigned / totalCap) * 100) : (hasRoutes ? 85 : 0);
    const occLabel = "Fleet Occupancy";
    const occBadge = hasRoutes ? (occPct >= 75 ? "Optimal" : "Under-Utilized") : "Standby";
    const occSub = hasRoutes ? `${totalAssigned} of ${totalCap} seats used` : "Zero wasted seats guard";

    // 4. Night Escort & Safety
    const escortReq = routes.filter((r) => r.guard_required || r.has_female_first_last || r.safety_alert || (r.stops || []).some((s) => s.gender === "F" || s.is_female)).length;
    const escortLabel = "Night Escort";
    const escortBadge = escortReq > 0 ? "Guard Required" : "100% Compliant";
    const escortVal = escortReq > 0 ? `${escortReq} Cab(s)` : (hasRoutes ? "100%" : "0 Guards");
    const escortSub = escortReq > 0 ? "Mandatory armed security" : "Women safety protocol active";

    // 5. Total Distance & Time
    const totalKm = routes.reduce((acc, r) => acc + (Number(r.est_distance_km || r.distance_km) || 0), 0);
    const totalMins = routes.reduce((acc, r) => acc + (Number(r.est_duration_mins || r.duration_mins) || 0), 0);
    const kmLabel = "Est. Run & Mileage";
    const kmBadge = totalKm > 0 ? "Optimized" : "Estimate";
    const kmVal = totalKm > 0 ? `${totalKm.toFixed(1)} km` : (demandCount > 0 ? `~${(demandCount * 4.2).toFixed(0)} km` : "0.0 km");
    const kmSub = totalMins > 0 ? `~${Math.round(totalMins / 60 * 10) / 10} hrs run time` : "Corridor mileage estimate";

    return {
      demand: { count: demandCount, label: demandLabel, badge: demandBadge, sub: demandSub },
      cabs: { count: cabsCount, label: cabsLabel, badge: cabsBadge, sub: cabsSub },
      occupancy: { pct: occPct, label: occLabel, badge: occBadge, sub: occSub },
      escort: { val: escortVal, label: escortLabel, badge: escortBadge, sub: escortSub, isAlert: escortReq > 0 },
      mileage: { val: kmVal, label: kmLabel, badge: kmBadge, sub: kmSub },
    };
  }, [activePlan, activeUnassigned, existingDayTrips.data, sites.data, siteId, date]);

  // Multi-select for table batch actions
  const toggleSelectRoute = (routeIdx) => {
    setSelectedRoutesForBatch((prev) => {
      const next = new Set(prev);
      if (next.has(routeIdx)) next.delete(routeIdx);
      else next.add(routeIdx);
      return next;
    });
  };

  const selectAllRoutes = () => {
    if (selectedRoutesForBatch.size === filteredRoutes.length) {
      setSelectedRoutesForBatch(new Set());
    } else {
      setSelectedRoutesForBatch(new Set(filteredRoutes.map((r) => r.route_index)));
    }
  };

  // Selected route for right-side Inspector
  const selectedRoute = useMemo(() => {
    if (!activePlan?.routes?.length) return null;
    return activePlan.routes[selectedRouteIdx] || activePlan.routes[0];
  }, [activePlan?.routes, selectedRouteIdx]);

  // Normalized coordinate projections for SVG Map visualization
  const mapData = useMemo(() => {
    if (!activePlan || !activePlan.routes || !activePlan.routes.length) return null;
    const allPts = [];
    if (activePlan.site?.lat && activePlan.site?.lng) {
      allPts.push({ lat: Number(activePlan.site.lat), lng: Number(activePlan.site.lng), isSite: true });
    }
    activePlan.routes.forEach((r) => {
      (r.stops || []).forEach((s) => {
        if (s.lat && s.lng) allPts.push({ lat: Number(s.lat), lng: Number(s.lng), stop: s });
      });
    });

    if (!allPts.length) return null;

    const lats = allPts.map((p) => p.lat);
    const lngs = allPts.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);

    const latSpan = Math.max(maxLat - minLat, 0.02);
    const lngSpan = Math.max(maxLng - minLng, 0.02);

    const PADDING = 45;
    const WIDTH = 520;
    const HEIGHT = 380;

    const project = (lat, lng) => {
      const x = PADDING + ((Number(lng) - minLng) / lngSpan) * (WIDTH - PADDING * 2);
      const y = HEIGHT - PADDING - ((Number(lat) - minLat) / latSpan) * (HEIGHT - PADDING * 2);
      return { x: Math.round(x), y: Math.round(y) };
    };

    const sitePos = activePlan.site?.lat ? project(activePlan.site.lat, activePlan.site.lng) : { x: WIDTH / 2, y: HEIGHT / 2 };

    const projectedRoutes = (activePlan.routes || []).map((r, rIdx) => {
      const stopsWithPos = (r.stops || []).map((s) => ({
        ...s,
        pos: project(s.lat || activePlan.site?.lat, s.lng || activePlan.site?.lng),
      }));

      let pathD = "";
      if (stopsWithPos.length > 0) {
        pathD = `M ${stopsWithPos[0].pos.x} ${stopsWithPos[0].pos.y}`;
        for (let i = 1; i < stopsWithPos.length; i++) {
          const prev = stopsWithPos[i - 1].pos;
          const curr = stopsWithPos[i].pos;
          const midX = (prev.x + curr.x) / 2;
          const midY = (prev.y + curr.y) / 2;
          pathD += ` Q ${midX} ${midY} ${curr.x} ${curr.y}`;
        }
      }

      return {
        ...r,
        color: ROUTE_COLORS[rIdx % ROUTE_COLORS.length],
        stopsWithPos,
        pathD,
      };
    });

    return { WIDTH, HEIGHT, sitePos, projectedRoutes };
  }, [activePlan]);

  if (showExportStudio) {
    return (
      <RouteExportStudio
        activePlan={activePlan}
        client={cust.customer}
        customers={cust.customers || []}
        customerId={cust.customerId}
        onSelectCustomer={cust.setCustomerId}
        sites={sites.data?.sites || []}
        siteId={siteId}
        onSelectSite={setSiteId}
        date={date}
        onSelectDate={setDate}
        direction={direction}
        onSelectDirection={setDirection}
        shiftId={shiftId}
        onSelectShift={setShiftId}
        shifts={shifts.data?.shifts || []}
        onOptimize={handleOptimizeAll}
        optimizing={optimizing}
        onClose={() => setShowExportStudio(false)}
      />
    );
  }

  return (
    <>
      {/* 1. Compact Toolbar Actions (Unified with EtmsRouteHub header) */}
      <div className="etms-header" style={{ marginBottom: 4, display: "flex", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        </div>
      </div>

      {showSizingCalc && (() => {
        const activeRiders = Math.round(calcEmployees * (1 - calcAbsence / 100));
        const baseCabs = Math.ceil(activeRiders / (calcAvgCap * calcTurnaround));
        const optCabs = Math.ceil(baseCabs * (1 + calcStandby / 100));
        const naiveCabs = Math.ceil(calcEmployees / 5.5);
        const savingsPct = naiveCabs > 0 ? Math.max(0, Math.round(((naiveCabs - optCabs) / naiveCabs) * 100)) : 0;
        return (
          <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: 14, marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 13.5 }}>Enterprise Fleet Sizing &amp; Shift Staggering Formula (N_fleet)</div>
                <div style={{ fontSize: 11.5, color: "var(--text-3)" }}>
                  N_fleet = ⌈ (E × (1 − Absence%)) / (C_avg × U_turnaround) ⌉ × (1 + Standby%)
                </div>
              </div>
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 10, color: "var(--text-3)", textTransform: "uppercase" }}>Naive 1:1 Fleet</div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: "#ef4444", textDecoration: "line-through" }}>{naiveCabs} Cabs</div>
                </div>
                <div style={{ textAlign: "right", background: "rgba(16,185,129,0.1)", padding: "6px 12px", borderRadius: 8, border: "1px solid rgba(16,185,129,0.25)" }}>
                  <div style={{ fontSize: 10, color: "#059669", fontWeight: 700, textTransform: "uppercase" }}>Optimized N_fleet ({savingsPct}% Savings)</div>
                  <div style={{ fontSize: 18, fontWeight: 900, color: "#059669" }}>{optCabs} Cabs <span style={{ fontSize: 11, fontWeight: 600 }}>({activeRiders} daily riders)</span></div>
                </div>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, fontSize: 11.5 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ color: "var(--text-3)", fontWeight: 600 }}>Employees (E): {calcEmployees}</span>
                <input type="number" min={10} max={20000} value={calcEmployees} onChange={(e) => setCalcEmployees(Math.max(10, Number(e.target.value) || 1000))} className="etms-input" />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ color: "var(--text-3)", fontWeight: 600 }}>Absence/WFH (%): {calcAbsence}%</span>
                <input type="number" min={0} max={50} value={calcAbsence} onChange={(e) => setCalcAbsence(Math.min(50, Math.max(0, Number(e.target.value) || 0)))} className="etms-input" />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ color: "var(--text-3)", fontWeight: 600 }}>Avg Capacity (C̄): {calcAvgCap}</span>
                <input type="number" step="0.1" min={2} max={14} value={calcAvgCap} onChange={(e) => setCalcAvgCap(Math.max(2, Number(e.target.value) || 5.2))} className="etms-input" />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ color: "var(--text-3)", fontWeight: 600 }}>Turnaround (U): {calcTurnaround}x</span>
                <input type="number" step="0.1" min={1} max={4} value={calcTurnaround} onChange={(e) => setCalcTurnaround(Math.max(1, Number(e.target.value) || 2.0))} className="etms-input" />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ color: "var(--text-3)", fontWeight: 600 }}>Standby Margin: {calcStandby}%</span>
                <input type="number" min={0} max={30} value={calcStandby} onChange={(e) => setCalcStandby(Math.max(0, Number(e.target.value) || 10))} className="etms-input" />
              </label>
            </div>
          </div>
        );
      })()}

      {/* 2. COMPACT 2-ROW COMMAND TOOLBAR */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 8,
          marginBottom: 10,
          padding: "8px 12px",
          boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
          display: "flex",
          flexDirection: "column",
          gap: 8,
          position: "relative",
          zIndex: 10,
        }}
      >
        {/* ROW 1: Client · Campus · Date · Shift · Fleet Guard Chip */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {/* Corporate Client */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase" }}>Client:</span>
              <select
                className="etms-select"
                value={cust.customerId || ""}
                onChange={(e) => cust.setCustomerId(Number(e.target.value))}
                style={{
                  height: 30,
                  padding: "0 8px",
                  fontSize: 11.5,
                  fontWeight: 650,
                  borderRadius: 6,
                  minWidth: 130,
                  maxWidth: 180,
                }}
              >
                {!cust.customers.length && <option value="">No clients registered</option>}
                {cust.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {!cust.customers.length && (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => navigate("/corporate/clients")}
                  style={{ height: 28, fontSize: 11, fontWeight: 700, padding: "0 10px", background: "#191922", color: "#fff", border: "none", borderRadius: 5, cursor: "pointer" }}
                >
                  + Register Corporate Client
                </button>
              )}
            </div>

            {/* Campus / Facility */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase" }}>Campus:</span>
              <select
                className="etms-select"
                value={siteId || ""}
                onChange={(e) => {
                  setSiteId(Number(e.target.value));
                  setPlan(null);
                }}
                style={{
                  height: 30,
                  padding: "0 8px",
                  fontSize: 11.5,
                  fontWeight: 650,
                  borderRadius: 6,
                  minWidth: 140,
                  maxWidth: 210,
                }}
              >
                {(sites.data?.sites || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ width: 1, height: 18, background: "var(--line)" }} />

            {/* Ride Date Calendar */}
            <div style={{ display: "flex", alignItems: "center" }}>
              <EtmsSmartCalendar
                value={date}
                onChange={(newDate) => {
                  setDate(newDate);
                  setPlan(null);
                }}
                customerId={cust.customerId}
                siteId={siteId}
              />
            </div>

            <div style={{ width: 1, height: 18, background: "var(--line)" }} />

            {/* Shift Window */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase" }}>Shift:</span>
              <EtmsShiftDropdown
                shifts={shifts.data?.shifts || []}
                selectedShiftId={shiftId}
                onSelectShift={(val) => {
                  const v = val === "all" ? "all" : Number(val);
                  setShiftId(v);
                  setPlan(null);
                }}
                totalCount={totalDayPax}
                countsByShiftId={countsByShiftId}
                buttonTitle="Select Shift Window"
                fullViewLabel="All Shifts (Full Day)"
                height={30}
              />
            </div>
          </div>

          {/* Right side of Row 1: Compact Fleet Guard Chip */}
        </div>

        {/* ROW 2: Commute Direction · Fleet Size Selector · Demand Matrix · Auto-Route (AI) */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, paddingTop: 4, borderTop: "1px solid var(--line)" }}>
          {/* Left: Direction + Fleet */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {/* Commute Direction: Segmented Pill */}
            <div
              style={{
                display: "inline-flex",
                background: "var(--surface-2)",
                borderRadius: 6,
                padding: 2,
                border: "1px solid var(--line)",
                height: 30,
                boxSizing: "border-box",
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setDirection("login");
                  setPlan(null);
                }}
                style={{
                  padding: "0 9px",
                  fontSize: 11,
                  fontWeight: 700,
                  background: direction === "login" ? "var(--brand, #ea580c)" : "transparent",
                  color: direction === "login" ? "#ffffff" : "var(--text-2)",
                  border: "none",
                  borderRadius: 4,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  transition: "all 0.12s ease",
                }}
                title="Plan Morning Home to Office Pickup routes"
              >
                <span>Pickup</span>
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 800,
                    padding: "0 5px",
                    borderRadius: 8,
                    background: direction === "login" ? "rgba(255,255,255,0.25)" : "var(--surface)",
                    color: direction === "login" ? "#ffffff" : "var(--text-3)",
                  }}
                >
                  {unassignedLoginCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDirection("logout");
                  setPlan(null);
                }}
                style={{
                  padding: "0 9px",
                  fontSize: 11,
                  fontWeight: 700,
                  background: direction === "logout" ? "var(--brand, #ea580c)" : "transparent",
                  color: direction === "logout" ? "#ffffff" : "var(--text-2)",
                  border: "none",
                  borderRadius: 4,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  transition: "all 0.12s ease",
                }}
                title="Plan Evening Office to Home Drop routes"
              >
                <span>Drop</span>
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 800,
                    padding: "0 5px",
                    borderRadius: 8,
                    background: direction === "logout" ? "rgba(255,255,255,0.25)" : "var(--surface)",
                    color: direction === "logout" ? "#ffffff" : "var(--text-3)",
                  }}
                >
                  {unassignedDropCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDirection("all");
                  setPlan(null);
                }}
                style={{
                  padding: "0 9px",
                  fontSize: 11,
                  fontWeight: 700,
                  background: direction === "all" ? "var(--brand, #ea580c)" : "transparent",
                  color: direction === "all" ? "#ffffff" : "var(--text-2)",
                  border: "none",
                  borderRadius: 4,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  transition: "all 0.12s ease",
                }}
                title="Plan both Pickup and Drop commutes for the entire day"
              >
                <span>All</span>
              </button>
            </div>

            <div style={{ width: 1, height: 18, background: "var(--line)" }} />

            {/* Fleet Cap & Custom Fleet Mix Selector */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase" }}>Fleet:</span>
              <select
                className="etms-select"
                value={maxSeats}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "custom_mix") {
                    setMaxSeats("custom_mix");
                    setShowFleetModal(true);
                  } else {
                    setMaxSeats(val === "auto" ? "auto" : Number(val));
                  }
                  setPlan(null);
                }}
                style={{
                  height: 30,
                  padding: "0 8px",
                  fontSize: 11.5,
                  fontWeight: 650,
                  borderRadius: 6,
                  minWidth: 150,
                }}
              >
                <option value="custom_mix">
                  Custom Mix ({fleetMode === "inventory" ? "Exact Stock" : `${fleetMix.join("/")}S`})
                </option>
                <option value="auto">Auto-Sizing (4S/6S/7S)</option>
                <option value={4}>4-Seater (Sedan)</option>
                <option value={6}>6-Seater (SUV)</option>
                <option value={7}>7-Seater (MUV)</option>
                <option value={8}>8-Seater (MPV)</option>
                <option value={12}>12-Seater (Traveller)</option>
              </select>

              <button
                type="button"
                onClick={() => {
                  setMaxSeats("custom_mix");
                  setShowFleetModal(true);
                }}
                style={{
                  height: 30,
                  padding: "0 10px",
                  fontSize: 11,
                  fontWeight: 650,
                  borderRadius: 6,
                  border: "1px solid #e5e7eb",
                  background: "#ffffff",
                  color: "#111827",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  whiteSpace: "nowrap",
                }}
                title="Configure custom fleet sizes (4S, 7S, 8S, 12S) and exact garage stock cab counts"
              >
                <span>Fleet Mix &amp; Stock</span>
              </button>
            </div>
          </div>

          {/* Right CTA */}
<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="btn small"
              style={{
                height: 30,
                padding: "0 10px",
                fontSize: 11.5,
                fontWeight: 650,
                borderRadius: 6,
                border: "1px solid var(--line)",
                background: "var(--surface-2)",
                color: "var(--text-1)",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
              }}
              onClick={() => setDemandMatrixOpen(true)}
              title="View full day demand matrix"
            >
              <SvgTable size={12} color="currentColor" />
              <span>Demand Matrix</span>
            </button>
          <button
            type="button"
            className="btn small"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontWeight: 650,
              height: 32,
              padding: "0 11px",
              fontSize: 11.5,
              borderRadius: 6,
              border: "1px solid var(--line)",
              background: "var(--surface)",
              color: "var(--text-1)",
              cursor: "pointer",
            }}
            onClick={() => setShowExportStudio(true)}
            title="Open dedicated Route Export Studio & Dispatch Hub"
          >
            <SvgUpload size={12} style={{ transform: "rotate(180deg)" }} color="var(--brand)" />
            <span>Export Studio</span>
          </button>

            <button
              type="button"
              className="btn primary small"
              style={{ alignItems: "center", gap: 6, padding: "0 14px", height: 30, fontSize: 11.5, fontWeight: 700, borderRadius: 6, display: (!activeUnassigned.length && !(activePlan?.overflow_employees?.length > 0)) ? "none" : "inline-flex",
                background: (activeUnassigned.length || activePlan?.overflow_employees?.length > 0) && !optimizing ? "var(--wl-primary, var(--brand, #ea580c))" : "var(--surface-2)",
                color: (activeUnassigned.length || activePlan?.overflow_employees?.length > 0) && !optimizing ? "#ffffff" : "var(--text-4)",
                border: activeUnassigned.length && !optimizing ? "1px solid var(--brand, #ea580c)" : "1px solid var(--line)",
                cursor: (!activeUnassigned.length && !(activePlan?.overflow_employees?.length > 0)) || optimizing ? "not-allowed" : "pointer",
                boxShadow: activeUnassigned.length && !optimizing ? "0 1px 4px rgba(234, 88, 12, 0.25)" : "none",
                transition: "all 0.15s ease",
              }}
              disabled={optimizing || (!activeUnassigned.length && !(activePlan?.overflow_employees?.length > 0))}
              onClick={handleOptimize}
              title={
                !activeUnassigned.length
                  ? (lapsedUnassigned.length > 0
                      ? "Shift departure time has passed. Demand has lapsed."
                      : "Zero unassigned roster demand found for this selection")
                  : `Run spatial clustering & corridor optimization for ${activeUnassigned.length} passengers`
              }
            >
              <SvgBolt size={12} color="currentColor" />
              <span>
                {optimizing
                  ? "Optimizing…"
                  : activeUnassigned.length > 0 ? `Auto-Route (AI) · ${activeUnassigned.length} Pax` : `Route Outliers (${activePlan?.overflow_employees?.length || 0})`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* ERROR & SUCCESS NOTIFICATIONS */}
      {err && (
        <div className="etms-banner etms-banner--bad" style={{ marginBottom: 14 }}>
          <strong>Error:</strong> {err}
        </div>
      )}

      {/* 2. SUCCESS DISPATCH NOTIFICATION - COMPACT SMART STRIP */}
      {successInfo && (
        <div
          style={{
            background: "rgba(22, 163, 74, 0.08)",
            border: "1px solid rgba(22, 163, 74, 0.35)",
            borderRadius: 8,
            padding: "8px 14px",
            marginBottom: 12,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#16a34a" }} />
            <strong style={{ fontSize: 12.5, color: "#15803d" }}>
              Successfully Approved {successInfo.created_count || successInfo.trips?.length || 0} Corridor(s)
            </strong>
            <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>
              · Sent to Cab Allocation Desk for vehicle &amp; chauffeur assignment
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="etms-btn etms-btn--primary"
              style={{ fontWeight: 700, fontSize: 11.5, padding: "4px 12px", height: 28, display: "inline-flex", alignItems: "center", gap: 5, background: "var(--brand, #ea580c)" }}
              onClick={() => navigate(`/w/corporate_live/cab-allocation?date=${date}`)}
            >
              Open Cab Allocation Desk →
            </button>
            <button
              type="button"
              onClick={() => setSuccessInfo(null)}
              style={{
                background: "transparent",
                border: "none",
                color: "var(--text-3)",
                cursor: "pointer",
                padding: "2px 6px",
                fontSize: 13,
                fontWeight: 700,
              }}
              title="Dismiss notification"
            >
              </button>
          </div>
        </div>
      )}

      {/* 2.4 Unified Enterprise Operational KPI Strip (Only shown post-routing) */}
      {activePlan?.routes?.length > 0 ? (
      <div className="etms-kpi-strip">
        {/* Card 1: Riders To Route */}
        <div
          className="etms-kpi-card"
          onClick={() => {
            if (activePlan?.routes?.length) setFilterException("all");
          }}
          title="Total passenger demand for active shift and campus"
        >
          <div className="etms-kpi-card__head">
            <span className="etms-kpi-card__label">{routeKpis.demand.label}</span>
            <span className="etms-kpi-card__badge" style={{ background: "var(--surface-2, #f1f5f9)", color: "var(--text-2, #475569)", border: "1px solid var(--line)" }}>
              {routeKpis.demand.badge}
            </span>
          </div>
          <div className="etms-kpi-card__body">
            <div className="etms-kpi-card__val">
              {routeKpis.demand.count} <span className="etms-kpi-card__unit">pax</span>
            </div>
            <span style={{ fontSize: "10.5px", color: "var(--text-3)", fontWeight: 600 }}>
              {routeKpis.demand.count > 0 ? "100% geocoded" : "Zero waiting"}
            </span>
          </div>
          <div className="etms-kpi-card__sub">{routeKpis.demand.sub}</div>
        </div>

        {/* Card 2: Active Vehicles */}
        <div
          className="etms-kpi-card"
          onClick={() => {
            if (activePlan?.routes?.length) setFilterException("all");
          }}
          title="Vehicles deployed or allocated for this date"
        >
          <div className="etms-kpi-card__head">
            <span className="etms-kpi-card__label">{routeKpis.cabs.label}</span>
            <span className="etms-kpi-card__badge" style={{ background: "var(--surface-2, #f1f5f9)", color: "var(--text-2, #475569)", border: "1px solid var(--line)" }}>
              {routeKpis.cabs.badge}
            </span>
          </div>
          <div className="etms-kpi-card__body">
            <div className="etms-kpi-card__val">
              {routeKpis.cabs.count} <span className="etms-kpi-card__unit">cabs</span>
            </div>
            <span style={{ fontSize: "10.5px", color: "var(--text-3)", fontWeight: 600 }}>
              {routeKpis.cabs.count > 0 ? "Fleet active" : "Auto-sizing"}
            </span>
          </div>
          <div className="etms-kpi-card__sub">{routeKpis.cabs.sub}</div>
        </div>

        {/* Card 3: Fleet Occupancy */}
        <div
          className="etms-kpi-card"
          onClick={() => {
            if (activePlan?.routes?.length) setFilterException("low_occupancy");
          }}
          title="Fleet capacity utilization (prevents running empty seats)"
        >
          <div className="etms-kpi-card__head">
            <span className="etms-kpi-card__label">{routeKpis.occupancy.label}</span>
            <span
              className="etms-kpi-card__badge"
              style={{
                background: "var(--surface-2, #f1f5f9)",
                color: "var(--text-2, #475569)",
                border: "1px solid var(--line)",
              }}
            >
              {routeKpis.occupancy.badge}
            </span>
          </div>
          <div className="etms-kpi-card__body">
            <div className="etms-kpi-card__val">{routeKpis.occupancy.pct}%</div>
            <span style={{ fontSize: "10.5px", color: "var(--text-3)", fontWeight: 600 }}>
              {""}
            </span>
          </div>
          <div className="etms-kpi-card__sub">{routeKpis.occupancy.sub}</div>
        </div>

        {/* Card 4: Night Escort & Women Safety */}
        <div
          className="etms-kpi-card"
          onClick={() => {
            if (activePlan?.routes?.length) setFilterException("escort");
          }}
          title="Mandatory armed escort compliance for women night travel"
        >
          <div className="etms-kpi-card__head">
            <span className="etms-kpi-card__label">{routeKpis.escort.label}</span>
            <span
              className="etms-kpi-card__badge"
              style={{
                background: routeKpis.escort.isAlert ? "rgba(239, 68, 68, 0.1)" : "var(--surface-2, #f1f5f9)",
                color: routeKpis.escort.isAlert ? "#dc2626" : "var(--text-2, #475569)",
                border: routeKpis.escort.isAlert ? "1px solid rgba(239, 68, 68, 0.3)" : "1px solid var(--line)",
              }}
            >
              {routeKpis.escort.badge}
            </span>
          </div>
          <div className="etms-kpi-card__body">
            <div className="etms-kpi-card__val">{routeKpis.escort.val}</div>
            <span style={{ fontSize: "10.5px", color: routeKpis.escort.isAlert ? "#dc2626" : "var(--text-3)", fontWeight: 600 }}>
              {routeKpis.escort.isAlert ? "Action required" : ""}
            </span>
          </div>
          <div className="etms-kpi-card__sub">{routeKpis.escort.sub}</div>
        </div>

        {/* Card 5: Est. Run & Mileage */}
        <div
          className="etms-kpi-card"
          onClick={() => {
            if (activePlan?.routes?.length) setFilterException("long_transit");
          }}
          title="Cumulative corridor distance and travel duration"
        >
          <div className="etms-kpi-card__head">
            <span className="etms-kpi-card__label">{routeKpis.mileage.label}</span>
            <span className="etms-kpi-card__badge" style={{ background: "var(--surface-2, #f1f5f9)", color: "var(--text-2, #475569)", border: "1px solid var(--line)" }}>
              {routeKpis.mileage.badge}
            </span>
          </div>
          <div className="etms-kpi-card__body">
            <div className="etms-kpi-card__val">{routeKpis.mileage.val}</div>
            <span style={{ fontSize: "10.5px", color: "var(--text-3)", fontWeight: 600 }}></span>
          </div>
          <div className="etms-kpi-card__sub">{routeKpis.mileage.sub}</div>
        </div>
      </div>
      ) : null}

      {/* 2.5 SLIM STATUS & QUICK-ACTION STRIP (Zero text clutter) */}
      {existingDayTrips.data?.trips?.length > 0 && (
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--line)",
            borderRadius: 8,
            padding: "7px 14px",
            marginBottom: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
            fontSize: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#16a34a" }} />
            <strong style={{ color: "var(--text-1)" }}>
              {existingDayTrips.data.trips.length} Active Trips ({date})
            </strong>
            <span style={{ color: "var(--text-3)" }}>·</span>
            <span style={{ fontSize: 11.5, color: activeUnassigned.length > 0 ? "#d97706" : "#16a34a", fontWeight: 700 }}>
              {activeUnassigned.length} Pending Demand
            </span>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              type="button"
              onClick={handleCancelDayTrips}
              style={{ fontSize: 11, fontWeight: 700, color: "#dc2626", padding: "3px 10px", borderRadius: 6, border: "1px solid rgba(220,38,38,0.3)", background: "rgba(220,38,38,0.05)", cursor: "pointer" }}
              title="Cancel all trips allocated for this date"
            >
              Cancel Trips
            </button>
          </div>
        </div>
      )}

      {/* 2.6 MAIN MODE TABS (ZERO-SCROLL CONTROLLER) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid var(--line)",
          marginBottom: 14,
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button
            type="button"
            onClick={() => {
              setViewMode("split");
              setTimeout(() => window.dispatchEvent(new Event("resize")), 100);
            }}
            style={{
              padding: "8px 14px",
              fontSize: 12.5,
              fontWeight: 700,
              color: viewMode === "split" ? "var(--brand, #ea580c)" : "var(--text-2)",
              background: viewMode === "split" ? "rgba(234, 88, 12, 0.08)" : "transparent",
              border: "none",
              borderBottom: viewMode === "split" ? "2px solid var(--brand, #ea580c)" : "2px solid transparent",
              borderRadius: "6px 6px 0 0",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <SvgGrid size={12} color="currentColor" />
            <span>Corridors &amp; Map</span>
            <span
              style={{
                fontSize: 10,
                fontWeight: 800,
                padding: "1px 6px",
                borderRadius: 10,
                background: viewMode === "split" ? "var(--brand, #ea580c)" : "var(--surface-2)",
                color: viewMode === "split" ? "#ffffff" : "var(--text-2)",
              }}
            >
              {activePlan?.routes?.length || 0}
            </span>
          </button>


          <button
            type="button"
            onClick={() => {
              setViewMode("table");
              setTimeout(() => window.dispatchEvent(new Event("resize")), 100);
            }}
            style={{
              padding: "8px 14px",
              fontSize: 12.5,
              fontWeight: 700,
              color: viewMode === "table" ? "var(--brand, #ea580c)" : "var(--text-2)",
              background: viewMode === "table" ? "rgba(234, 88, 12, 0.08)" : "transparent",
              border: "none",
              borderBottom: viewMode === "table" ? "2px solid var(--brand, #ea580c)" : "2px solid transparent",
              borderRadius: "6px 6px 0 0",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <SvgTable size={12} color="currentColor" />
            <span>Table View</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setViewMode("roster");
            }}
            style={{
              padding: "8px 14px",
              fontSize: 12.5,
              fontWeight: 700,
              color: viewMode === "roster" ? "var(--brand, #ea580c)" : "var(--text-2)",
              background: viewMode === "roster" ? "rgba(234, 88, 12, 0.08)" : "transparent",
              border: "none",
              borderBottom: viewMode === "roster" ? "2px solid var(--brand, #ea580c)" : "2px solid transparent",
              borderRadius: "6px 6px 0 0",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <SvgCalendar size={12} color="currentColor" />
            <span>Unassigned</span>
            <span
              style={{
                fontSize: 10,
                fontWeight: 800,
                padding: "1px 6px",
                borderRadius: 10,
                background: viewMode === "roster" ? "var(--brand, #ea580c)" : "var(--surface-2)",
                color: viewMode === "roster" ? "#ffffff" : "var(--text-2)",
              }}
            >
              {activeUnassigned.length + (activePlan?.overflow_employees?.length || 0)}
            </span>
          </button>
        </div>

        {/* Right Action & Alert Badges */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, paddingBottom: 4, flexWrap: "wrap" }}>
          

          {overloadedRoute && (
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                background: "#fef2f2",
                border: "1px solid #fca5a5",
                borderRadius: 6,
                padding: "2px 8px",
                fontSize: 11,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 5, color: "#991b1b", fontWeight: 700 }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <span>Corridor #{overloadedRoute.route_index} Overloaded (+{overloadPax} Pax)</span>
              </div>
              <button
                type="button"
                onClick={() => handleSplitCorridor(overloadedRoute)}
                disabled={splittingCorridor}
                style={{
                  height: 22,
                  padding: "0 8px",
                  fontSize: 10.5,
                  fontWeight: 700,
                  background: "var(--brand, #f94f10)",
                  color: "#ffffff",
                  borderRadius: 4,
                  border: "none",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  boxShadow: "0 1px 2px rgba(0,0,0,0.12)",
                }}
                title="Auto-Split corridor into 2 balanced compliant corridors"
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
                <span>{splittingCorridor ? "Splitting…" : "Auto-Split Corridor"}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 3. DEMAND STATUS (Shown when in 'roster' tab OR when no plan exists yet) */}
      {(viewMode === "roster" || !activePlan) && (
        <>
        {/* Spillover Outlier Passenger Manifest inside Unassigned Tab */}
              {activePlan?.overflow_employees?.length > 0 && (() => {
                const outliers = activePlan.overflow_employees;
                const toggleOutlier = (id) => {
                  setSelectedOutlierIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  });
                };
                const handleAutoAllocateAll = () => {
                  const routes = [...(activePlan.routes || [])];
                  const remaining = [...outliers];
                  const haversine = (aLat, aLng, bLat, bLng) => {
                    const rad = (v) => (v * Math.PI) / 180;
                    const dLat = rad(bLat - aLat);
                    const dLng = rad(bLng - aLng);
                    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
                    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
                  };
                  const used = new Set();
                  let spawned = 0;
                  for (let i = 0; i < remaining.length; i++) {
                    if (used.has(i)) continue;
                    const seed = remaining[i];
                    const group = [seed];
                    used.add(i);
                    for (let j = i + 1; j < remaining.length && group.length < 4; j++) {
                      if (used.has(j)) continue;
                      const cand = remaining[j];
                      const sameShift = (seed.shift_id || seed.shift_code || "") === (cand.shift_id || cand.shift_code || "") && (seed.direction || direction) === (cand.direction || direction);
                      if (sameShift && seed.lat && seed.lng && cand.lat && cand.lng && haversine(Number(seed.lat), Number(seed.lng), Number(cand.lat), Number(cand.lng)) <= 6.0) {
                        group.push(cand);
                        used.add(j);
                      }
                    }
                    const cap = group.length <= 4 ? 4 : group.length <= 6 ? 6 : 8;
                    const firstLoc = (seed.address || seed.emp_code || "Outlier").split(",")[0].trim();
                    routes.push({
                      route_index: routes.length + 1,
                      route_name: `C-${String(routes.length + 1).padStart(2, "0")} · ${firstLoc} (Feeder)`,
                      vehicle_type: cap <= 4 ? "4-Seater (Sedan)" : "6-Seater (SUV)",
                      seats_capacity: cap,
                      seats_assigned: group.length,
                      passenger_count: group.length,
                      distance_km: 12.4,
                      est_duration_mins: 32,
                      direction,
                      stops: group.map((g, idx) => ({
                        stop_order: idx + 1,
                        employee_id: g.employee_id,
                        emp_code: g.emp_code,
                        name: (g.name || "Rider").replace(/\s+Rider$/i, ""),
                        address: g.address || g.home_address || g.emp_code,
                        lat: g.lat,
                        lng: g.lng,
                        gender: g.gender,
                      })),
                    });
                    spawned++;
                  }
                  setPlan({ ...activePlan, routes, overflow_employees: [] });
                  setSelectedOutlierIds(new Set());
                  setToast({ type: "success", message: `Created ${spawned} new cab(s) for ${outliers.length} outliers.` });
                };
                const selectedRiders = outliers.filter((o, idx) => selectedOutlierIds.has(o.employee_id || idx));
                return (
                <div
                  style={{
                    marginTop: 6,
                    background: "var(--surface)",
                    border: "1px solid var(--line)",
                    borderRadius: 6,
                    padding: 10,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, paddingBottom: 6, borderBottom: "1px solid var(--line)", flexWrap: "wrap", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 750, color: "var(--text-1)", textTransform: "uppercase" }}>
                        Spillover Outlier Passenger Manifest ({outliers.length} Total)
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      {selectedRiders.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              if (selectedRiders.length > 8) {
                                setToast({ type: "error", message: "Max 8 passengers allowed per cab." });
                                return;
                              }
                              setAssignModalState({ riders: selectedRiders, mode: "new", targetRouteIdx: -1, vehicleSize: selectedRiders.length <= 4 ? 4 : selectedRiders.length <= 6 ? 6 : 8 });
                            }}
                            style={{ height: 26, padding: "0 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, border: "1px solid var(--line)", background: "var(--surface)", color: "var(--text-1)", cursor: "pointer" }}
                          >
                            Create Cab for Selected ({selectedRiders.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setAssignModalState({ riders: selectedRiders, mode: "existing", targetRouteIdx: -1, vehicleSize: 4 })}
                            style={{ height: 26, padding: "0 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, border: "1px solid var(--line)", background: "var(--surface)", color: "var(--text-1)", cursor: "pointer" }}
                          >
                            Merge into Existing Corridor
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={handleAutoAllocateAll}
                        style={{
                          height: 26,
                          padding: "0 12px",
                          fontSize: 11,
                          fontWeight: 750,
                          borderRadius: 5,
                          border: "none",
                          background: "var(--wl-primary, var(--brand, #ea580c))",
                          color: "#ffffff",
                          cursor: "pointer",
                        }}
                      >
                        Auto-Allocate All ({outliers.length})
                      </button>
                    </div>
                  </div>
                  <div style={{ maxHeight: 280, overflowY: "auto" }}>
                  <table style={{ width: "100%", fontSize: 11.5, borderCollapse: "collapse" }}>
                    <thead>
                      <tr style={{ background: "var(--surface-2)", borderBottom: "1px solid var(--line)", height: 28 }}>
                        <th style={{ width: 28, textAlign: "center", padding: "2px 4px" }}>
                          <input
                            type="checkbox"
                            checked={outliers.length > 0 && selectedRiders.length === outliers.length}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedOutlierIds(new Set(outliers.map((o, idx) => o.employee_id || idx)));
                              else setSelectedOutlierIds(new Set());
                            }}
                          />
                        </th>
                        <th style={{ width: 32, textAlign: "center", padding: "2px 4px" }}>#</th>
                        <th style={{ width: "26%", textAlign: "left", padding: "2px 6px" }}>Passenger</th>
                        <th style={{ width: "36%", textAlign: "left", padding: "2px 6px" }}>Stop Address</th>
                        <th style={{ width: "16%", textAlign: "left", padding: "2px 6px" }}>Status</th>
                        <th style={{ width: 80, textAlign: "right", padding: "2px 6px" }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {outliers.map((emp, i) => {
                        const rowKey = emp.employee_id || i;
                        const cleanName = (emp.name || "Employee").replace(/\s+Rider$/i, "");
                        const codeLocality = (emp.emp_code || "").split("-")[1]
                          ? (emp.emp_code || "").split("-")[1].replace(/([a-zA-Z])(\d)/g, "$1 $2").replace(/\b\w/g, (ch) => ch.toUpperCase())
                          : "Assigned Locality";
                        const resolvedAddr = emp.address || emp.stopAddress || emp.pickup_point || emp.home_address || emp.area || emp.landmark || codeLocality;
                        return (
                        <tr key={rowKey} style={{ borderBottom: "1px solid var(--line)", height: 30 }}>
                          <td style={{ textAlign: "center" }}>
                            <input type="checkbox" checked={selectedOutlierIds.has(rowKey)} onChange={() => toggleOutlier(rowKey)} />
                          </td>
                          <td style={{ textAlign: "center", color: "var(--text-3)", fontWeight: 700 }}>{i + 1}</td>
                          <td style={{ padding: "2px 6px" }}>
                            <strong>{cleanName}</strong> <span style={{ color: "var(--text-3)", fontSize: 10 }}>({emp.emp_code})</span>
                          </td>
                          <td style={{ padding: "2px 6px", color: "var(--text-2)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {resolvedAddr}
                          </td>
                          <td style={{ padding: "2px 6px" }}>
                            <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 3, background: "#fef3c7", color: "#92400e", fontWeight: 700 }}>
                              Unassigned Outlier
                            </span>
                          </td>
                          <td style={{ padding: "2px 6px", textAlign: "right" }}>
                            <button
                              type="button"
                              onClick={() => setAssignModalState({ riders: [{ ...emp, cleanName, resolvedAddr }], mode: "existing", targetRouteIdx: -1, vehicleSize: 4 })}
                              style={{
                                fontSize: 10.5,
                                fontWeight: 700,
                                padding: "3px 10px",
                                borderRadius: 4,
                                border: "1px solid var(--line)",
                                background: "var(--surface)",
                                color: "var(--text-1)",
                                cursor: "pointer",
                              }}
                            >
                              Assign
                            </button>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>
                </div>
                );
              })()}

        <div className="card" style={{ marginBottom: 14, padding: "12px 16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            {activeUnassigned.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                onClick={handleBulkEnableBothLegs}
                style={{
                  background: "rgba(16, 185, 129, 0.08)",
                  color: "#059669",
                  border: "1px solid rgba(16, 185, 129, 0.3)",
                  borderRadius: 5,
                  padding: "4px 10px",
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Enable Both (IN &amp; OUT)
              </button>
            </div>
            )}
            {unassigned.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {lapsedUnassigned.length > 0 && (
                  <span className="pill bad" style={{ fontSize: 11, fontWeight: 700, background: "rgba(220, 38, 38, 0.08)", color: "#dc2626", border: "1px solid rgba(220, 38, 38, 0.2)" }} title="Departure time already elapsed">
                    {lapsedUnassigned.length} time over
                  </span>
                )}
                {lapsedUnassigned.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearLapsedDemand}
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: "3px 8px",
                      borderRadius: 4,
                      border: "1px solid rgba(220, 38, 38, 0.4)",
                      background: "rgba(220, 38, 38, 0.08)",
                      color: "#dc2626",
                      cursor: "pointer",
                    }}
                    title="Clear and cancel all lapsed demand where shift time has already passed"
                  >
                    Clear Lapsed Demand
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClearDemand}
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: "3px 8px",
                    borderRadius: 4,
                    border: "1px solid var(--line)",
                    background: "var(--surface-2)",
                    color: "var(--text-2)",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 3,
                  }}
                  title="Cancel and remove all unassigned roster rides for this date"
                >
                  Clear All Demand
                </button>
              </div>
            )}
          </div>

          {/* Inline alert ONLY if 100% of demand is lapsed with 0 routable */}
          {lapsedUnassigned.length > 0 && activeUnassigned.length === 0 && (
            <div style={{ marginTop: 10, fontSize: 11.5, color: "#dc2626", background: "rgba(220, 38, 38, 0.05)", padding: "6px 12px", borderRadius: 6, border: "1px solid rgba(220, 38, 38, 0.2)", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <span>All remaining passenger schedules for this shift have passed departure time today.</span>
              <button
                type="button"
                onClick={handleClearLapsedDemand}
                style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 4, border: "1px solid rgba(220, 38, 38, 0.4)", background: "#ffffff", color: "#dc2626", cursor: "pointer" }}
              >
                Clear Lapsed Demand ({lapsedUnassigned.length})
              </button>
            </div>
          )}

          {unassigned.length > 0 ? (
            <div style={{ marginTop: 14 }}>
              {/* Top Search & Filter Bar */}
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
                <div style={{ position: "relative", minWidth: 260, maxWidth: 360, flex: 1 }}>
                  <input
                    type="text"
                    placeholder="Search passenger name, code, dept, address..."
                    value={demandSearch}
                    onChange={(e) => setDemandSearch(e.target.value)}
                    style={{
                      height: 30,
                      padding: "0 10px 0 28px",
                      fontSize: 12,
                      border: "1px solid var(--line)",
                      borderRadius: 6,
                      background: "var(--surface)",
                      color: "var(--text-1)",
                      width: "100%",
                    }}
                  />
                  <span style={{ position: "absolute", left: 8, top: 7, pointerEvents: "none", color: "var(--text-3)" }}>
                    <SvgSearch size={13} color="currentColor" />
                  </span>
                </div>

                {empFilter && empFilter.length > 0 && (
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      background: "rgba(249, 79, 16, 0.1)",
                      color: "var(--brand, #F94F10)",
                      border: "1px solid rgba(249, 79, 16, 0.3)",
                      padding: "3px 10px",
                      borderRadius: 16,
                      fontSize: 11.5,
                      fontWeight: 700,
                    }}
                  >
                    <span>{empFilter.length} Selected Passengers</span>
                    <button
                      type="button"
                      onClick={() => {
                        setEmpFilter(null);
                        try { localStorage.removeItem("etms_route_planning_emp_filter"); } catch (_) {}
                      }}
                      style={{
                        background: "none",
                        border: "none",
                        color: "inherit",
                        cursor: "pointer",
                        padding: "0 2px",
                        fontSize: 12,
                        fontWeight: 700,
                      }}
                      title="Clear passenger filter to see all"
                    >
                      </button>
                  </span>
                )}

                <div style={{ fontSize: 11.5, color: "var(--text-2)" }}>
                  Showing <strong>{filteredDemand.length === 0 ? 0 : (demandPage - 1) * demandPageSize + 1}–{Math.min(demandPage * demandPageSize, filteredDemand.length)}</strong> of <strong>{filteredDemand.length}</strong> staff ({groupedDemand.reduce((acc, r) => acc + (r.rosters?.length || 0), 0)} commute legs)
                  {demandSearch && ` (filtered from ${groupedDemand.length})`}
                </div>
              </div>

              {/* Enterprise Rich Demand Ledger matching Roster */}
              <div className="table-wrap" style={{ borderRadius: 8, border: "1px solid var(--line)", width: "100%", overflowX: "auto" }}>
                <table className="table" style={{ fontSize: 12, width: "100%" }}>
                  <thead>
                    <tr style={{ background: "var(--surface-2)" }}>
                      <th style={{ width: 88 }}>EMP CODE</th>
                      <th style={{ minWidth: 120 }}>PASSENGER NAME</th>
                      <th style={{ width: 145 }}>DATE &amp; SHIFT</th>
                      <th style={{ minWidth: 220 }}>COMMUTE LEGS (PICKUP &amp; DROP FLOW)</th>
                      <th style={{ width: 78 }}>STATUS</th>
                      <th style={{ width: 92, textAlign: "right" }}>ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedDemand.map((row) => {
                      const emp = row.employee || {};
                      const s = row.shift || {};
                      const isNight = !!s.is_night;
                      const isF = emp.gender === "F";

                      const loginRoster = row.loginRoster;
                      const logoutRoster = row.logoutRoster;

                      const loginShift = loginRoster?.etms_shift || s;
                      const logoutShift = logoutRoster?.etms_shift || s;

                      const inTimeStr = formatTime12(loginShift?.login_time || (loginShift?.direction === "logout" ? loginShift?.logout_time : "02:30:00"));
                      const outTimeStr = formatTime12(logoutShift?.logout_time || (logoutShift?.direction === "login" ? logoutShift?.login_time : "11:30:00"));

                      const pickupAddr = loginRoster?.pickup_point || emp.pickup_point || emp.home_address || "Home Address";
                      const dropAddr = logoutRoster?.pickup_point || emp.pickup_point || emp.home_address || "Home Address";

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
                        <tr key={row.key} style={{ verticalAlign: "middle" }}>
                          {/* 1. EMP CODE */}
                          <td>
                            <code style={{ fontSize: 11.5, fontWeight: 700, padding: "2px 6px", background: "var(--surface-2)", borderRadius: 4, border: "1px solid var(--line)" }}>
                              {emp.emp_code || row.employee_id}
                            </code>
                          </td>

                          {/* 2. PASSENGER NAME */}
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <strong style={{ fontSize: 12.5, color: "var(--ink)" }}>{emp.name || `Employee #${row.employee_id}`}</strong>
                              {isF && <EscortPill label="ESCORT" />}
                            </div>
                            <div className="sub" style={{ fontSize: 11, color: "var(--text-3)", marginTop: 1 }}>
                              {emp.department || "Operations"}
                            </div>
                          </td>

                          {/* 3. DATE & SHIFT */}
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                              <span style={{ fontWeight: 700, color: "var(--text-1)", fontSize: 11.5 }}>
                                {s.code || `Shift #${s.id || "-"}`}
                              </span>
                              <span style={{ fontSize: 10, color: "var(--text-3)", background: "var(--surface-2)", padding: "1px 5px", borderRadius: 3 }}>
                                {row.ride_date}
                              </span>
                            </div>
                            <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 2, whiteSpace: "nowrap" }}>
                              {s.name || `Shift (${s.login_time?.slice(0, 5) || "02:30"} to ${s.logout_time?.slice(0, 5) || "11:30"})`}
                            </div>

                            {/* Inline Shift Quick-Changer */}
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
                                  color: "var(--text-2)",
                                  cursor: "pointer",
                                  maxWidth: 145,
                                  outline: "none",
                                }}
                                title="Click to instantly reassign this employee to a different shift"
                              >
                                {(shifts.data?.shifts || []).map((sh) => (
                                  <option key={sh.id} value={sh.id}>
                                    {sh.code} ({sh.login_time?.slice(0, 5) || ""}-{sh.logout_time?.slice(0, 5) || ""})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </td>

                          {/* 4. COMMUTE LEGS (PICKUP & DROP FLOW) */}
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
                                      background: isLoginLapsed && !loginRoster.trip_id && loginRoster.status !== "completed" ? "#fef2f2" : "var(--surface-2)",
                                      color: isLoginLapsed && !loginRoster.trip_id && loginRoster.status !== "completed" ? "#dc2626" : "var(--text-1)",
                                      border: isLoginLapsed && !loginRoster.trip_id && loginRoster.status !== "completed" ? "1px solid #fca5a5" : "1px solid var(--line)",
                                      whiteSpace: "nowrap",
                                    }}
                                    title={isLoginLapsed && !loginRoster.trip_id ? "Scheduled pickup time has passed today without vehicle allocation" : `Pickup at ${inTimeStr}`}
                                  >
                                    IN: {inTimeStr} {isLoginLapsed && !loginRoster.trip_id && loginRoster.status !== "completed" ? "(Time Over)" : ""}
                                  </span>
                                  <span style={{ fontWeight: 600, color: "var(--text-1)", maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={pickupAddr}>
                                    {pickupAddr}
                                  </span>
                                  <span style={{ color: "var(--text-3)", fontSize: 11 }}>&rarr;</span>
                                  <span style={{ color: "var(--text-2)", fontSize: 11, maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={campusName}>
                                    {campusName}
                                  </span>
                                </div>
                              ) : !logoutRoster ? (
                                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11 }}>
                                  <span style={{ padding: "2px 6px", borderRadius: 4, background: "var(--surface-2)", color: "var(--text-3)", fontSize: 9.5, fontWeight: 500 }}>IN</span>
                                  <span style={{ color: "var(--text-3)", fontStyle: "italic" }}>No Morning Pickup Scheduled</span>
                                </div>
                              ) : null}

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
                                      background: isLogoutLapsed && !logoutRoster.trip_id && logoutRoster.status !== "completed" ? "#fef2f2" : "var(--surface-2)",
                                      color: isLogoutLapsed && !logoutRoster.trip_id && logoutRoster.status !== "completed" ? "#dc2626" : "var(--text-1)",
                                      border: isLogoutLapsed && !logoutRoster.trip_id && logoutRoster.status !== "completed" ? "1px solid #fca5a5" : "1px solid var(--line)",
                                      whiteSpace: "nowrap",
                                    }}
                                    title={isLogoutLapsed && !logoutRoster.trip_id ? "Scheduled drop time has passed today without vehicle allocation" : `Drop at ${outTimeStr}`}
                                  >
                                    OUT: {outTimeStr} {isLogoutLapsed && !logoutRoster.trip_id && logoutRoster.status !== "completed" ? "(Time Over)" : ""}
                                  </span>
                                  <span style={{ color: "var(--text-2)", fontSize: 11, maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={campusName}>
                                    {campusName}
                                  </span>
                                  <span style={{ color: "var(--text-3)", fontSize: 11 }}>&rarr;</span>
                                  <span style={{ fontWeight: 600, color: "var(--text-1)", maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={dropAddr}>
                                    {dropAddr}
                                  </span>
                                </div>
                              ) : (
                                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11 }}>
                                  <span style={{ padding: "2px 6px", borderRadius: 4, background: "var(--surface-2)", color: "var(--text-3)", fontSize: 9.5, fontWeight: 500 }}>OUT</span>
                                  <span style={{ color: "var(--text-3)", fontStyle: "italic" }}>No Evening Drop Scheduled</span>
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 5. STATUS */}
                          <td>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              {loginRoster && (
                                <div style={{ minHeight: 20, display: "flex", alignItems: "center" }}>
                                  {isLoginLapsed && loginRoster.status !== "completed" && !loginRoster.trip_id && loginRoster.status !== "cancelled" ? (
                                    <span style={{ fontSize: 10, fontWeight: 700, color: "#dc2626", background: "rgba(220, 38, 38, 0.08)", padding: "1px 6px", borderRadius: 4 }}>
                                      Lapsed
                                    </span>
                                  ) : (
                                    statusPill(!loginRoster.trip_id && loginRoster.status === "booked" ? "Unrouted" : loginRoster.status)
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
                                    statusPill(!logoutRoster.trip_id && logoutRoster.status === "booked" ? "Unrouted" : logoutRoster.status)
                                  )}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 7. ACTIONS */}
                          <td style={{ textAlign: "right" }}>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                              {loginRoster && loginRoster.status !== "cancelled" && (
                                <button
                                  type="button"
                                  onClick={() => handleCancelSingleDemand(loginRoster)}
                                  style={{
                                    background: "rgba(239, 68, 68, 0.08)",
                                    color: "#ef4444",
                                    border: "1px solid rgba(239, 68, 68, 0.2)",
                                    borderRadius: 4,
                                    padding: "2px 7px",
                                    fontSize: 10.5,
                                    fontWeight: 650,
                                    cursor: "pointer",
                                    whiteSpace: "nowrap",
                                  }}
                                  title="Cancel morning pickup schedule"
                                >
                                  Cancel IN
                                </button>
                              )}
                              {logoutRoster && logoutRoster.status !== "cancelled" && (
                                <button
                                  type="button"
                                  onClick={() => handleCancelSingleDemand(logoutRoster)}
                                  style={{
                                    background: "rgba(239, 68, 68, 0.08)",
                                    color: "#ef4444",
                                    border: "1px solid rgba(239, 68, 68, 0.2)",
                                    borderRadius: 4,
                                    padding: "2px 7px",
                                    fontSize: 10.5,
                                    fontWeight: 650,
                                    cursor: "pointer",
                                    whiteSpace: "nowrap",
                                  }}
                                  title="Cancel evening drop schedule"
                                >
                                  Cancel OUT
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setAssignModalState({
                                  riders: [{
                                    employee_id: grp.employee_id,
                                    emp_code: grp.emp_code,
                                    name: grp.name,
                                    address: grp.home_address,
                                    lat: grp.home_lat,
                                    lng: grp.home_lng,
                                    gender: grp.gender,
                                    shift_id: (logoutRoster || loginRoster)?.shift_id,
                                    direction: logoutRoster ? "logout" : "login",
                                  }],
                                  mode: "existing",
                                  targetRouteIdx: -1,
                                  vehicleSize: 4,
                                })}
                                style={{
                                  background: "var(--wl-primary, var(--brand, #ea580c))",
                                  color: "#fff",
                                  border: "none",
                                  borderRadius: 4,
                                  padding: "2px 8px",
                                  fontSize: 10.5,
                                  fontWeight: 700,
                                  cursor: "pointer",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                + Assign
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Pagination Bar (Matching Second Image & Employee Master) */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 12,
                  marginTop: 10,
                  padding: "8px 12px",
                  background: "var(--surface-2)",
                  borderRadius: 8,
                  border: "1px solid var(--line)",
                  fontSize: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ color: "var(--text-3)", fontSize: 11.5 }}>Rows per page:</span>
                  <select
                    value={demandPageSize}
                    onChange={(e) => {
                      setDemandPageSize(Number(e.target.value));
                      setDemandPage(1);
                    }}
                    style={{
                      padding: "2px 6px",
                      borderRadius: 4,
                      border: "1px solid var(--line)",
                      background: "var(--surface)",
                      fontSize: 12,
                      fontWeight: 650,
                      cursor: "pointer",
                    }}
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                  <span style={{ color: "var(--text-2)", fontSize: 11.5 }}>
                    Showing {filteredDemand.length === 0 ? 0 : (demandPage - 1) * demandPageSize + 1}–{Math.min(demandPage * demandPageSize, filteredDemand.length)} of {filteredDemand.length} rides
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: "var(--text-2)", fontSize: 11.5, marginRight: 6 }}>
                    Page <strong>{demandPage}</strong> of <strong>{totalDemandPages}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setDemandPage(1)}
                    disabled={demandPage === 1}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 4,
                      border: "1px solid var(--line)",
                      background: demandPage === 1 ? "var(--surface-2)" : "var(--surface)",
                      color: demandPage === 1 ? "var(--text-3)" : "var(--ink)",
                      cursor: demandPage === 1 ? "not-allowed" : "pointer",
                      fontSize: 11,
                      fontWeight: 650,
                    }}
                  >
                    |◀ First
                  </button>
                  <button
                    type="button"
                    onClick={() => setDemandPage((p) => Math.max(1, p - 1))}
                    disabled={demandPage === 1}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 4,
                      border: "1px solid var(--line)",
                      background: demandPage === 1 ? "var(--surface-2)" : "var(--surface)",
                      color: demandPage === 1 ? "var(--text-3)" : "var(--ink)",
                      cursor: demandPage === 1 ? "not-allowed" : "pointer",
                      fontSize: 11,
                      fontWeight: 650,
                    }}
                  >
                    ◀ Prev
                  </button>

                  {/* Smart page number buttons */}
                  {Array.from({ length: totalDemandPages }, (_, i) => i + 1)
                    .filter((p) => p === 1 || p === totalDemandPages || Math.abs(p - demandPage) <= 1)
                    .map((p, idx, arr) => {
                      const prevP = arr[idx - 1];
                      const showEllipsis = prevP && p - prevP > 1;
                      return (
                        <React.Fragment key={p}>
                          {showEllipsis && <span style={{ color: "var(--text-3)", padding: "0 2px" }}>…</span>}
                          <button
                            type="button"
                            onClick={() => setDemandPage(p)}
                            style={{
                              padding: "3px 8px",
                              borderRadius: 4,
                              border: p === demandPage ? "1.5px solid var(--brand)" : "1px solid var(--line)",
                              background: p === demandPage ? "var(--brand)" : "var(--surface)",
                              color: p === demandPage ? "#ffffff" : "var(--ink)",
                              cursor: "pointer",
                              fontSize: 11,
                              fontWeight: 700,
                              minWidth: 26,
                              textAlign: "center",
                            }}
                          >
                            {p}
                          </button>
                        </React.Fragment>
                      );
                    })}

                  <button
                    type="button"
                    onClick={() => setDemandPage((p) => Math.min(totalDemandPages, p + 1))}
                    disabled={demandPage >= totalDemandPages}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 4,
                      border: "1px solid var(--line)",
                      background: demandPage >= totalDemandPages ? "var(--surface-2)" : "var(--surface)",
                      color: demandPage >= totalDemandPages ? "var(--text-3)" : "var(--ink)",
                      cursor: demandPage >= totalDemandPages ? "not-allowed" : "pointer",
                      fontSize: 11,
                      fontWeight: 650,
                    }}
                  >
                    Next ▶
                  </button>
                  <button
                    type="button"
                    onClick={() => setDemandPage(totalDemandPages)}
                    disabled={demandPage >= totalDemandPages}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 4,
                      border: "1px solid var(--line)",
                      background: demandPage >= totalDemandPages ? "var(--surface-2)" : "var(--surface)",
                      color: demandPage >= totalDemandPages ? "var(--text-3)" : "var(--ink)",
                      cursor: demandPage >= totalDemandPages ? "not-allowed" : "pointer",
                      fontSize: 11,
                      fontWeight: 650,
                    }}
                  >
                    Last ▶|
                  </button>
                </div>
              </div>
            </div>
          ) : existingDayTrips.data?.trips?.length > 0 && (activePlan?.overflow_employees?.length || 0) === 0 && activeUnassigned.length === 0 ? (
            <div
              style={{
                padding: "12px 18px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
                background: "rgba(22, 163, 74, 0.05)",
                border: "1px solid rgba(22, 163, 74, 0.25)",
                borderRadius: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span style={{ fontSize: 13, fontWeight: 750, color: "#16a34a" }}>
                  All Riders Routed ({existingDayTrips.data.trips.length} Corridors)
                </span>
                <span style={{ color: "var(--text-3)" }}>·</span>
                <span style={{ fontSize: 12, color: "var(--text-2)" }}>
                  {existingDayTrips.data.trips.length} active trip(s) allocated for {date}.
                </span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button
                  type="button"
                  className="etms-btn etms-btn--primary"
                  style={{ fontSize: 11.5, fontWeight: 700, height: 28, padding: "0 12px", background: "var(--brand, #ea580c)" }}
                  onClick={() => navigate(`/w/corporate_live/cab-allocation?date=${date}`)}
                >
                  Cab Allocation Desk &rarr;
                </button>
                {unassignedDropCount > 0 && direction === "login" && (
                  <button
                    type="button"
                    className="btn"
                    style={{ fontSize: 11, fontWeight: 700, height: 28, color: "#ea580c", borderColor: "#ea580c", background: "rgba(234, 88, 12, 0.06)" }}
                    onClick={() => handleSelectShift(shiftId, "logout")}
                  >
                    Plan Drop ({unassignedDropCount} Waiting)
                  </button>
                )}
                {unassignedLoginCount > 0 && direction === "logout" && (
                  <button
                    type="button"
                    className="btn"
                    style={{ fontSize: 11, fontWeight: 700, height: 28, color: "#0284c7", borderColor: "#0284c7", background: "rgba(2, 132, 199, 0.06)" }}
                    onClick={() => handleSelectShift(shiftId, "login")}
                  >
                    Plan Pickup ({unassignedLoginCount} Waiting)
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="empty" style={{ padding: "30px 16px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
              <div style={{ fontSize: 13, color: "var(--text-2)" }}>
                No unassigned passengers found for this shift on <strong>{date}</strong> with direction <strong>{direction.toUpperCase()}</strong> under <strong>{cust.customers.find((c) => c.id === cust.customerId)?.name || "selected client"}</strong>.
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                {!cust.customers.length && (
                  <button
                    type="button"
                    className="btn small"
                    style={{ fontSize: 11.5, fontWeight: 700, borderRadius: 6, border: "none", background: "#191922", color: "#ffffff", cursor: "pointer", padding: "0 12px" }}
                    onClick={() => navigate("/corporate/clients")}
                  >
                    + Register Corporate Client / Campus
                  </button>
                )}
                <button
                  type="button"
                  className="btn small"
                  style={{ fontSize: 11.5, fontWeight: 650, borderRadius: 6, border: "1px solid var(--line)", background: "var(--surface)", color: "var(--text-1)" }}
                  onClick={() => setDirection(direction === "login" ? "logout" : "login")}
                >
                  Switch Direction to {direction === "login" ? "Drop" : "Pickup"}
                </button>
                <button
                  type="button"
                  className="btn small"
                  style={{ fontSize: 11.5, fontWeight: 650, borderRadius: 6, border: "1px solid var(--line)", background: "var(--surface)", color: "var(--text-1)" }}
                  onClick={() => handleSelectShift("all")}
                >
                  View All Shifts
                </button>
                <button
                  type="button"
                  className="btn small"
                  style={{ fontSize: 11.5, fontWeight: 650, borderRadius: 6, border: "1px solid var(--line)", background: "var(--surface)", color: "var(--text-1)" }}
                  onClick={() => setDate(today())}
                >
                  Switch to Today ({today()})
                </button>
              </div>
            </div>
          )}
        </div>
              </>
      )}

      {/* 4. OPTIMIZED VRP PLAN RESULTS (HIGH-DENSITY CONSOLE) */}
      {activePlan && viewMode !== "roster" && (
        <>
          <div style={{ display: "flex", gap: 8, alignItems: "flex-start", marginBottom: 6, flexWrap: "wrap" }}>
{/* FLEET INVENTORY SHORTAGE WARNING BANNER */}
          {(activePlan.garage_deficit || activePlan.summary?.fleet_sourcing?.garage_deficit) && (
            (() => {
              const def = activePlan.garage_deficit || activePlan.summary?.fleet_sourcing?.garage_deficit;
              return (
                <div
                  style={{
                    background: "rgba(220, 38, 38, 0.08)",
                    border: "1.5px solid #dc2626",
                    borderRadius: 8,
                    padding: "4px 10px",
                    marginBottom: 0, flex: 1, minWidth: 280,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    boxShadow: "0 2px 8px rgba(220, 38, 38, 0.08)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                    <span style={{ fontSize: 13 }}></span>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 750, color: "#991b1b", display: "flex", alignItems: "center", gap: 6 }}>
                        <span>{def.total_cabs_short} Cabs Deficit ({def.total_seats_short} Seats)</span>
                        {activePlan.fleet_shortage_warning && (
                          <span style={{ fontSize: 11, fontWeight: 600, color: "#b91c1c" }}>
                            • {activePlan.fleet_shortage_warning}
                          </span>
                        )}
                        {activePlan.analytics?.fleet_utilization_pct != null && (
                          <span style={{ fontSize: 11, fontWeight: 700, background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 999, padding: "1px 8px", color: "#991b1b" }}>
                            {activePlan.analytics.fleet_utilization_pct}% Seat Utilization
                          </span>
                        )}
                      </div>
                      
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn small"
                      style={{
                        background: "#dc2626",
                        color: "#ffffff",
                        border: "none",
                        fontWeight: 750,
                        fontSize: 11.5,
                        padding: "6px 14px",
                        borderRadius: 5,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        boxShadow: "0 2px 4px rgba(220,38,38,0.3)",
                      }}
                      onClick={() => {
                        setFleetMode("inventory");
                        setShowFleetModal(true);
                      }}
                      title="Open Fleet Mix & Stock to increase garage active quota or add market vendor cabs"
                    >
                      Fix Stock in Fleet Mix &rarr;
                    </button>
                  </div>
                </div>
              );
            })()
          )}

          {/* OVERFLOW POOL SMART ALERT BOX (Zero Clutter, Clean Table on Expand) */}
          {activePlan.overflow_employees?.length > 0 && (
            <div style={{ marginBottom: 0, flex: 1, minWidth: 280 }}>
              <div
                style={{
                  background: "rgba(217, 119, 6, 0.08)",
                  border: "1px solid rgba(217, 119, 6, 0.3)",
                  borderRadius: 6,
                  padding: "4px 10px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "nowrap",
                  gap: 10,
                  whiteSpace: "nowrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis" }}>
                  <span style={{ fontSize: 13 }}></span>
                  <strong style={{ color: "#b45309" }}>
                    {activePlan.overflow_employees.length} Unassigned Outlier{activePlan.overflow_employees.length > 1 ? "s" : ""}
                  </strong>
                  
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn small"
                    style={{
                      height: 24,
                      fontSize: 10.5,
                      fontWeight: 650,
                      background: "var(--surface)",
                      border: "1px solid var(--line)",
                      color: "var(--text-1)",
                      cursor: "pointer",
                    }}
                    onClick={() => setViewMode("roster")}
                  >
                    Review ({activePlan.overflow_employees.length})
                  </button>

                  <button
                    type="button"
                    className="btn small"
                    style={{
                      height: 24,
                      fontSize: 10.5,
                      fontWeight: 700,
                      background: "#191922",
                      border: "1px solid #191922",
                      color: "#ffffff",
                      padding: "0 10px",
                      cursor: "pointer",
                    }}
                    onClick={async () => {
                      setOptimizing(true);
                      try {
                        const res = await api("/etms/routes/optimize", {
                          method: "POST",
                          body: {
                            customer_id: cust.customerId,
                            site_id: siteId,
                            shift_id: shiftId,
                            ride_date: date,
                            direction,
                            max_seats: maxSeats,
                            allow_small_cabs: true,
                            fleet_mix: fleetMix,
                            fleet_inventory: fleetInventory,
                          },
                        });
                        setPlan(res);
                      } catch (e) {
                        setErr(e.message);
                      } finally {
                        setOptimizing(false);
                      }
                    }}
                    title="Auto-dispatch dedicated feeder sedans for remaining unassigned outliers"
                  >
                    + Auto-Allocate Cabs for Outliers
                  </button>
                </div>
              </div>

              
          
            </div>
          )}
          </div>

          {activePlan.cross_branch_opportunities?.length > 0 && (
            <div style={{ background: "rgba(2, 132, 199, 0.08)", border: "1px solid rgba(2, 132, 199, 0.3)", borderRadius: 8, padding: "8px 14px", marginBottom: 10, fontSize: 11.5, color: "#0369a1", fontWeight: 600 }}>
              Cross-Branch Backhaul Eligible: {activePlan.cross_branch_opportunities.map((cb) => cb.note).join(" | ")}
            </div>
          )}

          {/* SMART EXCEPTION FILTER & ACTION TOOLBAR */}
          <div
            style={{
              background: "var(--surface)",
              borderRadius: 10,
              border: "1px solid var(--line)",
              padding: "10px 14px",
              marginBottom: 12,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            {/* Left: Exception Filter Chips & Search Input */}
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {/* Search Box */}
              <div style={{ position: "relative", minWidth: 220 }}>
                <input
                  type="text"
                  placeholder="Filter corridor, plate, driver, stop..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{
                    height: 28,
                    padding: "0 10px 0 28px",
                    fontSize: 11.5,
                    border: "1px solid var(--line)",
                    borderRadius: 6,
                    background: "var(--surface-2)",
                    color: "var(--text-1)",
                    width: "100%",
                  }}
                />
                <span style={{ position: "absolute", left: 8, top: 7, pointerEvents: "none", color: "var(--text-3)" }}>
                  <SvgSearch size={12} color="currentColor" />
                </span>
              </div>

              {/* Triage Chips & Fleet Requirement Filters */}
              <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => setFilterException("all")}
                  style={{
                    height: 26,
                    padding: "0 10px",
                    borderRadius: 14,
                    fontSize: 11,
                    fontWeight: 700,
                    border: filterException === "all" ? "1.5px solid var(--brand)" : "1px solid var(--line)",
                    background: filterException === "all" ? "var(--brand-50, rgba(2, 132, 199, 0.08))" : "var(--surface)",
                    color: filterException === "all" ? "var(--brand)" : "var(--text-2)",
                    cursor: "pointer",
                  }}
                >
                  All ({filterCounts.all})
                </button>

                {filterCounts.login > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilterException("login")}
                    style={{
                      height: 26,
                      padding: "0 9px",
                      borderRadius: 14,
                      fontSize: 11,
                      fontWeight: 700,
                      border: filterException === "login" ? "1.5px solid #0284c7" : "1px solid var(--line)",
                      background: filterException === "login" ? "rgba(2, 132, 199, 0.12)" : "var(--surface)",
                      color: filterException === "login" ? "#0284c7" : "var(--text-2)",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                    title="View only Morning Home to Office Pickup corridors"
                  >
                    <span>Pickup ({filterCounts.login})</span>
                  </button>
                )}

                {filterCounts.logout > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilterException("logout")}
                    style={{
                      height: 26,
                      padding: "0 9px",
                      borderRadius: 14,
                      fontSize: 11,
                      fontWeight: 700,
                      border: filterException === "logout" ? "1.5px solid #ea580c" : "1px solid var(--line)",
                      background: filterException === "logout" ? "rgba(234, 88, 12, 0.12)" : "var(--surface)",
                      color: filterException === "logout" ? "#ea580c" : "var(--text-2)",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                    title="View only Evening Office to Home Drop corridors"
                  >
                    <span>Drop ({filterCounts.logout})</span>
                  </button>
                )}



                <button
                  type="button"
                  onClick={() => setFilterException("escort")}
                  style={{
                    height: 26,
                    padding: "0 9px",
                    borderRadius: 14,
                    fontSize: 11,
                    fontWeight: 700,
                    border: filterException === "escort" ? "1.5px solid #7e22ce" : "1px solid var(--line)",
                    background: filterException === "escort" ? "rgba(126, 34, 206, 0.08)" : "var(--surface)",
                    color: filterException === "escort" ? "#7e22ce" : "var(--text-2)",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                  title="Filter corridors requiring security guard escort"
                >
                  <SvgShield size={11} color="currentColor" />
                  <span>Escort ({filterCounts.escort})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setFilterException("low_occupancy")}
                  style={{
                    height: 26,
                    padding: "0 9px",
                    borderRadius: 14,
                    fontSize: 11,
                    fontWeight: 700,
                    border: filterException === "low_occupancy" ? "1.5px solid #d97706" : "1px solid var(--line)",
                    background: filterException === "low_occupancy" ? "rgba(217, 122, 6, 0.08)" : "var(--surface)",
                    color: filterException === "low_occupancy" ? "#d97706" : "var(--text-2)",
                    cursor: "pointer",
                  }}
                  title="Cabs with <50% seat occupancy"
                >
                  Low Pax ({filterCounts.low_occupancy})
                </button>
                {filterCounts.low_occupancy > 0 && (
                  <button
                    type="button"
                    onClick={handleMergeLowPax}
                    style={{
                      height: 26,
                      padding: "0 9px",
                      borderRadius: 14,
                      fontSize: 11,
                      fontWeight: 700,
                      border: "1px solid #ea580c",
                      background: "rgba(234, 88, 12, 0.08)",
                      color: "#ea580c",
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                    title="Merge low-occupancy feeder corridors into nearby same-shift cabs"
                  >
                    Merge Low-Pax ({filterCounts.low_occupancy})
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setFilterException("long_transit")}
                  style={{
                    height: 26,
                    padding: "0 9px",
                    borderRadius: 14,
                    fontSize: 11,
                    fontWeight: 700,
                    border: filterException === "long_transit" ? "1.5px solid var(--brand)" : "1px solid var(--line)",
                    background: filterException === "long_transit" ? "var(--brand-50, rgba(2, 132, 199, 0.08))" : "var(--surface)",
                    color: filterException === "long_transit" ? "var(--brand)" : "var(--text-2)",
                    cursor: "pointer",
                  }}
                  title="Cabs with estimated transit time > 60 mins"
                >
                  &gt;60m ({filterCounts.long_transit})
                </button>
              </div>
            </div>

            {/* Right: Actions (Single source of truth) */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {/* Action buttons: if allocated view vs proposal */}
              {activePlan.is_allocated_view ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span
                    style={{
                      background: "rgba(22, 163, 74, 0.1)",
                      color: "#16a34a",
                      fontWeight: 750,
                      padding: "4px 10px",
                      borderRadius: 6,
                      fontSize: 11.5,
                      border: "1px solid rgba(22, 163, 74, 0.25)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                    }}
                  >
                    <SvgCheck size={12} color="#16a34a" />
                    <span>Allocated ({activePlan.routes.length} Cabs)</span>
                  </span>
                  <button
                    type="button"
                    className="etms-btn etms-btn--primary"
                    style={{ height: 28, fontSize: 11.5, fontWeight: 700, padding: "0 12px", background: "var(--brand, #ea580c)" }}
                    onClick={() => navigate(`/w/corporate_live/cab-allocation?date=${date}`)}
                  >
                    Cab Allocation Desk &rarr;
                  </button>
                </div>
              ) : selectedRoutesForBatch.size > 0 ? (
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <button
                    type="button"
                    disabled={committing || !selectedRoutesValidation.canDispatch}
                    onClick={() => {
                      if (!selectedRoutesValidation.canDispatch) return;
                      const routesToDispatch = activePlan.routes.filter((r) => selectedRoutesForBatch.has(r.route_index));
                      handleCommit(routesToDispatch);
                    }}
                    style={{
                      background: !selectedRoutesValidation.canDispatch ? "#fef3c7" : "var(--brand, #ea580c)",
                      color: !selectedRoutesValidation.canDispatch ? "#b45309" : "#ffffff",
                      fontWeight: 700,
                      height: 28,
                      padding: "0 14px",
                      fontSize: 11.5,
                      border: !selectedRoutesValidation.canDispatch ? "1px solid #fde68a" : "none",
                      borderRadius: 6,
                      cursor: !selectedRoutesValidation.canDispatch ? "not-allowed" : "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      boxShadow: !selectedRoutesValidation.canDispatch ? "none" : "0 2px 6px rgba(234, 88, 12, 0.25)",
                    }}
                    title={selectedRoutesValidation.reason || `Approve ${selectedRoutesForBatch.size} selected corridors and send to Cab Allocation Desk`}
                  >
                    {!selectedRoutesValidation.canDispatch ? <span></span> : <SvgBolt size={12} color="#ffffff" />}
                    <span>
                      {committing
                        ? "Sending…"
                        : !selectedRoutesValidation.canDispatch
                        ? selectedRoutesValidation.blockerText
                        : `Approve Selected (${selectedRoutesForBatch.size}) -> Cab Allocation`}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={committing}
                    onClick={() => setSelectedRoutesForBatch(new Set())}
                    style={{
                      height: 28,
                      padding: "0 10px",
                      fontSize: 11,
                      fontWeight: 650,
                      background: "var(--surface)",
                      color: "var(--text-2)",
                      border: "1px solid var(--line)",
                      borderRadius: 6,
                      cursor: "pointer",
                    }}
                    title="Clear selected corridors"
                  >
                    Clear ({selectedRoutesForBatch.size})
                  </button>
                </div>
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <button
                    type="button"
                    disabled={committing || !activePlan.routes?.length || !planAllValidation.canDispatch}
                    onClick={() => {
                      if (!planAllValidation.canDispatch) return;
                      handleCommit(activePlan.routes);
                    }}
                    style={{
                      background: !planAllValidation.canDispatch ? "#fef3c7" : "var(--brand, #ea580c)",
                      color: !planAllValidation.canDispatch ? "#b45309" : "#ffffff",
                      fontWeight: 700,
                      height: 28,
                      padding: "0 14px",
                      fontSize: 11.5,
                      border: !planAllValidation.canDispatch ? "1px solid #fde68a" : "none",
                      borderRadius: 6,
                      cursor: !planAllValidation.canDispatch ? "not-allowed" : "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      boxShadow: !planAllValidation.canDispatch ? "none" : "0 2px 6px rgba(234, 88, 12, 0.25)",
                    }}
                    title={planAllValidation.reason || "Approve all corridors and send to Cab Allocation Desk"}
                  >
                    {!planAllValidation.canDispatch ? <span></span> : <SvgBolt size={12} color="#ffffff" />}
                    <span>
                      {committing
                        ? "Sending…"
                        : !planAllValidation.canDispatch
                        ? planAllValidation.blockerText
                        : `Approve All (${activePlan.routes.length}) -> Cab Allocation`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={selectAllRoutes}
                    style={{
                      height: 28,
                      padding: "0 10px",
                      fontSize: 11,
                      fontWeight: 650,
                      background: "var(--surface)",
                      color: "var(--brand)",
                      border: "1px solid var(--brand)",
                      borderRadius: 6,
                      cursor: "pointer",
                    }}
                    title="Select specific corridors to approve"
                  >
                    Select All
                  </button>
                </div>
              )}

              {/* Discard / Cancel Proposal Button (Only for uncommitted proposed plan) */}
              {plan && (
                <button
                  type="button"
                  disabled={committing}
                  onClick={handleDiscardPlan}
                  style={{
                    background: "var(--surface)",
                    color: "#dc2626",
                    border: "1px solid rgba(220, 38, 38, 0.4)",
                    borderRadius: 6,
                    height: 28,
                    padding: "0 10px",
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                  title="Discard this AI route proposal and start over"
                >
                  Discard Plan
                </button>
              )}
            </div>
          </div>

          {/* 5. MAIN CONTENT LAYOUT: SPLIT / TABLE / MAP */}
          {viewMode === "table" ? (
            /* FULL TABLE VIEW (100% Width) */
            <div style={{ marginBottom: 20 }}>
              <RoutePlanningLedger
                routes={filteredRoutes}
                selectedRouteIdx={selectedRouteIdx}
                onSelectRoute={(idx) => {
                  setSelectedRouteIdx(idx);
                  setViewMode("split");
                }}
                viewMode="table"
                selectedRoutes={selectedRoutesForBatch}
                onToggleSelect={toggleSelectRoute}
                onSelectAll={selectAllRoutes}
                onApproveRoute={(r) => handleCommit([r])}
                onSplitRoute={handleSplitCorridor}
                committing={committing}
              />
            </div>
          ) : viewMode === "map" ? (
            /* FULL MAP VIEW (100% Width Pure Map Focus, Zero Ledger Clutter) */
            <div style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box", marginBottom: 20 }}>
              <RoutePlanningInspector
                route={selectedRoute}
                routeIndex={selectedRouteIdx}
                plan={activePlan}
                hoveredStop={hoveredStop}
                onHoverStop={setHoveredStop}
                onApproveRoute={(r) => handleCommit([r])}
                committing={committing}
                mapMode={mapMode}
                setMapMode={setMapMode}
                mapData={mapData}
                onSelectRoute={setSelectedRouteIdx}
                availableVehicles={availableVehiclesList}
                availableDrivers={availableDriversList}
                onUpdateVehicleDriver={handleUpdateRouteVehicleDriver}
              />
            </div>
          ) : (
            /* SPLIT VIEW (Master-Detail: Left Corridor Ledger + Right Focused Inspector) */
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(320px, 42%) minmax(0, 1fr)",
                gap: 14,
                alignItems: "flex-start",
                marginBottom: 20,
                width: "100%",
                maxWidth: "100%",
                boxSizing: "border-box",
              }}
            >
              {/* Left Column: High-Density Route Ledger */}
              <div style={{ minWidth: 0, width: "100%", boxSizing: "border-box" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    Corridor Ledger ({filteredRoutes.length} of {activePlan.routes.length})
                  </span>
                  <span style={{ fontSize: 10.5, color: "var(--text-3)" }}>
                    Click row to focus map &amp; stops
                  </span>
                </div>

                <RoutePlanningLedger
                  routes={filteredRoutes}
                  selectedRouteIdx={selectedRouteIdx}
                  onSelectRoute={setSelectedRouteIdx}
                  viewMode="split"
                  selectedRoutes={selectedRoutesForBatch}
                  onToggleSelect={toggleSelectRoute}
                  onSelectAll={selectAllRoutes}
                  onApproveRoute={(r) => handleCommit([r])}
                  onSplitRoute={handleSplitCorridor}
                  committing={committing}
                />
              </div>

              {/* Right Column: Sticky Selected Route Inspector & Map */}
              <div style={{ position: "sticky", top: 16, width: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box" }}>
                <RoutePlanningInspector
                  route={selectedRoute}
                  routeIndex={selectedRouteIdx}
                  plan={activePlan}
                  hoveredStop={hoveredStop}
                  onHoverStop={setHoveredStop}
                  onApproveRoute={(r) => handleCommit([r])}
                  committing={committing}
                  mapMode={mapMode}
                  setMapMode={setMapMode}
                  mapData={mapData}
                  onSelectRoute={setSelectedRouteIdx}
                  availableVehicles={availableVehiclesList}
                  availableDrivers={availableDriversList}
                  onUpdateVehicleDriver={handleUpdateRouteVehicleDriver}
                />
              </div>
            </div>
          )}
        </>
      )}

      {/* CUSTOM FLEET MIX & GARAGE INVENTORY MODAL */}
      {showFleetModal && (
        <Modal
          title="Fleet Sizing & Garage Inventory Configuration"
          onClose={() => setShowFleetModal(false)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 440 }}>
            {/* Mode Switcher Tabs */}
            <div style={{ display: "flex", borderBottom: "1px solid var(--line)", gap: 6, paddingBottom: 6 }}>
              <button
                type="button"
                className="btn small"
                onClick={() => setFleetMode("mix")}
                style={{
                  fontWeight: fleetMode === "mix" ? 700 : 500,
                  background: fleetMode === "mix" ? "#191922" : "var(--surface-2)",
                  color: fleetMode === "mix" ? "#ffffff" : "var(--text-1)",
                  border: "1px solid var(--line)",
                  fontSize: 11.5,
                  padding: "4px 12px",
                  cursor: "pointer",
                }}
              >
                1. Allowed Fleet Mix (Checkboxes)
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => setFleetMode("inventory")}
                style={{
                  fontWeight: fleetMode === "inventory" ? 700 : 500,
                  background: fleetMode === "inventory" ? "#191922" : "var(--surface-2)",
                  color: fleetMode === "inventory" ? "#ffffff" : "var(--text-1)",
                  border: "1px solid var(--line)",
                  fontSize: 11.5,
                  padding: "4px 12px",
                  cursor: "pointer",
                }}
              >
                2. Exact Garage Stock (Cabs Count)
              </button>
            </div>

            {/* TAB 1: ALLOWED SIZES (FLEET MIX) */}
            {fleetMode === "mix" ? (
              <div>
                <div style={{ fontSize: 11.5, color: "var(--text-3)", marginBottom: 10 }}>
                  Select allowed vehicle capacities for AI route clustering. Densest corridors will prioritize the largest checked size:
                </div>

                {/* Quick Presets */}
                <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn small"
                    style={{ fontSize: 10.5, fontWeight: 650, background: "var(--surface-2)", cursor: "pointer" }}
                    onClick={() => setFleetMix([12, 8, 4])}
                  >
                    Preset: 4S, 8S &amp; 12S
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    style={{ fontSize: 10.5, fontWeight: 650, background: "var(--surface-2)", cursor: "pointer" }}
                    onClick={() => setFleetMix([6, 4])}
                  >
                    Preset: Small Cabs (4S &amp; 6S)
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    style={{ fontSize: 10.5, fontWeight: 650, background: "var(--surface-2)", cursor: "pointer" }}
                    onClick={() => setFleetMix(customSeaters)}
                  >
                    Select All
                  </button>
                </div>

                {/* Checklist Grid */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 14 }}>
                  {customSeaters.map((s) => {
                    const isChecked = fleetMix.includes(s);
                    return (
                      <label
                        key={s}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          padding: "8px 12px",
                          borderRadius: 6,
                          background: isChecked ? "rgba(25, 25, 34, 0.05)" : "var(--surface-2)",
                          border: isChecked ? "1.5px solid #191922" : "1px solid var(--line)",
                          cursor: "pointer",
                          fontSize: 12,
                          fontWeight: isChecked ? 700 : 500,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setFleetMix([...fleetMix, s].sort((a, b) => b - a));
                            } else {
                              if (fleetMix.length > 1) {
                                setFleetMix(fleetMix.filter((x) => x !== s));
                              }
                            }
                          }}
                        />
                        <span>{s}-Seater ({s >= 12 ? "Traveller" : s >= 8 ? "MPV" : s >= 6 ? "SUV" : "Sedan"})</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* TAB 2: EXACT GARAGE STOCK (INVENTORY COUNT) */
              <div>
                <div style={{ fontSize: 11.5, color: "var(--text-3)", marginBottom: 10 }}>
                  Enter the exact number of active cabs in your garage. AI will strictly plan routes within these vehicle quotas:
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
                  {customSeaters.map((s) => (
                    <div
                      key={s}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "6px 12px",
                        background: "var(--surface-2)",
                        border: "1px solid var(--line)",
                        borderRadius: 6,
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 650 }}>
                        {s}-Seater ({s >= 12 ? "Traveller" : s >= 8 ? "MPV" : s >= 6 ? "SUV" : "Sedan"})
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={fleetInventory[s] ?? 0}
                          onChange={(e) => {
                            const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                            setFleetInventory({ ...fleetInventory, [s]: val });
                          }}
                          style={{ width: 60, height: 28, textAlign: "center", fontSize: 12, fontWeight: 700, borderRadius: 4, border: "1px solid var(--line)" }}
                        />
                        <span style={{ fontSize: 11, color: "var(--text-3)" }}>Cabs</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div style={{ background: "rgba(2, 132, 199, 0.08)", border: "1px solid rgba(2, 132, 199, 0.25)", padding: "8px 12px", borderRadius: 6, fontSize: 11.5, color: "#0284c7" }}>
                  <strong>Total Fleet Capacity:</strong> {
                    Object.keys(fleetInventory).reduce((sum, s) => sum + (Number(s) * (Number(fleetInventory[s]) || 0)), 0)
                  } Seats across {
                    Object.values(fleetInventory).reduce((sum, c) => sum + (Number(c) || 0), 0)
                  } Garage Vehicles.
                </div>
              </div>
            )}

            {/* ADD CUSTOM SEATER CAPACITY */}
            <div style={{ borderTop: "1px dashed var(--line)", paddingTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", marginBottom: 6 }}>
                + Add Custom Seater (e.g. 5, 14, 20-Seater):
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  type="number"
                  min="2"
                  max="60"
                  placeholder="e.g. 5 or 14"
                  value={newSeaterInput}
                  onChange={(e) => setNewSeaterInput(e.target.value)}
                  style={{ width: 120, height: 30, fontSize: 12, padding: "0 8px", borderRadius: 5, border: "1px solid var(--line)" }}
                />
                <button
                  type="button"
                  className="btn small"
                  style={{ height: 30, fontSize: 11.5, fontWeight: 650, background: "#191922", color: "#ffffff", border: "none", borderRadius: 5, cursor: "pointer" }}
                  onClick={() => {
                    const num = parseInt(newSeaterInput, 10);
                    if (num && num >= 2 && !customSeaters.includes(num)) {
                      const updated = [...customSeaters, num].sort((a, b) => a - b);
                      setCustomSeaters(updated);
                      setFleetMix([...fleetMix, num].sort((a, b) => b - a));
                      setFleetInventory({ ...fleetInventory, [num]: 2 });
                      setNewSeaterInput("");
                    }
                  }}
                >
                  + Add Custom Size
                </button>
              </div>
            </div>

            {/* Footer Apply Button */}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, borderTop: "1px solid var(--line)", paddingTop: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn small"
                style={{ fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                onClick={() => setShowFleetModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn small"
                style={{ fontSize: 12, fontWeight: 650, background: "var(--surface-2)", border: "1px solid var(--line)", cursor: "pointer" }}
                onClick={() => {
                  setShowFleetModal(false);
                  setMaxSeats("custom_mix");
                  if (activePlan) {
                    setTimeout(() => {
                      handleOptimize();
                    }, 60);
                  }
                }}
              >
                Save Settings
              </button>
              <button
                type="button"
                className="btn primary small"
                style={{ fontSize: 12, fontWeight: 700, background: "#191922", color: "#ffffff", border: "none", padding: "0 16px", height: 32, cursor: "pointer" }}
                onClick={() => {
                  setShowFleetModal(false);
                  setMaxSeats("custom_mix");
                  setTimeout(() => {
                    handleOptimize();
                  }, 60);
                }}
              >
                Apply &amp; Re-Optimize Routes &rarr;
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* DAY DEMAND MATRIX MODAL */}
      <DayDemandMatrixModal
        isOpen={demandMatrixOpen}
        onClose={() => setDemandMatrixOpen(false)}
        shifts={shifts.data?.shifts || []}
        dayRoster={dayRoster.data?.roster || []}
        currentDate={date}
        onSelectAndRoute={(sId, dir) => {
          setDemandMatrixOpen(false);
          handleSelectShift(sId, dir);
        }}
      />
    </>
  );
}
