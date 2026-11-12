import React, { useState } from "react";
import { api, inr } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

/**
 * ZENIA FINANCE F4: every rupee that leaves, on the books the day it's owed.
 *
 * Vendor bills across all heads (category = expense account, so a new CoA row
 * is automatically a new category), input GST captured per bill with the
 * transport-specific ITC rule surfaced (5% output scheme → credit usually
 * blocked), TDS we deduct, recurring templates, and payables aging.
 */
const EM = "#047857";
const num = (n) => { const v = Math.round(Number(n) || 0); return v === 0 ? "₹0" : inr(v); };
const td = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
const dmy = (v) => (v ? new Date(v).toLocaleDateString("en-GB") : "-");

function useIsMaster() {
  return React.useMemo(() => {
    try {
      const u = JSON.parse(localStorage.getItem("fleet_ops_user") || "{}");
      return ["org_owner", "org_admin", "platform_admin"].includes(u.role)
        || u.is_admin_role || u.role_key === "super" || /super admin/i.test(u.roleLabel || "");
    } catch { return false; }
  }, []);
}

/* ------------------------------------------------------------ bill modal --- */
function BillModal({ categories, vendors, onClose, onDone }) {
  const [f, setF] = useState({
    vendor_id: "", vendor_name: "", bill_no: "", bill_date: new Date().toISOString().slice(0, 10),
    due_date: "", category: "5300", description: "", taxable: "", gst_amount: "",
    itc_eligible: false, tds_amount: "", recurring: false, recur_day: 1, notes: "",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const total = (parseFloat(f.taxable) || 0) + (parseFloat(f.gst_amount) || 0);
  const payable = total - (parseFloat(f.tds_amount) || 0);
  const go = async () => {
    setBusy(true); setErr("");
    try {
      await api("/finance/expenses", { method: "POST", body: { ...f, vendor_id: f.vendor_id || undefined } });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={f.recurring ? "New recurring expense" : "Record a vendor bill / expense"} onClose={onClose} wide>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
        <label className="field"><span>Vendor (master)</span>
          <select className="input" value={f.vendor_id} onChange={(e) => setF({ ...f, vendor_id: e.target.value })}>
            <option value="">- none / free text -</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select></label>
        <label className="field"><span>Or payee name</span>
          <input className="input" value={f.vendor_name} placeholder="HP Petrol Pump" disabled={!!f.vendor_id}
            onChange={(e) => setF({ ...f, vendor_name: e.target.value })} /></label>
        <label className="field"><span>Category</span>
          <select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            {categories.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
          </select></label>
        <label className="field"><span>Vendor bill no</span>
          <input className="input" value={f.bill_no} onChange={(e) => setF({ ...f, bill_no: e.target.value })} /></label>
        <label className="field"><span>Bill date</span>
          <input className="input" type="date" value={f.bill_date} onChange={(e) => setF({ ...f, bill_date: e.target.value })} /></label>
        <label className="field"><span>Due date</span>
          <input className="input" type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></label>
        <label className="field"><span>Taxable amount (₹)</span>
          <input className="input" type="number" min="0" value={f.taxable} onChange={(e) => setF({ ...f, taxable: e.target.value })} /></label>
        <label className="field"><span>GST on bill (₹)</span>
          <input className="input" type="number" min="0" value={f.gst_amount} onChange={(e) => setF({ ...f, gst_amount: e.target.value })} /></label>
        <label className="field"><span>TDS we deduct (₹)</span>
          <input className="input" type="number" min="0" value={f.tds_amount} onChange={(e) => setF({ ...f, tds_amount: e.target.value })} /></label>
      </div>
      <label className="field" style={{ marginTop: 4 }}><span>Description</span>
        <input className="input" value={f.description} placeholder="Diesel · GJ-05-CD-5678" onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 8, fontSize: 12.5, cursor: "pointer" }}>
        <input type="checkbox" checked={f.itc_eligible} onChange={(e) => setF({ ...f, itc_eligible: e.target.checked })} style={{ marginTop: 2 }} />
        <span><b>Claim input credit (ITC)</b> on this GST: under the 5% cab-hire scheme ITC is normally
          <b> blocked</b> (it stays in the expense cost); tick only for eligible inputs, e.g. cab hire taken from another operator.</span>
      </label>
      <div style={{ display: "flex", gap: 16, alignItems: "center", marginTop: 8 }}>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
          <input type="checkbox" checked={f.recurring} onChange={(e) => setF({ ...f, recurring: e.target.checked })} />
          <span>Recurring monthly</span>
        </label>
        {f.recurring && (
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
            on day <input className="input" type="number" min="1" max="28" style={{ width: 70 }} value={f.recur_day}
              onChange={(e) => setF({ ...f, recur_day: e.target.value })} /> of each month
          </label>
        )}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 22, borderTop: "1px solid var(--line)", marginTop: 12, paddingTop: 8, fontSize: 13.5 }}>
        <span>Bill total <b>{inr(total)}</b></span>
        <span>Payable to vendor <b style={{ color: EM }}>{inr(payable)}</b></span>
      </div>
      {err && <div className="pill bad" style={{ marginTop: 8 }}>{err}</div>}
      <button className="btn primary" style={{ marginTop: 10 }} disabled={busy || total <= 0} onClick={go}>
        {busy ? "Saving…" : f.recurring ? "Save template" : "Record bill"}
      </button>
    </Modal>
  );
}

/* ------------------------------------------------------------- pay modal --- */
function PayModal({ exp, onClose, onDone }) {
  const balance = Math.max(0, (exp.total || 0) - (exp.tds_amount || 0) - (exp.amount_paid || 0));
  const [f, setF] = useState({ amount: balance, mode: "Bank transfer", reference: "", paid_at: new Date().toISOString().slice(0, 10) });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try { await api(`/finance/expenses/${exp.id}/pay`, { method: "POST", body: f }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Pay · ${exp.vendor_name || "expense"} ${exp.bill_no ? `· ${exp.bill_no}` : ""}`} onClose={onClose}>
      <div style={{ fontSize: 13, marginBottom: 10, display: "flex", justifyContent: "space-between" }}>
        <span>Payable (net of TDS {inr(exp.tds_amount || 0)})</span><b>{inr(balance)}</b>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <label className="field"><span>Amount</span>
          <input className="input" type="number" min="0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label className="field"><span>Mode</span>
          <select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>
            {["Bank transfer", "NEFT", "RTGS", "UPI", "Cheque", "Cash"].map((m) => <option key={m}>{m}</option>)}
          </select></label>
        <label className="field"><span>UTR / reference</span>
          <input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
        <label className="field"><span>Paid on</span>
          <input className="input" type="date" value={f.paid_at} onChange={(e) => setF({ ...f, paid_at: e.target.value })} /></label>
      </div>
      {err && <div className="pill bad" style={{ marginTop: 8 }}>{err}</div>}
      <button className="btn primary" style={{ marginTop: 10 }} disabled={busy} onClick={go}>{busy ? "Paying…" : "Record payment"}</button>
    </Modal>
  );
}

/* ------------------------------------------------------------- screen ------ */
export default function FinanceExpenses() {
  const [filters, setFilters] = useState({ status: "", category: "" });
  const q = Object.entries(filters).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("&");
  const { data, reload } = useAsync(() => api(`/finance/expenses${q ? `?${q}` : ""}`), [q]);
  const isMaster = useIsMaster();
  const [add, setAdd] = useState(false);
  const [pay, setPay] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [flash, setFlash] = useState("");

  const cancel = async (e) => {
    if (!window.confirm(`Cancel this bill (${e.vendor_name || ""} ${inr(e.total)})? Its journal entry is withdrawn.`)) return;
    setBusyId(e.id);
    try { await api(`/finance/expenses/${e.id}/cancel`, { method: "POST", body: {} }); reload(); }
    catch (er) { setFlash(er.message); }
    finally { setBusyId(null); }
  };
  const generate = async () => {
    setFlash("");
    try {
      const r = await api("/finance/expenses/generate-recurring", { method: "POST", body: {} });
      setFlash(r.generated ? `${r.generated} recurring bill(s) generated for this month` : "Nothing due: this month's recurring bills already exist");
      reload();
    } catch (e) { setFlash(e.message); }
  };

  const catName = (code) => (data?.categories || []).find((c) => c.code === code)?.name || code;
  const rows = data?.expenses || [];
  const k = data?.kpis || {};
  const a = data?.aging || {};
  return (
    <>
      <div className="page-head">
        <div><h1>Expenses</h1><div className="sub">Vendor bills · ITC capture · TDS · payables aging · F4</div></div>
        <div style={{ display: "flex", gap: 8 }}>
          {(data?.templates || []).length > 0 && <button className="btn ghost small" onClick={generate}>Generate recurring ({data.templates.length})</button>}
          <button className="btn primary small" onClick={() => setAdd(true)}>+ Record bill</button>
        </div>
      </div>
      <div className="stat-row">
        <div className="stat accent"><div className="k">Unpaid bills</div><div className="v">{num(k.unpaid_total)}</div></div>
        <div className="stat"><div className="k">Spend this month</div><div className="v">{num(k.month_spend)}</div></div>
        <div className="stat"><div className="k">ITC claimed this month</div><div className="v">{num(k.itc_month)}</div></div>
        <div className="stat"><div className="k">TDS deducted (to deposit)</div><div className="v">{num(k.tds_deducted)}</div></div>
      </div>

      <div className="statebar" style={{ gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <select className="input" style={{ width: 170 }} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="">All statuses</option>
          {["unpaid", "partially_paid", "paid", "cancelled"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
        </select>
        <select className="input" style={{ width: 220 }} value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
          <option value="">All categories</option>
          {(data?.categories || []).map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
        </select>
        <span style={{ marginLeft: "auto", fontSize: 12.5, color: "var(--ink-soft)" }}>
          Payables aging: current {num(a.current)} · 1-30 {num(a.d30)} · 31-60 {num(a.d60)} · 60+ {num(a.d90p)}
        </span>
      </div>
      {flash && <div className="pill" style={{ marginBottom: 8 }}>{flash}</div>}

      <table className="table">
        <thead><tr>
          <th>Date</th><th>Vendor / payee</th><th>Category</th><th style={td}>Taxable</th>
          <th style={td}>GST</th><th>ITC</th><th style={td}>TDS</th><th style={td}>Payable</th><th>Status</th><th></th>
        </tr></thead>
        <tbody>
          {rows.map((e) => {
            const payable = Math.max(0, (e.total || 0) - (e.tds_amount || 0) - (e.amount_paid || 0));
            return (
              <tr key={e.id} style={e.status === "cancelled" ? { opacity: 0.5 } : undefined}>
                <td>{dmy(e.bill_date)}</td>
                <td><b>{e.vendor_name || "-"}</b><div className="cb-ref">{e.bill_no || ""}{e.description ? ` · ${e.description}` : ""}</div></td>
                <td>{catName(e.category)}</td>
                <td style={td}>{inr(e.taxable)}</td>
                <td style={td}>{e.gst_amount ? inr(e.gst_amount) : ""}</td>
                <td>{e.gst_amount ? (e.itc_eligible ? <span className="pill ok" style={{ fontSize: 10 }}>claimed</span> : <span className="pill" style={{ fontSize: 10 }}>blocked</span>) : ""}</td>
                <td style={td}>{e.tds_amount ? inr(e.tds_amount) : ""}</td>
                <td style={{ ...td, fontWeight: 700 }}>{inr(payable)}</td>
                <td><span className={`pill ${e.status === "paid" ? "ok" : e.status === "cancelled" ? "" : "warn"}`}>{e.status.replace("_", " ")}</span></td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {e.status !== "paid" && e.status !== "cancelled" && payable > 0 && (
                    <button className="btn primary small" disabled={busyId === e.id} onClick={() => setPay(e)}>Pay</button>
                  )}
                  {isMaster && e.status !== "cancelled" && !(e.amount_paid > 0) && (
                    <button className="btn ghost small danger" disabled={busyId === e.id} onClick={() => cancel(e)}>Cancel</button>
                  )}
                </td>
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={10} style={{ padding: 20, color: "var(--ink-faint)" }}>No bills recorded yet: "+ Record bill" to start.</td></tr>}
        </tbody>
      </table>

      {add && <BillModal categories={data?.categories || []} vendors={data?.vendors || []}
        onClose={() => setAdd(false)} onDone={() => { setAdd(false); reload(); }} />}
      {pay && <PayModal exp={pay} onClose={() => setPay(null)} onDone={() => { setPay(null); reload(); }} />}
    </>
  );
}
