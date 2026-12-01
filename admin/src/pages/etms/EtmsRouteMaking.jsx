import React, { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { useCustomer } from "./_shared.jsx";
import { useEtmsWebSocket } from "./useEtmsWebSocket.js";
import { WL } from "./route-studio/routeStudioTheme.jsx";
import { useRouteStudioStore } from "./route-studio/useRouteStudioStore.js";
import RouteStudioHeader from "./route-studio/RouteStudioHeader.jsx";
import RouteStudioLeftDrawer from "./route-studio/RouteStudioLeftDrawer.jsx";
import RouteStudioMapCanvas from "./route-studio/RouteStudioMapCanvas.jsx";
import RouteStudioRightDock from "./route-studio/RouteStudioRightDock.jsx";
import "./etms.css";

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export default function EtmsRouteMaking() {
  const [searchParams] = useSearchParams();
  const cust = useCustomer();
  const [date, setDate] = useState(() => searchParams.get("date") || today());
  const [direction, setDirection] = useState("logout");
  const [siteId, setSiteId] = useState(null);
  const [sites, setSites] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [corridors, setCorridors] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [adHocOpen, setAdHocOpen] = useState(false);
  const [adHocForm, setAdHocForm] = useState({ name: "", phone: "", pickup: "", drop: "", seats: 4 });

  useEffect(() => {
    setSiteId("");
  }, [cust.customerId]);

  const loadStudio = useCallback(async () => {
    if (!cust.customerId) return;
    try {
      const [sRes, vRes] = await Promise.all([
        api(`/etms/sites?customer_id=${cust.customerId}`).catch(() => ({ sites: [] })),
        api("/vehicles?status=1").catch(() => ({ vehicles: [] })),
      ]);
      const siteList = sRes?.sites || [];
      setSites(siteList);
      setVehicles(vRes?.vehicles || vRes?.items || []);

      const siteQuery = siteId ? `&site_id=${siteId}` : "";
      const dirQuery = direction && direction !== "ALL" ? `&direction=${direction}` : "";
      const [eRes, tRes] = await Promise.all([
        api(`/etms/employees?customer_id=${cust.customerId}${siteQuery}&limit=1000`).catch(() => ({ employees: [] })),
        api(`/etms/trips?customer_id=${cust.customerId}${siteQuery}&ride_date=${date}${dirQuery}&include_stops=1`).catch(() => ({ trips: [] })),
      ]);
      const rawEmps = eRes?.employees || eRes?.rows || [];
      const rawTrips = tRes?.trips || tRes?.rows || [];
      const vipKey = `vip_studio_${cust.customerId}_${date}_${direction}`;
      let savedVip = { emps: [], trips: [] };
      try { savedVip = JSON.parse(localStorage.getItem(vipKey) || "{}") || {}; } catch (_) {}
      setEmployees([...(savedVip.emps || []), ...rawEmps]);
      setCorridors([...(savedVip.trips || []), ...rawTrips.map((t) => ({ ...t, stops: t.etms_trip_stops || t.stops || [] }))]);
    } catch (_) {}
  }, [cust.customerId, siteId, date, direction]);

  useEffect(() => {
    loadStudio();
  }, [loadStudio]);

  useEtmsWebSocket({
    onEvent: (ev) => {
      if (ev?.type === "trip_updated" || ev?.type === "trip_dispatched") {
        loadStudio();
      }
    },
  });

  const activeSite = sites.find((s) => s.id === siteId) || sites[0] || null;
  const store = useRouteStudioStore({ employees, corridors, vehicles, site: activeSite });

  const handleUndo = useCallback(() => {
    if (!store.history.length) return;
    const prev = store.history[store.history.length - 1];
    if (prev?.corridors) setCorridors(prev.corridors);
    if (prev?.employees) setEmployees(prev.employees);
  }, [store.history]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleUndo]);

  const mutateCorridor = (corridorId, updater) => {
    store.pushHistory({ corridors, employees });
    setCorridors((prev) =>
      prev.map((c) => {
        if (c.id !== corridorId) return c;
        const updated = updater(c);
        const metrics = store.recalcCorridor(updated.stops || []);
        return { ...updated, ...metrics };
      })
    );
  };

  const handleAddEmployee = (emp, dropCoord = null) => {
    if (!emp) return;
    const stopLat = dropCoord?.lat ?? (emp.home_lat || emp.pickup_lat);
    const stopLng = dropCoord?.lng ?? (emp.home_lng || emp.pickup_lng);
    const newStop = {
      id: `emp-${emp.id}`,
      employee_id: emp.id,
      employee_name: emp.name,
      emp_code: emp.emp_code,
      address: emp.pickup_point || emp.home_address || "",
      etms_employee: emp,
      lat: stopLat,
      lng: stopLng,
      eta: "--:--",
    };
    if (!store.activeCorridor) {
      const newId = `draft-${Date.now()}`;
      const metrics = store.recalcCorridor([newStop]);
      setCorridors((prev) => [
        {
          id: newId,
          route_name: `Corridor #${prev.length + 1}`,
          seats_capacity: 4,
          stops: [{ ...newStop, stop_order: 1 }],
          etms_trip_stops: [{ ...newStop, stop_order: 1 }],
          ...metrics,
        },
        ...prev,
      ]);
      store.setSelectedCorridorId(newId);
      return;
    }
    mutateCorridor(store.activeCorridor.id, (c) => {
      const existing = c.stops || c.etms_trip_stops || [];
      if (existing.some((s) => s.employee_id === emp.id || s.etms_employee?.id === emp.id)) {
        return c;
      }
      const list = [...existing, newStop];
      if (list.length < 2) {
        const one = list.map((s, i) => ({ ...s, stop_order: i + 1 }));
        return { ...c, stops: one, etms_trip_stops: one };
      }
      const getPt = (s) => ({
        lat: Number(s.lat || s.etms_employee?.pickup_lat || s.etms_employee?.home_lat || 23.0225),
        lng: Number(s.lng || s.etms_employee?.pickup_lng || s.etms_employee?.home_lng || 72.5714),
      });
      const distSq = (a, b) => (a.lat - b.lat) ** 2 + (a.lng - b.lng) ** 2;
      const hub = activeSite?.lat && activeSite?.lng ? { lat: Number(activeSite.lat), lng: Number(activeSite.lng) } : getPt(list[0]);
      const rem = [...list];
      const ordered = [];
      let cur = hub;
      if (direction === "login") {
        // Pickup (IN): start from farthest stop from hub, then nearest-neighbor inward
        let farIdx = 0;
        let farD = -1;
        for (let i = 0; i < rem.length; i++) {
          const d = distSq(hub, getPt(rem[i]));
          if (d > farD) { farD = d; farIdx = i; }
        }
        const first = rem.splice(farIdx, 1)[0];
        ordered.push(first);
        cur = getPt(first);
      }
      while (rem.length > 0) {
        let best = 0;
        let bestD = distSq(cur, getPt(rem[0]));
        for (let i = 1; i < rem.length; i++) {
          const d = distSq(cur, getPt(rem[i]));
          if (d < bestD) { bestD = d; best = i; }
        }
        const picked = rem.splice(best, 1)[0];
        ordered.push(picked);
        cur = getPt(picked);
      }
      const next = ordered.map((s, i) => ({ ...s, stop_order: i + 1 }));
      return { ...c, stops: next, etms_trip_stops: next, planned_geometry: null };
    });
  };

  const handleRemoveStop = (corridorId, stop) => {
    mutateCorridor(corridorId, (c) => {
      const next = (c.stops || c.etms_trip_stops || []).filter((s) => s.id !== stop.id && (!stop.employee_id || s.employee_id !== stop.employee_id)).map((s, i) => ({ ...s, stop_order: i + 1 }));
      return { ...c, stops: next, etms_trip_stops: next };
    });
  };

  const handleSwapVehicle = (corridorId, vehicleId) => {
    const veh = vehicles.find((v) => v.id === vehicleId);
    if (!veh) return;
    const vehDriver = veh.driver || (veh.driver_name ? { id: veh.driver_id, name: veh.driver_name, phone_number: veh.driver_phone || veh.phone_number } : null);
    mutateCorridor(corridorId, (c) => ({
      ...c,
      vehicle_id: veh.id,
      vehicle: veh,
      fleet_vehicle: veh,
      seats_capacity: veh.seats || 4,
      driver_id: veh.driver_id || vehDriver?.id || c.driver_id,
      driver: vehDriver || c.driver,
    }));
    store.setCapacityPrompt(null);
  };

  const handleRecalcTsp = (corridorId) => {
    mutateCorridor(corridorId, (c) => {
      const list = [...(c.stops || c.etms_trip_stops || [])];
      if (list.length < 2) return c;
      const getPt = (s) => ({
        lat: Number(s.lat || s.etms_employee?.pickup_lat || s.etms_employee?.home_lat || 23.0225),
        lng: Number(s.lng || s.etms_employee?.pickup_lng || s.etms_employee?.home_lng || 72.5714),
      });
      const distSq = (a, b) => (a.lat - b.lat) ** 2 + (a.lng - b.lng) ** 2;
      const remaining = [...list];
      const ordered = [remaining.shift()];
      while (remaining.length > 0) {
        const lastPt = getPt(ordered[ordered.length - 1]);
        let bestIdx = 0;
        let bestD = distSq(lastPt, getPt(remaining[0]));
        for (let i = 1; i < remaining.length; i++) {
          const d = distSq(lastPt, getPt(remaining[i]));
          if (d < bestD) { bestD = d; bestIdx = i; }
        }
        ordered.push(remaining.splice(bestIdx, 1)[0]);
      }
      const reindexed = ordered.map((s, i) => ({ ...s, stop_order: i + 1 }));
      return { ...c, stops: reindexed, etms_trip_stops: reindexed };
    });
  };

  const handleSplitCorridor = (corridorId) => {
    const target = corridors.find((c) => c.id === corridorId);
    const allStops = target?.stops || target?.etms_trip_stops || [];
    if (!target || allStops.length < 2) return;
    store.pushHistory({ corridors, employees });

    const getPt = (s) => ({
      lat: Number(s.lat || s.etms_employee?.pickup_lat || s.etms_employee?.home_lat || 23.0225),
      lng: Number(s.lng || s.etms_employee?.pickup_lng || s.etms_employee?.home_lng || 72.5714),
    });
    const distSq = (a, b) => (a.lat - b.lat) ** 2 + (a.lng - b.lng) ** 2;

    // Find 2 farthest stops as geographic cluster seeds
    let seedA = allStops[0];
    let seedB = allStops[1];
    let maxD = -1;
    for (let i = 0; i < allStops.length; i++) {
      for (let j = i + 1; j < allStops.length; j++) {
        const d = distSq(getPt(allStops[i]), getPt(allStops[j]));
        if (d > maxD) {
          maxD = d;
          seedA = allStops[i];
          seedB = allStops[j];
        }
      }
    }

    const ptA = getPt(seedA);
    const ptB = getPt(seedB);
    const groupA = [];
    const groupB = [];
    for (const s of allStops) {
      const p = getPt(s);
      if (distSq(p, ptA) <= distSq(p, ptB)) groupA.push(s);
      else groupB.push(s);
    }

    const sortNearest = (list) => {
      if (list.length < 2) return list.map((s, i) => ({ ...s, stop_order: i + 1 }));
      const rem = [...list];
      const ord = [rem.shift()];
      while (rem.length > 0) {
        const last = getPt(ord[ord.length - 1]);
        let best = 0;
        let bestD = distSq(last, getPt(rem[0]));
        for (let i = 1; i < rem.length; i++) {
          const d = distSq(last, getPt(rem[i]));
          if (d < bestD) { bestD = d; best = i; }
        }
        ord.push(rem.splice(best, 1)[0]);
      }
      return ord.map((s, i) => ({ ...s, stop_order: i + 1 }));
    };

    const firstStops = sortNearest(groupA.length ? groupA : allStops.slice(0, Math.ceil(allStops.length / 2)));
    const secondStops = sortNearest(groupB.length ? groupB : allStops.slice(Math.ceil(allStops.length / 2)));
    const newId = `split-${Date.now()}`;
    setCorridors((prev) => [
      ...prev.map((c) => (c.id === corridorId ? { ...c, stops: firstStops, etms_trip_stops: firstStops, ...store.recalcCorridor(firstStops) } : c)),
      { ...target, id: newId, route_name: `${target.route_name || "Corridor"} (Part B)`, stops: secondStops, etms_trip_stops: secondStops, ...store.recalcCorridor(secondStops) },
    ]);
  };

  const handleMergeCorridor = (corridorId) => {
    const idx = corridors.findIndex((c) => c.id === corridorId);
    if (idx === -1 || corridors.length < 2) return;
    const other = corridors[idx + 1] || corridors[idx - 1];
    if (!other) return;
    store.pushHistory({ corridors, employees });
    const mergedStops = [
      ...(corridors[idx].stops || corridors[idx].etms_trip_stops || []),
      ...(other.stops || other.etms_trip_stops || []),
    ].map((s, i) => ({ ...s, stop_order: i + 1 }));
    setCorridors((prev) =>
      prev
        .filter((c) => c.id !== other.id)
        .map((c) => (c.id === corridorId ? { ...c, stops: mergedStops, etms_trip_stops: mergedStops, ...store.recalcCorridor(mergedStops) } : c))
    );
  };

  const handleSaveSync = async () => {
    if (!store.activeCorridor) return;
    setSaving(true);
    try {
      const vipKey = `vip_studio_${cust.customerId}_${date}_${direction}`;
      const localTrips = corridors.filter((c) => String(c.id).startsWith("vip-") || String(c.id).startsWith("draft-") || String(c.id).startsWith("split-"));
      const localEmps = employees.filter((e) => String(e.id).startsWith("vip-emp-"));
      try {
        localStorage.setItem(vipKey, JSON.stringify({ emps: localEmps, trips: localTrips }));
      } catch (_) {}
      if (!String(store.activeCorridor.id).startsWith("vip-") && !String(store.activeCorridor.id).startsWith("draft-") && !String(store.activeCorridor.id).startsWith("split-")) {
        await api(`/etms/trips/${store.activeCorridor.id}/stops/reorder`, {
          method: "POST",
          body: { stop_ids: (store.activeCorridor.stops || []).map((s) => s.id).filter(Boolean) },
        });
      }
      setSaveMsg("Saved & synced successfully!");
      setTimeout(() => setSaveMsg(""), 3000);
    } finally {
      setSaving(false);
    }
  };

  const handleReorderStop = (corridorId, fromIdx, toIdx) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    store.pushHistory(corridors);
    setCorridors((prev) =>
      prev.map((c) => {
        if (c.id !== corridorId) return c;
        const list = [...(c.stops || c.etms_trip_stops || [])];
        if (toIdx >= list.length) return c;
        const [moved] = list.splice(fromIdx, 1);
        list.splice(toIdx, 0, moved);
        const reindexed = list.map((s, i) => ({ ...s, stop_order: i + 1 }));
        return { ...c, stops: reindexed, etms_trip_stops: reindexed, ...store.recalcCorridor(reindexed) };
      })
    );
  };

  const handleAddCustomWaypoints = async (waypoints, snappedPolyline) => {
    if (!store.activeCorridor || !Array.isArray(waypoints) || waypoints.length < 2) return;
    const corridorId = store.activeCorridor.id;
    const existing = store.activeCorridor.stops || store.activeCorridor.etms_trip_stops || [];
    const newStops = waypoints.map((wp, idx) => {
      const lat = Array.isArray(wp) ? Number(wp[0]) : Number(wp.lat);
      const lng = Array.isArray(wp) ? Number(wp[1]) : Number(wp.lng);
      return {
        id: `wp-${Date.now()}-${idx}`,
        employee_name: (!Array.isArray(wp) && wp.label) || `Waypoint ${existing.length + idx + 1}`,
        address: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat,
        lng,
        eta: "--:--",
      };
    });
    const combined = [...existing, ...newStops].map((s, i) => ({ ...s, stop_order: i + 1 }));
    mutateCorridor(corridorId, (c) => ({
      ...c,
      stops: combined,
      etms_trip_stops: combined,
      planned_geometry: snappedPolyline || c.planned_geometry,
      custom_polyline: snappedPolyline || c.custom_polyline,
    }));
  };

  const handleStopDragEnd = (stop, lat, lng) => {
    if (!store.activeCorridor || !stop) return;
    mutateCorridor(store.activeCorridor.id, (c) => {
      const next = (c.stops || c.etms_trip_stops || []).map((s) =>
        s.id === stop.id
          ? {
              ...s,
              lat,
              lng,
              etms_employee: s.etms_employee ? { ...s.etms_employee, pickup_lat: lat, pickup_lng: lng, home_lat: lat, home_lng: lng } : s.etms_employee,
            }
          : s
      );
      return { ...c, stops: next, etms_trip_stops: next };
    });
  };

  const handleDeleteCorridor = (corridorId) => {
    store.pushHistory({ corridors, employees });
    setCorridors((prev) => {
      const next = prev.filter((c) => c.id !== corridorId);
      const vipKey = `vip_studio_${cust.customerId}_${date}_${direction}`;
      try {
        const localTrips = next.filter((c) => String(c.id).startsWith("vip-") || String(c.id).startsWith("draft-") || String(c.id).startsWith("split-"));
        const localEmps = employees.filter((e) => String(e.id).startsWith("vip-emp-"));
        localStorage.setItem(vipKey, JSON.stringify({ emps: localEmps, trips: localTrips }));
      } catch (_) {}
      if (store.selectedCorridorId === corridorId) {
        store.setSelectedCorridorId(next[0]?.id || null);
      }
      return next;
    });
  };

  const handleDeleteVipEmployee = (empId) => {
    setEmployees((prev) => {
      const nextEmps = prev.filter((e) => e.id !== empId);
      const vipKey = `vip_studio_${cust.customerId}_${date}_${direction}`;
      try {
        const localTrips = corridors.filter((c) => String(c.id).startsWith("vip-") || String(c.id).startsWith("draft-") || String(c.id).startsWith("split-"));
        const localEmps = nextEmps.filter((e) => String(e.id).startsWith("vip-emp-"));
        localStorage.setItem(vipKey, JSON.stringify({ emps: localEmps, trips: localTrips }));
      } catch (_) {}
      return nextEmps;
    });
    setCorridors((prev) =>
      prev.map((c) => {
        const nextStops = (c.stops || c.etms_trip_stops || []).filter((s) => s.employee_id !== empId && s.etms_employee?.id !== empId);
        return { ...c, stops: nextStops, etms_trip_stops: nextStops };
      })
    );
  };

  const handleCreateAdHoc = (e) => {
    e.preventDefault();
    if (!adHocForm.name.trim()) return;
    const now = Date.now();
    const baseLat = Number(activeSite?.lat || 23.165);
    const baseLng = Number(activeSite?.lng || 72.645);
    const campusName = activeSite?.name || "Client Campus";
    const pickupAddr = adHocForm.pickup.trim() || campusName;
    const dropAddr = adHocForm.drop.trim() || campusName;
    const vipEmp = {
      id: `vip-emp-${now}`,
      name: adHocForm.name.trim(),
      emp_code: `VIP-${String(now).slice(-4)}`,
      phone_number: adHocForm.phone.trim(),
      pickup_point: `${pickupAddr} -> ${dropAddr}`,
      home_address: dropAddr,
      home_lat: baseLat + 0.012,
      home_lng: baseLng + 0.012,
      vip: true,
      gender: "M",
    };
    const vipCount = corridors.filter((c) => c.is_vip || String(c.route_name || "").startsWith("VIP")).length + 1;
    const newVipTrip = { id: `vip-${now}`, route_name: `VIP Route #${vipCount}`, is_vip: true, seats_capacity: Number(adHocForm.seats) || 4, stops: [], etms_trip_stops: [], distance_km: 0, est_duration_mins: 15 };
    const vipStop = {
      id: `vip-stop-${now}`,
      employee_id: vipEmp.id,
      employee_name: vipEmp.name,
      emp_code: vipEmp.emp_code,
      address: `${pickupAddr} -> ${dropAddr}`,
      etms_employee: vipEmp,
      lat: vipEmp.home_lat,
      lng: vipEmp.home_lng,
      eta: "ASAP",
      stop_order: 1,
    };
    newVipTrip.stops = [vipStop];
    newVipTrip.etms_trip_stops = [vipStop];
    const vipKey = `vip_studio_${cust.customerId}_${date}_${direction}`;
    try {
      const prevVip = JSON.parse(localStorage.getItem(vipKey) || "{}") || {};
      localStorage.setItem(vipKey, JSON.stringify({ emps: [vipEmp, ...(prevVip.emps || [])], trips: [newVipTrip, ...(prevVip.trips || [])] }));
    } catch (_) {}
    setEmployees((prev) => [vipEmp, ...prev]);
    setCorridors((prev) => [newVipTrip, ...prev]);
    store.setSelectedCorridorId(newVipTrip.id);
    setAdHocForm({ name: "", phone: "", pickup: "", drop: "", seats: 4 });
    setAdHocOpen(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "calc(100vh - 56px)", background: WL.bgPage, overflow: "hidden" }}>
      {saveMsg && (
        <div
          style={{
            position: "fixed",
            top: 64,
            right: 20,
            zIndex: 3000,
            background: "#16A34A",
            color: "#FFFFFF",
            padding: "8px 14px",
            borderRadius: 6,
            fontSize: 12,
            fontWeight: 700,
            boxShadow: "0 4px 12px rgba(0,0,0,0.18)",
          }}
        >
          {saveMsg}
        </div>
      )}
      <RouteStudioHeader
        date={date}
        onDateChange={setDate}
        direction={direction}
        onDirectionChange={setDirection}
        customers={cust.customers}
        customerId={cust.customerId}
        onCustomerChange={cust.setCustomerId}
        sites={sites}
        siteId={siteId}
        onSiteChange={setSiteId}
        onOpenAdHoc={() => setAdHocOpen(true)}
        onSaveSync={handleSaveSync}
        saving={saving}
      />

      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <RouteStudioLeftDrawer
          poolByLocality={store.poolByLocality}
          employees={employees}
          corridors={corridors}
          vehicles={vehicles}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedCorridorId={store.selectedCorridorId}
          onSelectCorridor={store.setSelectedCorridorId}
          onAddEmployeeToCorridor={handleAddEmployee}
          onRemoveEmployeeFromCorridor={(emp) => store.activeCorridor && handleRemoveStop(store.activeCorridor.id, { id: `emp-${emp.id}`, employee_id: emp.id })}
          onDeleteCorridor={handleDeleteCorridor}
          onDeleteVipEmployee={handleDeleteVipEmployee}
        />

        <RouteStudioMapCanvas
          corridor={store.activeCorridor}
          allCorridors={corridors}
          unassignedPool={employees}
          site={activeSite}
          canUndo={store.history.length > 0}
          onUndo={handleUndo}
          onAddCustomWaypoints={handleAddCustomWaypoints}
          onDropEmployee={handleAddEmployee}
          onStopDragEnd={handleStopDragEnd}
        />

        <RouteStudioRightDock
          corridor={store.activeCorridor}
          corridors={corridors}
          vehicles={vehicles}
          capacityPrompt={store.capacityPrompt}
          onDismissCapacityPrompt={() => store.setCapacityPrompt(null)}
          onSwapVehicle={handleSwapVehicle}
          onRemoveStop={handleRemoveStop}
          onReorderStop={handleReorderStop}
          onRecalcTsp={handleRecalcTsp}
          onSplitCorridor={handleSplitCorridor}
          onMergeCorridor={handleMergeCorridor}
        />
      </div>

      {adHocOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", zIndex: 2000, display: "grid", placeItems: "center" }}>
          <form onSubmit={handleCreateAdHoc} style={{ width: 340, background: WL.bgCard, border: `1px solid ${WL.border}`, borderRadius: 8, padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            <strong style={{ fontSize: 13.5, color: WL.text }}>New VIP / Ad-Hoc Trip (Single Day)</strong>
            <input required placeholder="Guest Name" value={adHocForm.name} onChange={(e) => setAdHocForm({ ...adHocForm, name: e.target.value })} style={{ height: 32, padding: "0 8px", borderRadius: 5, border: `1px solid ${WL.border}`, fontSize: 12 }} />
            <input placeholder="Phone Number" value={adHocForm.phone} onChange={(e) => setAdHocForm({ ...adHocForm, phone: e.target.value })} style={{ height: 32, padding: "0 8px", borderRadius: 5, border: `1px solid ${WL.border}`, fontSize: 12 }} />
            <input placeholder="Pickup Address (default: Client Campus)" value={adHocForm.pickup} onChange={(e) => setAdHocForm({ ...adHocForm, pickup: e.target.value })} style={{ height: 32, padding: "0 8px", borderRadius: 5, border: `1px solid ${WL.border}`, fontSize: 12 }} />
            <input placeholder="Drop Address (default: Client Campus)" value={adHocForm.drop} onChange={(e) => setAdHocForm({ ...adHocForm, drop: e.target.value })} style={{ height: 32, padding: "0 8px", borderRadius: 5, border: `1px solid ${WL.border}`, fontSize: 12 }} />
            <select value={adHocForm.seats} onChange={(e) => setAdHocForm({ ...adHocForm, seats: Number(e.target.value) })} style={{ height: 32, padding: "0 8px", borderRadius: 5, border: `1px solid ${WL.border}`, fontSize: 12 }}>
              <option value={4}>4-Seater (Sedan) — {vehicles.filter((v) => Number(v.seats || 4) === 4 && !corridors.some((c) => c.vehicle_id === v.id)).length} free</option>
              <option value={6}>6-Seater (SUV) — {vehicles.filter((v) => Number(v.seats || 4) === 6 && !corridors.some((c) => c.vehicle_id === v.id)).length} free</option>
              <option value={7}>7-Seater (MUV) — {vehicles.filter((v) => Number(v.seats || 4) === 7 && !corridors.some((c) => c.vehicle_id === v.id)).length} free</option>
              <option value={8}>8-Seater (Innova/Tempo) — {vehicles.filter((v) => Number(v.seats || 4) >= 8 && !corridors.some((c) => c.vehicle_id === v.id)).length} free</option>
            </select>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" onClick={() => setAdHocOpen(false)} style={{ height: 30, padding: "0 12px", borderRadius: 5, border: `1px solid ${WL.border}`, background: WL.bgBand, color: WL.text, fontSize: 11.5, cursor: "pointer" }}>Cancel</button>
              <button type="submit" style={{ height: 30, padding: "0 12px", borderRadius: 5, border: "none", background: WL.primary, color: "#fff", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}>Create Trip</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
