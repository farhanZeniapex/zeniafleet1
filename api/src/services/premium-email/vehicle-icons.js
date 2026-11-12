"use strict";
/**
 * VehicleIcon: the correct illustration for the selected category.
 *
 * Clean, minimal side-view silhouettes. Distinct shapes per type (hatchback is
 * short, sedan has a boot, SUV/MUV are taller, traveller/bus are long) so the
 * rider recognises their vehicle at a glance: never one generic car for all.
 *
 * Email note: inline SVG renders in Apple Mail / iOS Mail / most webmail, but
 * Gmail and Outlook strip it. For those, pass `booking.vehicleImage` (a hosted
 * PNG) and VehicleCard will use the <img> instead. The SVG is the always-there
 * fallback + the preview visual.
 */
const { esc } = require("./format");

// Map many API spellings to a canonical icon key.
const KEY_ALIASES = {
  hatchback: "hatchback", hatch: "hatchback", mini: "hatchback",
  sedan: "sedan", saloon: "sedan", dzire: "sedan", etios: "sedan",
  premium: "premium", luxury: "premium", business: "premium",
  suv: "suv", crysta: "suv", fortuner: "suv", scorpio: "suv",
  muv: "muv", mpv: "muv", ertiga: "muv", innova: "muv", carens: "muv",
  traveller: "traveller", tempo: "traveller", "tempo traveller": "traveller", van: "traveller",
  bus: "bus", coach: "bus", minibus: "traveller",
};

function keyFor(type) {
  const t = String(type || "").toLowerCase().replace(/[^a-z ]/g, "").trim();
  if (KEY_ALIASES[t]) return KEY_ALIASES[t];
  for (const alias of Object.keys(KEY_ALIASES)) if (t.includes(alias)) return KEY_ALIASES[alias];
  return "sedan"; // sensible default; caller can override via hosted image
}

// Each icon: a 64x34 side view. body = brand-ish fill, wheels = dark.
function svg(body, { size = 76, body: bodyColor = "#1CA39A", glass = "#DCEEEC", wheel = "#2A3A3E" } = {}) {
  const h = Math.round(size * 34 / 64);
  return `<svg width="${size}" height="${h}" viewBox="0 0 64 34" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="vehicle" style="display:block">${body(bodyColor, glass, wheel)}</svg>`;
}

const ICONS = {
  hatchback: (c, g, w) => `
    <path d="M4 22 Q4 15 12 14 L20 8 Q22 6 26 6 L40 6 Q45 6 47 10 L52 14 Q60 15 60 22 L60 24 Q60 26 58 26 L6 26 Q4 26 4 24 Z" fill="${c}"/>
    <path d="M22 9 L38 9 Q42 9 44 12 L46 14 L24 14 L22 14 Z" fill="${g}"/>
    <circle cx="18" cy="26" r="5" fill="${w}"/><circle cx="18" cy="26" r="2" fill="#fff"/>
    <circle cx="47" cy="26" r="5" fill="${w}"/><circle cx="47" cy="26" r="2" fill="#fff"/>`,
  sedan: (c, g, w) => `
    <path d="M2 23 Q2 17 10 16 L18 9 Q20 7 25 7 L41 7 Q47 7 49 11 L56 16 Q62 17 62 23 L62 25 Q62 27 60 27 L4 27 Q2 27 2 25 Z" fill="${c}"/>
    <path d="M21 10 L34 10 L34 15 L18 15 L18 14 Z M36 10 L40 10 Q44 10 46 13 L48 15 L36 15 Z" fill="${g}"/>
    <circle cx="17" cy="27" r="5.2" fill="${w}"/><circle cx="17" cy="27" r="2" fill="#fff"/>
    <circle cx="48" cy="27" r="5.2" fill="${w}"/><circle cx="48" cy="27" r="2" fill="#fff"/>`,
  premium: (c, g, w) => `
    <path d="M2 23 Q2 16 10 15 L18 8 Q20 6 26 6 L42 6 Q48 6 50 10 L57 15 Q62 16 62 23 L62 25 Q62 27 60 27 L4 27 Q2 27 2 25 Z" fill="${c}"/>
    <path d="M22 9 L35 9 L35 14 L19 14 L19 13 Z M37 9 L41 9 Q45 9 47 12 L49 14 L37 14 Z" fill="${g}"/>
    <rect x="6" y="20" width="52" height="1.6" fill="#ffffff" opacity="0.5"/>
    <circle cx="17" cy="27" r="5.2" fill="${w}"/><circle cx="17" cy="27" r="2" fill="#fff"/>
    <circle cx="48" cy="27" r="5.2" fill="${w}"/><circle cx="48" cy="27" r="2" fill="#fff"/>`,
  suv: (c, g, w) => `
    <path d="M3 24 Q3 15 9 14 L14 7 Q16 5 22 5 L44 5 Q50 5 52 8 L57 14 Q61 15 61 24 L61 26 Q61 28 59 28 L5 28 Q3 28 3 26 Z" fill="${c}"/>
    <path d="M18 8 L30 8 L30 14 L15 14 L15 12 Z M33 8 L44 8 Q48 8 49 11 L50 14 L33 14 Z" fill="${g}"/>
    <circle cx="18" cy="28" r="5.6" fill="${w}"/><circle cx="18" cy="28" r="2.2" fill="#fff"/>
    <circle cx="47" cy="28" r="5.6" fill="${w}"/><circle cx="47" cy="28" r="2.2" fill="#fff"/>`,
  muv: (c, g, w) => `
    <path d="M3 24 Q3 14 8 13 L12 6 Q14 4 20 4 L46 4 Q52 4 54 8 L58 13 Q61 15 61 24 L61 26 Q61 28 59 28 L5 28 Q3 28 3 26 Z" fill="${c}"/>
    <path d="M16 7 L27 7 L27 13 L14 13 L14 11 Z M30 7 L40 7 L40 13 L30 13 Z M43 7 L47 7 Q50 7 51 10 L52 13 L43 13 Z" fill="${g}"/>
    <circle cx="18" cy="28" r="5.6" fill="${w}"/><circle cx="18" cy="28" r="2.2" fill="#fff"/>
    <circle cx="47" cy="28" r="5.6" fill="${w}"/><circle cx="47" cy="28" r="2.2" fill="#fff"/>`,
  traveller: (c, g, w) => `
    <path d="M3 26 L3 9 Q3 5 8 5 L48 5 Q54 5 57 9 L61 15 L61 26 Q61 28 59 28 L5 28 Q3 28 3 26 Z" fill="${c}"/>
    <path d="M8 8 L20 8 L20 15 L8 15 Z M23 8 L34 8 L34 15 L23 15 Z M37 8 L47 8 L47 15 L37 15 Z M50 9 L54 9 Q57 11 58 15 L50 15 Z" fill="${g}"/>
    <circle cx="17" cy="28" r="5.4" fill="${w}"/><circle cx="17" cy="28" r="2.1" fill="#fff"/>
    <circle cx="48" cy="28" r="5.4" fill="${w}"/><circle cx="48" cy="28" r="2.1" fill="#fff"/>`,
  bus: (c, g, w) => `
    <path d="M2 27 L2 8 Q2 5 6 5 L58 5 Q62 5 62 9 L62 27 Q62 29 60 29 L4 29 Q2 29 2 27 Z" fill="${c}"/>
    <path d="M6 9 L16 9 L16 15 L6 15 Z M19 9 L29 9 L29 15 L19 15 Z M32 9 L42 9 L42 15 L32 15 Z M45 9 L55 9 L55 15 L45 15 Z" fill="${g}"/>
    <rect x="4" y="20" width="56" height="2" fill="#ffffff" opacity="0.4"/>
    <circle cx="16" cy="29" r="5.2" fill="${w}"/><circle cx="16" cy="29" r="2" fill="#fff"/>
    <circle cx="48" cy="29" r="5.2" fill="${w}"/><circle cx="48" cy="29" r="2" fill="#fff"/>`,
};

/** Inline SVG for a vehicle category. */
function vehicleIconSvg(type, opts = {}) {
  const key = keyFor(type);
  return svg(ICONS[key] || ICONS.sedan, opts);
}

/** Human label + a sensible capacity hint when the API didn't give one. */
const DEFAULT_CAPACITY = { hatchback: "4", sedan: "4", premium: "4", suv: "6+1", muv: "6+1", traveller: "12+1", bus: "20+" };

/** Per-category descriptor + luggage hint, so the vehicle card carries real detail. */
const VEHICLE_META = {
  hatchback: { tagline: "Budget-friendly & easy to park", bags: 2 },
  sedan:     { tagline: "Comfortable for city & highway trips", bags: 3 },
  premium:   { tagline: "Premium comfort for business travel", bags: 3 },
  suv:       { tagline: "Extra comfort & space for long journeys", bags: 4 },
  muv:       { tagline: "Spacious ride for families & groups", bags: 4 },
  traveller: { tagline: "Ideal for large groups & tours", bags: 8 },
  bus:       { tagline: "For big group travel", bags: 15 },
};

module.exports = { keyFor, vehicleIconSvg, DEFAULT_CAPACITY, VEHICLE_META };
