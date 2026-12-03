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
import RouteScenarioModal from "./components/RouteScenarioModal.jsx";
import { getVehicleClassInfo } from "./services/routeEngine.js";
const RouteExportStudioLazy = lazy(() => import("./components/RouteExportStudio.jsx"));
const RouteExportStudio = (props) => (
  <Suspense fallback={null}><RouteExportStudioLazy {...props} /></Suspense>
);
const DayDemandMatrixModalLazy = lazy(() => import("./components/DayDemandMatrixModal.jsx"));
const DayDemandMatrixModal = (props) => (
  <Suspense fallback={null}><DayDemandMatrixModalLazy {...props} /></Suspense>
);
import { formatShiftLabel, formatDurationHm, EtmsShiftDropdown } from "./components/shiftUtils.jsx";
import "./etms.css";

export function formatSmartRouteTitle(route, num) {
  if (route?.display_title && /^[A-Z]{2,4}\s+—\s+/.test(route.display_title)) {
    return `Route ${num} · ${route.display_title}`;
  }
  const stops = (route?.stops || []).filter(
    (s) => s.employee_id || (s.kind !== "site_drop" && s.kind !== "site_pickup")
  );
  const isOut = String(route?.direction || "").toLowerCase() === "logout";
  const anchor = isOut ? stops[stops.length - 1] : stops[0];
  const rawAddr = String(anchor?.address || route?.belt_label || "Zone").trim();
  const parts = rawAddr.split(/[,\s]+/).filter((t) => t && !/^\d{5,6}$/.test(t));
  const cityToken = parts.length > 1 ? parts[parts.length - 1] : (parts[0] || "LOC");
  const cityCode =
    route?.city_code ||
    cityToken.replace(/[^a-zA-Z]/g, "").slice(0, 3).toUpperCase().padEnd(3, "X");
  const areaTokens = parts.length > 1 ? parts.slice(0, -1) : parts;
  const landmark = (areaTokens.slice(-3).join(" ") || cityToken).slice(0, 26);
  return `Route ${num} · ${cityCode} — ${landmark || "Zone"}`;
}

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
  const [fleetMode, setFleetMode] = useState(() => savedFleetCfg?.fleetMode || "inventory"); // "mix" | "inventory"
  const [fleetMix, setFleetMix] = useState(() => Array.isArray(savedFleetCfg?.fleetMix) ? savedFleetCfg.fleetMix : [12, 8, 4]);
  const [customSeaters, setCustomSeaters] = useState(() => Array.isArray(savedFleetCfg?.customSeaters) ? savedFleetCfg.customSeaters : [4, 6, 7, 8, 12]);
  const [newSeaterInput, setNewSeaterInput] = useState("");
  const [fleetInventory, setFleetInventory] = useState(() => (savedFleetCfg?.fleetInventory && typeof savedFleetCfg.fleetInventory === "object") ? savedFleetCfg.fleetInventory : { 12: 2, 8: 3, 7: 4, 6: 4, 4: 5 });

  useEffect(() => {
    try {
      localStorage.setItem("etms_fleet_config_v1", JSON.stringify({
        maxSeats,
        fleetMode,
        fleetMix,
        customSeaters,
        fleetInventory,
      }));
    } catch {}
  }, [maxSeats, fleetMode, fleetMix, customSeaters, fleetInventory]);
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
    return `zenia_etms_draft_plan_${cust.customerId}_${siteId}_${date}_${direction}_${shiftId}_v3`;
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
  const [unassignedLegFilter, setUnassignedLegFilter] = useState("all"); // "all" | "login" | "logout"

  // Reset pagination when filter criteria change
  useEffect(() => {
    setDemandPage(1);
  }, [direction, shiftId, date, demandSearch]);

  // Smart Layout & Triage State
  const [selectedRouteIdx, setSelectedRouteIdx] = useState(0);
  const [hoveredStop, setHoveredStop] = useState(null);
  const [mapMode, setMapMode] = useState("street"); // "street" (Leaflet real map) | "topo" (SVG grid)
  const [viewMode, setViewMode] = useState("split"); // "split" (Routes & Map default) | "roster" (Unassigned) | "table"
  const userPickedTabRef = useRef(false);
  const [isLedgerCollapsed, setIsLedgerCollapsed] = useState(false);
  const [filterException, setFilterException] = useState("all"); // "all" | "escort" | "low_occupancy" | "long_transit"
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRoutesForBatch, setSelectedRoutesForBatch] = useState(new Set());
  const [lockedRouteIds, setLockedRouteIds] = useState(new Set());
  const [selectedRouteIds, setSelectedRouteIds] = useState(new Set());
  const [selectedUnassignedIds, setSelectedUnassignedIds] = useState(new Set());
  const [addingToRouteIdx, setAddingToRouteIdx] = useState("");
  const [scenarioModalOpen, setScenarioModalOpen] = useState(false);
  const [scenarioLoading, setScenarioLoading] = useState(false);
  const [scenarioError, setScenarioError] = useState(null);
  const [scenarioPayload, setScenarioPayload] = useState({ scenarios: [], locked_count: 0, unlocked_count: 0 });
  const [customScenarios, setCustomScenarios] = useState(() => {
    try {
      const raw = localStorage.getItem("etms_custom_scenarios");
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  });
  const [fleetPopoverOpen, setFleetPopoverOpen] = useState(false);
  const [customCabSeats, setCustomCabSeats] = useState("");
  const [customCabLabel, setCustomCabLabel] = useState("");
  const [customCabQty, setCustomCabQty] = useState(1);
  const [scenarioApplying, setScenarioApplying] = useState(false);
  const [selectedManifestEmpIds, setSelectedManifestEmpIds] = useState(new Set());
  const [bulkMoveTargetIdx, setBulkMoveTargetIdx] = useState("");
  const [syncPairedMove, setSyncPairedMove] = useState(true);
  const [demandMatrixOpen, setDemandMatrixOpen] = useState(false);

  const getRouteUid = (r, fallbackIdx = 0) =>
    String(r?.id ?? r?.trip_id ?? `${r?.direction || "login"}-${r?.route_index ?? fallbackIdx}`);

  const getEmpSig = (r) =>
    (r?.stops || [])
      .filter((s) => s.employee_id)
      .map((s) => Number(s.employee_id))
      .sort((a, b) => a - b)
      .join(",");

  const toggleLockRoute = (uid) => {
    const routesList = activePlan?.routes || [];
    const targetIdx = routesList.findIndex((r, idx) => getRouteUid(r, idx) === uid);
    const target = targetIdx >= 0 ? routesList[targetIdx] : null;
    const targetSig = target ? getEmpSig(target) : "";
    const targetPairId = target?.pair_id ? String(target.pair_id) : "";

    const linkedUids = [uid];
    if (target) {
      routesList.forEach((r, idx) => {
        const rUid = getRouteUid(r, idx);
        if (rUid === uid) return;
        const samePairId = targetPairId && r.pair_id && String(r.pair_id) === targetPairId;
        const sameSig = targetSig && getEmpSig(r) === targetSig;
        if (samePairId || sameSig) linkedUids.push(rUid);
      });
    }

    setLockedRouteIds((prev) => {
      const next = new Set(prev);
      const shouldLock = !next.has(uid);
      for (const id of linkedUids) {
        if (shouldLock) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  useEffect(() => {
    setSelectedManifestEmpIds(new Set());
    setBulkMoveTargetIdx("");
  }, [selectedRouteIdx]);

  const toggleSelectRouteId = (uidsOrUid, forceChecked = null) => {
    const uids = Array.isArray(uidsOrUid) ? uidsOrUid.map(String) : [String(uidsOrUid)];
    setSelectedRouteIds((prev) => {
      const next = new Set(prev);
      const shouldCheck = forceChecked !== null ? Boolean(forceChecked) : !uids.every((id) => next.has(id));
      const routesList = activePlan?.routes || [];
      const approvedUids = new Set(
        routesList.filter((r) => r.is_approved).map((r, idx) => getRouteUid(r, idx))
      );
      for (const id of uids) {
        if (approvedUids.has(id)) continue;
        if (shouldCheck) next.add(id);
        else next.delete(id);
      }
      const batchNext = new Set();
      routesList.forEach((r, idx) => {
        if (next.has(getRouteUid(r, idx))) batchNext.add(r.route_index);
      });
      setSelectedRoutesForBatch(batchNext);
      return next;
    });
  };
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

  const allRosterRides = dayRoster.data?.roster || [];
  const totalDayPax = allRosterRides.length;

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
      const rawSortedStops = [...(t.etms_trip_stops || [])].sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
      const kmPre = Number(t.distance_km) || 0;
      const stopBufPre = Math.round(rawSortedStops.length * 1.5);
      const totalMinsPre = Number(t.duration_mins) || Math.max(10, Math.round((kmPre / 40) * 60) + stopBufPre);
      const driveMinPre = Math.max(1, totalMinsPre - stopBufPre);
      const isOutTrip = String(t.direction || "login").toLowerCase() === "logout";
      const parseShiftMinsLocal = (tm) => {
        if (!tm) return isOutTrip ? 19 * 60 + 1 : 10 * 60;
        const m = String(tm).trim().toUpperCase().match(/(\d{1,2}):(\d{2})/);
        if (!m) return isOutTrip ? 19 * 60 + 1 : 10 * 60;
        return Number(m[1]) * 60 + Number(m[2]);
      };
      const fmtClock12Local = (minsVal) => {
        let m = Math.round(minsVal) % 1440;
        if (m < 0) m += 1440;
        const hh = Math.floor(m / 60);
        const mm = m % 60;
        const period = hh >= 12 ? "PM" : "AM";
        const dh = hh % 12 === 0 ? 12 : hh % 12;
        return `${String(dh).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${period}`;
      };
      const shiftBaseMins = parseShiftMinsLocal(isOutTrip ? t.etms_shift?.logout_time : t.etms_shift?.login_time);
      const stepMins = rawSortedStops.length > 0 ? Math.max(2, Math.round(driveMinPre / rawSortedStops.length)) : 5;

      const stops = rawSortedStops.map((s, sIdx) => {
        const parsedEta = (() => {
          if (s.eta) {
            const str = String(s.eta).trim();
            if (/^\d{1,2}:\d{2}\s?[AP]M$/i.test(str)) return str;
          }
          if (!isOutTrip) {
            const targetReach = shiftBaseMins - 10;
            const stepsFromCampus = rawSortedStops.length - sIdx;
            return fmtClock12Local(targetReach - stepsFromCampus * (stepMins + 1.5));
          }
          return fmtClock12Local(shiftBaseMins + (sIdx + 1) * stepMins + sIdx * 1.5);
        })();
          return {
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
            lat: Number(s.lat) || (t.etms_site?.lat ? Number(t.etms_site.lat) : 0),
            lng: Number(s.lng) || (t.etms_site?.lng ? Number(t.etms_site.lng) : 0),
            boarding_status: s.boarding_status,
            eta: parsedEta,
            eta_time: parsedEta,
          };
        });

      const routePax = stops.length || t.seats_filled || 0;
      totalPax += routePax;

      const km = Number(t.distance_km) || 0;
      const stopBuf = Math.round(stops.length * 1.5);
      const mins = Number(t.duration_mins) || Math.max(10, Math.round((km / 40) * 60) + stopBuf);
      const driveMin = Math.max(1, mins - stopBuf);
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
        id: t.id,
        distance_km: km,
        drive_min: driveMin,
        stop_buffer_min: stopBuf,
        duration_min: mins,
        est_duration_mins: mins,
        display_title: rawNote || undefined,
        seats_capacity: t.fleet_vehicle?.seats || t.seats_total || 6,
        seats_assigned: routePax,
        is_allocated: true,
        is_approved: true,
        locked: true,
        trip_number: t.id,
        trip_id: t.id,
        trip_status: t.status || "APPROVED",
        vehicle_plate: t.fleet_vehicle?.registration_number || null,
        assigned_vehicle_id: t.fleet_vehicle?.id || t.vehicle_id || null,
        driver_name: t.driver?.name || null,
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

  useEffect(() => {
    if (dayRoster.data && (dayRoster.data.roster || []).length === 0 && existingDayTrips.data && (existingDayTrips.data.trips || []).length === 0) {
      if (plan) setPlan(null);
      try { if (planStorageKey) localStorage.removeItem(planStorageKey); } catch (_) {}
    }
  }, [dayRoster.data, existingDayTrips.data, planStorageKey]);

  const activePlan = useMemo(() => {
    const dbRoutes = allocatedPlan?.routes || [];
    const draftRoutes = plan?.routes || [];
    if (!dbRoutes.length) return plan;
    if (!draftRoutes.length) return allocatedPlan;

    const sigOf = (rt) => {
      const dir = String(rt.direction || "login").toLowerCase();
      const ids = (rt.stops || []).filter((s) => s.employee_id).map((s) => Number(s.employee_id)).sort((a, b) => a - b).join(",");
      return ids ? `${dir}:${ids}` : "";
    };
    const dbSigs = new Set(dbRoutes.map(sigOf).filter(Boolean));
    const remainingDrafts = draftRoutes.filter((r) => {
      const sg = sigOf(r);
      return !(sg && dbSigs.has(sg));
    });
    const combined = [...dbRoutes, ...remainingDrafts].map((r, i) => ({
      ...r,
      route_index: i + 1,
    }));
    return {
      ...(plan || allocatedPlan),
      is_allocated_view: remainingDrafts.length === 0,
      routes: combined,
    };
  }, [plan, allocatedPlan]);

  useEffect(() => {
    if (userPickedTabRef.current) return;
    const hasRoutes = (activePlan?.routes?.length || 0) > 0;
    if (hasRoutes) {
      if (viewMode === "roster") setViewMode("split");
    } else if (!existingDayTrips.loading) {
      if (viewMode !== "roster") (() => { userPickedTabRef.current = true; setViewMode("roster"); })();
    }
  }, [activePlan?.routes?.length, existingDayTrips.loading, viewMode]);

  const normDirTag = (val) => {
    const s = String(val || "login").trim().toLowerCase();
    return s === "logout" || s === "drop" || s === "out" ? "OUT" : "IN";
  };

  const routedEmpDirSet = useMemo(() => {
    const set = new Set();
    const explicitStopDir = (val) => {
      const s = String(val || "").trim().toUpperCase();
      if (s === "IN" || s === "LOGIN" || s === "PICKUP") return "IN";
      if (s === "OUT" || s === "LOGOUT" || s === "DROP") return "OUT";
      return null;
    };
    const addStop = (st, dirTag) => {
      if (!st) return;
      const eid = String(st.employee_id || st.emp_id || "").trim().toLowerCase();
      const code = String(st.emp_code || st.etms_employee?.emp_code || "").trim().toLowerCase();
      const nm = String(st.name || st.etms_employee?.name || "").trim().toLowerCase();
      if (eid) set.add(`${eid}_${dirTag}`);
      if (code) set.add(`${code}_${dirTag}`);
      if (!eid && !code && nm) set.add(`${nm}_${dirTag}`);
    };
    const addRoute = (rt, stopsArr) => {
      const rtDir = normDirTag(rt.direction || rt.trip_type);
      (stopsArr || []).forEach((st) => {
        if (st.kind === "site_drop" || st.kind === "site_pickup") return;
        const stDir = explicitStopDir(st.direction) || rtDir;
        addStop(st, stDir);
      });
    };
    (allocatedPlan?.routes || []).forEach((rt) => addRoute(rt, rt.stops));
    (plan?.routes || []).forEach((rt) => addRoute(rt, rt.stops));
    (existingDayTrips.data?.trips || []).forEach((t) => addRoute(t, t.etms_trip_stops));
    return set;
  }, [allocatedPlan?.routes, plan?.routes, existingDayTrips.data?.trips]);

  const isRosterRouted = (r) => {
    const dirTag = normDirTag(r?.direction);
    const eid = String(r?.employee_id || r?.etms_employee?.id || "").trim().toLowerCase();
    const code = String(r?.emp_code || r?.etms_employee?.emp_code || "").trim().toLowerCase();
    const nm = String(r?.name || r?.etms_employee?.name || "").trim().toLowerCase();
    return Boolean(
      (eid && routedEmpDirSet.has(`${eid}_${dirTag}`)) ||
      (code && routedEmpDirSet.has(`${code}_${dirTag}`)) ||
      (!eid && !code && nm && routedEmpDirSet.has(`${nm}_${dirTag}`))
    );
  };
    const routedEmployeeSet = routedEmpDirSet;

  const unassignedRides = useMemo(() => {
    return allRosterRides.filter((r) => !r.trip_id && r.status !== "cancelled" && !isRosterRouted(r));
  }, [allRosterRides, routedEmpDirSet]);
  const totalUnassignedDay = unassignedRides.length;

  // Group unassigned rides by Employee & Date for clean dual-leg commute roster display
  const groupedDemand = useMemo(() => {
    const list = dayRoster.data?.roster || [];
    const shiftList = shifts.data?.shifts || [];
    const map = new Map();

    list.forEach((r) => {
      if (r.trip_id || r.status === "cancelled") return;
      if (shiftId && shiftId !== "all" && r.shift_id !== Number(shiftId)) return;
      if (isRosterRouted(r)) return;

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
      const rDirRaw = String(r.direction || "").trim().toLowerCase();
      const rDir = (rDirRaw === "out" || rDirRaw === "logout") ? "logout" : (rDirRaw === "in" || rDirRaw === "login") ? "login" : rDirRaw;
      const empDirRaw = String(r.etms_employee?.shift_direction || "").trim().toLowerCase();
      const empDir = (empDirRaw === "out" || empDirRaw === "logout") ? "logout" : (empDirRaw === "in" || empDirRaw === "login") ? "login" : empDirRaw === "both" ? "both" : "";
      if (empDir && empDir !== "both" && rDir && rDir !== "both" && empDir !== rDir) return;

      entry.rosters.push(r);
      if (rDir === "login") {
        entry.loginRoster = r;
      } else if (rDir === "logout") {
        entry.logoutRoster = r;
      } else if (empDir === "logout") {
        entry.logoutRoster = r;
      } else if (empDir === "login") {
        entry.loginRoster = r;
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
  }, [dayRoster.data, shifts.data, shiftId, direction, selectedShift, date, routedEmpDirSet]);

  const groupedUnroutedRides = useMemo(
    () => groupedDemand.flatMap((row) => [row.loginRoster, row.logoutRoster].filter(Boolean)),
    [groupedDemand]
  );

  const unassignedInCount = useMemo(
    () => groupedDemand.filter((r) => Boolean(r.loginRoster)).length,
    [groupedDemand]
  );
  const unassignedOutCount = useMemo(
    () => groupedDemand.filter((r) => Boolean(r.logoutRoster)).length,
    [groupedDemand]
  );
  const unassignedLegsCount = unassignedInCount + unassignedOutCount;

  useEffect(() => {
    setDemandPage(1);
  }, [unassignedLegFilter, demandSearch]);

  useEffect(() => {
    if (unassignedLegsCount > 0) {
      if (unassignedLegFilter === "login" && unassignedInCount === 0) setUnassignedLegFilter("all");
      else if (unassignedLegFilter === "logout" && unassignedOutCount === 0) setUnassignedLegFilter("all");
    }
  }, [unassignedLegFilter, unassignedInCount, unassignedOutCount, unassignedLegsCount]);

  const filteredDemand = useMemo(() => {
    let list = groupedDemand;
    if (unassignedLegFilter === "login") {
      list = list.filter((row) => Boolean(row.loginRoster));
    } else if (unassignedLegFilter === "logout") {
      list = list.filter((row) => Boolean(row.logoutRoster));
    }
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
  }, [groupedDemand, demandSearch, unassignedLegFilter]);

  const totalDemandPages = Math.max(1, Math.ceil(filteredDemand.length / demandPageSize));
  const paginatedDemand = useMemo(() => {
    const start = (demandPage - 1) * demandPageSize;
    return filteredDemand.slice(start, start + demandPageSize);
  }, [filteredDemand, demandPage, demandPageSize]);

  // Dynamic Commute Legs Calculation based on Real Database Roster
  const allShifts = shifts.data?.shifts || [];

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
      const empId = Number(r.employee_id || r.etms_employee?.id || r.id);
      const idKey = `id:${empId}`;
      const codeKey = r.emp_code ? `code:${String(r.emp_code).toUpperCase()}` : "";
      if (isRosterRouted(r)) return false;
      if (overflowEmployeeSet.has(idKey) || (codeKey && overflowEmployeeSet.has(codeKey))) return false;
      return !isRosterRideLapsed(r, (shifts.data?.shifts || []).find((s) => s.id === r.shift_id) || selectedShift);
    });
  }, [unassigned, routedEmpDirSet, overflowEmployeeSet, shifts.data, selectedShift]);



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
        if (String(sh.code || "").includes("-OUT") || sh.direction === "logout") {
          setDirection("logout");
        } else if (String(sh.code || "").includes("-IN") || sh.direction === "login") {
          setDirection("login");
        }
      }
    }
    setPlan(null);
    setErr("");
  };

  // Full-Day Multi-Shift Master Optimizer
  const handleOptimizeAll = async (overrideOpts = null) => {
    if (!cust.customerId || !siteId) {
      setErr("Please select Client and Site to run full-day optimizer.");
      return;
    }
    setErr("");
    setSuccessInfo(null);
    setOptimizing(true);
    setShiftId("all");
    try {
      const effectiveMaxSeats = (typeof overrideOpts === "object" && overrideOpts?.forceCustomMix) ? "custom_mix" : maxSeats;
      const isCustomInventory = effectiveMaxSeats === "custom_mix" && fleetMode === "inventory";
      const activeInventory = isCustomInventory ? fleetInventory : null;
      const activeMix = isCustomInventory
        ? Object.keys(fleetInventory).map(Number).filter((k) => Number(fleetInventory[k]) > 0)
        : (effectiveMaxSeats === "custom_mix" ? fleetMix : null);

      const res = await api("/etms/routes/optimize", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: siteId,
          shift_id: "all",
          ride_date: date,
          direction: direction || "all",
          max_seats: effectiveMaxSeats === "auto" || effectiveMaxSeats === "custom_mix" ? "auto" : Number(effectiveMaxSeats),
          fleet_mode: effectiveMaxSeats === "custom_mix" ? "custom_mix" : effectiveMaxSeats,
          fleet_mix: activeMix,
          fleet_inventory: activeInventory,
          custom_quotas: isCustomInventory ? fleetInventory : null,
        },
      });
      if (!res.ok) throw new Error(res.message || "Full-day route optimization failed");
      const dbSigs = new Set(
        (allocatedPlan?.routes || []).map((rt) => {
          const d = String(rt.direction || "login").toLowerCase();
          const ids = (rt.stops || []).filter((s) => s.employee_id).map((s) => Number(s.employee_id)).sort((a, b) => a - b).join(",");
          return ids ? `${d}:${ids}` : "";
        }).filter(Boolean)
      );
      const filteredDrafts = (res.routes || []).filter((rt) => {
        const d = String(rt.direction || "login").toLowerCase();
        const ids = (rt.stops || []).filter((s) => s.employee_id).map((s) => Number(s.employee_id)).sort((a, b) => a - b).join(",");
        return !(ids && dbSigs.has(`${d}:${ids}`));
      });
      setPlan({ ...res, routes: filteredDrafts });
      setSelectedRouteIdx(0);
      const hasIn = (res.routes || []).some((r) => r.direction === "login");
      const hasOut = (res.routes || []).some((r) => r.direction === "logout");
      setFilterException("all");
      setSearchQuery("");
      setSelectedRoutesForBatch(new Set());
    } catch (e) {
      setErr(e.message);
    } finally {
      setOptimizing(false);
    }
  };

  // Auto-Route specific unrouted rides (or all remaining unrouted legs) and append to plan.routes
  const handleAutoRouteRides = async (targetRides = null, overrideOpts = null) => {
    const ridesToRoute = Array.isArray(targetRides) && targetRides.length > 0 ? targetRides : (groupedUnroutedRides.length > 0 ? groupedUnroutedRides : unassignedRides);
    if (!cust.customerId || !siteId) {
      setErr("Please select Client and Site to run optimizer.");
      return;
    }
    if (!ridesToRoute.length) {
      setErr("No unrouted roster demand found for this date & shift.");
      return;
    }
    setErr("");
    setSuccessInfo(null);
    setOptimizing(true);
    try {
      const effectiveMaxSeats = (typeof overrideOpts === "object" && overrideOpts?.forceCustomMix) ? "custom_mix" : maxSeats;
      const isCustomInventory = effectiveMaxSeats === "custom_mix" && fleetMode === "inventory";
      const activeInventory = isCustomInventory ? fleetInventory : null;
      const activeMix = isCustomInventory
        ? Object.keys(fleetInventory).map(Number).filter((k) => Number(fleetInventory[k]) > 0)
        : (effectiveMaxSeats === "custom_mix" ? fleetMix : null);

      const dirs = Array.from(new Set(ridesToRoute.map((r) => r.direction).filter((d) => d === "login" || d === "logout")));
      const reqDir = dirs.length === 1 ? dirs[0] : "all";
      const rosterIds = ridesToRoute.map((r) => Number(r.id)).filter(Boolean);
      const empIds = Array.from(new Set(ridesToRoute.map((r) => Number(r.employee_id || r.etms_employee?.id)).filter(Boolean)));

      const res = await api("/etms/routes/optimize", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: siteId,
          shift_id: shiftId || "all",
          ride_date: date,
          direction: reqDir,
          onlyUnrouted: true,
          rides: ridesToRoute,
          roster_ids: rosterIds,
          employee_ids: empIds,
          max_seats: effectiveMaxSeats === "auto" || effectiveMaxSeats === "custom_mix" ? "auto" : Number(effectiveMaxSeats),
          fleet_mode: effectiveMaxSeats === "custom_mix" ? "custom_mix" : effectiveMaxSeats,
          fleet_mix: activeMix,
          fleet_inventory: activeInventory,
          custom_quotas: isCustomInventory ? fleetInventory : null,
        },
      });
      if (!res.ok) throw new Error(res.message || "Route optimization failed");

      const sigOf = (rt) => {
        const d = String(rt.direction || "login").toLowerCase();
        const ids = (rt.stops || []).map((s) => Number(s.employee_id)).filter(Boolean).sort((a, b) => a - b).join(",");
        return ids ? `${d}:${ids}` : "";
      };
      const existingSigs = new Set([
        ...(allocatedPlan?.routes || []).map(sigOf),
        ...(plan?.routes || []).map(sigOf),
      ].filter(Boolean));
      const newDrafts = (res.routes || []).filter((rt) => {
        const s = sigOf(rt);
        return !s || !existingSigs.has(s);
      });
      const mergedRoutes = [...(plan?.routes || []), ...newDrafts].map((r, idx) => ({
        ...r,
        route_index: idx + 1,
      }));
      setPlan({ ...(plan || res), ...res, routes: mergedRoutes });
      setSelectedUnassignedIds(new Set());
      setViewMode("split");
      setSelectedRouteIdx(Math.max(0, (plan?.routes || []).length));
      setFilterException("all");
      setSearchQuery("");
      setSelectedRoutesForBatch(new Set());
    } catch (e) {
      setErr(e.message);
    } finally {
      setOptimizing(false);
    }
  };

  // Add selected unassigned rides into an existing compatible draft route via /recalculate
  const handleAddUnassignedToRoute = async (targetIdxStr) => {
    if (!targetIdxStr || !selectedUnassignedIds.size) return;
    const targetRoute = (plan?.routes || []).find((r) => !r.is_approved && String(r.route_index) === String(targetIdxStr));
    if (!targetRoute) return;
    const selectedRides = (groupedUnroutedRides.length > 0 ? groupedUnroutedRides : unassignedRides).filter((r) => selectedUnassignedIds.has(String(r.id)));
    if (!selectedRides.length) return;
    setOptimizing(true);
    setErr("");
    try {
      const existingStops = targetRoute.stops || [];
      const addedStops = selectedRides.map((r, idx) => ({
        seq: existingStops.length + idx + 1,
        employee_id: Number(r.employee_id || r.etms_employee?.id),
        emp_code: r.emp_code || r.etms_employee?.emp_code || null,
        name: r.etms_employee?.name || `Employee #${r.employee_id}`,
        phone: r.etms_employee?.phone || null,
        gender: r.etms_employee?.gender || null,
        point_addr: r.pickup_point || r.etms_employee?.pickup_point || r.etms_employee?.home_address || "Stop",
        lat: r.pickup_lat || r.etms_employee?.home_lat || null,
        lng: r.pickup_lng || r.etms_employee?.home_lng || null,
        direction: r.direction || targetRoute.direction,
        roster_id: r.id,
        etms_employee: r.etms_employee || null,
      }));
      const draftUpdated = {
        ...targetRoute,
        stops: [...existingStops, ...addedStops],
        seats_assigned: existingStops.length + addedStops.length,
      };
      let finalRoute = draftUpdated;
      try {
        const recRes = await api("/etms/routes/recalculate", {
          method: "POST",
          body: {
            routes: [draftUpdated],
            campus: activePlan?.site || null,
          },
        });
        if (recRes?.ok && Array.isArray(recRes.routes) && recRes.routes[0]) {
          finalRoute = { ...draftUpdated, ...recRes.routes[0], route_index: targetRoute.route_index };
        }
      } catch {}
      const nextRoutes = (plan?.routes || []).map((r) =>
        String(r.route_index) === String(targetRoute.route_index) ? finalRoute : r
      );
      setPlan({ ...(plan || {}), routes: nextRoutes });
      setSelectedUnassignedIds(new Set());
      setAddingToRouteIdx("");
      setViewMode("split");
    } catch (e) {
      setErr(e.message);
    } finally {
      setOptimizing(false);
    }
  };

  // Run AI Optimization
  const handleOptimize = async (overrideOpts = null) => {
    if (!cust.customerId || !siteId || !shiftId) {
      setErr("Please select Client, Site, and Shift to run optimizer.");
      return;
    }
    const fallbackUnrouted = groupedUnroutedRides.length > 0 ? groupedUnroutedRides : unassignedRides;
    if (!activeUnassigned.length && fallbackUnrouted.length > 0) {
      return handleAutoRouteRides(fallbackUnrouted, overrideOpts);
    }
    if (!activeUnassigned.length) {
      setErr("No unrouted roster demand found for this date & shift.");
      return;
    }
    if (shiftId === "all") {
      return handleOptimizeAll(overrideOpts);
    }
    setErr("");
    setSuccessInfo(null);
    setOptimizing(true);
    try {
      const effectiveMaxSeats = (typeof overrideOpts === "object" && overrideOpts?.forceCustomMix) ? "custom_mix" : maxSeats;
      const isCustomInventory = effectiveMaxSeats === "custom_mix" && fleetMode === "inventory";
      const activeInventory = isCustomInventory ? fleetInventory : null;
      const activeMix = isCustomInventory
        ? Object.keys(fleetInventory).map(Number).filter((k) => Number(fleetInventory[k]) > 0)
        : (effectiveMaxSeats === "custom_mix" ? fleetMix : null);

      const optBody = {
        customer_id: cust.customerId,
        site_id: siteId,
        shift_id: shiftId,
        ride_date: date,
        direction,
        max_seats: effectiveMaxSeats === "auto" || effectiveMaxSeats === "custom_mix" ? "auto" : Number(effectiveMaxSeats),
        fleet_mode: effectiveMaxSeats === "custom_mix" ? "custom_mix" : effectiveMaxSeats,
        fleet_mix: activeMix,
        fleet_inventory: activeInventory,
        custom_quotas: isCustomInventory ? fleetInventory : null,
      };
      if (empFilter && empFilter.length > 0) {
        optBody.employee_ids = empFilter;
      } else if (activeUnassigned.length > 0) {
        const rosterIds = activeUnassigned.map((r) => Number(r.id)).filter(Boolean);
        if (rosterIds.length > 0) optBody.roster_ids = rosterIds;
      }
      const res = await api("/etms/routes/optimize", {
        method: "POST",
        body: optBody,
      });
      if (!res.ok) throw new Error(res.message || "Route optimization failed");
      const dbSigs = new Set(
        (allocatedPlan?.routes || []).map((rt) => {
          const d = String(rt.direction || "login").toLowerCase();
          const ids = (rt.stops || []).filter((s) => s.employee_id).map((s) => Number(s.employee_id)).sort((a, b) => a - b).join(",");
          return ids ? `${d}:${ids}` : "";
        }).filter(Boolean)
      );
      const filteredDrafts = (res.routes || []).filter((rt) => {
        const d = String(rt.direction || "login").toLowerCase();
        const ids = (rt.stops || []).filter((s) => s.employee_id).map((s) => Number(s.employee_id)).sort((a, b) => a - b).join(",");
        return !(ids && dbSigs.has(`${d}:${ids}`));
      });
      setPlan({ ...res, routes: filteredDrafts });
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
    const routes = (routesToCommit || plan?.routes || []).filter((r) => !r.is_approved);
    if (!routes.length) return;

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
      const committedSigs = new Set(
        routes.map((rt) => {
          const d = String(rt.direction || "login").toLowerCase();
          const ids = (rt.stops || []).filter((s) => s.employee_id).map((s) => Number(s.employee_id)).sort((a, b) => a - b).join(",");
          return ids ? `${d}:${ids}` : "";
        }).filter(Boolean)
      );
      const remainingUnapproved = (plan?.routes || []).filter((rt) => {
        if (rt.is_approved) return false;
        const d = String(rt.direction || "login").toLowerCase();
        const ids = (rt.stops || []).filter((s) => s.employee_id).map((s) => Number(s.employee_id)).sort((a, b) => a - b).join(",");
        return !(ids && committedSigs.has(`${d}:${ids}`));
      });

      if (remainingUnapproved.length > 0) {
        const nextDraft = { ...(plan || activePlan), is_allocated_view: false, routes: remainingUnapproved };
        if (planStorageKey) {
          try { localStorage.setItem(planStorageKey, JSON.stringify(nextDraft)); } catch (_) {}
        }
        setPlan(nextDraft);
      } else {
        if (planStorageKey) {
          try { localStorage.removeItem(planStorageKey); } catch (_) {}
        }
        setPlan(null);
      }
      setSuccessInfo({
        ...res,
        message: `Successfully approved ${res.trips?.length || routes.length} route(s)!`,
      });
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
          id: undefined,
          trip_id: undefined,
          needs_resequence: true,
          route_name: `${(route.route_name || "Route").replace(/\s*\(Part \d+\)/g, "")} (Part 1)`,
          stops: stops1,
          seats_assigned: stops1.length,
          seats_capacity: route.seats_capacity || 6,
        };

        const r2 = {
          ...route,
          id: undefined,
          trip_id: undefined,
          needs_resequence: true,
          route_name: `${(route.route_name || "Route").replace(/\s*\(Part \d+\)/g, "")} (Part 2)`,
          stops: stops2,
          seats_assigned: stops2.length,
          seats_capacity: route.seats_capacity || 6,
        };

        const newRoutes = [...activePlan.routes];
        newRoutes.splice(idx, 1, r1, r2);
        const reindexed = newRoutes.map((r, i) => ({ ...r, route_index: i + 1, originalIndex: i }));
        const siteObj = (sites.data?.sites || []).find((s) => Number(s.id) === Number(siteId)) || activePlan.site || null;

        setPlan({
          ...activePlan,
          routes: reindexed,
          summary: { ...activePlan.summary, total_routes: reindexed.length },
        });
        await syncRoutesWithBackendRecalculate(reindexed, siteObj);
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

  const mergeSelectionInfo = useMemo(() => {
    const routesList = activePlan?.routes || [];
    if (!routesList.length || selectedRouteIds.size < 2) {
      return { canShow: false, count: 0, totalPax: 0, maxCap: 6, exceedsCap: false, primaryDir: "login", primaryIndices: [], pairedIndices: [] };
    }
    const unlockedSelected = routesList
      .map((r, idx) => ({ r, idx, uid: getRouteUid(r, idx) }))
      .filter(({ uid }) => selectedRouteIds.has(uid) && !lockedRouteIds.has(uid));

    const inGroup = unlockedSelected.filter(({ r }) => String(r.direction || "login").toLowerCase() !== "logout");
    const outGroup = unlockedSelected.filter(({ r }) => String(r.direction || "login").toLowerCase() === "logout");

    let primary = [];
    let partner = [];
    if (filterException === "logout" && outGroup.length >= 2) {
      primary = outGroup;
      partner = inGroup;
    } else if (inGroup.length >= 2) {
      primary = inGroup;
      partner = outGroup;
    } else if (outGroup.length >= 2) {
      primary = outGroup;
      partner = inGroup;
    }

    if (primary.length < 2) {
      return { canShow: false, count: 0, totalPax: 0, maxCap: 6, exceedsCap: false, primaryDir: "login", primaryIndices: [], pairedIndices: [] };
    }

    const totalPax = primary.reduce((sum, { r }) => {
      const paxCount = (r.stops || []).filter((s) => s.employee_id).length || Number(r.seats_assigned) || 0;
      return sum + paxCount;
    }, 0);

    const configuredCaps = [
      ...(Array.isArray(fleetMix) ? fleetMix.map(Number) : []),
      ...Object.keys(fleetInventory || {}).filter((k) => Number(fleetInventory[k]) > 0).map(Number),
      ...(Array.isArray(customSeaters) ? customSeaters.map((c) => Number(c.seats)) : []),
    ].filter((n) => n > 0);
    const maxCap =
      maxSeats === "custom_mix"
        ? (configuredCaps.length ? Math.max(...configuredCaps) : 8)
        : maxSeats === "auto"
        ? 12
        : Number(maxSeats) || 6;

    // Check if partner group has matching paired legs for the primary selection
    const primarySigs = new Set(primary.map(({ r }) => getEmpSig(r)).filter(Boolean));
    const matchedPartner = partner.filter(({ r }) => primarySigs.has(getEmpSig(r)));

    return {
      canShow: true,
      count: primary.length,
      saves: primary.length - 1,
      totalPax,
      maxCap,
      exceedsCap: totalPax > maxCap,
      primaryDir: String(primary[0].r.direction || "login").toLowerCase(),
      primaryIndices: primary.map((x) => x.idx),
      pairedIndices: matchedPartner.length >= 2 ? matchedPartner.map((x) => x.idx) : [],
    };
  }, [activePlan?.routes, selectedRouteIds, lockedRouteIds, filterException, fleetMix, fleetInventory, customSeaters, maxSeats]);

  const syncRoutesWithBackendRecalculate = async (candidateRoutes, siteObj) => {
    const activeShift = (shifts.data?.shifts || []).find((s) => Number(s.id) === Number(shiftId));
    const shiftStart = activeShift?.login_time ? formatTime12(activeShift.login_time) : "10:00 AM";
    const shiftEnd = activeShift?.logout_time ? formatTime12(activeShift.logout_time) : "07:01 PM";
    try {
      const res = await api("/etms/routes/recalculate", {
        method: "POST",
        body: {
          routes: candidateRoutes,
          campus: siteObj ? { lat: Number(siteObj.lat), lng: Number(siteObj.lng), name: siteObj.name } : null,
          shift_start: shiftStart,
          shift_end: shiftEnd,
        },
      });
      if (Array.isArray(res?.routes) && res.routes.length > 0) {
        const syncedPlan = {
          ...(plan || activePlan),
          is_allocated_view: false,
          routes: res.routes,
        };
        if (planStorageKey) {
          try { localStorage.setItem(planStorageKey, JSON.stringify(syncedPlan)); } catch (_) {}
        }
        setPlan(syncedPlan);
        setRestoredFromDraft(true);
      }
    } catch (e) {
      console.warn("Backend recalculate failed:", e?.message);
    }
  };

  const handleMergeSelectedRoutes = async () => {
    if (!mergeSelectionInfo.canShow || mergeSelectionInfo.exceedsCap || !activePlan?.routes?.length) return;
    const routesList = [...activePlan.routes];
    const siteObj = (sites.data?.sites || []).find((s) => Number(s.id) === Number(siteId)) || activePlan.site || null;

    const mergeGroup = (indices) => {
      const group = indices.map((i) => routesList[i]).filter(Boolean);
      const first = group[0];
      const isOut = String(first.direction || "login").toLowerCase() === "logout";
      const paxStops = [];
      const seenEmp = new Set();
      for (const rt of group) {
        for (const st of rt.stops || []) {
          if (!st.employee_id) continue;
          const eid = Number(st.employee_id);
          if (seenEmp.has(eid)) continue;
          seenEmp.add(eid);
          paxStops.push({ ...st });
        }
      }
      const bestCap = [4, 6, 7, 8, 12].find((c) => c >= paxStops.length) || mergeSelectionInfo.maxCap;
      const vehInfo = getVehicleClassInfo(bestCap);
      const siteStop = (first.stops || []).find((s) => s.kind === "site_drop" || s.kind === "site_pickup");
      const reseqPax = paxStops.map((s, idx) => ({ ...s, seq: idx + 1 }));
      const finalStops = isOut
        ? [...(siteStop ? [{ ...siteStop, seq: 0 }] : []), ...reseqPax]
        : [...reseqPax, ...(siteStop ? [{ ...siteStop, seq: reseqPax.length + 1 }] : [])];

      return {
        ...first,
        id: undefined,
        trip_id: undefined,
        needs_resequence: true,
        seats_assigned: paxStops.length,
        seats_capacity: vehInfo.seatsCapacity,
        vehicle_type: vehInfo.vehicleType,
        vehicle_class: vehInfo.vehicleClass,
        stops: finalStops,
        roster_ids: paxStops.map((s) => s.roster_id).filter(Boolean),
      };
    };

    const removeSet = new Set([...mergeSelectionInfo.primaryIndices, ...mergeSelectionInfo.pairedIndices]);
    const remaining = routesList.filter((_, idx) => !removeSet.has(idx));
    const mergedPrimary = mergeGroup(mergeSelectionInfo.primaryIndices);
    const mergedPartner = mergeSelectionInfo.pairedIndices.length >= 2 ? [mergeGroup(mergeSelectionInfo.pairedIndices)] : [];

    const nextRoutes = [...remaining, mergedPrimary, ...mergedPartner].map((r, i) => ({
      ...r,
      route_index: i + 1,
    }));

    const nextPlan = {
      ...(plan || activePlan),
      is_allocated_view: false,
      routes: nextRoutes,
    };
    if (planStorageKey) {
      try { localStorage.setItem(planStorageKey, JSON.stringify(nextPlan)); } catch (_) {}
    }
    setPlan(nextPlan);
    setRestoredFromDraft(true);
    setSelectedRouteIds(new Set());
    setSelectedRoutesForBatch(new Set());
    setSelectedRouteIdx(0);
    await syncRoutesWithBackendRecalculate(nextRoutes, siteObj);
  };

  const handleMoveManifestPassengers = async (empIdsInput, targetRouteIdxOrSplit, syncPaired = syncPairedMove) => {
    const empIdSet = new Set((Array.isArray(empIdsInput) ? empIdsInput : [empIdsInput]).map(Number).filter(Boolean));
    if (!empIdSet.size || !activePlan?.routes?.length || selectedRouteIdx == null) return;

    const siteObj = (sites.data?.sites || []).find((s) => Number(s.id) === Number(siteId)) || activePlan.site || null;
    const isSplitNew = targetRouteIdxOrSplit === "__SPLIT_NEW__";
    const targetIdx = isSplitNew ? -1 : Number(targetRouteIdxOrSplit);
    if (!isSplitNew && (Number.isNaN(targetIdx) || targetIdx === selectedRouteIdx)) return;

    const rebuildRoute = (rt, paxStops) => {
      const isOut = String(rt.direction || "login").toLowerCase() === "logout";
      const bestCap = [4, 6, 7, 8, 12].find((c) => c >= paxStops.length) || 12;
      const vehInfo = getVehicleClassInfo(bestCap);
      const siteStop = (rt.stops || []).find((s) => s.kind === "site_drop" || s.kind === "site_pickup");
      const reseqPax = paxStops.map((s, idx) => ({ ...s, seq: idx + 1 }));
      const finalStops = isOut
        ? [...(siteStop ? [{ ...siteStop, seq: 0 }] : []), ...reseqPax]
        : [...reseqPax, ...(siteStop ? [{ ...siteStop, seq: reseqPax.length + 1 }] : [])];

      return {
        ...rt,
        id: undefined,
        trip_id: undefined,
        needs_resequence: true,
        seats_assigned: paxStops.length,
        seats_capacity: vehInfo.seatsCapacity,
        vehicle_type: vehInfo.vehicleType,
        vehicle_class: vehInfo.vehicleClass,
        stops: finalStops,
        roster_ids: paxStops.map((s) => s.roster_id).filter(Boolean),
      };
    };

    const applyMoveOnLeg = (routesList, srcIdx, dstIdx) => {
      const srcRt = routesList[srcIdx];
      if (!srcRt) return routesList;
      const srcPax = (srcRt.stops || []).filter((s) => s.employee_id || (s.kind !== "site_drop" && s.kind !== "site_pickup"));
      const moving = srcPax.filter((s) => empIdSet.has(Number(s.employee_id)));
      const staying = srcPax.filter((s) => !empIdSet.has(Number(s.employee_id)));
      if (!moving.length) return routesList;

      const updated = [...routesList];
      if (staying.length > 0) {
        updated[srcIdx] = rebuildRoute(srcRt, staying);
      } else {
        updated[srcIdx] = null;
      }

      if (dstIdx < 0) {
        const newRt = rebuildRoute({ ...srcRt, route_name: undefined, belt_label: srcRt.belt_label }, moving);
        updated.push(newRt);
      } else if (updated[dstIdx]) {
        const dstRt = updated[dstIdx];
        const dstPax = (dstRt.stops || []).filter((s) => s.employee_id || (s.kind !== "site_drop" && s.kind !== "site_pickup"));
        const seen = new Set(dstPax.map((s) => Number(s.employee_id)));
        const mergedPax = [...dstPax, ...moving.filter((m) => !seen.has(Number(m.employee_id)))];
        updated[dstIdx] = rebuildRoute(dstRt, mergedPax);
      }
      return updated.filter(Boolean);
    };

    let working = [...activePlan.routes];
    const srcRouteBefore = working[selectedRouteIdx];
    const srcSigBefore = getEmpSig(srcRouteBefore);
    const dstSigBefore = !isSplitNew && working[targetIdx] ? getEmpSig(working[targetIdx]) : "";

    working = applyMoveOnLeg(working, selectedRouteIdx, targetIdx);

    if (syncPaired && srcSigBefore) {
      const srcDir = String(srcRouteBefore.direction || "login").toLowerCase();
      const partnerSrcIdx = working.findIndex(
        (r) => String(r.direction || "login").toLowerCase() !== srcDir && getEmpSig(r) === srcSigBefore
      );
      if (partnerSrcIdx >= 0) {
        const partnerDstIdx = isSplitNew
          ? -1
          : working.findIndex(
              (r) => String(r.direction || "login").toLowerCase() !== srcDir && getEmpSig(r) === dstSigBefore
            );
        if (isSplitNew || partnerDstIdx >= 0) {
          working = applyMoveOnLeg(working, partnerSrcIdx, partnerDstIdx);
        }
      }
    }

    const finalRoutes = working.map((r, i) => ({
      ...r,
      route_index: i + 1,
    }));

    const nextPlan = {
      ...(plan || activePlan),
      is_allocated_view: false,
      routes: finalRoutes,
    };
    if (planStorageKey) {
      try { localStorage.setItem(planStorageKey, JSON.stringify(nextPlan)); } catch (_) {}
    }
    setPlan(nextPlan);
    setRestoredFromDraft(true);
    setSelectedManifestEmpIds(new Set());
    setBulkMoveTargetIdx("");
    setSelectedRouteIdx((prev) => Math.min(prev, Math.max(0, finalRoutes.length - 1)));
    await syncRoutesWithBackendRecalculate(finalRoutes, siteObj);
  };

  const handleComparePlans = async (customRulesOverride = null) => {
    if (!activePlan?.routes?.length) return;
    const lockedArr = Array.from(lockedRouteIds);
    const unlockedAll = activePlan.routes.filter((r, idx) => !lockedRouteIds.has(getRouteUid(r, idx)));
    const unlockedSelected = Array.from(selectedRouteIds).filter((id) => !lockedRouteIds.has(id));
    const scopedUnlocked = unlockedSelected.length > 0
      ? unlockedAll.filter((r, idx) => unlockedSelected.includes(getRouteUid(r, idx)))
      : unlockedAll;

    setScenarioPayload({
      scenarios: [],
      locked_count: lockedArr.length,
      unlocked_count: scopedUnlocked.length,
    });
    setScenarioModalOpen(true);
    setScenarioLoading(true);
    setScenarioError(null);
    try {
      const activeCustom = Array.isArray(customRulesOverride) ? customRulesOverride : customScenarios;
      const res = await api("/etms/routes/scenarios", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: Number(siteId),
          shift_id: Number(shiftId),
          ride_date: date,
          max_seats: maxSeats === "auto" ? 8 : maxSeats === "custom_mix" ? 8 : Number(maxSeats) || 8,
          locked_route_ids: lockedArr,
          scope_route_ids: unlockedSelected,
          unlocked_routes: scopedUnlocked,
          routes: activePlan.routes,
          custom_rules: activeCustom,
        },
      });
      setScenarioPayload({
        scenarios: res.scenarios || [],
        locked_count: res.locked_count ?? lockedArr.length,
        unlocked_count: res.unlocked_count ?? 0,
      });
    } catch (e) {
      setScenarioError(e?.message || "Failed to simulate scenarios");
    } finally {
      setScenarioLoading(false);
    }
  };

  const handleSaveCustomScenario = (rule) => {
    const next = [...customScenarios, rule];
    setCustomScenarios(next);
    try { localStorage.setItem("etms_custom_scenarios", JSON.stringify(next)); } catch (_) {}
    handleComparePlans(next);
  };

  const handleDeleteCustomScenario = (customId) => {
    const next = customScenarios.filter((c) => c.id !== customId);
    setCustomScenarios(next);
    try { localStorage.setItem("etms_custom_scenarios", JSON.stringify(next)); } catch (_) {}
    setScenarioPayload((prev) => ({
      ...prev,
      scenarios: (prev.scenarios || []).filter((s) => s.custom_id !== customId),
    }));
  };

  const handleApplyScenarioPlan = async (scenario) => {
    if (!activePlan?.routes?.length || !scenario?.routes) return;
    setScenarioApplying(true);
    try {
      const unlockedSelected = new Set(Array.from(selectedRouteIds).filter((id) => !lockedRouteIds.has(id)));
      const keepRoute = (r, idx) => {
        const uid = getRouteUid(r, idx);
        if (lockedRouteIds.has(uid)) return true;
        if (unlockedSelected.size > 0 && !unlockedSelected.has(uid)) return true;
        return false;
      };
      const frozenRoutes = activePlan.routes.filter((r, idx) => keepRoute(r, idx));
      let merged = [...frozenRoutes, ...scenario.routes].map((r, i) => ({
        ...r,
        route_index: i + 1,
      }));

      try {
        const res = await api("/etms/routes/apply-scenario", {
          method: "POST",
          body: {
            customer_id: cust.customerId,
            site_id: Number(siteId),
            shift_id: Number(shiftId),
            ride_date: date,
            locked_route_ids: Array.from(lockedRouteIds),
            scenario_routes: scenario.routes,
            routes: activePlan.routes,
          },
        });
        if (Array.isArray(res?.routes) && res.routes.length > 0 && frozenRoutes.length === lockedRouteIds.size) {
          merged = res.routes;
        }
      } catch (_) {}

      const nextPlan = {
        ...(plan || activePlan),
        is_allocated_view: false,
        routes: merged,
      };
      if (planStorageKey) {
        try { localStorage.setItem(planStorageKey, JSON.stringify(nextPlan)); } catch (_) {}
      }
      setPlan(nextPlan);
      setRestoredFromDraft(true);
      setFilterException("all");
      setSelectedRouteIdx(0);
      setSelectedRouteIds(new Set());
      setSelectedRoutesForBatch(new Set());
      setScenarioModalOpen(false);
    } finally {
      setScenarioApplying(false);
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
        } else if (filterException === "approved") {
          if (!r.is_approved) return false;
        } else if (filterException === "attention") {
          const cap = r.seats_capacity || 4;
          const asg = r.seats_assigned || (r.stops || []).length;
          if ((r.est_duration_mins || 0) <= 60 && asg / cap >= 0.5) return false;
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

  // Paired (Round-Trip) grouping: match Morning Pickup (IN) + Evening Drop (OUT) by sorted employee IDs
  const pairedGroups = useMemo(() => {
    const routes = activePlan?.routes || [];
    if (!routes.length) return [];
    const bySig = new Map();
    routes.forEach((r, originalIndex) => {
      const empSig = (r.stops || [])
        .filter((st) => st.employee_id)
        .map((st) => Number(st.employee_id))
        .sort((a, b) => a - b)
        .join(",") || `idx-${originalIndex}`;
      if (!bySig.has(empSig)) {
        bySig.set(empSig, { key: empSig, inRoute: null, outRoute: null, inOriginalIndex: null, outOriginalIndex: null });
      }
      const g = bySig.get(empSig);
      if (String(r.direction || "").toLowerCase() === "logout") {
        if (!g.outRoute) {
          g.outRoute = r;
          g.outOriginalIndex = originalIndex;
        }
      } else {
        if (!g.inRoute) {
          g.inRoute = r;
          g.inOriginalIndex = originalIndex;
        }
      }
    });
    return Array.from(bySig.values());
  }, [activePlan?.routes]);

  const hasPairedRoutes = useMemo(
    () => pairedGroups.some((g) => g.inRoute && g.outRoute),
    [pairedGroups]
  );

  // Selected route for right-side Inspector
  const selectedRoute = useMemo(() => {
    if (!activePlan?.routes?.length) return null;
    return activePlan.routes[selectedRouteIdx] || activePlan.routes[0];
  }, [activePlan?.routes, selectedRouteIdx]);

  const pairedPartner = useMemo(() => {
    if (!selectedRoute) return null;
    const isOut = String(selectedRoute.direction || "").toLowerCase() === "logout";
    const grp = pairedGroups.find((g) => g.inOriginalIndex === selectedRouteIdx || g.outOriginalIndex === selectedRouteIdx);
    if (!grp) return null;
    if (isOut && grp.inRoute) {
      return { ...grp.inRoute, originalIndex: grp.inOriginalIndex };
    }
    if (!isOut && grp.outRoute) {
      return { ...grp.outRoute, originalIndex: grp.outOriginalIndex };
    }
    return null;
  }, [pairedGroups, selectedRoute, selectedRouteIdx]);

  // Compute stats for triage filter chips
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
      approved: routes.filter((r) => Boolean(r.is_approved)).length,
      attention: routes.filter((r) => {
        const cap = r.seats_capacity || 4;
        const asg = r.seats_assigned || (r.stops || []).length;
        return (r.est_duration_mins || 0) > 60 || asg / cap < 0.5;
      }).length,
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
    const campusName = String(rawCampus || "").includes(" - ") ? rawCampus.split(" - ")[1].replace(/\(.*?\)/g, "").trim() : rawCampus.replace(/\(.*?\)/g, "").trim();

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
    const kmSub = totalMins > 0 ? `~${formatDurationHm(totalMins)} run time` : "Corridor mileage estimate";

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
    const visibleRoutes = (false ? (activePlan?.routes || []) : filteredRoutes).filter((r) => !r.is_approved);
    const allUids = visibleRoutes.map((r, idx) => getRouteUid(r, r.originalIndex ?? idx));
    const allSelected = allUids.length > 0 && allUids.every((id) => selectedRouteIds.has(id));
    if (allSelected || selectedRoutesForBatch.size > 0 && selectedRoutesForBatch.size >= visibleRoutes.length) {
      setSelectedRouteIds(new Set());
      setSelectedRoutesForBatch(new Set());
    } else {
      setSelectedRouteIds(new Set(allUids));
      setSelectedRoutesForBatch(new Set(visibleRoutes.map((r) => r.route_index)));
    }
  };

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
        {/* ROW 1: Single-Line Header (Client · Campus · Date · Shift · Fleet) */}
        <div className="flex items-center justify-between gap-2 flex-nowrap" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "nowrap", minWidth: 0 }}>
          <div className="flex items-center gap-2 flex-nowrap min-w-0" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "nowrap", minWidth: 0, flex: 1 }}>
            {/* Corporate Client */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", flexShrink: 0 }}>Client:</span>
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
                  minWidth: 0,
                  maxWidth: 160,
                  textOverflow: "ellipsis",
                }}
              >
                {!cust.customers.length && <option value="">No clients registered</option>}
                {cust.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Campus / Facility */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", flexShrink: 0 }}>Campus:</span>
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
                  minWidth: 0,
                  maxWidth: 185,
                  textOverflow: "ellipsis",
                }}
              >
                {(sites.data?.sites || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ width: 1, height: 18, background: "var(--line)", flexShrink: 0 }} />

            {/* Ride Date Calendar */}
            <div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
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

            <div style={{ width: 1, height: 18, background: "var(--line)", flexShrink: 0 }} />

            {/* Shift Window */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", flexShrink: 0 }}>Shift:</span>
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

            {/* Unified Fleet Popover Pill */}
            <div style={{ position: "relative", display: "inline-flex", alignItems: "center", flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setFleetPopoverOpen((v) => !v)}
                style={{
                  height: 30,
                  padding: "0 10px",
                  fontSize: 11.5,
                  fontWeight: 700,
                  borderRadius: 15,
                  border: fleetPopoverOpen ? "1.5px solid var(--brand, #ea580c)" : "1px solid var(--line, #e2e8f0)",
                  background: "var(--surface, #ffffff)",
                  color: "var(--ink, #0f172a)",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  whiteSpace: "nowrap",
                }}
                title="Configure Fleet Mode, Multi-Select Presets & Custom Cabs"
              >
                <span>
                  {maxSeats === "auto"
                    ? "Fleet: Auto-Sizing"
                    : maxSeats === "custom_mix"
                    ? (() => {
                        const allSeats = Array.from(new Set([4, 6, 7, 8, 12, ...(Array.isArray(customSeaters) ? customSeaters : []).map((c) => Number(typeof c === "object" ? c?.seats : c)).filter(Boolean)])).sort((a, b) => a - b);
                        const parts = allSeats
                          .filter((s) => Number(fleetInventory?.[s] || 0) > 0)
                          .map((s) => `${s}S:${fleetInventory[s]}`);
                        return `Fleet: Custom Mix (${parts.length ? parts.join(" · ") : `${fleetMix.join("/")}S`})`;
                      })()
                    : `Fleet: ${maxSeats}-Seater`}
                </span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>

              {fleetPopoverOpen && (
                <div
                  style={{
                    position: "absolute",
                    top: "calc(100% + 6px)",
                    right: 0,
                    zIndex: 1100,
                    width: 340,
                    background: "var(--surface, #ffffff)",
                    border: "1px solid var(--line, #e2e8f0)",
                    borderRadius: 10,
                    boxShadow: "0 14px 36px rgba(15, 23, 42, 0.16)",
                    padding: 12,
                  }}
                >
                  <div style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", marginBottom: 6 }}>
                    Fleet Sizing Mode
                  </div>
                  <div style={{ display: "flex", gap: 5, marginBottom: 10, flexWrap: "wrap" }}>
                    {[
                      { id: "auto", label: "Auto-Sizing" },
                      { id: "fixed", label: "Fixed Seat Cap" },
                      { id: "custom_mix", label: "Custom Mix" },
                    ].map((m) => {
                      const active =
                        m.id === "auto"
                          ? maxSeats === "auto"
                          : m.id === "custom_mix"
                          ? maxSeats === "custom_mix"
                          : maxSeats !== "auto" && maxSeats !== "custom_mix";
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            if (m.id === "auto") setMaxSeats("auto");
                            else if (m.id === "custom_mix") {
                              setMaxSeats("custom_mix");
                              setFleetMode("inventory");
                            } else {
                              setMaxSeats(Number(maxSeats) || 6);
                            }
                          }}
                          style={{
                            flex: 1,
                            height: 26,
                            padding: "0 8px",
                            borderRadius: 6,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: "pointer",
                            border: active ? "1.5px solid #ea580c" : "1px solid var(--line)",
                            background: active ? "#fff7ed" : "var(--surface-2)",
                            color: active ? "#c2410c" : "var(--text-2)",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>

                  {maxSeats !== "auto" && maxSeats !== "custom_mix" && (
                    <div style={{ display: "flex", gap: 5, marginBottom: 10, flexWrap: "wrap" }}>
                      {[4, 6, 7, 8, 12].map((cap) => (
                        <button
                          key={cap}
                          type="button"
                          onClick={() => setMaxSeats(cap)}
                          style={{
                            height: 24,
                            padding: "0 9px",
                            borderRadius: 5,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: "pointer",
                            border: Number(maxSeats) === cap ? "1.5px solid #ea580c" : "1px solid var(--line)",
                            background: Number(maxSeats) === cap ? "#ea580c" : "var(--surface-2)",
                            color: Number(maxSeats) === cap ? "#ffffff" : "var(--text-2)",
                          }}
                        >
                          {cap}S
                        </button>
                      ))}
                    </div>
                  )}

                  <div style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", marginBottom: 6 }}>
                    Multi-Select Cab Presets &amp; Qty
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 5, marginBottom: 10, maxHeight: 170, overflowY: "auto" }}>
                    {[
                      { seats: 4, label: "4S Sedan" },
                      { seats: 6, label: "6S SUV" },
                      { seats: 7, label: "7S MUV" },
                      { seats: 8, label: "8S MPV" },
                      { seats: 12, label: "12S Traveller" },
                      ...(Array.isArray(customSeaters) ? customSeaters : [])
                        .map((cs) =>
                          typeof cs === "object"
                            ? { seats: Number(cs?.seats), label: cs?.label || `${cs?.seats}S Custom` }
                            : { seats: Number(cs), label: `${cs}S Custom` }
                        )
                        .filter((cs) => cs.seats > 0 && ![4, 6, 7, 8, 12].includes(cs.seats)),
                    ].map((preset) => {
                      const s = preset.seats;
                      const checked = (Array.isArray(fleetMix) ? fleetMix : []).includes(s);
                      const qty = Number(fleetInventory?.[s] || 0);
                      return (
                        <div key={s} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 11.5 }}>
                          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 700, color: "var(--text-2)" }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setMaxSeats("custom_mix");
                                setFleetMode("inventory");
                                if (e.target.checked) {
                                  setFleetMix((prev) => Array.from(new Set([...prev, s])).sort((a, b) => a - b));
                                  if (qty === 0) setFleetInventory((prev) => ({ ...(prev || {}), [s]: 1 }));
                                } else {
                                  setFleetMix((prev) => prev.filter((x) => x !== s));
                                  setFleetInventory((prev) => ({ ...(prev || {}), [s]: 0 }));
                                }
                              }}
                            />
                            <span>{preset.label}</span>
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={qty}
                            onChange={(e) => {
                              const nextQty = Math.max(0, Number(e.target.value) || 0);
                              setMaxSeats("custom_mix");
                              setFleetMode("inventory");
                              setFleetInventory((prev) => ({ ...(prev || {}), [s]: nextQty }));
                              if (nextQty > 0 && !(Array.isArray(fleetMix) ? fleetMix : []).includes(s)) {
                                setFleetMix((prev) => Array.from(new Set([...prev, s])).sort((a, b) => a - b));
                              }
                            }}
                            style={{
                              width: 56,
                              height: 24,
                              padding: "0 6px",
                              fontSize: 11.5,
                              fontWeight: 700,
                              textAlign: "center",
                              borderRadius: 5,
                              border: "1px solid var(--line)",
                              background: "var(--surface-2)",
                              fontFamily: "'IBM Plex Mono', monospace",
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Inline + Add Custom Cab */}
                  <div style={{ borderTop: "1px solid var(--line)", paddingTop: 8, marginBottom: 10 }}>
                    <div style={{ fontSize: 10, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", marginBottom: 5 }}>
                      + Add Custom Cab
                    </div>
                    <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                      <input
                        type="number"
                        min={2}
                        placeholder="Seats"
                        value={customCabSeats}
                        onChange={(e) => setCustomCabSeats(e.target.value)}
                        style={{ width: 54, height: 26, padding: "0 6px", fontSize: 11, borderRadius: 5, border: "1px solid var(--line)" }}
                      />
                      <input
                        type="text"
                        placeholder="Label (e.g. Force)"
                        value={customCabLabel}
                        onChange={(e) => setCustomCabLabel(e.target.value)}
                        style={{ flex: 1, minWidth: 0, height: 26, padding: "0 6px", fontSize: 11, borderRadius: 5, border: "1px solid var(--line)" }}
                      />
                      <input
                        type="number"
                        min={1}
                        placeholder="Qty"
                        value={customCabQty}
                        onChange={(e) => setCustomCabQty(e.target.value)}
                        style={{ width: 44, height: 26, padding: "0 5px", fontSize: 11, borderRadius: 5, border: "1px solid var(--line)" }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const s = Number(customCabSeats);
                          const q = Math.max(1, Number(customCabQty) || 1);
                          if (!s || s < 2) return;
                          const lbl = customCabLabel.trim() || `${s}S Custom`;
                          setCustomSeaters((prev) => [...prev.filter((x) => Number(x.seats) !== s), { seats: s, label: lbl }]);
                          setFleetMix((prev) => Array.from(new Set([...prev, s])).sort((a, b) => a - b));
                          setFleetInventory((prev) => ({ ...(prev || {}), [s]: q }));
                          setMaxSeats("custom_mix");
                          setFleetMode("inventory");
                          setCustomCabSeats("");
                          setCustomCabLabel("");
                          setCustomCabQty(1);
                        }}
                        style={{
                          height: 26,
                          padding: "0 8px",
                          borderRadius: 5,
                          border: "none",
                          background: "#0f172a",
                          color: "#ffffff",
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: "pointer",
                          flexShrink: 0,
                        }}
                      >
                        Add
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setPlan(null);
                      setFleetPopoverOpen(false);
                    }}
                    style={{
                      width: "100%",
                      height: 30,
                      borderRadius: 7,
                      border: "none",
                      background: "#ea580c",
                      color: "#ffffff",
                      fontSize: 11.5,
                      fontWeight: 750,
                      cursor: "pointer",
                    }}
                  >
                    Apply
                  </button>
                </div>
              )}
            </div>
        </div>

        {/* ROW 2: Commute Direction · Fleet Size Selector · Demand Matrix · Auto-Route (AI) */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, paddingTop: 4, borderTop: "1px solid var(--line)" }}>
          {/* Left: Direction + Fleet */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {!activePlan?.routes?.length && (
              <>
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
              </>
            )}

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
      {Number(activePlan?.excludedPendingPinCount || 0) > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: "8px 14px",
            marginBottom: 12,
            borderRadius: 8,
            background: "#fffbeb",
            border: "1px solid #fcd34d",
            color: "#92400e",
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          <span>
            {activePlan.excludedPendingPinCount} Employees Excluded — Location Pending in Employee Master
          </span>
          <a
            href="/zenia/etms/employees"
            style={{ color: "#b45309", fontWeight: 700, textDecoration: "underline", fontSize: 11.5 }}
          >
            Fix Pins in Employee Master →
          </a>
        </div>
      )}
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
              userPickedTabRef.current = true;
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
            <span>Routes &amp; Map</span>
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
              userPickedTabRef.current = true;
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
              (() => { userPickedTabRef.current = true; setViewMode("roster"); })();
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
              {unassignedLegsCount}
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
                const handleAutoAllocateAll = async () => {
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
                      needs_resequence: true,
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
                  const siteObj = (sites.data?.sites || []).find((s) => Number(s.id) === Number(siteId)) || activePlan.site || null;
                  setPlan({ ...activePlan, routes, overflow_employees: [] });
                  setSelectedOutlierIds(new Set());
                  await syncRoutesWithBackendRecalculate(routes, siteObj);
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

          {unassignedLegsCount > 0 ? (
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

                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => setUnassignedLegFilter("all")}
                    style={{
                      height: 26,
                      padding: "0 10px",
                      borderRadius: 13,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: "pointer",
                      border: unassignedLegFilter === "all" ? "1.5px solid #0f172a" : "1px solid var(--line)",
                      background: unassignedLegFilter === "all" ? "#0f172a" : "var(--surface)",
                      color: unassignedLegFilter === "all" ? "#ffffff" : "var(--text-2)",
                    }}
                  >
                    All Unrouted ({unassignedLegsCount})
                  </button>
                  <button
                    type="button"
                    disabled={unassignedInCount === 0}
                    onClick={() => unassignedInCount > 0 && setUnassignedLegFilter("login")}
                    title={unassignedInCount === 0 ? "All legs for this direction are already routed" : "Show unrouted Morning Pickup (IN) legs"}
                    className={unassignedInCount === 0 ? "opacity-50 cursor-not-allowed" : ""}
                    style={{
                      height: 26,
                      padding: "0 10px",
                      borderRadius: 13,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: unassignedInCount === 0 ? "not-allowed" : "pointer",
                      opacity: unassignedInCount === 0 ? 0.5 : 1,
                      border: unassignedLegFilter === "login" ? "1.5px solid #059669" : "1px solid #a7f3d0",
                      background: unassignedLegFilter === "login" ? "#059669" : "#ecfdf5",
                      color: unassignedLegFilter === "login" ? "#ffffff" : "#065f46",
                    }}
                  >
                    Morning Pickup · IN ({unassignedInCount})
                  </button>
                  <button
                    type="button"
                    disabled={unassignedOutCount === 0}
                    onClick={() => unassignedOutCount > 0 && setUnassignedLegFilter("logout")}
                    title={unassignedOutCount === 0 ? "All legs for this direction are already routed" : "Show unrouted Evening Drop (OUT) legs"}
                    className={unassignedOutCount === 0 ? "opacity-50 cursor-not-allowed" : ""}
                    style={{
                      height: 26,
                      padding: "0 10px",
                      borderRadius: 13,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: unassignedOutCount === 0 ? "not-allowed" : "pointer",
                      opacity: unassignedOutCount === 0 ? 0.5 : 1,
                      border: unassignedLegFilter === "logout" ? "1.5px solid #ea580c" : "1px solid #fed7aa",
                      background: unassignedLegFilter === "logout" ? "#ea580c" : "#fff7ed",
                      color: unassignedLegFilter === "logout" ? "#ffffff" : "#c2410c",
                    }}
                  >
                    Evening Drop · OUT ({unassignedOutCount})
                  </button>
                  {unassignedLegsCount > 0 && (
                    <button
                      type="button"
                      disabled={optimizing}
                      onClick={() => handleAutoRouteRides(groupedUnroutedRides.length > 0 ? groupedUnroutedRides : unassignedRides)}
                      style={{
                        height: 26,
                        padding: "0 11px",
                        borderRadius: 13,
                        fontSize: 11,
                        fontWeight: 750,
                        border: "none",
                        background: "var(--brand, #ea580c)",
                        color: "#ffffff",
                        cursor: optimizing ? "wait" : "pointer",
                      }}
                    >
                      {optimizing ? "Routing..." : `Auto-Route Remaining (${unassignedLegsCount} Legs)`}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClearDemand}
                    style={{
                      height: 26,
                      padding: "0 9px",
                      borderRadius: 13,
                      fontSize: 11,
                      fontWeight: 700,
                      border: "1px solid var(--line)",
                      background: "var(--surface-2)",
                      color: "var(--text-2)",
                      cursor: "pointer",
                    }}
                    title="Cancel and remove all unassigned roster rides for this date"
                  >
                    Clear All
                  </button>
                </div>

                <div style={{ fontSize: 11.5, color: "var(--text-2)" }}>
                  Showing <strong>{filteredDemand.length === 0 ? 0 : (demandPage - 1) * demandPageSize + 1}–{Math.min(demandPage * demandPageSize, filteredDemand.length)}</strong> of <strong>{filteredDemand.length}</strong> staff ({unassignedLegsCount} commute legs)
                  {demandSearch && ` (filtered from ${groupedDemand.length})`}
                </div>
              </div>

              {/* Selective Multi-Select Action Bar for Unassigned Legs */}
              {selectedUnassignedIds.size > 0 && (() => {
                const selectedRidesList = (groupedUnroutedRides.length > 0 ? groupedUnroutedRides : unassignedRides).filter((r) => selectedUnassignedIds.has(String(r.id)));
                const selDirs = Array.from(new Set(selectedRidesList.map((r) => r.direction).filter(Boolean)));
                const singleSelDir = selDirs.length === 1 ? selDirs[0] : null;
                const compatibleRoutes = (plan?.routes || []).filter((rt) => {
                  if (rt.is_approved) return false;
                  if (singleSelDir && rt.direction && rt.direction !== singleSelDir) return false;
                  const cap = Number(rt.seats_capacity || rt.suggested_vehicle?.seats || 6);
                  const used = Number(rt.seats_assigned || (rt.stops || []).length || 0);
                  return cap - used >= selectedRidesList.length;
                });
                return (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 10,
                      padding: "8px 12px",
                      marginBottom: 8,
                      borderRadius: 8,
                      background: "#fff7ed",
                      border: "1px solid #fed7aa",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 12, fontWeight: 750, color: "#9a3412" }}>
                        {selectedUnassignedIds.size} leg{selectedUnassignedIds.size > 1 ? "s" : ""} selected
                      </span>
                      <button
                        type="button"
                        disabled={optimizing}
                        onClick={() => handleAutoRouteRides(selectedRidesList)}
                        style={{
                          height: 28,
                          padding: "0 12px",
                          borderRadius: 6,
                          fontSize: 11.5,
                          fontWeight: 750,
                          border: "none",
                          background: "var(--brand, #ea580c)",
                          color: "#ffffff",
                          cursor: optimizing ? "wait" : "pointer",
                        }}
                      >
                        {optimizing ? "Routing..." : `Auto-Route Selected (${selectedRidesList.length})`}
                      </button>
                      <select
                        value={addingToRouteIdx}
                        disabled={optimizing || compatibleRoutes.length === 0}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAddingToRouteIdx(val);
                          if (val) handleAddUnassignedToRoute(val);
                        }}
                        style={{
                          height: 28,
                          padding: "0 10px",
                          borderRadius: 6,
                          fontSize: 11.5,
                          fontWeight: 650,
                          border: "1px solid #fdba74",
                          background: "#ffffff",
                          color: "#9a3412",
                          cursor: compatibleRoutes.length === 0 ? "not-allowed" : "pointer",
                        }}
                      >
                        <option value="">
                          {compatibleRoutes.length === 0
                            ? "No compatible route with vacant seats"
                            : "Add to Existing Route..."}
                        </option>
                        {compatibleRoutes.map((rt) => {
                          const cap = Number(rt.seats_capacity || rt.suggested_vehicle?.seats || 6);
                          const used = Number(rt.seats_assigned || (rt.stops || []).length || 0);
                          return (
                            <option key={rt.route_index} value={rt.route_index}>
                              Route {rt.route_index} · {rt.display_title || rt.belt_label || "Zone"} ({rt.direction === "logout" ? "OUT" : "IN"} · {used}/{cap} Pax)
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedUnassignedIds(new Set())}
                      style={{
                        height: 26,
                        padding: "0 10px",
                        borderRadius: 6,
                        fontSize: 11,
                        fontWeight: 650,
                        border: "1px solid #fed7aa",
                        background: "#ffffff",
                        color: "#9a3412",
                        cursor: "pointer",
                      }}
                    >
                      Clear
                    </button>
                  </div>
                );
              })()}

              {/* Enterprise Rich Demand Ledger matching Roster */}
              <div className="table-wrap" style={{ borderRadius: 8, border: "1px solid var(--line)", width: "100%", overflowX: "auto" }}>
                <table className="table" style={{ fontSize: 12, width: "100%" }}>
                  <thead>
                    <tr style={{ background: "var(--surface-2)" }}>
                      <th style={{ width: 34, textAlign: "center" }}>
                        {(() => {
                          const allVisibleIds = filteredDemand.flatMap((row) => {
                            const arr = [];
                            if (unassignedLegFilter !== "logout" && row.loginRoster?.id) arr.push(String(row.loginRoster.id));
                            if (unassignedLegFilter !== "login" && row.logoutRoster?.id) arr.push(String(row.logoutRoster.id));
                            return arr;
                          });
                          const allChecked = allVisibleIds.length > 0 && allVisibleIds.every((id) => selectedUnassignedIds.has(id));
                          return (
                            <input
                              type="checkbox"
                              checked={allChecked}
                              onChange={(e) => {
                                if (e.target.checked) setSelectedUnassignedIds(new Set(allVisibleIds));
                                else setSelectedUnassignedIds(new Set());
                              }}
                              title="Select all unrouted legs"
                              style={{ width: 14, height: 14, cursor: "pointer" }}
                            />
                          );
                        })()}
                      </th>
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

                      const rowRideIds = [];
                      if (unassignedLegFilter !== "logout" && loginRoster?.id) rowRideIds.push(String(loginRoster.id));
                      if (unassignedLegFilter !== "login" && logoutRoster?.id) rowRideIds.push(String(logoutRoster.id));
                      const rowChecked = rowRideIds.length > 0 && rowRideIds.every((id) => selectedUnassignedIds.has(id));

                      return (
                        <tr key={row.key} style={{ verticalAlign: "middle", background: rowChecked ? "rgba(234, 88, 12, 0.04)" : undefined }}>
                          <td style={{ textAlign: "center" }}>
                            <input
                              type="checkbox"
                              disabled={rowRideIds.length === 0}
                              checked={rowChecked}
                              onChange={(e) => {
                                setSelectedUnassignedIds((prev) => {
                                  const next = new Set(prev);
                                  for (const id of rowRideIds) {
                                    if (e.target.checked) next.add(id);
                                    else next.delete(id);
                                  }
                                  return next;
                                });
                              }}
                              style={{ width: 14, height: 14, cursor: rowRideIds.length ? "pointer" : "not-allowed" }}
                            />
                          </td>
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
            (() => {
              const uniqueEmpCount = new Set(
                (dayRoster.data?.roster || [])
                  .filter((r) => r.status !== "cancelled")
                  .map((r) => Number(r.employee_id || r.etms_employee?.id))
                  .filter(Boolean)
              ).size;
              const expectedRosterLegs = uniqueEmpCount * 2;
              const routedLegsTotal = (activePlan?.routes || []).reduce(
                (acc, rt) => acc + ((rt.stops || []).filter((s) => s.employee_id || (s.kind !== "site_drop" && s.kind !== "site_pickup")).length || Number(rt.seats_assigned) || 0),
                0
              );
              const missingCount = Math.max(0, expectedRosterLegs - routedLegsTotal);
              return (
                <>
                  {unassignedLegsCount === 0 && missingCount > 0 && (
                    <div
                      style={{
                        padding: "10px 14px",
                        marginBottom: 8,
                        borderRadius: 8,
                        background: "#fffbeb",
                        border: "1px solid #fcd34d",
                        color: "#92400e",
                        fontSize: 12,
                        fontWeight: 650,
                      }}
                    >
                      {missingCount} commute leg(s) missing from active routes — verify Roster &amp; Shifts or run Auto-Route / Recalculate.
                    </div>
                  )}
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
                  All commute legs for this date &amp; shift are routed.
                </span>
                <span style={{ color: "var(--text-3)" }}>·</span>
                <span style={{ fontSize: 12, color: "var(--text-2)" }}>
                  {existingDayTrips.data?.trips?.length || activePlan?.routes?.length || 0} active route(s) for {date}.
                </span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {(() => {
                  const uniqueEmpCount = new Set(
                    (dayRoster.data?.roster || [])
                      .filter((r) => r.status !== "cancelled")
                      .map((r) => Number(r.employee_id || r.etms_employee?.id))
                      .filter(Boolean)
                  ).size;
                  const totalRoutedLegs = routedEmpDirSet.size > 0
                    ? (activePlan?.routes || []).reduce((acc, rt) => acc + ((rt.stops || []).filter((s) => s.employee_id || (s.kind !== "site_drop" && s.kind !== "site_pickup")).length || Number(rt.seats_assigned) || 0), 0)
                    : 0;
                  return unassignedLegsCount === 0 && uniqueEmpCount * 2 > totalRoutedLegs ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={handleBulkEnableBothLegs}
                      style={{
                        fontSize: 11.5,
                        fontWeight: 700,
                        height: 28,
                        padding: "0 12px",
                        borderRadius: 6,
                        border: "1px solid var(--line)",
                        background: "var(--surface)",
                        color: "var(--text-1)",
                        cursor: "pointer",
                      }}
                      title="Re-enable missing IN or OUT commute legs for active roster staff"
                    >
                      Restore Missing Legs (IN/OUT)
                    </button>
                  ) : null;
                })()}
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
                </>
              );
            })()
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
                    onClick={() => (() => { userPickedTabRef.current = true; setViewMode("roster"); })()}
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

          {/* SINGLE-ROW FILTER & ACTION TOOLBAR */}
          <div
            style={{
              background: "var(--surface)",
              borderRadius: 10,
              border: "1px solid var(--line)",
              padding: "8px 12px",
              marginBottom: 12,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "nowrap",
              overflowX: "auto",
            }}
          >
            {/* IN vs OUT Coverage Strip */}
            {(() => {
              const allRoutes = activePlan?.routes || [];
              const inList = allRoutes.filter((r) => String(r.direction || "login").toLowerCase() !== "logout");
              const outList = allRoutes.filter((r) => String(r.direction || "").toLowerCase() === "logout");
              const paxOf = (arr) =>
                arr.reduce(
                  (sum, r) =>
                    sum +
                    (Number(r.seats_assigned) ||
                      (r.stops || []).filter((s) => s.employee_id || (s.kind !== "site_drop" && s.kind !== "site_pickup")).length ||
                      0),
                  0
                );
              return (
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "2px 8px",
                      borderRadius: 12,
                      background: "#ecfdf5",
                      color: "#065f46",
                      border: "1px solid #a7f3d0",
                      fontSize: 11,
                      fontWeight: 750,
                      whiteSpace: "nowrap",
                    }}
                  >
                    IN: {inList.length} Route(s) · {paxOf(inList)} Pax
                  </span>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "2px 8px",
                      borderRadius: 12,
                      background: "#eef2ff",
                      color: "#3730a3",
                      border: "1px solid #c7d2fe",
                      fontSize: 11,
                      fontWeight: 750,
                      whiteSpace: "nowrap",
                    }}
                  >
                    OUT: {outList.length} Route(s) · {paxOf(outList)} Pax
                  </span>
                </div>
              );
            })()}

            {/* Left: Search + Direction Select + Attention + Compare Plans */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              <div style={{ position: "relative", width: 175, flexShrink: 0 }}>
                <input
                  type="text"
                  placeholder="Search corridor, stop..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{
                    height: 28,
                    padding: "0 8px 0 26px",
                    fontSize: 11.5,
                    border: "1px solid var(--line)",
                    borderRadius: 6,
                    background: "var(--surface-2)",
                    color: "var(--text-1)",
                    width: "100%",
                    boxSizing: "border-box",
                  }}
                />
                <span style={{ position: "absolute", left: 8, top: 7, pointerEvents: "none", color: "var(--text-3)" }}>
                  <SvgSearch size={12} color="currentColor" />
                </span>
              </div>

              <select
                className="etms-select"
                value={["all", "login", "logout"].includes(filterException) ? filterException : "all"}
                onChange={(e) => setFilterException(e.target.value)}
                style={{
                  height: 28,
                  padding: "0 8px",
                  fontSize: 11,
                  fontWeight: 700,
                  borderRadius: 6,
                  border: "1px solid var(--line)",
                  background: "var(--surface-2)",
                  color: "var(--text-1)",
                  flexShrink: 0,
                }}
              >
                <option value="all">All ({activePlan.routes.length})</option>
                <option value="login">Pickup (IN · {filterCounts.login})</option>
                <option value="logout">Drop (OUT · {filterCounts.logout})</option>
              </select>

              <button
                type="button"
                onClick={() => setFilterException((prev) => (prev === "attention" ? "all" : "attention"))}
                style={{
                  height: 28,
                  padding: "0 9px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 700,
                  border: filterException === "attention" ? "1.5px solid #d97706" : "1px solid var(--line)",
                  background: filterException === "attention" ? "rgba(217, 119, 6, 0.12)" : "var(--surface-2)",
                  color: filterException === "attention" ? "#b45309" : "var(--text-2)",
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
                title="Routes with >60m ride time or <50% occupancy"
              >
                Attention (&gt;60m / Low Pax · {filterCounts.attention})
              </button>

              <button
                type="button"
                onClick={() => setFilterException((prev) => (prev === "approved" ? "all" : "approved"))}
                style={{
                  height: 28,
                  padding: "0 9px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 700,
                  border: filterException === "approved" ? "1.5px solid #059669" : "1px solid var(--line)",
                  background: filterException === "approved" ? "#ecfdf5" : "var(--surface-2)",
                  color: filterException === "approved" ? "#065f46" : "var(--text-2)",
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
                title="Show only approved DB trips"
              >
                Approved ({filterCounts.approved})
              </button>

              <button
                type="button"
                onClick={() => handleComparePlans()}
                style={{
                  height: 28,
                  padding: "0 10px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 750,
                  border: "1px solid #c7d2fe",
                  background: "#eef2ff",
                  color: "#4338ca",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
                title="Compare Balanced, Fast SLA, and Shuttle plans on unlocked routes"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="#4f46e5" aria-hidden="true">
                  <path d="M12 2l2.1 5.9L20 10l-5.9 2.1L12 18l-2.1-5.9L4 10l5.9-2.1L12 2zm7 13l1.1 2.9L23 19l-2.9 1.1L19 23l-1.1-2.9L15 19l2.9-1.1L19 15z" />
                </svg>
                <span>Compare Plans</span>
              </button>

              {mergeSelectionInfo.canShow && (
                <button
                  type="button"
                  disabled={mergeSelectionInfo.exceedsCap}
                  onClick={handleMergeSelectedRoutes}
                  title={
                    mergeSelectionInfo.exceedsCap
                      ? `Exceeds max cab seats (${mergeSelectionInfo.totalPax}/${mergeSelectionInfo.maxCap})`
                      : `Merge ${mergeSelectionInfo.count} selected corridors into 1 cab (${mergeSelectionInfo.totalPax} pax)`
                  }
                  style={{
                    height: 28,
                    padding: "0 10px",
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 750,
                    border: mergeSelectionInfo.exceedsCap ? "1px solid #fecaca" : "1px solid #a7f3d0",
                    background: mergeSelectionInfo.exceedsCap ? "#fef2f2" : "#ecfdf5",
                    color: mergeSelectionInfo.exceedsCap ? "#b91c1c" : "#065f46",
                    cursor: mergeSelectionInfo.exceedsCap ? "not-allowed" : "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  Merge Selected ({mergeSelectionInfo.count} &rarr; 1 Cab · Saves {mergeSelectionInfo.saves} Cab{mergeSelectionInfo.saves > 1 ? "s" : ""})
                </button>
              )}
            </div>

            {/* Right: Approve All / Batch / Select All / Discard Plan */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              {activePlan.is_allocated_view ? (
                <>
                  <span
                    style={{
                      background: "rgba(22, 163, 74, 0.1)",
                      color: "#16a34a",
                      fontWeight: 750,
                      padding: "4px 9px",
                      borderRadius: 6,
                      fontSize: 11,
                      border: "1px solid rgba(22, 163, 74, 0.25)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <SvgCheck size={12} color="#16a34a" />
                    <span>Allocated ({activePlan.routes.length})</span>
                  </span>
                  <button
                    type="button"
                    className="etms-btn etms-btn--primary"
                    style={{ height: 28, fontSize: 11, fontWeight: 700, padding: "0 10px", background: "var(--brand, #ea580c)", whiteSpace: "nowrap" }}
                    onClick={() => navigate(`/w/corporate_live/cab-allocation?date=${date}`)}
                  >
                    Cab Allocation &rarr;
                  </button>
                </>
              ) : selectedRoutesForBatch.size > 0 ? (
                <>
                  <button
                    type="button"
                    disabled={committing || !selectedRoutesValidation.canDispatch}
                    onClick={() => {
                      if (!selectedRoutesValidation.canDispatch) return;
                      const routesToDispatch = activePlan.routes.filter((r) => !r.is_approved && selectedRoutesForBatch.has(r.route_index));
                      handleCommit(routesToDispatch);
                    }}
                    style={{
                      background: !selectedRoutesValidation.canDispatch ? "#fef3c7" : "var(--brand, #ea580c)",
                      color: !selectedRoutesValidation.canDispatch ? "#b45309" : "#ffffff",
                      fontWeight: 700,
                      height: 28,
                      padding: "0 11px",
                      fontSize: 11,
                      border: !selectedRoutesValidation.canDispatch ? "1px solid #fde68a" : "none",
                      borderRadius: 6,
                      cursor: !selectedRoutesValidation.canDispatch ? "not-allowed" : "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {committing ? "Sending…" : `Approve Selected (${selectedRoutesForBatch.size}) →`}
                  </button>
                  <button
                    type="button"
                    disabled={committing}
                    onClick={() => { setSelectedRoutesForBatch(new Set()); setSelectedRouteIds(new Set()); }}
                    style={{
                      height: 28,
                      padding: "0 9px",
                      fontSize: 11,
                      fontWeight: 650,
                      background: "var(--surface)",
                      color: "var(--text-2)",
                      border: "1px solid var(--line)",
                      borderRadius: 6,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    Clear ({selectedRoutesForBatch.size})
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={committing || !activePlan.routes?.length || !planAllValidation.canDispatch}
                    onClick={() => {
                      if (!planAllValidation.canDispatch) return;
                      handleCommit((activePlan.routes || []).filter((r) => !r.is_approved));
                    }}
                    style={{
                      background: !planAllValidation.canDispatch ? "#fef3c7" : "var(--brand, #ea580c)",
                      color: !planAllValidation.canDispatch ? "#b45309" : "#ffffff",
                      fontWeight: 700,
                      height: 28,
                      padding: "0 11px",
                      fontSize: 11,
                      border: !planAllValidation.canDispatch ? "1px solid #fde68a" : "none",
                      borderRadius: 6,
                      cursor: !planAllValidation.canDispatch ? "not-allowed" : "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      whiteSpace: "nowrap",
                    }}
                    title={planAllValidation.reason || "Approve all corridors and send to Cab Allocation Desk"}
                  >
                    {planAllValidation.canDispatch && <SvgBolt size={12} color="#ffffff" />}
                    <span>{committing ? "Sending…" : !planAllValidation.canDispatch ? planAllValidation.blockerText : `Approve All (${(activePlan.routes || []).filter((r) => !r.is_approved).length})`}</span>
                  </button>
                  <button
                    type="button"
                    onClick={selectAllRoutes}
                    style={{
                      height: 28,
                      padding: "0 9px",
                      fontSize: 11,
                      fontWeight: 650,
                      background: "var(--surface)",
                      color: "var(--brand)",
                      border: "1px solid var(--brand)",
                      borderRadius: 6,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    Select All
                  </button>
                </>
              )}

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
                    padding: "0 9px",
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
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
            <div className="min-w-0" style={{ width: "100%", maxWidth: "100%", minWidth: 0, boxSizing: "border-box", marginBottom: 20 }}>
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
            /* SPLIT VIEW (Master-Detail: Left Route Ledger + Right Focused Inspector) */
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
                    {false
                      ? `Route Ledger (${pairedGroups.length} Routes · ${pairedGroups.reduce((sum, g) => sum + ((g.inRoute || g.outRoute)?.seats_assigned || 0), 0)} Pax)`
                      : `Route Ledger (${filteredRoutes.length} of ${activePlan.routes.length})`}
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
                  pairedMode={false}
                  pairedGroups={pairedGroups}
                  lockedRouteIds={lockedRouteIds}
                  selectedRouteIds={selectedRouteIds}
                  onToggleLock={toggleLockRoute}
                  onToggleSelectRoute={toggleSelectRouteId}
                  formatRouteTitle={formatSmartRouteTitle}
                />
              </div>

              {/* Right Column: Sticky Selected Route Inspector & Map */}
              <div className="min-w-0" style={{ position: "sticky", top: 16, width: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box" }}>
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
                  pairedPartner={pairedPartner}
                />

                {selectedRoute && (() => {
                  const paxStops = (selectedRoute.stops || []).filter(
                    (s) => s.employee_id || (s.kind !== "site_drop" && s.kind !== "site_pickup")
                  );
                  if (!paxStops.length) return null;
                  const isApprovedLocked = Boolean(selectedRoute.is_approved || selectedRoute.locked);
                  const srcDir = String(selectedRoute.direction || "login").toLowerCase();
                  const moveTargets = (activePlan?.routes || [])
                    .map((r, idx) => ({ r, idx }))
                    .filter(({ r, idx }) => idx !== selectedRouteIdx && String(r.direction || "login").toLowerCase() === srcDir);

                  return (
                    <div
                      style={{
                        marginTop: 10,
                        background: "var(--surface, #ffffff)",
                        border: "1px solid var(--line, #e2e8f0)",
                        borderRadius: 10,
                        padding: "10px 12px",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                        <div>
                          <div style={{ fontSize: 11.5, fontWeight: 800, color: "var(--ink)" }}>
                            Manifest &amp; Sequential Stop Dock ({paxStops.length} Pax)
                          </div>
                          <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 1 }}>
                            {selectedRoute.drive_min != null
                              ? `${selectedRoute.distance_km} km · ${formatDurationHm(selectedRoute.drive_min)} drive + ${Math.round(selectedRoute.stop_buffer_min ?? 0)}m stops = ${formatDurationHm(selectedRoute.duration_min ?? selectedRoute.est_duration_mins)}`
                              : `${selectedRoute.distance_km} km · ${formatDurationHm(selectedRoute.duration_min ?? selectedRoute.est_duration_mins)}`}
                          </div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 750,
                              padding: "3px 8px",
                              borderRadius: 6,
                              background: srcDir === "logout" ? "#fff7ed" : "#ecfdf5",
                              color: srcDir === "logout" ? "#c2410c" : "#065f46",
                              border: `1px solid ${srcDir === "logout" ? "#fdba74" : "#a7f3d0"}`,
                            }}
                          >
                            {srcDir === "logout"
                              ? `Final Drop: ${selectedRoute.final_drop_time || paxStops[paxStops.length - 1]?.eta_time || paxStops[paxStops.length - 1]?.eta || "-"}`
                              : `Campus Reach: ${selectedRoute.campus_arrival_time || "09:50 AM"} (10m early)`}
                          </span>

                        </div>
                      </div>

                      {/* Compact Inline Sequential Stop Chips (Open by default) */}
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginBottom: 8 }}>
                        {paxStops.map((st, idx) => (
                          <span
                            key={st.employee_id || idx}
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              padding: "2px 7px",
                              borderRadius: 99,
                              background: "var(--surface-2, #f8fafc)",
                              border: "1px solid var(--line, #e2e8f0)",
                              color: "var(--text-2)",
                              fontFamily: "'IBM Plex Mono', monospace",
                            }}
                          >
                            #{idx + 1} · {st.eta_time || st.eta || "-"}
                          </span>
                        ))}
                      </div>

                      {selectedManifestEmpIds.size > 0 && (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            flexWrap: "wrap",
                            padding: "6px 8px",
                            marginBottom: 8,
                            borderRadius: 7,
                            background: "#fff7ed",
                            border: "1px solid #fdba74",
                          }}
                        >
                          <span style={{ fontSize: 11, fontWeight: 750, color: "#c2410c" }}>
                            {selectedManifestEmpIds.size} Selected:
                          </span>
                          <select
                            className="etms-select"
                            value={bulkMoveTargetIdx}
                            onChange={(e) => {
                              const val = e.target.value;
                              setBulkMoveTargetIdx(val);
                              if (val !== "") {
                                handleMoveManifestPassengers(Array.from(selectedManifestEmpIds), val, syncPairedMove);
                              }
                            }}
                            style={{ height: 26, fontSize: 11, fontWeight: 650, borderRadius: 5, padding: "0 6px" }}
                          >
                            <option value="">Move Selected to...</option>
                            {moveTargets.map(({ r, idx }) => (
                              <option key={idx} value={idx}>
                                &rarr; {formatSmartRouteTitle(r, r.route_index || idx + 1)} ({r.seats_assigned}/{r.seats_capacity})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleMoveManifestPassengers(Array.from(selectedManifestEmpIds), "__SPLIT_NEW__", syncPairedMove)}
                            style={{
                              height: 26,
                              padding: "0 9px",
                              borderRadius: 5,
                              border: "none",
                              background: "#0f172a",
                              color: "#ffffff",
                              fontSize: 11,
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                          >
                            Split Selected to New Cab
                          </button>
                        </div>
                      )}

                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        {paxStops.map((st, sIdx) => {
                          const eid = Number(st.employee_id);
                          const checked = selectedManifestEmpIds.has(eid);
                          return (
                            <div
                              key={eid || sIdx}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 8,
                                padding: "5px 8px",
                                borderRadius: 6,
                                background: checked ? "#fff7ed" : "var(--surface-2, #f8fafc)",
                                border: "1px solid var(--line, #e2e8f0)",
                                fontSize: 11,
                              }}
                            >
                              <label style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, flex: 1, cursor: "pointer" }}>
                                {!isApprovedLocked && (
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    setSelectedManifestEmpIds((prev) => {
                                      const next = new Set(prev);
                                      if (e.target.checked) next.add(eid);
                                      else next.delete(eid);
                                      return next;
                                    });
                                  }}
                                />
                                )}
                                <span style={{ fontWeight: 700, color: "var(--ink)", whiteSpace: "nowrap" }}>
                                  {st.name}
                                </span>
                                <span style={{ color: "var(--text-3)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {st.address}
                                </span>
                              </label>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 750,
                                  padding: "2px 7px",
                                  borderRadius: 5,
                                  background: srcDir === "logout" ? "#fff7ed" : "#ecfdf5",
                                  color: srcDir === "logout" ? "#c2410c" : "#065f46",
                                  border: `1px solid ${srcDir === "logout" ? "#fed7aa" : "#a7f3d0"}`,
                                  fontFamily: "'IBM Plex Mono', monospace",
                                  whiteSpace: "nowrap",
                                  flexShrink: 0,
                                }}
                              >
                                #{sIdx + 1} · {st.eta_time || st.eta || "-"} {srcDir === "logout" ? "Drop" : "Pickup"}
                                {Number(st.leg_min) > 0 ? ` +${st.leg_min}m` : ""}
                              </span>
                              {!isApprovedLocked && (
                              <select
                                className="etms-select"
                                value=""
                                onChange={(e) => {
                                  if (e.target.value !== "") {
                                    handleMoveManifestPassengers([eid], e.target.value, syncPairedMove);
                                  }
                                }}
                                style={{ height: 24, fontSize: 10.5, fontWeight: 700, borderRadius: 5, padding: "0 6px", maxWidth: 170, flexShrink: 0 }}
                              >
                                <option value="">Move &#9662;</option>
                                {moveTargets.map(({ r, idx }) => (
                                  <option key={idx} value={idx}>
                                    &rarr; {formatSmartRouteTitle(r, r.route_index || idx + 1)}
                                  </option>
                                ))}
                                <option value="__SPLIT_NEW__">+ Split to New Cab</option>
                              </select>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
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
                    const isChecked = (Array.isArray(fleetMix) ? fleetMix : []).includes(s);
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
                    if (num && num >= 2 && !(Array.isArray(customSeaters) ? customSeaters : []).some((x) => Number(typeof x === "object" ? x?.seats : x) === num)) {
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
                      handleOptimize({ forceCustomMix: true });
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
                    handleOptimize({ forceCustomMix: true });
                  }, 60);
                }}
              >
                Apply &amp; Re-Optimize Routes &rarr;
              </button>
            </div>
          </div>
        </Modal>
      )}

      <RouteScenarioModal
        open={scenarioModalOpen}
        loading={scenarioLoading}
        applying={scenarioApplying}
        error={scenarioError}
        scenarios={scenarioPayload.scenarios}
        lockedCount={scenarioPayload.locked_count}
        unlockedCount={scenarioPayload.unlocked_count}
        onClose={() => setScenarioModalOpen(false)}
        onApplyPlan={handleApplyScenarioPlan}
        onSaveCustomScenario={handleSaveCustomScenario}
        onDeleteCustomScenario={handleDeleteCustomScenario}
      />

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
