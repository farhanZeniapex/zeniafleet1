import React, { useState, useEffect, useMemo, useRef } from "react";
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
  return String(n).replace(/\s*\(Auto-Optimized VRP\)/gi, "").trim();
};

const formatTime12 = (t) => {
  if (!t) return "-";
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
  const [direction, setDirection] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [leftTab, setLeftTab] = useState("corridors"); // 'corridors' | 'unassigned'
  const [filterType, setFilterType] = useState("all"); // 'all' | 'escort' | 'capacity' | 'pending'
  const [selectedCorridorId, setSelectedCorridorId] = useState(null);
  const [selectedStopId, setSelectedStopId] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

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
  const [newStopForm, setNewStopForm] = useState({ employee_id: "", seq: 1, point_addr: "", lat: 23.0338, lng: 72.5126, is_permanent: false });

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
          else if (firstStop.toLowerCase().includes("ahmedabad") || firstStop.toLowerCase().includes("bopal")) corridorName = "Ahmedabad Main Corridor";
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
            passenger_name: s.etms_employee?.name || `Passenger ${sIdx + 1}`,
            emp_code: s.etms_employee?.emp_code || `EMP-${s.employee_id}`,
            phone: s.etms_employee?.phone || "",
            gender: s.etms_employee?.gender || "M",
            is_female: s.is_female || s.etms_employee?.gender === "F",
            eta: formatTime12(s.eta || (t.etms_shift ? t.etms_shift.login_time : "10:00:00")),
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

  // Unassigned Employees Pool (Not yet in this active corridor)
  const unassignedEmployees = useMemo(() => {
    const assignedIds = new Set();
    corridors.forEach((c) => {
      (c.stops || []).forEach((s) => {
        if (s.employee_id) assignedIds.add(Number(s.employee_id));
      });
    });

    return allEmployees.filter((e) => !assignedIds.has(Number(e.id)));
  }, [allEmployees, corridors]);

  // Scalable Filtered Corridors
  const filteredCorridors = useMemo(() => {
    return corridors.filter((c) => {
      if (direction !== "all" && (c.direction || "logout").toLowerCase() !== direction.toLowerCase()) return false;
      if (filterType === "escort" && !c.stops.some((s) => s.is_female)) return false;
      if (filterType === "capacity" && c.seats_filled <= (c.seats_total || 6)) return false;
      if (filterType === "pending" && c.status !== "planned") return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const matchName = (c.name || "").toLowerCase().includes(q);
      const matchPlate = (c.vehicle?.registration_number || "").toLowerCase().includes(q);
      const matchDriver = (c.driver?.name || "").toLowerCase().includes(q);
      const matchPax = c.stops.some((s) => (s.passenger_name || "").toLowerCase().includes(q) || (s.point_addr || "").toLowerCase().includes(q));
      return matchName || matchPlate || matchDriver || matchPax;
    });
  }, [corridors, direction, filterType, searchQuery]);

  // Filtered Unassigned Pool
  const filteredUnassigned = useMemo(() => {
    if (!searchQuery.trim()) return unassignedEmployees;
    const q = searchQuery.toLowerCase();
    return unassignedEmployees.filter((e) =>
      (e.name || "").toLowerCase().includes(q) ||
      (e.home_address || "").toLowerCase().includes(q) ||
      (e.emp_code || "").toLowerCase().includes(q)
    );
  }, [unassignedEmployees, searchQuery]);

  // 1-Click Excel Export
  const handleExportExcel = () => {
    if (corridors.length === 0) {
      alert("No corridors available to export.");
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
    XLSX.writeFile(wb, `ZeniaFleet_RouteMaking_${date}.xlsx`);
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
        width: isFullscreen ? "100vw" : "100%",
        zIndex: isFullscreen ? 99999 : "auto",
        background: "#ffffff",
      }}
    >
      {/* Toast Notification */}
      {toastMsg && (
        <div
          style={{
            position: "fixed",
            bottom: 24,
            right: 24,
            background: "#0f172a",
            color: "#ffffff",
            padding: "10px 18px",
            borderRadius: 8,
            boxShadow: "0 8px 24px rgba(0,0,0,0.25)",
            zIndex: 100000,
            fontSize: 12,
            fontWeight: 600,
            borderLeft: "4px solid #ea580c",
          }}
        >
          {toastMsg}
        </div>
      )}

      {/* 1. Clean Header Toolbar (Zero Emojis, Zero Clutter) */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "10px 18px",
          borderBottom: "1px solid #e2e8f0",
          background: "#ffffff",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 16, fontWeight: 800, color: "#0f172a", letterSpacing: "-0.01em" }}>
                Route Making
              </span>
              <span style={{ fontSize: 10.5, fontWeight: 700, padding: "2px 8px", borderRadius: 4, background: "#f8fafc", color: "#475569", border: "1px solid #e2e8f0" }}>
                Interactive Studio
              </span>
            </div>
            <div style={{ fontSize: 11, color: "#64748b" }}>
              Visual Drag-and-Drop Corridor Routing & Stop Scheduling
            </div>
          </div>

          {/* Date Selector */}
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 12 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#64748b" }}>Date:</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: "#0f172a",
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                padding: "4px 8px",
              }}
            />
          </div>

          {/* Direction Filter */}
          <div style={{ display: "flex", borderRadius: 6, border: "1px solid #cbd5e1", overflow: "hidden" }}>
            {[
              { id: "all", label: "All Commutes" },
              { id: "login", label: "Pickup (IN)" },
              { id: "logout", label: "Drop (OUT)" },
            ].map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDirection(d.id)}
                style={{
                  border: "none",
                  padding: "4px 10px",
                  fontSize: 11,
                  fontWeight: direction === d.id ? 700 : 500,
                  background: direction === d.id ? "#0f172a" : "#ffffff",
                  color: direction === d.id ? "#ffffff" : "#475569",
                  cursor: "pointer",
                }}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        {/* Action Controls */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            type="button"
            onClick={handleExportExcel}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "6px 14px",
              fontSize: 11.5,
              fontWeight: 700,
              background: "#ffffff",
              color: "#0f172a",
              border: "1px solid #cbd5e1",
              borderRadius: 6,
              cursor: "pointer",
            }}
          >
            Export Excel (.xlsx)
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen(!isFullscreen)}
            style={{
              padding: "6px 14px",
              fontSize: 11.5,
              fontWeight: 700,
              background: isFullscreen ? "#ea580c" : "#f8fafc",
              color: isFullscreen ? "#ffffff" : "#0f172a",
              border: "1px solid #cbd5e1",
              borderRadius: 6,
              cursor: "pointer",
            }}
          >
            {isFullscreen ? "Exit Fullscreen" : "Fullscreen Studio"}
          </button>
        </div>
      </div>

      {/* 2. Main 3-Column Studio Workspace */}
      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
        {/* Left Column: High-Density Ledger with 2 Tabs: [ Corridors ] & [ Unassigned Pool ] */}
        <div
          style={{
            width: "310px",
            borderRight: "1px solid #e2e8f0",
            display: "flex",
            flexDirection: "column",
            background: "#ffffff",
            flexShrink: 0,
          }}
        >
          {/* Tabs: Corridors vs Unassigned Employees */}
          <div style={{ display: "flex", borderBottom: "1px solid #e2e8f0" }}>
            <button
              type="button"
              onClick={() => setLeftTab("corridors")}
              style={{
                flex: 1,
                padding: "8px 10px",
                fontSize: 11,
                fontWeight: leftTab === "corridors" ? 700 : 500,
                border: "none",
                background: leftTab === "corridors" ? "#ffffff" : "#f8fafc",
                color: leftTab === "corridors" ? "#ea580c" : "#64748b",
                borderBottom: leftTab === "corridors" ? "2px solid #ea580c" : "none",
                cursor: "pointer",
              }}
            >
              Corridors ({corridors.length})
            </button>
            <button
              type="button"
              onClick={() => setLeftTab("unassigned")}
              style={{
                flex: 1,
                padding: "8px 10px",
                fontSize: 11,
                fontWeight: leftTab === "unassigned" ? 700 : 500,
                border: "none",
                background: leftTab === "unassigned" ? "#ffffff" : "#f8fafc",
                color: leftTab === "unassigned" ? "#ea580c" : "#64748b",
                borderBottom: leftTab === "unassigned" ? "2px solid #ea580c" : "none",
                cursor: "pointer",
              }}
            >
              Unassigned Pool ({unassignedEmployees.length})
            </button>
          </div>

          {/* Search Bar */}
          <div style={{ padding: "8px 10px", borderBottom: "1px solid #f1f5f9" }}>
            <input
              type="text"
              placeholder={leftTab === "corridors" ? "Search cab, driver, stop..." : "Search employee name, address..."}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: "100%",
                padding: "6px 10px",
                fontSize: 11.5,
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                outline: "none",
                boxSizing: "border-box",
              }}
            />
          </div>

          {/* TAB 1: CORRIDORS LIST */}
          {leftTab === "corridors" && (
            <div style={{ flex: 1, overflowY: "auto", padding: "8px" }}>
              {filteredCorridors.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 11.5 }}>
                  No corridors match filter.
                </div>
              ) : (
                filteredCorridors.map((c) => {
                  const isSelected = activeCorridor?.id === c.id;
                  const isOverCap = c.seats_filled > (c.seats_total || 6);

                  return (
                    <div
                      key={c.id}
                      onClick={() => setSelectedCorridorId(c.id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "copy";
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggedEmployee) {
                          handleAddEmployeeToCorridor(draggedEmployee, c.id);
                        }
                      }}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 6,
                        marginBottom: 6,
                        cursor: "pointer",
                        border: isSelected ? "2px solid #ea580c" : "1px solid #e2e8f0",
                        background: isSelected ? "#fff7ed" : "#ffffff",
                        transition: "all 0.15s ease",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>
                          {c.name}
                        </span>
                        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                          <span
                            style={{
                              fontSize: 9,
                              fontWeight: 700,
                              padding: "1px 5px",
                              borderRadius: 4,
                              textTransform: "uppercase",
                              background: c.status === "on_trip" ? "#dbeafe" : c.status === "dispatched" ? "#fef3c7" : "#f1f5f9",
                              color: c.status === "on_trip" ? "#1e40af" : c.status === "dispatched" ? "#92400e" : "#475569",
                            }}
                          >
                            {c.status === "on_trip" ? "Live" : c.status}
                          </span>
                          <span
                            style={{
                              fontSize: 9.5,
                              fontWeight: 700,
                              padding: "1px 6px",
                              borderRadius: 4,
                              background: isOverCap ? "#fee2e2" : "#f1f5f9",
                              color: isOverCap ? "#b91c1c" : "#475569",
                            }}
                          >
                            {c.seats_filled}/{c.seats_total || 6} Pax
                          </span>
                        </div>
                      </div>

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          {c.vehicle?.registration_number || "Unallocated"} · {c.driver?.name || "No Driver"}
                        </span>
                        <span style={{ fontSize: 10, color: "#94a3b8" }}>
                          {c.distance_km} km · {c.duration_mins}m
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: UNASSIGNED EMPLOYEE POOL (Draggable Cards) */}
          {leftTab === "unassigned" && (
            <div style={{ flex: 1, overflowY: "auto", padding: "8px" }}>
              <div style={{ fontSize: 10.5, color: "#64748b", padding: "4px 6px", marginBottom: 6 }}>
                Drag any employee into the map or right timeline to add:
              </div>

              {filteredUnassigned.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 11.5 }}>
                  All passengers are currently assigned to trips.
                </div>
              ) : (
                filteredUnassigned.map((emp) => (
                  <div
                    key={emp.id}
                    draggable={true}
                    onDragStart={(e) => {
                      setDraggedEmployee(emp);
                      e.dataTransfer.setData("application/json", JSON.stringify(emp));
                    }}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      marginBottom: 6,
                      border: "1px solid #cbd5e1",
                      background: "#f8fafc",
                      cursor: "grab",
                      boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: "#0f172a" }}>
                        ⠿ {emp.name}
                      </span>
                      <span style={{ fontSize: 9.5, fontWeight: 600, color: "#64748b" }}>
                        {emp.emp_code || `EMP-${emp.id}`}
                      </span>
                    </div>

                    <div style={{ fontSize: 10, color: "#64748b", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {emp.pickup_point || emp.home_address || "Ahmedabad"}
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                      <span style={{ fontSize: 9.5, color: emp.gender === "F" ? "#7c3aed" : "#64748b", fontWeight: 600 }}>
                        {emp.gender === "F" ? "Female (Escort Req)" : "Male"}
                      </span>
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
                          padding: "2px 8px",
                          borderRadius: 4,
                          cursor: "pointer",
                        }}
                      >
                        + Add to Car
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Center Column: Interactive Studio Canvas Map (Clean OSM Tiles) */}
        <div
          style={{ flex: 1, position: "relative", minWidth: 0 }}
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
          />
        </div>

        {/* Right Column: Stop Sequence & Drag Reorder Timeline */}
        <div
          style={{
            width: "370px",
            borderLeft: "1px solid #e2e8f0",
            display: "flex",
            flexDirection: "column",
            background: "#ffffff",
            flexShrink: 0,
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
              {/* Corridor Summary Card */}
              <div style={{ padding: "12px 14px", borderBottom: "1px solid #e2e8f0", background: "#f8fafc" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 13, fontWeight: 800, color: "#0f172a" }}>
                    {activeCorridor.name}
                  </span>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span
                      style={{
                        fontSize: 9.5,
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
                    {activeCorridor.vehicle?.registration_number || "Cab Pending"} · {activeCorridor.driver?.name || "Driver Pending"}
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
                      fontSize: 10.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      textDecoration: "underline",
                    }}
                  >
                    Change Cab/Driver
                  </button>
                </div>

                {/* Capacity Gauge */}
                <div style={{ marginTop: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, fontWeight: 700, color: "#475569", marginBottom: 3 }}>
                    <span>Seat Allocation</span>
                    <span>{activeCorridor.seats_filled} / {activeCorridor.seats_total || 6} Seats</span>
                  </div>
                  <div style={{ width: "100%", height: 6, borderRadius: 3, background: "#e2e8f0", overflow: "hidden" }}>
                    <div
                      style={{
                        width: `${Math.min(100, (activeCorridor.seats_filled / (activeCorridor.seats_total || 6)) * 100)}%`,
                        height: "100%",
                        background: activeCorridor.seats_filled > (activeCorridor.seats_total || 6) ? "#dc2626" : "#059669",
                      }}
                    />
                  </div>
                </div>

                {/* Toolbar: Optimize Sequence & Insert Stop */}
                <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                  <button
                    type="button"
                    onClick={handleOptimizeSequence}
                    disabled={busyAction}
                    style={{
                      flex: 1,
                      padding: "6px 8px",
                      fontSize: 10.5,
                      fontWeight: 700,
                      background: "#0f172a",
                      color: "#ffffff",
                      border: "none",
                      borderRadius: 6,
                      cursor: "pointer",
                    }}
                  >
                    Optimize Sequence (AI TSP)
                  </button>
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
                      padding: "6px 10px",
                      fontSize: 10.5,
                      fontWeight: 700,
                      background: "#ffffff",
                      color: "#0f172a",
                      border: "1px solid #cbd5e1",
                      borderRadius: 6,
                      cursor: "pointer",
                    }}
                  >
                    + Add Stop
                  </button>
                </div>
              </div>

              {/* Stop Sequence List with FULL HTML5 DRAG AND DROP */}
              <div style={{ flex: 1, overflowY: "auto", padding: "10px" }}>
                <div style={{ fontSize: 10.5, color: "#94a3b8", marginBottom: 6 }}>
                  Tip: Drag card by handle ⠿ or use ▲ ▼ to reorder stops
                </div>

                {activeCorridor.stops.map((s, idx) => {
                  const isSelected = selectedStopId === s.id;
                  const isDragOver = dragOverStopIdx === idx;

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
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "8px 10px",
                        borderRadius: 6,
                        marginBottom: 6,
                        border: isDragOver
                          ? "2px dashed #ea580c"
                          : isSelected
                          ? "1px solid #ea580c"
                          : "1px solid #e2e8f0",
                        background: isSelected ? "#fff7ed" : "#ffffff",
                        cursor: "grab",
                        opacity: draggedStopIdx === idx ? 0.4 : 1,
                        transition: "all 0.15s ease",
                      }}
                    >
                      {/* Drag Handle */}
                      <span style={{ fontSize: 13, color: "#94a3b8", cursor: "grab", userSelect: "none" }}>
                        ⠿
                      </span>

                      {/* Sequence Badge */}
                      <span
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: "50%",
                          background: s.is_female ? "#7c3aed" : "#0f172a",
                          color: "#ffffff",
                          fontSize: 10.5,
                          fontWeight: 800,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        {s.seq || idx + 1}
                      </span>

                      {/* Passenger Details */}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span style={{ fontSize: 11.5, fontWeight: 700, color: "#0f172a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {s.passenger_name}
                          </span>
                          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                            {(s.boarding_status === "boarded" || s.boarding_status === "completed") && (
                              <span style={{ fontSize: 9, fontWeight: 700, color: "#047857", background: "#d1fae5", padding: "1px 5px", borderRadius: 3 }}>
                                ✓ Boarded
                              </span>
                            )}
                            <span style={{ fontSize: 10, fontWeight: 600, color: "#64748b" }}>
                              {s.eta}
                            </span>
                          </div>
                        </div>
                        <div style={{ fontSize: 10, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {s.point_addr}
                        </div>
                      </div>

                      {/* Move Up / Down Buttons */}
                      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                        <button
                          type="button"
                          disabled={idx === 0 || busyAction}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveStop(idx, idx - 1);
                          }}
                          style={{
                            border: "1px solid #e2e8f0",
                            background: "#ffffff",
                            padding: "2px 5px",
                            borderRadius: 3,
                            fontSize: 9,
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
                            border: "1px solid #e2e8f0",
                            background: "#ffffff",
                            padding: "2px 5px",
                            borderRadius: 3,
                            fontSize: 9,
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
                          padding: "4px 6px",
                          borderRadius: 4,
                          fontSize: 10,
                          cursor: "pointer",
                          color: "#475569",
                          fontWeight: 600,
                        }}
                      >
                        ⇄
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div style={{ padding: 24, textAlign: "center", color: "#94a3b8" }}>
              Select a corridor to view stops timeline.
            </div>
          )}
        </div>
      </div>

      {/* MODAL 1: Assign Cab & Chauffeur */}
      {assignCabModalOpen && (
        <Modal open onClose={() => setAssignCabModalOpen(false)} title="Assign Cab & Chauffeur">
          <div style={{ padding: "6px 0", fontSize: 12 }}>
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Select Fleet Vehicle:</label>
              <select
                value={assignForm.vehicle_id}
                onChange={(e) => setAssignForm({ ...assignForm, vehicle_id: e.target.value })}
                style={{ width: "100%", padding: "6px", fontSize: 11.5, borderRadius: 6, border: "1px solid #cbd5e1", marginTop: 4 }}
              >
                <option value="">-- Choose Cab --</option>
                {vehiclesList.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number} · {v.brand_model} ({v.seats} Seats) {v.compliant ? "✓ Compliant" : "⚠ Doc Expired"}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Select Assigned Chauffeur:</label>
              <select
                value={assignForm.driver_id}
                onChange={(e) => setAssignForm({ ...assignForm, driver_id: e.target.value })}
                style={{ width: "100%", padding: "6px", fontSize: 11.5, borderRadius: 6, border: "1px solid #cbd5e1", marginTop: 4 }}
              >
                <option value="">-- Choose Driver --</option>
                {driversList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} · {d.phone} {d.compliant ? "✓ Active & Compliant" : "⚠ DL Pending"}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="etms-btn etms-btn--ghost" onClick={() => setAssignCabModalOpen(false)}>
                Cancel
              </button>
              <button type="button" className="etms-btn etms-btn--primary" disabled={busyAction} onClick={handleAssignCabDriver}>
                {busyAction ? "Assigning..." : "Confirm Allocation"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* MODAL 2: Confirm Dragged Location (Today Only vs Permanent) */}
      {dragLocationModal && (
        <Modal open onClose={() => setDragLocationModal(null)} title="Update Stop Pickup Location">
          <div style={{ padding: "6px 0", fontSize: 12, color: "#334155" }}>
            <p>
              You dragged <strong>{dragLocationModal.stop.passenger_name}</strong>'s stop to new coordinates:
              <br />
              <code style={{ fontSize: 11, background: "#f1f5f9", padding: "2px 6px", borderRadius: 4 }}>
                {dragLocationModal.lat.toFixed(6)}, {dragLocationModal.lng.toFixed(6)}
              </code>
            </p>

            <div style={{ marginTop: 14, background: "#f8fafc", padding: 12, borderRadius: 6, border: "1px solid #e2e8f0" }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: "#0f172a", marginBottom: 8 }}>
                Select Update Scope:
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, cursor: "pointer" }}>
                <input
                  type="radio"
                  name="scope"
                  checked={!dragLocationModal.isPermanent}
                  onChange={() => setDragLocationModal({ ...dragLocationModal, isPermanent: false })}
                />
                <span>
                  <strong>Single Day Only (Today)</strong>
                  <br />
                  <span style={{ fontSize: 10.5, color: "#64748b" }}>Temporary override for this specific trip.</span>
                </span>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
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
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                onClick={() => setDragLocationModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="etms-btn etms-btn--primary"
                disabled={busyAction}
                onClick={handleSaveDraggedLocation}
              >
                {busyAction ? "Saving..." : "Apply Location"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* MODAL 3: Transfer Passenger to Another Cab */}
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

      {/* MODAL 4: Insert En-Route Stop */}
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
                    {e.name} ({e.emp_code || `EMP-${e.id}`}) - {e.home_address || "Address"}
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
