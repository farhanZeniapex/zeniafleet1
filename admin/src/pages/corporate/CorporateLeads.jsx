import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, inr } from "../../api.js";
import { Modal, useAsync, MobileField } from "../../components/bits.jsx";

const STAGE_TONE = { new: "muted", contacted: "info", visit_scheduled: "accent", quoted: "warn", won: "ok", lost: "bad" };

export default function CorporateLeads() {
  const { loading, data, error, reload } = useAsync(() => api("/corporate/leads"), []);
  const [view, setView] = useState("kanban");
  const [detailId, setDetailId] = useState(null);
  const [addOpen, setAddOpen] = useState(false);

  if (loading) return <div className="empty">Loading leads…</div>;
  if (error) return <div className="error-note">{error}</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Leads Pipeline</h1>
          <div className="sub">Sales funnel: {data.kpis.open} open · {data.kpis.quoted} quoted · pipeline {inr(data.kpis.pipelineValue)}</div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <div className="tabs" style={{ margin: 0 }}>
            <button className={view === "kanban" ? "active" : ""} onClick={() => setView("kanban")}>Kanban</button>
            <button className={view === "list" ? "active" : ""} onClick={() => setView("list")}>List</button>
          </div>
          <button className="btn" onClick={() => setAddOpen(true)}>Add lead</button>
        </div>
      </div>

      {view === "kanban" ? (
        <div className="kanban">
          {data.columns.map((col) => (
            <div key={col.key} className="kan-col">
              <div className="kan-col__head">{col.label} <span className="kan-col__count">{col.leads.length}</span></div>
              <div className="kan-col__body">
                {col.leads.map((l) => (
                  <div key={l.id} className="kan-card" style={{ cursor: "pointer" }} onClick={() => setDetailId(l.id)}>
                    <div className="kan-card__top">
                      <span className="kan-card__code">{l.code}</span>
                      <span className="kan-card__margin">{inr(l.expected_monthly_value)}/mo</span>
                    </div>
                    <div className="kan-card__client">{l.company}</div>
                    <div className="kan-card__meta">{l.contact_name} · {l.designation || "-"}</div>
                    <div className="kan-card__meta">{(l.services || []).join(", ")}</div>
                    <div className="kan-card__meta">follow-up {l.follow_up_date || "-"} · {l.owner || "-"}</div>
                  </div>
                ))}
                {!col.leads.length && <div className="kan-empty">-</div>}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Lead</th><th>Company</th><th>Contact</th><th>Services</th><th>Value/mo</th><th>Follow-up</th><th>Stage</th></tr></thead>
            <tbody>
              {data.leads.map((l) => (
                <tr key={l.id} style={{ cursor: "pointer" }} onClick={() => setDetailId(l.id)}>
                  <td className="num">{l.code}</td>
                  <td>{l.company}</td>
                  <td>{l.contact_name}</td>
                  <td>{(l.services || []).join(", ")}</td>
                  <td className="num">{inr(l.expected_monthly_value)}</td>
                  <td className="num">{l.follow_up_date || "-"}</td>
                  <td><span className={`pill ${STAGE_TONE[l.status]}`}>{l.status.replace(/_/g, " ")}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detailId && <LeadDetail id={detailId} onClose={() => setDetailId(null)} onChange={reload} />}
      {addOpen && <AddLeadModal onClose={() => setAddOpen(false)} onDone={() => { setAddOpen(false); reload(); }} />}
    </>
  );
}

function LeadDetail({ id, onClose, onChange }) {
  const { loading, data, reload } = useAsync(() => api(`/corporate/leads/${id}`), [id]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const navigate = useNavigate();
  const lead = data?.lead;

  const act = async (fn) => { setBusy(true); setMsg(""); try { await fn(); await reload(); onChange?.(); } catch (e) { setMsg(e.message); } finally { setBusy(false); } };
  const move = (status) => act(() => api(`/corporate/leads/${id}/status`, { method: "PATCH", body: { status } }));
  const addNote = () => note.trim() && act(async () => { await api(`/corporate/leads/${id}/activity`, { method: "POST", body: { text: note } }); setNote(""); });
  const convert = () => act(async () => { const r = await api(`/corporate/leads/${id}/convert`, { method: "POST" }); setMsg(`Converted → client "${r.client.name}"`); });

  return (
    <Modal title={lead ? `${lead.code} · ${lead.company}` : "Lead"} onClose={onClose}
      actions={<button className="btn ghost" onClick={onClose}>Close</button>}>
      {loading || !lead ? <div className="empty">Loading…</div> : (
        <>
          {msg && <div className="error-note" style={{ background: "var(--teal-wash)", color: "var(--teal-dark)", marginBottom: 12 }}>{msg}</div>}
          <div className="detail-grid" style={{ marginBottom: 14 }}>
            <div className="item"><div className="k">Contact</div><div className="v">{lead.contact_name} · {lead.designation || "-"}</div></div>
            <div className="item"><div className="k">Phone</div><div className="v">{lead.phone || "-"}</div></div>
            <div className="item"><div className="k">Email</div><div className="v">{lead.email || "-"}</div></div>
            <div className="item"><div className="k">Value / month</div><div className="v">{inr(lead.expected_monthly_value)}</div></div>
            <div className="item"><div className="k">Source</div><div className="v">{lead.source || "-"}</div></div>
            <div className="item"><div className="k">Owner</div><div className="v">{lead.owner || "-"}</div></div>
          </div>
          <div className="item" style={{ marginBottom: 12 }}><div className="k">Requirement</div><div className="v" style={{ fontWeight: 500 }}>{lead.requirement || "-"}</div></div>

          <div className="section-title">Move stage</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            {["new", "contacted", "visit_scheduled", "quoted", "won", "lost"].map((s) => (
              <button key={s} className={`chip ${lead.status === s ? "chip--on" : ""}`} disabled={busy} onClick={() => move(s)}>{s.replace(/_/g, " ")}</button>
            ))}
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
            <button className="btn small" disabled={busy} onClick={() => navigate(`/corporate/quotations?lead=${lead.id}`)}>Create quotation</button>
            {lead.phone && <a className="btn ghost small" href={`https://wa.me/${lead.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">WhatsApp</a>}
            {!lead.converted_client_id && <button className="btn ghost small" disabled={busy} onClick={convert}>Convert to client</button>}
            {lead.converted_client_id && <span className="pill ok">Converted → client #{lead.converted_client_id}</span>}
          </div>

          {!!(lead.crm_quotations || []).length && (
            <>
              <div className="section-title">Quotations</div>
              {lead.crm_quotations.map((q) => (
                <div key={q.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 13 }}>
                  <span className="num">{q.number}</span><span className="pill muted">{q.status}</span><span className="num">{inr(q.total)}</span>
                </div>
              ))}
            </>
          )}

          <div className="section-title">Activity</div>
          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <input className="input" placeholder="Add a note…" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addNote()} />
            <button className="btn ghost" disabled={busy || !note.trim()} onClick={addNote}>Add</button>
          </div>
          <div className="timeline">
            {(lead.crm_lead_activities || []).map((a) => (
              <div key={a.id} className="tl-item">
                <div className="tl-dot" />
                <div>
                  <div className="tl-text">{a.text}</div>
                  <div className="tl-meta">{a.kind} · {String(a.occurred_at).slice(0, 10)} · {a.created_by || "-"}</div>
                </div>
              </div>
            ))}
            {!(lead.crm_lead_activities || []).length && <div className="empty">No activity yet.</div>}
          </div>
        </>
      )}
    </Modal>
  );
}

function AddLeadModal({ onClose, onDone }) {
  const [f, setF] = useState({ company: "", contact_name: "", designation: "", phone: "", email: "", source: "Reference", requirement: "", expected_monthly_value: "", follow_up_date: "" });
  const [services, setServices] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const toggle = (s) => setServices((c) => c.includes(s) ? c.filter((x) => x !== s) : [...c, s]);

  const submit = async () => {
    if (!f.company) { setError("Company is required"); return; }
    setBusy(true); setError("");
    try { await api("/corporate/leads", { method: "POST", body: { ...f, services } }); onDone(); }
    catch (e) { setError(e.message); setBusy(false); }
  };

  return (
    <Modal title="Add lead" onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Close</button><button className="btn" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Add lead"}</button></>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="form-grid">
        <div><label className="field">Company</label><input className="input" value={f.company} onChange={(e) => set("company", e.target.value)} /></div>
        <div><label className="field">Contact</label><input className="input" value={f.contact_name} onChange={(e) => set("contact_name", e.target.value)} /></div>
        <div><label className="field">Designation</label><input className="input" value={f.designation} onChange={(e) => set("designation", e.target.value)} /></div>
        <div><MobileField value={f.phone} onChange={(val) => set("phone", val)} /></div>
        <div><label className="field">Email</label><input className="input" value={f.email} onChange={(e) => set("email", e.target.value)} /></div>
        <div>
          <label className="field">Source</label>
          <select className="input" value={f.source} onChange={(e) => set("source", e.target.value)}>
            {["Reference", "Website", "Cold call", "GeM-Tender", "Existing client referral"].map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div><label className="field">Expected ₹/month</label><input className="input" type="number" value={f.expected_monthly_value} onChange={(e) => set("expected_monthly_value", e.target.value)} /></div>
        <div><label className="field">Follow-up date</label><input className="input" type="date" value={f.follow_up_date} onChange={(e) => set("follow_up_date", e.target.value)} /></div>
      </div>
      <div style={{ marginTop: 12 }}>
        <label className="field">Services</label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {["Employee Transport", "Airport Transfers", "Dedicated Vehicle", "Outstation"].map((s) => (
            <button key={s} type="button" className={`chip ${services.includes(s) ? "chip--on" : ""}`} onClick={() => toggle(s)}>{s}</button>
          ))}
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        <label className="field">Requirement</label>
        <textarea className="input" rows={2} value={f.requirement} onChange={(e) => set("requirement", e.target.value)} />
      </div>
    </Modal>
  );
}
