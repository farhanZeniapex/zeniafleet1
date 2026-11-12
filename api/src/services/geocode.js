"use strict";
/**
 * COORDINATES → A PLACE A HUMAN CAN READ.
 *
 * The duty slip stamps every odometer photo with a GPS fix, which is exactly
 * right as evidence and useless as information: the office reads
 * "22.30721, 73.18124" on a trip close and still has to open Maps to find out
 * whether the cab started where it was supposed to.
 *
 * Google is used when the fleet has a key (the same GOOGLE_MAPS_KEY the
 * distance service already uses). Without one it falls back to OpenStreetMap's
 * public reverse geocoder: no key, light use, and a required User-Agent.
 * If both are unreachable the coordinates come back formatted, never a lie
 * about where the cab was.
 *
 * Addresses are cached in memory AND written onto the trip by the caller, so a
 * fix is resolved once and never asked for twice.
 */
const cache = new Map();          // "lat,lng" (5dp) → address string
const MAX_CACHE = 500;

const key5 = (lat, lng) => `${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
const coordText = (lat, lng) => `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;

function remember(k, v) {
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
  cache.set(k, v);
}

async function google(lat, lng, apiKey) {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${apiKey}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
  const j = await r.json();
  if (j.status !== "OK" || !j.results?.length) throw new Error(j.status || "no result");
  return j.results[0].formatted_address;
}

// Nominatim asks every caller to identify itself. This is the platform's
// lookup, not any one company's, so the contact is the platform's own:
// PLATFORM_SUPPORT_EMAIL when set, else the ZeniaFleets website.
function osmAgent() {
  const mail = String(process.env.PLATFORM_SUPPORT_EMAIL || "").replace(/["'\s]/g, "");
  const contact = /^[^@<>()]+@[^@<>()]+\.[a-z]{2,}$/i.test(mail) ? `contact ${mail}` : "+https://www.zeniafleets.com";
  return `ZeniaFleets/1.0 (fleet operations; ${contact})`;
}

async function osm(lat, lng) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=17&addressdetails=1`;
  const r = await fetch(url, {
    headers: { "User-Agent": osmAgent() },
    signal: AbortSignal.timeout(6000),
  });
  const j = await r.json();
  if (!j?.display_name) throw new Error("no result");
  // Nominatim returns the full postal chain; the first four parts are the bit
  // a dispatcher recognises ("Alkapuri, Vadodara, Gujarat").
  return String(j.display_name).split(",").slice(0, 4).map((s) => s.trim()).join(", ");
}

/**
 * @returns {Promise<{address: string, source: "google"|"osm"|"coords"}>}
 * Never throws: a failed lookup degrades to the coordinates.
 */
async function reverse(lat, lng, keyOverride) {
  const la = parseFloat(lat), ln = parseFloat(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return { address: null, source: "none" };
  const k = key5(la, ln);
  if (cache.has(k)) return { address: cache.get(k), source: "cache" };

  // GEOCODE_MAPS_KEY exists so a fleet can buy better ADDRESSES without
  // changing its FARES. GOOGLE_MAPS_KEY is also read by distance.js, and that
  // one feeds the fare engine: setting it swaps every quote from haversine to
  // Google road distance. Naming the geocoder's key separately keeps the two
  // decisions apart; falling back means a fleet that wants both still sets one.
  const apiKey = keyOverride || process.env.GEOCODE_MAPS_KEY || process.env.GOOGLE_MAPS_KEY;
  if (apiKey) {
    try { const a = await google(la, ln, apiKey); remember(k, a); return { address: a, source: "google" }; }
    catch (e) { console.warn("[geocode] Google reverse failed:", e.message); }
  }
  try { const a = await osm(la, ln); remember(k, a); return { address: a, source: "osm" }; }
  catch (e) { console.warn("[geocode] OSM reverse failed:", e.message); }

  return { address: coordText(la, ln), source: "coords" };
}

/**
 * Everything a UI needs to SHOW a location: the words, the numbers, a map link
 * that opens where the driver actually was, and a single OpenStreetMap tile to
 * use as a thumbnail (no key, no account, no tracking pixel).
 */
function mapLinks(lat, lng, zoom = 15) {
  const la = parseFloat(lat), ln = parseFloat(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  const n = 2 ** zoom;
  const x = Math.floor(((ln + 180) / 360) * n);
  const latRad = (la * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return {
    lat: la, lng: ln,
    coords: coordText(la, ln),
    google_url: `https://www.google.com/maps?q=${la},${ln}`,
    osm_url: `https://www.openstreetmap.org/?mlat=${la}&mlon=${ln}#map=${zoom}/${la}/${ln}`,
    tile_url: `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`,
  };
}

module.exports = { reverse, mapLinks, coordText };
