import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { api, inr } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

const SERVICES = [
  { key: "airport", label: "Airport" },
  { key: "rental_4_40", label: "Rental 4/40" },
  { key: "rental_8_80", label: "Rental 8/80" },
  { key: "outstation", label: "Outstation" },
];
const VCLASSES = ["Sedan", "SUV", "Innova Crysta"];
const STATUS_TONE = { draft: "muted", sent: "info", negotiating: "warn", accepted: "ok", rejected: "bad", expired: "muted" };

export default function CorporateQuotations() {
  const [params, setParams] = useSearchParams();
  const { loading, data, error, reload } = useAsync(() => api("/corporate/quotations"), []);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const leadParam = params.get("lead");

  useEffect(() => { if (leadParam) setWizardOpen(true); }, [leadParam]);

  if (loading) return <div className="empty">Loading quotations…</div>;
  if (error) return <div className="error-note">{error}</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Quotations</h1>
          <div className="sub">Quote register: priced from the State Rate Master</div>
        </div>
        <button className="btn" onClick={() => setWizardOpen(true)}>New quotation</button>
      </div>

      <div className="table-wrap">
        <table>
          <thead><tr><th>Number</th><th>For</th><th>Total</th><th>Valid until</th><th>Status</th></tr></thead>
          <tbody>
            {data.quotations.map((q) => (
              <tr key={q.id} style={{ cursor: "pointer" }} onClick={() => setDetailId(q.id)}>
                <td className="num">{q.number}</td>
                <td>{q.for_whom || q.crm_lead?.company || q.customer?.name || "-"}</td>
                <td className="num">{inr(q.total)}</td>
                <td className="num">{q.valid_until || "-"}</td>
                <td><span className={`pill ${STATUS_TONE[q.status]}`}>{q.status}</span></td>
              </tr>
            ))}
            {!data.quotations.length && <tr><td colSpan="5" className="empty">No quotations yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {wizardOpen && <Wizard leadId={leadParam} onClose={() => { setWizardOpen(false); setParams({}); }} onDone={() => { setWizardOpen(false); setParams({}); reload(); }} />}
      {detailId && <QuoteDetail id={detailId} onClose={() => setDetailId(null)} onChange={reload} />}
    </>
  );
}

function Wizard({ leadId, onClose, onDone }) {
  const { data: pick } = useAsync(async () => ({
    leads: (await api("/corporate/leads")).leads,
    clients: (await api("/corporate/clients")).clients,
    rates: (await api("/corporate/state-rates")).states,
  }), []);
  const [step, setStep] = useState(1);
  const [whoType, setWhoType] = useState(leadId ? "lead" : "lead");
  const [whoId, setWhoId] = useState(leadId || "");
  const [state, setState] = useState("");
  const [svc, setSvc] = useState([]);
  const [vc, setVc] = useState([]);
  const [lines, setLines] = useState([]);
  const [discountPct, setDiscountPct] = useState("");
  const [validUntil, setValidUntil] = useState("2026-07-31");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const states = pick?.rates || [];
  const whoName = whoType === "lead"
    ? pick?.leads?.find((l) => String(l.id) === String(whoId))?.company
    : pick?.clients?.find((c) => String(c.id) === String(whoId))?.name;

  const getRates = async () => {
    setError("");
    if (!state || !svc.length || !vc.length) { setError("Pick a state, at least one service and one vehicle class"); return; }
    const r = await api("/corporate/state-rates/get-rates", { method: "POST", body: { state, services: svc, vehicle_classes: vc } });
    setLines(r.lines.map((l) => ({ ...l, amount: l.amount })));
    setStep(3);
  };

  const subtotal = lines.reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);
  const discountAmt = discountPct ? Math.round(subtotal * (parseFloat(discountPct) / 100) * 100) / 100 : 0;
  const total = Math.max(0, subtotal - discountAmt);

  const save = async () => {
    setBusy(true); setError("");
    try {
      await api("/corporate/quotations", {
        method: "POST",
        body: {
          lead_id: whoType === "lead" ? Number(whoId) || null : null,
          client_id: whoType === "client" ? Number(whoId) || null : null,
          for_whom: whoName, discount_pct: discountPct ? Number(discountPct) : null,
          valid_until: validUntil, lines,
        },
      });
      onDone();
    } catch (e) { setError(e.message); setBusy(false); }
  };

  return (
    <Modal title={`New quotation · Step ${step} of 4`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        {step > 1 && <button className="btn ghost" onClick={() => setStep(step - 1)}>Back</button>}
        {step === 1 && <button className="btn" disabled={!whoId} onClick={() => setStep(2)}>Next</button>}
        {step === 2 && <button className="btn" onClick={getRates}>Get rates</button>}
        {step === 3 && <button className="btn" disabled={!lines.length} onClick={() => setStep(4)}>Next</button>}
        {step === 4 && <button className="btn" disabled={busy} onClick={save}>{busy ? "Saving…" : "Create quotation"}</button>}
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}

      {step === 1 && (
        <>
          <div className="wizard-steps">1 · Who → 2 · What → 3 · Adjust → 4 · Terms</div>
          <div className="tabs" style={{ marginBottom: 12 }}>
            <button className={whoType === "lead" ? "active" : ""} onClick={() => { setWhoType("lead"); setWhoId(""); }}>Lead</button>
            <button className={whoType === "client" ? "active" : ""} onClick={() => { setWhoType("client"); setWhoId(""); }}>Existing client</button>
          </div>
          <label className="field">{whoType === "lead" ? "Lead" : "Client"}</label>
          <select className="input" value={whoId} onChange={(e) => setWhoId(e.target.value)}>
            <option value="">- select -</option>
            {whoType === "lead"
              ? (pick?.leads || []).map((l) => <option key={l.id} value={l.id}>{l.code} · {l.company}</option>)
              : (pick?.clients || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </>
      )}

      {step === 2 && (
        <>
          <label className="field">State</label>
          <select className="input" value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">- select state -</option>
            {states.map((s) => <option key={s.state} value={s.state}>{s.state} ({s.state_code})</option>)}
          </select>
          <div className="section-title">Services</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {SERVICES.map((s) => <button key={s.key} type="button" className={`chip ${svc.includes(s.key) ? "chip--on" : ""}`} onClick={() => setSvc((c) => c.includes(s.key) ? c.filter((x) => x !== s.key) : [...c, s.key])}>{s.label}</button>)}
          </div>
          <div className="section-title">Vehicle classes</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {VCLASSES.map((v) => <button key={v} type="button" className={`chip ${vc.includes(v) ? "chip--on" : ""}`} onClick={() => setVc((c) => c.includes(v) ? c.filter((x) => x !== v) : [...c, v])}>{v}</button>)}
          </div>
        </>
      )}

      {step === 3 && (
        <>
          <div className="wizard-note">Auto-filled from {state} rate master: override any amount inline.</div>
          <div className="table-wrap" style={{ marginBottom: 12 }}>
            <table>
              <thead><tr><th>Service</th><th>Vehicle</th><th>Master ₹</th><th>Quote ₹</th></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td>{SERVICES.find((s) => s.key === l.service)?.label || l.service}</td>
                    <td>{l.vehicle_class}</td>
                    <td className="num">{inr(l.master_amount)}</td>
                    <td><input className="input" style={{ width: 110 }} type="number" value={l.amount} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-grid">
            <div><label className="field">Discount %</label><input className="input" type="number" value={discountPct} onChange={(e) => setDiscountPct(e.target.value)} /></div>
          </div>
          <div className="quote-total-rail">
            <span>Subtotal {inr(subtotal)}</span>{discountAmt > 0 && <span>− {inr(discountAmt)}</span>}<b>Total {inr(total)}</b>
          </div>
        </>
      )}

      {step === 4 && (
        <>
          <div className="detail-grid" style={{ marginBottom: 12 }}>
            <div className="item"><div className="k">For</div><div className="v">{whoName}</div></div>
            <div className="item"><div className="k">Lines</div><div className="v">{lines.length}</div></div>
            <div className="item"><div className="k">Total</div><div className="v">{inr(total)}</div></div>
          </div>
          <label className="field">Valid until</label>
          <input className="input" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
          <div className="wizard-note" style={{ marginTop: 12 }}>Terms (GST 5%, tolls at actuals, night after 22:00, payment 15 days, free cancel &lt;4h) are attached automatically.</div>
        </>
      )}
    </Modal>
  );
}

function QuoteDetail({ id, onClose, onChange }) {
  const { loading, data, reload } = useAsync(() => api(`/corporate/quotations/${id}`), [id]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const q = data?.quotation;

  const act = async (fn) => { setBusy(true); setMsg(""); try { await fn(); await reload(); onChange?.(); } catch (e) { setMsg(e.message); } finally { setBusy(false); } };
  const setStatus = (status) => act(() => api(`/corporate/quotations/${id}/status`, { method: "PATCH", body: { status } }));
  const seedRC = () => act(async () => { const r = await api(`/corporate/quotations/${id}/seed-rate-card`, { method: "POST" }); setMsg(r.message); });

  return (
    <Modal title={q ? q.number : "Quotation"} onClose={onClose}
      actions={<button className="btn ghost" onClick={onClose}>Close</button>}>
      {loading || !q ? <div className="empty">Loading…</div> : (
        <>
          {msg && <div className="error-note" style={{ background: "var(--teal-wash)", color: "var(--teal-dark)", marginBottom: 12 }}>{msg}</div>}
          <div className="detail-grid" style={{ marginBottom: 12 }}>
            <div className="item"><div className="k">For</div><div className="v">{q.for_whom || q.crm_lead?.company || q.customer?.name}</div></div>
            <div className="item"><div className="k">Status</div><div className="v"><span className={`pill ${STATUS_TONE[q.status]}`}>{q.status}</span></div></div>
            <div className="item"><div className="k">Prepared by</div><div className="v">{q.prepared_by || "-"}</div></div>
            <div className="item"><div className="k">Valid until</div><div className="v">{q.valid_until || "-"}</div></div>
          </div>

          <div className="table-wrap" style={{ marginBottom: 12 }}>
            <table>
              <thead><tr><th>Service</th><th>Vehicle</th><th>State</th><th>Source</th><th>Amount</th></tr></thead>
              <tbody>
                {(q.crm_quotation_lines || []).map((l) => (
                  <tr key={l.id}>
                    <td>{SERVICES.find((s) => s.key === l.service)?.label || l.description || l.service}</td>
                    <td>{l.vehicle_class || "-"}</td>
                    <td>{l.state || "-"}</td>
                    <td className="num">{l.source_version_ref || "-"}{l.overridden ? " ✎" : ""}</td>
                    <td className="num">{inr(l.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="quote-total-rail">
            <span>Subtotal {inr(q.subtotal)}</span>{q.discount_amount > 0 && <span>− {inr(q.discount_amount)}</span>}<b>Total {inr(q.total)}</b>
          </div>

          <div className="section-title">Lifecycle</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {["draft", "sent", "negotiating", "accepted", "rejected", "expired"].map((s) => (
              <button key={s} className={`chip ${q.status === s ? "chip--on" : ""}`} disabled={busy} onClick={() => setStatus(s)}>{s}</button>
            ))}
          </div>
          {q.status === "accepted" && (
            <div style={{ marginTop: 12 }}>
              {q.seeded_rate_card ? <span className="pill ok">Rate card seeded ✓</span> :
                <button className="btn small" disabled={busy} onClick={seedRC}>Seed draft rate card</button>}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
