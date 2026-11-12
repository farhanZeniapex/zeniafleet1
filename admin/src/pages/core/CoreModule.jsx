import React, { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { Kpi, Bars, CoreTable, WS } from "./coreui.jsx";

// consumed-by chips reuse the workspace colour language
const CHIP = {
  "Fleet Ops": WS.fleet, "Corporate": WS.corporate, "Government": WS.gov,
  "Vehicle Rental": WS.rental, "All workspaces": ["#f4f6f9", "#475569"],
};

// QA-2026-11 P2: live modules carry actions as { label, to } links; preview
// modules (mock:true) carry sample numbers, so the page says so and every action
// is disabled and labelled "Coming soon".
function Actions({ m }) {
  const nav = useNavigate();
  if (!m.actions?.length) return null;
  return (
    <div className="core__actions">
      {m.actions.map((a) => {
        const label = typeof a === "string" ? a : a.label;
        if (m.mock || typeof a === "string" || !a.to) {
          return <button key={label} className="btn small" disabled title="Coming soon" aria-disabled="true">{label} · Coming soon</button>;
        }
        return <button key={label} className="btn small" onClick={() => nav(a.to)}>{label}</button>;
      })}
    </div>
  );
}

/** Filters for the Audit Logs module: actor, record type, record id, dates. Kept in the URL. */
function AuditFilters({ f }) {
  const [params, setParams] = useSearchParams();
  const [v, setV] = useState({ actor: f.actor || "", entity_type: f.entity_type || "", entity_id: f.entity_id || "", from: f.from || "", to: f.to || "" });
  useEffect(() => { setV({ actor: f.actor || "", entity_type: f.entity_type || "", entity_id: f.entity_id || "", from: f.from || "", to: f.to || "" }); }, [f.actor, f.entity_type, f.entity_id, f.from, f.to]);
  const apply = (e) => {
    e.preventDefault();
    const p = new URLSearchParams(params);
    for (const [k, x] of Object.entries(v)) { if (x) p.set(k, x); else p.delete(k); }
    setParams(p, { replace: true });
  };
  const clear = () => setParams(new URLSearchParams(), { replace: true });
  return (
    <form className="core__filters" onSubmit={apply} style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "8px 0 14px" }} aria-label="Filter audit events">
      <input className="input" style={{ width: 180 }} placeholder="User name or id" value={v.actor} onChange={(e) => setV({ ...v, actor: e.target.value })} aria-label="User" />
      <select className="input" style={{ width: 170 }} value={v.entity_type} onChange={(e) => setV({ ...v, entity_type: e.target.value })} aria-label="Record type">
        <option value="">Any record</option>
        {(f.entity_types || []).map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}
      </select>
      <input className="input" style={{ width: 110 }} placeholder="Record id" value={v.entity_id} onChange={(e) => setV({ ...v, entity_id: e.target.value })} aria-label="Record id" />
      <input className="input" type="date" value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} aria-label="From date" />
      <input className="input" type="date" value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} aria-label="To date" />
      <button className="btn small primary" type="submit">Apply</button>
      <button className="btn small ghost" type="button" onClick={clear}>Clear</button>
    </form>
  );
}

export default function CoreModule() {
  const { key } = useParams();
  const [params] = useSearchParams();
  const qs = key === "core_audit" ? params.toString() : "";
  const { loading, data, error } = useAsync(() => api(`/core/modules/${key}${qs ? `?${qs}` : ""}`), [key, qs]);
  const m = data?.module;

  return (
    <div className="core">
      <div className="core__crumb">Enterprise Core · {m?.title || "Module"}</div>
      {error && <div className="error-note">{error}</div>}
      {loading || !m ? (
        <div className="empty">Loading…</div>
      ) : (
        <>
          <div className="page-head core__head">
            <div>
              <h1>{m.title}</h1>
              <div className="sub">{m.sub}</div>
            </div>
            <Actions m={m} />
          </div>

          {m.mock ? (
            <div className="error-note" role="note" style={{ background: "#fff7ed", color: "#9a3412", borderColor: "#fed7aa" }}>
              <b>Preview: sample layout, not your data.</b> This module is not available yet. The numbers and rows below are an example of what it will show, and its actions are disabled.
            </div>
          ) : null}

          {m.consumed?.length ? (
            <div className="core__consumed">
              <span className="core__consumed-label">
                {m.mock ? "Preview · would be consumed by" : m.live ? "Live from your data · consumed by" : "Consumed by"}
              </span>
              {m.consumed.map((c) => {
                const [bg, color] = CHIP[c] || ["#f4f6f9", "#475569"];
                return <span key={c} className="cpill" style={{ background: bg, color }}>{c}</span>;
              })}
            </div>
          ) : null}

          {m.kpis?.length ? (
            <div className="ckpis">
              {m.kpis.map((k, i) => <Kpi key={i} t={k.t} v={k.v} s={k.s} accent="#0d9488" />)}
            </div>
          ) : null}

          {m.bars?.length ? (
            <div className="core__grid">
              {m.bars.map((b, i) => <Bars key={i} block={b} />)}
            </div>
          ) : null}

          {m.filters ? <AuditFilters f={m.filters} /> : null}

          {(m.tables || []).map((t, i) => <CoreTable key={i} table={t} />)}

          {m.note ? (
            <div className="core__note">
              <b>{m.note.t}</b>: {m.note.s}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
