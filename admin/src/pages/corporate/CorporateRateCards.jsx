import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { api, inr } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";

const SERVICES = [
  { key: "airport", label: "Airport", title: "Airport Pickup / Drop", cols: ["≤ 15 KM", "15-25 KM", "25-50 KM", "50 KM+ · ₹/KM"], note: "Read across each row as fixed slabs: e.g. first slab is the flat fare. Beyond 50 km billed at ₹/km. Toll / parking / state tax at actuals. GST extra." },
  { key: "rental", label: "Rental", title: "Rental · local packages", cols: ["8H / 80 KM", "12H / 120 KM", "EXTRA ₹/KM", "EXTRA ₹/HR"], note: "Read across each row as fixed slabs: first slab is the base package. Extra km & hr beyond package. GST extra; toll/parking at actuals." },
  { key: "outstation", label: "Outstation", title: "Outstation · per-km + allowance", cols: ["PER KM", "MIN KM/DAY", "DRIVER ALLOW.", "NIGHT CHARGE"], note: "Per-km beyond minimum km/day. Driver allowance + night charge as shown. Inter-state levy, toll & parking at actuals. GST extra." },
];
const CLASSES = ["Sedan", "SUV", "Innova Crysta"];

function cellCols(svc, cell) {
  if (svc === "airport") return [inr(cell.slab1), inr(cell.slab2), inr(cell.slab3), `₹${cell.extra_km}`];
  if (svc === "rental") return [inr(cell.slab1), inr(cell.slab2), `₹${cell.extra_km}`, `₹${cell.extra_hr}`];
  return [`₹${cell.extra_km}`, `${cell.min_km_day} km`, inr(cell.driver_allow), inr(cell.night_charge)];
}

export default function CorporateRateCards() {
  const [clientId, setClientId] = useState(null);
  const { loading, data, error } = useAsync(() => api(`/corporate/rate-cards${clientId ? `?client_id=${clientId}` : ""}`), [clientId]);
  const [stateKey, setStateKey] = useState(null);
  const [svc, setSvc] = useState("airport");
  const [q, setQ] = useState("");

  // the client list only changes when a contract is onboarded: keep the last
  // loaded list on screen while a newly clicked client's card is fetching, so
  // the sidebar never blinks empty between selections
  const [clients, setClients] = useState([]);
  useEffect(() => { if (data?.clients) setClients(data.clients); }, [data]);
  const shown = clients.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));

  // when a client's states load, default to the home/first state
  useEffect(() => {
    if (data?.states?.length) {
      const home = data.states.find((s) => s.is_home_state) || data.states[0];
      setStateKey((cur) => (data.states.some((s) => s.state === cur) ? cur : home.state));
    } else setStateKey(null);
  }, [data]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Rate Cards</h1>
          <div className="sub">Contracted state-wise pricing</div>
        </div>
      </div>
      {error && <div className="error-note">{error}</div>}

      <div className="rc-md">
        {/* client sidebar: search on top, one row per client, contract state at a glance */}
        <aside className="rc-md__side">
          <div className="rc-md__search">
            <span className="rc-md__search-ico">⌕</span>
            <input placeholder={`Search ${clients.length} clients…`} value={q} onChange={(e) => setQ(e.target.value)} />
            {q && <button className="rc-md__clear" onClick={() => setQ("")} title="Clear">×</button>}
          </div>
          <div className="rc-md__list">
            {shown.map((c) => (
              <button key={c.id} className={`rc-md__row ${(data?.client?.id === c.id) ? "rc-md__row--on" : ""}`} onClick={() => setClientId(c.id)}>
                <span className="rc-client__mark">{c.mark}</span>
                <span className="rc-md__name" title={c.name}>{c.name}</span>
                {!c.has_rate_card && <span className="rc-md__badge">no card</span>}
              </button>
            ))}
            {!shown.length && <div className="rc-md__none">No client matches “{q}”</div>}
          </div>
        </aside>

        <div className="rc-md__main">
      {loading ? <div className="empty">Loading…</div> : !data?.states?.length ? (
        <div className="ops-panel" style={{ marginTop: 14 }}>
          <div className="empty">
            <b>{data?.client?.name || "This client"}</b> has no rate card yet.<br />
            <span className="muted-label">Contract not ingested: trips bill manually.</span><br />
            <Link to="/corporate/clients" className="btn" style={{ marginTop: 14, display: "inline-block", background: "var(--indigo)" }}>Onboard a contract →</Link>
          </div>
        </div>
      ) : (
        <>
          {/* state selector */}
          <div className="ops-panel rc-statepanel">
            <div className="rc-statepanel__head">
              <span className="rc-pin">◎</span>
              <div>
                <div className="rc-statepanel__title">{data.client?.name.split(/\s+/).slice(0, 2).join(" ")}: rate card by state</div>
                <div className="muted-label">Contract covers {data.client?.rate_card_states} states: rates &amp; regional levies vary by region</div>
              </div>
            </div>
            <div className="rc-states">
              {data.states.map((s) => (
                <button key={s.state} className={`rc-state ${stateKey === s.state ? "rc-state--on" : ""}`} onClick={() => setStateKey(s.state)}>
                  <span className="rc-state__dot" />
                  <span className="rc-state__name">{s.state}</span>
                  <span className="rc-state__region">{s.region_label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* rate table */}
          {stateKey && data.byState[stateKey] && (() => {
            const st = data.byState[stateKey];
            const cfg = SERVICES.find((x) => x.key === svc);
            const cells = st[svc] || [];
            const byClass = Object.fromEntries(cells.map((c) => [c.vehicle_class, c]));
            return (
              <div className="ops-panel rc-tablepanel">
                <div className="rc-tablepanel__head">
                  <div>
                    <div className="rc-tablepanel__title">{st.state}: {cfg.title}</div>
                    <div className="muted-label">{st.state} · contracted rate card · GST extra · effective {data.client?.rate_card_effective ? new Date(data.client.rate_card_effective).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "-"}</div>
                  </div>
                  <div className="rc-toggle">
                    <span className={`pill ${st.border_levy?.includes("No") ? "ok" : "warn"}`} style={{ marginRight: 8 }}>{st.border_levy}</span>
                    {SERVICES.map((x) => (
                      <button key={x.key} className={`rc-tab ${svc === x.key ? "rc-tab--on" : ""}`} onClick={() => setSvc(x.key)}>{x.label}</button>
                    ))}
                  </div>
                </div>
                <div className="table-wrap" style={{ border: "none" }}>
                  <table>
                    <thead>
                      <tr><th>Vehicle class</th>{cfg.cols.map((c) => <th key={c} style={{ textAlign: "right" }}>{c}</th>)}</tr>
                    </thead>
                    <tbody>
                      {CLASSES.map((cls) => {
                        const cell = byClass[cls];
                        return (
                          <tr key={cls}>
                            <td><b>{cls}</b><div className="muted-label" style={{ fontSize: 11 }}>{cell?.vehicle_examples || ""}</div></td>
                            {cell ? cellCols(svc, cell).map((v, i) => <td key={i} style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{v}</td>)
                              : cfg.cols.map((_, i) => <td key={i} style={{ textAlign: "right", color: "var(--ink-faint)" }}>-</td>)}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="rc-note">ⓘ {cfg.note}</div>
              </div>
            );
          })()}
        </>
      )}
        </div>
      </div>
    </>
  );
}
