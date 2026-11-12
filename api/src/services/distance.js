"use strict";
/**
 * Road distance in km.
 * Production uses Google Distance Matrix. Locally we prefer the same when a key
 * is present; otherwise haversine x ROAD_FACTOR from coordinates (the website
 * always sends lat/longs from Google Places, so this path is deterministic).
 */
const ROAD_FACTOR = 1.25;

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

async function googleDistanceKm(origin, destination, key) {
  const url =
    "https://maps.googleapis.com/maps/api/distancematrix/json" +
    `?origins=${encodeURIComponent(origin)}&destinations=${encodeURIComponent(destination)}&key=${key}`;
  const res = await fetch(url);
  const json = await res.json();
  const el = json?.rows?.[0]?.elements?.[0];
  if (el?.status === "OK" && el?.distance?.value != null) {
    return el.distance.value / 1000;
  }
  throw new Error(`Distance Matrix failed: ${el?.status || json?.status}`);
}

/**
 * @param {object} p { pickup, drop, pickup_lat, pickup_long, drop_lat, drop_long }
 * @returns {Promise<number>} km (3 decimals)
 */
async function getDistanceKm(p, keyOverride) {
  // keyOverride lets a tenant-aware caller pass its own Google Maps key
  // (services/tenant-config.mapsKey). Omitted -> the shared platform env key.
  const key = keyOverride || process.env.GOOGLE_MAPS_KEY;
  if (key) {
    try {
      const km = await googleDistanceKm(p.pickup, p.drop, key);
      return Math.round(km * 1000) / 1000;
    } catch (err) {
      console.warn("[distance] Google failed, falling back to haversine:", err.message);
    }
  }
  const lat1 = parseFloat(p.pickup_lat);
  const lon1 = parseFloat(p.pickup_long);
  const lat2 = parseFloat(p.drop_lat);
  const lon2 = parseFloat(p.drop_long);
  if ([lat1, lon1, lat2, lon2].some((v) => Number.isNaN(v))) {
    throw Object.assign(new Error("pickup/drop coordinates are required"), { statusCode: 400 });
  }
  const km = haversineKm(lat1, lon1, lat2, lon2) * ROAD_FACTOR;
  return Math.round(km * 1000) / 1000;
}

module.exports = { getDistanceKm, haversineKm };
