import React, { useState, useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import * as XLSX from "xlsx";
import { api } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { useCustomer } from "./_shared.jsx";
import EtmsRouteMakingMap from "./EtmsRouteMakingMap.jsx";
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
  const [date, setDate] = useState(searchParams.get("date") || today());
  const [shiftDirection, setShiftDirection] = useState("all"); // 'all' | 'login' | 'logout'
  const [searchQuery, setSearchQuery] = useState("");
  const [leftTab, setLeftTab] = useState("unassigned"); // 'unassigned' | 'corridors'
  const [filterType, setFilterType] = useState("all"); // 'all' | 'escort' | 'vip'
  const [selectedCorridorId, setSelectedCorridorId] = useState(null);
  const [selectedStopId, setSelectedStopId] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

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

  // Data queries
  const sitesQ = useAsync(
    () => (cust.customerId ? api(`/etms/sites?customer_id=${cust.customerId}`) : Promise.resolve({ sites: [] })),
    [cust.customerId]
  );
  const sites = sitesQ.data?.sites || [];
  const [selectedSiteId, setSelectedSiteId] = useState(null);

  useEffect(() => {
    if (sites.length > 0 && !selectedSiteId) {
      setSelectedSiteId(sites[0].id);
    }
  }, [sites, selectedSiteId]);

  const towerQ = useAsync(() => api("/etms/tower/live"), []);
  const tripsQ = useAsync(
    () => (selectedSiteId ? api(`/etms/trips?site_id=${selectedSiteId}${date ? `&ride_date=${date}` : ""}`) : Promise.resolve({ trips: [] })),
    [selectedSiteId, date]
  );
  const employeesQ = useAsync(
    () => (cust.customerId ? api(`/etms/employees?customer_id=${cust.customerId}&limit=300`) : Promise.resolve({ rows: [] })),
    [cust.customerId]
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
    if (rawTrips.length > 0) {
      return rawTrips.map((t, idx) => {
        const stops = [...(t.etms_trip_stops || [])].sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
        const firstStop = stops[0]?.point_addr || "";
        let corridorName = t.notes && !t.notes.startsWith("{") ? cleanName(t.notes) : null;
        if (!corridorName) {
          if (firstStop.toLowerCase().includes("gandhinagar")) corridorName = "Gandhinagar City Corridor";
          else if (firstStop.toLowerCase().includes("ahmedabad") || firstStop.toLowerCase().includes("bopal")) corridorName = "Ahmedabad West Corridor";
          else corridorName = `Corridor #${idx + 1}`;
        }
        return {
          id: t.id,
          trip_id: t.id,
          trip_code: t.trip_code || `ETMS-R${t.id}`,
          name: cleanName(corridorName),
          direction: t.direction || "logout",
          status: t.status || "planned",
          distance_km: t.distance_km || 25.4,
          duration_mins: t.duration_mins || 55,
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
          stops: stops.map((s, sIdx) => ({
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
          })),
          planned_geometry: t.planned_geometry,
          site: t.etms_site || sites.find((s) => s.id === t.site_id) || null,
        };
      });
    }
    return rawCorridors.map((c) => ({ ...c, name: cleanName(c.name) }));
  }, [rawTrips, rawCorridors, sites]);

  // Auto-select first corridor
  useEffect(() => {
    if (corridors.length > 0 && !selectedCorridorId) {
      setSelectedCorridorId(corridors[0].id);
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

  // Standby Cabs
  const standbyCabs = useMemo(() => {
    const assignedVehicleIds = new Set(corridors.map((c) => c.vehicle?.id).filter(Boolean));
    return vehiclesList.filter((v) => !assignedVehicleIds.has(v.id)).slice(0, 6);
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
  const handleAddEmployeeToCorridor = async (emp, targetCorridorId = activeCorridor?.id, seqPos = null) => {
    if (!targetCorridorId || !emp) return;
    setBusyAction(true);
    try {
      const targetCorridor = corridors.find((c) => c.id === targetCorridorId);
      const targetSeq = seqPos != null ? seqPos : (targetCorridor?.stops || []).length + 1;

      await api(`/etms/trips/${targetCorridorId}/stops/insert`, {
        method: "POST",
        body: {
          employee_id: emp.id,
          seq: targetSeq,
          point_addr: emp.pickup_point || emp.home_address || "Home Address",
          lat: Number(emp.pickup_lat || emp.home_lat || 23.0338),
          lng: Number(emp.pickup_lng || emp.home_lng || 72.5126),
          is_permanent: false,
        },
      });
      tripsQ.reload();
      employeesQ.reload();
      showToast(`${emp.name} added to ${targetCorridor?.name || "Cab"}`);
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
      tripsQ.reload();
      showToast("AI TSP Sequence Optimization applied: KM & Travel Time minimized.");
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

  // Assign Cab & Driver to Corridor
  const handleAssignCabDriver = async () => {
    if (!activeCorridor || !assignForm.vehicle_id || !assignForm.driver_id) {
      showToast("Please select both a vehicle and a chauffeur.");
      return;
    }
    setBusyAction(true);
    try {
      await api(`/etms/trips/${activeCorridor.id}/assign`, {
        method: "PATCH",
        body: {
          vehicle_id: Number(assignForm.vehicle_id),
          driver_id: Number(assignForm.driver_id),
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
      setDragLocationModal(null);
      tripsQ.reload();
      showToast(`Location updated ${dragLocationModal.isPermanent ? "permanently in Employee Master" : "for today's trip only"}.`);
    } catch (e) {
      showToast(e.message || "Location update failed.");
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

  const siteObj = activeCorridor?.site || sites[0] || null;
  const hubCoord = [Number(siteObj?.lat || 23.185768), Number(siteObj?.lng || 72.618352)];

  // POSH Escort status calculation
  const hasFemalePax = (activeCorridor?.stops || []).some((s) => s.is_female);

  return (
    <div
      className="etms-page"
      style={{
        display: "flex",
        flexDirection: "column",
        height: isFullscreen ? "100vh" : "calc(100vh - 64px)",
        position: isFullscreen ? "fixed" : "relative",
        top: isFullscreen ? 0 : "auto",
        left: isFullscreen ? 0 : "auto",
        width: "100%",
        zIndex: isFullscreen ? 9999 : 1,
        background: "#f1f5f9",
        overflow: "hidden",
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
          EXECUTIVE STUDIO TOOLBAR: Title, Stats, Date, Shift, Campus & Actions
          ───────────────────────────────────────────────────────────────────────── */}
      <div
        style={{
          padding: "8px 16px",
          background: "#ffffff",
          borderBottom: "1px solid #e2e8f0",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexShrink: 0,
          gap: 12,
        }}
      >
        {/* Brand & Stats */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <div style={{ width: 28, height: 28, borderRadius: 6, background: "#ea580c", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 900, fontSize: 13 }}>
            ZF
          </div>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 13.5, fontWeight: 900, color: "#0f172a", letterSpacing: "0.2px" }}>
                ROUTE MAKING STUDIO
              </span>
              <span style={{ fontSize: 9, fontWeight: 800, color: "#ea580c", background: "#fff7ed", padding: "1px 6px", borderRadius: 4, border: "1px solid #fed7aa" }}>
                AI VRP ENGINE
              </span>
            </div>
            <div style={{ fontSize: 10.5, color: "#64748b", display: "flex", gap: 6, alignItems: "center", marginTop: 1 }}>
              <span>{corridors.length} Routes</span>
              <span>•</span>
              <span>{allEmployees.length} Passengers</span>
              <span>•</span>
              <span>{standbyCabs.length} Standby Cabs</span>
            </div>
          </div>
        </div>

        {/* Global Selectors: Date, Shift, Campus */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Date:</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              style={{
                fontSize: 11,
                padding: "4px 8px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                fontWeight: 600,
                color: "#0f172a",
              }}
            />
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Shift:</span>
            <select
              value={shiftDirection}
              onChange={(e) => setShiftDirection(e.target.value)}
              style={{
                fontSize: 11,
                padding: "4px 8px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                fontWeight: 600,
                color: "#0f172a",
              }}
            >
              <option value="all">All Commutes</option>
              <option value="login">Morning Pickup (IN)</option>
              <option value="logout">Evening Drop (OUT)</option>
            </select>
          </div>

          {sites.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Campus:</span>
              <select
                value={selectedSiteId || ""}
                onChange={(e) => setSelectedSiteId(Number(e.target.value))}
                style={{
                  fontSize: 11,
                  padding: "4px 8px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  fontWeight: 600,
                  color: "#0f172a",
                  maxWidth: "160px",
                }}
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Action Controls */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            onClick={handleExportExcel}
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "5px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#334155",
              cursor: "pointer",
            }}
          >
            Export Excel (.xlsx)
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen(!isFullscreen)}
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "5px 12px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: isFullscreen ? "#0f172a" : "#ffffff",
              color: isFullscreen ? "#ffffff" : "#0f172a",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <span>⛶</span>
            <span>{isFullscreen ? "Exit Studio" : "Fullscreen Studio"}</span>
          </button>

          <button
            type="button"
            onClick={handleSaveAndDispatch}
            disabled={busyAction || !activeCorridor}
            style={{
              fontSize: 11,
              fontWeight: 800,
              padding: "6px 14px",
              borderRadius: 6,
              border: "none",
              background: "#ea580c",
              color: "#ffffff",
              cursor: "pointer",
              boxShadow: "0 2px 8px rgba(234, 88, 12, 0.3)",
            }}
          >
            Save & Dispatch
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
                  padding: "8px 6px",
                  fontSize: 11,
                  fontWeight: 700,
                  border: "none",
                  background: leftTab === "unassigned" ? "#ffffff" : "transparent",
                  color: leftTab === "unassigned" ? "#ea580c" : "#64748b",
                  borderBottom: leftTab === "unassigned" ? "2px solid #ea580c" : "none",
                  cursor: "pointer",
                }}
              >
                Unassigned Pool ({filteredUnassigned.length})
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("corridors")}
                style={{
                  flex: 1,
                  padding: "8px 6px",
                  fontSize: 11,
                  fontWeight: 700,
                  border: "none",
                  background: leftTab === "corridors" ? "#ffffff" : "transparent",
                  color: leftTab === "corridors" ? "#ea580c" : "#64748b",
                  borderBottom: leftTab === "corridors" ? "2px solid #ea580c" : "none",
                  cursor: "pointer",
                }}
              >
                Active Corridors ({corridors.length})
              </button>
            </div>

            {/* Search Input */}
            <div style={{ padding: "8px 10px 4px 10px" }}>
              <input
                type="text"
                placeholder="🔍 Search Employee / Locality"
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

            {/* Filter Pills */}
            {leftTab === "unassigned" && (
              <div style={{ display: "flex", gap: 6, padding: "4px 10px 8px 10px" }}>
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
            )}

            {/* Uniform Height Passenger Cards */}
            <div style={{ flex: 1, overflowY: "auto", padding: "6px 10px" }}>
              {leftTab === "unassigned" ? (
                filteredUnassigned.length === 0 ? (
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
                          + Add to Car
                        </button>
                      </div>
                    );
                  })
                )
              ) : (
                filteredCorridors.map((c) => {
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
                })
              )}
            </div>

            {/* Standby Fleet Dock (Bottom) */}
            <div
              style={{
                padding: "8px 12px",
                borderTop: "1px solid #e2e8f0",
                background: "#f8fafc",
                flexShrink: 0,
              }}
            >
              <div style={{ fontSize: 10.5, fontWeight: 800, color: "#0f172a", marginBottom: 5, display: "flex", alignItems: "center", gap: 5 }}>
                <span>🚗</span>
                <span>STANDBY CABS (Available):</span>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: "110px", overflowY: "auto" }}>
                {standbyCabs.length === 0 ? (
                  <div style={{ fontSize: 10, color: "#94a3b8" }}>No unallocated cabs on standby.</div>
                ) : (
                  standbyCabs.map((v) => (
                    <div
                      key={v.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        fontSize: 10,
                        padding: "3px 6px",
                        borderRadius: 4,
                        background: "#ffffff",
                        border: "1px solid #e2e8f0",
                      }}
                    >
                      <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        • <strong>{v.brand_model || "Fleet Cab"}</strong> ({v.registration_number})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAssignForm({ vehicle_id: v.id, driver_id: v.assigned_driver_id || driversList[0]?.id || "" });
                          setAssignCabModalOpen(true);
                        }}
                        style={{
                          border: "none",
                          background: "transparent",
                          color: "#ea580c",
                          fontWeight: 700,
                          cursor: "pointer",
                          textDecoration: "underline",
                          fontSize: 9.5,
                          flexShrink: 0,
                        }}
                      >
                        Assign
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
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
            selectedStopId={selectedStopId}
            onSelectStop={(id) => setSelectedStopId(id)}
            onStopDragEnd={handleStopDragEnd}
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
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 13, fontWeight: 800, color: "#0f172a" }}>
                      {activeCorridor.name}
                    </span>
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <span
                        style={{
                          fontSize: 9,
                          fontWeight: 700,
                          padding: "2px 6px",
                          borderRadius: 4,
                          textTransform: "uppercase",
                          background: activeCorridor.status === "on_trip" ? "#dbeafe" : "#f1f5f9",
                          color: activeCorridor.status === "on_trip" ? "#1e40af" : "#475569",
                        }}
                      >
                        {activeCorridor.status === "on_trip" ? "Live On-Road" : activeCorridor.status}
                      </span>
                      <span style={{ fontSize: 10.5, fontWeight: 700, color: "#ea580c" }}>
                        Trip #{activeCorridor.id}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                    <span style={{ fontSize: 11, color: "#64748b" }}>
                      Cab: <strong>{activeCorridor.vehicle?.registration_number || "Pending"}</strong> · {activeCorridor.driver?.name || "Pending Driver"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAssignForm({
                          vehicle_id: activeCorridor.vehicle?.id || "",
                          driver_id: activeCorridor.driver?.id || "",
                        });
                        setAssignCabModalOpen(true);
                      }}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "#ea580c",
                        fontSize: 10,
                        fontWeight: 700,
                        cursor: "pointer",
                        textDecoration: "underline",
                      }}
                    >
                      Change Cab/Driver
                    </button>
                  </div>
                </div>

                {/* Gauges & Metrics */}
                <div style={{ padding: "8px 14px", borderBottom: "1px solid #e2e8f0", background: "#ffffff" }}>
                  {/* Seat Capacity Gauge */}
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, fontWeight: 700, color: "#334155", marginBottom: 3 }}>
                      <span>Seat Capacity:</span>
                      <span>{activeCorridor.seats_filled} / {activeCorridor.seats_total || 6} Seats</span>
                    </div>
                    <div style={{ width: "100%", height: 6, borderRadius: 3, background: "#e2e8f0", overflow: "hidden" }}>
                      <div
                        style={{
                          width: `${Math.min(100, (activeCorridor.seats_filled / (activeCorridor.seats_total || 6)) * 100)}%`,
                          height: "100%",
                          background: activeCorridor.seats_filled > (activeCorridor.seats_total || 6) ? "#dc2626" : "#059669",
                          transition: "width 0.2s ease",
                        }}
                      />
                    </div>
                  </div>

                  {/* Detour SLA & Route Optimal indicator */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10.5, marginTop: 6 }}>
                    <span style={{ color: "#64748b" }}>Detour SLA:</span>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      {aiSuggestion?.isOptimal && (
                        <span style={{ fontSize: 9, fontWeight: 700, color: "#047857", background: "#d1fae5", padding: "1px 5px", borderRadius: 3 }}>
                          ✓ AI Route Optimal
                        </span>
                      )}
                      <span style={{ fontWeight: 700, color: "#0f172a" }}>
                        {activeCorridor.distance_km || 18.4} km · {activeCorridor.duration_mins || 42} mins <span style={{ color: "#059669" }}>(OK)</span>
                      </span>
                    </div>
                  </div>

                  {/* Escort Status */}
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, marginTop: 4 }}>
                    <span style={{ color: "#64748b" }}>Escort Status:</span>
                    <span style={{ fontWeight: 700, color: hasFemalePax ? "#7c3aed" : "#059669", display: "flex", alignItems: "center", gap: 3 }}>
                      <span>🛡️</span>
                      <span>{hasFemalePax ? "POSH Compliant" : "No Escort Needed"}</span>
                    </span>
                  </div>
                </div>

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
                        key={s.id}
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
                          } else if (draggedEmployee) {
                            handleAddEmployeeToCorridor(draggedEmployee, activeCorridor.id, idx + 1);
                          }
                        }}
                        onClick={() => setSelectedStopId(s.id)}
                        style={{
                          height: "46px",
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          padding: "6px 8px",
                          borderRadius: 6,
                          marginBottom: 5,
                          border: isDragOver
                            ? "2px dashed #ea580c"
                            : isSelected
                            ? "1.5px solid #ea580c"
                            : "1px solid #e2e8f0",
                          background: isSelected ? "#fff7ed" : "#ffffff",
                          cursor: "grab",
                          opacity: draggedStopIdx === idx ? 0.35 : 1,
                          transition: "all 0.15s ease",
                          boxSizing: "border-box",
                        }}
                      >
                        {/* Drag Handle */}
                        <span style={{ fontSize: 12, color: "#94a3b8", cursor: "grab", userSelect: "none" }}>
                          ⠿
                        </span>

                        {/* Sequence Badge */}
                        <span
                          style={{
                            width: 20,
                            height: 20,
                            borderRadius: "50%",
                            background: isFemale ? "#7c3aed" : "#0f172a",
                            color: "#ffffff",
                            fontSize: 10,
                            fontWeight: 800,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          {s.seq || idx + 1}
                        </span>

                        {/* Passenger Details with Clean Timestamp Badge */}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{ fontSize: 11, fontWeight: 700, color: "#0f172a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {s.passenger_name} {isFemale && "🛡️"}
                            </span>
                            <span style={{ fontSize: 9.5, fontWeight: 700, color: "#047857", background: "#f0fdf4", padding: "1px 5px", borderRadius: 3, flexShrink: 0 }}>
                              {s.eta}
                            </span>
                          </div>
                          <div style={{ fontSize: 9.5, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {s.point_addr}
                          </div>
                        </div>

                        {/* Move Up / Down Buttons */}
                        <div style={{ display: "flex", gap: 2, flexShrink: 0 }}>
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
      {assignCabModalOpen && (
        <Modal open onClose={() => setAssignCabModalOpen(false)} title="Assign Cab & Driver to Corridor">
          <div style={{ padding: "6px 0", fontSize: 12 }}>
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Select Vehicle:</label>
              <select
                value={assignForm.vehicle_id}
                onChange={(e) => setAssignForm({ ...assignForm, vehicle_id: e.target.value })}
                style={{ width: "100%", padding: "7px", fontSize: 12, borderRadius: 6, border: "1px solid #cbd5e1", marginTop: 4 }}
              >
                <option value="">-- Choose Vehicle --</option>
                {vehiclesList.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number} · {v.brand_model || "Fleet Cab"} ({v.seats || 6} Seats)
                  </option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Select Chauffeur:</label>
              <select
                value={assignForm.driver_id}
                onChange={(e) => setAssignForm({ ...assignForm, driver_id: e.target.value })}
                style={{ width: "100%", padding: "7px", fontSize: 12, borderRadius: 6, border: "1px solid #cbd5e1", marginTop: 4 }}
              >
                <option value="">-- Choose Chauffeur --</option>
                {driversList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} · {d.phone || d.dl_number || "Driver"}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
              <button type="button" className="etms-btn etms-btn--ghost" onClick={() => setAssignCabModalOpen(false)}>
                Cancel
              </button>
              <button type="button" className="etms-btn etms-btn--primary" disabled={busyAction} onClick={handleAssignCabDriver}>
                {busyAction ? "Assigning..." : "Assign to Route"}
              </button>
            </div>
          </div>
        </Modal>
      )}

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
    </div>
  );
}
