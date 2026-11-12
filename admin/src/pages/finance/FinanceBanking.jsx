import React, { useState } from "react";
import { api, inr } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

/**
 * ZENIA FINANCE F5: the bank statement against the books.
 *
 * Import the CSV, hit Auto-match (a UTR in the narration wins outright; a
 * unique same-amount record within 7 days wins quietly; anything ambiguous
 * stays in the exceptions queue for a human), and watch the tie-out:
 * statement balance vs what the ledger thinks the bank holds.
 */
const EM = "#047857";
const num = (n) => inr(Math.round(Number(n) || 0));
const td = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
const dmy = (v) => (v ? new Date(v).toLocaleDateString("en-GB") : "-");
const TYPE_LABEL = {
  receipt: "Client receipt", trip_in: "Trip receipt", expense_pay: "Vendor payment",
  payout: "Driver payout", wallet: "Driver advance", gov: "Gov contract", manual: "Manual", ignored: "Ignored",
};

function ImportModal({ onClose, onDone }) {
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const onFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => setCsv(String(r.result || ""));
    r.readAsText(f);
  };
  const go = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api("/finance/bank/import", { method: "POST", body: { csv, source: "console upload" } });
      onDone(`${r.added} line(s) imported${r.dupes ? `, ${r.dupes} already on file` : ""}`);
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title="Import bank statement" onClose={onClose} wide>
      <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginBottom: 8 }}>
        Upload or paste the bank's CSV export (ICICI OpTransactionHistory works as-is). The header row is
        detected automatically; rows already on file are skipped, so re-importing an overlapping period is safe.
      </div>
      <input type="file" accept=".csv,.txt" onChange={onFile} style={{ marginBottom: 8 }} />
      <textarea className="input" rows={10} style={{ width: "100%", fontFamily: "monospace", fontSize: 11.5 }}
        placeholder={"Value Date,Description,Ref,Withdrawal,Deposit,Balance\n30/06/2026,NEFT UTR N123... ,S1001,,60000.00,712345.00"}
        value={csv} onChange={(e) => setCsv(e.target.value)} />
      {err && <div className="pill bad" style={{ marginTop: 8 }}>{err}</div>}
      <button className="btn primary" style={{ marginTop: 10 }} disabled={busy || !csv.trim()} onClick={go}>
        {busy ? "Importing…" : "Import"}
      </button>
    </Modal>
  );
}

function MatchModal({ txn, onClose, onDone }) {
  const { data } = useAsync(() => api(`/finance/bank/${txn.id}/candidates`), [txn.id]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const pick = async (c) => {
    setBusy(true); setErr("");
    try { await api(`/finance/bank/${txn.id}`, { method: "PATCH", body: { type: c.type, id: c.id, note: c.label } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  const ignore = async () => {
    setBusy(true);
    try { await api(`/finance/bank/${txn.id}`, { method: "PATCH", body: { ignore: true } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Match · ${txn.crdr === "CR" ? "+" : "−"}${num(txn.amount)} · ${dmy(txn.value_date)}`} onClose={onClose} wide>
      <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 10, wordBreak: "break-all" }}>{txn.narration}</div>
      {(data?.candidates || []).length ? (
        <table className="table small">
          <tbody>
            {data.candidates.map((c) => (
              <tr key={`${c.type}:${c.id}`}>
                <td>{TYPE_LABEL[c.type] || c.type}<div className="cb-ref">{c.label}</div></td>
                <td>{dmy(c.date)}<div className="cb-ref">{c.day_gap} day gap</div></td>
                <td>{c.ref_match ? <span className="pill ok" style={{ fontSize: 10 }}>reference match</span> : <span className="pill" style={{ fontSize: 10 }}>amount match</span>}</td>
                <td style={td}><b>{num(c.amount)}</b></td>
                <td><button className="btn primary small" disabled={busy} onClick={() => pick(c)}>This one</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div style={{ padding: 14, color: "var(--ink-faint)", fontSize: 13 }}>
          {data ? "No same-amount record in the books: record the receipt/payment first, or ignore this line (bank charge, personal, not ours)." : "Looking…"}
        </div>
      )}
      {err && <div className="pill bad" style={{ marginTop: 8 }}>{err}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
        <button className="btn ghost small" disabled={busy} onClick={ignore}>Ignore this line</button>
      </div>
    </Modal>
  );
}

export default function FinanceBanking() {
  const [status, setStatus] = useState("");
  const { data, reload } = useAsync(() => api(`/finance/bank${status ? `?status=${status}` : ""}`), [status]);
  const [imp, setImp] = useState(false);
  const [match, setMatch] = useState(null);
  const [flash, setFlash] = useState("");
  const [busy, setBusy] = useState(false);

  const autoMatch = async () => {
    setBusy(true); setFlash("");
    try {
      const r = await api("/finance/bank/auto-match", { method: "POST", body: {} });
      setFlash(`${r.matched} matched automatically${r.ambiguous ? ` · ${r.ambiguous} ambiguous (left for you)` : ""} · ${r.still_unmatched - 0} still open`);
      reload();
    } catch (e) { setFlash(e.message); }
    finally { setBusy(false); }
  };
  const unmatch = async (t) => {
    await api(`/finance/bank/${t.id}`, { method: "PATCH", body: { unmatch: true } }).catch(() => {});
    reload();
  };

  const s = data?.summary || {};
  const gap = s.statement_balance != null ? Math.round((s.statement_balance - (s.ledger_bank || 0)) * 100) / 100 : null;
  return (
    <>
      <div className="page-head">
        <div><h1>Banking</h1><div className="sub">Statement import · auto-match · exceptions queue · F5</div></div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn ghost small" disabled={busy} onClick={autoMatch}>Auto-match</button>
          <button className="btn primary small" onClick={() => setImp(true)}>+ Import statement</button>
        </div>
      </div>
      <div className="stat-row">
        <div className="stat"><div className="k">Statement balance (latest)</div><div className="v">{s.statement_balance != null ? num(s.statement_balance) : "-"}</div></div>
        <div className="stat"><div className="k">Ledger bank (1100)</div><div className="v">{num(s.ledger_bank)}</div></div>
        <div className={`stat ${gap === 0 ? "accent" : ""}`}><div className="k">Tie-out gap</div><div className="v" style={gap ? { color: "#b42318" } : undefined}>{gap == null ? "-" : num(gap)}</div></div>
        <div className="stat"><div className="k">Exceptions (unmatched)</div><div className="v">{s.unmatched ?? 0}</div></div>
      </div>
      <div className="statebar" style={{ gap: 8, marginBottom: 10 }}>
        {["", "unmatched", "matched"].map((k) => (
          <button key={k} className={`btn small ${status === k ? "primary" : "ghost"}`} onClick={() => setStatus(k)}>
            {k === "" ? `All (${s.total ?? 0})` : k === "unmatched" ? `Exceptions (${s.unmatched ?? 0})` : `Matched (${s.matched ?? 0})`}
          </button>
        ))}
        {s.unmatched > 0 && (
          <span style={{ marginLeft: "auto", fontSize: 12.5, color: "var(--ink-soft)" }}>
            open credits {num(s.unmatched_cr)} · open debits {num(s.unmatched_dr)}
          </span>
        )}
      </div>
      {flash && <div className="pill" style={{ marginBottom: 8 }}>{flash}</div>}

      <table className="table">
        <thead><tr><th>Date</th><th>Narration</th><th>Ref / UTR</th><th style={td}>Credit</th><th style={td}>Debit</th><th>Matched to</th><th></th></tr></thead>
        <tbody>
          {(data?.txns || []).map((t) => (
            <tr key={t.id} style={t.recon_type === "ignored" ? { opacity: 0.5 } : undefined}>
              <td style={{ whiteSpace: "nowrap" }}>{dmy(t.value_date)}</td>
              <td style={{ maxWidth: 340, wordBreak: "break-all", fontSize: 12.5 }}>{t.narration || "-"}</td>
              <td style={{ fontSize: 12 }}>{t.utr || t.txn_ref}</td>
              <td style={{ ...td, color: EM }}>{t.crdr === "CR" ? num(t.amount) : ""}</td>
              <td style={td}>{t.crdr === "DR" ? num(t.amount) : ""}</td>
              <td>
                {t.contract_id
                  ? <span className="pill ok" style={{ fontSize: 10.5 }}>Gov contract #{t.contract_id}</span>
                  : t.recon_type
                    ? <span className={`pill ${t.recon_type === "ignored" ? "" : "ok"}`} style={{ fontSize: 10.5 }}>{TYPE_LABEL[t.recon_type] || t.recon_type}{t.recon_id ? ` #${t.recon_id}` : ""}</span>
                    : <span className="pill warn" style={{ fontSize: 10.5 }}>unmatched</span>}
                {t.recon_note ? <div className="cb-ref" style={{ maxWidth: 220 }}>{t.recon_note}</div> : null}
              </td>
              <td style={{ whiteSpace: "nowrap" }}>
                {!t.recon_type && !t.contract_id && <button className="btn primary small" onClick={() => setMatch(t)}>Match…</button>}
                {t.recon_type && <button className="btn ghost small" onClick={() => unmatch(t)}>Undo</button>}
              </td>
            </tr>
          ))}
          {!(data?.txns || []).length && <tr><td colSpan={7} style={{ padding: 20, color: "var(--ink-faint)" }}>No bank lines {status ? "in this view" : "yet: import a statement to start"}.</td></tr>}
        </tbody>
      </table>

      {imp && <ImportModal onClose={() => setImp(false)} onDone={(msg) => { setImp(false); setFlash(msg); reload(); }} />}
      {match && <MatchModal txn={match} onClose={() => setMatch(null)} onDone={() => { setMatch(null); reload(); }} />}
    </>
  );
}
