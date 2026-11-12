import { WORKSPACES } from "../../workspaces.js";

/**
 * Shared vocabulary for the Control Center. Keys match the API contract in
 * docs/control-center/CONTRACT.md; labels are the words staff see.
 */

export const STAGES = [
  { key: "new", label: "New" },
  { key: "contacted", label: "Contacted" },
  { key: "demo", label: "Demo" },
  { key: "trial", label: "Trial" },
  { key: "proposal", label: "Proposal" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
];
export const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
export const OPEN_STAGES = ["new", "contacted", "demo", "trial", "proposal"];

export const SOURCES = [
  { key: "website", label: "Website" },
  { key: "referral", label: "Referral" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "inbound_call", label: "Inbound call" },
  { key: "outbound", label: "Outbound" },
  { key: "event", label: "Event" },
  { key: "partner", label: "Partner" },
  { key: "other", label: "Other" },
];
export const SOURCE_LABEL = Object.fromEntries(SOURCES.map((s) => [s.key, s.label]));

export const SEGMENTS = [
  { key: "taxi", label: "Taxi operator" },
  { key: "travel_agency", label: "Travel agency" },
  { key: "rental", label: "Self-drive rental" },
  { key: "etms", label: "Employee transport" },
  { key: "gov", label: "Government" },
  { key: "corporate", label: "Corporate" },
  { key: "other", label: "Other" },
];
export const SEGMENT_LABEL = Object.fromEntries(SEGMENTS.map((s) => [s.key, s.label]));

export const ACTIVITY_KINDS = [
  { key: "call", label: "Call", icon: "phone" },
  { key: "whatsapp", label: "WhatsApp", icon: "message" },
  { key: "email", label: "Email", icon: "mail" },
  { key: "meeting", label: "Meeting", icon: "users" },
  { key: "demo", label: "Demo", icon: "monitor" },
  { key: "note", label: "Note", icon: "edit" },
];
export const ACTIVITY_META = Object.fromEntries(ACTIVITY_KINDS.map((k) => [k.key, k]));

export const ACCOUNT_TYPES = [
  { key: "paying", label: "Paying", tone: "ok" },
  { key: "trial", label: "Trial", tone: "info" },
  { key: "demo", label: "Demo", tone: "warn" },
  { key: "internal", label: "Internal", tone: "neutral" },
];
export const ACCOUNT_META = Object.fromEntries(ACCOUNT_TYPES.map((a) => [a.key, a]));

export const LOST_REASONS = [
  "Price too high",
  "Chose a competitor",
  "No budget this year",
  "Not the right fit",
  "No response",
  "Built in-house",
];

/** Workspaces a customer can buy. Enterprise Core comes with every account. */
export const WORKSPACE_OPTIONS = Object.entries(WORKSPACES)
  .filter(([key]) => key !== "enterprise_core")
  .map(([key, w]) => ({ key, label: w.label }));
export const workspaceLabel = (key) => WORKSPACES[key]?.label || key;

/** The host tenants sign in on, used when the API does not send one back. */
export const PLATFORM_HOST = "fleets.zeniafleets.com";
export function consoleSignInUrl(fromApi) {
  if (fromApi) return fromApi;
  const h = window.location.hostname;
  if (h === "localhost" || h === "127.0.0.1" || h.endsWith(".localhost")) return `${window.location.origin}/login`;
  return `https://${PLATFORM_HOST}/login`;
}

// ── formatting ──────────────────────────────────────────────────────────────
export const rupees = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");
export const count = (n) => (Number(n) || 0).toLocaleString("en-IN");
export const pct = (n) => `${Math.round(Number(n) || 0)}%`;

const IST = "Asia/Kolkata";
/** YYYY-MM-DD of a timestamp in India time. A plain YYYY-MM-DD passes through. */
export function istDay(v) {
  if (!v) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return String(v);
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { timeZone: IST });
}
export const today = () => istDay(new Date());
export function shortDate(v) {
  const day = istDay(v);
  if (!day) return "";
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 6));
  const sameYear = y === Number(today().slice(0, 4));
  return dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}
export function dateTime(v) {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: IST });
}
export const isOverdue = (v) => !!v && istDay(v) < today();
export const isDueToday = (v) => !!v && istDay(v) <= today();
export function daysUntil(v) {
  const day = istDay(v);
  if (!day) return null;
  const a = Date.parse(day + "T00:00:00Z");
  const b = Date.parse(today() + "T00:00:00Z");
  return Math.round((a - b) / 86400000);
}
export function addDays(n) {
  const d = new Date(Date.parse(today() + "T00:00:00Z") + n * 86400000);
  return d.toISOString().slice(0, 10);
}

export function initials(s) {
  const raw = String(s || "").split("@")[0].replace(/[._-]+/g, " ").trim();
  if (!raw) return "?";
  const parts = raw.split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || parts[0]?.[1] || "")).toUpperCase();
}

export const slugify = (s) =>
  String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** An allowed origin is scheme plus host (plus optional port), nothing else. */
export const ORIGIN_RE = /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{2,5})?$/i;

/** True when a keyboard shortcut should be ignored because the user is typing. */
export function isTypingTarget(e) {
  const t = e.target;
  if (!t) return false;
  const tag = (t.tagName || "").toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || t.isContentEditable;
}
export const modalOpen = () => !!document.querySelector(".zc [aria-modal='true']");

/** Turns a raw API error into a sentence that says what to do next. */
export function explain(message) {
  const m = String(message || "");
  if (/\((404|405)\)/.test(m)) return "The server does not have this endpoint yet. It ships with the Control Center API update; try again once that is deployed.";
  if (/\(5\d\d\)/.test(m)) return "The server hit an error. Try again in a minute; if it keeps failing, check the API logs.";
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "Could not reach the server. Check your connection, then try again.";
  return m || "Something went wrong. Try again.";
}
