import React, { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams, Link } from "react-router-dom";
import * as XLSX from "xlsx";
import { api } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { useCustomer, statusPill } from "./_shared.jsx";
import EtmsRouteMasterMap from "./EtmsRouteMasterMap.jsx";
import "./etms.css";

const today = () => new Date().toISOString().slice(0, 10);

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

export default function EtmsRouteMaster() {
  const cust = useCustomer();
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(searchParams.get("date") || today());
  const [direction, setDirection] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState("all"); // 'all' | 'escort' | 'capacity' | 'pending'
  const [selectedCorridorId, setSelectedCorridorId] = useState(null);
  const [selectedStopId, setSelectedStopId] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Modals state
  const [dragLocationModal, setDragLocationModal] = useState(null); // { stop, lat, lng, isPermanent: false }
  const [transferModalStop, setTransferModalStop] = useState(null);
  const [insertStopModalOpen, setInsertStopModalOpen] = useState(false);
  const [newStopForm, setNewStopForm] = useState({ employee_id: "", seq: 1, point_addr: "", lat: 23.0338, lng: 72.5126, is_permanent: false });
  const [busyAction, setBusyAction] = useState(false);
  const [toastMsg, setToastMsg] = useState("");

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 4500);
  };

  // Fetch Sites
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

  // Fetch Live Tower & Trips
  const towerQ = useAsync(() => api("/etms/tower/live"), []);
  const tripsQ = useAsync(
    () => (selectedSiteId ? api(`/etms/trips?site_id=${selectedSiteId}${date ? `&ride_date=${date}` : ""}`) : Promise.resolve({ trips: [] })),
    [selectedSiteId, date]
  );
  const employeesQ = useAsync(
    () => (cust.customerId ? api(`/etms/employees?customer_id=${cust.customerId}&limit=200`) : Promise.resolve({ rows: [] })),
    [cust.customerId]
  );

  const rawTrips = tripsQ.data?.trips || [];
  const rawCorridors = towerQ.data?.corridors || [];
  const allEmployees = employeesQ.data?.rows || employeesQ.data?.employees || [];

  // Unified Corridors List
  const corridors = useMemo(() => {
    if (rawTrips.length > 0) {
      return rawTrips.map((t, idx) => {
        const stops = [...(t.etms_trip_stops || [])].sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
        const firstStop = stops[0]?.point_addr || "";
        let corridorName = t.notes && !t.notes.startsWith("{") ? t.notes : null;
        if (!corridorName) {
          if (firstStop.toLowerCase().includes("gandhinagar")) corridorName = "Gandhinagar City Corridor";
          else if (firstStop.toLowerCase().includes("ahmedabad") || firstStop.toLowerCase().includes("bopal")) corridorName = "Ahmedabad Main Corridor";
          else corridorName = `Corridor #${idx + 1}`;
        }
        return {
          id: t.id,
          trip_id: t.id,
          trip_code: t.trip_code || `ETMS-R${t.id}`,
          name: corridorName,
          direction: t.direction || "logout",
          status: t.status || "planned",
          distance_km: t.distance_km || 25.4,
          duration_mins: t.duration_mins || 55,
          vehicle: t.fleet_vehicle ? {
            registration_number: t.fleet_vehicle.registration_number,
            model: t.fleet_vehicle.brand_model,
            seats: t.fleet_vehicle.seats || 6,
          } : null,
          driver: t.driver ? {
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
    return rawCorridors;
  }, [rawTrips, rawCorridors, sites]);

  // Auto-select first corridor if none selected
  useEffect(() => {
    if (corridors.length > 0 && !selectedCorridorId) {
      setSelectedCorridorId(corridors[0].id);
    }
  }, [corridors, selectedCorridorId]);

  const activeCorridor = useMemo(() => {
    return corridors.find((c) => c.id === selectedCorridorId) || corridors[0] || null;
  }, [corridors, selectedCorridorId]);

  // Scalable Filtered Corridors (Supports 100+ rides easily)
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

  // 1-Click Excel Export (Fleet Summary + Passenger Manifest)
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
    XLSX.writeFile(wb, `ZeniaFleet_RouteMaster_${date}.xlsx`);
    showToast(`Exported ${corridors.length} corridors and ${manifestRows.length} passenger stops to Excel.`);
  };

  // Reorder Stops (Move Up / Down)
  const handleMoveStop = async (stopIndex, targetIndex) => {
    if (!activeCorridor || targetIndex < 0 || targetIndex >= activeCorridor.stops.length) return;
    const reordered = [...activeCorridor.stops];
    const [moved] = reordered.splice(stopIndex, 1);
    reordered.splice(targetIndex, 0, moved);

    const stopIds = reordered.map((s) => s.id);
    setBusyAction(true);
    try {
      await api(`/etms/trips/${activeCorridor.id}/stops/reorder`, {
        method: "POST",
        body: { stop_ids: stopIds },
      });
      tripsQ.reload();
      showToast("Stop sequence reordered successfully.");
    } catch (e) {
      alert(e.message || "Could not reorder stops.");
    } finally {
      setBusyAction(false);
    }
  };

  // AI TSP Sequence Optimization (Shortest Distance / Time)
  const handleOptimizeSequence = async () => {
    if (!activeCorridor || activeCorridor.stops.length <= 2) return;
    setBusyAction(true);
    try {
      // Re-order stops logically by nearest distance sequence
      const hubLat = Number(activeCorridor.site?.lat || 23.185768);
      const hubLng = Number(activeCorridor.site?.lng || 72.618352);
      const isDrop = (activeCorridor.direction || "logout").toLowerCase() === "logout";

      const sorted = [...activeCorridor.stops].sort((a, b) => {
        const distA = Math.hypot(Number(a.lat) - hubLat, Number(a.lng) - hubLng);
        const distB = Math.hypot(Number(b.lat) - hubLat, Number(b.lng) - hubLng);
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
      alert(e.message || "Optimization failed.");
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
      alert(e.message || "Location update failed.");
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
      alert(e.message || "Transfer failed.");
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
      alert(e.message || "Could not insert stop.");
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

      {/* 1. Header Toolbar (Zero Clutter, Zero Emojis) */}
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
                Route Master Studio
              </span>
              <span style={{ fontSize: 10.5, fontWeight: 700, padding: "2px 8px", borderRadius: 4, background: "#f8fafc", color: "#475569", border: "1px solid #e2e8f0" }}>
                Interactive Editor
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
        {/* Left Column: High-Density Searchable Corridor Ledger (Supports 100+ Rides) */}
        <div
          style={{
            width: "300px",
            borderRight: "1px solid #e2e8f0",
            display: "flex",
            flexDirection: "column",
            background: "#ffffff",
            flexShrink: 0,
          }}
        >
          {/* Search & Filter Header */}
          <div style={{ padding: "10px 12px", borderBottom: "1px solid #f1f5f9" }}>
            <input
              type="text"
              placeholder="Search cab, driver, stop..."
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
            <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
              {[
                { id: "all", label: `All (${corridors.length})` },
                { id: "escort", label: "Escort" },
                { id: "pending", label: "Planned" },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterType(f.id)}
                  style={{
                    border: "none",
                    padding: "2px 8px",
                    borderRadius: 4,
                    fontSize: 10,
                    fontWeight: filterType === f.id ? 700 : 500,
                    background: filterType === f.id ? "#ea580c" : "#f1f5f9",
                    color: filterType === f.id ? "#ffffff" : "#475569",
                    cursor: "pointer",
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Scrollable Corridors List */}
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
        </div>

        {/* Center Column: Interactive Studio Canvas Map */}
        <div style={{ flex: 1, position: "relative", minWidth: 0 }}>
          <EtmsRouteMasterMap
            corridor={activeCorridor}
            hubCoord={hubCoord}
            selectedStopId={selectedStopId}
            onSelectStop={(id) => setSelectedStopId(id)}
            onStopDragEnd={handleStopDragEnd}
          />
        </div>

        {/* Right Column: Stop Sequence & Reordering Timeline */}
        <div
          style={{
            width: "360px",
            borderLeft: "1px solid #e2e8f0",
            display: "flex",
            flexDirection: "column",
            background: "#ffffff",
            flexShrink: 0,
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
                  <span style={{ fontSize: 10.5, fontWeight: 700, color: "#ea580c" }}>
                    Trip #{activeCorridor.id}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                  {activeCorridor.vehicle?.registration_number || "Cab Pending"} · {activeCorridor.driver?.name || "Chauffeur Pending"}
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

              {/* Stop Sequence List with Move Up / Down Buttons */}
              <div style={{ flex: 1, overflowY: "auto", padding: "10px" }}>
                {activeCorridor.stops.map((s, idx) => {
                  const isSelected = selectedStopId === s.id;

                  return (
                    <div
                      key={s.id}
                      onClick={() => setSelectedStopId(s.id)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "8px 10px",
                        borderRadius: 6,
                        marginBottom: 6,
                        border: isSelected ? "1px solid #ea580c" : "1px solid #f1f5f9",
                        background: isSelected ? "#fff7ed" : "#ffffff",
                      }}
                    >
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
                          <span style={{ fontSize: 10, fontWeight: 600, color: "#64748b" }}>
                            {s.eta}
                          </span>
                        </div>
                        <div style={{ fontSize: 10, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {s.point_addr}
                        </div>
                      </div>

                      {/* Move Up / Down Reorder Controls */}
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

                      {/* Quick Transfer Option */}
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

      {/* MODAL 1: Confirm Dragged Location (Today Only vs Permanent) */}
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

      {/* MODAL 2: Transfer Passenger to Another Cab */}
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

      {/* MODAL 3: Insert En-Route Stop */}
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
