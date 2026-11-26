import React from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import "./etms.css";

/** ETMS is per-client. One picker, remembered across the workspace's pages. */
export function useCustomer() {
  const { data } = useAsync(() => api("/corporate/clients"), []);
  const rawCustomers = data?.clients || [];

  // Filter active clients (exclude archived/inactive)
  const customers = React.useMemo(() => {
    return rawCustomers.filter((c) => {
      if (c.status === 0) return false;
      const lower = (c.name || "").toLowerCase();
      if (lower.includes("archived")) return false;
      return true;
    });
  }, [rawCustomers]);

  const [id, setId] = React.useState(() => Number(localStorage.getItem("etms_customer") || 0) || null);
  React.useEffect(() => {
    if (customers.length) {
      const valid = customers.some((c) => c.id === id);
      if (!valid) {
        const preferred =
          customers.find((c) => c.name?.toLowerCase().includes("vishva")) ||
          customers.find((c) => c.name?.toLowerCase().includes("yug")) ||
          customers[0];
        const first = preferred ? preferred.id : customers[0]?.id;
        setId(first);
        localStorage.setItem("etms_customer", String(first));
      }
    }
  }, [customers, id]);
  const set = (v) => { setId(v); localStorage.setItem("etms_customer", String(v)); };
  const currentCustomer = customers.find((c) => c.id === id) || null;
  return { customerId: id, setCustomerId: set, customers, currentCustomer };
}

/**
 * Standard Client selector and filter toolbar.
 * Bound to White-label CSS variables and standard 38px inputs.
 */
export function CustomerBar({ customerId, setCustomerId, customers, cust, children }) {
  const cId = customerId !== undefined ? customerId : cust?.customerId;
  const setCId = setCustomerId || cust?.setCustomerId;
  const cList = customers !== undefined ? customers : (cust?.customers || []);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-end",
        gap: 12,
        marginBottom: 20,
        flexWrap: "wrap",
        background: "var(--surface)",
        border: "1px solid var(--line)",
        padding: "14px 18px",
        borderRadius: 12,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 200, maxWidth: 300 }}>
        <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
          Corporate Client
        </label>
        <select
          className="etms-select"
          value={cId || ""}
          onChange={(e) => setCId && setCId(Number(e.target.value))}
        >
          {!cList.length && <option value="">Corporate Account</option>}
          {cList.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      {children}
    </div>
  );
}

/**
 * Unified Header for all ETMS screens.
 * Responsive, dynamically follows the white-label theme (--ink, --brand, --line).
 */
export function EtmsHeader({ title, subtitle, badge, badgeColor = "ok", actions, children }) {
  return (
    <div className="etms-header">
      <div>
        <h1>
          {title}
          {badge && (
            <span
              className={`etms-badge etms-badge--${badgeColor}`}
              style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase" }}
            >
              {badge}
            </span>
          )}
        </h1>
        {subtitle && <div className="sub">{subtitle}</div>}
      </div>
      {actions && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {actions}
        </div>
      )}
      {children}
    </div>
  );
}

export const g = (v) => (v === "F" ? "Female" : v === "M" ? "Male" : v === "O" ? "Other" : "-");

export const fmtPhone = (p) => {
  if (!p) return "-";
  const clean = String(p).replace(/\D/g, "");
  if (clean.length === 10) return `+91 ${clean.slice(0, 5)} ${clean.slice(5)}`;
  if (clean.length === 12 && clean.startsWith("91")) return `+91 ${clean.slice(2, 7)} ${clean.slice(7)}`;
  return p;
};

export function VehicleBadge({ reg, model, className = "" }) {
  if (!reg && !model) return <span className="sub">-</span>;
  const cleanModel = (model || "").replace(/^(Toyota|Maruti|Hyundai|Tata|Mahindra)\s+/i, "");
  return (
    <span
      className={`etms-mono-badge ${className}`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: "0.03em",
        padding: "2px 7px",
        borderRadius: 4,
        background: "var(--surface-2, rgba(0,0,0,0.04))",
        border: "1px solid var(--line, #e2e8f0)",
        color: "var(--text-1, #1e293b)",
        whiteSpace: "nowrap",
      }}
    >
      <strong style={{ fontWeight: 700, letterSpacing: "0.06em" }}>{reg || "FLEET"}</strong>
      {model && <span style={{ color: "var(--text-3, #64748b)", fontWeight: 500 }}>· {cleanModel || model}</span>}
    </span>
  );
}

export function EscortPill({ label = "ESCORT" }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        fontSize: 9.5,
        fontWeight: 700,
        letterSpacing: "0.05em",
        textTransform: "uppercase",
        padding: "1px 5px",
        borderRadius: 3,
        background: "rgba(147, 51, 234, 0.08)",
        color: "#7e22ce",
        border: "1px solid rgba(147, 51, 234, 0.2)",
        marginLeft: 6,
        verticalAlign: "middle",
      }}
    >
      {label}
    </span>
  );
}

export function OtpBadge({ otp, label = "OTP" }) {
  if (!otp) return null;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: "0.06em",
        padding: "1px 6px",
        borderRadius: 4,
        background: "rgba(2, 132, 199, 0.08)",
        border: "1px solid rgba(2, 132, 199, 0.25)",
        color: "#0284c7",
      }}
    >
      <span style={{ fontSize: 9.5, color: "var(--text-3, #64748b)", fontWeight: 700 }}>{label}</span>
      <strong style={{ letterSpacing: "0.12em" }}>{otp}</strong>
    </span>
  );
}

export const statusPill = (s, isMidRoute = false) => {
  const norm = String(s || "").toLowerCase();
  if (isMidRoute || norm === "mid_route_drop" || norm === "mid_route") {
    return (
      <span className="etms-badge etms-badge--warn" style={{ display: "inline-flex", alignItems: "center", gap: 5, letterSpacing: "0.03em" }}>
        <span className="etms-dot etms-dot--warn" /> Mid-Route Drop
      </span>
    );
  }
  if (norm === "stranded" || norm === "stranded_en_route") {
    return (
      <span className="etms-badge etms-badge--bad" style={{ display: "inline-flex", alignItems: "center", gap: 5, letterSpacing: "0.03em" }}>
        <span className="etms-dot etms-dot--bad" /> Stranded En-Route
      </span>
    );
  }
  if (norm === "relief_awaited" || norm === "cab_failed") {
    return (
      <span className="etms-badge etms-badge--warn" style={{ display: "inline-flex", alignItems: "center", gap: 5, letterSpacing: "0.03em" }}>
        <span className="etms-dot etms-dot--warn" /> Relief Cab Awaited
      </span>
    );
  }
  if (norm === "transferred_to_rescue" || norm === "rescue_transferred") {
    return (
      <span className="etms-badge etms-badge--ok" style={{ display: "inline-flex", alignItems: "center", gap: 5, letterSpacing: "0.03em" }}>
        <span className="etms-dot etms-dot--ok" /> Transferred to Rescue
      </span>
    );
  }
  let badgeCls = "etms-badge--brand";
  let dotCls = "etms-dot--brand";
  let label = String(s || "").replace(/_/g, " ");

  if (["boarded", "dropped", "completed", "billed", "active", "pass", "delivered"].includes(norm)) {
    badgeCls = "etms-badge--ok";
    dotCls = "etms-dot--ok";
    if (norm === "dropped") label = "Dropped at Office";
  } else if (["on_trip", "in_progress", "dispatched", "arriving", "moving", "pending", "breakdown_halted", "rescue_dispatched"].includes(norm)) {
    if (norm === "on_trip" || norm === "in_progress") {
      badgeCls = "etms-badge--ok";
      dotCls = "etms-dot--ok";
      label = "On Trip";
    } else {
      badgeCls = "etms-badge--warn";
      dotCls = "etms-dot--warn";
    }
  } else if (["no_show", "cancelled", "sos", "alert", "fail", "breached", "unresolved"].includes(norm)) {
    badgeCls = "etms-badge--bad";
    dotCls = "etms-dot--bad";
  } else if (["allocated", "scheduled"].includes(norm)) {
    badgeCls = "etms-badge--brand";
    dotCls = "etms-dot--brand";
  }
  return (
    <span className={`etms-badge ${badgeCls}`} style={{ display: "inline-flex", alignItems: "center", gap: 5, letterSpacing: "0.03em" }}>
      <span className={`etms-dot ${dotCls}`} />
      <span>{label}</span>
    </span>
  );
};

/**
 * Standard enterprise corridor name cleaner.
 * Strips duplicate prefixes like "Route #1: ", "Corridor #2: " to keep UI short and smart.
 */
export function cleanCorridorName(name) {
  if (!name) return "Corridor";
  return String(name)
    .replace(/^Route\s*#?\d+:?\s*/i, "")
    .replace(/^Corridor\s*#?\d+:?\s*/i, "")
    .trim();
}

