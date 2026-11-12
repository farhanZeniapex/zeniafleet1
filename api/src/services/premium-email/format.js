"use strict";
/**
 * Formatting + safety helpers.
 *
 * The golden rule of this system: a customer must NEVER see `undefined`, `null`,
 * `NaN`, `₹undefined`, `N/A` or an empty placeholder. `has()` decides whether a
 * section renders at all; if the data isn't there, the section is omitted.
 */

/** True only for a real, showable value. Zero is showable; empty/null/NaN is not. */
function has(v) {
  if (v === null || v === undefined) return false;
  if (typeof v === "number") return !Number.isNaN(v);
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    return s !== "" && s !== "null" && s !== "undefined" && s !== "n/a" && s !== "nan";
  }
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/** Rupees: 1850 -> "₹1,850". Returns null when not showable (caller hides the row). */
function inr(v) {
  if (!has(v)) return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[₹,\s]/g, ""));
  if (Number.isNaN(n)) return null;
  return "₹" + Math.round(n).toLocaleString("en-IN");
}

/** A plain integer with a unit, e.g. km(32) -> "32 KM". */
function km(v, unit = "KM") {
  if (!has(v)) return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  if (Number.isNaN(n)) return null;
  return `${Math.round(n)} ${unit}`;
}

/** Escape user/API text before it goes into HTML. */
function esc(v) {
  if (!has(v)) return "";
  return String(v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** First non-empty of the given candidates, or null. */
function firstOf(...vals) {
  for (const v of vals) if (has(v)) return v;
  return null;
}

/** "12 Aug 2026" from a Date | ISO string | "12 August 2026" passthrough. */
function prettyDate(v) {
  if (!has(v)) return null;
  if (/^\d{1,2}\s+\w+\s+\d{4}$/.test(String(v).trim())) return String(v).trim();
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return has(v) ? String(v) : null;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

module.exports = { has, inr, km, esc, firstOf, prettyDate };
