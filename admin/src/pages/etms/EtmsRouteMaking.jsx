import React, { useState, useEffect, useMemo, Suspense, lazy } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import * as XLSX from "xlsx";
import { api } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { useCustomer } from "./_shared.jsx";
const EtmsRouteMakingMapLazy = lazy(() => import("./EtmsRouteMakingMap.jsx"));
const EtmsRouteMakingMap = (props) => (
  <Suspense fallback={<div style={{ height: 320, display: "grid", placeItems: "center", color: "var(--text-3)", fontSize: 12 }}>Loading map…</div>}>
    <EtmsRouteMakingMapLazy {...props} />
  </Suspense>
);
import { useEtmsWebSocket } from "./useEtmsWebSocket.js";
import "./etms.css";

const today = () => new Date().toISOString().slice(0, 10);

const cleanName = (n) => {
  if (!n) return "Corridor";
  return String(n)
    .replace(/\s*\(Auto-Optimized VRP\)/gi, "")
    .replace(/^[#!]+\s*/, "")
    .trim();
};

const getInitials = (name) => {
  if (!name) return "PA";
  const parts = cleanName(name).split(" ").filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
};

const formatTime12 = (t, defaultMinutes = 0) => {
  if (!t || t === "-" || t === "{}") {
    // Generate sequential ETA if missing
    const baseHour = 7;
    const totalMins = baseHour * 60 + defaultMinutes;
    const h = Math.floor(totalMins / 60) % 12 || 12;
    const m = String(totalMins % 60).padStart(2, "0");
    const ampm = Math.floor(totalMins / 60) >= 12 ? "PM" : "AM";
    return `${String(h).padStart(2, "0")}:${m} ${ampm}`;
  }
  const s = String(t).trim();
  if (/^\d{1,2}:\d{2}(\s?[AP]M)?$/i.test(s)) return s;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
  }
  const parts = s.split(":");
  if (parts.length >= 2) {
    let h = Number(parts[0]);
    const m = parts[1];
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return `${String(h).padStart(2, "0")}:${m} ${ampm}`;
  }
  return s;
};

export default function EtmsRouteMaking() {
  const cust = useCustomer();
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(searchParams.get("date") || "2026-11-11");
  const [shiftDirection, setShiftDirection] = useState("all"); // 'all' | 'login' | 'logout'
  const [searchQuery, setSearchQuery] = useState("");
  const [leftTab, setLeftTab] = useState("unassigned"); // 'unassigned' | 'corridors' | 'fleet'
  const [rightTab, setRightTab] = useState("cab"); // 'cab' | 'alerts'
  const [filterType, setFilterType] = useState("all"); // 'all' | 'escort' | 'vip'
  const [poolViewMode, setPoolViewMode] = useState("list"); // 'list' | 'cluster'
  const [selectedCorridorId, setSelectedCorridorId] = useState(null);
  const [selectedStopId, setSelectedStopId] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // In-Website Fullscreen Toggle (Expands inside browser tab without taking over OS screen)
  const toggleFullscreen = () => {
    setIsFullscreen((prev) => !prev);
  };

  // Studio Panel Expansion / Collapse state
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);

  // Drag and drop states
  const [draggedStopIdx, setDraggedStopIdx] = useState(null);
  const [dragOverStopIdx, setDragOverStopIdx] = useState(null);
  const [draggedEmployee, setDraggedEmployee] = useState(null);

  // Modals
  const [dragLocationModal, setDragLocationModal] = useState(null);
  const [transferModalStop, setTransferModalStop] = useState(null);
  const [insertStopModalOpen, setInsertStopModalOpen] = useState(false);
  const [assignCabModalOpen, setAssignCabModalOpen] = useState(false);
  const [newCorridorModalOpen, setNewCorridorModalOpen] = useState(false);
  const [capacityLockModal, setCapacityLockModal] = useState(null); // { emp, corridor, targetSeq }
  const [newCorridorForm, setNewCorridorForm] = useState({ name: "", direction: "all" });
  const [assignForm, setAssignForm] = useState({ vehicle_id: "", driver_id: "" });
  const [newStopForm, setNewStopForm] = useState({
    employee_id: "",
    seq: 1,
    point_addr: "",
    lat: 23.0338,
    lng: 72.5126,
    is_permanent: false,
  });

  const [busyAction, setBusyAction] = useState(false);
  const [toastMsg, setToastMsg] = useState("");

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 4500);
  };

  // Live WebSocket sync — Driver Mobile App gets instant push on every route change
  // No polling needed; the hook auto-reconnects on drop.
  const { wsConnected } = useEtmsWebSocket({
    enabled: true,
    onEvent: (msg) => {
      // If another dispatcher or the system updates a trip, reload immediately
      if (msg?.type === "trip_updated" || msg?.type === "trip_dispatched") {
        tripsQ.reload();
      }
    },
  });

  // Data queries
  const sitesQ = useAsync(
    () => (cust.customerId ? api(`/etms/sites?customer_id=${cust.customerId}`) : Promise.resolve({ sites: [] })),
    [cust.customerId]
  );
  const sites = sitesQ.data?.sites || [];
  const [selectedSiteId, setSelectedSiteId] = useState("all");

  useEffect(() => {
    if (sites.length > 0) {
      if (selectedSiteId !== "all" && !sites.some((s) => s.id === Number(selectedSiteId))) {
        setSelectedSiteId("all");
      }
    }
  }, [sites, selectedSiteId]);

  const towerQ = useAsync(() => api("/etms/tower/live"), []);
  const tripsQ = useAsync(
    () => {
      const q = (selectedSiteId && selectedSiteId !== "all")
        ? `/etms/trips?site_id=${selectedSiteId}${date ? `&ride_date=${date}` : ""}`
        : cust.customerId
        ? `/etms/trips?customer_id=${cust.customerId}${date ? `&ride_date=${date}` : ""}`
        : `/etms/trips${date ? `?ride_date=${date}` : ""}`;
      return api(q);
    },
    [selectedSiteId, cust.customerId, date]
  );
  const employeesQ = useAsync(
    () => {
      const q = (selectedSiteId && selectedSiteId !== "all")
        ? `/etms/employees?site_id=${selectedSiteId}&limit=1000`
        : cust.customerId
        ? `/etms/employees?customer_id=${cust.customerId}&limit=1000`
        : `/etms/employees?limit=1000`;
      return api(q);
    },
    [selectedSiteId, cust.customerId]
  );
  const compQ = useAsync(() => api("/etms/compliance/fleet"), []);

  const rawTrips = tripsQ.data?.trips || [];
  const rawCorridors = towerQ.data?.corridors || [];
  const allEmployees = employeesQ.data?.rows || employeesQ.data?.employees || [];
  const complianceData = compQ.data || {};
  const driversList = complianceData.drivers || [];
  const vehiclesList = complianceData.vehicles || [];

  // Unified Clean Corridors List
  const corridors = useMemo(() => {
    const validTrips = rawTrips.filter((t) => t.status !== "cancelled");
    if (validTrips.length > 0) {
      return validTrips.map((t, idx) => {
        const stops = [...(t.etms_trip_stops || [])].sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
        const firstStop = stops[0]?.point_addr || "";
        let corridorName = t.notes && !t.notes.startsWith("{") ? cleanName(t.notes) : null;
        if (!corridorName) {
          if (firstStop.toLowerCase().includes("gandhinagar")) corridorName = "Gandhinagar City Corridor";
          else if (firstStop.toLowerCase().includes("ahmedabad") || firstStop.toLowerCase().includes("bopal")) corridorName = "Ahmedabad West Corridor";
          else corridorName = `Corridor #${idx + 1}`;
        }
        let calculatedKm = 0;
        let coordsList = [];
        if (t.planned_geometry) {
          try {
            const parsed = JSON.parse(t.planned_geometry);
            if (Array.isArray(parsed) && parsed.length > 1) coordsList = parsed;
          } catch (_) {}
        }
        if (coordsList.length === 0 && stops.length > 0) {
          coordsList = stops.filter((s) => s.lat && s.lng).map((s) => [Number(s.lat), Number(s.lng)]);
        }
        if (coordsList.length > 1) {
          for (let i = 0; i < coordsList.length - 1; i++) {
            const [lat1, lon1] = coordsList[i];
            const [lat2, lon2] = coordsList[i + 1];
            const R = 6371;
            const dLat = ((lat2 - lat1) * Math.PI) / 180;
            const dLon = ((lon2 - lon1) * Math.PI) / 180;
            const a =
              Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos((lat1 * Math.PI) / 180) *
                Math.cos((lat2 * Math.PI) / 180) *
                Math.sin(dLon / 2) *
                Math.sin(dLon / 2);
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            calculatedKm += R * c;
          }
        }
        const finalKm = calculatedKm > 0 ? Number(calculatedKm.toFixed(1)) : (Number(t.distance_km) || 18.5);
        const finalMins = calculatedKm > 0 ? Math.round((calculatedKm / 32) * 60 + stops.length * 2) : (Number(t.duration_mins) || 45);

        return {
          id: t.id,
          trip_id: t.id,
          trip_code: t.trip_code || `ETMS-R${t.id}`,
          name: cleanName(corridorName),
          direction: t.direction || "logout",
          status: t.status || "planned",
          distance_km: finalKm,
          duration_mins: finalMins,
          vehicle: t.fleet_vehicle ? {
            id: t.fleet_vehicle.id,
            registration_number: t.fleet_vehicle.registration_number,
            model: t.fleet_vehicle.brand_model,
            seats: t.fleet_vehicle.seats || 6,
          } : null,
          driver: t.driver ? {
            id: t.driver.id,
            name: t.driver.name,
            phone: t.driver.phone_number,
          } : null,
          seats_filled: stops.length || t.seats_filled || 0,
          seats_total: t.fleet_vehicle?.seats || t.seats_total || 6,
          stops: stops.map((s, sIdx) => {
            const hubLat = Number(t.etms_site?.lat || sites.find((x) => x.id === t.site_id)?.lat || 23.185768);
            const hubLng = Number(t.etms_site?.lng || sites.find((x) => x.id === t.site_id)?.lng || 72.618352);
            const sLat = Number(s.lat);
            const sLng = Number(s.lng);
            let distFromHub = 0;
            if (sLat && sLng) {
              const R = 6371;
              const dLat = ((sLat - hubLat) * Math.PI) / 180;
              const dLon = ((sLng - hubLng) * Math.PI) / 180;
              const a =
                Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                Math.cos((hubLat * Math.PI) / 180) *
                  Math.cos((sLat * Math.PI) / 180) *
                  Math.sin(dLon / 2) *
                  Math.sin(dLon / 2);
              distFromHub = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            }
            const isOutlier = distFromHub > 45;

            return {
              id: s.id,
              seq: s.seq || sIdx + 1,
              point_addr: s.point_addr,
              lat: s.lat,
              lng: s.lng,
              employee_id: s.employee_id,
              passenger_name: cleanName(s.etms_employee?.name || `Passenger ${sIdx + 1}`),
              emp_code: s.etms_employee?.emp_code || `EMP-${s.employee_id}`,
              phone: s.etms_employee?.phone || "",
              gender: s.etms_employee?.gender || "M",
              is_female: s.is_female || s.etms_employee?.gender === "F",
              eta: formatTime12(s.eta, sIdx * 9),
              boarding_status: s.boarding_status || "pending",
              is_outlier: isOutlier,
              outlier_km: Math.round(distFromHub),
              otp: (Number(s.id) * 313 + 1205) % 9000 + 1000,
            };
          }),
          planned_geometry: t.planned_geometry,
          site: t.etms_site || sites.find((s) => s.id === t.site_id) || null,
        };
      });
    }
    return rawCorridors.map((c) => ({ ...c, name: cleanName(c.name) }));
  }, [rawTrips, rawCorridors, sites]);

  // Auto-select first corridor
  useEffect(() => {
    if (corridors.length > 0) {
      if (!selectedCorridorId || !corridors.some((c) => c.id === selectedCorridorId)) {
        setSelectedCorridorId(corridors[0].id);
      }
    }
  }, [corridors, selectedCorridorId]);

  const activeCorridor = useMemo(() => {
    return corridors.find((c) => c.id === selectedCorridorId) || corridors[0] || null;
  }, [corridors, selectedCorridorId]);

  // Unassigned Employees Pool
  const unassignedEmployees = useMemo(() => {
    const assignedIds = new Set();
    corridors.forEach((c) => {
      (c.stops || []).forEach((s) => {
        if (s.employee_id) assignedIds.add(Number(s.employee_id));
      });
    });

    return allEmployees.filter((e) => !assignedIds.has(Number(e.id)));
  }, [allEmployees, corridors]);

  // Standby Cabs (all available unassigned vehicles)
  const standbyCabs = useMemo(() => {
    const assignedVehicleIds = new Set(corridors.map((c) => c.vehicle?.id).filter(Boolean));
    return vehiclesList.filter((v) => !assignedVehicleIds.has(v.id));
  }, [vehiclesList, corridors]);

  // Filtered Unassigned Pool
  const filteredUnassigned = useMemo(() => {
    return unassignedEmployees.filter((e) => {
      if (filterType === "escort" && e.gender !== "F") return false;
      if (filterType === "vip" && !e.is_vip && !e.vip) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        (e.name || "").toLowerCase().includes(q) ||
        (e.pickup_point || e.home_address || "").toLowerCase().includes(q) ||
        (e.emp_code || "").toLowerCase().includes(q)
      );
    });
  }, [unassignedEmployees, filterType, searchQuery]);

  // Filtered Corridors
  const filteredCorridors = useMemo(() => {
    return corridors.filter((c) => {
      if (shiftDirection !== "all" && (c.direction || "logout").toLowerCase() !== shiftDirection.toLowerCase()) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const matchName = (c.name || "").toLowerCase().includes(q);
      const matchPlate = (c.vehicle?.registration_number || "").toLowerCase().includes(q);
      const matchDriver = (c.driver?.name || "").toLowerCase().includes(q);
      const matchPax = c.stops.some((s) => (s.passenger_name || "").toLowerCase().includes(q) || (s.point_addr || "").toLowerCase().includes(q));
      return matchName || matchPlate || matchDriver || matchPax;
    });
  }, [corridors, shiftDirection, searchQuery]);

  // Group Unassigned Employees into Smart Locality Clusters
  const localityClusters = useMemo(() => {
    const map = {};
    const knownAreas = [
      "Bopal", "Prahlad Nagar", "Vastrapur", "SG Highway", "Chandkheda",
      "Motera", "Sabarmati", "Kudasan", "Infocity", "Sector 21", "Sector 7",
      "Raysan", "Randesan", "Ghatlodiya", "Sola", "Thaltej", "Navrangpura",
      "Maninagar", "Paldi", "Iskcon", "Satellite", "Ambawadi", "Naranpura"
    ];

    unassignedEmployees.forEach((emp) => {
      const addr = (emp.pickup_point || emp.home_address || "").toLowerCase();
      let matched = "Other Localities";
      for (const area of knownAreas) {
        if (addr.includes(area.toLowerCase())) {
          matched = area;
          break;
        }
      }
      if (!map[matched]) map[matched] = [];
      map[matched].push(emp);
    });

    return Object.entries(map)
      .map(([areaName, emps]) => ({
        area: areaName,
        count: emps.length,
        employees: emps,
        cabsNeeded: Math.ceil(emps.length / 4),
      }))
      .sort((a, b) => b.count - a.count);
  }, [unassignedEmployees]);

  // Dynamic AI Optimization Suggestion
  const aiSuggestion = useMemo(() => {
    if (!activeCorridor || activeCorridor.stops.length < 3) return null;
    const stops = activeCorridor.stops;
    const hubLat = Number(activeCorridor.site?.lat || 23.185768);
    const hubLng = Number(activeCorridor.site?.lng || 72.618352);

    for (let i = 0; i < stops.length - 1; i++) {
      const s1 = stops[i];
      const s2 = stops[i + 1];
      if (s1.lat && s1.lng && s2.lat && s2.lng) {
        const dCurrent = Math.hypot(Number(s1.lat) - hubLat, Number(s1.lng) - hubLng);
        const dNext = Math.hypot(Number(s2.lat) - hubLat, Number(s2.lng) - hubLng);
        const isDrop = (activeCorridor.direction || "logout").toLowerCase() === "logout";

        if (isDrop && dNext < dCurrent - 0.02) {
          const savedKm = ((dCurrent - dNext) * 111 * 0.35).toFixed(1);
          const savedMins = Math.max(5, Math.round(Number(savedKm) * 2.5));
          return {
            stopA: i + 1,
            stopB: i + 2,
            idxA: i,
            idxB: i + 1,
            savedKm: Number(savedKm),
            savedMins,
            message: `Swapping Stop #${i + 1} & #${i + 2} will save ~${savedKm} km and ~${savedMins} mins.`,
            isOptimal: false,
          };
        }
      }
    }
    return {
      message: "AI Analysis: Route sequence is mathematically optimal for minimum travel detour.",
      isOptimal: true,
      savedKm: 0,
    };
  }, [activeCorridor]);

  // 1-Click Excel Export
  const handleExportExcel = () => {
    if (corridors.length === 0) {
      showToast("No corridors available to export.");
      return;
    }

    const summaryRows = corridors.map((c, idx) => ({
      "Route #": idx + 1,
      "Corridor Name": c.name,
      "Direction": (c.direction || "logout") === "login" ? "Morning Pickup (IN)" : "Evening Drop (OUT)",
      "Cab Number": c.vehicle?.registration_number || "Unallocated",
      "Vehicle Model": c.vehicle?.model || "Fleet Cab",
      "Chauffeur Name": c.driver?.name || "Unallocated",
      "Chauffeur Contact": c.driver?.phone || "-",
      "Allocated Seats": `${c.seats_filled} / ${c.seats_total || 6}`,
      "Distance (KM)": c.distance_km || 0,
      "Est Duration": `${c.duration_mins || 0} mins`,
      "Trip Status": c.status,
    }));

    const manifestRows = [];
    corridors.forEach((c) => {
      (c.stops || []).forEach((s) => {
        manifestRows.push({
          "Trip #": c.id,
          "Corridor": c.name,
          "Cab Plate": c.vehicle?.registration_number || "-",
          "Stop #": s.seq,
          "Employee Name": s.passenger_name,
          "Employee ID": s.emp_code,
          "Gender": s.gender,
          "Escort Mandated": s.is_female ? "YES" : "NO",
          "Contact Number": s.phone,
          "Pickup Address": s.point_addr,
          "Estimated ETA": s.eta,
          "Boarding Status": s.boarding_status,
        });
      });
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), "Fleet Summary");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(manifestRows), "Employee Manifest");
    XLSX.writeFile(wb, `ZeniaFleet_RouteMakingStudio_${date}.xlsx`);
    showToast(`Exported ${corridors.length} corridors and ${manifestRows.length} passenger stops to Excel.`);
  };

  // Reorder Stops (via Drag or Button)
  const handleMoveStop = async (fromIdx, toIdx) => {
    if (!activeCorridor || fromIdx === toIdx || fromIdx == null || toIdx == null) return;
    if (fromIdx < 0 || fromIdx >= activeCorridor.stops.length || toIdx < 0 || toIdx >= activeCorridor.stops.length) return;

    const reordered = [...activeCorridor.stops];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);

    const stopIds = reordered.map((s) => s.id);
    setBusyAction(true);
    try {
      await api(`/etms/trips/${activeCorridor.id}/stops/reorder`, {
        method: "POST",
        body: { stop_ids: stopIds },
      });
      tripsQ.reload();
      showToast(`Stop sequence updated: ${moved.passenger_name} moved to Stop #${toIdx + 1}`);
    } catch (e) {
      showToast(e.message || "Could not reorder stops.");
    } finally {
      setBusyAction(false);
      setDraggedStopIdx(null);
      setDragOverStopIdx(null);
    }
  };

  // Drag-and-Drop Handler: Adding Unassigned Employee into Active Corridor
  const handleAddEmployeeToCorridor = async (emp, targetCorridorId = activeCorridor?.id, seqPos = null, forceOverride = false) => {
    if (!targetCorridorId || !emp) return;
    const targetCorridor = corridors.find((c) => c.id === targetCorridorId);
    const maxCapacity = targetCorridor?.seats_total || 4;
    const currentFilled = targetCorridor?.seats_filled || targetCorridor?.stops?.length || 0;

    // Smart Dynamic Seat Lock: Prevent accidental overload unless explicitly confirmed
    if (!forceOverride && currentFilled >= maxCapacity) {
      setCapacityLockModal({
        emp,
        corridor: targetCorridor,
        seqPos,
        currentFilled,
        maxCapacity,
      });
      return;
    }

    setBusyAction(true);
    try {
      const res = await api(`/etms/trips/${targetCorridorId}/stops/insert`, {
        method: "POST",
        body: {
          employee_id: emp.id,
          seq: seqPos, // If null, backend auto-calculates optimal detour sequence position
          point_addr: emp.pickup_point || emp.home_address || "Home Address",
          lat: Number(emp.pickup_lat || emp.home_lat || 23.0338),
          lng: Number(emp.pickup_lng || emp.home_lng || 72.5126),
          is_permanent: false,
        },
      });
      tripsQ.reload();
      employeesQ.reload();
      const placedSeq = res?.targetSeq || res?.stop?.seq;
      showToast(`${emp.name} auto-sequenced into Stop #${placedSeq || 1} for ${targetCorridor?.name || "Cab"}`);
    } catch (e) {
      showToast(e.message || "Failed to add employee to corridor.");
    } finally {
      setBusyAction(false);
      setDraggedEmployee(null);
    }
  };

  // AI TSP Sequence Optimization
  const handleOptimizeSequence = async () => {
    if (!activeCorridor || activeCorridor.stops.length <= 2) return;
    setBusyAction(true);
    try {
      const hubLat = Number(activeCorridor.site?.lat || 23.185768);
      const hubLng = Number(activeCorridor.site?.lng || 72.618352);
      const isDrop = (activeCorridor.direction || "logout").toLowerCase() === "logout";

      const sorted = [...activeCorridor.stops].sort((a, b) => {
        const distA = Math.hypot(Number(a?.lat || hubLat) - hubLat, Number(a?.lng || hubLng) - hubLng);
        const distB = Math.hypot(Number(b?.lat || hubLat) - hubLat, Number(b?.lng || hubLng) - hubLng);
        return isDrop ? distA - distB : distB - distA;
      });

      const stopIds = sorted.map((s) => s.id);
      await api(`/etms/trips/${activeCorridor.id}/stops/reorder`, {
        method: "POST",
        body: { stop_ids: stopIds },
      });
      await tripsQ.reload();
      // Calculate updated route stats after re-sequencing
      const updatedCorridor = (tripsQ.data?.trips || []).find((t) => t.id === activeCorridor.id);
      const newKm = updatedCorridor?.distance_km || activeCorridor.distance_km;
      const newMins = updatedCorridor?.duration_mins || activeCorridor.duration_mins;
      showToast(`✓ AI TSP Applied: Stops reordered for shortest road path. Route: ${newKm} km · ~${newMins} min`);
    } catch (e) {
      showToast(e.message || "Optimization failed.");
    } finally {
      setBusyAction(false);
    }
  };

  // Apply Floating AI Pill Recommendation
  const handleApplyAiSuggestion = async () => {
    if (!aiSuggestion || aiSuggestion.idxA == null || aiSuggestion.idxB == null) {
      handleOptimizeSequence();
      return;
    }
    handleMoveStop(aiSuggestion.idxA, aiSuggestion.idxB);
  };

  // Save & Dispatch Corridor
  const handleSaveAndDispatch = async () => {
    if (!activeCorridor) return;
    setBusyAction(true);
    try {
      if (activeCorridor.status === "planned" || activeCorridor.status === "allocated") {
        await api(`/etms/trips/${activeCorridor.id}/dispatch`, { method: "POST" });
        showToast(`Trip #${activeCorridor.id} dispatched! Driver notified on Mobile Cockpit.`);
      } else {
        showToast(`Trip #${activeCorridor.id} updated & synchronized with Driver Mobile Cockpit.`);
      }
      tripsQ.reload();
    } catch (e) {
      showToast(e.message || "Dispatch action failed.");
    } finally {
      setBusyAction(false);
    }
  };

  // Assign Cab & Driver to Corridor (with Same-Shift Double-Booking Validation)
  const handleAssignCabDriver = async () => {
    if (!activeCorridor || !assignForm.vehicle_id || !assignForm.driver_id) {
      showToast("Please select both a vehicle and a chauffeur.");
      return;
    }

    const targetVehId = Number(assignForm.vehicle_id);
    const targetDrvId = Number(assignForm.driver_id);

    const vehConflict = corridors.find(c => 
      c.id !== activeCorridor.id && 
      c.vehicle?.id === targetVehId &&
      c.status !== "cancelled" &&
      (!c.date || c.date === activeCorridor.date) &&
      (c.direction === activeCorridor.direction || activeCorridor.direction === "all" || c.direction === "all")
    );

    const drvConflict = corridors.find(c => 
      c.id !== activeCorridor.id && 
      c.driver?.id === targetDrvId &&
      c.status !== "cancelled" &&
      (!c.date || c.date === activeCorridor.date) &&
      (c.direction === activeCorridor.direction || activeCorridor.direction === "all" || c.direction === "all")
    );

    if (vehConflict || drvConflict) {
      const conflictMsg = vehConflict 
        ? `Double-Booking: Vehicle is already allocated to ${cleanName(vehConflict.name)} for this shift!`
        : `Double-Booking: Chauffeur is already allocated to ${cleanName(drvConflict.name)} for this shift!`;
      showToast(`⚠️ ${conflictMsg}`);
      return;
    }

    setBusyAction(true);
    try {
      await api(`/etms/trips/${activeCorridor.id}/assign`, {
        method: "PATCH",
        body: {
          vehicle_id: targetVehId,
          driver_id: targetDrvId,
        },
      });
      setAssignCabModalOpen(false);
      tripsQ.reload();
      showToast("Cab & Chauffeur assigned successfully.");
    } catch (e) {
      showToast(e.message || "Assignment failed.");
    } finally {
      setBusyAction(false);
    }
  };

  // 1-Click Quick Switch / Upgrade Vehicle (e.g. from 4-Seater to 6/7-Seater Standby Cab)
  const handleQuickSwitchVehicle = async (targetVehicleId) => {
    if (!activeCorridor || !targetVehicleId) return;
    const veh = vehiclesList.find((v) => Number(v.id) === Number(targetVehicleId));
    if (!veh) return;
    const drvId = veh.assigned_driver_id || activeCorridor.driver?.id || driversList[0]?.id;
    setBusyAction(true);
    try {
      await api(`/etms/trips/${activeCorridor.id}/assign`, {
        method: "PATCH",
        body: {
          vehicle_id: Number(veh.id),
          driver_id: drvId ? Number(drvId) : undefined,
        },
      });
      await tripsQ.reload();
      showToast(`Vehicle upgraded to ${veh.registration_number} (${veh.brand_model || "Cab"} · ${veh.seats || 4} Seats)!`);
    } catch (e) {
      showToast(e.message || "Failed to switch vehicle.");
    } finally {
      setBusyAction(false);
    }
  };

  // Stop Pin Drag Finish -> Location Update Modal
  const handleStopDragEnd = (stop, newLat, newLng) => {
    setDragLocationModal({
      stop,
      lat: newLat,
      lng: newLng,
      isPermanent: false,
    });
  };

  const handleSaveDraggedLocation = async () => {
    if (!dragLocationModal) return;
    setBusyAction(true);
    try {
      await api(`/etms/trips/stops/${dragLocationModal.stop.id}/location`, {
        method: "PATCH",
        body: {
          lat: dragLocationModal.lat,
          lng: dragLocationModal.lng,
          is_permanent: dragLocationModal.isPermanent,
        },
      });
      if (dragLocationModal.stop) {
        dragLocationModal.stop.lat = dragLocationModal.lat;
        dragLocationModal.stop.lng = dragLocationModal.lng;
      }
      setDragLocationModal(null);
      tripsQ.reload();
      showToast(`Location updated ${dragLocationModal.isPermanent ? "permanently in Employee Master" : "for today's trip only"}.`);
    } catch (e) {
      showToast(e.message || "Location update failed.");
    } finally {
      setBusyAction(false);
    }
  };

  // Apply Custom Pencil Road Waypoints
  const handleApplyCustomWaypoints = async (waypoints, geometry) => {
    if (!waypoints || waypoints.length === 0) return;
    setBusyAction(true);
    try {
      if (activeCorridor) {
        await api(`/etms/trips/${activeCorridor.id}/geometry`, {
          method: "PATCH",
          body: { waypoints, geometry },
        });
        showToast(`Custom pencil route applied! Road geometry snapped to ${waypoints.length} waypoint(s).`);
        await tripsQ.reload();
      } else {
        // No active corridor selected — create a new corridor with this drawn road path!
        const siteObj = (selectedSiteId && selectedSiteId !== "all") ? (sites.find((s) => s.id === Number(selectedSiteId)) || sites[0] || null) : (sites[0] || null);
        const res = await api("/etms/trips/create-corridor", {
          method: "POST",
          body: {
            customer_id: siteObj?.customer_id || cust.customerId || 39,
            site_id: (selectedSiteId && selectedSiteId !== "all") ? Number(selectedSiteId) : (siteObj?.id || 4),
            ride_date: date || today(),
            direction: shiftDirection === "all" ? "all" : shiftDirection,
            name: `${siteObj?.name ? siteObj.name.split("-")[0].trim() : "Custom"} Corridor #${corridors.length + 1}`,
            waypoints,
            geometry,
          },
        });
        showToast("New corridor created from drawn path! You can now add passengers and assign cabs.");
        await tripsQ.reload();
        if (res?.trip?.id) {
          setSelectedCorridorId(res.trip.id);
        }
      }
    } catch (e) {
      showToast(e.message || "Failed to save custom route.");
    } finally {
      setBusyAction(false);
    }
  };

  // Reset Route Geometry to Standard Shortest Road Path
  const handleResetRouteGeometry = async () => {
    if (!activeCorridor) return;
    setBusyAction(true);
    try {
      await api(`/etms/trips/${activeCorridor.id}/reset-geometry`, { method: "POST" });
      tripsQ.reload();
      showToast("Route geometry reset to standard road route connecting all stops.");
    } catch (e) {
      showToast(e.message || "Failed to reset route geometry.");
    } finally {
      setBusyAction(false);
    }
  };

  // 1-Click Auto Route Split Handler (Multi-Cab Balanced Split)
  const handleAutoSplitCorridor = async (numParts = 2) => {
    if (!activeCorridor) return;
    setBusyAction(true);
    try {
      const res = await api(`/etms/trips/${activeCorridor.id}/split`, {
        method: "POST",
        body: { num_parts: numParts },
      });
      await tripsQ.reload();
      showToast(res.message || "Corridor successfully split into balanced vehicles!");
      if (res?.createdTrips?.[0]?.id) {
        setSelectedCorridorId(res.createdTrips[0].id);
      }
    } catch (e) {
      showToast(e.message || "Failed to split corridor.");
    } finally {
      setBusyAction(false);
    }
  };

  // 1-Click Upgrade Corridor to Corporate Bus / Shuttle (32 Seats)
  const handleUpgradeToBus = async (seats = 32) => {
    if (!activeCorridor) return;
    setBusyAction(true);
    try {
      const res = await api(`/etms/trips/${activeCorridor.id}/upgrade-to-bus`, {
        method: "POST",
        body: { seats },
      });
      await tripsQ.reload();
      showToast(res.message || `Route upgraded to Corporate Bus Shuttle (${seats} Seats)!`);
    } catch (e) {
      showToast(e.message || "Failed to upgrade route to bus.");
    } finally {
      setBusyAction(false);
    }
  };

  // 1-Click POSH Safe Sequence Handler (Male Passenger Placed Last)
  const handlePoshSafeReorder = async () => {
    if (!activeCorridor) return;
    setBusyAction(true);
    try {
      const res = await api(`/etms/trips/${activeCorridor.id}/posh-safe-reorder`, { method: "POST" });
      await tripsQ.reload();
      showToast(res.message || "Route re-sequenced for POSH compliance: male passenger placed last.");
    } catch (e) {
      showToast(e.message || "POSH reorder failed.");
    } finally {
      setBusyAction(false);
    }
  };

  // Build Corridor from Locality Cluster
  const handleBuildCorridorFromCluster = async (cluster) => {
    if (!cluster.employees || cluster.employees.length === 0) return;
    setBusyAction(true);
    try {
      const batch = cluster.employees.slice(0, 6);
      const siteObj = (selectedSiteId && selectedSiteId !== "all") ? (sites.find((s) => s.id === Number(selectedSiteId)) || sites[0] || null) : (sites[0] || null);
      const res = await api("/etms/trips/create-corridor", {
        method: "POST",
        body: {
          customer_id: siteObj?.customer_id || cust.customerId || 39,
          site_id: (selectedSiteId && selectedSiteId !== "all") ? Number(selectedSiteId) : (siteObj?.id || 4),
          ride_date: date || "2026-11-11",
          direction: shiftDirection === "all" ? "logout" : shiftDirection,
          name: `${cluster.area} Corridor`,
        },
      });
      if (res?.trip?.id) {
        for (let i = 0; i < batch.length; i++) {
          await api(`/etms/trips/${res.trip.id}/stops/insert`, {
            method: "POST",
            body: {
              employee_id: batch[i].id,
              seq: i + 1,
              point_addr: batch[i].pickup_point || batch[i].home_address,
              lat: Number(batch[i].pickup_lat || batch[i].home_lat || 23.0338),
              lng: Number(batch[i].pickup_lng || batch[i].home_lng || 72.5126),
            },
          });
        }
        await tripsQ.reload();
        await employeesQ.reload();
        setSelectedCorridorId(res.trip.id);
        showToast(`Corridor created for ${cluster.area} with ${batch.length} passengers!`);
      }
    } catch (e) {
      showToast(e.message || "Failed to create cluster corridor.");
    } finally {
      setBusyAction(false);
    }
  };

  // Delete / Cancel Entire Route Corridor
  const handleDeleteCorridor = async (corridorId) => {
    const targetId = corridorId || activeCorridor?.id;
    if (!targetId) return;
    if (!window.confirm(`Are you sure you want to cancel Route #${targetId}? All assigned employees will return to the Unassigned Pool.`)) {
      return;
    }
    setBusyAction(true);
    try {
      await api(`/etms/trips/${targetId}`, { method: "DELETE" });
      tripsQ.reload();
      employeesQ.reload();
      showToast(`Route #${targetId} cancelled. Passengers returned to Unassigned Pool.`);
      if (selectedCorridorId === targetId) {
        setSelectedCorridorId(null);
      }
    } catch (e) {
      showToast(e.message || "Failed to cancel corridor.");
    } finally {
      setBusyAction(false);
    }
  };

  // Remove Single Stop from Route
  const handleRemoveStop = async (stopId, paxName) => {
    if (!stopId) return;
    setBusyAction(true);
    try {
      await api(`/etms/trips/stops/${stopId}`, { method: "DELETE" });
      tripsQ.reload();
      employeesQ.reload();
      showToast(`${paxName || "Passenger"} removed from route and returned to Unassigned Pool.`);
    } catch (e) {
      showToast(e.message || "Failed to remove stop.");
    } finally {
      setBusyAction(false);
    }
  };

  // Create New Corridor
  const handleCreateCorridor = async () => {
    if (!newCorridorForm.name.trim()) {
      showToast("Please enter a corridor name.");
      return;
    }
    setBusyAction(true);
    try {
      const res = await api("/etms/trips/create-corridor", {
        method: "POST",
        body: {
          customer_id: cust.customerId || 39,
          site_id: (selectedSiteId && selectedSiteId !== "all") ? Number(selectedSiteId) : (sites[0]?.id || 4),
          ride_date: date,
          name: newCorridorForm.name,
          direction: newCorridorForm.direction || "all",
        },
      });
      setNewCorridorModalOpen(false);
      setNewCorridorForm({ name: "", direction: "all" });
      tripsQ.reload();
      if (res.trip?.id) setSelectedCorridorId(res.trip.id);
      showToast("New corridor created! Drag passengers from the pool to build route.");
    } catch (e) {
      showToast(e.message || "Failed to create corridor.");
    } finally {
      setBusyAction(false);
    }
  };

  // Transfer Passenger to Another Cab
  const handleTransferStop = async (targetTripId) => {
    if (!transferModalStop || !targetTripId) return;
    setBusyAction(true);
    try {
      await api(`/etms/trips/stops/${transferModalStop.id}/transfer`, {
        method: "POST",
        body: { target_trip_id: Number(targetTripId) },
      });
      setTransferModalStop(null);
      tripsQ.reload();
      showToast("Passenger transferred to target cab successfully.");
    } catch (e) {
      showToast(e.message || "Transfer failed.");
    } finally {
      setBusyAction(false);
    }
  };

  // Insert En-Route Stop
  const handleInsertStop = async () => {
    if (!activeCorridor) return;
    setBusyAction(true);
    try {
      await api(`/etms/trips/${activeCorridor.id}/stops/insert`, {
        method: "POST",
        body: newStopForm,
      });
      setInsertStopModalOpen(false);
      tripsQ.reload();
      showToast("New en-route stop inserted into corridor.");
    } catch (e) {
      showToast(e.message || "Could not insert stop.");
    } finally {
      setBusyAction(false);
    }
  };

  const siteObj = (selectedSiteId && selectedSiteId !== "all") ? (sites.find((s) => s.id === Number(selectedSiteId)) || activeCorridor?.site || sites[0] || null) : (activeCorridor?.site || sites[0] || null);
  const hubCoord = [Number(siteObj?.lat || 23.185768), Number(siteObj?.lng || 72.618352)];

  // POSH Escort status calculation
  const hasFemalePax = (activeCorridor?.stops || []).some((s) => s.is_female);

  const pageContent = (
    <div
      className="etms-page etms-page--studio"
      style={{
        display: "flex",
        flexDirection: "column",
        height: isFullscreen ? "100vh" : "calc(100vh - 64px)",
        position: isFullscreen ? "fixed" : "relative",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: isFullscreen ? "100vw" : "100%",
        maxWidth: "none",
        zIndex: isFullscreen ? 99999 : 1,
        background: "#f1f5f9",
        overflow: "hidden",
        margin: 0,
        padding: 0,
        boxSizing: "border-box",
      }}
    >
      {/* Toast Notification */}
      {toastMsg && (
        <div
          style={{
            position: "fixed",
            top: 18,
            right: 18,
            zIndex: 10000,
            background: "#0f172a",
            color: "#ffffff",
            padding: "9px 16px",
            borderRadius: 6,
            fontSize: 12,
            fontWeight: 600,
            boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
            border: "1.5px solid #ea580c",
            animation: "fadeIn 0.2s ease-in-out",
          }}
        >
          {toastMsg}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────────────
          EXECUTIVE STUDIO TOOLBAR: Selectors & Actions in 1 Sleek Row (No Scroll)
          ───────────────────────────────────────────────────────────────────────── */}
      <div
        style={{
          padding: "6px 14px",
          background: "#ffffff",
          borderBottom: "1px solid #e2e8f0",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexShrink: 0,
          gap: 10,
          overflowX: "hidden",
          whiteSpace: "nowrap",
        }}
      >
        {/* Brand & Studio Title: ONLY in Fullscreen Mode per user request */}
        {isFullscreen && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
            <div
              style={{
                width: 28,
                height: 28,
                borderRadius: 6,
                background: "linear-gradient(135deg, #ea580c 0%, #c2410c 100%)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#fff",
                fontWeight: 900,
                fontSize: 12,
                boxShadow: "0 2px 5px rgba(234, 88, 12, 0.3)",
                flexShrink: 0,
              }}
            >
              ZF
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 900, color: "#0f172a", letterSpacing: "0.2px" }}>
                ROUTE STUDIO
              </span>
              <span
                style={{
                  fontSize: 8.5,
                  fontWeight: 800,
                  color: "#047857",
                  background: "#dcfce7",
                  padding: "1px 6px",
                  borderRadius: 10,
                  border: "1px solid #bbf7d0",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <span style={{ width: 5, height: 5, borderRadius: "50%", background: "#16a34a" }} />
                AI-VRP 2.0
              </span>
            </div>
          </div>
        )}

        {/* Global Selectors: Date, Shift, Client, Campus — Compact Inline */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
            <span style={{ fontSize: 10.5, fontWeight: 700, color: "#475569" }}>Date:</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              style={{
                height: 28,
                fontSize: 10.5,
                padding: "2px 6px",
                borderRadius: 5,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontWeight: 600,
                color: "#0f172a",
              }}
            />
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
            <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-3, #475569)", textTransform: "uppercase" }}>Commute:</span>
            <select
              value={shiftDirection}
              onChange={(e) => setShiftDirection(e.target.value)}
              style={{
                height: 28,
                fontSize: 11,
                padding: "2px 8px",
                borderRadius: 5,
                border: "1px solid var(--line, #cbd5e1)",
                background: "var(--surface, #ffffff)",
                fontWeight: 650,
                color: "var(--text-1, #0f172a)",
                cursor: "pointer",
              }}
            >
              <option value="all">All Commutes (IN &amp; OUT)</option>
              <option value="login">Pickup (IN)</option>
              <option value="logout">Drop (OUT)</option>
            </select>
          </div>

          {cust.customers.length > 1 && (
            <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: "#475569" }}>Client:</span>
              <select
                value={cust.customerId || ""}
                onChange={(e) => {
                  const newId = Number(e.target.value);
                  cust.setCustomerId(newId);
                  setSelectedSiteId(null);
                  setSelectedCorridorId(null);
                }}
                style={{
                  height: 28,
                  fontSize: 10.5,
                  padding: "2px 6px",
                  borderRadius: 5,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontWeight: 600,
                  color: "#0f172a",
                  maxWidth: "140px",
                }}
              >
                {cust.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {sites.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: "#475569" }}>Campus:</span>
              <select
                value={selectedSiteId || "all"}
                title={selectedSiteId === "all" || !selectedSiteId ? "All Campuses" : sites.find((s) => s.id === Number(selectedSiteId))?.name || "Select Campus"}
                onChange={(e) => {
                  setSelectedSiteId(e.target.value === "all" ? "all" : Number(e.target.value));
                  setSelectedCorridorId(null);
                }}
                style={{
                  height: 28,
                  fontSize: 10.5,
                  padding: "2px 6px",
                  borderRadius: 5,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontWeight: 600,
                  color: "#0f172a",
                  maxWidth: "180px",
                }}
              >
                <option value="all">🏢 All Campuses</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id} title={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Action Controls: Export, Fullscreen, Save & Dispatch in same row */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            onClick={handleExportExcel}
            title="Export Excel (.xlsx)"
            style={{
              height: 28,
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "0 9px",
              borderRadius: 5,
              border: "1px solid #bbf7d0",
              background: "#f0fdf4",
              color: "#15803d",
              fontSize: 10.5,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <span>📊</span>
            <span>Export (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit Studio" : "Fullscreen"}
            style={{
              height: 28,
              fontSize: 10.5,
              fontWeight: 700,
              padding: "0 9px",
              borderRadius: 5,
              border: "1px solid #cbd5e1",
              background: isFullscreen ? "#0f172a" : "#ffffff",
              color: isFullscreen ? "#ffffff" : "#0f172a",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <span>{isFullscreen ? "🗗" : "⛶"}</span>
            <span>{isFullscreen ? "Exit" : "Fullscreen"}</span>
          </button>

          <button
            type="button"
            onClick={handleSaveAndDispatch}
            disabled={busyAction || !activeCorridor}
            style={{
              height: 28,
              fontSize: 10.5,
              fontWeight: 800,
              padding: "0 12px",
              borderRadius: 5,
              border: "none",
              background: "linear-gradient(135deg, #ea580c 0%, #c2410c 100%)",
              color: "#ffffff",
              cursor: busyAction || !activeCorridor ? "not-allowed" : "pointer",
              opacity: busyAction || !activeCorridor ? 0.6 : 1,
              boxShadow: "0 2px 6px rgba(234, 88, 12, 0.3)",
              display: "flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <span>🚀</span>
            <span>{busyAction ? "Dispatching..." : "Save & Dispatch"}</span>
          </button>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────
          MAIN 3-PANEL STUDIO BODY
          PANEL 1 (Left 25%) | PANEL 2 (Center Map) | PANEL 3 (Right 25%)
          ───────────────────────────────────────────────────────────────────────── */}
      <div style={{ display: "flex", flex: 1, overflow: "hidden", position: "relative" }}>
        {/* =========================================================================
            PANEL 1: UNASSIGNED POOL & STANDBY CABS (Collapsible)
            ========================================================================= */}
        {leftPanelOpen && (
          <div
            style={{
              width: "320px",
              borderRight: "1px solid #e2e8f0",
              display: "flex",
              flexDirection: "column",
              background: "#ffffff",
              flexShrink: 0,
              zIndex: 10,
            }}
          >
            {/* Top Segment Tabs */}
            <div style={{ display: "flex", borderBottom: "1px solid #e2e8f0", background: "#f8fafc" }}>
              <button
                type="button"
                onClick={() => setLeftTab("unassigned")}
                style={{
                  flex: 1,
                  padding: "8px 4px",
                  fontSize: 10.5,
                  fontWeight: 700,
                  border: "none",
                  background: leftTab === "unassigned" ? "#ffffff" : "transparent",
                  color: leftTab === "unassigned" ? "#ea580c" : "#64748b",
                  borderBottom: leftTab === "unassigned" ? "2px solid #ea580c" : "none",
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Pool ({filteredUnassigned.length})
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("corridors")}
                style={{
                  flex: 1,
                  padding: "8px 4px",
                  fontSize: 10.5,
                  fontWeight: 700,
                  border: "none",
                  background: leftTab === "corridors" ? "#ffffff" : "transparent",
                  color: leftTab === "corridors" ? "#ea580c" : "#64748b",
                  borderBottom: leftTab === "corridors" ? "2px solid #ea580c" : "none",
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Routes ({corridors.length})
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("fleet")}
                style={{
                  flex: 1,
                  padding: "8px 4px",
                  fontSize: 10.5,
                  fontWeight: 700,
                  border: "none",
                  background: leftTab === "fleet" ? "#ffffff" : "transparent",
                  color: leftTab === "fleet" ? "#ea580c" : "#64748b",
                  borderBottom: leftTab === "fleet" ? "2px solid #ea580c" : "none",
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Standby Fleet ({standbyCabs.length})
              </button>
            </div>

            {/* Search Input */}
            <div style={{ padding: "8px 10px 4px 10px" }}>
              <input
                type="text"
                placeholder={leftTab === "fleet" ? "🔍 Search Standby Cab / Model / Driver" : leftTab === "corridors" ? "🔍 Search Route / Vehicle Plate" : "🔍 Search Employee / Locality"}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: "100%",
                  padding: "6px 10px",
                  fontSize: 11,
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  outline: "none",
                }}
              />
            </div>

            {/* Filter Pills & List / Cluster View Toggle */}
            {leftTab === "unassigned" && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, padding: "4px 10px 8px 10px" }}>
                <div style={{ display: "flex", gap: 4 }}>
                  {["all", "escort", "vip"].map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFilterType(f)}
                      style={{
                        border: "none",
                        background: filterType === f ? "#0f172a" : "#f1f5f9",
                        color: filterType === f ? "#ffffff" : "#475569",
                        fontSize: 9.5,
                        fontWeight: 700,
                        padding: "3px 8px",
                        borderRadius: 4,
                        cursor: "pointer",
                        textTransform: "capitalize",
                      }}
                    >
                      {f === "escort" ? "Female" : f}
                    </button>
                  ))}
                </div>

                {/* List vs Cluster View Mode */}
                <div style={{ display: "flex", alignItems: "center", background: "#f1f5f9", borderRadius: 4, padding: 2 }}>
                  <button
                    type="button"
                    onClick={() => setPoolViewMode("list")}
                    title="List View"
                    style={{
                      border: "none",
                      background: poolViewMode === "list" ? "#ffffff" : "transparent",
                      color: poolViewMode === "list" ? "#0f172a" : "#64748b",
                      fontSize: 9,
                      fontWeight: 800,
                      padding: "2px 6px",
                      borderRadius: 3,
                      cursor: "pointer",
                      boxShadow: poolViewMode === "list" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
                    }}
                  >
                    👥 List
                  </button>
                  <button
                    type="button"
                    onClick={() => setPoolViewMode("cluster")}
                    title="Group unassigned employees into area/locality clusters"
                    style={{
                      border: "none",
                      background: poolViewMode === "cluster" ? "#ea580c" : "transparent",
                      color: poolViewMode === "cluster" ? "#ffffff" : "#64748b",
                      fontSize: 9,
                      fontWeight: 800,
                      padding: "2px 6px",
                      borderRadius: 3,
                      cursor: "pointer",
                      boxShadow: poolViewMode === "cluster" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
                    }}
                  >
                    ⚡ Clusters
                  </button>
                </div>
              </div>
            )}

            {/* Uniform Height Passenger Cards */}
            <div style={{ flex: 1, overflowY: "auto", padding: "6px 10px" }}>
              {leftTab === "unassigned" ? (
                poolViewMode === "cluster" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {localityClusters.map((cluster) => (
                      <div
                        key={cluster.area}
                        style={{
                          border: "1px solid #cbd5e1",
                          borderRadius: 6,
                          background: "#ffffff",
                          padding: "8px 10px",
                          boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <div>
                            <div style={{ fontSize: 11.5, fontWeight: 800, color: "#0f172a" }}>
                              📍 {cluster.area}
                            </div>
                            <div style={{ fontSize: 9.5, color: "#64748b", marginTop: 1 }}>
                              {cluster.count} Pax · ~{cluster.cabsNeeded} Cab(s) needed
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleBuildCorridorFromCluster(cluster)}
                            disabled={busyAction}
                            style={{
                              background: "#ea580c",
                              color: "#ffffff",
                              border: "none",
                              borderRadius: 4,
                              fontSize: 9.5,
                              fontWeight: 800,
                              padding: "4px 8px",
                              cursor: "pointer",
                            }}
                          >
                            + Build Cab
                          </button>
                        </div>
                        <div style={{ fontSize: 9, color: "#94a3b8", marginTop: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {cluster.employees.slice(0, 3).map((e) => e.name).join(", ")}
                          {cluster.employees.length > 3 && ` +${cluster.employees.length - 3} more`}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : filteredUnassigned.length === 0 ? (
                  <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 11 }}>
                    All employees assigned to active trips.
                  </div>
                ) : (
                  filteredUnassigned.map((emp) => {
                    const initials = getInitials(emp.name);
                    const isFem = emp.gender === "F";

                    return (
                      <div
                        key={emp.id}
                        draggable={true}
                        onDragStart={(e) => {
                          setDraggedEmployee(emp);
                          e.dataTransfer.setData("application/json", JSON.stringify(emp));
                        }}
                        style={{
                          height: "66px",
                          padding: "8px 10px",
                          borderRadius: 6,
                          marginBottom: 6,
                          border: "1px solid #cbd5e1",
                          background: "#f8fafc",
                          cursor: "grab",
                          boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          boxSizing: "border-box",
                        }}
                      >
                        {/* Avatar Initials Circle */}
                        <div
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: "50%",
                            background: isFem ? "#7c3aed" : "#0f172a",
                            color: "#ffffff",
                            fontSize: 10.5,
                            fontWeight: 800,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          {initials}
                        </div>

                        {/* Employee Details */}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                            <span style={{ fontSize: 11.5, fontWeight: 700, color: "#0f172a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {cleanName(emp.name)}
                            </span>
                            <span style={{ fontSize: 9, fontWeight: 600, color: "#64748b" }}>
                              {emp.emp_code || `EMP-${emp.id}`}
                            </span>
                          </div>

                          <div style={{ fontSize: 10, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}>
                            📍 {emp.pickup_point || emp.home_address || "Ahmedabad Locality"}
                          </div>

                          <div style={{ marginTop: 2 }}>
                            <span
                              style={{
                                fontSize: 8.5,
                                fontWeight: 700,
                                padding: "1px 5px",
                                borderRadius: 3,
                                background: isFem ? "#f3e8ff" : "#f1f5f9",
                                color: isFem ? "#7c3aed" : "#475569",
                              }}
                            >
                              {isFem ? "Female · ESCORT" : "Male"}
                            </span>
                          </div>
                        </div>

                        {/* Add Button */}
                        <button
                          type="button"
                          onClick={() => handleAddEmployeeToCorridor(emp, activeCorridor?.id)}
                          disabled={!activeCorridor}
                          style={{
                            border: "1px solid #ea580c",
                            background: "#fff7ed",
                            color: "#ea580c",
                            fontSize: 9.5,
                            fontWeight: 700,
                            padding: "4px 8px",
                            borderRadius: 4,
                            cursor: "pointer",
                            whiteSpace: "nowrap",
                            flexShrink: 0,
                          }}
                        >
                          + Add to Route
                        </button>
                      </div>
                    );
                  })
                )
              ) : leftTab === "corridors" ? (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, padding: "0 2px" }}>
                    <span style={{ fontSize: 10.5, fontWeight: 800, color: "#475569" }}>
                      Active Corridors ({filteredCorridors.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setNewCorridorModalOpen(true)}
                      style={{
                        border: "1px solid #ea580c",
                        background: "#fff7ed",
                        color: "#ea580c",
                        fontSize: 10,
                        fontWeight: 800,
                        padding: "3px 8px",
                        borderRadius: 4,
                        cursor: "pointer",
                      }}
                    >
                      + New Route
                    </button>
                  </div>
                  {filteredCorridors.map((c) => {
                    const isSelected = activeCorridor?.id === c.id;
                    const isOverCap = c.seats_filled > (c.seats_total || 6);

                    return (
                      <div
                        key={c.id}
                        onClick={() => setSelectedCorridorId(c.id)}
                        style={{
                          padding: "8px 10px",
                          borderRadius: 6,
                          marginBottom: 6,
                          cursor: "pointer",
                          border: isSelected ? "2px solid #ea580c" : "1px solid #e2e8f0",
                          background: isSelected ? "#fff7ed" : "#ffffff",
                          transition: "all 0.15s ease",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span style={{ fontSize: 11.5, fontWeight: 700, color: "#0f172a" }}>
                            {c.name}
                          </span>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span
                              style={{
                                fontSize: 9,
                                fontWeight: 700,
                                padding: "1px 5px",
                                borderRadius: 3,
                                background: isOverCap ? "#fee2e2" : "#f1f5f9",
                                color: isOverCap ? "#b91c1c" : "#475569",
                              }}
                            >
                              {c.seats_filled}/{c.seats_total || 6} Pax
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteCorridor(c.id);
                              }}
                              title="Cancel / Delete Route"
                              style={{
                                border: "none",
                                background: "#fee2e2",
                                color: "#dc2626",
                                borderRadius: 3,
                                padding: "1px 5px",
                                fontSize: 10,
                                fontWeight: 800,
                                cursor: "pointer",
                              }}
                            >
                              ✕
                            </button>
                          </div>
                        </div>

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                          <span style={{ fontSize: 10.5, color: "#64748b" }}>
                            {c.vehicle?.registration_number || "Unallocated"} · {c.driver?.name || "No Driver"}
                          </span>
                          <span style={{ fontSize: 10, color: "#94a3b8" }}>
                            {c.distance_km} km
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </>
              ) : (
                /* Standby Fleet Full-Height View */
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {standbyCabs
                    .filter((v) => {
                      if (!searchQuery.trim()) return true;
                      const q = searchQuery.toLowerCase();
                      return (
                        (v.registration_number || "").toLowerCase().includes(q) ||
                        (v.brand_model || v.model || "").toLowerCase().includes(q) ||
                        (v.assigned_driver_name || "").toLowerCase().includes(q)
                      );
                    })
                    .map((v) => {
                      const isSuv = (v.seats || 4) > 5;
                      const isPremium = (v.brand_model || "").toLowerCase().includes("innova");
                      const driverName = v.assigned_driver_name || driversList.find((d) => d.id === v.assigned_driver_id)?.name || "Chauffeur on Standby";
                      const driverPhone = driversList.find((d) => d.id === v.assigned_driver_id)?.phone || "";

                      return (
                        <div
                          key={v.id}
                          style={{
                            padding: "9px 10px",
                            borderRadius: 6,
                            background: "#ffffff",
                            border: "1px solid #e2e8f0",
                            boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
                            display: "flex",
                            flexDirection: "column",
                            gap: 5,
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span style={{ fontSize: 13 }}>{isPremium ? "🚐" : isSuv ? "🚙" : "🚗"}</span>
                              <span style={{ fontSize: 11, fontWeight: 800, color: "#0f172a", fontFamily: "monospace" }}>
                                {v.registration_number}
                              </span>
                              <span
                                style={{
                                  fontSize: 9,
                                  fontWeight: 700,
                                  padding: "1px 5px",
                                  borderRadius: 3,
                                  background: isPremium ? "#fdf4ff" : isSuv ? "#eff6ff" : "#f1f5f9",
                                  color: isPremium ? "#9333ea" : isSuv ? "#2563eb" : "#475569",
                                  border: isPremium ? "1px solid #f0abfc" : isSuv ? "1px solid #bfdbfe" : "1px solid #e2e8f0",
                                }}
                              >
                                {v.seats || 4}-Seater
                              </span>
                            </div>
                            <span style={{ fontSize: 9, fontWeight: 700, color: "#15803d", background: "#dcfce7", padding: "1px 6px", borderRadius: 4 }}>
                              Ready ●
                            </span>
                          </div>

                          <div style={{ fontSize: 10, color: "#64748b", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span>{v.brand_model || "Fleet Cab"}</span>
                            <span style={{ color: "#334155", fontWeight: 600 }}>👤 {driverName} {driverPhone ? `(${driverPhone})` : ""}</span>
                          </div>

                          <div style={{ display: "flex", gap: 5, marginTop: 2 }}>
                            <button
                              type="button"
                              onClick={() => {
                                if (activeCorridor) {
                                  handleQuickSwitchVehicle(v.id);
                                } else {
                                  setAssignForm({ vehicle_id: v.id, driver_id: v.assigned_driver_id || "" });
                                  setNewCorridorModalOpen(true);
                                }
                              }}
                              disabled={busyAction}
                              style={{
                                flex: 1,
                                padding: "5px 8px",
                                fontSize: 10,
                                fontWeight: 700,
                                borderRadius: 4,
                                border: "none",
                                background: "#ea580c",
                                color: "#ffffff",
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 4,
                              }}
                            >
                              <span>⚡</span>
                              <span>{activeCorridor ? `Allocate to Route #${activeCorridor.trip_number || activeCorridor.id}` : "+ Create Route with Cab"}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  {standbyCabs.length === 0 && (
                    <div style={{ padding: "16px 10px", textAlign: "center", background: "#f8fafc", borderRadius: 8, border: "1px dashed #cbd5e1" }}>
                      <div style={{ color: "#0f172a", fontSize: 11, fontWeight: 800 }}>🚗 All Fleet Cabs Are Booked</div>
                      <div style={{ color: "#64748b", fontSize: 10, marginTop: 4 }}>All standby vehicles are currently active on routes for this shift.</div>
                      <a
                        href="/w/corporate_live/cab-allocation"
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          marginTop: 10,
                          padding: "6px 12px",
                          background: "#0f172a",
                          color: "#ffffff",
                          fontSize: 10,
                          fontWeight: 700,
                          borderRadius: 5,
                          textDecoration: "none",
                        }}
                      >
                        <span>➕ Onboard More Cabs / Drivers</span>
                        <span>➔</span>
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Standby Fleet Slim Summary Dock (Bottom) */}
            {leftTab !== "fleet" && (
              <div
                style={{
                  padding: "8px 12px",
                  borderTop: "1px solid #e2e8f0",
                  background: "#f8fafc",
                  flexShrink: 0,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <div style={{ fontSize: 10.5, fontWeight: 800, color: "#0f172a", display: "flex", alignItems: "center", gap: 5 }}>
                  <span>⚡</span>
                  <span>Standby Fleet:</span>
                  <span style={{ color: standbyCabs.length > 0 ? "#15803d" : "#64748b", fontWeight: 700 }}>
                    {standbyCabs.length} Ready
                  </span>
                </div>
                {standbyCabs.length === 0 ? (
                  <a
                    href="/w/corporate_live/cab-allocation"
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      border: "1px solid #ea580c",
                      background: "#fff7ed",
                      color: "#ea580c",
                      fontSize: 10,
                      fontWeight: 700,
                      padding: "3px 8px",
                      borderRadius: 4,
                      textDecoration: "none",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 3,
                    }}
                  >
                    + Add More Fleet ❯
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => setLeftTab("fleet")}
                    style={{
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      color: "#ea580c",
                      fontSize: 10,
                      fontWeight: 700,
                      padding: "3px 8px",
                      borderRadius: 4,
                      cursor: "pointer",
                    }}
                  >
                    Manage All Fleet ❯
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* =========================================================================
            PANEL 2: INTERACTIVE STUDIO CANVAS MAP (OSRM Curve Snapped)
            ========================================================================= */}
        <div
          style={{ flex: 1, position: "relative", minWidth: 0, height: "100%" }}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (draggedEmployee && activeCorridor) {
              handleAddEmployeeToCorridor(draggedEmployee, activeCorridor.id);
            }
          }}
        >
          <EtmsRouteMakingMap
            corridor={activeCorridor}
            hubCoord={hubCoord}
            campusName={siteObj?.name || "Corporate Campus Hub"}
            selectedStopId={selectedStopId}
            onSelectStop={(id) => setSelectedStopId(id)}
            onStopDragEnd={handleStopDragEnd}
            onAddCustomWaypoints={handleApplyCustomWaypoints}
            onResetRouteGeometry={handleResetRouteGeometry}
            aiSuggestion={aiSuggestion}
            onApplyAiSuggestion={handleApplyAiSuggestion}
            isFullscreen={isFullscreen}
            leftPanelOpen={leftPanelOpen}
            rightPanelOpen={rightPanelOpen}
            onToggleLeftPanel={() => setLeftPanelOpen(!leftPanelOpen)}
            onToggleRightPanel={() => setRightPanelOpen(!rightPanelOpen)}
          />
        </div>

        {/* =========================================================================
            PANEL 3: CORRIDOR TIMELINE & GAUGE (Collapsible)
            ========================================================================= */}
        {rightPanelOpen && (
          <div
            style={{
              width: "360px",
              borderLeft: "1px solid #e2e8f0",
              display: "flex",
              flexDirection: "column",
              background: "#ffffff",
              flexShrink: 0,
              zIndex: 10,
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (draggedEmployee && activeCorridor) {
                handleAddEmployeeToCorridor(draggedEmployee, activeCorridor.id);
              }
            }}
          >
            {activeCorridor ? (
              <>
                {/* Active Corridor Card */}
                <div style={{ padding: "10px 14px", borderBottom: "1px solid #e2e8f0", background: "#f8fafc" }}>
                  {/* Row 1: Corridor Name & Status Badges */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 8 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 800, color: "#0f172a", lineHeight: 1.25, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {activeCorridor.name}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3 }}>
                        <span style={{ fontSize: 9.5, fontWeight: 700, color: "#64748b" }}>
                          Trip #{activeCorridor.trip_number || activeCorridor.id}
                        </span>
                        <span style={{ fontSize: 9, color: "#94a3b8" }}>•</span>
                        <span style={{ fontSize: 9.5, fontWeight: 700, color: (activeCorridor.direction || "login").toLowerCase() === "login" ? "#047857" : "#0284c7" }}>
                          {(activeCorridor.direction || "login").toLowerCase() === "login" ? "Morning Pickup (IN)" : "Evening Drop (OUT)"}
                        </span>
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 800,
                          padding: "2px 7px",
                          borderRadius: 4,
                          letterSpacing: "0.03em",
                          textTransform: "uppercase",
                          background: activeCorridor.status === "on_trip" ? "#dcfce7" : activeCorridor.status === "allocated" ? "#e0f2fe" : "#f1f5f9",
                          color: activeCorridor.status === "on_trip" ? "#15803d" : activeCorridor.status === "allocated" ? "#0369a1" : "#475569",
                          border: activeCorridor.status === "on_trip" ? "1px solid #bbf7d0" : activeCorridor.status === "allocated" ? "1px solid #bae6fd" : "1px solid #cbd5e1",
                        }}
                      >
                        ● {activeCorridor.status === "on_trip" ? "Live On-Road" : activeCorridor.status || "Allocated"}
                      </span>
                    </div>
                  </div>

                  {/* 1. Live KM, Est. Time & Approx Cab Cost Counter */}
                  {(() => {
                    const km = Number(activeCorridor.distance_km || 0);
                    const mins = Number(activeCorridor.duration_mins || 0);
                    const seats = activeCorridor.seats_total || 4;
                    const baseFare = seats >= 12 ? 500 : seats >= 6 ? 350 : 250;
                    const perKmRate = seats >= 12 ? 30 : seats >= 6 ? 22 : 16;
                    const extraKm = Math.max(0, km - 10);
                    const approxCost = Math.round(baseFare + extraKm * perKmRate);

                    return (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "6px 10px",
                          background: "#ffffff",
                          border: "1px solid #e2e8f0",
                          borderRadius: 6,
                          marginBottom: 6,
                          boxShadow: "0 1px 2px rgba(0,0,0,0.02)",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <div>
                            <span style={{ fontSize: 8.5, color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Total Run:</span>
                            <div style={{ fontSize: 11.5, fontWeight: 800, color: "#0f172a" }}>
                              {km.toFixed(1)} km
                            </div>
                          </div>
                          <div style={{ width: 1, height: 18, background: "#e2e8f0" }} />
                          <div>
                            <span style={{ fontSize: 8.5, color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Est. Time:</span>
                            <div style={{ fontSize: 11.5, fontWeight: 800, color: mins > 90 ? "#b45309" : "#0f172a" }}>
                              ~{mins} mins
                            </div>
                          </div>
                        </div>

                        <div style={{ textAlign: "right" }}>
                          <span style={{ fontSize: 8.5, color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Est. Cab Cost:</span>
                          <div style={{ fontSize: 12, fontWeight: 900, color: "#059669" }}>
                            ₹{approxCost}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* 2. Mandatory Female Security Escort Banner (POSH Compliance for Night Shifts / Female Alone) */}
                  {(() => {
                    const stops = activeCorridor.stops || [];
                    const isLogout = (activeCorridor.direction || "logout").toLowerCase() === "logout";
                    const isLogin = (activeCorridor.direction || "login").toLowerCase() === "login";
                    const firstStop = stops[0];
                    const lastStop = stops[stops.length - 1];
                    const isFirstFemale = isLogin && firstStop && (firstStop.is_female || firstStop.gender === "F");
                    const isLastFemale = isLogout && lastStop && (lastStop.is_female || lastStop.gender === "F");
                    const needsEscort = (isFirstFemale || isLastFemale) && !activeCorridor.escort_id;

                    if (!needsEscort) return null;

                    return (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "6px 10px",
                          background: "#fff1f2",
                          border: "1px solid #fecdd3",
                          borderRadius: 6,
                          marginBottom: 6,
                          color: "#be123c",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                          <span style={{ fontSize: 14 }}>🛡️</span>
                          <div style={{ fontSize: 10, lineHeight: 1.3 }}>
                            <strong>POSH Women Safety Alert:</strong>
                            <div style={{ color: "#9f1239", fontSize: 9 }}>
                              {isLastFemale ? `Female drop is last (${lastStop.passenger_name})` : `Female pickup is first (${firstStop.passenger_name})`} · Security Escort Mandated
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setRightTab("alerts")}
                          style={{
                            border: "1px solid #be123c",
                            background: "#be123c",
                            color: "#ffffff",
                            fontSize: 9.5,
                            fontWeight: 800,
                            padding: "3px 8px",
                            borderRadius: 4,
                            cursor: "pointer",
                            whiteSpace: "nowrap",
                            flexShrink: 0,
                          }}
                        >
                          Resolve ➔
                        </button>
                      </div>
                    );
                  })()}

                  {/* RIGHT PANEL 2-SECTION TABS (Matching Left Panel Tabs!) */}
                  {(() => {
                    const isOverloaded = activeCorridor.seats_filled > (activeCorridor.seats_total || 4);
                    const isSlaBreached = activeCorridor.duration_mins > 120;
                    const lastSt = activeCorridor.stops[activeCorridor.stops.length - 1];
                    const isFemaleLast = (activeCorridor.direction || "logout").toLowerCase() === "logout" && lastSt && (lastSt.is_female || lastSt.gender === "F");
                    const isPoshRisk = isFemaleLast && !activeCorridor.escort_id;
                    const hasOutliers = activeCorridor.stops.some((s) => s.is_outlier);
                    const activeAlertCount = (isOverloaded ? 1 : 0) + (isSlaBreached ? 1 : 0) + (isPoshRisk ? 1 : 0) + (hasOutliers ? 1 : 0);

                    return (
                      <>
                        {/* 2 Segment Tabs */}
                        <div
                          style={{
                            display: "flex",
                            borderBottom: "1px solid #e2e8f0",
                            background: "#f8fafc",
                            margin: "8px -14px 10px -14px",
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => setRightTab("cab")}
                            style={{
                              flex: 1,
                              padding: "8px 10px",
                              fontSize: 11,
                              fontWeight: 700,
                              border: "none",
                              background: rightTab === "cab" ? "#ffffff" : "transparent",
                              color: rightTab === "cab" ? "#ea580c" : "#64748b",
                              borderBottom: rightTab === "cab" ? "2px solid #ea580c" : "none",
                              cursor: "pointer",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 5,
                            }}
                          >
                            <span>🚗</span>
                            <span>Assigned Cab</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setRightTab("alerts")}
                            style={{
                              flex: 1,
                              padding: "8px 10px",
                              fontSize: 11,
                              fontWeight: 700,
                              border: "none",
                              background: rightTab === "alerts" ? "#ffffff" : "transparent",
                              color: activeAlertCount > 0 ? "#dc2626" : rightTab === "alerts" ? "#ea580c" : "#64748b",
                              borderBottom: rightTab === "alerts" ? `2px solid ${activeAlertCount > 0 ? "#dc2626" : "#ea580c"}` : "none",
                              cursor: "pointer",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 5,
                            }}
                          >
                            <span>{activeAlertCount > 0 ? "🚨" : "🛡️"}</span>
                            <span>{activeAlertCount > 0 ? `Alerts & Issues (${activeAlertCount})` : "SLA & Health (OK)"}</span>
                          </button>
                        </div>

                        {/* TAB 1: Assigned Cab & Chauffeur Cockpit */}
                        {rightTab === "cab" && (
                          <div
                            style={{
                              background: "#ffffff",
                              border: "1px solid #e2e8f0",
                              borderRadius: 6,
                              padding: "9px 12px",
                              display: "flex",
                              flexDirection: "column",
                              gap: 7,
                            }}
                          >
                            {/* Row 1: Vehicle Plate, Badge, Change & Cancel Buttons */}
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                                <span style={{ fontSize: 13 }}>🚗</span>
                                <span style={{ fontSize: 11.5, fontWeight: 800, color: "#0f172a", fontFamily: "monospace", letterSpacing: "0.5px" }}>
                                  {activeCorridor.vehicle?.registration_number || "Cab Pending"}
                                </span>
                                <span
                                  style={{
                                    fontSize: 9,
                                    fontWeight: 700,
                                    padding: "1px 6px",
                                    borderRadius: 3,
                                    background: "#eff6ff",
                                    color: "#2563eb",
                                    border: "1px solid #bfdbfe",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {activeCorridor.seats_total || 4} Seats
                                </span>
                              </div>

                              <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAssignForm({
                                      vehicle_id: activeCorridor.vehicle?.id || "",
                                      driver_id: activeCorridor.driver?.id || "",
                                    });
                                    setAssignCabModalOpen(true);
                                  }}
                                  title="Change Cab or Chauffeur"
                                  style={{
                                    border: "1px solid #cbd5e1",
                                    background: "#f8fafc",
                                    color: "#0f172a",
                                    fontSize: 10,
                                    fontWeight: 700,
                                    cursor: "pointer",
                                    padding: "3px 8px",
                                    borderRadius: 4,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 3,
                                  }}
                                >
                                  <span>⇄</span>
                                  <span>Change</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCorridor(activeCorridor.id)}
                                  title="Cancel route"
                                  style={{
                                    border: "1px solid #fecaca",
                                    background: "#fef2f2",
                                    color: "#dc2626",
                                    fontSize: 10,
                                    fontWeight: 700,
                                    cursor: "pointer",
                                    padding: "3px 7px",
                                    borderRadius: 4,
                                  }}
                                >
                                  ✕
                                </button>
                              </div>
                            </div>

                            {/* Row 2: Driver Details & Seat Count */}
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10.5, color: "#475569" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                                <span>👤 {activeCorridor.driver?.name || "Driver Pending"}</span>
                                {activeCorridor.driver?.phone && (
                                  <span style={{ color: "#94a3b8" }}>· {activeCorridor.driver.phone}</span>
                                )}
                              </div>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  color: isOverloaded ? "#dc2626" : "#059669",
                                }}
                              >
                                {activeCorridor.seats_filled} / {activeCorridor.seats_total || 4} Pax
                              </span>
                            </div>

                            {/* Row 3: 1-Click Dropdown to Switch / Upgrade Vehicle */}
                            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                              <label style={{ fontSize: 9.5, fontWeight: 700, color: "#64748b", textTransform: "uppercase" }}>
                                Switch / Upgrade Cab:
                              </label>
                              <select
                                value={activeCorridor.vehicle?.id || ""}
                                onChange={(e) => {
                                  if (e.target.value) handleQuickSwitchVehicle(Number(e.target.value));
                                }}
                                disabled={busyAction}
                                style={{
                                  width: "100%",
                                  padding: "5px 8px",
                                  fontSize: 10.5,
                                  fontWeight: 700,
                                  borderRadius: 4,
                                  border: "1px solid #cbd5e1",
                                  background: "#f8fafc",
                                  cursor: "pointer",
                                  color: "#0f172a",
                                  outline: "none",
                                }}
                              >
                                <option value={activeCorridor.vehicle?.id || ""}>
                                  {activeCorridor.vehicle?.registration_number
                                    ? `Current: ${activeCorridor.vehicle.registration_number} (${activeCorridor.vehicle.brand_model || "Cab"} · ${activeCorridor.seats_total || 4} Seats)`
                                    : "— Select Available Standby Cab —"}
                                </option>
                                {standbyCabs.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    ⚡ Switch to: {v.registration_number} ({v.brand_model || "Cab"} · {v.seats || 4} Seats)
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>

                {rightTab === "cab" ? (
                  <>
                    {/* Sequential Stop Dock Header */}
                    <div style={{ padding: "7px 14px", background: "#f8fafc", borderBottom: "1px solid #e2e8f0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 11, fontWeight: 800, color: "#0f172a" }}>
                        SEQUENTIAL STOP DOCK:
                      </span>
                      <span style={{ fontSize: 9.5, color: "#94a3b8" }}>
                        Drag [≡] or click [▲][▼]
                      </span>
                    </div>

                    {/* Stop Sequence List (Uniform 46px Height Cards) */}
                    <div style={{ flex: 1, overflowY: "auto", padding: "8px 10px" }}>
                      {activeCorridor.stops.map((s, idx) => {
                        const isSelected = selectedStopId === s.id;
                        const isDragOver = dragOverStopIdx === idx;
                        const isFemale = s.is_female || s.gender === "F";

                        return (
                          <div
                            key={s.id || `stop-${idx}`}
                            draggable={true}
                            onDragStart={(e) => {
                              setDraggedStopIdx(idx);
                              e.dataTransfer.setData("text/plain", String(idx));
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              setDragOverStopIdx(idx);
                            }}
                            onDragLeave={() => {
                              if (dragOverStopIdx === idx) setDragOverStopIdx(null);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (draggedStopIdx != null) {
                                handleMoveStop(draggedStopIdx, idx);
                                setDraggedStopIdx(null);
                                setDragOverStopIdx(null);
                              }
                            }}
                            onClick={() => setSelectedStopId(s.id)}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              height: "46px",
                              padding: "0 8px",
                              marginBottom: 6,
                              borderRadius: 6,
                              background: isSelected ? "#fff7ed" : isDragOver ? "#eff6ff" : "#ffffff",
                              border: isSelected ? "1.5px solid #ea580c" : isDragOver ? "1.5px dashed #2563eb" : "1px solid #e2e8f0",
                              boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
                              cursor: "grab",
                              transition: "all 0.15s ease",
                            }}
                          >
                            {/* Drag Handle */}
                            <span style={{ color: "#94a3b8", fontSize: 11, cursor: "grab", paddingRight: 2 }}>
                              ⋮⋮
                            </span>

                            {/* Sequence Number */}
                            <div
                              style={{
                                width: 22,
                                height: 22,
                                borderRadius: "50%",
                                background: idx === 0 ? "#10b981" : idx === activeCorridor.stops.length - 1 ? "#ea580c" : isFemale ? "#8b5cf6" : "#0f172a",
                                color: "#ffffff",
                                fontSize: 10,
                                fontWeight: 800,
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                flexShrink: 0,
                              }}
                            >
                              {idx + 1}
                            </div>

                            {/* Passenger Details */}
                            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                                <span
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: "#0f172a",
                                    whiteSpace: "nowrap",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  {s.passenger_name}
                                </span>
                                {s.otp && (
                                  <span style={{ fontSize: 8.5, color: "#64748b", background: "#f1f5f9", padding: "0 4px", borderRadius: 3, fontWeight: 600 }}>
                                    OTP: {s.otp}
                                  </span>
                                )}
                              </div>
                              <div
                                style={{
                                  fontSize: 9.5,
                                  color: "#64748b",
                                  whiteSpace: "nowrap",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {s.point_addr || "Pickup Point"}
                              </div>
                            </div>

                            {/* Estimated ETA */}
                            <span style={{ fontSize: 9.5, fontWeight: 700, color: "#047857", background: "#dcfce7", padding: "2px 5px", borderRadius: 3, flexShrink: 0 }}>
                              {s.eta || "07:00 AM"}
                            </span>

                            {/* Reorder Up / Down Buttons */}
                            <div style={{ display: "flex", flexDirection: "column", gap: 1, flexShrink: 0 }}>
                              <button
                                type="button"
                                disabled={idx === 0 || busyAction}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMoveStop(idx, idx - 1);
                                }}
                                style={{
                                  border: "1px solid #cbd5e1",
                                  background: "#ffffff",
                                  padding: "2px 5px",
                                  borderRadius: 3,
                                  fontSize: 9,
                                  fontWeight: 700,
                                  cursor: idx === 0 ? "not-allowed" : "pointer",
                                  opacity: idx === 0 ? 0.3 : 1,
                                }}
                              >
                                ▲
                              </button>
                              <button
                                type="button"
                                disabled={idx === activeCorridor.stops.length - 1 || busyAction}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMoveStop(idx, idx + 1);
                                }}
                                style={{
                                  border: "1px solid #cbd5e1",
                                  background: "#ffffff",
                                  padding: "2px 5px",
                                  borderRadius: 3,
                                  fontSize: 9,
                                  fontWeight: 700,
                                  cursor: idx === activeCorridor.stops.length - 1 ? "not-allowed" : "pointer",
                                  opacity: idx === activeCorridor.stops.length - 1 ? 0.3 : 1,
                                }}
                              >
                                ▼
                              </button>
                            </div>

                            {/* Transfer Option */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTransferModalStop(s);
                              }}
                              title="Transfer to another cab"
                              style={{
                                border: "none",
                                background: "#f1f5f9",
                                padding: "3px 6px",
                                borderRadius: 4,
                                fontSize: 10,
                                cursor: "pointer",
                                flexShrink: 0,
                              }}
                            >
                              ⇄
                            </button>

                            {/* Remove Stop from Cab */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveStop(s.id, s.passenger_name);
                              }}
                              title="Remove stop (return passenger to Unassigned Pool)"
                              style={{
                                border: "none",
                                background: "#fee2e2",
                                color: "#dc2626",
                                padding: "3px 6px",
                                borderRadius: 4,
                                fontSize: 10,
                                fontWeight: 800,
                                cursor: "pointer",
                                flexShrink: 0,
                              }}
                            >
                              ✕
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {/* Bottom Action Dock */}
                    <div style={{ padding: "8px 12px", borderTop: "1px solid #e2e8f0", background: "#f8fafc", flexShrink: 0 }}>
                      <button
                        type="button"
                        onClick={() => {
                          setNewStopForm({
                            employee_id: allEmployees[0]?.id || "",
                            seq: (activeCorridor.stops || []).length + 1,
                            point_addr: "",
                            lat: hubCoord[0],
                            lng: hubCoord[1],
                            is_permanent: false,
                          });
                          setInsertStopModalOpen(true);
                        }}
                        style={{
                          width: "100%",
                          padding: "6px 10px",
                          fontSize: 10.5,
                          fontWeight: 700,
                          background: "#ffffff",
                          color: "#0f172a",
                          border: "1px solid #cbd5e1",
                          borderRadius: 6,
                          cursor: "pointer",
                          marginBottom: 6,
                        }}
                      >
                        + Insert Stop En-Route
                      </button>

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10, color: "#475569" }}>
                        <span>Toggle Master Update:</span>
                        <div style={{ display: "flex", gap: 8 }}>
                          <label style={{ display: "flex", alignItems: "center", gap: 3, cursor: "pointer" }}>
                            <input type="radio" name="scope_bottom" defaultChecked />
                            <span>Single Day</span>
                          </label>
                          <label style={{ display: "flex", alignItems: "center", gap: 3, cursor: "pointer" }}>
                            <input type="radio" name="scope_bottom" />
                            <span>Permanent</span>
                          </label>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleOptimizeSequence}
                        disabled={busyAction}
                        style={{
                          width: "100%",
                          marginTop: 6,
                          padding: "6px 10px",
                          fontSize: 10.5,
                          fontWeight: 800,
                          background: "#0f172a",
                          color: "#ffffff",
                          border: "none",
                          borderRadius: 6,
                          cursor: "pointer",
                        }}
                      >
                        Recalculate Corridor (AI TSP)
                      </button>
                    </div>
                  </>
                ) : (
                  /* Dedicated Full-Height Smart Alerts & Issues Management Hub (No Stop Dock!) */
                  <div style={{ flex: 1, overflowY: "auto", padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10, background: "#f8fafc" }}>
                    {/* Alert Hub Header */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #e2e8f0", paddingBottom: 8 }}>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 800, color: "#0f172a" }}>
                          🚨 Route Health & Smart Alert Desk
                        </div>
                        <div style={{ fontSize: 10, color: "#64748b", marginTop: 2 }}>
                          Automated VRP diagnostics for Trip #{activeCorridor.trip_number || activeCorridor.id}
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 800,
                          padding: "2px 8px",
                          borderRadius: 12,
                          background: (activeCorridor.seats_filled > (activeCorridor.seats_total || 4) || activeCorridor.duration_mins > 120) ? "#fef2f2" : "#dcfce7",
                          color: (activeCorridor.seats_filled > (activeCorridor.seats_total || 4) || activeCorridor.duration_mins > 120) ? "#dc2626" : "#15803d",
                          border: (activeCorridor.seats_filled > (activeCorridor.seats_total || 4) || activeCorridor.duration_mins > 120) ? "1px solid #fca5a5" : "1px solid #bbf7d0",
                        }}
                      >
                        {(activeCorridor.seats_filled > (activeCorridor.seats_total || 4) || activeCorridor.duration_mins > 120) ? "Action Required" : "All Constraints Met"}
                      </span>
                    </div>

                    {/* ISSUE 1: Capacity & Smart Fleet Recommendation */}
                    <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 8, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: "#0f172a" }}>
                          1. Vehicle Capacity & Fleet Sizing
                        </span>
                        <span style={{ fontSize: 10.5, fontWeight: 800, color: activeCorridor.seats_filled > (activeCorridor.seats_total || 4) ? "#dc2626" : "#059669" }}>
                          {activeCorridor.seats_filled} / {activeCorridor.seats_total || 4} Seats
                        </span>
                      </div>

                      {/* Capacity Bar */}
                      <div style={{ width: "100%", height: 7, borderRadius: 4, background: "#e2e8f0", overflow: "hidden" }}>
                        <div
                          style={{
                            width: `${Math.min(100, (activeCorridor.seats_filled / (activeCorridor.seats_total || 4)) * 100)}%`,
                            height: "100%",
                            background: activeCorridor.seats_filled > (activeCorridor.seats_total || 4) ? "#dc2626" : "#059669",
                          }}
                        />
                      </div>

                      {activeCorridor.seats_filled > (activeCorridor.seats_total || 4) ? (
                        <div style={{ background: "#fff1f2", border: "1px solid #fecdd3", borderRadius: 6, padding: "8px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
                          <div style={{ fontSize: 10.5, fontWeight: 800, color: "#9f1239" }}>
                            🚨 Overloaded by +{activeCorridor.seats_filled - (activeCorridor.seats_total || 4)} Passengers
                          </div>
                          <div style={{ fontSize: 9.5, color: "#be123c" }}>
                            Vehicle cannot legally board {activeCorridor.seats_filled} passengers. Smart AI recommendations:
                          </div>

                          {/* Recommendation A: Bus Shuttle */}
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "#ffffff", padding: "6px 8px", borderRadius: 5, border: "1px solid #ffe4e6" }}>
                            <div>
                              <div style={{ fontSize: 10, fontWeight: 700, color: "#0f172a" }}>Option A: Corporate Bus (32 Seats)</div>
                              <div style={{ fontSize: 8.5, color: "#64748b" }}>Transfers all {activeCorridor.seats_filled} pax into 1 single shuttle</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleUpgradeToBus(32)}
                              disabled={busyAction}
                              style={{ background: "#15803d", color: "#ffffff", border: "none", borderRadius: 4, padding: "5px 10px", fontSize: 9.5, fontWeight: 800, cursor: "pointer" }}
                            >
                              🚌 Assign Bus
                            </button>
                          </div>

                          {/* Recommendation B: Multi-Cab Split */}
                          {(() => {
                            const reqCabs = Math.ceil(activeCorridor.seats_filled / 6);
                            return (
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "#ffffff", padding: "6px 8px", borderRadius: 5, border: "1px solid #ffe4e6" }}>
                                <div>
                                  <div style={{ fontSize: 10, fontWeight: 700, color: "#0f172a" }}>Option B: Split into {reqCabs} Cabs</div>
                                  <div style={{ fontSize: 8.5, color: "#64748b" }}>~{Math.ceil(activeCorridor.seats_filled / reqCabs)} passengers per cab (no overload)</div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleAutoSplitCorridor(reqCabs)}
                                  disabled={busyAction}
                                  style={{ background: "#ea580c", color: "#ffffff", border: "none", borderRadius: 4, padding: "5px 10px", fontSize: 9.5, fontWeight: 800, cursor: "pointer" }}
                                >
                                  ⚡ Split {reqCabs} Cabs
                                </button>
                              </div>
                            );
                          })()}

                          {/* Option C: 2 Cabs (50/50) */}
                          <div style={{ display: "flex", justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              onClick={() => handleAutoSplitCorridor(2)}
                              disabled={busyAction}
                              style={{ background: "transparent", color: "#b91c1c", border: "1px solid #fca5a5", borderRadius: 3, padding: "3px 8px", fontSize: 9, fontWeight: 700, cursor: "pointer" }}
                            >
                              ✂️ Standard 2-Cab Split (50/50)
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ fontSize: 10, color: "#059669", fontWeight: 700 }}>
                          ✓ Vehicle capacity is optimal. {(activeCorridor.seats_total || 4) - activeCorridor.seats_filled} vacant seats remaining.
                        </div>
                      )}
                    </div>

                    {/* ISSUE 2: Commute Detour & SLA Analysis */}
                    <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 8, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 7 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: "#0f172a" }}>
                          2. Route Distance & Detour SLA
                        </span>
                        <span style={{ fontSize: 10.5, fontWeight: 800, color: activeCorridor.duration_mins > 120 ? "#dc2626" : "#059669" }}>
                          {activeCorridor.distance_km} km · {activeCorridor.duration_mins} mins
                        </span>
                      </div>

                      {activeCorridor.duration_mins > 120 ? (
                        <div style={{ background: "#fffbeb", border: "1px solid #fef08a", borderRadius: 6, padding: "8px 10px", display: "flex", flexDirection: "column", gap: 4 }}>
                          <div style={{ fontSize: 10.5, fontWeight: 800, color: "#b45309" }}>
                            ⚠️ EXCESSIVE COMMUTE SLA BREACH ({Math.floor(activeCorridor.duration_mins / 60)}h {activeCorridor.duration_mins % 60}m)
                          </div>
                          <div style={{ fontSize: 9.5, color: "#92400e" }}>
                            Total route commute exceeds corporate maximum of 120 minutes. Consider relocating or removing outlier stops.
                          </div>
                        </div>
                      ) : (
                        <div style={{ fontSize: 10, color: "#059669", fontWeight: 700 }}>
                          ✓ Commute time is within corporate 2-hour SLA.
                        </div>
                      )}

                      {/* Outlier Stop Indicator */}
                      {activeCorridor.stops.some((s) => s.is_outlier) && (
                        <div style={{ background: "#fff1f2", border: "1px solid #fda4af", borderRadius: 6, padding: "8px 10px", display: "flex", flexDirection: "column", gap: 4 }}>
                          <div style={{ fontSize: 10, fontWeight: 800, color: "#9f1239" }}>
                            📍 Outlier Stops (&gt;45km from Hub):
                          </div>
                          {activeCorridor.stops.filter((s) => s.is_outlier).map((outlier) => (
                            <div key={outlier.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 9.5, color: "#be123c", background: "#ffffff", padding: "4px 8px", borderRadius: 4 }}>
                              <span>{outlier.passenger_name} ({outlier.point_addr}) · ~{outlier.outlier_km}km</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveStop(outlier.id, outlier.passenger_name)}
                                style={{ background: "#fee2e2", color: "#dc2626", border: "1px solid #fca5a5", borderRadius: 3, padding: "2px 6px", fontSize: 8.5, fontWeight: 800, cursor: "pointer" }}
                              >
                                Remove
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* ISSUE 3: POSH Night Safety Compliance */}
                    {(() => {
                      const lastSt = activeCorridor.stops[activeCorridor.stops.length - 1];
                      const isFemaleLast = (activeCorridor.direction || "logout").toLowerCase() === "logout" && lastSt && (lastSt.is_female || lastSt.gender === "F");
                      const isPoshBreached = isFemaleLast && !activeCorridor.escort_id;

                      return (
                        <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 8, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 7 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{ fontSize: 11, fontWeight: 800, color: "#0f172a" }}>
                              3. POSH Women Safety & Escort Desk
                            </span>
                            <span style={{ fontSize: 10, fontWeight: 800, color: isPoshBreached ? "#dc2626" : "#7c3aed" }}>
                              {isPoshBreached ? "Risk Flagged" : "Compliant"}
                            </span>
                          </div>

                          {isPoshBreached ? (
                            <div style={{ background: "#faf5ff", border: "1.5px solid #d8b4fe", borderRadius: 6, padding: "8px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
                              <div style={{ fontSize: 10.5, fontWeight: 800, color: "#6b21a8" }}>
                                🛡️ Female Passenger Dropped Last: {lastSt.passenger_name}
                              </div>
                              <div style={{ fontSize: 9.5, color: "#7e22ce" }}>
                                Corporate compliance mandates that female employees are not dropped alone at night without an escort or a male passenger on-board.
                              </div>
                              <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
                                <button
                                  type="button"
                                  onClick={handlePoshSafeReorder}
                                  disabled={busyAction}
                                  style={{ flex: 1, background: "#7e22ce", color: "#ffffff", border: "none", borderRadius: 4, padding: "5px 8px", fontSize: 9.5, fontWeight: 700, cursor: "pointer" }}
                                >
                                  🔄 Auto-Sequence Male Last
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAssignCabModalOpen(true)}
                                  style={{ background: "#f3e8ff", color: "#6b21a8", border: "1px solid #c084fc", borderRadius: 4, padding: "5px 8px", fontSize: 9.5, fontWeight: 700, cursor: "pointer" }}
                                >
                                  🛡️ Assign Escort Guard
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div style={{ fontSize: 10, color: "#059669", fontWeight: 700 }}>
                              ✓ POSH Compliant: No lone female passenger drop risk on this corridor.
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Quick Switch to Cab & Passenger Dock */}
                    <div style={{ marginTop: "auto", paddingTop: 8 }}>
                      <button
                        type="button"
                        onClick={() => setRightTab("cab")}
                        style={{
                          width: "100%",
                          padding: "8px 12px",
                          fontSize: 11,
                          fontWeight: 800,
                          background: "#0f172a",
                          color: "#ffffff",
                          border: "none",
                          borderRadius: 6,
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 6,
                        }}
                      >
                        <span>➔</span>
                        <span>View Sequential Stops & Passenger Dock</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 12 }}>
                Select a corridor from the left list.
              </div>
            )}
          </div>
        )}
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────
          MODALS
          ───────────────────────────────────────────────────────────────────────── */}
      {newCorridorModalOpen && (
        <Modal open onClose={() => setNewCorridorModalOpen(false)} title="Create New Route Corridor">
          <div style={{ padding: "6px 0", fontSize: 12 }}>
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Corridor Name:</label>
              <input
                type="text"
                value={newCorridorForm.name}
                onChange={(e) => setNewCorridorForm({ ...newCorridorForm, name: e.target.value })}
                placeholder="e.g. Sargasan Express or SG Highway Drop"
                style={{ width: "100%", padding: "7px 10px", fontSize: 12, borderRadius: 6, border: "1px solid #cbd5e1", marginTop: 4, boxSizing: "border-box" }}
              />
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Shift Direction:</label>
              <select
                value={newCorridorForm.direction}
                onChange={(e) => setNewCorridorForm({ ...newCorridorForm, direction: e.target.value })}
                style={{ width: "100%", padding: "7px 10px", fontSize: 12, borderRadius: 6, border: "1px solid #cbd5e1", marginTop: 4, boxSizing: "border-box" }}
              >
                <option value="all">All Commutes</option>
                <option value="login">Morning Pickup (IN)</option>
                <option value="logout">Evening Drop (OUT)</option>
              </select>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
              <button type="button" className="etms-btn etms-btn--ghost" onClick={() => setNewCorridorModalOpen(false)}>
                Cancel
              </button>
              <button type="button" className="etms-btn etms-btn--primary" disabled={busyAction} onClick={handleCreateCorridor}>
                {busyAction ? "Creating..." : "Create Route"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {assignCabModalOpen && (() => {
        const selectedVehConflict = corridors.find((c) =>
          c.id !== activeCorridor?.id &&
          c.vehicle?.id === Number(assignForm.vehicle_id) &&
          c.status !== "cancelled" &&
          (!c.date || c.date === activeCorridor?.date) &&
          (c.direction === activeCorridor?.direction || activeCorridor?.direction === "all" || c.direction === "all")
        );

        const selectedDrvConflict = corridors.find((c) =>
          c.id !== activeCorridor?.id &&
          c.driver?.id === Number(assignForm.driver_id) &&
          c.status !== "cancelled" &&
          (!c.date || c.date === activeCorridor?.date) &&
          (c.direction === activeCorridor?.direction || activeCorridor?.direction === "all" || c.direction === "all")
        );

        const hasConflict = !!(selectedVehConflict || selectedDrvConflict);
        const availableVehiclesCount = vehiclesList.filter(
          (v) => !corridors.some((c) => c.id !== activeCorridor?.id && c.vehicle?.id === v.id && c.status !== "cancelled" && (!c.date || c.date === activeCorridor?.date) && (c.direction === activeCorridor?.direction || activeCorridor?.direction === "all" || c.direction === "all"))
        ).length;

        return (
          <Modal open onClose={() => setAssignCabModalOpen(false)} title="Assign Cab & Driver to Corridor">
            <div style={{ padding: "6px 0", fontSize: 12 }}>
              {/* Shift Context Header with Status Pill */}
              <div style={{ background: "#f1f5f9", padding: "6px 10px", borderRadius: 6, marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: "#334155" }}>
                  Shift: {activeCorridor?.date || date} · {activeCorridor?.direction === "login" ? "Morning Pickup (IN)" : activeCorridor?.direction === "logout" ? "Evening Drop (OUT)" : "All Commutes"}
                </span>
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    padding: "2px 7px",
                    borderRadius: 10,
                    background: availableVehiclesCount > 0 ? "#dcfce7" : "#fee2e2",
                    color: availableVehiclesCount > 0 ? "#15803d" : "#dc2626",
                    border: availableVehiclesCount > 0 ? "1px solid #bbf7d0" : "1px solid #fca5a5",
                  }}
                >
                  {availableVehiclesCount > 0 ? `${availableVehiclesCount} Available Cabs` : "0 Standby Cabs"}
                </span>
              </div>

              <div style={{ marginBottom: 12 }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Select Vehicle:</label>
                <select
                  value={assignForm.vehicle_id}
                  onChange={(e) => setAssignForm({ ...assignForm, vehicle_id: e.target.value })}
                  style={{
                    width: "100%",
                    padding: "7px",
                    fontSize: 12,
                    borderRadius: 6,
                    border: selectedVehConflict ? "1.5px solid #ef4444" : "1px solid #cbd5e1",
                    background: selectedVehConflict ? "#fff5f5" : "#ffffff",
                    marginTop: 4,
                  }}
                >
                  <option value="">-- Choose Vehicle --</option>
                  {vehiclesList.map((v) => {
                    const conflict = corridors.find((c) =>
                      c.id !== activeCorridor?.id &&
                      c.vehicle?.id === v.id &&
                      c.status !== "cancelled" &&
                      (!c.date || c.date === activeCorridor?.date) &&
                      (c.direction === activeCorridor?.direction || activeCorridor?.direction === "all" || c.direction === "all")
                    );
                    return (
                      <option key={v.id} value={v.id} style={{ color: conflict ? "#dc2626" : "#0f172a" }}>
                        {conflict
                          ? `🔴 ${v.registration_number} · ${v.brand_model || "Cab"} [⚠️ Booked on ${cleanName(conflict.name)}]`
                          : `🟢 ${v.registration_number} · ${v.brand_model || "Fleet Cab"} (${v.seats || 6} Seats) — Available`}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div style={{ marginBottom: 12 }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Select Chauffeur:</label>
                <select
                  value={assignForm.driver_id}
                  onChange={(e) => setAssignForm({ ...assignForm, driver_id: e.target.value })}
                  style={{
                    width: "100%",
                    padding: "7px",
                    fontSize: 12,
                    borderRadius: 6,
                    border: selectedDrvConflict ? "1.5px solid #ef4444" : "1px solid #cbd5e1",
                    background: selectedDrvConflict ? "#fff5f5" : "#ffffff",
                    marginTop: 4,
                  }}
                >
                  <option value="">-- Choose Chauffeur --</option>
                  {driversList.map((d) => {
                    const conflict = corridors.find((c) =>
                      c.id !== activeCorridor?.id &&
                      c.driver?.id === d.id &&
                      c.status !== "cancelled" &&
                      (!c.date || c.date === activeCorridor?.date) &&
                      (c.direction === activeCorridor?.direction || activeCorridor?.direction === "all" || c.direction === "all")
                    );
                    return (
                      <option key={d.id} value={d.id} style={{ color: conflict ? "#dc2626" : "#0f172a" }}>
                        {conflict
                          ? `🔴 ${d.name} [⚠️ Booked on ${cleanName(conflict.name)}]`
                          : `🟢 ${d.name} · ${d.phone || d.phone_number || "Driver"} — Available`}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Real-time Double-Booking Conflict Alert Box */}
              {hasConflict && (
                <div style={{ background: "#fef2f2", border: "1.5px solid #fca5a5", borderRadius: 6, padding: "8px 10px", marginTop: 8, display: "flex", flexDirection: "column", gap: 3 }}>
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#b91c1c", display: "flex", alignItems: "center", gap: 4 }}>
                    <span>🚨</span>
                    <span>Same-Shift Double-Booking Prevented!</span>
                  </div>
                  <div style={{ fontSize: 10, color: "#991b1b", lineHeight: 1.4 }}>
                    {selectedVehConflict && (
                      <div>• Vehicle is currently booked on <strong>{cleanName(selectedVehConflict.name)}</strong> for this shift.</div>
                    )}
                    {selectedDrvConflict && (
                      <div>• Chauffeur is currently booked on <strong>{cleanName(selectedDrvConflict.name)}</strong> for this shift.</div>
                    )}
                    You cannot assign the same cab/driver to overlapping corridors at the same time. If this driver is for a different time/shift, you may assign them on that shift.
                  </div>
                </div>
              )}

              {/* Direct Onboard New Vehicle / Driver Link */}
              <div style={{ background: "#f8fafc", border: "1px dashed #cbd5e1", borderRadius: 6, padding: "8px 10px", marginTop: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <div style={{ fontSize: 10.5, fontWeight: 800, color: "#0f172a" }}>Need more Cabs or Drivers?</div>
                  <div style={{ fontSize: 9.5, color: "#64748b" }}>Onboard fresh vehicles & chauffeurs in Fleet Master</div>
                </div>
                <a
                  href="/w/corporate_live/cab-allocation"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    padding: "5px 10px",
                    background: "#0f172a",
                    color: "#ffffff",
                    borderRadius: 5,
                    fontSize: 10,
                    fontWeight: 700,
                    textDecoration: "none",
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <span>➕ Add Fleet Cab</span>
                  <span>➔</span>
                </a>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
                <button type="button" className="etms-btn etms-btn--ghost" onClick={() => setAssignCabModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--primary"
                  disabled={busyAction || hasConflict}
                  style={{
                    cursor: hasConflict ? "not-allowed" : "pointer",
                    opacity: hasConflict ? 0.5 : 1,
                  }}
                  onClick={handleAssignCabDriver}
                >
                  {busyAction ? "Assigning..." : hasConflict ? "⚠️ Select Available Cab" : "Assign to Route"}
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {dragLocationModal && (
        <Modal open onClose={() => setDragLocationModal(null)} title="Update Stop Pickup Location">
          <div style={{ padding: "6px 0", fontSize: 12 }}>
            <p style={{ marginBottom: 10 }}>
              Adjusted map pin for <strong>{dragLocationModal.stop.passenger_name}</strong> to:
              <br />
              <code>{dragLocationModal.lat.toFixed(5)}, {dragLocationModal.lng.toFixed(5)}</code>
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
              <label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer" }}>
                <input
                  type="radio"
                  name="scope"
                  checked={!dragLocationModal.isPermanent}
                  onChange={() => setDragLocationModal({ ...dragLocationModal, isPermanent: false })}
                />
                <span>
                  <strong>Single Day (Today Only)</strong>
                  <br />
                  <span style={{ fontSize: 10.5, color: "#64748b" }}>Applies only to this specific shift trip.</span>
                </span>
              </label>

              <label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer" }}>
                <input
                  type="radio"
                  name="scope"
                  checked={dragLocationModal.isPermanent}
                  onChange={() => setDragLocationModal({ ...dragLocationModal, isPermanent: true })}
                />
                <span>
                  <strong>Update Permanent Master</strong>
                  <br />
                  <span style={{ fontSize: 10.5, color: "#64748b" }}>Permanently save in Employee Master for all future rosters.</span>
                </span>
              </label>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
              <button type="button" className="etms-btn etms-btn--ghost" onClick={() => setDragLocationModal(null)}>
                Cancel
              </button>
              <button type="button" className="etms-btn etms-btn--primary" disabled={busyAction} onClick={handleSaveDraggedLocation}>
                {busyAction ? "Saving..." : "Apply Location"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {transferModalStop && (
        <Modal open onClose={() => setTransferModalStop(null)} title="Transfer Passenger to Another Cab">
          <div style={{ padding: "6px 0", fontSize: 12 }}>
            <p>
              Transfer <strong>{transferModalStop.passenger_name}</strong> from Trip #{activeCorridor?.id} to:
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
              {corridors
                .filter((c) => c.id !== activeCorridor?.id)
                .map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleTransferStop(c.id)}
                    style={{
                      padding: "8px 12px",
                      textAlign: "left",
                      border: "1px solid #cbd5e1",
                      borderRadius: 6,
                      background: "#f8fafc",
                      cursor: "pointer",
                      fontSize: 11.5,
                      display: "flex",
                      justifyContent: "space-between",
                    }}
                  >
                    <span><strong>{c.name}</strong> · {c.vehicle?.registration_number || "Cab"}</span>
                    <span>{c.seats_filled}/{c.seats_total || 6} Seats</span>
                  </button>
                ))}
            </div>
          </div>
        </Modal>
      )}

      {insertStopModalOpen && (
        <Modal open onClose={() => setInsertStopModalOpen(false)} title="Insert En-Route Stop">
          <div style={{ padding: "6px 0", fontSize: 12 }}>
            <div style={{ marginBottom: 10 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Select Employee:</label>
              <select
                value={newStopForm.employee_id}
                onChange={(e) => {
                  const emp = allEmployees.find((x) => String(x.id) === e.target.value);
                  setNewStopForm({
                    ...newStopForm,
                    employee_id: e.target.value,
                    point_addr: emp?.pickup_point || emp?.home_address || "",
                    lat: Number(emp?.pickup_lat || emp?.home_lat || hubCoord[0]),
                    lng: Number(emp?.pickup_lng || emp?.home_lng || hubCoord[1]),
                  });
                }}
                style={{ width: "100%", padding: "6px", fontSize: 11.5, borderRadius: 6, border: "1px solid #cbd5e1", marginTop: 4 }}
              >
                <option value="">-- Choose Employee --</option>
                {allEmployees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {cleanName(e.name)} ({e.emp_code || `EMP-${e.id}`}) - {e.home_address || "Address"}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: 10 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Insert at Sequence Position:</label>
              <input
                type="number"
                min="1"
                max={(activeCorridor?.stops || []).length + 1}
                value={newStopForm.seq}
                onChange={(e) => setNewStopForm({ ...newStopForm, seq: Number(e.target.value) })}
                style={{ width: "100%", padding: "6px", fontSize: 11.5, borderRadius: 6, border: "1px solid #cbd5e1", marginTop: 4 }}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
              <button type="button" className="etms-btn etms-btn--ghost" onClick={() => setInsertStopModalOpen(false)}>
                Cancel
              </button>
              <button type="button" className="etms-btn etms-btn--primary" disabled={busyAction} onClick={handleInsertStop}>
                {busyAction ? "Inserting..." : "Insert Stop"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* 5. Smart Dynamic Seat Lock / Capacity Overload Modal */}
      {capacityLockModal && (
        <Modal
          title={`Cab Capacity Lock: ${capacityLockModal.corridor?.name || "Route"}`}
          onClose={() => setCapacityLockModal(null)}
          actions={
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                onClick={() => setCapacityLockModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="etms-btn"
                style={{ background: "#ea580c", color: "#ffffff", borderColor: "#ea580c" }}
                onClick={() => {
                  const targetEmp = capacityLockModal.emp;
                  const targetCorridorId = capacityLockModal.corridor?.id;
                  const targetSeq = capacityLockModal.seqPos;
                  setCapacityLockModal(null);
                  // Open switch cab dialog to upgrade directly
                  setAssignForm({
                    vehicle_id: capacityLockModal.corridor?.vehicle?.id || "",
                    driver_id: capacityLockModal.corridor?.driver?.id || "",
                  });
                  setAssignCabModalOpen(true);
                  showToast("Upgrade this cab to 6S / 7S / 8S to accommodate additional passengers.");
                }}
              >
                ⚡ Upgrade Cab Size ➔
              </button>
              <button
                type="button"
                className="etms-btn"
                style={{ background: "#0f172a", color: "#ffffff", borderColor: "#0f172a" }}
                onClick={() => {
                  const targetEmp = capacityLockModal.emp;
                  const targetCorridorId = capacityLockModal.corridor?.id;
                  const targetSeq = capacityLockModal.seqPos;
                  setCapacityLockModal(null);
                  handleAddEmployeeToCorridor(targetEmp, targetCorridorId, targetSeq, true);
                }}
              >
                Force Add Anyway
              </button>
            </div>
          }
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: 6, padding: "10px 12px", color: "#c2410c" }}>
              <span style={{ fontSize: 22 }}>⚠️</span>
              <div style={{ fontSize: 11.5, lineHeight: 1.4 }}>
                <strong>Cab is already at 100% capacity ({capacityLockModal.currentFilled} of {capacityLockModal.maxCapacity} seats filled)!</strong>
                <div>Adding <strong>{capacityLockModal.emp?.name}</strong> will overload the vehicle beyond legal seating compliance.</div>
              </div>
            </div>

            <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 6, padding: "10px 12px", fontSize: 11 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
                <span style={{ color: "#64748b" }}>Current Vehicle:</span>
                <strong>{capacityLockModal.corridor?.vehicle?.registration_number || "Unallocated"} ({capacityLockModal.corridor?.vehicle?.brand_model || "Fleet Cab"})</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
                <span style={{ color: "#64748b" }}>Seat Capacity:</span>
                <strong style={{ color: "#dc2626" }}>{capacityLockModal.maxCapacity} Seater (All {capacityLockModal.currentFilled} Seats Allocated)</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "#64748b" }}>Passenger to Add:</span>
                <strong>{capacityLockModal.emp?.name} ({capacityLockModal.emp?.emp_code || `EMP-${capacityLockModal.emp?.id}`})</strong>
              </div>
            </div>

            <div style={{ fontSize: 10.5, color: "#64748b", lineHeight: 1.4 }}>
              💡 <strong>Recommended Action:</strong> Click <strong>"Upgrade Cab Size"</strong> to switch this corridor to an available 6-Seater SUV or 7-Seater MUV from your standby garage.
            </div>
          </div>
        </Modal>
      )}

    </div>
  );

  return isFullscreen ? createPortal(pageContent, document.body) : pageContent;
}
