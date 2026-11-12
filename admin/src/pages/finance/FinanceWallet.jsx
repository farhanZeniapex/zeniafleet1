import React, { useState } from "react";
import { api, inr } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

/**
 * ZENIA FINANCE F4: the driver wallet, outside the trip flow.
 * Advances handed out and penalties charged raise what a driver owes;
 * recoveries (cash back, or netted against a payout) clear it. The balance
 * IS the Driver Advances (1300) ledger filtered to the driver.
 */
const EM = "#047857";
const td = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
const dmy = (v) => (v ? new Date(v).toLocaleDateString("en-GB") : "-");
const KIND = { advance: ["Advance given", "warn"], penalty: ["Penalty charged", "bad"], recover: ["Recovered", "ok"] };

function TxnModal({ drivers, preselect, onClose, onDone }) {
  const [f, setF] = useState({ driver_id: preselect || "", kind: "advance", amount: "", mode: "Cash", reference: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try { await api("/finance/driver-wallet", { method: "POST", body: f }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title="Driver wallet entry" onClose={onClose}>
      <label className="field"><span>Driver</span>
        <select className="input" value={f.driver_id} onChange={(e) => setF({ ...f, driver_id: e.target.value })}>
          <option value="">- pick -</option>
          {drivers.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.phone_number}</option>)}
        </select></label>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <label className="field"><span>Kind</span>
          <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="advance">Advance: we hand the driver money</option>
            <option value="penalty">Penalty: we charge the driver</option>
            <option value="recover">Recover: the debt comes back</option>
          </select></label>
        <label className="field"><span>Amount (₹)</span>
          <input className="input" type="number" min="1" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label className="field"><span>Mode</span>
          <select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>
            {["Cash", "Bank transfer", "UPI", ...(f.kind === "recover" ? ["Against payout"] : [])].map((m) => <option key={m}>{m}</option>)}
          </select></label>
        <label className="field"><span>Reference</span>
          <input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
      </div>
      <label className="field"><span>Note</span>
        <input className="input" value={f.note} placeholder="Tyre damage / festival advance / …" onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      {err && <div className="pill bad" style={{ marginTop: 8 }}>{err}</div>}
      <button className="btn primary" style={{ marginTop: 10 }} disabled={busy || !f.driver_id} onClick={go}>{busy ? "Saving…" : "Record"}</button>
    </Modal>
  );
}

export default function FinanceWallet() {
  const { data, reload } = useAsync(() => api("/finance/driver-wallet"), []);
  const [add, setAdd] = useState(null); // true | driver_id
  const rows = data?.rows || [];
  const txns = data?.txns || [];
  const totalOwed = rows.reduce((s, r) => s + Math.max(0, r.balance), 0);
  return (
    <>
      <div className="page-head">
        <div><h1>Driver Wallet</h1><div className="sub">Advances · penalties · recoveries: outside the trip flow · F4</div></div>
        <button className="btn primary small" onClick={() => setAdd(true)}>+ Entry</button>
      </div>
      <div className="stat-row">
        <div className="stat accent"><div className="k">Drivers owe us</div><div className="v">{inr(Math.round(totalOwed))}</div></div>
        <div className="stat"><div className="k">Drivers with balances</div><div className="v">{rows.filter((r) => r.balance > 0).length}</div></div>
        <div className="stat"><div className="k">Wallet entries</div><div className="v">{txns.length}</div></div>
      </div>

      <div className="section-title">Balances</div>
      <table className="table" style={{ maxWidth: 860 }}>
        <thead><tr><th>Driver</th><th style={td}>Advances</th><th style={td}>Penalties</th><th style={td}>Recovered</th><th style={td}>Owes us</th><th></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.driver_id}>
              <td><b>{r.name}</b><div className="cb-ref">{r.phone || ""}</div></td>
              <td style={td}>{inr(r.advances)}</td>
              <td style={td}>{r.penalties ? inr(r.penalties) : ""}</td>
              <td style={td}>{r.recovered ? inr(r.recovered) : ""}</td>
              <td style={{ ...td, fontWeight: 700, color: r.balance > 0 ? "#b42318" : EM }}>{inr(r.balance)}</td>
              <td><button className="btn ghost small" onClick={() => setAdd(r.driver_id)}>+ Entry</button></td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={6} style={{ padding: 20, color: "var(--ink-faint)" }}>No wallet entries yet.</td></tr>}
        </tbody>
      </table>

      <div className="section-title">Recent entries</div>
      <table className="table small" style={{ maxWidth: 860 }}>
        <tbody>
          {txns.slice(0, 60).map((t) => {
            const [label, tone] = KIND[t.kind] || [t.kind, ""];
            return (
              <tr key={t.id}>
                <td>{dmy(t.at)}</td>
                <td><b>{t.driver?.name || `#${t.driver_id}`}</b></td>
                <td><span className={`pill ${tone}`} style={{ fontSize: 10.5 }}>{label}</span></td>
                <td>{[t.mode, t.reference, t.note].filter(Boolean).join(" · ") || "-"}</td>
                <td style={{ ...td, fontWeight: 600 }}>{inr(t.amount)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {add && <TxnModal drivers={data?.drivers || []} preselect={add === true ? "" : add}
        onClose={() => setAdd(null)} onDone={() => { setAdd(null); reload(); }} />}
    </>
  );
}
