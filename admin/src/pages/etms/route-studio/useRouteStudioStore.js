import { useState, useMemo, useCallback } from "react";
import { estimateRouteMetrics } from "../services/routeEngine.js";

/**
 * High-scale O(1) indexed store for Route Studio.
 * Handles 1,000+ employees, 300+ corridors, and 150+ vehicles without nested filter lag.
 */
export function useRouteStudioStore({
  employees = [],
  corridors = [],
  vehicles = [],
  site = null,
}) {
  const [selectedCorridorId, setSelectedCorridorId] = useState(null);
  const [history, setHistory] = useState([]);
  const [capacityPrompt, setCapacityPrompt] = useState(null);

  // O(1) Lookup Maps
  const poolByLocality = useMemo(() => {
    const groups = new Map();
    for (const emp of employees) {
      const loc = (emp.area || emp.pickup_point || emp.home_address || "Other").split(",")[0].trim() || "Other";
      if (!groups.has(loc)) groups.set(loc, []);
      groups.get(loc).push(emp);
    }
    return groups;
  }, [employees]);

  const stopsByCorridor = useMemo(() => {
    const map = new Map();
    for (const c of corridors) {
      map.set(c.id, c.stops || []);
    }
    return map;
  }, [corridors]);

  const vehiclesBySeats = useMemo(() => {
    const map = new Map();
    for (const v of vehicles) {
      const s = Number(v.seats) || 4;
      if (!map.has(s)) map.set(s, []);
      map.get(s).push(v);
    }
    return map;
  }, [vehicles]);

  const activeCorridor = useMemo(
    () => corridors.find((c) => c.id === selectedCorridorId) || corridors[0] || null,
    [corridors, selectedCorridorId]
  );

  const pushHistory = useCallback((snapshot) => {
    setHistory((prev) => [...prev.slice(-19), snapshot]);
  }, []);

  const checkCapacityBeforeAdd = useCallback(
    (corridor, employee) => {
      const pax = (corridor?.stops || []).length;
      const cap = Number(corridor?.seats_capacity || corridor?.vehicle?.seats || 4);
      if (pax >= cap) {
        const standby = vehicles.filter((v) => Number(v.seats) > cap);
        setCapacityPrompt({ corridor, employee, currentCap: cap, standby });
        return false;
      }
      return true;
    },
    [vehicles]
  );

  const recalcCorridor = useCallback(
    (stops) => estimateRouteMetrics(stops, site),
    [site]
  );

  return {
    selectedCorridorId: activeCorridor?.id || null,
    setSelectedCorridorId,
    activeCorridor,
    poolByLocality,
    stopsByCorridor,
    vehiclesBySeats,
    history,
    pushHistory,
    capacityPrompt,
    setCapacityPrompt,
    checkCapacityBeforeAdd,
    recalcCorridor,
  };
}
