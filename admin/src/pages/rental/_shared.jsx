import React from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { StatCard } from "../../components/ui.jsx";

/**
 * Self-Drive Rental - shared bits for the workspace's screens.
 *
 * The booking lifecycle drives everything, so its status vocabulary and colours
 * live here once rather than being re-guessed on every page.
 */
export const RENTAL_STATUS = {
  draft: { label: "Draft", tone: "muted" },
  quote: { label: "Quote", tone: "muted" },
  pending_kyc: { label: "Pending KYC", tone: "warn" },
  pending_payment: { label: "Pending payment", tone: "warn" },
  confirmed: { label: "Confirmed", tone: "info" },
  ready: { label: "Ready for handover", tone: "warn" },
  handover: { label: "Handover", tone: "warn" },
  active: { label: "On rent", tone: "ok" },
  extension_requested: { label: "Extension asked", tone: "warn" },
  overdue: { label: "Overdue", tone: "bad" },
  returned: { label: "Returned", tone: "info" },
  inspection: { label: "In inspection", tone: "warn" },
  settlement: { label: "Settling", tone: "warn" },
  completed: { label: "Completed", tone: "ok" },
  billed: { label: "Billed", tone: "ok" },
  no_show: { label: "No show", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "bad" },
};

// The administrative early moves an operator makes from the reservation screen.
// The heavy steps (handover, return, settle) have dedicated screens that do the
// real work - inspection, deposit, invoice - so they are deliberately absent.
export const ADMIN_NEXT = {
  draft: ["confirmed", "cancelled"],
  pending_kyc: ["confirmed", "cancelled"],
  pending_payment: ["confirmed", "cancelled"],
  confirmed: ["ready", "cancelled", "no_show"],
  ready: ["cancelled", "no_show"],
};

export function RentalPill({ status }) {
  const s = RENTAL_STATUS[status] || { label: String(status || "-").replace(/_/g, " "), tone: "muted" };
  return <span className={`pill dot ${s.tone}`}>{s.label}</span>;
}

export const VEHICLE_STATE = {
  available: { label: "Available", tone: "ok" },
  on_rent: { label: "On rent", tone: "info" },
  booked: { label: "Booked", tone: "warn" },
  maintenance: { label: "Maintenance", tone: "bad" },
  inspection: { label: "Inspection", tone: "warn" },
  unlisted: { label: "Unlisted", tone: "muted" },
};
export function StatePill({ state }) {
  const s = VEHICLE_STATE[state] || { label: state || "-", tone: "muted" };
  return <span className={`pill dot ${s.tone}`}>{s.label}</span>;
}

// dates arrive as ISO; the desk reads them, so keep it short and local
export const fmtDate = (v) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" }) : "-");
export const fmtDateTime = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");
export const days = (a, b) => (a && b ? Math.max(1, Math.round((new Date(b) - new Date(a)) / 86400000)) : 0);
export const rupees = (v) => "₹" + Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
/** Compact rupees for chart axes: ₹1.2L, ₹45k */
export const rupeesShort = (v) => {
  const n = Number(v || 0);
  if (Math.abs(n) >= 1e7) return "₹" + (n / 1e7).toFixed(1).replace(/\.0$/, "") + "Cr";
  if (Math.abs(n) >= 1e5) return "₹" + (n / 1e5).toFixed(1).replace(/\.0$/, "") + "L";
  if (Math.abs(n) >= 1e3) return "₹" + Math.round(n / 1e3) + "k";
  return "₹" + Math.round(n);
};
/** "2h ago" style relative time for feeds. */
export const ago = (v) => {
  if (!v) return "";
  const m = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return m + "m ago";
  const h = Math.round(m / 60);
  if (h < 24) return h + "h ago";
  return Math.round(h / 24) + "d ago";
};

/**
 * One fetch of the fleet + customer lists, shared by every screen that needs to
 * turn a vehicle_id or customer_ref into something a human recognises. Cached by
 * useAsync, so opening four rental screens still costs two requests.
 */
export function useRentalMaps() {
  const veh = useAsync(() => api("/rental/vehicles"), []);
  const cust = useAsync(() => api("/rental/customers?limit=200"), []);
  const vehicles = veh.data?.vehicles || [];
  const customers = cust.data?.customers || [];
  const vBy = React.useMemo(() => Object.fromEntries(vehicles.map((v) => [v.vehicle_id, v])), [vehicles]);
  const cBy = React.useMemo(() => Object.fromEntries(customers.map((c) => [c.id, c])), [customers]);
  return {
    vehicles, customers, vBy, cBy,
    vehLabel: (id) => vBy[id]?.registration_number || (id ? `Vehicle #${id}` : "-"),
    vehSub: (id) => vBy[id]?.brand_model || "",
    custLabel: (id) => cBy[id]?.name || (id ? `Customer #${id}` : "-"),
    custPhone: (id) => cBy[id]?.phone || "",
    loading: veh.loading || cust.loading,
    reload: () => { veh.reload(); cust.reload(); },
  };
}

/**
 * The KPI tile every rental screen uses. A thin alias of the design-system
 * StatCard so older call sites (value/label/tone) keep working and newer ones
 * can add an icon, a delta, a sparkline or a click-through.
 */
export function Kpi({ value, label, tone, icon, delta, deltaLabel, sub, spark, to, onClick, compact }) {
  return <StatCard value={value} label={label} tone={tone} icon={icon} delta={delta} deltaLabel={deltaLabel} sub={sub} spark={spark} to={to} onClick={onClick} compact={compact} />;
}
