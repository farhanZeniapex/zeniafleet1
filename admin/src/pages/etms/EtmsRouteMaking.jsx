import React, { useState, useEffect, useCallback } from "react";
import { useSearchParams, Link } from "react-router-dom";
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
  const [excludedPendingPinCount, setExcludedPendingPinCount] = useState(0);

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
      const allVehicles = vRes?.vehicles || vRes?.items || [];

      const siteQuery = siteId ? `&site_id=${siteId}` : "";
      const dirQuery = direction && direction !== "ALL" ? `&direction=${direction}` : "";
      const [eRes, tRes, liveRes] = await Promise.all([
        api(`/etms/employees?customer_id=${cust.customerId}${siteQuery}&eligibleForRouting=1&limit=1000`).catch(() => ({ employees: [] })),
        api(`/etms/trips?customer_id=${cust.customerId}${siteQuery}&ride_date=${date}${dirQuery}&include_stops=1`).catch(() => ({ trips: [] })),
        api(`/etms/tower/live?customer_id=${cust.customerId}`).catch(() => ({ corridors: [] })),
      ]);
      setExcludedPendingPinCount(Number(eRes?.excludedPendingPinCount || 0));
      const rawEmps = eRes?.employees || eRes?.rows || [];
      const rawTrips = tRes?.trips || tRes?.rows || [];
      const existingTripIds = new Set(rawTrips.map((t) => Number(t.id)).filter(Boolean));

      const vipKey = `vip_studio_${cust.customerId}_${date}_${direction}`;
      const vipMasterKey = `vip_studio_master_${cust.customerId}`;
      let savedVip = { emps: [], trips: [] };
      let savedMasterVip = { emps: [], trips: [] };
      try { savedVip = JSON.parse(localStorage.getItem(vipKey) || "{}") || {}; } catch (_) {}
      try { savedMasterVip = JSON.parse(localStorage.getItem(vipMasterKey) || "{}") || {}; } catch (_) {}

      const liveCorridors = (liveRes?.corridors || [])
        .filter((lc) => {
          if (lc.customer_id != null && Number(lc.customer_id) !== Number(cust.customerId)) return false;
          if (siteId && lc.site_id != null && Number(lc.site_id) !== Number(siteId)) return false;
          return !existingTripIds.has(Number(lc.trip_id));
        })
        .map((lc) => {
          const vehReg = lc.vehicle?.registration_number || lc.vehicle_no || "";
          const normStops = (lc.stops || []).map((st, idx) => {
            const empId = st.employee_id || `live-vip-${lc.trip_id || lc.id}-${idx}`;
            return {
              id: st.id || `live-stop-${lc.trip_id || lc.id}-${idx}`,
              employee_id: empId,
              employee_name: st.passenger_name || st.name || `Passenger ${idx + 1}`,
              emp_code: st.emp_code || `VIP-${idx + 1}`,
              address: st.society || st.name || "",
              lat: Number(st.lat) || 23.195,
              lng: Number(st.lng) || 72.62,
              stop_order: st.seq || idx + 1,
              eta: st.eta_minutes ? `${st.eta_minutes}m` : "--:--",
              gender: st.gender || "M",
              phone: st.phone || "",
              is_vip: true,
              etms_employee: {
                id: empId,
                name: st.passenger_name || st.name || `Passenger ${idx + 1}`,
                emp_code: st.emp_code || `VIP-${idx + 1}`,
                gender: st.gender || "M",
                phone: st.phone || "",
                home_address: st.society || st.name || "",
                home_lat: Number(st.lat) || 23.195,
                home_lng: Number(st.lng) || 72.62,
                is_vip: true,
                vip: true,
              },
            };
          });
          return {
            id: lc.trip_id || lc.id,
            trip_id: lc.trip_id,
            customer_id: lc.customer_id ?? cust.customerId,
            site_id: lc.site_id,
            route_name: lc.name || `Corridor #${lc.trip_id || 1}`,
            direction: lc.direction || direction,
            is_vip: true,
            route_type: "VIP",
            vehicle_no: vehReg,
            vehicle: lc.vehicle
              ? {
                  registration_number: vehReg,
                  brand_model: lc.vehicle.model || lc.vehicle.brand_model || "Fleet Cab",
                  seats: lc.vehicle.seats_total || 4,
                }
              : null,
            driver: lc.driver || null,
            seats_capacity: lc.vehicle?.seats_total || 4,
            distance_km: Number(lc.distance_km || 0),
            duration_mins: Number(lc.duration_mins || 0),
            status: lc.trip_status || lc.status || "dispatched",
            stops: normStops,
            etms_trip_stops: normStops,
          };
        });

      const mergedCorridors = [
        ...(savedMasterVip.trips || []),
        ...(savedVip.trips || []),
        ...liveCorridors,
        ...rawTrips.map((t) => ({ ...t, stops: t.etms_trip_stops || t.stops || [] })),
      ];

      const seenEmpKeys = new Set();
      const mergedEmps = [];
      const pushEmp = (emp) => {
        if (!emp) return;
        const key = String(emp.id || `${emp.name}-${emp.phone || ""}`);
        if (seenEmpKeys.has(key)) return;
        seenEmpKeys.add(key);
        mergedEmps.push(emp);
      };
      (savedMasterVip.emps || []).forEach(pushEmp);
      (savedVip.emps || []).forEach(pushEmp);
      liveCorridors.forEach((lc) => (lc.stops || []).forEach((st) => pushEmp(st.etms_employee)));
      rawEmps.forEach(pushEmp);

      const clientVehicleIds = new Set();
      const clientVehicleRegs = new Set();
      mergedCorridors.forEach((c) => {
        if (c.vehicle_id) clientVehicleIds.add(Number(c.vehicle_id));
        if (c.vehicle?.id) clientVehicleIds.add(Number(c.vehicle.id));
        if (c.fleet_vehicle?.id) clientVehicleIds.add(Number(c.fleet_vehicle.id));
        const reg = c.vehicle_no || c.vehicle?.registration_number || c.fleet_vehicle?.registration_number;
        if (reg && !String(reg).startsWith("Unassigned")) {
          clientVehicleRegs.add(String(reg).trim().toUpperCase());
        }
      });

      const clientVehicles = allVehicles.filter((v) => {
        if (v.veh_status === "maintenance" || v.veh_status === "retired") return false;
        if (!v.customer_id || Number(v.customer_id) === 0) return true;
        if (Number(v.customer_id) === Number(cust.customerId)) return true;
        if (clientVehicleIds.has(Number(v.id))) return true;
        if (v.registration_number && clientVehicleRegs.has(String(v.registration_number).trim().toUpperCase())) return true;
        return false;
      });
      const matchedRegs = new Set(clientVehicles.map((v) => String(v.registration_number || "").trim().toUpperCase()));
      mergedCorridors.forEach((c) => {
        const reg = c.vehicle_no || c.vehicle?.registration_number || c.fleet_vehicle?.registration_number;
        if (reg && !String(reg).startsWith("Unassigned")) {
          const normReg = String(reg).trim().toUpperCase();
          if (!matchedRegs.has(normReg)) {
            matchedRegs.add(normReg);
            clientVehicles.push({
              id: c.vehicle_id || `corr-veh-${c.id}`,
              registration_number: reg,
              brand_model: c.vehicle?.brand_model || c.vehicle?.model || c.fleet_vehicle?.brand_model || "Fleet Cab",
              seats: c.vehicle?.seats || c.seats_capacity || 4,
            });
          }
        }
      });

      setVehicles(clientVehicles);
      setEmployees(mergedEmps);
      setCorridors(mergedCorridors);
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
      const sumKm = (arr) => arr.reduce((acc, s, i) => {
        if (i === 0) return 0;
        const p1 = getPt(arr[i - 1]), p2 = getPt(s);
        const dLat = ((p2.lat - p1.lat) * Math.PI) / 180;
        const dLng = ((p2.lng - p1.lng) * Math.PI) / 180;
        const a = Math.sin(dLat / 2) ** 2 + Math.cos((p1.lat * Math.PI) / 180) * Math.cos((p2.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
        return acc + 2 * 6371 * Math.asin(Math.sqrt(a)) * 1.25;
      }, 0);
      const beforeKm = Math.round(sumKm(list) * 10) / 10;
      const afterKm = Math.round(sumKm(reindexed) * 10) / 10;
      const savedKm = Math.max(0, Math.round((beforeKm - afterKm) * 10) / 10);
      const shiftHr = Number((c.shift?.logout_time || c.shift?.login_time || "12:00").slice(0, 2));
      const isNightWindow = !!c.shift?.is_night || shiftHr >= 20 || shiftHr < 6;
      const checkIdx = c.direction === "login" ? 0 : reindexed.length - 1;
      const critGender = (reindexed[checkIdx]?.etms_employee?.gender || reindexed[checkIdx]?.gender || "").toUpperCase();
      const femaleAtRisk = isNightWindow && critGender === "F";
      if (savedKm > 0 || beforeKm > 0) {
        store.setToast?.(`Optimized: ${beforeKm.toFixed(1)} km -> ${afterKm.toFixed(1)} km (-${savedKm.toFixed(1)} km saved)`);
      }
      return {
        ...c,
        distance_km: afterKm || c.distance_km,
        stops: reindexed,
        etms_trip_stops: reindexed,
        escort_required: femaleAtRisk,
        needs_escort: femaleAtRisk,
      };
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
    const chosenSeats = Number(adHocForm.seats) || 4;
    const isVehAssigned = (v) =>
      corridors.some(
        (c) =>
          (c.vehicle_id && Number(c.vehicle_id) === Number(v.id)) ||
          (v.registration_number &&
            String(c.vehicle_no || c.vehicle?.registration_number || c.fleet_vehicle?.registration_number || "")
              .trim()
              .toUpperCase() === String(v.registration_number).trim().toUpperCase())
      );
    const matchedVeh = vehicles.find((v) => Number(v.seats || 4) === chosenSeats && !isVehAssigned(v));
    const vipCount = corridors.filter((c) => c.is_vip || String(c.route_name || "").startsWith("VIP")).length + 1;
    const poolLabel = `VIP Pool Cab (${chosenSeats}-Seater)`;
    const newVipTrip = {
      id: `vip-${now}`,
      route_name: `VIP Route #${vipCount}`,
      is_vip: true,
      route_type: "VIP",
      seats_capacity: chosenSeats,
      vehicle_id: matchedVeh ? matchedVeh.id : null,
      vehicle_no: matchedVeh ? matchedVeh.registration_number : poolLabel,
      vehicle: matchedVeh
        ? {
            id: matchedVeh.id,
            registration_number: matchedVeh.registration_number,
            brand_model: matchedVeh.brand_model || matchedVeh.model || "Fleet Cab",
            seats: Number(matchedVeh.seats || chosenSeats),
          }
        : {
            registration_number: poolLabel,
            brand_model: `${chosenSeats}-Seater Pool`,
            seats: chosenSeats,
          },
      driver: matchedVeh?.assigned_driver || matchedVeh?.driver || { name: "Pending Dispatch" },
      stops: [],
      etms_trip_stops: [],
      distance_km: 0,
      est_duration_mins: 15,
    };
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

      {excludedPendingPinCount > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: "6px 14px",
            background: "#fffbeb",
            borderBottom: "1px solid #fde68a",
            color: "#92400e",
            fontSize: 12,
            fontWeight: 600,
            flexShrink: 0,
          }}
        >
          <span>
            {excludedPendingPinCount} Employees Excluded — Location Pending in Employee Master
          </span>
          <Link
            to="/zenia/etms/employees"
            style={{
              color: "#b45309",
              fontWeight: 700,
              textDecoration: "underline",
              fontSize: 11.5,
            }}
          >
            Fix Pins in Employee Master →
          </Link>
        </div>
      )}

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
          onUndo={store.undo}
          onRedo={store.redo}
          canUndo={!!store.canUndo}
          canRedo={!!store.canRedo}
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
              {(() => {
                let fleetCfg = {};
                try {
                  fleetCfg = JSON.parse(localStorage.getItem("etms_fleet_config_v1") || "{}") || {};
                } catch (_) {}
                const inv = fleetCfg?.fleetInventory && typeof fleetCfg.fleetInventory === "object" ? fleetCfg.fleetInventory : {};
                const customList = Array.isArray(fleetCfg?.customSeaters) ? fleetCfg.customSeaters : [];
                const baseSizes = [4, 6, 7, 8];
                const extraSizes = Array.from(
                  new Set([
                    ...customList.map(Number),
                    ...Object.keys(inv).map(Number),
                  ])
                )
                  .filter((n) => Number.isFinite(n) && n > 0 && !baseSizes.includes(n))
                  .sort((a, b) => a - b);

                const isAssigned = (v) =>
                  corridors.some(
                    (c) =>
                      (c.vehicle_id && Number(c.vehicle_id) === Number(v.id)) ||
                      (v.registration_number &&
                        String(c.vehicle_no || c.vehicle?.registration_number || c.fleet_vehicle?.registration_number || "")
                          .trim()
                          .toUpperCase() === String(v.registration_number).trim().toUpperCase())
                  );

                const labelMap = {
                  4: "4-Seater (Sedan)",
                  6: "6-Seater (SUV)",
                  7: "7-Seater (MUV)",
                  8: "8-Seater (Innova/Tempo)",
                  12: "12-Seater (Tempo Traveller)",
                };

                const computeFree = (sz) => {
                  const availablePhysical = vehicles.filter((v) => Number(v.seats || 4) === sz && !isAssigned(v)).length;
                  const configuredStock = Number(inv[sz] || 0);
                  const assignedOfSize = corridors.filter((c) => Number(c.seats_capacity || c.vehicle?.seats || 4) === sz).length;
                  return Math.max(availablePhysical, Math.max(0, configuredStock - assignedOfSize));
                };

                const renderSizes = [
                  ...baseSizes,
                  ...extraSizes.filter((sz) => computeFree(sz) > 0 || Number(inv[sz] || 0) > 0),
                ];

                return renderSizes.map((sz) => {
                  const freeCount = computeFree(sz);
                  const label = labelMap[sz] || `${sz}-Seater (Custom)`;
                  return (
                    <option key={sz} value={sz}>
                      {label} — {freeCount} free
                    </option>
                  );
                });
              })()}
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
