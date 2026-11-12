import React, { useState } from "react";
import { api, inr } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

/**
 * ZENIA FINANCE F3: who owes what, for how long, and what to do about it.
 *
 * Aging buckets per client over OPEN invoice balances, receipts with the three
 * ways a corporate actually settles (bank/cash + 194C TDS deducted + parked
 * advance applied), advances, TDS-certificate tracking, per-client statement,
 * and a nudge button that fires the same overdue notification the scheduler
 * sends on its 7/15/30/45/60-day cascade.
 */
const EM = "#047857";
const num = (n) => { const v = Math.round(Number(n) || 0); return v === 0 ? "₹0" : inr(v); };
const td = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
const dmy = (v) => (v ? new Date(v).toLocaleDateString("en-GB") : "-");

/* ------------------------------------------------------- receive modal ----- */
function ReceiveModal({ inv, clientName, advance, onClose, onDone }) {
  const [f, setF] = useState({ amount: "", tds_amount: "", advance_applied: "", mode: "Bank transfer", reference: "", received_at: new Date().toISOString().slice(0, 10) });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const settled = (parseFloat(f.amount) || 0) + (parseFloat(f.tds_amount) || 0) + (parseFloat(f.advance_applied) || 0);
  const go = async () => {
    setBusy(true); setErr("");
    try { await api(`/corporate/invoices/${inv.id}/receive`, { method: "POST", body: f }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Receive · ${inv.invoice_no}: ${clientName}`} onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 10 }}>
        <span>Balance due</span><b>{inr(inv.balance)}</b>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <label className="field"><span>Amount received (bank/cash)</span>
          <input className="input" type="number" min="0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label className="field"><span>TDS deducted by client (194C)</span>
          <input className="input" type="number" min="0" value={f.tds_amount} onChange={(e) => setF({ ...f, tds_amount: e.target.value })} /></label>
        <label className="field"><span>Apply parked advance {advance > 0 ? `(₹${inr(advance)} held)` : "(none held)"}</span>
          <input className="input" type="number" min="0" value={f.advance_applied} disabled={!(advance > 0)} onChange={(e) => setF({ ...f, advance_applied: e.target.value })} /></label>
        <label className="field"><span>Mode</span>
          <select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>
            {["Bank transfer", "NEFT", "RTGS", "UPI", "Cheque", "Cash"].map((m) => <option key={m}>{m}</option>)}
          </select></label>
        <label className="field"><span>UTR / reference</span>
          <input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
        <label className="field"><span>Received on</span>
          <input className="input" type="date" value={f.received_at} onChange={(e) => setF({ ...f, received_at: e.target.value })} /></label>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid var(--line)", marginTop: 10, fontSize: 14 }}>
        <span>Settles</span><b style={{ color: EM }}>{inr(settled)}</b>
      </div>
      {err && <div className="pill bad" style={{ marginTop: 8 }}>{err}</div>}
      <button className="btn primary" style={{ marginTop: 10, width: "100%" }} disabled={busy || settled <= 0} onClick={go}>
        {busy ? "Recording…" : `Record receipt · ${inr(settled)}`}
      </button>
    </Modal>
  );
}

/* ------------------------------------------------------- advance modal ----- */
function AdvanceModal({ row, onClose, onDone }) {
  const [f, setF] = useState({ amount: "", mode: "Bank transfer", reference: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try { await api(`/corporate/clients/${row.client_id}/advance`, { method: "POST", body: f }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Advance from ${row.client_name}`} onClose={onClose}>
      <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginBottom: 10 }}>
        Money received before any invoice: parked as a liability (Customer Advances) and applied to invoices later from the Receive box.
      </div>
      <label className="field"><span>Amount (₹)</span>
        <input className="input" type="number" min="1" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <label className="field"><span>Mode</span>
          <select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>
            {["Bank transfer", "NEFT", "RTGS", "UPI", "Cheque", "Cash"].map((m) => <option key={m}>{m}</option>)}
          </select></label>
        <label className="field"><span>UTR / reference</span>
          <input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
      </div>
      {err && <div className="pill bad" style={{ marginTop: 8 }}>{err}</div>}
      <button className="btn primary" style={{ marginTop: 10 }} disabled={busy} onClick={go}>{busy ? "Recording…" : "Park advance"}</button>
    </Modal>
  );
}

/* ------------------------------------------------------ statement modal ---- */
function StatementModal({ row, onClose }) {
  const { data } = useAsync(() => api(`/corporate/clients/${row.client_id}/statement`), [row.client_id]);
  return (
    <Modal title={`Statement · ${row.client_name}`} onClose={onClose} wide>
      <table className="table small">
        <thead><tr><th>Date</th><th>Particulars</th><th>Ref</th><th style={td}>Debit</th><th style={td}>Credit</th><th style={td}>Balance</th></tr></thead>
        <tbody>
          {(data?.rows || []).map((r, i) => (
            <tr key={i}>
              <td>{dmy(r.date)}</td>
              <td style={{ textTransform: "capitalize" }}>{String(r.kind).replace(/_/g, " ")}{r.memo ? <div className="cb-ref">{r.memo}</div> : null}</td>
              <td>{r.ref || "-"}</td>
              <td style={td}>{r.debit ? inr(r.debit) : ""}</td>
              <td style={td}>{r.credit ? inr(r.credit) : ""}</td>
              <td style={{ ...td, fontWeight: 600 }}>{inr(r.balance)}</td>
            </tr>
          ))}
          {!(data?.rows || []).length && <tr><td colSpan={6} style={{ padding: 16, color: "var(--ink-faint)" }}>No documents or receipts yet.</td></tr>}
        </tbody>
      </table>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 18, marginTop: 10, fontSize: 13.5 }}>
        {data?.advance_balance > 0 && <span>Advance held: <b>{inr(data.advance_balance)}</b></span>}
        <span>Closing balance: <b style={{ color: EM }}>{inr(data?.closing_balance || 0)}</b></span>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------- screen ------ */
export default function FinanceReceivables() {
  const { data, reload } = useAsync(() => api("/corporate/receivables"), []);
  const [open, setOpen] = useState(null);      // expanded client_id
  const [receive, setReceive] = useState(null); // {inv, row}
  const [advance, setAdvance] = useState(null);
  const [statement, setStatement] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [flash, setFlash] = useState("");

  const remind = async (inv) => {
    setBusyId(inv.id); setFlash("");
    try { await api(`/corporate/invoices/${inv.id}/remind`, { method: "POST", body: {} }); setFlash(`Reminder queued for ${inv.invoice_no}`); }
    catch (e) { setFlash(e.message); }
    finally { setBusyId(null); }
  };
  const markCert = async (id) => {
    await api(`/corporate/receipts/${id}/tds-cert`, { method: "PATCH", body: { received: true } }).catch(() => {});
    reload();
  };

  const rows = data?.rows || [];
  const t = data?.totals || {};
  return (
    <>
      <div className="page-head">
        <div><h1>Receivables</h1><div className="sub">Aging · receipts · advances · 194C TDS · F3</div></div>
      </div>
      <div className="stat-row">
        <div className="stat accent"><div className="k">Outstanding (invoiced)</div><div className="v">{num(t.total)}</div></div>
        <div className="stat"><div className="k">Overdue (past due date)</div><div className="v">{num((t.d30 || 0) + (t.d60 || 0) + (t.d90 || 0) + (t.d90p || 0))}</div></div>
        <div className="stat"><div className="k">Advances held</div><div className="v">{num(data?.advances_total)}</div></div>
        <div className="stat"><div className="k">TDS awaiting certificate</div><div className="v">{num(data?.tds_pending_total)}</div></div>
      </div>
      {flash && <div className="pill" style={{ marginBottom: 10 }}>{flash}</div>}

      <div className="section-title">Aging by client</div>
      <table className="table">
        <thead><tr>
          <th>Client</th><th style={td}>Current</th><th style={td}>1-30</th><th style={td}>31-60</th>
          <th style={td}>61-90</th><th style={td}>90+</th><th style={td}>Total due</th><th style={td}>Advance held</th><th></th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <React.Fragment key={r.client_id}>
              <tr style={{ cursor: "pointer" }} onClick={() => setOpen(open === r.client_id ? null : r.client_id)}>
                <td><b>{r.client_name}</b> <span className="cb-ref">{r.invoices.length} open</span></td>
                <td style={td}>{r.current ? inr(r.current) : ""}</td>
                <td style={td}>{r.d30 ? inr(r.d30) : ""}</td>
                <td style={td}>{r.d60 ? inr(r.d60) : ""}</td>
                <td style={{ ...td, color: r.d90 ? "#b42318" : undefined }}>{r.d90 ? inr(r.d90) : ""}</td>
                <td style={{ ...td, color: r.d90p ? "#b42318" : undefined, fontWeight: r.d90p ? 700 : 400 }}>{r.d90p ? inr(r.d90p) : ""}</td>
                <td style={{ ...td, fontWeight: 700 }}>{inr(r.total)}</td>
                <td style={td}>{r.advance_balance ? inr(r.advance_balance) : ""}</td>
                <td style={{ whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                  <button className="btn ghost small" onClick={() => setStatement(r)}>Statement</button>
                  <button className="btn ghost small" onClick={() => setAdvance(r)}>+ Advance</button>
                </td>
              </tr>
              {open === r.client_id && r.invoices.map((inv) => (
                <tr key={inv.id} style={{ background: "#f8fafb" }}>
                  <td style={{ paddingLeft: 26 }}>{inv.invoice_no}<div className="cb-ref">{dmy(inv.invoice_date)} · due {dmy(inv.due_date)}</div></td>
                  <td colSpan={4} style={{ fontSize: 12.5, color: inv.days_overdue ? "#b42318" : "var(--ink-soft)" }}>
                    {inv.days_overdue ? `${inv.days_overdue} days overdue` : "within terms"}
                  </td>
                  <td style={td}>{inr(inv.total)} <div className="cb-ref">paid {inr(inv.amount_paid || 0)}</div></td>
                  <td style={{ ...td, fontWeight: 700 }}>{inr(inv.balance)}</td>
                  <td></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn primary small" onClick={() => setReceive({ inv, row: r })}>Receive</button>
                    <button className="btn ghost small" disabled={busyId === inv.id} onClick={() => remind(inv)}>Remind</button>
                  </td>
                </tr>
              ))}
            </React.Fragment>
          ))}
          {!rows.length && <tr><td colSpan={9} style={{ padding: 20, color: "var(--ink-faint)" }}>Nothing outstanding: every issued invoice is settled.</td></tr>}
        </tbody>
      </table>

      {(data?.tds_pending || []).length > 0 && (
        <>
          <div className="section-title">TDS deducted, certificate not yet received</div>
          <table className="table small" style={{ maxWidth: 700 }}>
            <tbody>
              {data.tds_pending.map((x) => (
                <tr key={x.id}>
                  <td>{x.client_name}</td><td>{dmy(x.received_at)}</td><td>{x.reference || "-"}</td>
                  <td style={td}><b>{inr(x.tds_amount)}</b></td>
                  <td><button className="btn ghost small" onClick={() => markCert(x.id)}>Certificate received</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {receive && <ReceiveModal inv={receive.inv} clientName={receive.row.client_name} advance={receive.row.advance_balance || 0}
        onClose={() => setReceive(null)} onDone={() => { setReceive(null); reload(); }} />}
      {advance && <AdvanceModal row={advance} onClose={() => setAdvance(null)} onDone={() => { setAdvance(null); reload(); }} />}
      {statement && <StatementModal row={statement} onClose={() => setStatement(null)} />}
    </>
  );
}
