// In-memory cache for real-road OSRM geometries
const roadRouteCache = new Map();

/**
 * Snaps waypoints to real asphalt road networks via OSRM.
 * @param {Array<[number, number]>} waypoints - Array of [lat, lng] coordinates.
 * @returns {Promise<Array<[number, number]>>} Snapped [lat, lng] road coordinates.
 */
export async function getSnappedRoadRoute(waypoints) {
  if (!waypoints || waypoints.length < 2) return waypoints || [];

  // Filter out invalid or zero coords
  const valid = waypoints.filter(
    (p) =>
      Array.isArray(p) &&
      p.length >= 2 &&
      p[0] != null &&
      p[1] != null &&
      !isNaN(Number(p[0])) &&
      !isNaN(Number(p[1])) &&
      Number(p[0]) !== 0 &&
      Number(p[1]) !== 0
  );
  if (valid.length < 2) return waypoints || [];

  const cacheKey = valid
    .map((p) => `${Number(p[0]).toFixed(4)},${Number(p[1]).toFixed(4)}`)
    .join(";");

  if (roadRouteCache.has(cacheKey)) {
    return roadRouteCache.get(cacheKey);
  }

  try {
    const coordsStr = valid.map((p) => `${Number(p[1])},${Number(p[0])}`).join(";");
    const ctrl = new AbortController();
    const timeoutId = setTimeout(() => ctrl.abort(), 6000);

    const res = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${coordsStr}?overview=full&geometries=geojson`,
      { signal: ctrl.signal }
    );
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      if (data.code === "Ok" && data.routes?.[0]?.geometry?.coordinates) {
        const snapped = data.routes[0].geometry.coordinates.map((c) => [c[1], c[0]]);
        if (snapped.length > 2) {
          roadRouteCache.set(cacheKey, snapped);
          return snapped;
        }
      }
    }
  } catch (_) {}

  return valid;
}

/**
 * Calculates distance between two points in meters using Haversine formula
 */
export function haversineDistanceM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(Number(lat2) - Number(lat1));
  const dLon = toRad(Number(lon2) - Number(lon1));
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(Number(lat1))) *
      Math.cos(toRad(Number(lat2))) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Dead Reckoning Interpolation: If GPS signal drops while cab is moving,
 * advance an estimated "ghost" position along the planned polyline.
 */
export function estimateDeadReckoningPosition(liveTelemetry, routePoints) {
  const lat = liveTelemetry?.lat != null ? Number(liveTelemetry.lat) : null;
  const lng = liveTelemetry?.lng != null ? Number(liveTelemetry.lng) : null;
  if (lat == null || lng == null) return { isEstimated: false, lat, lng, staleSec: 0 };

  const lastPingMs = liveTelemetry?.last_ping ? new Date(liveTelemetry.last_ping).getTime() : 0;
  const staleSec = lastPingMs > 0 ? Math.max(0, Math.round((Date.now() - lastPingMs) / 1000)) : 0;
  const speedKmh = Number(liveTelemetry?.speed_kmh || 0);

  if (staleSec < 60 || staleSec > 600 || speedKmh < 5 || !Array.isArray(routePoints) || routePoints.length < 2) {
    return { isEstimated: false, lat, lng, staleSec };
  }

  // Find closest vertex on routePoints
  let bestIdx = 0;
  let minD = Infinity;
  for (let i = 0; i < routePoints.length; i++) {
    const d = haversineDistanceM(lat, lng, routePoints[i][0], routePoints[i][1]);
    if (d < minD) {
      minD = d;
      bestIdx = i;
    }
  }

  // Advance along polyline by speed * elapsed time (capped at 2.5 km)
  let remainingM = Math.min(2500, (speedKmh / 3.6) * staleSec);
  let curLat = routePoints[bestIdx][0];
  let curLng = routePoints[bestIdx][1];

  for (let i = bestIdx; i < routePoints.length - 1 && remainingM > 0; i++) {
    const p1 = routePoints[i];
    const p2 = routePoints[i + 1];
    const segM = haversineDistanceM(p1[0], p1[1], p2[0], p2[1]);
    if (segM <= 0) continue;
    if (remainingM <= segM) {
      const ratio = remainingM / segM;
      curLat = p1[0] + (p2[0] - p1[0]) * ratio;
      curLng = p1[1] + (p2[1] - p1[1]) * ratio;
      remainingM = 0;
    } else {
      remainingM -= segM;
      curLat = p2[0];
      curLng = p2[1];
    }
  }

  return { isEstimated: true, lat: curLat, lng: curLng, staleSec };
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  return haversineDistanceM(lat1, lng1, lat2, lng2) / 1000;
}

