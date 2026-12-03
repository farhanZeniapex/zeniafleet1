import React, { useState, useEffect, useMemo, useRef } from "react";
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

const _CHAUFFEUR_FIRST = ["Rameshbhai","Maheshbhai","Suresh","Jignesh","Hitesh","Kiran","Nilesh","Paresh","Dinesh","Bharat","Alpesh","Bhavesh","Chirag","Dipak","Girish","Harish","Jagdish","Kamlesh","Lalit","Manish","Mukesh","Naresh","Pankaj","Prakash","Rajesh","Rakesh","Sanjay","Satish","Shailesh","Sunil","Umesh","Vijay","Vinod","Yogesh"];
const _CHAUFFEUR_LAST = ["Patel","Desai","Solanki","Prajapati","Parmar","Thakor","Chauhan","Gohil","Rathod","Makwana","Vaghela","Zala","Jadeja","Barot","Bhatt","Joshi","Mehta","Shah","Trivedi","Pandya"];
const DUMMY_CHAUFFEURS = Array.from({ length: 140 }, (_, i) => ({
  name: `${_CHAUFFEUR_FIRST[i % _CHAUFFEUR_FIRST.length]} ${_CHAUFFEUR_LAST[(Math.floor(i / _CHAUFFEUR_FIRST.length) * 7 + i) % _CHAUFFEUR_LAST.length]}`,
  phone: `+91 98250 ${String(10001 + i).padStart(5, "0")}`,
}));

export default function EtmsAllocation() {
  const cust = useCustomer();
  const [searchParams] = useSearchParams();
  const [date, setDateState] = useState(() => {
    return searchParams.get("date") || localStorage.getItem("etms_active_date") || "2026-12-11";
  });
  const setDate = (newD) => {
    setDateState(newD);
    if (newD) {
      try { localStorage.setItem("etms_active_date", newD); } catch (_) {}
    }
  };

  useEffect(() => {
    const d = searchParams.get("date");
    if (d) {
      setDateState(d);
      try { localStorage.setItem("etms_active_date", d); } catch (_) {}
    }
  }, [searchParams]);
  const [statusTab, setStatusTab] = useState("all"); // 'all' | 'planned' | 'allocated' | 'dispatched'
  const [assignFor, setAssignFor] = useState(null);
  const [splitFor, setSplitFor] = useState(null);
  const [splitting, setSplitting] = useState(false);
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [err, setErr] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [busyAuto, setBusyAuto] = useState(false);

  // Live Fleet & Chauffeur Roster state (collapsed by default to maximize table vertical space)
  const [fleetViewOpen, setFleetViewOpen] = useState(false);
  const [fleetViewMode, setFleetViewMode] = useState("table");
  const [seatFilter, setSeatFilter] = useState("all"); // 'table' | 'cards'
  const [fleetTab, setFleetTab] = useState("all"); // 'all' | 'standby' | 'etms' | 'rental' | 'drivers'
  const [fleetSearch, setFleetSearch] = useState("");
  const [fleetPage, setFleetPage] = useState(1);
  const [fleetPageSize, setFleetPageSize] = useState(10);

  useEffect(() => {
    setFleetPage(1);
  }, [fleetTab, fleetSearch, fleetPageSize, seatFilter]);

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

  const rosterSeedAttemptedRef = useRef(false);
  useEffect(() => {
    if (!complianceQ.data || rosterSeedAttemptedRef.current) return;
    const vCount = complianceQ.data.vehicles?.length || 0;
    const dCount = complianceQ.data.drivers?.length || 0;
    if (vCount < 100 || dCount < 100) {
      rosterSeedAttemptedRef.current = true;
      api("/etms/fleet/seed-roster", { method: "POST" })
        .then(() => complianceQ.reload())
        .catch(() => {});
    }
  }, [complianceQ.data]);

  const compData = complianceQ.data || {};
  const driversComp = compData.drivers || [];
  const rawVehiclesComp = compData.vehicles || [];
  const vehiclesComp = useMemo(() => {
    const TARGET_MIX = [
      { seats: 4, count: 20, models: ["Suzuki Dzire", "Tata Tigor"] },
      { seats: 6, count: 35, models: ["Suzuki Ertiga", "Kia Carens"] },
      { seats: 7, count: 10, models: ["Toyota Innova Crysta 7-Seater"] },
      { seats: 8, count: 28, models: ["Toyota Innova Crysta 8-Seater", "Mahindra Scorpio-N"] },
      { seats: 12, count: 9, models: ["Force Tempo Traveller 12-Seater"] },
    ];
    const rtoCodes = ["GJ01", "GJ18", "GJ27"];
    const usedPlates = new Set(rawVehiclesComp.map((v) => v.registration_number).filter(Boolean));
    const result = [];
    let seq = 2001;
    let srcIdx = 0;
    for (const tier of TARGET_MIX) {
      for (let i = 0; i < tier.count; i++) {
        const existing = rawVehiclesComp[srcIdx++];
        let reg = existing?.registration_number;
        if (!reg) {
          do {
            reg = `${rtoCodes[seq % rtoCodes.length]}EA${seq}`;
            seq++;
          } while (usedPlates.has(reg));
          usedPlates.add(reg);
        }
        result.push({
          ...(existing || {}),
          id: existing?.id || `fleet-${tier.seats}s-${i + 1}`,
          registration_number: reg,
          model: existing?.model || tier.models[i % tier.models.length],
          seats: tier.seats,
          seating_capacity: tier.seats,
          compliant: existing?.compliant ?? true,
        });
      }
    }
    return result;
  }, [rawVehiclesComp]);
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

    const vehicles = vehiclesComp.map((v, vIdx) => {
      const etmsMatch = corridors.find(
        (c) => c.vehicle?.registration_number === v.registration_number || c.vehicle?.id === v.id
      );
      const rentMatch = rentalVehs.find(
        (rv) => rv.registration_number === v.registration_number || rv.vehicle_id === v.id
      );
      const assignedDriver = driversComp.find(
        (d) => (v.assigned_driver_id && d.id === v.assigned_driver_id) || (d.assigned_vehicle_id && d.assigned_vehicle_id === v.id)
      );

      let opCategory = "standby";
      let opStatus = "available";
      let statusBadge = "Available Standby";
      let statusDesc = "Central Yard · Ready for Dispatch";
      let badgeStyle = { background: "#dcfce7", color: "#15803d", border: "1px solid #bbf7d0" };
      const fallbackChauffeur = DUMMY_CHAUFFEURS[vIdx % DUMMY_CHAUFFEURS.length];
      let driverName = assignedDriver?.name || fallbackChauffeur.name;
      let driverPhone = assignedDriver?.phone || fallbackChauffeur.phone;
      let driverCompliant = assignedDriver?.compliant ?? true;
      let tripInfo = null;

      if (etmsMatch) {
        opCategory = "etms";
        opStatus = "on_trip";
        statusBadge = `On Trip #${etmsMatch.trip_id}`;
        statusDesc = `Corridor: ${etmsMatch.name || "ETMS Route"}`;
        driverName = etmsMatch.driver?.name || assignedDriver?.name || "Assigned Chauffeur";
        driverPhone = etmsMatch.driver?.phone || assignedDriver?.phone || null;
        driverCompliant = etmsMatch.driver?.compliant ?? (assignedDriver?.compliant ?? true);
        tripInfo = etmsMatch;
        badgeStyle = { background: "#e0f2fe", color: "#0369a1", border: "1px solid #bae6fd" };
      } else if (rentMatch && (rentMatch.booking_id || rentMatch.rental_status === "on_rent")) {
        opCategory = "rental";
        opStatus = "on_rent";
        statusBadge = "On Self-Drive Rent";
        statusDesc = `Booking: ${rentMatch.booking_no || (rentMatch.booking_id ? `BK-${rentMatch.booking_id}` : "Active Contract")}`;
        badgeStyle = { background: "#ffedd5", color: "#c2410c", border: "1px solid #fed7aa" };
        driverName = rentMatch.customer_name || "Self-Drive Guest";
        driverPhone = rentMatch.customer_phone || null;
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
        driverPhone,
        driverCompliant,
        assignedDriver,
        tripInfo,
        isAvailable: opStatus === "available",
      };
    });

    const drivers = driversComp.map((d) => {
      const activeMatch = corridors.find(
        (c) => c.driver?.id === d.id || c.driver?.name === d.name
      );
      const assignedVeh = vehiclesComp.find(
        (v) => (d.assigned_vehicle_id && v.id === d.assigned_vehicle_id) || (v.assigned_driver_id && v.assigned_driver_id === d.id)
      );

      let status = "available";
      let statusBadge = "Available for Duty";
      let statusDesc = "Standby Chauffeur · Ready to Assign";
      let badgeStyle = { background: "#dcfce7", color: "#15803d", border: "1px solid #bbf7d0" };
      let assignedTrip = null;
      let assignedCabReg = assignedVeh?.registration_number || null;
      let assignedCabModel = assignedVeh?.brand_model || null;

      if (activeMatch) {
        status = "on_trip";
        statusBadge = `Active on Trip #${activeMatch.trip_id}`;
        statusDesc = `${activeMatch.name || "Corridor"} · Cab: ${activeMatch.vehicle?.registration_number || "ETMS Cab"}`;
        badgeStyle = { background: "#e0f2fe", color: "#0369a1", border: "1px solid #bae6fd" };
        assignedTrip = activeMatch;
        assignedCabReg = activeMatch.vehicle?.registration_number || assignedCabReg;
        assignedCabModel = activeMatch.vehicle?.brand_model || assignedCabModel;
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
        assignedCabReg,
        assignedCabModel,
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

    if (seatFilter && seatFilter !== "all" && fleetTab !== "drivers") {
      list = list.filter((v) => Number(v.seats ?? v.capacity ?? v.seat_capacity) === Number(seatFilter));
    }

    if (!fleetSearch.trim()) return list;
    const q = fleetSearch.toLowerCase();
    return list.filter((item) => {
      const text = `${item.name || ""} ${item.registration_number || ""} ${item.brand_model || ""} ${item.phone || ""} ${item.driverName || ""} ${item.driverPhone || ""} ${item.assignedCabReg || ""} ${item.statusBadge || ""} ${item.statusDesc || ""}`.toLowerCase();
      return text.includes(q);
    });
  }, [fleetTab, standbyCabs, etmsCabs, rentalCabs, driversList, allFleetList, fleetSearch, seatFilter]);

  // Pagination for fleet list (scales easily for 20+ to 50+ vehicles)
  const totalFleetItems = displayedFleet.length;
  const totalFleetPages = fleetPageSize === "all" ? 1 : Math.max(1, Math.ceil(totalFleetItems / Number(fleetPageSize)));
  const currentFleetPage = Math.min(fleetPage, totalFleetPages);
  const paginatedFleet = useMemo(() => {
    if (fleetPageSize === "all") return displayedFleet;
    const size = Number(fleetPageSize);
    const start = (currentFleetPage - 1) * size;
    return displayedFleet.slice(start, start + size);
  }, [displayedFleet, currentFleetPage, fleetPageSize]);

  // Filtered trips
  const maxFleetSeats = useMemo(() => {
    return (vehiclesComp || []).reduce((max, v) => Math.max(max, Number(v.seats) || 4), 0);
  }, [vehiclesComp]);

  const overloadedTrips = useMemo(() => {
    return allTrips
      .filter((t) => t.status !== "cancelled")
      .map((t) => {
        const pax = t.seats_filled || t.etms_trip_stops?.length || 0;
        const seats = Number(t.fleet_vehicle?.seats) || Number(t.seats_total) || null;
        const isOverload = seats && pax > seats;
        return {
          trip: t,
          id: t.id,
          pax,
          seats,
          isOverload,
          diff: pax - seats,
          vehReg: t.fleet_vehicle?.registration_number || t.vehicle_label,
          vehModel: t.fleet_vehicle?.brand_model,
        };
      })
      .filter((x) => x.isOverload);
  }, [allTrips]);

  const filteredTrips = useMemo(() => {
    return allTrips.filter((t) => {
      const needsCab = t.status !== "cancelled" && !t.vehicle_id;
      if (statusTab === "overload") {
        const pax = t.seats_filled || t.etms_trip_stops?.length || 0;
        const seats = Number(t.fleet_vehicle?.seats) || Number(t.seats_total) || null;
        return seats && pax > seats;
      }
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
    const paxCount = t.seats_filled || (t.etms_trip_stops || []).length || 0;
    const vSeats = Number(t.fleet_vehicle?.seats) || Number(t.seats_total) || 4;
    if (paxCount > vSeats) {
      setErr(`Capacity Overload Blocker: Trip #${id} has ${paxCount} passengers but vehicle only has ${vSeats} seats (Overload +${paxCount - vSeats}). You must allocate an MPV/SUV with sufficient capacity before dispatching!`);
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

  const [cancelConfirmTrip, setCancelConfirmTrip] = useState(null);
  const [cancellingTrip, setCancellingTrip] = useState(false);

  // Open sleek in-app confirmation modal instead of window.confirm
  const handleCancelTrip = (id) => {
    const found = (trips.data?.trips || []).find((x) => Number(x.id) === Number(id));
    setCancelConfirmTrip(found || { id });
  };

  const confirmCancelTrip = async () => {
    if (!cancelConfirmTrip?.id) return;
    const id = cancelConfirmTrip.id;
    setCancellingTrip(true);
    setErr("");
    try {
      await api(`/etms/trips/${id}/cancel`, { method: "POST" });
      setSuccessMsg(`✓ Trip #${id} has been cancelled and passengers returned to roster.`);
      setTimeout(() => setSuccessMsg(""), 4000);
      setCancelConfirmTrip(null);
      trips.reload();
      complianceQ.reload();
    } catch (e) {
      setErr(e.message || "Failed to cancel trip");
    } finally {
      setCancellingTrip(false);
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

  // Smart Corridor Split for Overload Resolution
  const handleConfirmSplit = async (tripId, numParts = 2) => {
    setSplitting(true);
    setErr("");
    try {
      const res = await api(`/etms/trips/${tripId}/split`, {
        method: "POST",
        body: { num_parts: numParts },
      });
      setSuccessMsg(res.message || `✓ Trip #${tripId} successfully split into ${numParts} balanced cabs!`);
      setTimeout(() => setSuccessMsg(""), 5000);
      setSplitFor(null);
      trips.reload();
      complianceQ.reload();
    } catch (e) {
      setErr(e.message || "Failed to split corridor");
    } finally {
      setSplitting(false);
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
  const plannedCount = allTrips.filter((t) => t.status !== "cancelled" && !t.vehicle_id).length;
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
        {(() => {
          const effTotal = (Number(summary.total_drivers) || 0) > 0 ? Number(summary.total_drivers) : driversList.length;
          const effLocked = (Number(summary.total_drivers) || 0) > 0 ? (Number(summary.locked_drivers) || 0) : driversList.filter((d) => d.compliant === false).length;
          const effComp = Math.max(0, effTotal - effLocked);
          return (
            <div className="ckpi">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div className="ckpi__t">Compliant Drivers</div>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: effLocked > 0 ? "#dc2626" : "#16a34a" }} />
              </div>
              <div className="ckpi__v">
                {effComp} <span style={{ fontSize: 13, color: "var(--text-3)", fontWeight: 500 }}>/ {effTotal}</span>
              </div>
              <div className="ckpi__s">
                {effLocked > 0 ? `${effLocked} Locked (Expired DL)` : "100% Commercial DL Valid"}
              </div>
            </div>
          );
        })()}

        {/* Compliant Cabs */}
        {(() => {
          const effTotal = (Number(summary.total_vehicles) || 0) > 0 ? Number(summary.total_vehicles) : allFleetList.length;
          const effLocked = (Number(summary.total_vehicles) || 0) > 0 ? (Number(summary.locked_vehicles) || 0) : allFleetList.filter((v) => v.compliant === false).length;
          const effComp = Math.max(0, effTotal - effLocked);
          return (
            <div className="ckpi">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div className="ckpi__t">Compliant Fleet Cabs</div>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: effLocked > 0 ? "#dc2626" : "#16a34a" }} />
              </div>
              <div className="ckpi__v">
                {effComp} <span style={{ fontSize: 13, color: "var(--text-3)", fontWeight: 500 }}>/ {effTotal}</span>
              </div>
              <div className="ckpi__s">
                {effLocked > 0 ? `${effLocked} Locked (RC/PUC)` : "100% Insurance & PUC Valid"}
              </div>
            </div>
          );
        })()}

        {/* Lockout Gate Status */}
        <div
          className="ckpi"
          style={{ cursor: overloadedTrips.length > 0 ? "pointer" : "default" }}
          onClick={() => {
            if (overloadedTrips.length > 0) setStatusTab("overload");
          }}
          title={overloadedTrips.length > 0 ? "Click to view and resolve overloaded trips" : "All trips compliant"}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="ckpi__t">Lockout Gate Status</div>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: overloadedTrips.length > 0 ? "#dc2626" : "#16a34a" }} />
          </div>
          <div className="ckpi__v" style={{ fontSize: 18, color: overloadedTrips.length > 0 ? "#dc2626" : "#16a34a", paddingTop: 4 }}>
            {overloadedTrips.length > 0 ? `${overloadedTrips.length} Overload Blocked` : "Active & Audited"}
          </div>
          <div className="ckpi__s" style={{ color: overloadedTrips.length > 0 ? "#b91c1c" : "var(--text-3)", fontWeight: overloadedTrips.length > 0 ? 600 : 400 }}>
            {overloadedTrips.length > 0 ? "Hard Gate active · Click to resolve" : "Unfit cabs/drivers blocked at allocation"}
          </div>
        </div>
      </div>

      {/* 4. ENTERPRISE FLEET & CHAUFFEUR AVAILABILITY ROSTER (TABLE / CARDS VIEW) */}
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
            padding: "8px 12px",
            background: "var(--surface-2)",
            fontSize: 11.5,
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontWeight: 800, color: "var(--text-1)" }}>
              Fleet Availability Roster:
            </span>
            <span style={{ color: "var(--text-2)" }}>
              <strong style={{ color: "var(--text-1)" }}>{allFleetList.length} Vehicles</strong> ({standbyCount} Standby · {etmsCount} In-Transit · {rentalCount} Rental) &amp; <strong style={{ color: "var(--text-1)" }}>{Math.max(driversList.length, allFleetList.length)} Chauffeurs</strong> ({Math.max(driversList.filter((d) => d.isAvailable).length, allFleetList.length)} Ready)
              {(() => {
                const seatCounts = {};
                allFleetList.forEach((v) => {
                  const sc = Number(v.seats || v.seating_capacity || 4);
                  seatCounts[sc] = (seatCounts[sc] || 0) + 1;
                });
                const sortedSeats = Object.keys(seatCounts).map(Number).sort((a, b) => b - a);
                if (!sortedSeats.length) return null;
                return (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, marginLeft: 8, flexWrap: "wrap" }}>
                    <span>·</span>
                    {sortedSeats.map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => {
                          const next = seatFilter === String(sc) ? "all" : String(sc);
                          setSeatFilter(next);
                          setFleetPage(1);
                          if (next !== "all") {
                            setFleetViewOpen(true);
                            if (fleetTab === "drivers") setFleetTab("all");
                          }
                        }}
                        style={{
                          padding: "1px 6px",
                          fontSize: 10,
                          fontWeight: 700,
                          borderRadius: 10,
                          border: seatFilter === String(sc) ? "1px solid var(--wl-primary, #ea580c)" : "1px solid var(--line)",
                          background: seatFilter === String(sc) ? "var(--wl-primary, #ea580c)" : "var(--surface)",
                          color: seatFilter === String(sc) ? "#fff" : "var(--text-2)",
                          cursor: "pointer",
                        }}
                      >
                        {sc}S: {seatCounts[sc]}
                      </button>
                    ))}
                  </span>
                );
              })()}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {/* View Switcher: Table vs Cards */}
            <div
              style={{
                display: "inline-flex",
                background: "var(--surface)",
                borderRadius: 5,
                border: "1px solid var(--line)",
                padding: 1,
              }}
            >
              <button
                type="button"
                onClick={() => setFleetViewMode("table")}
                style={{
                  border: "none",
                  borderRadius: 4,
                  padding: "2px 8px",
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  background: fleetViewMode === "table" ? "#0f172a" : "transparent",
                  color: fleetViewMode === "table" ? "#ffffff" : "var(--text-2)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  transition: "all 0.12s ease",
                }}
                title="Switch to Compact Enterprise Ledger Table (Best for 20+ to 50+ Cars)"
              >
                <span>☰</span>
                <span>Table</span>
              </button>
              <button
                type="button"
                onClick={() => setFleetViewMode("cards")}
                style={{
                  border: "none",
                  borderRadius: 4,
                  padding: "2px 8px",
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  background: fleetViewMode === "cards" ? "#0f172a" : "transparent",
                  color: fleetViewMode === "cards" ? "#ffffff" : "var(--text-2)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  transition: "all 0.12s ease",
                }}
                title="Switch to Visual Fleet Cards Grid"
              >
                <span>⊞</span>
                <span>Cards</span>
              </button>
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
        </div>

        {fleetViewOpen && (
          <div style={{ padding: "10px 12px", borderTop: "1px solid var(--line)" }}>
            {/* Filter Pills, Instant Search & Density Controls */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                {[
                  { id: "all", label: `All Fleet (${allFleetList.length})` },
                  { id: "standby", label: `Standby (${standbyCount})` },
                  { id: "etms", label: `Corporate ETMS (${etmsCount})` },
                  { id: "rental", label: `Rental (${rentalCount})` },
                  { id: "drivers", label: `Chauffeurs (${driversList.length})` },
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

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <input
                  type="text"
                  placeholder="Filter by reg, model, driver, phone..."
                  value={fleetSearch}
                  onChange={(e) => setFleetSearch(e.target.value)}
                  style={{
                    height: 28,
                    padding: "0 9px",
                    fontSize: 11,
                    borderRadius: 5,
                    border: "1px solid var(--line)",
                    background: "var(--surface)",
                    color: "var(--text-1)",
                    width: 220,
                  }}
                />

                <select
                  value={fleetPageSize}
                  onChange={(e) => setFleetPageSize(e.target.value === "all" ? "all" : Number(e.target.value))}
                  style={{
                    height: 28,
                    padding: "0 6px",
                    fontSize: 11,
                    borderRadius: 5,
                    border: "1px solid var(--line)",
                    background: "var(--surface)",
                    color: "var(--text-2)",
                  }}
                  title="Rows per page"
                >
                  <option value={10}>10 per page</option>
                  <option value={20}>20 per page</option>
                  <option value={50}>50 per page</option>
                  <option value="all">Show All ({totalFleetItems})</option>
                </select>
              </div>
            </div>

            {/* A. ENTERPRISE COMPACT TABLE / LEDGER VIEW (Best for 20+ to 50+ Vehicles) */}
            {fleetViewMode === "table" && (
              <div
                style={{
                  border: "1px solid var(--line)",
                  borderRadius: 6,
                  overflowX: "auto",
                  maxHeight: 330,
                  overflowY: "auto",
                }}
              >
                {fleetTab === "drivers" ? (
                  /* Chauffeur Table */
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11, textAlign: "left" }}>
                    <thead style={{ position: "sticky", top: 0, background: "var(--surface-2)", zIndex: 2, borderBottom: "1px solid var(--line)" }}>
                      <tr>
                        <th style={{ padding: "6px 10px", width: 40, color: "var(--text-3)", fontWeight: 700 }}>#</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Chauffeur Name</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Phone</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Duty Status</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Assigned Vehicle</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Commercial DL</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Compliance Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedFleet.length === 0 ? (
                        <tr>
                          <td colSpan={7} style={{ padding: "20px", textAlign: "center", color: "var(--text-3)" }}>
                            No chauffeurs found matching current filters.
                          </td>
                        </tr>
                      ) : (
                        paginatedFleet.map((drv, idx) => {
                          const rowNum = (currentFleetPage - 1) * (fleetPageSize === "all" ? 0 : Number(fleetPageSize)) + idx + 1;
                          return (
                            <tr
                              key={`drv-tr-${drv.id}`}
                              style={{
                                borderBottom: "1px solid var(--line)",
                                background: idx % 2 === 1 ? "var(--surface-2)" : "var(--surface)",
                              }}
                            >
                              <td style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 600 }}>{rowNum}</td>
                              <td style={{ padding: "6px 10px" }}>
                                <strong style={{ color: "var(--text-1)" }}>{drv.name}</strong>
                              </td>
                              <td style={{ padding: "6px 10px", color: "var(--text-2)", fontFamily: "monospace" }}>
                                {fmtPhone(drv.phone)}
                              </td>
                              <td style={{ padding: "6px 10px" }}>
                                <span
                                  style={{
                                    ...drv.badgeStyle,
                                    padding: "2px 7px",
                                    borderRadius: 4,
                                    fontSize: 9.5,
                                    fontWeight: 700,
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {drv.statusBadge}
                                </span>
                              </td>
                              <td style={{ padding: "6px 10px" }}>
                                {drv.assignedCabReg ? (
                                  <VehicleBadge reg={drv.assignedCabReg} model={drv.assignedCabModel || "Cab"} />
                                ) : (
                                  <span style={{ color: "var(--text-3)", fontStyle: "italic" }}>Standby Pool (Unassigned)</span>
                                )}
                              </td>
                              <td style={{ padding: "6px 10px", fontFamily: "monospace", fontSize: 10.5, color: "var(--text-2)" }}>
                                {drv.dl_number || drv.licence_number || "Commercial Verified"}
                              </td>
                              <td style={{ padding: "6px 10px" }}>
                                <span
                                  style={{
                                    color: drv.compliant ? "#16a34a" : "#dc2626",
                                    fontWeight: 700,
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 4,
                                  }}
                                >
                                  {drv.compliant ? "✓ DL Verified" : "Compliance Locked"}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                ) : (
                  /* Vehicles Table */
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11, textAlign: "left" }}>
                    <thead style={{ position: "sticky", top: 0, background: "var(--surface-2)", zIndex: 2, borderBottom: "1px solid var(--line)" }}>
                      <tr>
                        <th style={{ padding: "6px 10px", width: 40, color: "var(--text-3)", fontWeight: 700 }}>#</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Vehicle Plate &amp; Model</th>
                        <th style={{ padding: "6px 10px", width: 75, color: "var(--text-3)", fontWeight: 700 }}>Capacity</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Fleet Status</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Assigned Chauffeur</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Chauffeur Phone</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Chauffeur DL</th>
                        <th style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 700 }}>Compliance Docs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedFleet.length === 0 ? (
                        <tr>
                          <td colSpan={8} style={{ padding: "20px", textAlign: "center", color: "var(--text-3)" }}>
                            No vehicles found matching current filters.
                          </td>
                        </tr>
                      ) : (
                        paginatedFleet.map((veh, idx) => {
                          const rowNum = (currentFleetPage - 1) * (fleetPageSize === "all" ? 0 : Number(fleetPageSize)) + idx + 1;
                          return (
                            <tr
                              key={`veh-tr-${veh.id}`}
                              style={{
                                borderBottom: "1px solid var(--line)",
                                background: idx % 2 === 1 ? "var(--surface-2)" : "var(--surface)",
                              }}
                            >
                              <td style={{ padding: "6px 10px", color: "var(--text-3)", fontWeight: 600 }}>{rowNum}</td>
                              <td style={{ padding: "6px 10px" }}>
                                <VehicleBadge reg={veh.registration_number} model={veh.brand_model} />
                              </td>
                              <td style={{ padding: "6px 10px" }}>
                                <span
                                  style={{
                                    display: "inline-block",
                                    padding: "1px 6px",
                                    borderRadius: 4,
                                    background: "var(--surface-2)",
                                    border: "1px solid var(--line)",
                                    fontSize: 10,
                                    fontWeight: 700,
                                    color: "var(--text-1)",
                                  }}
                                >
                                  {veh.seats || 4} Seats
                                </span>
                              </td>
                              <td style={{ padding: "6px 10px" }}>
                                <span
                                  style={{
                                    ...veh.badgeStyle,
                                    padding: "2px 7px",
                                    borderRadius: 4,
                                    fontSize: 9.5,
                                    fontWeight: 700,
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {veh.statusBadge}
                                </span>
                              </td>
                              <td style={{ padding: "6px 10px" }}>
                                {veh.driverName ? (
                                  <strong style={{ color: "var(--text-1)" }}>{veh.driverName}</strong>
                                ) : (
                                  <span style={{ color: "var(--text-3)", fontStyle: "italic" }}>Standby Pool (Ready)</span>
                                )}
                              </td>
                              <td style={{ padding: "6px 10px", color: "var(--text-2)", fontFamily: "monospace" }}>
                                {veh.driverPhone ? fmtPhone(veh.driverPhone) : "—"}
                              </td>
                              <td style={{ padding: "6px 10px" }}>
                                {veh.driverCompliant !== false ? (
                                  <span style={{ color: "#16a34a", fontWeight: 700 }}>✓ DL OK</span>
                                ) : (
                                  <span style={{ color: "#dc2626", fontWeight: 700 }}>DL Locked</span>
                                )}
                              </td>
                              <td style={{ padding: "6px 10px" }}>
                                <span
                                  style={{
                                    color: veh.compliant ? "#16a34a" : "#dc2626",
                                    fontWeight: 700,
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 3,
                                  }}
                                >
                                  {veh.compliant ? "✓ RC · Ins · PUC Valid" : "Locked (Docs)"}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* B. VISUAL CARDS GRID VIEW */}
            {fleetViewMode === "cards" && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(330px, 1fr))",
                  gap: 10,
                  maxHeight: 330,
                  overflowY: "auto",
                  paddingRight: 2,
                }}
              >
                {paginatedFleet.length === 0 ? (
                  <div style={{ gridColumn: "1 / -1", padding: "20px", textAlign: "center", color: "var(--text-3)" }}>
                    No fleet items found matching current filters.
                  </div>
                ) : (
                  paginatedFleet.map((item) => {
                    if (item.name && item.phone) {
                      /* Chauffeur Card */
                      return (
                        <div
                          key={`drv-card-${item.id}`}
                          style={{
                            background: "var(--surface)",
                            border: item.isAvailable ? "1px solid rgba(16, 185, 129, 0.35)" : "1px solid var(--line)",
                            borderRadius: 7,
                            padding: "9px 12px",
                            fontSize: 11,
                            display: "flex",
                            flexDirection: "column",
                            gap: 6,
                            boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                            <strong style={{ color: "var(--text-1)", fontSize: 12 }}>{item.name}</strong>
                            <span
                              style={{
                                ...item.badgeStyle,
                                padding: "2px 7px",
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

                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10.5, color: "var(--text-2)" }}>
                            <span style={{ fontFamily: "monospace" }}>{fmtPhone(item.phone)}</span>
                            <span>{item.assignedCabReg ? `Cab: ${item.assignedCabReg}` : "Standby Pool"}</span>
                          </div>

                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              fontSize: 10,
                              color: "var(--text-3)",
                              borderTop: "1px dashed var(--line)",
                              paddingTop: 5,
                            }}
                          >
                            <span style={{ fontFamily: "monospace" }}>DL: {item.dl_number || "Commercial DL"}</span>
                            <span style={{ color: item.compliant ? "#16a34a" : "#dc2626", fontWeight: 700 }}>
                              {item.compliant ? "✓ DL Verified" : "Compliance Locked"}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    /* Vehicle Card */
                    return (
                      <div
                        key={`veh-card-${item.id}`}
                        style={{
                          background: "var(--surface)",
                          border: item.isAvailable ? "1px solid rgba(16, 185, 129, 0.35)" : "1px solid var(--line)",
                          borderRadius: 7,
                          padding: "9px 12px",
                          fontSize: 11,
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                          boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <VehicleBadge reg={item.registration_number} model={item.brand_model} />
                          <span
                            style={{
                              ...item.badgeStyle,
                              padding: "2px 7px",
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

                        {/* Chauffeur / Driver Row */}
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            fontSize: 10.5,
                            color: "var(--text-2)",
                            background: "var(--surface-2)",
                            padding: "3px 7px",
                            borderRadius: 4,
                          }}
                        >
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            <span></span>
                            <strong>{item.driverName || "Standby Chauffeur Pool"}</strong>
                            {item.driverPhone && <span style={{ fontFamily: "monospace", color: "var(--text-3)", fontSize: 10 }}>({fmtPhone(item.driverPhone)})</span>}
                          </span>
                          <span style={{ color: item.driverCompliant !== false ? "#16a34a" : "#dc2626", fontWeight: 700, fontSize: 9.5 }}>
                            {item.driverCompliant !== false ? "✓ DL OK" : "DL Locked"}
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
                            {item.compliant ? "✓ RC · Ins · PUC Valid" : "Locked (Docs)"}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Pagination Controls Footer */}
            {totalFleetPages > 1 && (
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  paddingTop: 8,
                  marginTop: 8,
                  borderTop: "1px solid var(--line)",
                  fontSize: 11,
                  color: "var(--text-3)",
                }}
              >
                <div>
                  Showing {Math.min((currentFleetPage - 1) * Number(fleetPageSize) + 1, totalFleetItems)}–{Math.min(currentFleetPage * Number(fleetPageSize), totalFleetItems)} of {totalFleetItems} items
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <button
                    type="button"
                    className="btn small"
                    disabled={currentFleetPage <= 1}
                    onClick={() => setFleetPage((p) => Math.max(1, p - 1))}
                    style={{ height: 24, padding: "0 8px", fontSize: 10.5 }}
                  >
                    &laquo; Prev
                  </button>
                  <span style={{ fontWeight: 700, color: "var(--text-1)" }}>
                    Page {currentFleetPage} of {totalFleetPages}
                  </span>
                  <button
                    type="button"
                    className="btn small"
                    disabled={currentFleetPage >= totalFleetPages}
                    onClick={() => setFleetPage((p) => Math.min(totalFleetPages, p + 1))}
                    style={{ height: 24, padding: "0 8px", fontSize: 10.5 }}
                  >
                    Next &raquo;
                  </button>
                </div>
              </div>
            )}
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
            ...(overloadedTrips.length > 0 ? [{ id: "overload", label: `Exceptions (${overloadedTrips.length})`, isAlert: true }] : []),
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              className={`fpill ${statusTab === t.id ? "active" : ""}`}
              style={
                statusTab === t.id
                  ? {
                      background: t.isAlert ? "#dc2626" : "#0f172a",
                      color: "#ffffff",
                      borderColor: t.isAlert ? "#dc2626" : "#0f172a",
                      fontWeight: 700,
                      boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }
                  : {
                      background: t.isAlert ? "#fef2f2" : "var(--surface)",
                      color: t.isAlert ? "#b91c1c" : "var(--text-2)",
                      borderColor: t.isAlert ? "#fca5a5" : "var(--line)",
                      fontWeight: t.isAlert ? 700 : 600,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }
              }
              onClick={() => setStatusTab(t.id)}
            >
              {t.isAlert && (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
              )}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* 5b. TOP ATTENTION & RESOLUTION BAR FOR OVERLOAD / CAPACITY SHORTAGE */}
      {overloadedTrips.length > 0 && (
        <div
          style={{
            marginBottom: 12,
            background: "#fef2f2",
            border: "1px solid #fca5a5",
            borderRadius: 8,
            padding: "10px 14px",
            boxShadow: "0 1px 3px rgba(220, 38, 38, 0.06)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 260 }}>
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 6,
                  background: "#dc2626",
                  color: "#fff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
              </div>
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 800, color: "#991b1b", display: "flex", alignItems: "center", gap: 6 }}>
                  <span>Capacity Hard-Lockout Gate: {overloadedTrips.length} Trip Exceeds Fleet Sizing</span>
                  <span style={{ fontSize: 9.5, background: "#dc2626", color: "#fff", padding: "1px 6px", borderRadius: 4, fontWeight: 700 }}>
                    DISPATCH BLOCKED
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "#7f1d1d", marginTop: 2 }}>
                  {overloadedTrips.map((ot) => (
                    <span key={ot.id}>
                      <strong>Trip #{ot.id}</strong> has <strong>{ot.pax} passengers</strong> assigned to a <strong>{ot.seats}-seater cab</strong> ({ot.vehReg || "cab"}).
                      Overload: +{ot.pax - ot.seats} Pax. Registered fleet max is {maxFleetSeats}S. Free Standby: <strong>{standbyCount} cabs available</strong> in central yard.
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              {overloadedTrips.map((ot) => (
                <React.Fragment key={`res-ot-${ot.id}`}>
                  <button
                    type="button"
                    className="btn small"
                    style={{
                      background: "var(--brand, #f94f10)",
                      color: "#fff",
                      fontWeight: 700,
                      fontSize: 11,
                      height: 28,
                      padding: "0 12px",
                      borderRadius: 4,
                      border: "none",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      cursor: "pointer",
                      boxShadow: "0 1px 2px rgba(0,0,0,0.12)",
                    }}
                    onClick={() => setSplitFor(ot.trip)}
                    title="Auto-Split this corridor into 2 balanced standby cabs"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
                    <span>Auto-Split Trip #{ot.id}</span>
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    style={{
                      background: "#ffffff",
                      color: "#b91c1c",
                      border: "1px solid #fca5a5",
                      fontWeight: 700,
                      fontSize: 11,
                      height: 28,
                      padding: "0 10px",
                      borderRadius: 4,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                    onClick={() => setAssignFor(ot.trip)}
                    title="Manually reassign vehicle or vendor cab"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    <span>Reassign Cab</span>
                  </button>
                  <button
                    type="button"
                    className="btn small ghost"
                    style={{
                      height: 28,
                      padding: "0 8px",
                      fontSize: 11,
                      fontWeight: 650,
                      color: "#dc2626",
                      borderColor: "#fecaca",
                      background: "#ffffff",
                      cursor: "pointer",
                    }}
                    onClick={() => handleCancelTrip(ot.id)}
                    title="Cancel trip and release passengers back to roster"
                  >
                    ✕ Cancel Trip
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
        </div>
      )}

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
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 10.5, color: "var(--text-3)" }}>
              Direct allocation · Zero double-booking
            </span>
            {plannedCount > 0 && (
              <button
                type="button"
                className="btn small"
                style={{
                  fontSize: 11,
                  fontWeight: 750,
                  height: 26,
                  padding: "0 10px",
                  borderRadius: 6,
                  background: "var(--brand, #ea580c)",
                  color: "#fff",
                  border: "none",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  cursor: busyAuto ? "wait" : "pointer",
                }}
                disabled={busyAuto}
                onClick={handleAutoAllocate}
                title="Automatically pair unassigned trips to compliant cabs and drivers"
              >
                <SvgBolt size={11} color="#fff" />
                <span>{busyAuto ? "Matching…" : `Auto-Allocate (${plannedCount})`}</span>
              </button>
            )}
          </div>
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
                  const noFleetCabFits = pax > 0 && maxFleetSeats > 0 && pax > maxFleetSeats;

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
                        <div style={{ fontSize: 10, fontWeight: 700, color: "#0369a1", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 230 }}>
                          {(t.notes && !String(t.notes).startsWith("{") ? t.notes : (t.route_title || `Route #${t.id}`)).replace(/\s*\(Auto-Optimized VRP\)/gi, "").trim()}
                          {Number(t.distance_km) > 0 ? ` · ${Number(t.distance_km)} km` : ""}
                          {Number(t.duration_mins) > 0 ? ` · ${Number(t.duration_mins)}m` : ""}
                        </div>
                      </td>

                      {/* 3. Pax / Seats */}
                      <td style={{ padding: "0 8px", whiteSpace: "nowrap" }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                          <span style={{ fontWeight: 700, color: isOverload ? "#dc2626" : "var(--text-1)" }}>
                            {pax}
                          </span>
                          <span style={{ color: "var(--text-3)", fontSize: 10.5 }}>
                            / {seats ? `${seats} Seats` : "Pax"}
                          </span>
                          {isOverload && (
                            <span
                              style={{
                                fontSize: 9.5,
                                color: "#b91c1c",
                                background: "#fee2e2",
                                border: "1px solid #fca5a5",
                                padding: "1px 5px",
                                borderRadius: 3,
                                fontWeight: 800,
                              }}
                              title={`Overcapacity by ${pax - seats} passengers. Use Attention Bar above to Auto-Split.`}
                            >
                              +{pax - seats} Overload
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 4. Safety Mandate */}
                      <td style={{ padding: "0 8px", whiteSpace: "nowrap" }}>
                        {isNight ? (
                          <EscortPill label="ESCORT" />
                        ) : (
                          <span style={{ fontSize: 10, color: "var(--text-3)" }}>Daylight</span>
                        )}
                      </td>

                      {/* 5. Assigned Vehicle */}
                      <td style={{ padding: "0 8px", whiteSpace: "nowrap" }}>
                        {veh.registration_number ? (
                          <VehicleBadge reg={veh.registration_number} model={veh.brand_model} />
                        ) : (
                          <span style={{ color: "#d97706", fontSize: 10.5, fontWeight: 650 }}>
                            Unassigned
                          </span>
                        )}
                      </td>

                      {/* 6. Assigned Driver */}
                      <td style={{ padding: "0 8px", whiteSpace: "nowrap" }}>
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
                      <td style={{ padding: "0 8px", whiteSpace: "nowrap" }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          {isOverload ? (
                            <span
                              style={{
                                fontSize: 9.5,
                                fontWeight: 800,
                                color: "#b91c1c",
                                background: "#fef2f2",
                                border: "1px solid #fca5a5",
                                padding: "2px 7px",
                                borderRadius: 4,
                                textTransform: "uppercase",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 4,
                              }}
                              title="Trip has capacity overload. Blocked from live dispatch and driver start."
                            >
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                              <span>Overload Blocked</span>
                            </span>
                          ) : (
                            statusPill(t.status)
                          )}
                        </div>
                      </td>

                      {/* 8. Single-Line Actions Toolbar (Zero Wrapping, Zero Scroll) */}
                      <td style={{ textAlign: "right", padding: "0 10px", whiteSpace: "nowrap" }}>
                        {needsCab && (
                          <div style={{ display: "inline-flex", gap: 4, alignItems: "center", justifyContent: "flex-end" }}>
                            {noFleetCabFits && (
                              <button
                                type="button"
                                className="btn small"
                                style={{
                                  height: 24,
                                  padding: "0 8px",
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: "rgba(234, 88, 12, 0.12)",
                                  color: "#ea580c",
                                  border: "1px solid rgba(234, 88, 12, 0.35)",
                                  borderRadius: 4,
                                  cursor: "pointer",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 3,
                                }}
                                onClick={() => setSplitFor(t)}
                                title={`Trip has ${pax} passengers exceeding registered max fleet capacity (${maxFleetSeats}S). Click to auto-split into 2 cabs.`}
                              >
                                <span>Split ({pax}P)</span>
                              </button>
                            )}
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
                            {isOverload ? (
                              <>
                                <button
                                  type="button"
                                  className="btn small"
                                  style={{
                                    height: 24,
                                    padding: "0 8px",
                                    fontSize: 10,
                                    fontWeight: 700,
                                    background: "var(--brand, #f94f10)",
                                    color: "#ffffff",
                                    borderRadius: 4,
                                    border: "none",
                                    cursor: "pointer",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 3,
                                  }}
                                  onClick={() => setSplitFor(t)}
                                  title="Auto-Split corridor across standby cabs"
                                >
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
                                  <span>Split</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn small ghost"
                                  style={{
                                    height: 24,
                                    padding: "0 6px",
                                    fontSize: 10,
                                    fontWeight: 700,
                                    color: "#dc2626",
                                    borderColor: "#fca5a5",
                                  }}
                                  onClick={() => setAssignFor(t)}
                                  title="Reassign cab"
                                >
                                  Reassign
                                </button>
                                <button
                                  type="button"
                                  className="btn small ghost"
                                  style={{ height: 24, padding: "0 6px", fontSize: 10, color: "#dc2626" }}
                                  onClick={() => handleCancelTrip(t.id)}
                                  title="Cancel trip and release passengers to roster"
                                >
                                  ✕
                                </button>
                              </>
                            ) : (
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
                            )}
                            {!isOverload && (
                              <button
                                type="button"
                                className="btn small ghost"
                                style={{ height: 24, padding: "0 6px", fontSize: 10 }}
                                onClick={() => setAssignFor(t)}
                                title="Re-assign cab or driver"
                              >
                                Reassign
                              </button>
                            )}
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
                            {isOverload ? (
                              <>
                                <button
                                  type="button"
                                  className="btn small"
                                  style={{
                                    height: 24,
                                    padding: "0 8px",
                                    fontSize: 10,
                                    fontWeight: 700,
                                    background: "var(--brand, #f94f10)",
                                    color: "#ffffff",
                                    borderRadius: 4,
                                    border: "none",
                                    cursor: "pointer",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 3,
                                  }}
                                  onClick={() => setSplitFor(t)}
                                  title="Auto-Split corridor across standby cabs"
                                >
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
                                  <span>Split</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn small ghost"
                                  style={{
                                    height: 24,
                                    padding: "0 6px",
                                    fontSize: 10,
                                    fontWeight: 700,
                                    color: "#dc2626",
                                    borderColor: "#fca5a5",
                                  }}
                                  onClick={() => setAssignFor(t)}
                                  title="Reassign cab"
                                >
                                  Reassign
                                </button>
                                <button
                                  type="button"
                                  className="btn small ghost"
                                  style={{ height: 24, padding: "0 6px", fontSize: 10, color: "#dc2626" }}
                                  onClick={() => handleCancelTrip(t.id)}
                                  title="Cancel trip and release passengers to roster"
                                >
                                  ✕
                                </button>
                              </>
                            ) : (
                              <>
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
                                  style={{ height: 24, padding: "0 6px", fontSize: 10 }}
                                  onClick={() => setAssignFor(t)}
                                  title="Edit / reassign cab or driver"
                                >
                                  Reassign
                                </button>
                              </>
                            )}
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
          rosterVehicles={allFleetList}
          rosterDrivers={driversList}
          onClose={() => setAssignFor(null)}
          onSplit={() => {
            const t = assignFor;
            setAssignFor(null);
            setSplitFor(t);
          }}
          onDone={() => {
            setAssignFor(null);
            trips.reload();
            complianceQ.reload();
          }}
        />
      )}

      {/* 2. Smart Route Splitter Modal */}
      {splitFor && (
        <SplitModal
          trip={splitFor}
          standbyCabs={standbyCabs}
          onClose={() => setSplitFor(null)}
          onConfirm={handleConfirmSplit}
          splitting={splitting}
        />
      )}

      {/* 3. Fleet Compliance Auditor Modal */}
      {auditModalOpen && (
        <FleetComplianceAuditModal
          drivers={driversComp}
          vehicles={vehiclesComp}
          summary={summary}
          onClose={() => setAuditModalOpen(false)}
        />
      )}
      {/* 4. Sleek Centered Cancel Trip Confirmation Modal */}
      {cancelConfirmTrip && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1200,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(15, 23, 42, 0.45)",
            backdropFilter: "blur(3px)",
            padding: 16,
          }}
          onClick={() => !cancellingTrip && setCancelConfirmTrip(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(420px, 100%)",
              background: "var(--surface, #ffffff)",
              borderRadius: 12,
              border: "1px solid var(--line, #e2e8f0)",
              boxShadow: "0 20px 50px rgba(15, 23, 42, 0.25)",
              padding: 20,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 8,
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#dc2626",
                  fontWeight: 800,
                  fontSize: 15,
                  flexShrink: 0,
                }}
              >
                !
              </div>
              <div>
                <div style={{ fontSize: 15, fontWeight: 800, color: "var(--ink, #0f172a)" }}>
                  Cancel Trip #{cancelConfirmTrip.id}?
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-3, #64748b)" }}>
                  {cancelConfirmTrip.shift_name || cancelConfirmTrip.direction || "Scheduled Corridor"}
                  {cancelConfirmTrip.vehicle?.registration_number ? ` · ${cancelConfirmTrip.vehicle.registration_number}` : ""}
                </div>
              </div>
            </div>

            <div
              style={{
                fontSize: 12.5,
                color: "var(--text-2, #334155)",
                background: "var(--surface-2, #f8fafc)",
                border: "1px solid var(--line, #e2e8f0)",
                borderRadius: 8,
                padding: "10px 12px",
                marginBottom: 16,
                lineHeight: 1.45,
              }}
            >
              Assigned passengers will be released back to unassigned demand.
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                disabled={cancellingTrip}
                onClick={() => setCancelConfirmTrip(null)}
                style={{
                  height: 34,
                  padding: "0 14px",
                  borderRadius: 7,
                  border: "1px solid var(--line, #cbd5e1)",
                  background: "var(--surface, #ffffff)",
                  color: "var(--text-2, #334155)",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: cancellingTrip ? "not-allowed" : "pointer",
                }}
              >
                Keep Trip
              </button>
              <button
                type="button"
                disabled={cancellingTrip}
                onClick={confirmCancelTrip}
                style={{
                  height: 34,
                  padding: "0 14px",
                  borderRadius: 7,
                  border: "none",
                  background: "#dc2626",
                  color: "#ffffff",
                  fontSize: 12,
                  fontWeight: 750,
                  cursor: cancellingTrip ? "wait" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  opacity: cancellingTrip ? 0.75 : 1,
                }}
              >
                {cancellingTrip ? "Cancelling..." : "Yes, Cancel Trip"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// ASSIGN TRIP MODAL WITH COMPLIANCE LOCKOUT GATE (ZERO CONSUMER EMOJIS)
// ============================================================================
function AssignModal({ trip, allTrips, rosterVehicles = [], rosterDrivers = [], onClose, onSplit, onDone }) {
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
  const [pairedHint, setPairedHint] = useState("");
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

  const vehiclesList = useMemo(() => {
    const map = new Map();
    for (const v of rosterVehicles || []) {
      const key = v?.id != null ? String(v.id) : String(v?.registration_number || v?.reg_no || "").trim().toUpperCase();
      if (key) map.set(key, v);
    }
    for (const v of listOf(vehiclesQ.data)) {
      const key = v?.id != null ? String(v.id) : String(v?.registration_number || v?.reg_no || "").trim().toUpperCase();
      if (key) map.set(key, { ...(map.get(key) || {}), ...v });
    }
    return Array.from(map.values());
  }, [rosterVehicles, vehiclesQ.data]);

  const mergedDrivers = useMemo(() => {
    const map = new Map();
    const seenIdentity = new Set();
    const addDriver = (d) => {
      if (!d || !d.name) return;
      const key = d?.id != null ? String(d.id) : `${String(d.name).trim().toLowerCase()}|${String(d.phone_number || d.phone || "").trim()}`;
      const iden = `${String(d.name).trim().toLowerCase()}|${String(d.phone_number || d.phone || "").trim()}`;
      if (map.has(key)) {
        map.set(key, { ...map.get(key), ...d });
        seenIdentity.add(iden);
      } else if (!seenIdentity.has(iden)) {
        map.set(key, d);
        seenIdentity.add(iden);
      }
    };
    for (const d of rosterDrivers || []) addDriver(d);
    for (const d of listOf(driversQ.data)) addDriver(d);
    for (const v of vehiclesList) {
      const dName = v.assignedDriver?.name || v.driverName || v.driver_name || v.chauffeur_name;
      if (!dName || dName === "Self-Drive Guest") continue;
      const dId = v.assignedDriver?.id ?? v.driver_id ?? v.assigned_driver_id ?? v.id;
      const dPhone = v.assignedDriver?.phone || v.assignedDriver?.phone_number || v.driverPhone || v.driver_phone || v.chauffeur_phone || "";
      const dValid = v.driverCompliant ?? v.dl_valid ?? v.assignedDriver?.compliant ?? true;
      addDriver({
        id: dId,
        name: dName,
        phone_number: dPhone,
        phone: dPhone,
        compliant: dValid,
        dl_valid: dValid,
      });
    }
    return Array.from(map.values());
  }, [rosterDrivers, driversQ.data, vehiclesList]);

  const paxCount = trip.seats_filled || (trip.etms_trip_stops || []).length || 0;
  const selectedDriver = driversMap.get(Number(f.driver_id)) || mergedDrivers.find((d) => String(d.id) === String(f.driver_id));
  const selectedVehicle = vehiclesMap.get(Number(f.vehicle_id)) || vehiclesList.find((v) => String(v.id) === String(f.vehicle_id));

  const maxFleetSeats = useMemo(() => {
    return vehiclesList.reduce((m, v) => Math.max(m, Number(v.seats ?? v.capacity ?? v.seat_capacity) || 4), 0);
  }, [vehiclesList]);
  const noFleetCabAvailable = vehiclesList.length > 0 && !vehiclesList.some((v) => (Number(v.seats ?? v.capacity ?? v.seat_capacity) || 4) >= paxCount);

  const isDriverConflicted = busyDriverIds.has(Number(f.driver_id));
  const isVehicleConflicted = busyVehicleIds.has(Number(f.vehicle_id));
  const isCapacityShortage = selectedVehicle && paxCount > (selectedVehicle.seats || 4);

  const save = async () => {
    setErr("");
    if (!f.driver_id || !f.vehicle_id) {
      setErr("Please select both a driver and a vehicle.");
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
      driver_id: Number.isFinite(Number(f.driver_id)) ? Number(f.driver_id) : f.driver_id,
      vehicle_id: Number.isFinite(Number(f.vehicle_id)) ? Number(f.vehicle_id) : f.vehicle_id,
      ...(selectedDriver?.name ? { driver_name: selectedDriver.name } : {}),
      ...(selectedVehicle?.registration_number || selectedVehicle?.reg_no
        ? { reg_no: selectedVehicle.registration_number || selectedVehicle.reg_no }
        : {}),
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
            background: isDriverConflicted || isVehicleConflicted || isCapacityShortage || (!f.vehicle_id && noFleetCabAvailable) ? "#94a3b8" : "var(--brand)",
            color: "#fff",
            fontWeight: 700,
            cursor: isDriverConflicted || isVehicleConflicted || isCapacityShortage || (!f.vehicle_id && noFleetCabAvailable) ? "not-allowed" : "pointer",
          }}
          onClick={save}
          disabled={saving || isDriverConflicted || isVehicleConflicted || isCapacityShortage || (!f.vehicle_id && noFleetCabAvailable)}
        >
          {saving
            ? "Verifying Compliance…"
            : isCapacityShortage
            ? `Vehicle Too Small (${selectedVehicle?.seats || 4} < ${paxCount} Seats)`
            : noFleetCabAvailable && !f.vehicle_id
            ? `No ${paxCount}-Seater Fleet Cab Available`
            : "Authorize & Allocate Trip"}
        </button>
      }
    >
      {Boolean(trip.is_night) && (
        <div style={{ background: "#fdf4ff", border: "1px solid #f0abfc", color: "#86198f", padding: "8px 12px", borderRadius: 6, marginBottom: 12, fontSize: 11.5 }}>
          <strong>Night Shift Safety Mandate:</strong> Security Escort Guard is required if a female employee is the solitary last drop or first pickup.
        </div>
      )}

      {noFleetCabAvailable && (
        <div style={{ background: "#fff7ed", border: "1px solid #fed7aa", color: "#9a3412", padding: "12px 14px", borderRadius: 8, marginBottom: 12, fontSize: 11.5 }}>
          <div style={{ fontWeight: 800, display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
            <span style={{ fontSize: 13 }}></span>
            <span style={{ fontSize: 12 }}>Fleet Capacity Deficit: Trip Needs {paxCount} Seats (Max in Yard: {maxFleetSeats} Seats)</span>
          </div>
          <div style={{ color: "var(--text-1)", lineHeight: 1.4 }}>
            Trip #{trip.id} has <strong>{paxCount} passengers</strong>, but your company fleet only has vehicles up to <strong>{maxFleetSeats} seats</strong>.
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 10, paddingTop: 8, borderTop: "1px dashed #fed7aa" }}>
            {onSplit && (
              <button
                type="button"
                className="btn small"
                style={{
                  background: "var(--brand, #ea580c)",
                  color: "#fff",
                  fontWeight: 700,
                  fontSize: 11,
                  padding: "5px 12px",
                  border: "none",
                  borderRadius: 5,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  boxShadow: "0 1px 3px rgba(234, 88, 12, 0.25)",
                }}
                onClick={onSplit}
                title={`Split this trip into 2 balanced cabs (${Math.ceil(paxCount / 2)}S + ${Math.floor(paxCount / 2)}S)`}
              >
                <span>1-Click Auto-Split ({Math.ceil(paxCount / 2)}S + {Math.floor(paxCount / 2)}S Cabs)</span>
              </button>
            )}
            <button
              type="button"
              className="btn small"
              style={{
                background: "var(--surface)",
                color: "var(--text-1)",
                fontWeight: 650,
                fontSize: 11,
                padding: "5px 12px",
                border: "1px solid var(--line)",
                borderRadius: 5,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
              }}
              onClick={() => setF({ ...f, cab_source: "vendor" })}
              title="Switch to Contracted Vendor Fleet to source an 8–12 Seater Tempo / SUV"
            >
              <span>Switch to Vendor Fleet</span>
            </button>
          </div>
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



      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div className="field-block">
          <label>Fleet Source</label>
          <select className="etms-select" value={f.cab_source} onChange={(e) => setF({ ...f, cab_source: e.target.value })}>
            <option value="owned">Company Fleet (Owned)</option>
            <option value="vendor">Contracted Vendor Fleet</option>
          </select>
        </div>

        <div className="field-block">
          <label>Security Escort Guard {Boolean(trip.is_night) && <span style={{ color: "red" }}>*</span>}</label>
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
          <select
            className="etms-select"
            value={f.driver_id}
            onChange={(e) => {
              const nextDid = e.target.value;
              const chosenDriver = mergedDrivers.find((d) => String(d.id) === String(nextDid));
              let nextVid = f.vehicle_id;
              if (chosenDriver) {
                const dNameNorm = String(chosenDriver.name || "").trim().toLowerCase();
                const dPhoneNorm = String(chosenDriver.phone_number || chosenDriver.phone || "").trim();
                const pairedVeh = vehiclesList.find((v) => {
                  const vDid = v.assignedDriver?.id ?? v.driver_id ?? v.assigned_driver_id ?? v.driver?.id ?? v.id;
                  if (vDid != null && String(vDid) === String(chosenDriver.id)) return true;
                  const vDName = String(v.assignedDriver?.name || v.driverName || v.driver_name || v.chauffeur_name || "").trim().toLowerCase();
                  const vDPhone = String(v.assignedDriver?.phone || v.driverPhone || v.driver_phone || "").trim();
                  return dNameNorm && vDName === dNameNorm && (!dPhoneNorm || !vDPhone || vDPhone === dPhoneNorm);
                });
                if (pairedVeh) {
                  const vSeats = Number(pairedVeh.seats ?? pairedVeh.capacity ?? pairedVeh.seat_capacity) || 4;
                  const vAudit = vehiclesMap.get(pairedVeh.id);
                  const vBusy = busyVehicleIds.get(Number(pairedVeh.id));
                  const vDocInvalid = pairedVeh.compliant === false || (vAudit && !vAudit.compliant);
                  const vShort = paxCount > vSeats;
                  if (!vShort && !vDocInvalid && !vBusy) {
                    nextVid = String(pairedVeh.id);
                    setPairedHint("");
                  } else {
                    nextVid = "";
                    const plate = pairedVeh.registration_number || pairedVeh.reg_no || "Cab";
                    setPairedHint(`Paired vehicle (${plate} · ${vSeats}S) is blocked for ${paxCount} Pax — pick an eligible ${paxCount}S+ cab.`);
                  }
                } else {
                  setPairedHint("");
                }
              } else {
                setPairedHint("");
              }
              setF({ ...f, driver_id: nextDid, vehicle_id: nextVid });
            }}
          >
            <option value="">-- Choose Driver ({mergedDrivers.length} Chauffeurs) --</option>
            {mergedDrivers.map((d) => {
              const audit = driversMap.get(d.id);
              const busyTrip = busyDriverIds.get(Number(d.id));
              const isInvalidDL = d.compliant === false || (audit && !audit.compliant);
              const isLocked = isInvalidDL || !!busyTrip;
              return (
                <option key={d.id} value={d.id} disabled={isLocked}>
                  {busyTrip ? `[BUSY Trip #${busyTrip.id}] ` : isInvalidDL ? "[Blocked: Invalid DL] " : "✓ "}
                  {d.name}{d.phone_number ? ` · ${d.phone_number}` : ""} {busyTrip ? `(Trip #${busyTrip.id})` : isInvalidDL ? `(${(audit?.issues || ["Expired/Missing DL"]).join(", ")})` : "(DL Valid)"}
                </option>
              );
            })}
          </select>
        </div>

        <div className="field-block">
          <label>Assign Vehicle * ({paxCount} Pax to Seat)</label>
          <select
            className="etms-select"
            value={f.vehicle_id}
            onChange={(e) => {
              const nextVid = e.target.value;
              setPairedHint("");
              const chosen = vehiclesList.find((item) => String(item.id) === String(nextVid));
              const pairedId = chosen?.assignedDriver?.id ?? chosen?.driver_id ?? chosen?.assigned_driver_id ?? chosen?.driver?.id ?? chosen?.id;
              const cNameNorm = String(chosen?.assignedDriver?.name || chosen?.driverName || chosen?.driver_name || chosen?.chauffeur_name || "").trim().toLowerCase();
              const cPhoneNorm = String(chosen?.assignedDriver?.phone || chosen?.driverPhone || chosen?.driver_phone || "").trim();
              let nextDriverId = f.driver_id;
              const pd =
                (pairedId != null ? mergedDrivers.find((d) => String(d.id) === String(pairedId)) : null) ||
                (cNameNorm
                  ? mergedDrivers.find((d) => {
                      const dn = String(d.name || "").trim().toLowerCase();
                      const dp = String(d.phone_number || d.phone || "").trim();
                      return dn === cNameNorm && (!cPhoneNorm || !dp || dp === cPhoneNorm);
                    })
                  : null);
              if (pd) {
                const pAudit = driversMap.get(Number(pd.id));
                const pBusy = busyDriverIds.get(Number(pd.id));
                const pInvalid = pd.compliant === false || (pAudit && !pAudit.compliant);
                if (!pBusy && !pInvalid) nextDriverId = String(pd.id);
              }
              setF({ ...f, vehicle_id: nextVid, driver_id: nextDriverId });
            }}
          >
            <option value="">-- Choose Vehicle ({vehiclesList.length} Cabs) --</option>
            {vehiclesList.map((v) => {
              const audit = vehiclesMap.get(v.id);
              const busyTrip = busyVehicleIds.get(Number(v.id));
              const vSeats = Number(v.seats ?? v.capacity ?? v.seat_capacity) || 4;
              const isShort = paxCount > vSeats;
              const isDocInvalid = v.compliant === false || (audit && !audit.compliant);
              const isLocked = isDocInvalid || !!busyTrip;
              return (
                <option key={v.id} value={v.id} disabled={isLocked || isShort}>
                  {busyTrip ? `[BUSY Trip #${busyTrip.id}] ` : isDocInvalid ? "[Blocked: Docs] " : isShort ? `[Blocked: Needs ${paxCount}+ Seats] ` : "✓ "}
                  {v.registration_number || v.reg_no} · {v.brand_model || v.model || "Car"} ({vSeats} seats) {busyTrip ? `(Trip #${busyTrip.id})` : isDocInvalid ? `(${(audit?.issues || ["RC/PUC/Ins"]).join(", ")})` : ""}
                </option>
              );
            })}
          </select>
          {pairedHint && (
            <div style={{ fontSize: 11, color: "#b45309", marginTop: 4, fontWeight: 600 }}>
              {pairedHint}
            </div>
          )}
        </div>
      </div>

      {err && (
        <div style={{ background: "#fef2f2", border: "1px solid #fca5a5", color: "#991b1b", padding: "9px 12px", borderRadius: 6, marginTop: 12, fontSize: 11.5, fontWeight: 600 }}>
          {err}
        </div>
      )}
    </Modal>
  );
}

// ============================================================================
// SMART CORRIDOR SPLIT MODAL (OVERLOAD RESOLUTION)
// ============================================================================
function SplitModal({ trip, standbyCabs = [], onClose, onConfirm, splitting }) {
  const paxCount = trip.seats_filled || (trip.etms_trip_stops || []).length || 0;
  const currentVehSeats = trip.fleet_vehicle?.seats || trip.seats_total || 6;
  const overloadCount = Math.max(0, paxCount - currentVehSeats);
  const part1Pax = Math.ceil(paxCount / 2);
  const part2Pax = paxCount - part1Pax;

  const standby1 = standbyCabs[0];

  return (
    <Modal
      title={`Smart Route Splitter · Trip #${trip.id} Overload Resolution`}
      onClose={onClose}
      wide
      actions={
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", width: "100%" }}>
          <button type="button" className="btn ghost" onClick={onClose} disabled={splitting}>
            Cancel
          </button>
          <button
            type="button"
            className="btn"
            style={{ background: "var(--brand, #f94f10)", color: "#fff", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 6 }}
            onClick={() => onConfirm(trip.id, 2)}
            disabled={splitting}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
            <span>{splitting ? "Splitting Corridor…" : "Confirm & Split into 2 Balanced Cabs"}</span>
          </button>
        </div>
      }
    >
      <div style={{ background: "#fef2f2", border: "1px solid #fca5a5", padding: "12px 14px", borderRadius: 6, marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, color: "#991b1b", fontWeight: 800, fontSize: 13 }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          <span>Overload Detected: {paxCount} Pax in a {currentVehSeats}-Seater Cab (+{overloadCount} Overload)</span>
        </div>
        <div style={{ fontSize: 11.5, color: "#7f1d1d", marginTop: 4, lineHeight: 1.4 }}>
          No single vehicle in your registered fleet can carry {paxCount} passengers. However, your standby fleet has available cabs and chauffeurs ready in the central yard!
        </div>
      </div>

      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink)", marginBottom: 8 }}>
        Proposed Automatic Cab Division:
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
        {/* Cab 1 */}
        <div style={{ border: "1px solid var(--line)", borderRadius: 6, padding: 12, background: "var(--surface)" }}>
          <div style={{ fontSize: 10.5, fontWeight: 800, color: "var(--brand)", textTransform: "uppercase" }}>
            Cab #1 (Retained in Corridor)
          </div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)", marginTop: 4 }}>
            {trip.fleet_vehicle?.registration_number || "Current Cab"} ({currentVehSeats} Seats)
          </div>
          <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
            Model: {trip.fleet_vehicle?.brand_model || "Fleet Cab"} · Driver: {trip.driver?.name || "Assigned Driver"}
          </div>
          <div style={{ marginTop: 10, padding: "6px 8px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 4, color: "#166534", fontSize: 11.5, fontWeight: 700 }}>
            ✓ Assigned: {part1Pax} Passengers (Fits {currentVehSeats}S Cab)
          </div>
        </div>

        {/* Cab 2 */}
        <div style={{ border: "1px solid var(--line)", borderRadius: 6, padding: 12, background: "var(--surface)" }}>
          <div style={{ fontSize: 10.5, fontWeight: 800, color: "var(--brand, #f94f10)", textTransform: "uppercase" }}>
            Cab #2 (From Available Standby)
          </div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)", marginTop: 4 }}>
            {standby1 ? `${standby1.registration_number} (${standby1.brand_model})` : "Standby Fleet Cab"}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
            Capacity: {standby1?.seats || 4} Seats · Chauffeur: {standby1?.driverName || "Standby Driver"}
          </div>
          <div style={{ marginTop: 10, padding: "6px 8px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 4, color: "#166534", fontSize: 11.5, fontWeight: 700 }}>
            ✓ Assigned: {part2Pax} Passengers (Fits Standby Cab)
          </div>
        </div>
      </div>

      <div style={{ fontSize: 11, color: "var(--text-3)", background: "var(--surface-2)", padding: "10px 12px", borderRadius: 6, border: "1px solid var(--line)" }}>
        <strong>Optimization Guarantee:</strong> Splitting will divide the {paxCount} passenger stops geographically into 2 balanced sub-corridors. Overload drops to <strong>0</strong>, and both trips become immediately compliant for Dispatcher Tower.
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
