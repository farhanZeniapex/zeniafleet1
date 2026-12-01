/**
 * Shared ETMS Route Engine
 * Single source of truth for distance/ETA math, seat-capacity validation,
 * vehicle class normalization, and OSRM road-snapped routing across
 * EtmsRouteMaking, EtmsRoutePlanning, RoutePlanningInspector, and RoutePlanningLedger.
 */
import { getSnappedRoadRoute, estimateDeadReckoningPosition } from "../etmsRouting.js";

export { getSnappedRoadRoute, estimateDeadReckoningPosition };

const EARTH_RADIUS_KM = 6371;
const URBAN_CIRCUITY_FACTOR = 1.28;
const AVG_CITY_SPEED_KMPH = 26;
const STOP_BUFFER_MINS = 3;

export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(Number(lat2) - Number(lat1));
  const dLng = toRad(Number(lng2) - Number(lng1));
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(Number(lat1))) *
      Math.cos(toRad(Number(lat2))) *
      Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

export function roadDistanceKm(lat1, lng1, lat2, lng2) {
  if (!lat1 || !lng1 || !lat2 || !lng2) return 0;
  return haversineKm(lat1, lng1, lat2, lng2) * URBAN_CIRCUITY_FACTOR;
}

export function estimateRouteMetrics(stops = [], hub = null) {
  const validStops = (stops || []).filter((s) => s && s.lat && s.lng);
  if (!validStops.length) {
    return { distance_km: 0, est_duration_mins: 0 };
  }

  let totalKm = 0;
  const points = [];
  if (hub && hub.lat && hub.lng) {
    points.push({ lat: Number(hub.lat), lng: Number(hub.lng) });
  }
  validStops.forEach((s) => points.push({ lat: Number(s.lat), lng: Number(s.lng) }));

  for (let i = 1; i < points.length; i++) {
    totalKm += roadDistanceKm(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  }

  const driveMins = Math.round((totalKm / AVG_CITY_SPEED_KMPH) * 60);
  const stopMins = validStops.length * STOP_BUFFER_MINS;

  return {
    distance_km: Math.round(totalKm * 10) / 10,
    est_duration_mins: Math.max(10, driveMins + stopMins),
  };
}

export function validateSeatCapacity(assignedCount, vehicleSeats, allowedCapacities = [4, 6, 7, 8, 12]) {
  const pax = Number(assignedCount) || 0;
  const cap = Number(vehicleSeats) || 4;
  const isOvercapacity = pax > cap;
  const utilizationPct = cap > 0 ? Math.round((pax / cap) * 100) : 0;

  const sortedAllowed = [...(allowedCapacities || [4, 6, 7, 8, 12])]
    .map(Number)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);

  const recommendedCap =
    sortedAllowed.find((c) => c >= pax) ||
    sortedAllowed[sortedAllowed.length - 1] ||
    cap;

  return {
    valid: !isOvercapacity,
    isOvercapacity,
    isLowOccupancy: !isOvercapacity && cap > 0 && pax / cap < 0.5,
    utilizationPct,
    recommendedCap,
  };
}

export function getVehicleClassInfo(cap) {
  const c = Number(cap) || 4;
  if (c >= 12) return { vehicleType: `${c}S_TRAVELLER`, vehicleClass: `${c}-Seater Tempo Traveller (Force Urbania)`, seatsCapacity: c };
  if (c >= 8) return { vehicleType: `${c}S_MPV`, vehicleClass: `${c}-Seater MPV (Innova / Scorpio / Tavera)`, seatsCapacity: c };
  if (c === 7) return { vehicleType: "7S_SUV", vehicleClass: "7-Seater SUV (Innova / Ertiga)", seatsCapacity: 7 };
  if (c === 6) return { vehicleType: "6S_SUV", vehicleClass: "6-Seater SUV (Ertiga / XL6)", seatsCapacity: 6 };
  return { vehicleType: `${c}S_SEDAN`, vehicleClass: `${c}-Seater Sedan (Dzire / Etios)`, seatsCapacity: c };
}
