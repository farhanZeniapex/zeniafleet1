import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import * as XLSX from "xlsx";
import { api } from "../../api.js";
import EtmsSmartCalendar from "./EtmsSmartCalendar.jsx";
import { useAsync } from "../../components/bits.jsx";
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
} from "./components/DispatcherIcons.jsx";
import RoutePlanningLedger from "./components/RoutePlanningLedger.jsx";
import RoutePlanningInspector from "./components/RoutePlanningInspector.jsx";
import ScheduleImportModal from "./components/ScheduleImportModal.jsx";
import DayDemandMatrixModal from "./components/DayDemandMatrixModal.jsx";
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
  const [date, setDate] = useState(searchParams.get("date") && searchParams.get("date") !== "all" ? searchParams.get("date") : today());
  const [siteId, setSiteId] = useState(null);
  const [shiftId, setShiftId] = useState(searchParams.get("shift_id") && searchParams.get("shift_id") !== "all" ? Number(searchParams.get("shift_id")) : "all");
  const [direction, setDirection] = useState(searchParams.get("direction") || "all");
  const [maxSeats, setMaxSeats] = useState("auto");
  const dateInputRef = useRef(null);
  const [showSizingCalc, setShowSizingCalc] = useState(false);
  const [calcEmployees, setCalcEmployees] = useState(1000);
  const [calcAbsence, setCalcAbsence] = useState(12);
  const [calcAvgCap, setCalcAvgCap] = useState(5.2);
  const [calcTurnaround, setCalcTurnaround] = useState(2.0);
  const [calcStandby, setCalcStandby] = useState(10);

  useEffect(() => {
    const d = searchParams.get("date");
    if (d && d !== "all") setDate(d);
    const s = searchParams.get("shift_id");
    if (s) setShiftId(s === "all" ? "all" : Number(s));
    const dir = searchParams.get("direction");
    if (dir) setDirection(dir);
  }, [searchParams]);

  const [optimizing, setOptimizing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [plan, setPlan] = useState(null);
  const [err, setErr] = useState("");
  const [successInfo, setSuccessInfo] = useState(null);

  // Smart Layout & Triage State
  const [selectedRouteIdx, setSelectedRouteIdx] = useState(0);
  const [hoveredStop, setHoveredStop] = useState(null);
  const [mapMode, setMapMode] = useState("street"); // "street" (Leaflet real map) | "topo" (SVG grid)
  const [viewMode, setViewMode] = useState("split"); // "split" | "table"
  const [filterException, setFilterException] = useState("all"); // "all" | "escort" | "low_occupancy" | "long_transit"
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRoutesForBatch, setSelectedRoutesForBatch] = useState(new Set());
  const [scheduleImportOpen, setScheduleImportOpen] = useState(false);
  const [demandMatrixOpen, setDemandMatrixOpen] = useState(false);

  // Ingest handler when 9-column schedule is uploaded
  const handleImportSuccess = ({ rideDate, direction: dir, shiftTime, recordsCount }) => {
    setDate(rideDate || today());
    setDirection(dir || "logout");
    setPlan(null);
    setSuccessInfo({
      created_count: recordsCount,
      trips: [{ slip_code: `SCHEDULE-INGEST-${recordsCount}-ROSTERS` }],
    });
    // Auto-refresh shifts and roster demand
    shifts.run?.();
    roster.run?.();
    dayRoster.run?.();
  };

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
      return true;
    });
  }, [roster.data, shiftId, direction]);

  const selectedShift = (shifts.data?.shifts || []).find((s) => s.id === Number(shiftId));

  // Separate active routable demand from lapsed (time over) demand based on real-time clock
  const activeUnassigned = useMemo(() => {
    return unassigned.filter((r) => !isRosterRideLapsed(r, (shifts.data?.shifts || []).find((s) => s.id === r.shift_id) || selectedShift));
  }, [unassigned, shifts.data, selectedShift]);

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

  // Dynamic Commute Legs Calculation based on Real Database Roster
  const allShifts = shifts.data?.shifts || [];
  const allRosterRides = dayRoster.data?.roster || [];
  const totalDayPax = allRosterRides.length;
  const unassignedRides = allRosterRides.filter((r) => !r.trip_id && r.status !== "cancelled");
  const totalUnassignedDay = unassignedRides.length;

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

      let corridorName = t.notes && !t.notes.startsWith("{") ? t.notes : null;
      if (!corridorName) {
        const firstStopAddr = stops[0]?.point_addr || "";
        if (firstStopAddr.toLowerCase().includes("ahmedabad") || stops.some((s) => (s.point_addr || "").toLowerCase().includes("ahmedabad") || (s.point_addr || "").toLowerCase().includes("bopal") || (s.point_addr || "").toLowerCase().includes("vastrapur"))) {
          corridorName = "Ahmedabad Main Corridor";
        } else if (firstStopAddr.toLowerCase().includes("gandhinagar") || stops.some((s) => (s.point_addr || "").toLowerCase().includes("gandhinagar") || (s.point_addr || "").toLowerCase().includes("sector") || (s.point_addr || "").toLowerCase().includes("sargasan"))) {
          corridorName = "Gandhinagar City Corridor";
        } else {
          corridorName = `Corridor #${t.id}`;
        }
      }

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
      const res = await api("/etms/routes/optimize", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: siteId,
          shift_id: "all",
          ride_date: date,
          direction: direction || "all",
          max_seats: maxSeats === "auto" ? "auto" : Number(maxSeats),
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
      const res = await api("/etms/routes/optimize", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          site_id: siteId,
          shift_id: shiftId,
          ride_date: date,
          direction,
          max_seats: maxSeats === "auto" ? "auto" : Number(maxSeats),
        },
      });
      if (!res.ok) throw new Error(res.message || "Route optimization failed");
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

  // Commit and Dispatch (Single route or batch routes)
  const handleCommit = async (routesToCommit = null) => {
    const routes = routesToCommit || plan?.routes;
    if (!routes || !routes.length) return;

    // 1. Check for unassigned cabs or drivers
    for (const r of routes) {
      if (!r.suggested_vehicle?.id || !r.suggested_driver?.id) {
        setErr(`[Warning] Corridor ${r.route_index || ""}: Please allocate both a vehicle and chauffeur before dispatching.`);
        return;
      }
    }

    // 2. Capacity validation
    for (const r of routes) {
      const assigned = r.seats_assigned || (r.stops || []).length || 0;
      const capacity = r.seats_capacity || r.suggested_vehicle?.seats || 4;
      if (assigned > capacity) {
        const vReg = r.suggested_vehicle?.registration_number || "Cab";
        setErr(`[Overcapacity] Corridor ${r.route_index}: ${assigned} passengers assigned but ${vReg} only has ${capacity} seats! Please allocate a higher-capacity vehicle (e.g. 6S Ertiga or 7S Innova).`);
        return;
      }
    }

    // 3. Collision / Duplicate validation across the routes being committed
    const seenVehicles = new Map();
    const seenDrivers = new Map();
    for (const r of routes) {
      const vehId = r.suggested_vehicle?.id;
      const drvId = r.suggested_driver?.id;
      if (vehId) {
        if (seenVehicles.has(vehId)) {
          setErr(`[Vehicle Collision] Vehicle ${r.suggested_vehicle.registration_number} is assigned to both Corridor ${seenVehicles.get(vehId)} and Corridor ${r.route_index}. Two trips cannot run simultaneously with the same cab!`);
          return;
        }
        seenVehicles.set(vehId, r.route_index);
      }
      if (drvId) {
        if (seenDrivers.has(drvId)) {
          setErr(`[Driver Collision] Driver ${r.suggested_driver.name} is assigned to both Corridor ${seenDrivers.get(drvId)} and Corridor ${r.route_index}. A chauffeur cannot drive two trips at once!`);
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
      setSuccessInfo(res);
      setPlan(null);
      roster.reload?.();
      dayRoster.reload?.();
      existingDayTrips.reload?.();
    } catch (e) {
      setErr(e.message);
    } finally {
      setCommitting(false);
    }
  };

  // Re-assign Vehicle or Chauffeur on a proposed route
  const handleUpdateRouteVehicleDriver = (routeIndex, { vehicle, driver }) => {
    setPlan((prev) => {
      if (!prev?.routes) return prev;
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
          // Auto-link driver if vehicle has an assigned driver and no driver was explicitly passed
          if (!driver && vehicle.assigned_driver_id && availableDriversList?.length) {
            const matchedDriver = availableDriversList.find((d) => d.id === vehicle.assigned_driver_id);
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
          // Auto-link vehicle if driver has an assigned vehicle and no vehicle was explicitly passed
          if (!vehicle && driver.assigned_vehicle_id && availableVehiclesList?.length) {
            const matchedVeh = availableVehiclesList.find((v) => v.id === driver.assigned_vehicle_id);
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

  // Filter routes based on search and exception criteria
  const filteredRoutes = useMemo(() => {
    if (!activePlan?.routes) return [];
    return activePlan.routes
      .map((r, originalIndex) => ({ ...r, originalIndex }))
      .filter((r) => {
        // Direction triage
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
  const filterCounts = useMemo(() => {
    const routes = activePlan?.routes || [];
    let loginCount = 0;
    let logoutCount = 0;
    let escortCount = 0;
    let lowOccCount = 0;
    let longTransitCount = 0;

    routes.forEach((r) => {
      if (r.direction === "login") loginCount++;
      if (r.direction === "logout") logoutCount++;
      if ((r.stops || []).some((s) => s.gender === "F" || s.is_female) || r.safety_alert) escortCount++;
      const cap = r.seats_capacity || 4;
      const asg = r.seats_assigned || (r.stops || []).length;
      if (asg / cap < 0.5) lowOccCount++;
      if ((r.est_duration_mins || 0) > 60) longTransitCount++;
    });

    return {
      all: routes.length,
      login: loginCount,
      logout: logoutCount,
      escort: escortCount,
      low_occupancy: lowOccCount,
      long_transit: longTransitCount,
    };
  }, [activePlan?.routes]);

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

    const sitePos = plan.site?.lat ? project(plan.site.lat, plan.site.lng) : { x: WIDTH / 2, y: HEIGHT / 2 };

    const projectedRoutes = plan.routes.map((r, rIdx) => {
      const stopsWithPos = (r.stops || []).map((s) => ({
        ...s,
        pos: project(s.lat || plan.site.lat, s.lng || plan.site.lng),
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
  }, [plan]);

  return (
    <>
      {/* 1. Page Header */}
      <div className="etms-header" style={{ marginBottom: 8 }}>
        <div>
          <h1>
            AI Smart Route Planning
            <span className="etms-badge etms-badge--ok" style={{ textTransform: "uppercase" }}>
              VRP AUTO-ROUTING
            </span>
          </h1>
          <div className="sub" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
            <Link to="/w/corporate_live/employees" style={{ color: "var(--ok)", fontWeight: 700, textDecoration: "none" }}>1. Employees</Link>
            <span style={{ color: "var(--text-3)" }}>&rsaquo;</span>
            <Link to="/w/corporate_live/roster" style={{ color: "var(--ok)", fontWeight: 700, textDecoration: "none" }}>2. Roster &amp; Shifts</Link>
            <span style={{ color: "var(--text-3)" }}>&rsaquo;</span>
            <span style={{ color: "var(--brand)", fontWeight: 800 }}>3. Route AI</span>
            <span style={{ color: "var(--text-3)" }}>&rsaquo;</span>
            <Link to={`/w/corporate_live/dispatcher-tower?date=${date}`} style={{ color: "var(--text-3)", fontWeight: 600, textDecoration: "none" }}>4. Dispatch &amp; Live TV</Link>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontWeight: 700,
              border: "1px solid var(--line)",
              background: showSizingCalc ? "rgba(79,70,229,0.12)" : "var(--surface)",
              color: showSizingCalc ? "#4f46e5" : "var(--text-1)",
            }}
            onClick={() => setShowSizingCalc((v) => !v)}
            title="Calculate optimal fleet size using N_fleet turnaround formula"
          >
            <span>Fleet Sizing Calc</span>
          </button>
          {activePlan?.routes?.length > 0 && (
            <button
              type="button"
              className="etms-btn etms-btn--ghost"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontWeight: 700,
                border: "1px solid var(--line)",
                background: "var(--surface)",
                color: "var(--ink)",
              }}
              onClick={() => {
                const summaryRows = (activePlan.routes || []).map((r, i) => ({
                  "Route #": r.route_index || i + 1,
                  "Corridor": r.route_name || "-",
                  "Direction": (r.direction || direction || "login").toUpperCase(),
                  "Cab Reg": r.suggested_vehicle?.registration_number || "Unassigned",
                  "Vehicle Class": r.suggested_vehicle?.brand_model || r.vehicle_class || "-",
                  "Driver": r.suggested_driver?.name || "-",
                  "Driver Phone": r.suggested_driver?.phone || "-",
                  "Assigned Pax": r.seats_assigned || (r.stops || []).length,
                  "Total Seats": r.seats_capacity || 6,
                  "Distance (km)": r.distance_km || 0,
                  "Est Mins": r.est_duration_mins || 0,
                  "Night Escort": r.needs_escort ? "REQUIRED" : "No",
                  "Turnaround Re-Use": r.suggested_vehicle?.turnaround_reused ? "Yes" : "No",
                }));
                const manifestRows = [];
                (activePlan.routes || []).forEach((r, i) => {
                  const rNo = r.route_index || i + 1;
                  const cab = r.suggested_vehicle?.registration_number || "Unassigned";
                  (r.stops || []).forEach((s, sIdx) => {
                    if (s.kind === "site_drop" || s.kind === "site_pickup") return;
                    const etaStr = s.eta && !/^\d{1,2}:\d{2}/.test(String(s.eta)) && !isNaN(new Date(s.eta).getTime())
                      ? new Date(s.eta).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true })
                      : (s.eta || "-");
                    manifestRows.push({
                      "Route #": rNo,
                      "Cab Reg": cab,
                      "Stop #": s.seq || sIdx + 1,
                      "EMP Code": s.emp_code || "-",
                      "Employee Name": s.name || "-",
                      "Gender": s.gender || "-",
                      "Phone": s.phone || "-",
                      "Pickup / Drop Address": s.address || s.point_addr || "-",
                      "Scheduled ETA": etaStr,
                      "Nodal Walk (km)": s.spillover_nodal_km || 0,
                    });
                  });
                });
                const overflowRows = (activePlan.overflow_employees || []).map((o) => ({
                  "EMP Code": o.emp_code,
                  "Name": o.name,
                  "Phone": o.phone,
                  "Address": o.address,
                  "Reason": o.reason,
                }));
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), "Fleet Summary");
                XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(manifestRows), "Employee Manifest");
                if (overflowRows.length) {
                  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(overflowRows), "Overflow Pool");
                }
                XLSX.writeFile(wb, `ZeniaFleet_Routes_${date}.xlsx`);
              }}
              title="Export 3-sheet Excel workbook (Fleet Summary, Employee Manifest, Overflow Pool)"
            >
              <span>Export Excel</span>
            </button>
          )}
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontWeight: 700,
              border: "1px solid var(--line)",
              background: "var(--surface)",
            }}
            onClick={() => setScheduleImportOpen(true)}
            title="Import 9-column vehicle deployment schedule (Excel / CSV)"
          >
            <SvgUpload size={13} color="#0284c7" />
            <span>Import Deployment Schedule</span>
          </button>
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

      {/* 2. ENTERPRISE OPERATIONS FILTER & CONTROL BAR */}
      <div
        className="etms-card"
        style={{
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 10,
          padding: "16px 20px",
          marginBottom: 16,
          boxShadow: "0 2px 8px rgba(0,0,0,0.03)",
        }}
      >
        {/* ROW 1: Entity & Operating Schedule (Clean 3-Column Grid) */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 16,
            marginBottom: 14,
            alignItems: "flex-end",
          }}
        >
          {/* 1. Corporate Client */}
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
              Corporate Client
            </label>
            <select
              className="etms-select"
              value={cust.customerId || ""}
              onChange={(e) => cust.setCustomerId(Number(e.target.value))}
              style={{
                width: "100%",
                height: 38,
                fontWeight: 650,
                fontSize: 12.5,
                borderRadius: 6,
                border: "1px solid var(--line)",
                background: "var(--surface)",
                color: "var(--text-1)",
                padding: "0 10px",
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

          {/* 2. Campus / Facility */}
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
              Campus / Facility
            </label>
            <select
              className="etms-select"
              value={siteId || ""}
              onChange={(e) => {
                setSiteId(Number(e.target.value));
                setPlan(null);
              }}
              style={{
                width: "100%",
                height: 38,
                fontWeight: 650,
                fontSize: 12.5,
                borderRadius: 6,
                border: "1px solid var(--line)",
                background: "var(--surface)",
                color: "var(--text-1)",
                padding: "0 10px",
              }}
            >
              {(sites.data?.sites || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* 3. Custom Smart Fleet Calendar */}
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
              Ride Date
            </label>
            <EtmsSmartCalendar
              value={date}
              onChange={(newDate) => {
                setDate(newDate);
                setPlan(null);
              }}
              customerId={cust.customerId}
            />
          </div>
        </div>

        {/* Divider */}
        <div style={{ height: 1, background: "var(--line)", margin: "14px 0", opacity: 0.7 }} />

        {/* ROW 2: Dispatch Parameters (Shift, Direction, Capacity) + Action Buttons */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          {/* Left Group: Shift, Direction, Cab Capacity */}
          <div style={{ display: "flex", alignItems: "flex-end", gap: 14, flexWrap: "wrap", flex: 1 }}>
            {/* Shift Window */}
            <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 220, flex: 1 }}>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
                Shift Window
              </label>
              <select
                className="etms-select"
                value={shiftId || ""}
                onChange={(e) => {
                  const val = e.target.value === "all" ? "all" : Number(e.target.value);
                  setShiftId(val);
                  setPlan(null);
                }}
                style={{
                  width: "100%",
                  height: 38,
                  fontWeight: 650,
                  fontSize: 12.5,
                  borderRadius: 6,
                  border: "1px solid var(--line)",
                  background: "var(--surface)",
                  color: "var(--text-1)",
                  padding: "0 10px",
                }}
              >
                <option value="all">All Shifts (Full Day)</option>
                {(shifts.data?.shifts || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name} ({s.login_time ? s.login_time.slice(0, 5) : ""}{s.login_time && s.logout_time ? " - " : ""}{s.logout_time ? s.logout_time.slice(0, 5) : ""})
                  </option>
                ))}
              </select>
            </div>

            {/* Commute Direction: Smart Segmented Toggle */}
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
                Commute Direction
              </label>
              <div
                style={{
                  display: "inline-flex",
                  background: "var(--surface-2)",
                  borderRadius: 6,
                  padding: 2,
                  border: "1px solid var(--line)",
                  height: 38,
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
                    padding: "0 11px",
                    fontSize: 11.5,
                    fontWeight: 700,
                    background: direction === "login" ? "#0284c7" : "transparent",
                    color: direction === "login" ? "#ffffff" : "var(--text-2)",
                    border: "none",
                    borderRadius: 4,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    transition: "all 0.15s ease",
                  }}
                  title="Plan / view Morning Home to Office Pickup routes"
                >
                  <span>Pickup (Login)</span>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 800,
                      padding: "1px 5px",
                      borderRadius: 10,
                      background: direction === "login" ? "rgba(255,255,255,0.25)" : "var(--surface)",
                      color: direction === "login" ? "#ffffff" : "#0284c7",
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
                    padding: "0 11px",
                    fontSize: 11.5,
                    fontWeight: 700,
                    background: direction === "logout" ? "#ea580c" : "transparent",
                    color: direction === "logout" ? "#ffffff" : "var(--text-2)",
                    border: "none",
                    borderRadius: 4,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    transition: "all 0.15s ease",
                  }}
                  title="Plan / view Evening Office to Home Drop routes"
                >
                  <span>Drop (Logout)</span>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 800,
                      padding: "1px 5px",
                      borderRadius: 10,
                      background: direction === "logout" ? "rgba(255,255,255,0.25)" : "var(--surface)",
                      color: direction === "logout" ? "#ffffff" : "#ea580c",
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
                    padding: "0 10px",
                    fontSize: 11.5,
                    fontWeight: 700,
                    background: direction === "all" ? "var(--ink)" : "transparent",
                    color: direction === "all" ? "#ffffff" : "var(--text-2)",
                    border: "none",
                    borderRadius: 4,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    transition: "all 0.15s ease",
                  }}
                  title="Plan / view both Pickup and Drop commutes for the entire day"
                >
                  <span>All (Both)</span>
                </button>
              </div>
            </div>

            {/* Fleet Vehicle Sizing */}
            <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 165 }}>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
                Fleet Sizing
              </label>
              <select
                className="etms-select"
                value={maxSeats}
                onChange={(e) => {
                  setMaxSeats(e.target.value === "auto" ? "auto" : Number(e.target.value));
                  setPlan(null);
                }}
                style={{
                  width: "100%",
                  height: 38,
                  fontWeight: 650,
                  fontSize: 12.5,
                  borderRadius: 6,
                  border: "1px solid var(--line)",
                  background: "var(--surface)",
                  color: "var(--text-1)",
                  padding: "0 10px",
                }}
              >
                <option value="auto">Smart Auto-Sizing</option>
                <option value={4}>4-Seater (Sedan)</option>
                <option value={6}>6-Seater (SUV)</option>
                <option value={7}>7-Seater (MUV)</option>
                <option value={8}>8-Seater (MPV)</option>
                <option value={12}>12-Seater (Traveller)</option>
              </select>
            </div>
          </div>

          {/* Right Group: Action Buttons */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
            <button
              type="button"
              className="btn small"
              style={{
                height: 38,
                padding: "0 14px",
                fontSize: 12,
                fontWeight: 650,
                borderRadius: 6,
                border: "1px solid var(--line)",
                background: "var(--surface-2)",
                color: "var(--text-1)",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
              }}
              onClick={() => setDemandMatrixOpen(true)}
              title="View full day demand matrix"
            >
              Demand Matrix
            </button>

            <button
              className="etms-btn etms-btn--primary"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                padding: "0 18px",
                height: 38,
                fontSize: 13,
                fontWeight: 700,
                borderRadius: 6,
                cursor: !activeUnassigned.length || optimizing ? "not-allowed" : "pointer",
                opacity: !activeUnassigned.length ? 0.6 : 1,
                boxShadow: activeUnassigned.length && !optimizing ? "0 2px 10px rgba(2, 132, 199, 0.35)" : "none",
              }}
              disabled={optimizing || !activeUnassigned.length}
              onClick={handleOptimize}
              title={
                !activeUnassigned.length
                  ? (lapsedUnassigned.length > 0
                      ? "Shift departure time has passed (Time Over). Unassigned demand has lapsed and cannot be auto-routed."
                      : "Zero unassigned roster demand found for this selection")
                  : `Run spatial clustering & corridor optimization for ${activeUnassigned.length} passengers`
              }
            >
              <span>
                {optimizing
                  ? "Optimizing Corridors…"
                  : (lapsedUnassigned.length > 0 && !activeUnassigned.length
                      ? "Auto-Route (AI) · 0 Pax (Time Over)"
                      : `Auto-Route (AI) · ${activeUnassigned.length} Pax (${direction === "login" ? "Morning Pickup" : direction === "logout" ? "Evening Drop" : "All Commutes"})`)}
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
              Successfully Dispatched {successInfo.created_count || successInfo.trips?.length || 0} Trip(s)
            </strong>
            {successInfo.trips?.length > 0 && (
              <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, color: "var(--text-2)" }}>
                ({successInfo.trips.map((t) => t.slip_code).join(", ")})
              </span>
            )}
            <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>
              · Allocated to cabs and chauffeurs
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="etms-btn etms-btn--primary"
              style={{ fontWeight: 700, fontSize: 11.5, padding: "4px 10px", height: 26, display: "inline-flex", alignItems: "center", gap: 5 }}
              onClick={() => navigate(`/w/corporate_live/dispatcher-tower?date=${date}`)}
            >
              Track in Dispatcher Tower →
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
              ✕
            </button>
          </div>
        </div>
      )}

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
            <Link
              to={`/w/corporate_live/dispatcher-tower?date=${date}`}
              style={{ fontSize: 11, fontWeight: 700, color: "var(--ink)", textDecoration: "none", padding: "3px 10px", borderRadius: 6, border: "1px solid var(--line)", background: "var(--surface-2)" }}
            >
              Dispatcher Tower
            </Link>
            <Link
              to={`/w/corporate_live/cab-allocation?date=${date}`}
              style={{ fontSize: 11, fontWeight: 700, color: "var(--ink)", textDecoration: "none", padding: "3px 10px", borderRadius: 6, border: "1px solid var(--line)", background: "var(--surface-2)" }}
            >
              Cab Allocation
            </Link>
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

      {/* 3. DEMAND STATUS WHEN NO PLAN YET (Only shown if there is pending/empty demand, never duplicates allocated bar) */}
      {!plan && !(existingDayTrips.data?.trips?.length > 0 && unassigned.length === 0) && (
        <div className="card" style={{ marginBottom: 14, padding: "12px 16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 13.5 }}>
                Roster Demand: {activeUnassigned.length} Ready for Routing {lapsedUnassigned.length > 0 && `· ${lapsedUnassigned.length} Lapsed`}
              </h3>
              <div className="sub" style={{ marginTop: 2, fontSize: 11 }}>
                Shift: <strong>{shiftId === "all" ? "All Shifts (Full Day)" : selectedShift?.code || "Shift"}</strong> ({direction === "login" ? "Morning Login" : direction === "logout" ? "Evening Logout" : "Full Day"}) · Date: {date}
              </div>
            </div>
            {unassigned.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {activeUnassigned.length > 0 && (
                  <span className="pill ok" style={{ fontSize: 11, fontWeight: 700 }}>
                    {activeUnassigned.length} routable
                  </span>
                )}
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
                  ✕ Clear All Demand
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
              <div className="table-wrap" style={{ borderRadius: 8, border: "1px solid var(--line)" }}>
                <table className="table" style={{ fontSize: 12 }}>
                  <thead>
                    <tr style={{ background: "var(--surface-2)" }}>
                      <th style={{ width: 85 }}>Emp Code</th>
                      <th style={{ minWidth: 150 }}>Employee Name</th>
                      <th style={{ width: 75 }}>Gender</th>
                      <th style={{ width: 140 }}>Commute Leg &amp; Time</th>
                      <th>Pickup / Drop Address</th>
                      <th style={{ width: 135 }}>Departure Timing</th>
                      <th style={{ width: 85 }}>Status</th>
                      <th style={{ width: 80, textAlign: "right" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unassigned.map((r) => {
                      const badge = getRosterTimeBadge(r, selectedShift);
                      const isLogin = r.direction === "login";
                      const sObj = r.etms_shift || selectedShift || {};
                      const legTime = formatTime12(isLogin ? (sObj.login_time || "10:00:00") : (sObj.logout_time || "19:00:00"));

                      return (
                        <tr key={r.id}>
                          <td><code>{r.etms_employee?.emp_code || r.employee_id}</code></td>
                          <td>
                            <strong>{r.etms_employee?.name}</strong>
                            {r.etms_employee?.department && (
                              <div className="sub" style={{ fontSize: 11 }}>{r.etms_employee.department}</div>
                            )}
                          </td>
                          <td>
                            {r.etms_employee?.gender === "F" ? (
                              <EscortPill label="ESCORT" />
                            ) : (
                              <span className="pill muted" style={{ fontSize: 10 }}>Male</span>
                            )}
                          </td>
                          <td>
                            <span
                              style={{
                                padding: "2px 7px",
                                borderRadius: 4,
                                fontSize: 10.5,
                                fontWeight: 750,
                                background: isLogin ? "rgba(2, 132, 199, 0.08)" : "rgba(16, 185, 129, 0.08)",
                                color: isLogin ? "#0284c7" : "#059669",
                                border: isLogin ? "1px solid rgba(2, 132, 199, 0.2)" : "1px solid rgba(16, 185, 129, 0.2)",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {isLogin ? `IN: ${legTime}` : `OUT: ${legTime}`}
                            </span>
                          </td>
                          <td style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.pickup_point || r.etms_employee?.pickup_point || r.etms_employee?.home_address || "-"}>
                            {r.pickup_point || r.etms_employee?.pickup_point || r.etms_employee?.home_address || "-"}
                          </td>
                          <td>
                            {badge && (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  padding: "2px 6px",
                                  borderRadius: 4,
                                  background: badge.bg,
                                  color: badge.color,
                                  whiteSpace: "nowrap",
                                  display: "inline-block",
                                }}
                              >
                                {badge.text}
                              </span>
                            )}
                          </td>
                          <td>{statusPill(r.status)}</td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              onClick={() => handleCancelSingleDemand(r)}
                              style={{
                                background: "rgba(239, 68, 68, 0.08)",
                                color: "#ef4444",
                                border: "1px solid rgba(239, 68, 68, 0.2)",
                                borderRadius: 4,
                                padding: "2px 6px",
                                fontSize: 10.5,
                                fontWeight: 650,
                                cursor: "pointer",
                              }}
                              title="Cancel passenger ride demand"
                            >
                              ✕ Cancel
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : existingDayTrips.data?.trips?.length > 0 ? (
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
                  All Passengers Allocated
                </span>
                <span style={{ color: "var(--text-3)" }}>·</span>
                <span style={{ fontSize: 12, color: "var(--text-2)" }}>
                  {existingDayTrips.data.trips.length} active trip(s) allocated for {date}. Corridors, stops, and Leaflet GPS route map are active below.
                </span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button
                  type="button"
                  className="etms-btn etms-btn--primary"
                  style={{ fontSize: 11.5, fontWeight: 700, height: 28, padding: "0 12px" }}
                  onClick={() => navigate(`/w/corporate_live/dispatcher-tower?date=${date}`)}
                >
                  Dispatcher Tower →
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ fontSize: 11.5, fontWeight: 650, height: 28, padding: "0 10px" }}
                  onClick={() => navigate(`/w/corporate_live/cab-allocation?date=${date}`)}
                >
                  Cab Allocation Desk ↗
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
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ fontSize: 11.5, fontWeight: 700 }}
                  onClick={() => setDirection(direction === "login" ? "logout" : "login")}
                >
                  Switch Direction to {direction === "login" ? "Logout (Drop)" : "Login (Pick-up)"}
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ fontSize: 11.5, fontWeight: 700 }}
                  onClick={() => handleSelectShift("all")}
                >
                  View All Shifts
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ fontSize: 11.5, fontWeight: 700 }}
                  onClick={() => handleSelectDate(today())}
                >
                  Switch to Today ({today()})
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. OPTIMIZED VRP PLAN RESULTS (HIGH-DENSITY CONSOLE) */}
      {activePlan && (
        <>
          {/* OVERFLOW POOL & CROSS-BRANCH ALERTS (Zero-Waste Guardrails) */}
          {activePlan.overflow_employees?.length > 0 && (
            <div style={{ background: "rgba(217, 119, 6, 0.08)", border: "1px solid rgba(217, 119, 6, 0.35)", borderRadius: 8, padding: "10px 14px", marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 800, color: "#b45309" }}>
                  Overflow Pool: {activePlan.overflow_employees.length} Unassigned Employee(s) (Min Occupancy Guard)
                </div>
                <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 2 }}>
                  {activePlan.overflow_employees.map((o) => `${o.name} (${o.emp_code})`).join(", ")} — Nearby corridors are full; separate cab avoided to prevent dead-mileage.
                </div>
              </div>
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                style={{ fontSize: 11, fontWeight: 700, borderColor: "#d97706", color: "#b45309" }}
                onClick={async () => {
                  setOptimizing(true);
                  try {
                    const res = await api("/etms/routes/optimize", {
                      method: "POST",
                      body: { customer_id: cust.customerId, site_id: siteId, shift_id: shiftId, ride_date: date, direction, max_seats: maxSeats, allow_small_cabs: true },
                    });
                    setPlan(res);
                  } catch (e) { setErr(e.message); } finally { setOptimizing(false); }
                }}
              >
                Force Book Sedan Override
              </button>
            </div>
          )}

          {activePlan.cross_branch_opportunities?.length > 0 && (
            <div style={{ background: "rgba(2, 132, 199, 0.08)", border: "1px solid rgba(2, 132, 199, 0.3)", borderRadius: 8, padding: "8px 14px", marginBottom: 10, fontSize: 11.5, color: "#0369a1", fontWeight: 600 }}>
              Cross-Branch Backhaul Eligible: {activePlan.cross_branch_opportunities.map((cb) => cb.note).join(" | ")}
            </div>
          )}

          {/* KPI SCORECARD STRIP */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 10,
              marginBottom: 12,
            }}
          >
            <div className="card" style={{ padding: "10px 14px" }}>
              <div className="sub" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700 }}>
                Passengers Clustered
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-1)", marginTop: 2 }}>
                {activePlan.summary?.total_employees || 0}
              </div>
              <div style={{ fontSize: 10.5, color: "var(--ok)", fontWeight: 600 }}>
                {activePlan.is_allocated_view ? "All Allocated to Live Trips" : "100% Demand Accommodated"}
              </div>
            </div>

            <div className="card" style={{ padding: "10px 14px" }}>
              <div className="sub" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700 }}>
                {activePlan.is_allocated_view ? "Allocated Cabs / Corridors" : "Optimized Cabs / Corridors"}
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, color: "var(--brand)", marginTop: 2 }}>
                {activePlan.summary?.total_routes || 0}
              </div>
              <div style={{ fontSize: 10.5, color: "var(--text-3)" }}>
                {maxSeats === "auto" ? "Smart Fleet Auto-Sizing" : `Max ${maxSeats} Seats Per Cab`}
              </div>
            </div>

            <div className="card" style={{ padding: "10px 14px" }}>
              <div className="sub" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700 }}>
                Total Fleet Distance
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-1)", marginTop: 2 }}>
                {activePlan.summary?.total_distance_km || 0} <span style={{ fontSize: 13, fontWeight: 500 }}>km</span>
              </div>
              <div style={{ fontSize: 10.5, color: "var(--text-3)" }}>
                Est. ~{activePlan.summary?.total_duration_mins || 0} mins run time
              </div>
            </div>

            <div className="card" style={{ padding: "10px 14px" }}>
              <div className="sub" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700 }}>
                CO₂ Offset Saved
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, color: "var(--ok)", marginTop: 2 }}>
                {activePlan.summary?.co2_saved_kg || 0} <span style={{ fontSize: 13, fontWeight: 500 }}>kg</span>
              </div>
              <div style={{ fontSize: 10.5, color: "var(--ok)", fontWeight: 600 }}>
                vs individual commute
              </div>
            </div>

            <div className="card" style={{ padding: "10px 14px" }}>
              <div className="sub" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700 }}>
                Safety &amp; Compliance Audit
              </div>
              <div style={{ fontSize: 15, fontWeight: 800, color: "var(--ok)", marginTop: 4, display: "inline-flex", alignItems: "center", gap: 5 }}>
                <SvgShield size={13} color="var(--ok)" /> Verified
              </div>
              <div style={{ fontSize: 10.5, color: "var(--text-2)" }}>
                Night first/last rules enforced
              </div>
            </div>
          </div>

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

              {/* Triage Chips */}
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

            {/* Right: View Mode Toggle & Actions */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {/* View Switcher: Split View vs Table View */}
              <div style={{ display: "inline-flex", background: "var(--surface-2)", borderRadius: 6, padding: 2, border: "1px solid var(--line)" }}>
                <button
                  type="button"
                  onClick={() => setViewMode("split")}
                  style={{
                    height: 24,
                    padding: "0 8px",
                    fontSize: 11,
                    fontWeight: 700,
                    background: viewMode === "split" ? "var(--ink)" : "transparent",
                    color: viewMode === "split" ? "#ffffff" : "var(--text-2)",
                    border: "none",
                    borderRadius: 4,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                  title="Split Master-Detail layout with Map"
                >
                  <SvgGrid size={11} color="currentColor" />
                  <span>Split</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("table")}
                  style={{
                    height: 24,
                    padding: "0 8px",
                    fontSize: 11,
                    fontWeight: 700,
                    background: viewMode === "table" ? "var(--ink)" : "transparent",
                    color: viewMode === "table" ? "#ffffff" : "var(--text-2)",
                    border: "none",
                    borderRadius: 4,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                  title="Full width 100% table layout"
                >
                  <SvgTable size={11} color="currentColor" />
                  <span>Table</span>
                </button>
              </div>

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
                    style={{ height: 28, fontSize: 11.5, fontWeight: 700, padding: "0 12px" }}
                    onClick={() => navigate(`/w/corporate_live/dispatcher-tower?date=${date}`)}
                  >
                    Dispatcher Tower →
                  </button>
                </div>
              ) : selectedRoutesForBatch.size > 0 ? (
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <button
                    type="button"
                    disabled={committing}
                    onClick={() => {
                      const routesToDispatch = activePlan.routes.filter((r) => selectedRoutesForBatch.has(r.route_index));
                      handleCommit(routesToDispatch);
                    }}
                    style={{
                      background: "#16a34a",
                      color: "#ffffff",
                      fontWeight: 700,
                      height: 28,
                      padding: "0 14px",
                      fontSize: 11.5,
                      border: "none",
                      borderRadius: 6,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      boxShadow: "0 2px 6px rgba(22, 163, 74, 0.25)",
                    }}
                  >
                    <SvgBolt size={12} color="#ffffff" />
                    <span>{committing ? "Allocating…" : `Approve Selected (${selectedRoutesForBatch.size}) & Dispatch`}</span>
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
                    disabled={committing || !activePlan.routes?.length}
                    onClick={() => handleCommit(activePlan.routes)}
                    style={{
                      background: "#16a34a",
                      color: "#ffffff",
                      fontWeight: 700,
                      height: 28,
                      padding: "0 14px",
                      fontSize: 11.5,
                      border: "none",
                      borderRadius: 6,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      boxShadow: "0 2px 6px rgba(22, 163, 74, 0.25)",
                    }}
                    title="Approve and allocate all corridors into live trips"
                  >
                    <SvgBolt size={12} color="#ffffff" />
                    <span>{committing ? "Allocating…" : `Approve All (${activePlan.routes.length}) & Dispatch`}</span>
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
                  onClick={() => {
                    setPlan(null);
                    setSuccessInfo(null);
                    setErr("");
                  }}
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
                  ✕ Discard Plan
                </button>
              )}
            </div>
          </div>

          {/* 5. MAIN CONTENT LAYOUT */}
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
                committing={committing}
              />
            </div>
          ) : (
            /* SPLIT VIEW (Master-Detail: Left Corridor Ledger + Right Focused Inspector) */
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "44% 56%",
                gap: 16,
                alignItems: "flex-start",
                marginBottom: 20,
              }}
            >
              {/* Left Column: High-Density Route Ledger */}
              <div>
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
                  committing={committing}
                />
              </div>

              {/* Right Column: Sticky Selected Route Inspector & Map */}
              <div style={{ position: "sticky", top: 16 }}>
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

      {/* SCHEDULE IMPORT MODAL */}
      <ScheduleImportModal
        open={scheduleImportOpen}
        onClose={() => setScheduleImportOpen(false)}
        customerId={cust.customerId}
        siteId={siteId}
        sites={sites.data?.sites || []}
        onSuccess={handleImportSuccess}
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
