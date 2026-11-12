import React, { useMemo, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { api, inr } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

/**
 * ZENIA FINANCE (F1): every screen is a view over the dimensioned journal.
 * Emerald accent; numbers right-aligned and tabular; Dr/Cr never abbreviated
 * away, because the audience for these screens is an accountant.
 */
const EM = "#047857";
const num = (n) => { const v = Math.round(Number(n) || 0); return v === 0 ? "₹0" : inr(v); };
const td = { textAlign: "right", fontVariantNumeric: "tabular-nums" };

function PeriodBar({ from, to, setFrom, setTo, children }) {
  return (
    <div className="statebar" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
      <input className="input" type="date" style={{ width: 150 }} value={from} onChange={(e) => setFrom(e.target.value)} />
      <span style={{ color: "var(--ink-faint)" }}>→</span>
      <input className="input" type="date" style={{ width: 150 }} value={to} onChange={(e) => setTo(e.target.value)} />
      {(from || to) && <button className="btn ghost small" onClick={() => { setFrom(""); setTo(""); }}>All time</button>}
      {children}
    </div>
  );
}
const qs = (o) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) q.set(k, v); const s = q.toString(); return s ? `?${s}` : ""; };

// ---------- Overview ----------
export function FinanceOverview() {
  const { data: tb, reload } = useAsync(() => api("/finance/trial-balance"), []);
  const { data: p } = useAsync(() => api("/finance/pnl"), []);
  const [busy, setBusy] = useState(false);
  const rebuild = async () => {
    setBusy(true);
    try { await api("/finance/rebuild", { method: "POST", body: {} }); reload(); } finally { setBusy(false); }
  };
  const find = (code) => (tb?.rows || []).find((r) => r.code === code)?.balance || 0;
  return (
    <>
      <div className="page-head">
        <div><h1>Finance</h1><div className="sub">Double-entry books, posted automatically from trips · F1</div></div>
        <button className="btn ghost small" disabled={busy} onClick={rebuild}>{busy ? "Posting…" : "Post missing entries"}</button>
      </div>
      <div className="stat-row">
        <div className="stat"><div className="k">Receivables (clients owe)</div><div className="v">{num(find("1200"))}</div></div>
        <div className="stat"><div className="k">Payables (we owe drivers/vendors)</div><div className="v">{num(find("2100"))}</div></div>
        <div className="stat"><div className="k">GST output payable</div><div className="v">{num(find("2200"))}</div></div>
        <div className="stat accent"><div className="k">Net profit (booked)</div><div className="v">{num(p?.netProfit)}</div></div>
      </div>
      <div className="section-title">Where the numbers come from</div>
      <div className="card" style={{ fontSize: 13, color: "var(--ink-soft)", maxWidth: 700 }}>
        Every billed trip, client payment and driver payout posts a balanced journal entry
        with the trip's client, driver, state and service stamped on every line.
        The statements on the left are live sums over those entries: if a number looks wrong,
        open the <Link to="/finance/ledger">Ledger</Link> and follow it to the trips behind it.
        <div style={{ marginTop: 8 }}>
          {tb?.balanced
            ? <span className="pill ok">Books balance: Dr {num(tb?.totals?.dr)} = Cr {num(tb?.totals?.cr)}</span>
            : <span className="pill bad">OUT OF BALANCE: call Zenia support</span>}
        </div>
      </div>
    </>
  );
}

// ---------- Chart of Accounts ----------
export function FinanceCoA() {
  const { data, reload } = useAsync(() => api("/finance/accounts"), []);
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ code: "", name: "", type: "expense" });
  const [err, setErr] = useState("");
  const save = async () => {
    try { await api("/finance/accounts", { method: "POST", body: f }); setAdd(false); setF({ code: "", name: "", type: "expense" }); reload(); }
    catch (e) { setErr(e.message); }
  };
  const groups = useMemo(() => {
    const g = {};
    for (const a of data?.accounts || []) (g[a.type] = g[a.type] || []).push(a);
    return g;
  }, [data]);
  return (
    <>
      <div className="page-head">
        <div><h1>Chart of Accounts</h1><div className="sub">System accounts post automatically; add your own for manual entries</div></div>
        <button className="btn small" style={{ background: EM }} onClick={() => setAdd(true)}>+ New account</button>
      </div>
      {["asset", "liability", "equity", "income", "expense"].map((t) => (
        <div key={t} className="card" style={{ marginBottom: 12 }}>
          <div className="section-title" style={{ textTransform: "capitalize" }}>{t}s</div>
          <div className="table-wrap"><table>
            <thead><tr><th>Code</th><th>Name</th><th>Group</th><th></th></tr></thead>
            <tbody>
              {(groups[t] || []).map((a) => (
                <tr key={a.code}>
                  <td style={{ fontFamily: "monospace" }}>{a.code}</td>
                  <td><Link to={`/finance/ledger/${a.code}`}>{a.name}</Link></td>
                  <td>{a.grp || "-"}</td>
                  <td>{a.is_system ? <span className="pill">system</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      ))}
      {add && (
        <Modal title="New account" onClose={() => setAdd(false)}
          actions={<><button className="btn ghost" onClick={() => setAdd(false)}>Cancel</button>
            <button className="btn" style={{ background: EM }} onClick={save}>Create</button></>}>
          {err && <div className="error-note">{err}</div>}
          <label className="field">Code</label><input className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="e.g. 5510" />
          <label className="field">Name</label><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <label className="field">Type</label>
          <select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {["asset", "liability", "equity", "income", "expense"].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </Modal>
      )}
    </>
  );
}

// ---------- Journal ----------
export function FinanceJournal() {
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const { data, reload } = useAsync(() => api(`/finance/journal${qs({ from, to })}`), [from, to]);
  const { data: coa } = useAsync(() => api("/finance/accounts"), []);
  const [jv, setJv] = useState(false);
  return (
    <>
      <div className="page-head">
        <div><h1>Journal</h1><div className="sub">Every entry, newest first: auto-posted and manual alike</div></div>
        <button className="btn small" style={{ background: EM }} onClick={() => setJv(true)}>+ Manual entry</button>
      </div>
      <PeriodBar from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <div className="card">
        {(data?.journals || []).map((j) => (
          <div key={j.id} style={{ borderBottom: "1px solid var(--line, #eee)", padding: "8px 0" }}>
            <div style={{ display: "flex", gap: 10, fontWeight: 600, fontSize: 13 }}>
              <span style={{ fontFamily: "monospace" }}>{j.jrn_no}</span><span>{j.date}</span>
              <span style={{ color: "var(--ink-soft)", fontWeight: 500 }}>{j.narration}</span>
              <span className="pill" style={{ marginLeft: "auto" }}>{j.source_type}</span>
            </div>
            <table style={{ width: "100%", fontSize: 12.5, marginTop: 4 }}>
              <tbody>
                {(j.fin_journal_lines || []).map((l) => (
                  <tr key={l.id}>
                    <td style={{ width: "45%" }}>{l.account_code} {l.memo ? `· ${l.memo}` : ""}</td>
                    <td style={td}>{l.debit ? num(l.debit) : ""}</td>
                    <td style={td}>{l.credit ? num(l.credit) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {!(data?.journals || []).length && <div className="empty">No entries in this period.</div>}
      </div>
      {jv && <ManualJV accounts={coa?.accounts || []} onClose={() => setJv(false)} onDone={() => { setJv(false); reload(); }} />}
    </>
  );
}

function ManualJV({ accounts, onClose, onDone }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState([{ account: "", debit: "", credit: "" }, { account: "", debit: "", credit: "" }]);
  const [err, setErr] = useState("");
  const set = (i, k, v) => setLines((ls) => ls.map((l, x) => (x === i ? { ...l, [k]: v } : l)));
  const dr = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const cr = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const save = async () => {
    try {
      await api("/finance/journal", { method: "POST", body: { date, narration, lines } });
      onDone();
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title="Manual journal entry" onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: EM }} disabled={Math.abs(dr - cr) > 0.01 || !dr} onClick={save}>
          Post {dr ? `· ${num(dr)}` : ""}
        </button></>}>
      {err && <div className="error-note">{err}</div>}
      <div style={{ display: "flex", gap: 10 }}>
        <div style={{ flex: "0 0 160px" }}><label className="field">Date</label><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div style={{ flex: 1 }}><label className="field">Narration</label><input className="input" value={narration} onChange={(e) => setNarration(e.target.value)} /></div>
      </div>
      <table style={{ width: "100%", marginTop: 10 }}>
        <thead><tr><th>Account</th><th style={{ width: 120 }}>Debit</th><th style={{ width: 120 }}>Credit</th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>
                <select className="input" value={l.account} onChange={(e) => set(i, "account", e.target.value)}>
                  <option value="">- account -</option>
                  {accounts.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
                </select>
              </td>
              <td><input className="input" inputMode="decimal" value={l.debit} onChange={(e) => set(i, "debit", e.target.value.replace(/[^0-9.]/g, ""))} /></td>
              <td><input className="input" inputMode="decimal" value={l.credit} onChange={(e) => set(i, "credit", e.target.value.replace(/[^0-9.]/g, ""))} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: "flex", gap: 10, marginTop: 8, alignItems: "center" }}>
        <button className="btn ghost small" onClick={() => setLines((ls) => [...ls, { account: "", debit: "", credit: "" }])}>+ line</button>
        <span className="cb-ref" style={{ marginLeft: "auto" }}>
          Dr {num(dr)} · Cr {num(cr)} {Math.abs(dr - cr) > 0.01 ? "(must match)" : "✓"}
        </span>
      </div>
    </Modal>
  );
}

// ---------- Ledger ----------
export function FinanceLedger() {
  const { code } = useParams();
  const navigate = useNavigate();
  const { data: coa } = useAsync(() => api("/finance/accounts"), []);
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const active = code || "1200";
  const { data, error } = useAsync(() => api(`/finance/ledger/${active}${qs({ from, to })}`), [active, from, to]);
  return (
    <>
      <div className="page-head"><div><h1>Ledger</h1><div className="sub">{data?.account ? `${data.account.code} · ${data.account.name}` : "Pick an account"}</div></div></div>
      <PeriodBar from={from} to={to} setFrom={setFrom} setTo={setTo}>
        <select className="input" style={{ width: 260 }} value={active} onChange={(e) => navigate(`/finance/ledger/${e.target.value}`)}>
          {(coa?.accounts || []).map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
        </select>
      </PeriodBar>
      {error && <div className="error-note">{error}</div>}
      <div className="card"><div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>JV</th><th>Narration</th><th style={td}>Debit</th><th style={td}>Credit</th><th style={td}>Balance</th></tr></thead>
        <tbody>
          {(data?.rows || []).map((r, i) => (
            <tr key={i}>
              <td>{r.date}</td><td style={{ fontFamily: "monospace" }}>{r.jrn_no}</td>
              <td>{r.narration}{r.memo ? ` · ${r.memo}` : ""}</td>
              <td style={td}>{r.debit ? num(r.debit) : ""}</td>
              <td style={td}>{r.credit ? num(r.credit) : ""}</td>
              <td style={{ ...td, fontWeight: 600 }}>{num(r.balance)}</td>
            </tr>
          ))}
          {!(data?.rows || []).length && <tr><td colSpan={6} className="empty">Nothing posted here in this period.</td></tr>}
        </tbody>
      </table></div></div>
    </>
  );
}

// ---------- Statements ----------
export function FinanceTB() {
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const { data } = useAsync(() => api(`/finance/trial-balance${qs({ from, to })}`), [from, to]);
  return (
    <>
      <div className="page-head"><div><h1>Trial Balance</h1><div className="sub">{data?.balanced ? "Balanced ✓" : ""}</div></div></div>
      <PeriodBar from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <div className="card"><div className="table-wrap"><table>
        <thead><tr><th>Code</th><th>Account</th><th style={td}>Debit</th><th style={td}>Credit</th></tr></thead>
        <tbody>
          {(data?.rows || []).map((r) => (
            <tr key={r.code}>
              <td style={{ fontFamily: "monospace" }}>{r.code}</td>
              <td><Link to={`/finance/ledger/${r.code}`}>{r.name}</Link></td>
              <td style={td}>{num(r.dr)}</td><td style={td}>{num(r.cr)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr style={{ fontWeight: 700 }}><td /><td>Total</td>
          <td style={td}>{num(data?.totals?.dr)}</td><td style={td}>{num(data?.totals?.cr)}</td></tr></tfoot>
      </table></div></div>
    </>
  );
}

export function FinancePnL() {
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const { data } = useAsync(() => api(`/finance/pnl${qs({ from, to })}`), [from, to]);
  const Sec = ({ title, rows, total }) => (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="section-title">{title}</div>
      <table style={{ width: "100%" }}><tbody>
        {(rows || []).map((r) => (
          <tr key={r.code}><td><Link to={`/finance/ledger/${r.code}`}>{r.name}</Link></td><td style={td}>{num(r.balance)}</td></tr>
        ))}
        <tr style={{ fontWeight: 700 }}><td>Total</td><td style={td}>{num(total)}</td></tr>
      </tbody></table>
    </div>
  );
  return (
    <>
      <div className="page-head"><div><h1>Profit &amp; Loss</h1><div className="sub">Accrual basis: revenue at billing, cost with its trip</div></div></div>
      <PeriodBar from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <div className="stat-row">
        <div className="stat"><div className="k">Income</div><div className="v">{num(data?.totalIncome)}</div></div>
        <div className="stat"><div className="k">Expenses</div><div className="v">{num(data?.totalExpense)}</div></div>
        <div className="stat accent"><div className="k">Net profit</div><div className="v">{num(data?.netProfit)}</div></div>
      </div>
      <Sec title="Income" rows={data?.income} total={data?.totalIncome} />
      <Sec title="Expenses" rows={data?.expense} total={data?.totalExpense} />
    </>
  );
}

export function FinanceBS() {
  const [asOf, setAsOf] = useState(new Date().toISOString().slice(0, 10));
  const { data } = useAsync(() => api(`/finance/balance-sheet?as_of=${asOf}`), [asOf]);
  const Sec = ({ title, rows, total }) => (
    <div className="card" style={{ flex: 1, minWidth: 280 }}>
      <div className="section-title">{title}</div>
      <table style={{ width: "100%" }}><tbody>
        {(rows || []).map((r) => (
          <tr key={r.code}><td><Link to={`/finance/ledger/${r.code}`}>{r.name}</Link></td><td style={td}>{num(r.balance)}</td></tr>
        ))}
        <tr style={{ fontWeight: 700 }}><td>Total</td><td style={td}>{num(total)}</td></tr>
      </tbody></table>
    </div>
  );
  const t = data?.totals;
  return (
    <>
      <div className="page-head"><div><h1>Balance Sheet</h1><div className="sub">as of {asOf}</div></div>
        <input className="input" type="date" style={{ width: 160 }} value={asOf} onChange={(e) => setAsOf(e.target.value)} /></div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <Sec title="Assets" rows={data?.assets} total={t?.assets} />
        <div style={{ flex: 1, minWidth: 280, display: "flex", flexDirection: "column", gap: 12 }}>
          <Sec title="Liabilities" rows={data?.liabilities} total={t?.liabilities} />
          <div className="card">
            <div className="section-title">Equity</div>
            <table style={{ width: "100%" }}><tbody>
              {(data?.equity || []).map((r) => (
                <tr key={r.code}><td>{r.name}</td><td style={td}>{num(r.balance)}</td></tr>
              ))}
              <tr><td>Retained profit</td><td style={td}>{num(t?.retained_profit)}</td></tr>
              <tr style={{ fontWeight: 700 }}><td>Total equity</td><td style={td}>{num(t?.equity)}</td></tr>
            </tbody></table>
          </div>
        </div>
      </div>
    </>
  );
}

export function FinanceDayBook() {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const { data } = useAsync(() => api(`/finance/daybook?date=${date}`), [date]);
  return (
    <>
      <div className="page-head"><div><h1>Day Book</h1><div className="sub">{data ? `${(data.journals || []).length} entries · ${num(data.total)}` : ""}</div></div>
        <input className="input" type="date" style={{ width: 160 }} value={date} onChange={(e) => setDate(e.target.value)} /></div>
      <div className="card">
        {(data?.journals || []).map((j) => (
          <div key={j.id} style={{ borderBottom: "1px solid var(--line, #eee)", padding: "6px 0", display: "flex", gap: 10, fontSize: 13 }}>
            <span style={{ fontFamily: "monospace" }}>{j.jrn_no}</span>
            <span style={{ flex: 1 }}>{j.narration}</span>
            <span className="pill">{j.source_type}</span>
            <b style={td}>{num(j.total)}</b>
          </div>
        ))}
        {!(data?.journals || []).length && <div className="empty">No entries on {date}.</div>}
      </div>
    </>
  );
}
