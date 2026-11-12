import React, { useState } from "react";
import { api, inr } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";

const SERVICE_ORDER = ["airport", "rental_4_40", "rental_8_80", "outstation"];
const VCLASSES = ["Sedan", "SUV", "Innova Crysta"];

export default function CorporateStateRates() {
  const { loading, data, error } = useAsync(() => api("/corporate/state-rates"), []);
  const [active, setActive] = useState(0);
  if (loading) return <div className="empty">Loading rate master…</div>;
  if (error) return <div className="error-note">{error}</div>;

  const states = data.states;
  const labels = data.serviceLabels;
  const st = states[active];
  const cellFor = (svc, vc) => (st?.cells || []).find((c) => c.service === svc && c.vehicle_class === vc);
  const fmt = (svc, c) => {
    if (!c) return "-";
    if (svc === "outstation") return `₹${c.base}/km · driver ₹${c.driver} · night ₹${c.night} · min ${c.min_km_per_day}km/day`;
    if (svc === "airport") return `₹${c.base} flat · +₹${c.extra_km}/km`;
    return `₹${c.base} (${c.incl_hr}h/${c.incl_km}km) · +₹${c.extra_km}/km · +₹${c.extra_hr}/hr`;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>State Rate Master</h1>
          <div className="sub">Your own list rates per state: quotations are priced from these</div>
        </div>
        {st?.is_sample ? <span className="pill warn">Sample · review</span> : null}
      </div>

      <div className="tabs">
        {states.map((s, i) => (
          <button key={s.state} className={i === active ? "active" : ""} onClick={() => setActive(i)}>{s.state_code}</button>
        ))}
      </div>

      <div style={{ marginBottom: 10, fontWeight: 700 }}>{st?.state} · version {st?.version_label}</div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Service</th>{VCLASSES.map((v) => <th key={v}>{v}</th>)}</tr>
          </thead>
          <tbody>
            {SERVICE_ORDER.map((svc) => (
              <tr key={svc}>
                <td style={{ fontWeight: 700 }}>{labels[svc] || svc}</td>
                {VCLASSES.map((vc) => (
                  <td key={vc} style={{ fontSize: 12, whiteSpace: "normal", minWidth: 180 }}>{fmt(svc, cellFor(svc, vc))}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ color: "var(--ink-faint)", fontSize: 12.5, marginTop: 10 }}>
        Toll: extra at actuals · GST 5% extra as applicable. These sample rates come from the design's SalesEngine and are flagged for review before use.
      </p>
    </>
  );
}
