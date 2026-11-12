import React from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";

/** ETMS is per-client. One picker, remembered across the workspace's pages. */
export function useCustomer() {
  const { data } = useAsync(() => api("/corporate/clients"), []);
  const customers = data?.clients || [];
  const [id, setId] = React.useState(() => Number(localStorage.getItem("etms_customer") || 0) || null);
  React.useEffect(() => {
    if (!id && customers.length) {
      const first = customers[0].id;
      setId(first);
      localStorage.setItem("etms_customer", String(first));
    }
  }, [customers, id]);
  const set = (v) => { setId(v); localStorage.setItem("etms_customer", String(v)); };
  return { customerId: id, setCustomerId: set, customers };
}

export function CustomerBar({ customerId, setCustomerId, customers, children }) {
  return (
    <div className="chiprow" style={{ alignItems: "flex-end", gap: 16, marginBottom: 16 }}>
      <div className="field-block" style={{ maxWidth: 320, marginBottom: 0 }}>
        <label>Client</label>
        <select className="input" value={customerId || ""} onChange={(e) => setCustomerId(Number(e.target.value))}>
          {!customers.length && <option value="">No clients yet</option>}
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {children}
    </div>
  );
}

export const g = (v) => (v === "F" ? "Female" : v === "M" ? "Male" : v === "O" ? "Other" : "-");
export const statusPill = (s) => {
  const cls = { boarded: "ok", dropped: "ok", completed: "ok", billed: "ok", allocated: "muted", planned: "muted", booked: "muted", dispatched: "warn", on_trip: "warn", arriving: "warn", no_show: "bad", cancelled: "bad", pending: "muted" }[s] || "muted";
  return <span className={`pill ${cls}`}>{String(s || "").replace(/_/g, " ")}</span>;
};
