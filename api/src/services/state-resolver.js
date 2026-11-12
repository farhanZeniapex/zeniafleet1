"use strict";
/**
 * Which state is this customer standing in?
 *
 * It decides which rate card prices their trip, so it has to be right far more
 * often than it is convenient. Four sources, cheapest and most certain first:
 *
 *   1. an explicit state on the request     : the desk said so
 *   2. a state name inside the pickup address: Google Places already returned
 *                                               "Ahmedabad, Gujarat, India"
 *   3. the pickup city in the India directory: free, instant, 524 cities
 *   4. Google reverse geocoding on the pickup lat/long: the fallback that
 *      handles a village nobody has heard of, and the only one that costs money
 *
 * Every answer carries `via`, so a quote can always be traced back to how its
 * state was decided rather than being taken on faith. When nothing resolves it
 * returns null and the caller falls back to the default card: a customer must
 * never be refused a price because we could not classify their address.
 *
 * PICKUP, NOT DROP. A Mumbai customer going to Pune is a Mumbai customer: the
 * cab starts at their door and the local cost base is where the cab lives.
 */
const geo = require("../data/india-geo");

// Reverse geocoding is a paid call and the same pickup point recurs constantly
// (an airport, a station, an office park), so results are held for the life of
// the process. Keyed to ~110 m, which is far finer than a state border needs.
const cache = new Map();
const CACHE_MAX = 5000;
const coordKey = (lat, lng) => `${Number(lat).toFixed(3)},${Number(lng).toFixed(3)}`;

function remember(key, value) {
  if (cache.size >= CACHE_MAX) cache.clear(); // simplest bound that cannot leak
  cache.set(key, value);
  return value;
}

const answer = (state, via) => (state ? { state: state.state, code: state.code, ut: !!state.ut, via } : null);

async function googleStateOf(lat, lng, key) {
  const url =
    "https://maps.googleapis.com/maps/api/geocode/json" +
    `?latlng=${encodeURIComponent(`${lat},${lng}`)}&result_type=administrative_area_level_1&key=${key}`;
  const res = await fetch(url);
  const json = await res.json();
  if (json.status !== "OK" || !json.results?.length) {
    throw new Error(`Geocoding returned ${json.status}${json.error_message ? `: ${json.error_message}` : ""}`);
  }
  for (const result of json.results) {
    for (const c of result.address_components || []) {
      if (!c.types?.includes("administrative_area_level_1")) continue;
      // Google says "National Capital Territory of Delhi"; the directory says
      // "Delhi". findState() knows both.
      const hit = geo.findState(c.long_name) || geo.findState(c.short_name);
      if (hit) return hit;
    }
  }
  throw new Error("no administrative_area_level_1 in the geocoding result");
}

/**
 * @param p { state, state_code, pickup_city, pickup, pickup_address, pickup_lat, pickup_long }
 * @returns {Promise<{state, code, ut, via}|null>}
 */
async function resolve(p = {}) {
  // 1: told outright.
  const told = geo.findState(p.state_code) || geo.findState(p.state);
  if (told) return answer(told, "explicit");

  // 2: the address Google Places already handed us.
  const inText = geo.stateInText(p.pickup_address || p.pickup);
  if (inText) return answer(inText, "pickup_address");

  // 3: the city, through the directory.
  const byCity = geo.stateOfCity(p.pickup_city) || geo.stateOfCity(String(p.pickup || "").split(",")[0]);
  if (byCity) return answer(geo.findState(byCity), "city_directory");

  // 4: reverse geocode the coordinates.
  const lat = parseFloat(p.pickup_lat), lng = parseFloat(p.pickup_long);
  const key = process.env.GOOGLE_MAPS_KEY;
  if (!Number.isNaN(lat) && !Number.isNaN(lng) && key) {
    const ck = coordKey(lat, lng);
    if (cache.has(ck)) {
      const hit = cache.get(ck);
      return hit ? answer(hit, "google_cached") : null;
    }
    try {
      const hit = await googleStateOf(lat, lng, key);
      remember(ck, hit);
      return answer(hit, "google");
    } catch (err) {
      // A geocoding outage must not stop anyone quoting. The default card is a
      // worse price than the right state's, and infinitely better than none.
      console.warn("[state-resolver] reverse geocoding failed:", err.message);
      remember(ck, null);
    }
  }
  return null;
}

/** Synchronous best effort: for callers that must not await (list rendering). */
function resolveSync(p = {}) {
  const told = geo.findState(p.state_code) || geo.findState(p.state);
  if (told) return answer(told, "explicit");
  const inText = geo.stateInText(p.pickup_address || p.pickup);
  if (inText) return answer(inText, "pickup_address");
  const byCity = geo.stateOfCity(p.pickup_city) || geo.stateOfCity(String(p.pickup || "").split(",")[0]);
  if (byCity) return answer(geo.findState(byCity), "city_directory");
  return null;
}

module.exports = { resolve, resolveSync, _cache: cache };
