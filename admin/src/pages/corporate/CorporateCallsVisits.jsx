import React, { useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

const CHANNEL_ICON = { call: "☏", whatsapp: "◍", email: "✉", cliq: "◈", sms: "✎" };
const STATUS_TONE = { planned: "info", done: "ok", missed: "bad", cancelled: "muted" };

export default function CorporateCallsVisits() {
  const [type, setType] = useState("all");
  const { loading, data, error, reload } = useAsync(() => api(`/corporate/calls-visits?type=${type}`), [type]);
  const [addOpen, setAddOpen] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const mark = async (id, status) => {
    setBusyId(id);
    try { await api(`/corporate/calls-visits/${id}`, { method: "PATCH", body: { status } }); await reload(); }
    finally { setBusyId(null); }
  };

  // group by date
  const groups = {};
  (data?.activities || []).forEach((a) => { (groups[a.scheduled_date] = groups[a.scheduled_date] || []).push(a); });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Calls &amp; Visits</h1>
          <div className="sub">Sales activity scheduler: {data?.counts?.planned ?? 0} planned · {data?.counts?.done ?? 0} done</div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <div className="tabs" style={{ margin: 0 }}>
            {["all", "call", "visit"].map((t) => <button key={t} className={type === t ? "active" : ""} onClick={() => setType(t)}>{t === "all" ? "All" : t + "s"}</button>)}
          </div>
          <button className="btn" onClick={() => setAddOpen(true)}>Schedule activity</button>
        </div>
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        Object.keys(groups).sort().map((date) => (
          <div key={date} style={{ marginBottom: 18 }}>
            <div className="section-title">{date}</div>
            <div className="activity-list">
              {groups[date].map((a) => (
                <div key={a.id} className={`activity-card ${a.status}`}>
                  <div className="activity-card__time">{a.scheduled_time || "-"}<span className="activity-card__kind">{a.kind}</span></div>
                  <div className="activity-card__body">
                    <div className="activity-card__co">{a.company} {a.channel && <span className="ch-badge">{CHANNEL_ICON[a.channel] || ""} {a.channel}</span>}</div>
                    <div className="activity-card__meta">{a.contact_name} {a.phone ? `· ${a.phone}` : ""} {a.crm_lead ? `· ${a.crm_lead.code}` : ""}</div>
                    {a.location && <div className="activity-card__meta">📍 {a.location}</div>}
                    {a.note && <div className="activity-card__note">{a.note}</div>}
                    {a.outcome && <div className="activity-card__outcome">✓ {a.outcome}</div>}
                  </div>
                  <div className="activity-card__side">
                    <span className={`pill ${STATUS_TONE[a.status]}`}>{a.status}</span>
                    {a.status === "planned" && (
                      <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                        <button className="btn small" disabled={busyId === a.id} onClick={() => mark(a.id, "done")}>Done</button>
                        <button className="btn ghost small" disabled={busyId === a.id} onClick={() => mark(a.id, "missed")}>Missed</button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))
      )}
      {!loading && !(data?.activities || []).length && <div className="empty">No activities scheduled.</div>}

      {addOpen && <ScheduleModal onClose={() => setAddOpen(false)} onDone={() => { setAddOpen(false); reload(); }} />}
    </>
  );
}

function ScheduleModal({ onClose, onDone }) {
  const { data } = useAsync(() => api("/corporate/leads"), []);
  const [f, setF] = useState({ kind: "call", lead_id: "", scheduled_date: "2026-07-10", scheduled_time: "11:00", duration_min: 30, location: "", note: "", channel: "call" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));

  const submit = async () => {
    if (!f.scheduled_date) { setError("Date is required"); return; }
    setBusy(true); setError("");
    try { await api("/corporate/calls-visits", { method: "POST", body: { ...f, lead_id: f.lead_id ? Number(f.lead_id) : null } }); onDone(); }
    catch (e) { setError(e.message); setBusy(false); }
  };

  return (
    <Modal title="Schedule activity" onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Close</button><button className="btn" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Schedule"}</button></>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="tabs" style={{ marginBottom: 12 }}>
        <button className={f.kind === "call" ? "active" : ""} onClick={() => set("kind", "call")}>Call</button>
        <button className={f.kind === "visit" ? "active" : ""} onClick={() => set("kind", "visit")}>Visit</button>
      </div>
      <div className="form-grid">
        <div>
          <label className="field">Link to lead</label>
          <select className="input" value={f.lead_id} onChange={(e) => set("lead_id", e.target.value)}>
            <option value="">- none -</option>
            {(data?.leads || []).map((l) => <option key={l.id} value={l.id}>{l.code} · {l.company}</option>)}
          </select>
        </div>
        <div>
          <label className="field">Channel</label>
          <select className="input" value={f.channel} onChange={(e) => set("channel", e.target.value)}>
            {["call", "whatsapp", "email", "cliq", "sms"].map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div><label className="field">Date</label><input className="input" type="date" value={f.scheduled_date} onChange={(e) => set("scheduled_date", e.target.value)} /></div>
        <div><label className="field">Time</label><input className="input" type="time" value={f.scheduled_time} onChange={(e) => set("scheduled_time", e.target.value)} /></div>
        <div><label className="field">Duration (min)</label><input className="input" type="number" value={f.duration_min} onChange={(e) => set("duration_min", Number(e.target.value))} /></div>
        {f.kind === "visit" && <div><label className="field">Location</label><input className="input" value={f.location} onChange={(e) => set("location", e.target.value)} /></div>}
      </div>
      <div style={{ marginTop: 12 }}>
        <label className="field">Note</label>
        <textarea className="input" rows={2} value={f.note} onChange={(e) => set("note", e.target.value)} />
      </div>
    </Modal>
  );
}
