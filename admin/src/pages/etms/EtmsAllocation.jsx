import React, { useState, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { useCustomer, statusPill, VehicleBadge, fmtPhone, EscortPill } from "./_shared.jsx";
import { SvgShield, SvgWarning, SvgCheck, SvgBolt } from "./components/DispatcherIcons.jsx";
import "./etms.css";

const today = () => new Date().toISOString().slice(0, 10);
const listOf = (d) => (Array.isArray(d) ? d : d?.rows || d?.drivers || d?.vehicles || d?.escorts || []);

const SELECTED_CHIP = {
  borderColor: "var(--brand-200, var(--brand, #ea580c))",
  background: "var(--brand-50, #f8fafc)",
  color: "var(--brand-700, var(--brand, #ea580c))",
  fontWeight: 600,
};

export default function EtmsAllocation() {
  const cust = useCustomer();
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(searchParams.get("date") || today());

  useEffect(() => {
    const d = searchParams.get("date");
    if (d) setDate(d);
  }, [searchParams]);
  const [statusTab, setStatusTab] = useState("all"); // 'all' | 'planned' | 'allocated' | 'dispatched'
  const [assignFor, setAssignFor] = useState(null);
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [err, setErr] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [busyAuto, setBusyAuto] = useState(false);

  // Live Fleet & Chauffeur Roster state (collapsed by default to maximize table vertical space)
  const [fleetViewOpen, setFleetViewOpen] = useState(false);
  const [fleetTab, setFleetTab] = useState("all"); // 'all' | 'standby' | 'etms' | 'rental' | 'drivers'
  const [fleetSearch, setFleetSearch] = useState("");

  const sites = useAsync(
    () => (cust.customerId ? api(`/etms/sites?customer_id=${cust.customerId}`) : Promise.resolve({ sites: [] })),
    [cust.customerId]
  );
  const siteId = sites.data?.sites?.[0]?.id;

  const trips = useAsync(
    () => (siteId ? api(`/etms/trips?site_id=${siteId}${date ? `&ride_date=${date}` : ""}`) : Promise.resolve({ trips: [] })),
    [siteId, date]
  );

  const complianceQ = useAsync(() => api("/etms/compliance/fleet"), []);
  const towerLive = useAsync(() => api("/etms/tower/live"), []);
  const rentalLive = useAsync(() => api("/rental/gps/live"), []);

  const compData = complianceQ.data || {};
  const driversComp = compData.drivers || [];
  const vehiclesComp = compData.vehicles || [];
  const summary = compData.summary || {
    total_drivers: 0,
    compliant_drivers: 0,
    locked_drivers: 0,
    total_vehicles: 0,
    compliant_vehicles: 0,
    locked_vehicles: 0,
  };

  const allTrips = trips.data?.trips || [];

  // Live Fleet Availability Breakdown
  const { allFleetList, standbyCabs, etmsCabs, rentalCabs, driversList, standbyCount, etmsCount, rentalCount } = useMemo(() => {
    const corridors = towerLive.data?.corridors || [];
    const rentalVehs = rentalLive.data?.vehicles || [];

    const vehicles = vehiclesComp.map((v) => {
      const etmsMatch = corridors.find(
        (c) => c.vehicle?.registration_number === v.registration_number || c.vehicle?.id === v.id
      );
      const rentMatch = rentalVehs.find(
        (rv) => rv.registration_number === v.registration_number || rv.vehicle_id === v.id
      );

      let opCategory = "standby";
      let opStatus = "available";
      let statusBadge = "Available Standby";
      let statusDesc = "Central Yard · Ready for Dispatch";
      let badgeStyle = { background: "#dcfce7", color: "#15803d", border: "1px solid #bbf7d0" };
      let driverName = null;
      let tripInfo = null;

      if (etmsMatch) {
        opCategory = "etms";
        opStatus = "on_trip";
        statusBadge = `On Trip #${etmsMatch.trip_id}`;
        statusDesc = `Corridor: ${etmsMatch.name || "ETMS Route"}`;
        driverName = etmsMatch.driver?.name || "Assigned Driver";
        tripInfo = etmsMatch;
        badgeStyle = { background: "#e0f2fe", color: "#0369a1", border: "1px solid #bae6fd" };
      } else if (rentMatch && (rentMatch.booking_id || rentMatch.rental_status === "on_rent")) {
        opCategory = "rental";
        opStatus = "on_rent";
        statusBadge = "On Self-Drive Rent";
        statusDesc = `Booking: ${rentMatch.booking_no || (rentMatch.booking_id ? `BK-${rentMatch.booking_id}` : "Active Contract")}`;
        badgeStyle = { background: "#ffedd5", color: "#c2410c", border: "1px solid #fed7aa" };
      } else if (rentMatch && !rentMatch.booking_id) {
        opCategory = "standby";
        opStatus = "available";
        statusBadge = "Yard Standby";
        statusDesc = `${rentMatch.home_location || "Central Yard"} · Ready to Allocate`;
        badgeStyle = { background: "#dcfce7", color: "#15803d", border: "1px solid #bbf7d0" };
      }

      if (!v.compliant) {
        opStatus = "locked";
        statusBadge = "Regulatory Locked";
        statusDesc = (v.issues && v.issues.join(", ")) || "Expired Documents";
        badgeStyle = { background: "#fee2e2", color: "#b91c1c", border: "1px solid #fecaca" };
      }

      return {
        ...v,
        opCategory,
        opStatus,
        statusBadge,
        statusDesc,
        badgeStyle,
        driverName,
        tripInfo,
        isAvailable: opStatus === "available",
      };
    });

    const drivers = driversComp.map((d) => {
      const activeMatch = corridors.find(
        (c) => c.driver?.id === d.id || c.driver?.name === d.name
      );

      let status = "available";
      let statusBadge = "Available for Duty";
      let statusDesc = "Standby Chauffeur · Ready to Assign";
      let badgeStyle = { background: "#dcfce7", color: "#15803d", border: "1px solid #bbf7d0" };
      let assignedTrip = null;

      if (activeMatch) {
        status = "on_trip";
        statusBadge = `Active on Trip #${activeMatch.trip_id}`;
        statusDesc = `${activeMatch.name || "Corridor"} · Cab: ${activeMatch.vehicle?.registration_number || "ETMS Cab"}`;
        badgeStyle = { background: "#e0f2fe", color: "#0369a1", border: "1px solid #bae6fd" };
        assignedTrip = activeMatch;
      }

      if (!d.compliant) {
        status = "locked";
        statusBadge = "Compliance Locked";
        statusDesc = (d.issues && d.issues.join(", ")) || "Expired Commercial DL";
        badgeStyle = { background: "#fee2e2", color: "#b91c1c", border: "1px solid #fecaca" };
      }

      return {
        ...d,
        status,
        statusBadge,
        statusDesc,
        badgeStyle,
        assignedTrip,
        isAvailable: status === "available",
      };
    });

    const standby = vehicles.filter((v) => v.opCategory === "standby" && v.isAvailable);
    const etms = vehicles.filter((v) => v.opCategory === "etms");
    const rent = vehicles.filter((v) => v.opCategory === "rental");

    return {
      allFleetList: vehicles,
      standbyCabs: standby,
      etmsCabs: etms,
      rentalCabs: rent,
      driversList: drivers,
      standbyCount: standby.length,
      etmsCount: etms.length,
      rentalCount: rent.length,
    };
  }, [vehiclesComp, driversComp, towerLive.data, rentalLive.data]);

  // Displayed fleet items according to active tab & search
  const displayedFleet = useMemo(() => {
    let list = [];
    if (fleetTab === "standby") list = standbyCabs;
    else if (fleetTab === "etms") list = etmsCabs;
    else if (fleetTab === "rental") list = rentalCabs;
    else if (fleetTab === "drivers") list = driversList;
    else list = allFleetList;

    if (!fleetSearch.trim()) return list;
    const q = fleetSearch.toLowerCase();
    return list.filter((item) => {
      const text = `${item.name || ""} ${item.registration_number || ""} ${item.brand_model || ""} ${item.phone || ""} ${item.statusDesc || ""}`.toLowerCase();
      return text.includes(q);
    });
  }, [fleetTab, standbyCabs, etmsCabs, rentalCabs, driversList, allFleetList, fleetSearch]);

  // Filtered trips
  const filteredTrips = useMemo(() => {
    return allTrips.filter((t) => {
      const needsCab = t.status === "planned" || !t.vehicle_id || !t.driver_id;
      if (statusTab === "planned") return needsCab;
      if (statusTab === "allocated") return t.status === "allocated" && !needsCab;
      if (statusTab === "dispatched") return t.status === "dispatched" || t.status === "on_trip" || t.status === "arriving";
      return t.status !== "cancelled";
    });
  }, [allTrips, statusTab]);

  // Dispatch single trip to live tower
  const dispatch = async (id) => {
    const t = allTrips.find((x) => x.id === id);
    if (!t?.driver_id || !t?.vehicle_id) {
      setErr(`Hard-Lockout Gate: Trip #${id} cannot be dispatched without an assigned vehicle and driver. Please allocate a cab and chauffeur first.`);
      return;
    }
    try {
      await api(`/etms/trips/${id}/dispatch`, { method: "POST" });
      setSuccessMsg(`✓ Trip #${id} dispatched to live driver app and Control Tower.`);
      setTimeout(() => setSuccessMsg(""), 4000);
      trips.reload();
    } catch (e) {
      setErr(e.message);
    }
  };

  // Cancel single trip and release passengers to roster
  const handleCancelTrip = async (id) => {
    if (!window.confirm(`Are you sure you want to cancel Trip #${id}? Assigned passengers will be released back to unassigned demand.`)) return;
    try {
      await api(`/etms/trips/${id}/cancel`, { method: "POST" });
      setSuccessMsg(`✓ Trip #${id} has been cancelled and passengers returned to roster.`);
      setTimeout(() => setSuccessMsg(""), 4000);
      trips.reload();
      complianceQ.reload();
    } catch (e) {
      setErr(e.message);
    }
  };

  // 1-Click Auto-Allocate compliant fleet
  const handleAutoAllocate = async () => {
    if (!siteId) return;
    setBusyAuto(true);
    setErr("");
    try {
      const res = await api("/etms/allocation/auto-allocate", {
        method: "POST",
        body: { site_id: siteId, ride_date: date },
      });
      setSuccessMsg(`✓ Compliance Auto-Allocation Complete: ${res.allocated_count} trips matched to compliant cabs & drivers.`);
      setTimeout(() => setSuccessMsg(""), 5000);
      trips.reload();
      complianceQ.reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusyAuto(false);
    }
  };

  // WhatsApp & Link dispatcher for Driver Mobile Cockpit
  const getDriverShareInfo = (trip) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3016";
    const driverUrl = `${origin}/w/corporate_live/driver-cockpit?trip_id=${trip.id}&standalone=1`;
    const driverPhone = trip.driver?.phone_number ? String(trip.driver.phone_number).replace(/\D/g, "") : "";
    const cleanPhone = driverPhone.length === 10 ? `91${driverPhone}` : driverPhone;
    const shiftName = trip.etms_shift?.name || trip.shift_label || "Morning Shift";
    const cabReg = trip.fleet_vehicle?.registration_number || trip.vehicle_label || "Cab";
    const paxCount = trip.seats_filled || (trip.etms_trip_stops || []).length || 5;

    const msg = `*ZeniaFleet ETMS - Trip Duty Manifest*\n\n` +
      `Trip: #${trip.id} · ${shiftName}\n` +
      `Vehicle: ${cabReg}\n` +
      `Chauffeur: ${trip.driver?.name || "Driver"}\n` +
      `Passengers: ${paxCount} Staff Members\n\n` +
      `*Open Live Driver Cockpit:*\n${driverUrl}`;

    return { driverUrl, cleanPhone, msg };
  };

  const sendDriverWhatsapp = (trip) => {
    const { cleanPhone, msg } = getDriverShareInfo(trip);
    const waUrl = cleanPhone
      ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(msg)}`
      : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
    window.open(waUrl, "_blank");
  };

  const copyDriverLink = (trip) => {
    const { driverUrl } = getDriverShareInfo(trip);
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(driverUrl);
      setSuccessMsg(`✓ Copied Driver Mobile Cockpit link for Trip #${trip.id}!`);
      setTimeout(() => setSuccessMsg(""), 3000);
    } else {
      prompt("Driver Mobile Cockpit Link:", driverUrl);
    }
  };

  // Counts
  const plannedCount = allTrips.filter((t) => t.status === "planned" || !t.vehicle_id || !t.driver_id).length;
  const allocatedCount = allTrips.filter((t) => t.status === "allocated" && !!t.vehicle_id && !!t.driver_id).length;
  const dispatchedCount = allTrips.filter((t) => ["dispatched", "on_trip", "arriving"].includes(t.status)).length;

  return (
    <div style={{ maxWidth: 1600, margin: "0 auto", padding: "12px 16px" }}>
      {/* 1. SLIM EXECUTIVE PAGE HEADER (LOW GAP) */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          marginBottom: 12,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: "var(--ink)", letterSpacing: "-0.02em" }}>
              Cab Allocation &amp; Compliance Gate
            </h1>
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: "0.05em",
                textTransform: "uppercase",
                padding: "2px 7px",
                borderRadius: 4,
                background: "rgba(16, 185, 129, 0.1)",
                color: "#059669",
                border: "1px solid rgba(16, 185, 129, 0.25)",
              }}
            >
              Zero-Expired Lockout Active
            </span>
          </div>
          <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 2 }}>
            Commercial DL verification · RC, Insurance &amp; PUC lockouts · Night safety escort mandate
          </div>
        </div>

        {/* Unified Top-Right Actions */}
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <Link
            to="/core/vehicles"
            className="btn small ghost"
            style={{ textDecoration: "none", fontSize: 11, fontWeight: 650, height: 28 }}
            title="Register vehicle in Master"
          >
            + Add Vehicle
          </Link>
          <Link
            to="/core/drivers"
            className="btn small ghost"
            style={{ textDecoration: "none", fontSize: 11, fontWeight: 650, height: 28 }}
            title="Register chauffeur in Master"
          >
            + Add Driver
          </Link>
          <button
            type="button"
            className="btn small ghost"
            style={{ fontSize: 11, fontWeight: 650, height: 28, display: "inline-flex", alignItems: "center", gap: 4 }}
            onClick={() => setAuditModalOpen(true)}
          >
            <SvgShield size={12} color="var(--brand)" />
            <span>Audit ({summary.compliant_vehicles}/{summary.total_vehicles})</span>
          </button>
          <button
            type="button"
            className="btn small"
            style={{
              fontSize: 11,
              fontWeight: 700,
              height: 28,
              background: "var(--brand)",
              color: "#fff",
              border: "none",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
            disabled={busyAuto || plannedCount === 0}
            onClick={handleAutoAllocate}
            title="Automatically pair unassigned trips to compliant cabs and drivers"
          >
            <SvgBolt size={11} color="#fff" />
            <span>{busyAuto ? "Matching…" : `Auto-Allocate (${plannedCount})`}</span>
          </button>
        </div>
      </div>

      {/* 2. ALERTS BANNER (IF ANY) */}
      {successMsg && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "rgba(16, 185, 129, 0.08)",
            border: "1px solid #a7f3d0",
            color: "#065f46",
            padding: "7px 12px",
            borderRadius: 6,
            fontSize: 11.5,
            fontWeight: 600,
            marginBottom: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <SvgCheck size={13} color="#059669" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg("")} style={{ border: "none", background: "transparent", color: "#065f46", cursor: "pointer", fontWeight: 700 }}>✕</button>
        </div>
      )}
      {err && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "rgba(239, 68, 68, 0.08)",
            border: "1px solid #fca5a5",
            color: "#b91c1c",
            padding: "7px 12px",
            borderRadius: 6,
            fontSize: 11.5,
            fontWeight: 600,
            marginBottom: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <SvgWarning size={13} color="#b91c1c" />
            <span><strong>Alert:</strong> {err}</span>
          </div>
          <button type="button" onClick={() => setErr("")} style={{ border: "none", background: "transparent", color: "#b91c1c", cursor: "pointer", fontWeight: 700 }}>✕</button>
        </div>
      )}

      {/* 3. STANDARD EXECUTIVE KPI CARDS (.ckpis & .ckpi) */}
      <div className="ckpis" style={{ marginBottom: 10 }}>
        {/* Total Trips */}
        <div className="ckpi">
          <div className="ckpi__t">Corridor Trips Today</div>
          <div className="ckpi__v">{allTrips.length}</div>
          <div className="ckpi__s">{allocatedCount} allocated · {plannedCount} unallocated</div>
        </div>

        {/* Compliant Drivers */}
        <div className="ckpi">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="ckpi__t">Compliant Drivers</div>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: summary.locked_drivers > 0 ? "#dc2626" : "#16a34a" }} />
          </div>
          <div className="ckpi__v">
            {summary.compliant_drivers} <span style={{ fontSize: 13, color: "var(--text-3)", fontWeight: 500 }}>/ {summary.total_drivers}</span>
          </div>
          <div className="ckpi__s">
            {summary.locked_drivers > 0 ? `${summary.locked_drivers} Locked (Expired DL)` : "100% Commercial DL Valid"}
          </div>
        </div>

        {/* Compliant Cabs */}
        <div className="ckpi">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="ckpi__t">Compliant Fleet Cabs</div>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: summary.locked_vehicles > 0 ? "#dc2626" : "#16a34a" }} />
          </div>
          <div className="ckpi__v">
            {summary.compliant_vehicles} <span style={{ fontSize: 13, color: "var(--text-3)", fontWeight: 500 }}>/ {summary.total_vehicles}</span>
          </div>
          <div className="ckpi__s">
            {summary.locked_vehicles > 0 ? `${summary.locked_vehicles} Locked (RC/PUC)` : "100% Insurance & PUC Valid"}
          </div>
        </div>

        {/* Lockout Gate Status */}
        <div className="ckpi">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="ckpi__t">Lockout Gate Status</div>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#16a34a" }} />
          </div>
          <div className="ckpi__v" style={{ fontSize: 20, color: "#16a34a", paddingTop: 4 }}>
            Active &amp; Audited
          </div>
          <div className="ckpi__s">Unfit cabs/drivers blocked at allocation</div>
        </div>
      </div>

      {/* 4. SLIM COLLAPSIBLE FLEET ROSTER STRIP (LOW GAP, NO SCREEN CLUTTER) */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 8,
          marginBottom: 10,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "7px 12px",
            background: "var(--surface-2)",
            fontSize: 11.5,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontWeight: 700, color: "var(--text-1)" }}>
              Fleet Availability Roster:
            </span>
            <span style={{ color: "var(--text-2)" }}>
              {allFleetList.length} Vehicles ({standbyCount} Standby · {etmsCount} In-Transit · {rentalCount} Rental) &amp; {driversList.length} Drivers
            </span>
          </div>

          <button
            type="button"
            onClick={() => setFleetViewOpen(!fleetViewOpen)}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--brand, #ea580c)",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
              padding: "2px 6px",
            }}
          >
            {fleetViewOpen ? "▲ Hide Roster" : "▼ Expand Roster"}
          </button>
        </div>

        {fleetViewOpen && (
          <div style={{ padding: "10px 12px", borderTop: "1px solid var(--line)" }}>
            {/* Filter Pills & Instant Search */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                {[
                  { id: "standby", label: `Standby (${standbyCount})` },
                  { id: "etms", label: `Corporate ETMS (${etmsCount})` },
                  { id: "rental", label: `Rental (${rentalCount})` },
                  { id: "drivers", label: `Chauffeurs (${driversList.length})` },
                  { id: "all", label: `All Fleet (${allFleetList.length})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`fpill ${fleetTab === tab.id ? "active" : ""}`}
                    style={
                      fleetTab === tab.id
                        ? {
                            background: "#0f172a",
                            color: "#ffffff",
                            borderColor: "#0f172a",
                            fontWeight: 700,
                            boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                          }
                        : {
                            background: "var(--surface)",
                            color: "var(--text-2)",
                            borderColor: "var(--line)",
                            fontWeight: 600,
                          }
                    }
                    onClick={() => setFleetTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                placeholder="Filter by reg, model, driver..."
                value={fleetSearch}
                onChange={(e) => setFleetSearch(e.target.value)}
                style={{
                  height: 26,
                  padding: "0 8px",
                  fontSize: 11,
                  borderRadius: 4,
                  border: "1px solid var(--line)",
                  background: "var(--surface)",
                  color: "var(--text-1)",
                  width: 200,
                }}
              />
            </div>

            {/* Micro Fleet Cards Grid - Zero Horizontal Scroll */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(270px, 1fr))",
                gap: 8,
                maxHeight: 230,
                overflowY: "auto",
                overflowX: "hidden",
                paddingRight: 2,
              }}
            >
              {displayedFleet.map((item) => {
                if (item.name && item.phone) {
                  return (
                    <div
                      key={`drv-${item.id}`}
                      style={{
                        background: "var(--surface)",
                        border: item.isAvailable ? "1px solid rgba(16, 185, 129, 0.3)" : "1px solid var(--line)",
                        borderRadius: 7,
                        padding: "8px 10px",
                        fontSize: 11,
                        display: "flex",
                        flexDirection: "column",
                        gap: 5,
                        boxShadow: "0 1px 2px rgba(0,0,0,0.02)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                        <strong style={{ color: "var(--text-1)", fontSize: 11.5 }}>{item.name}</strong>
                        <span
                          style={{
                            ...item.badgeStyle,
                            padding: "2px 6px",
                            borderRadius: 4,
                            fontSize: 9.5,
                            fontWeight: 700,
                            whiteSpace: "nowrap",
                            flexShrink: 0,
                          }}
                        >
                          {item.statusBadge}
                        </span>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          fontSize: 10,
                          color: "var(--text-3)",
                          borderTop: "1px dashed var(--line)",
                          paddingTop: 4,
                        }}
                      >
                        <span>{fmtPhone(item.phone)}</span>
                        <span style={{ color: item.compliant ? "#16a34a" : "#dc2626", fontWeight: 700 }}>
                          {item.compliant ? "✓ DL Verified" : "Locked (DL)"}
                        </span>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={`veh-${item.id}`}
                    style={{
                      background: "var(--surface)",
                      border: item.isAvailable ? "1px solid rgba(16, 185, 129, 0.3)" : "1px solid var(--line)",
                      borderRadius: 7,
                      padding: "8px 10px",
                      fontSize: 11,
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                      boxShadow: "0 1px 2px rgba(0,0,0,0.02)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <VehicleBadge reg={item.registration_number} model={item.brand_model} />
                      <span
                        style={{
                          ...item.badgeStyle,
                          padding: "2px 6px",
                          borderRadius: 4,
                          fontSize: 9.5,
                          fontWeight: 700,
                          whiteSpace: "nowrap",
                          flexShrink: 0,
                        }}
                      >
                        {item.statusBadge}
                      </span>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        fontSize: 10,
                        color: "var(--text-3)",
                        borderTop: "1px dashed var(--line)",
                        paddingTop: 4,
                      }}
                    >
                      <span>
                        Capacity: <strong style={{ color: "var(--text-1)" }}>{item.seats || 4} Seats</strong>
                      </span>
                      <span
                        style={{
                          color: item.compliant ? "#16a34a" : "#dc2626",
                          fontWeight: 700,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 3,
                        }}
                      >
                        {item.compliant ? "✓ Valid Documents" : "Locked (Docs)"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 5. TOOLBAR: CLIENT SWITCHER + DATE + TRIP STATUS PILLS (.core__toolbar) */}
      <div
        className="core__toolbar"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          marginBottom: 10,
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 8,
          padding: "6px 12px",
        }}
      >
        {/* Left: Client & Date */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {/* Customer Dropdown */}
          <select
            value={cust.customerId || ""}
            onChange={(e) => cust.setCustomerId(Number(e.target.value))}
            style={{
              height: 28,
              fontSize: 11.5,
              fontWeight: 600,
              padding: "0 8px",
              borderRadius: 5,
              border: "1px solid var(--line)",
              background: "var(--surface-2)",
              color: "var(--text-1)",
              cursor: "pointer",
            }}
          >
            {cust.customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          {/* Date Picker + Today */}
          <div style={{ display: "inline-flex", alignItems: "center", border: "1px solid var(--line)", borderRadius: 5, background: "var(--surface-2)", height: 28, padding: "0 4px" }}>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              onClick={(e) => {
                try {
                  e.target.showPicker?.();
                } catch (_) {}
              }}
              style={{
                border: "none",
                background: "transparent",
                fontSize: 11,
                fontWeight: 600,
                color: "var(--text-1)",
                outline: "none",
                cursor: "pointer",
                padding: "0 4px",
              }}
            />
            <button
              type="button"
              onClick={() => setDate(today())}
              style={{
                border: "none",
                background: date === today() ? "var(--brand-50, rgba(2, 132, 199, 0.12))" : "transparent",
                color: date === today() ? "var(--brand)" : "var(--text-3)",
                fontSize: 10,
                fontWeight: 700,
                padding: "1px 6px",
                borderRadius: 3,
                cursor: "pointer",
                marginLeft: 2,
              }}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setDate("")}
              style={{
                border: "none",
                background: !date ? "var(--brand-50, rgba(2, 132, 199, 0.12))" : "transparent",
                color: !date ? "var(--brand)" : "var(--text-3)",
                fontSize: 10,
                fontWeight: 700,
                padding: "1px 6px",
                borderRadius: 3,
                cursor: "pointer",
                marginLeft: 2,
              }}
            >
              All Dates
            </button>
          </div>
        </div>

        {/* Right: Status Segmented Pills */}
        <div className="core__pills" style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          {[
            { id: "all", label: `All Trips (${allTrips.filter((t) => t.status !== "cancelled").length})` },
            { id: "planned", label: `Needs Cab (${plannedCount})` },
            { id: "allocated", label: `Ready (${allocatedCount})` },
            { id: "dispatched", label: `Dispatched (${dispatchedCount})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              className={`fpill ${statusTab === t.id ? "active" : ""}`}
              style={
                statusTab === t.id
                  ? {
                      background: "#0f172a",
                      color: "#ffffff",
                      borderColor: "#0f172a",
                      fontWeight: 700,
                      boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                    }
                  : {
                      background: "var(--surface)",
                      color: "var(--text-2)",
                      borderColor: "var(--line)",
                      fontWeight: 600,
                    }
              }
              onClick={() => setStatusTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 6. HIGH-DENSITY 42PX FLAT TRIPS TABLE (ZERO ROW WRAPPING) */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 8,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "8px 12px",
            borderBottom: "1px solid var(--line)",
            background: "var(--surface-2)",
          }}
        >
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
            {date ? `Trips for ${date}` : "All Corridor Trips"} ({filteredTrips.length} {filteredTrips.length === 1 ? "Trip" : "Trips"})
          </span>
          <span style={{ fontSize: 10.5, color: "var(--text-3)" }}>
            Direct allocation · Zero double-booking
          </span>
        </div>

        {trips.loading ? (
          <div style={{ padding: 32, textAlign: "center", color: "var(--text-3)", fontSize: 12 }}>
            Loading trips…
          </div>
        ) : !filteredTrips.length ? (
          <div style={{ padding: "36px 16px", textAlign: "center", color: "var(--text-3)", fontSize: 12 }}>
            <div>No trips matching this filter {date ? `for ${date}` : ""}.</div>
            {date === today() && (
              <div style={{ marginTop: 12, display: "inline-flex", gap: 8, alignItems: "center" }}>
                <button
                  type="button"
                  className="btn small"
                  style={{ fontWeight: 700, color: "var(--brand)", borderColor: "var(--brand)", fontSize: 11 }}
                  onClick={() => {
                    const tomorrow = new Date();
                    tomorrow.setDate(tomorrow.getDate() + 1);
                    setDate(tomorrow.toISOString().slice(0, 10));
                  }}
                >
                  Switch to Tomorrow (25-11-2026) →
                </button>
                <button
                  type="button"
                  className="btn small"
                  style={{ fontWeight: 650, fontSize: 11 }}
                  onClick={() => setDate("")}
                >
                  Show All Dates
                </button>
              </div>
            )}
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 11.5,
                tableLayout: "auto",
              }}
            >
              <thead>
                <tr
                  style={{
                    height: 30,
                    background: "var(--surface-2)",
                    borderBottom: "1px solid var(--line)",
                    fontSize: 10.5,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    color: "var(--text-3)",
                  }}
                >
                  <th style={{ width: 50, textAlign: "left", padding: "0 10px" }}>#Trip</th>
                  <th style={{ textAlign: "left", padding: "0 8px" }}>Shift</th>
                  <th style={{ textAlign: "left", padding: "0 8px" }}>Pax / Seats</th>
                  <th style={{ textAlign: "left", padding: "0 8px" }}>Safety</th>
                  <th style={{ textAlign: "left", padding: "0 8px" }}>Assigned Vehicle</th>
                  <th style={{ textAlign: "left", padding: "0 8px" }}>Assigned Driver</th>
                  <th style={{ textAlign: "left", padding: "0 8px" }}>Status</th>
                  <th style={{ textAlign: "right", padding: "0 12px" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredTrips.map((t) => {
                  const veh = t.fleet_vehicle || {};
                  const driver = t.driver || {};
                  const isNight = !!t.is_night;
                  const hasAssets = !!t.vehicle_id && !!t.driver_id;
                  const needsCab = !hasAssets || t.status === "planned";
                  const isAllocated = t.status === "allocated" && hasAssets;
                  const isLive = ["dispatched", "arriving", "on_trip"].includes(t.status);

                  const pax = t.seats_filled || t.etms_trip_stops?.length || 0;
                  const seats = veh.seats || t.seats_total || null;
                  const isOverload = seats && pax > seats;

                  return (
                    <tr
                      key={t.id}
                      style={{
                        height: 42,
                        borderBottom: "1px solid var(--line)",
                        transition: "background 0.1s ease",
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2)")}
                      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                    >
                      {/* 1. #Trip */}
                      <td style={{ padding: "0 10px", fontWeight: 800, color: "var(--ink)" }}>
                        #{t.id}
                      </td>

                      {/* 2. Shift & Direction */}
                      <td style={{ padding: "0 8px" }}>
                        <div style={{ fontWeight: 650, color: "var(--text-1)" }}>
                          {t.etms_shift?.name || t.shift_label || "General"}
                        </div>
                        <div style={{ fontSize: 10, color: "var(--text-3)", textTransform: "capitalize" }}>
                          {t.direction || "commute"}
                        </div>
                      </td>

                      {/* 3. Pax / Seats */}
                      <td style={{ padding: "0 8px" }}>
                        <span style={{ fontWeight: 700, color: isOverload ? "#dc2626" : "var(--text-1)" }}>
                          {pax}
                        </span>
                        {seats ? (
                          <span style={{ color: "var(--text-3)", fontSize: 10.5 }}> / {seats} Seats</span>
                        ) : (
                          <span style={{ color: "var(--text-3)", fontSize: 10.5 }}> Pax</span>
                        )}
                        {isOverload && (
                          <span style={{ fontSize: 9.5, color: "#dc2626", fontWeight: 700, marginLeft: 4 }}>
                            (Overload)
                          </span>
                        )}
                      </td>

                      {/* 4. Safety Mandate */}
                      <td style={{ padding: "0 8px" }}>
                        {isNight ? (
                          <EscortPill label="ESCORT" />
                        ) : (
                          <span style={{ fontSize: 10, color: "var(--text-3)" }}>Daylight</span>
                        )}
                      </td>

                      {/* 5. Assigned Vehicle */}
                      <td style={{ padding: "0 8px" }}>
                        {veh.registration_number ? (
                          <VehicleBadge reg={veh.registration_number} model={veh.brand_model} />
                        ) : (
                          <span style={{ color: "#d97706", fontSize: 10.5, fontWeight: 650 }}>
                            Unassigned
                          </span>
                        )}
                      </td>

                      {/* 6. Assigned Driver */}
                      <td style={{ padding: "0 8px" }}>
                        {driver.name ? (
                          <div>
                            <span style={{ fontWeight: 650, color: "var(--text-1)" }}>{driver.name}</span>
                            {driver.phone_number && (
                              <span style={{ fontSize: 10, color: "var(--text-3)", marginLeft: 4 }}>
                                ({fmtPhone(driver.phone_number)})
                              </span>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: "#d97706", fontSize: 10.5, fontWeight: 650 }}>
                            Unassigned
                          </span>
                        )}
                      </td>

                      {/* 7. Status Pill */}
                      <td style={{ padding: "0 8px" }}>
                        {needsCab && !hasAssets ? (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              fontSize: 10,
                              fontWeight: 700,
                              padding: "2px 6px",
                              borderRadius: 4,
                              background: "#fef3c7",
                              color: "#92400e",
                              border: "1px solid #fde68a",
                            }}
                          >
                            Needs Cab
                          </span>
                        ) : (
                          statusPill(t.status)
                        )}
                      </td>

                      {/* 8. Single-Line Actions Toolbar (No Wrapping!) */}
                      <td style={{ textAlign: "right", padding: "0 12px", whiteSpace: "nowrap" }}>
                        {needsCab && (
                          <div style={{ display: "inline-flex", gap: 4, alignItems: "center", justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              className="btn small"
                              style={{
                                height: 24,
                                padding: "0 8px",
                                fontSize: 10.5,
                                fontWeight: 700,
                                background: "var(--brand)",
                                color: "#fff",
                                borderRadius: 4,
                                border: "none",
                                cursor: "pointer",
                              }}
                              onClick={() => setAssignFor(t)}
                            >
                              Allocate
                            </button>
                            <button
                              type="button"
                              className="btn small ghost"
                              style={{ height: 24, padding: "0 6px", fontSize: 10, color: "#dc2626" }}
                              onClick={() => handleCancelTrip(t.id)}
                              title="Cancel trip"
                            >
                              ✕
                            </button>
                          </div>
                        )}

                        {isAllocated && (
                          <div style={{ display: "inline-flex", gap: 4, alignItems: "center", justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              className="btn small"
                              style={{
                                height: 24,
                                padding: "0 8px",
                                fontSize: 10.5,
                                fontWeight: 700,
                                background: "var(--brand)",
                                color: "#fff",
                                borderRadius: 4,
                                border: "none",
                                cursor: "pointer",
                              }}
                              onClick={() => dispatch(t.id)}
                              title="Dispatch trip"
                            >
                              Dispatch
                            </button>
                            <button
                              type="button"
                              className="btn small ghost"
                              style={{ height: 24, padding: "0 6px", fontSize: 10 }}
                              onClick={() => setAssignFor(t)}
                              title="Re-assign cab or driver"
                            >
                              Reassign
                            </button>
                            <button
                              type="button"
                              className="btn small ghost"
                              style={{ height: 24, padding: "0 6px", fontSize: 10, color: "#15803d" }}
                              onClick={() => sendDriverWhatsapp(t)}
                              title="Send WhatsApp run sheet"
                            >
                              WA
                            </button>
                            <button
                              type="button"
                              className="btn small ghost"
                              style={{ height: 24, padding: "0 6px", fontSize: 10 }}
                              onClick={() => copyDriverLink(t)}
                              title="Copy cockpit link"
                            >
                              Copy
                            </button>
                            <button
                              type="button"
                              className="btn small ghost"
                              style={{ height: 24, padding: "0 6px", fontSize: 10, color: "#dc2626" }}
                              onClick={() => handleCancelTrip(t.id)}
                              title="Cancel trip and release passengers"
                            >
                              ✕
                            </button>
                          </div>
                        )}

                        {isLive && (
                          <div style={{ display: "inline-flex", gap: 4, alignItems: "center", justifyContent: "flex-end" }}>
                            <Link
                              to="/w/corporate_live/dispatcher-tower"
                              className="btn small"
                              style={{
                                height: 24,
                                padding: "0 8px",
                                fontSize: 10.5,
                                fontWeight: 700,
                                background: "var(--surface-2)",
                                color: "var(--text-1)",
                                borderRadius: 4,
                                border: "1px solid var(--line)",
                                textDecoration: "none",
                                display: "inline-flex",
                                alignItems: "center",
                              }}
                              title="Open Live Dispatcher Cockpit"
                            >
                              Tower →
                            </Link>
                            <button
                              type="button"
                              className="btn small ghost"
                              style={{ height: 24, padding: "0 6px", fontSize: 10, color: "#15803d" }}
                              onClick={() => sendDriverWhatsapp(t)}
                              title="Send WhatsApp run sheet"
                            >
                              WA
                            </button>
                            <button
                              type="button"
                              className="btn small ghost"
                              style={{ height: 24, padding: "0 6px", fontSize: 10 }}
                              onClick={() => copyDriverLink(t)}
                              title="Copy cockpit link"
                            >
                              Copy
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ===================== MODALS ===================== */}
      {/* 1. Allocation Modal with Compliance Hard-Lockout */}
      {assignFor && (
        <AssignModal
          trip={assignFor}
          allTrips={allTrips}
          onClose={() => setAssignFor(null)}
          onDone={() => {
            setAssignFor(null);
            trips.reload();
            complianceQ.reload();
          }}
        />
      )}

      {/* 2. Fleet Compliance Auditor Modal */}
      {auditModalOpen && (
        <FleetComplianceAuditModal
          drivers={driversComp}
          vehicles={vehiclesComp}
          summary={summary}
          onClose={() => setAuditModalOpen(false)}
        />
      )}
    </div>
  );
}

// ============================================================================
// ASSIGN TRIP MODAL WITH COMPLIANCE LOCKOUT GATE (ZERO CONSUMER EMOJIS)
// ============================================================================
function AssignModal({ trip, allTrips, onClose, onDone }) {
  const driversQ = useAsync(() => api("/drivers"), []);
  const vehiclesQ = useAsync(() => api("/vehicles"), []);
  const escortsQ = useAsync(() => api("/etms/escorts"), []);
  const compQ = useAsync(() => api("/etms/compliance/fleet"), []);

  const [f, setF] = useState({
    cab_source: trip.cab_source || "owned",
    driver_id: trip.driver_id ? String(trip.driver_id) : "",
    vehicle_id: trip.vehicle_id ? String(trip.vehicle_id) : "",
    escort_id: trip.escort_id ? String(trip.escort_id) : "",
  });
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);

  const compData = compQ.data || {};
  const driversMap = useMemo(() => new Map((compData.drivers || []).map((d) => [d.id, d])), [compData.drivers]);
  const vehiclesMap = useMemo(() => new Map((compData.vehicles || []).map((v) => [v.id, v])), [compData.vehicles]);

  const conflictingTrips = useMemo(() => {
    return (allTrips || []).filter(
      (t) =>
        t.id !== trip.id &&
        t.ride_date === trip.ride_date &&
        (t.shift_id === trip.shift_id || !t.shift_id || !trip.shift_id) &&
        ["allocated", "dispatched", "arriving", "on_trip"].includes(t.status)
    );
  }, [allTrips, trip.id, trip.ride_date, trip.shift_id]);

  const busyDriverIds = useMemo(() => {
    const m = new Map();
    for (const t of conflictingTrips) {
      if (t.driver_id) m.set(Number(t.driver_id), t);
    }
    return m;
  }, [conflictingTrips]);

  const busyVehicleIds = useMemo(() => {
    const m = new Map();
    for (const t of conflictingTrips) {
      const vId = t.fleet_vehicle_id || t.vehicle_id;
      if (vId) m.set(Number(vId), t);
    }
    return m;
  }, [conflictingTrips]);

  const paxCount = trip.seats_filled || (trip.etms_trip_stops || []).length || 0;
  const selectedDriver = driversMap.get(Number(f.driver_id));
  const selectedVehicle = vehiclesMap.get(Number(f.vehicle_id));

  const isDriverConflicted = busyDriverIds.has(Number(f.driver_id));
  const isVehicleConflicted = busyVehicleIds.has(Number(f.vehicle_id));
  const isCapacityShortage = selectedVehicle && paxCount > (selectedVehicle.seats || 4);

  const save = async () => {
    setErr("");
    if (!f.driver_id || !f.vehicle_id) {
      alert("Please select both a driver and a vehicle.");
      return;
    }
    if (isDriverConflicted) {
      const busyT = busyDriverIds.get(Number(f.driver_id));
      setErr(`Driver Conflict: ${selectedDriver?.name || "Driver"} is already allocated to Trip #${busyT?.id} on this shift.`);
      return;
    }
    if (isVehicleConflicted) {
      const busyT = busyVehicleIds.get(Number(f.vehicle_id));
      setErr(`Vehicle Conflict: ${selectedVehicle?.registration_number || "Cab"} is already allocated to Trip #${busyT?.id} on this shift.`);
      return;
    }
    if (isCapacityShortage) {
      setErr(`Overcapacity Rejection: Trip #${trip.id} has ${paxCount} passengers but selected vehicle only has ${selectedVehicle.seats || 4} seats.`);
      return;
    }

    setSaving(true);
    const body = {
      cab_source: f.cab_source,
      driver_id: Number(f.driver_id),
      vehicle_id: Number(f.vehicle_id),
    };
    if (f.escort_id) body.escort_id = Number(f.escort_id);

    try {
      await api(`/etms/trips/${trip.id}/assign`, { method: "PATCH", body });
      onDone();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Allocate Trip #${trip.id} · Compliance & Conflict Gate`}
      onClose={onClose}
      wide
      actions={
        <button
          className="btn"
          style={{
            background: isDriverConflicted || isVehicleConflicted || isCapacityShortage ? "#94a3b8" : "var(--brand)",
            color: "#fff",
            fontWeight: 700,
          }}
          onClick={save}
          disabled={saving || isDriverConflicted || isVehicleConflicted || isCapacityShortage}
        >
          {saving ? "Verifying Compliance…" : "Authorize & Allocate Trip"}
        </button>
      }
    >
      {trip.is_night && (
        <div style={{ background: "#fdf4ff", border: "1px solid #f0abfc", color: "#86198f", padding: "8px 12px", borderRadius: 6, marginBottom: 12, fontSize: 11.5 }}>
          <strong>Night Shift Safety Mandate:</strong> Security Escort Guard is required if a female employee is the solitary last drop or first pickup.
        </div>
      )}

      {(isDriverConflicted || isVehicleConflicted) && (
        <div style={{ background: "#fef2f2", border: "1px solid #fca5a5", color: "#991b1b", padding: "10px 12px", borderRadius: 6, marginBottom: 12, fontSize: 11.5 }}>
          <strong>Double-Booking Conflict Detected:</strong>
          {isDriverConflicted && (
            <div style={{ marginTop: 2 }}>
              • Chauffeur <strong>{selectedDriver?.name}</strong> is already allocated to Trip #{busyDriverIds.get(Number(f.driver_id))?.id}.
            </div>
          )}
          {isVehicleConflicted && (
            <div style={{ marginTop: 2 }}>
              • Vehicle <strong>{selectedVehicle?.registration_number}</strong> is already allocated to Trip #{busyVehicleIds.get(Number(f.vehicle_id))?.id}.
            </div>
          )}
        </div>
      )}

      {isCapacityShortage && (
        <div style={{ background: "#fffbeb", border: "1px solid #fcd34d", color: "#92400e", padding: "10px 12px", borderRadius: 6, marginBottom: 12, fontSize: 11.5 }}>
          <strong>Capacity Warning:</strong> Trip #{trip.id} has {paxCount} passengers, but selected vehicle only has {selectedVehicle?.seats || 4} seats.
        </div>
      )}

      {err && (
        <div style={{ background: "rgba(217, 54, 62, 0.08)", border: "1px solid rgba(217, 54, 62, 0.2)", color: "var(--bad)", padding: "8px 12px", borderRadius: 6, marginBottom: 12, fontSize: 11.5, fontWeight: 600 }}>
          {err}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div className="field-block">
          <label>Fleet Source</label>
          <select className="etms-select" value={f.cab_source} onChange={(e) => setF({ ...f, cab_source: e.target.value })}>
            <option value="owned">Company Fleet (Owned)</option>
            <option value="vendor">Contracted Vendor Fleet</option>
          </select>
        </div>

        <div className="field-block">
          <label>Security Escort Guard {trip.is_night && <span style={{ color: "red" }}>*</span>}</label>
          <select className="etms-select" value={f.escort_id} onChange={(e) => setF({ ...f, escort_id: e.target.value })}>
            <option value="">None (Daytime shift)</option>
            {listOf(escortsQ.data).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.agency || "Security Guard"})
              </option>
            ))}
          </select>
        </div>

        <div className="field-block">
          <label>Assign Driver *</label>
          <select className="etms-select" value={f.driver_id} onChange={(e) => setF({ ...f, driver_id: e.target.value })}>
            <option value="">-- Choose Driver --</option>
            {listOf(driversQ.data).map((d) => {
              const audit = driversMap.get(d.id);
              const busyTrip = busyDriverIds.get(d.id);
              const isLocked = (audit && !audit.compliant) || !!busyTrip;
              return (
                <option key={d.id} value={d.id} disabled={isLocked}>
                  {busyTrip ? `[BUSY Trip #${busyTrip.id}] ` : isLocked ? "[LOCKED] " : "✓ "}
                  {d.name} · {d.phone_number} {busyTrip ? `(Trip #${busyTrip.id})` : isLocked ? `(${audit.issues.join(", ")})` : "(DL Valid)"}
                </option>
              );
            })}
          </select>
        </div>

        <div className="field-block">
          <label>Assign Vehicle * ({paxCount} Pax to Seat)</label>
          <select className="etms-select" value={f.vehicle_id} onChange={(e) => setF({ ...f, vehicle_id: e.target.value })}>
            <option value="">-- Choose Vehicle --</option>
            {listOf(vehiclesQ.data).map((v) => {
              const audit = vehiclesMap.get(v.id);
              const busyTrip = busyVehicleIds.get(v.id);
              const vSeats = v.seats || 4;
              const isShort = paxCount > vSeats;
              const isLocked = (audit && !audit.compliant) || !!busyTrip;
              return (
                <option key={v.id} value={v.id} disabled={isLocked}>
                  {busyTrip ? `[BUSY Trip #${busyTrip.id}] ` : isLocked ? "[LOCKED] " : isShort ? "[SEATS SHORT] " : "✓ "}
                  {v.registration_number} · {v.brand_model || "Car"} ({vSeats} seats) {busyTrip ? `(Trip #${busyTrip.id})` : isLocked ? `(${audit.issues.join(", ")})` : ""}
                </option>
              );
            })}
          </select>
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================
// FLEET COMPLIANCE AUDITOR MODAL (ZERO CONSUMER EMOJIS)
// ============================================================================
function FleetComplianceAuditModal({ drivers, vehicles, summary, onClose }) {
  const [tab, setTab] = useState("vehicles");

  return (
    <Modal title="Fleet Regulatory &amp; Compliance Audit Radar" onClose={onClose} wide>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
        <div style={{ background: "rgba(30, 142, 90, 0.08)", border: "1px solid rgba(30, 142, 90, 0.15)", padding: 10, borderRadius: 6 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--ok)" }}>DRIVERS COMPLIANCE</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: "var(--ok)", marginTop: 2 }}>
            {summary.compliant_drivers} / {summary.total_drivers} Verified
          </div>
          <div style={{ fontSize: 10.5, color: "var(--ok)" }}>Commercial DL, PSV badge &amp; rest hours</div>
        </div>

        <div style={{ background: "rgba(30, 142, 90, 0.08)", border: "1px solid rgba(30, 142, 90, 0.15)", padding: 10, borderRadius: 6 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--ok)" }}>VEHICLES COMPLIANCE</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: "var(--ok)", marginTop: 2 }}>
            {summary.compliant_vehicles} / {summary.total_vehicles} Verified
          </div>
          <div style={{ fontSize: 10.5, color: "var(--ok)" }}>Commercial RC, Insurance, PUC &amp; Fitness</div>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8 }}>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            onClick={() => setTab("vehicles")}
            className={`fpill ${tab === "vehicles" ? "active" : ""}`}
            style={tab === "vehicles" ? SELECTED_CHIP : undefined}
          >
            Fleet Vehicles ({vehicles.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("drivers")}
            className={`fpill ${tab === "drivers" ? "active" : ""}`}
            style={tab === "drivers" ? SELECTED_CHIP : undefined}
          >
            Drivers Master ({drivers.length})
          </button>
        </div>

        <Link
          to={tab === "vehicles" ? "/core/vehicles" : "/core/drivers"}
          className="btn small ghost"
          style={{ textDecoration: "none", fontSize: 11, fontWeight: 650 }}
        >
          + Add {tab === "vehicles" ? "Vehicle" : "Driver"}
        </Link>
      </div>

      {tab === "vehicles" && (
        <div style={{ maxHeight: 280, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 6 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
            <thead>
              <tr style={{ height: 28, background: "var(--surface-2)", borderBottom: "1px solid var(--line)", fontSize: 10.5, color: "var(--text-3)", textTransform: "uppercase" }}>
                <th style={{ textAlign: "left", padding: "0 8px" }}>Registration</th>
                <th style={{ textAlign: "left", padding: "0 8px" }}>Model</th>
                <th style={{ textAlign: "left", padding: "0 8px" }}>Insurance</th>
                <th style={{ textAlign: "left", padding: "0 8px" }}>PUC</th>
                <th style={{ textAlign: "right", padding: "0 8px" }}>Verdict</th>
              </tr>
            </thead>
            <tbody>
              {vehicles.map((v) => (
                <tr key={v.id} style={{ height: 32, borderBottom: "1px solid var(--line)" }}>
                  <td style={{ padding: "0 8px", fontWeight: 700 }}>{v.registration_number}</td>
                  <td style={{ padding: "0 8px" }}>{v.brand_model} ({v.seats} seats)</td>
                  <td style={{ padding: "0 8px" }}>{v.insurance_expiry || "Valid"}</td>
                  <td style={{ padding: "0 8px" }}>{v.puc_expiry || "Valid"}</td>
                  <td style={{ padding: "0 8px", textAlign: "right" }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: v.compliant ? "#16a34a" : "#dc2626" }}>
                      {v.compliant ? "✓ PERMITTED" : "LOCKED"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "drivers" && (
        <div style={{ maxHeight: 280, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 6 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
            <thead>
              <tr style={{ height: 28, background: "var(--surface-2)", borderBottom: "1px solid var(--line)", fontSize: 10.5, color: "var(--text-3)", textTransform: "uppercase" }}>
                <th style={{ textAlign: "left", padding: "0 8px" }}>Driver Name</th>
                <th style={{ textAlign: "left", padding: "0 8px" }}>Phone</th>
                <th style={{ textAlign: "left", padding: "0 8px" }}>DL Expiry</th>
                <th style={{ textAlign: "right", padding: "0 8px" }}>Verdict</th>
              </tr>
            </thead>
            <tbody>
              {drivers.map((d) => (
                <tr key={d.id} style={{ height: 32, borderBottom: "1px solid var(--line)" }}>
                  <td style={{ padding: "0 8px", fontWeight: 700 }}>{d.name}</td>
                  <td style={{ padding: "0 8px" }}>{d.phone}</td>
                  <td style={{ padding: "0 8px" }}>{d.dl_expiry || "Valid"}</td>
                  <td style={{ padding: "0 8px", textAlign: "right" }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: d.compliant ? "#16a34a" : "#dc2626" }}>
                      {d.compliant ? "✓ PERMITTED" : "LOCKED"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
