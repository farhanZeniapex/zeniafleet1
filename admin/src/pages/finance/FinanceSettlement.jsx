import React, { useEffect, useMemo, useState } from "react";
import { api, inr, getToken } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

/**
 * SETTLEMENT BOOK: the FY bank statement worked as a ledger.
 *
 * Pick a bank transaction → connect the Invoice No (facts pulled from the Zoho
 * mirror: basic, GST, balance, canonical customer, GEMC contract) → type the
 * deductions until the tie-out hits ₹0 → on DR rows, the vendor + agreed amount
 * + TDS withheld. Green sheet and the TDS registers are derived from the rows.
 */
const num = (v) => (v == null || v === "" ? 0 : parseFloat(v) || 0);
const rup = (v) => (v == null || v === "" ? "-" : inr(Math.round(num(v))));
const dmy = (v) => (v ? new Date(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) : "-");
const DED_KEYS = [
  ["ded_itds", "ITDS (194C on us)"], ["ded_gst_tds", "GST-TDS (Sec 51)"], ["ded_penalty", "Penalty"],
  ["ded_sd", "SD / Deposit"], ["ded_cess", "Water / Cess"], ["ded_other", "Other / round-off"],
];

/** Build the querystring every tab + the export share, from one filter object. */
const qs = (f) => {
  const p = new URLSearchParams();
  for (const k of ["crdr", "link", "head", "mhead", "customer", "from", "to", "q", "fy_label", "status"]) if (f[k]) p.set(k, f[k]);
  return p.toString();
};

/** Accounting workflow states: a row you can't settle today gets parked, not forgotten. */
const STATUS_DEFS = {
  query: { label: "Query", icon: "❓", bg: "#fef3c7", fg: "#b45309" },
  hold: { label: "Hold", icon: "⏸", bg: "#e0e7ff", fg: "#4f46e5" },
  solved: { label: "Solved", icon: "✓", bg: "#dcf5ec", fg: "#0b8f80" },
};
const StatusPill = ({ s }) => STATUS_DEFS[s]
  ? <span className="pill" style={{ fontSize: 10, background: STATUS_DEFS[s].bg, color: STATUS_DEFS[s].fg }}>{STATUS_DEFS[s].icon} {STATUS_DEFS[s].label}</span>
  : null;

/**
 * Financial years, Apr→Mar. The book opens on ONE year (the current FY), so
 * two years of transactions never mesh into a single list: switching year is
 * one click and drives everything: list, KPIs, green sheet, TDS, download.
 */
const fyOf = (startYear) => ({
  key: String(startYear),
  label: `FY ${String(startYear).slice(2)}-${String(startYear + 1).slice(2)}`,
  from: `${startYear}-04-01`, to: `${startYear + 1}-03-31`,
});
const now = new Date();
const CURRENT_FY = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
const FY_LIST = [fyOf(2023), fyOf(2024), fyOf(2025), fyOf(2026)].filter((y) => Number(y.key) <= CURRENT_FY);

export default function FinanceSettlement() {
  const [tab, setTab] = useState("book"); // book | green | tds
  const [fy, setFy] = useState(String(CURRENT_FY));
  const initFy = FY_LIST.find((y) => y.key === String(CURRENT_FY));
  const [f, setF] = useState({
    crdr: "", link: "", head: "", mhead: "", customer: "", q: "", status: "",
    from: initFy?.from || "", to: initFy?.to || "", fy_label: initFy?.label.replace(/\s/g, "") || "",
  });
  const [page, setPage] = useState(1);
  const setFilter = (k, v) => { setPage(1); setF((s) => ({ ...s, [k]: v })); };
  const pickFy = (y) => {
    setPage(1); setFy(y ? y.key : "");
    setF((s) => ({ ...s, from: y ? y.from : "", to: y ? y.to : "", fy_label: y ? y.label.replace(/\s/g, "") : "" }));
  };

  const { data, reload, loading, error } = useAsync(
    () => api(`/finance/sb?${qs(f)}&page=${page}&limit=100`), [JSON.stringify(f), page]);
  const s = data?.summary || {};
  const [settle, setSettle] = useState(null);
  const [mapInv, setMapInv] = useState(null);
  const [flash, setFlash] = useState("");

  // Download = the SAME filters the screen is showing, streamed as CSV (Excel-ready)
  const download = async () => {
    const r = await fetch(`/admin/v1/finance/sb/export?${qs(f)}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!r.ok) { setFlash("Export failed"); return; }
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (r.headers.get("Content-Disposition") || "").match(/filename="(.+)"/)?.[1] || "settlement-book.csv";
    a.click(); URL.revokeObjectURL(a.href);
  };

  const pages = Math.max(1, Math.ceil((data?.total || 0) / 100));
  return (
    <>
      <div className="page-head">
        <div><h1>Settlement Book</h1>
          <div className="sub">Bank ⇄ invoice ⇄ vendor · FY book worked here, green sheet &amp; TDS derived · Zoho mirror is the invoice truth</div></div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn ghost small" onClick={reload}>Refresh</button>
          <button className="btn small" style={{ background: "var(--indigo)" }} onClick={download}>⬇ Download report (filtered)</button>
        </div>
      </div>

      <div className="stat-row">
        <div className="stat"><div className="k">Credits (this filter)</div><div className="v" style={{ color: "#0b8f80" }}>{rup(s.cr_total)}</div></div>
        <div className="stat"><div className="k">Debits (this filter)</div><div className="v">{rup(s.dr_total)}</div></div>
        <div className="stat"><div className="k">Linked to invoice</div><div className="v">{s.linked ?? 0} <span style={{ fontSize: 12, color: "var(--ink-faint)" }}>of {s.count ?? 0}</span></div></div>
        <div className="stat"><div className="k">TDS on us (split)</div><div className="v">{rup(s.tds_on_us)}</div></div>
        <div className="stat"><div className="k">TDS approx (unsplit)</div><div className="v" style={{ color: "#b45309" }}>{rup(s.tds_imported_unsplit)}</div></div>
        <div className="stat"><div className="k">TDS we owe (vendors)</div><div className="v" style={{ color: "#b42318" }}>{rup(s.tds_payable)}</div></div>
      </div>

      {/* FINANCIAL YEAR first: one year at a time, never meshed */}
      <div className="statebar" style={{ gap: 8, flexWrap: "wrap", marginBottom: 8, alignItems: "center" }}>
        <span style={{ fontSize: 10.5, letterSpacing: ".6px", color: "var(--ink-faint)", fontWeight: 700 }}>FINANCIAL YEAR</span>
        {FY_LIST.map((y) => (
          <button key={y.key} className={`btn small ${fy === y.key ? "primary" : "ghost"}`} onClick={() => pickFy(y)}>{y.label}</button>
        ))}
        <button className={`btn small ${fy === "" ? "primary" : "ghost"}`} onClick={() => pickFy(null)}>All years</button>
        <span style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>· custom:</span>
        <input className="input" type="date" style={{ width: 140 }} value={f.from}
          onChange={(e) => { setFy(""); setPage(1); setF((s2) => ({ ...s2, from: e.target.value, fy_label: "" })); }} title="From date" />
        <input className="input" type="date" style={{ width: 140 }} value={f.to}
          onChange={(e) => { setFy(""); setPage(1); setF((s2) => ({ ...s2, to: e.target.value, fy_label: "" })); }} title="To date" />
      </div>

      {/* MAIN HEAD second: Revenue / Vendor / Fuel / Salary… one story at a time */}
      <div className="statebar" style={{ gap: 8, flexWrap: "wrap", marginBottom: 8, alignItems: "center" }}>
        <span style={{ fontSize: 10.5, letterSpacing: ".6px", color: "var(--ink-faint)", fontWeight: 700 }}>MAIN HEAD</span>
        <button className={`btn small ${f.mhead === "" ? "primary" : "ghost"}`} onClick={() => setFilter("mhead", "")}>All</button>
        {(s.mheads || []).map((m) => (
          <button key={m.key} className={`btn small ${f.mhead === m.key ? "primary" : "ghost"}`}
            onClick={() => setFilter("mhead", f.mhead === m.key ? "" : m.key)}>{m.label} <b>{m.n}</b></button>
        ))}
      </div>

      {/* the rest of the filter bar: everything drives list, green sheet, TDS AND the download */}
      <div className="statebar" style={{ gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <input className="input" style={{ maxWidth: 250 }} placeholder="Search txn / invoice / narration / vendor…"
          value={f.q} onChange={(e) => setFilter("q", e.target.value)} />
        <select className="input" style={{ maxWidth: 240 }} value={f.customer} onChange={(e) => setFilter("customer", e.target.value)}>
          <option value="">All customers (Zoho names)</option>
          {(s.customers || []).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="input" style={{ maxWidth: 200 }} value={f.head} onChange={(e) => setFilter("head", e.target.value)}>
          <option value="">All heads (detailed)</option>
          {(s.heads || []).map((h) => <option key={h.head} value={h.head}>{h.head} ({h.n})</option>)}
        </select>
        {[["", "All"], ["CR", `Credits ${s.cr_count ?? ""}`], ["DR", `Debits ${s.dr_count ?? ""}`]].map(([k, label]) => (
          <button key={k || "all"} className={`btn small ${f.crdr === k ? "primary" : "ghost"}`} onClick={() => setFilter("crdr", k)}>{label}</button>
        ))}
        <button className={`btn small ${f.link === "unlinked" ? "primary" : "ghost"}`}
          onClick={() => setFilter("link", f.link === "unlinked" ? "" : "unlinked")}>⚠ Unlinked {s.unlinked ?? ""}</button>
        {Object.entries(STATUS_DEFS).map(([k, d]) => (
          <button key={k} className={`btn small ${f.status === k ? "primary" : "ghost"}`}
            style={f.status === k ? {} : { color: d.fg }}
            onClick={() => setFilter("status", f.status === k ? "" : k)}>{d.icon} {d.label} {s[`${k}_count`] ?? ""}</button>
        ))}
        <button className="btn ghost small" onClick={() => { pickFy(initFy); setF((s2) => ({ crdr: "", link: "", head: "", mhead: "", customer: "", q: "", status: "", from: initFy?.from || "", to: initFy?.to || "", fy_label: initFy?.label.replace(/\s/g, "") || "" })); }}>Clear</button>
      </div>

      <div className="statebar" style={{ gap: 8, marginBottom: 12 }}>
        {[["book", "① Bank Book"], ["green", "② Green Sheet"], ["tds", "③ TDS Register"]].map(([k, label]) => (
          <button key={k} className={`btn small ${tab === k ? "primary" : "ghost"}`} onClick={() => setTab(k)}>{label}</button>
        ))}
        {flash && <span className="pill" style={{ marginLeft: 8 }}>{flash}</span>}
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading && <div className="empty">Loading the book…</div>}

      {tab === "book" && !loading && (
        <>
          <table className="table">
            <thead><tr><th>Date</th><th>Txn ID</th><th></th><th style={{ textAlign: "right" }}>Amount</th><th>Head</th>
              <th>Customer · Contract</th><th>Connection</th><th>Vendor</th><th>Narration</th></tr></thead>
            <tbody>
              {(data?.txns || []).map((t) => (
                <tr key={t.id} style={{ cursor: "pointer" }} onClick={() => setSettle(t)}>
                  <td style={{ whiteSpace: "nowrap" }}>{dmy(t.value_date)}</td>
                  <td className="cb-ref" style={{ fontFamily: "monospace" }}>{t.txn_id}</td>
                  <td><span className={`pill ${t.crdr === "CR" ? "ok" : "bad"}`} style={{ fontSize: 10.5 }}>{t.crdr}</span>
                    {t.recon_status && <div style={{ marginTop: 3 }}><StatusPill s={t.recon_status} /></div>}</td>
                  <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", color: t.crdr === "CR" ? "#0b8f80" : "#b42318", fontWeight: 700 }}>{rup(t.amount)}</td>
                  <td style={{ fontSize: 12.5 }}>{t.head || <span className="pill warn" style={{ fontSize: 10 }}>pick head</span>}</td>
                  <td style={{ fontSize: 12.5, maxWidth: 210 }}>
                    {t.customer_name || <span style={{ color: "var(--ink-faint)" }}>{t.client_dept || "-"}</span>}
                    {t.contract_no && <div className="cb-ref">{t.contract_no}</div>}
                  </td>
                  <td>{t.invoice_no
                    ? <span className="pill" title="Open the invoice money map" style={{ background: "#eef2ff", color: "#4f46e5", fontSize: 10.5, cursor: "pointer" }}
                        onClick={(e) => { e.stopPropagation(); setMapInv(t.invoice_no); }}>{t.invoice_no}{t.crdr === "DR" ? " → vendor" : ""} ↗</span>
                    : t.crdr === "CR"
                      ? <span className="pill warn" style={{ fontSize: 10.5 }}>unlinked</span>
                      : <span className="pill" style={{ fontSize: 10.5 }}>{t.vendor_name ? "vendor" : "expense"}</span>}</td>
                  <td style={{ fontSize: 12.5 }}>{t.vendor_name || "-"}</td>
                  <td className="cb-ref" style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.particulars || t.bank_desc}</td>
                </tr>
              ))}
              {!(data?.txns || []).length && <tr><td colSpan={9} className="empty" style={{ padding: 18 }}>No transactions match: import the FY book or clear filters.</td></tr>}
            </tbody>
          </table>
          <div className="statebar" style={{ gap: 8, marginTop: 10, alignItems: "center" }}>
            <button className="btn ghost small" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Prev</button>
            <span style={{ fontSize: 12.5, color: "var(--ink-soft)" }}>page {page} / {pages} · {data?.total ?? 0} txns in filter</span>
            <button className="btn ghost small" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next →</button>
          </div>
        </>
      )}

      {tab === "green" && <GreenSheet filters={f} />}
      {tab === "tds" && <TdsRegister filters={f} />}

      {settle && <SettleModal txn={settle} heads={s.heads || []} vendors={s.vendors || []}
        onClose={() => setSettle(null)}
        onDone={(msg) => { setSettle(null); setFlash(msg); reload(); }} />}

      {mapInv && <InvoiceMap invoiceNo={mapInv} onClose={() => setMapInv(null)} />}
    </>
  );
}

/* ───────────────────────── settle / link modal ───────────────────────── */
function SettleModal({ txn, heads, vendors, onClose, onDone }) {
  const isCR = txn.crdr === "CR";
  const [head, setHead] = useState(txn.head || (isCR ? "Revenue - Cab Hire / Service Income" : ""));
  const [inv, setInv] = useState(txn.invoice_no ? {
    invoice_number: txn.invoice_no, customer_name: txn.customer_name, contract_no: txn.contract_no,
    total: txn.invoice_amt, sub_total: txn.basic_amt, tax_total: txn.gst_amt, balance: null,
  } : null);
  const [q, setQ] = useState(txn.invoice_no || "");
  const [hits, setHits] = useState([]);
  const [sugg, setSugg] = useState(null);
  const [ded, setDed] = useState(Object.fromEntries(DED_KEYS.map(([k]) => [k, txn[k] ?? ""])));
  const [note, setNote] = useState(txn.ded_note || "");
  const [vendor, setVendor] = useState(txn.vendor_name || "");
  const [agreed, setAgreed] = useState(txn.agreed_amount ?? "");
  const [tdsPay, setTdsPay] = useState(txn.tds_payable ?? "");
  const [utr, setUtr] = useState(txn.utr || "");
  const [payNature, setPayNature] = useState(txn.pay_nature || (txn.tds_pct ? "contractor" : ""));
  const origDate = String(txn.value_date || "").slice(0, 10);
  const [vdate, setVdate] = useState(origDate);
  const [status, setStatus] = useState(txn.recon_status || "");
  const [qnote, setQnote] = useState(txn.query_note || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // matcher: link a bank DR to the operational vendor payment it settled
  const [vpid, setVpid] = useState(txn.vendor_payment_id || null);
  const [vpHits, setVpHits] = useState([]);
  const [vpQ, setVpQ] = useState("");
  const [vpBusy, setVpBusy] = useState(false);

  // auto-suggest fires once for unlinked rows: the whole point of the module
  useEffect(() => {
    if (!txn.invoice_no) api(`/finance/sb/${txn.id}/suggest`).then((r) => setSugg(r.suggestions || [])).catch(() => setSugg([]));
  }, [txn.id, txn.invoice_no]);

  // preload operational vendor-payment candidates (by amount) for DR rows
  const vpSearch = async (q) => {
    if (isCR) return;
    setVpBusy(true);
    try {
      const p = new URLSearchParams();
      if (q) p.set("q", q); else p.set("amount", String(num(txn.amount)));
      const r = await api(`/finance/sb/vendor-payments?${p.toString()}`);
      setVpHits(r.payments || []);
    } catch { setVpHits([]); } finally { setVpBusy(false); }
  };
  useEffect(() => { if (!isCR && !txn.vendor_payment_id) vpSearch(""); }, [txn.id]);
  const linkVp = (h) => { setVpid(h.id); if (h.vendor) setVendor(h.vendor); if (h.reference) setUtr(h.reference); setVpHits([]); };

  const search = async () => {
    if (!q.trim()) return;
    try { const r = await api(`/zoho/invoices?q=${encodeURIComponent(q.trim())}&limit=6`); setHits(r.invoices || r.rows || []); }
    catch (e) { setErr(e.message); }
  };
  const pick = (m) => { setInv(m); setHits([]); setSugg(null); setQ(m.invoice_number); };

  const basic = num(inv?.sub_total ?? txn.basic_amt);
  const invTotal = num(inv?.total ?? txn.invoice_amt);
  const dedSum = DED_KEYS.reduce((s, [k]) => s + num(ded[k]), 0);
  const gap = isCR && invTotal ? Math.round((invTotal - dedSum - num(txn.amount)) * 100) / 100 : null;
  const vGap = !isCR && agreed !== "" ? Math.round((num(agreed) - num(tdsPay) - num(txn.amount)) * 100) / 100 : null;
  const pct2 = Math.round(basic * 0.02 * 100) / 100;

  const save = async () => {
    setBusy(true); setErr("");
    try {
      const body = { head, ded_note: note, recon_status: status || null, query_note: qnote || null };
      if (vdate && vdate !== origDate) body.value_date = vdate;
      if (inv?.invoice_number !== txn.invoice_no) body.invoice_no = inv?.invoice_number || null;
      for (const [k] of DED_KEYS) body[k] = ded[k] === "" ? null : num(ded[k]);
      if (!isCR) {
        body.vendor_name = vendor || null;
        body.agreed_amount = agreed === "" ? null : num(agreed);
        body.tds_payable = tdsPay === "" ? null : num(tdsPay);
        body.utr = utr || null;
        body.pay_nature = payNature || null;
        body.vendor_payment_id = vpid || null;
      }
      await api(`/finance/sb/${txn.id}`, { method: "PATCH", body });
      onDone(`${txn.txn_id} saved${inv ? ` · ${inv.invoice_number}` : ""}`);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  const tie = (g) => g == null ? null : (
    <div style={{ borderRadius: 10, padding: "10px 14px", marginTop: 10, display: "flex", gap: 16, alignItems: "center", fontSize: 13, background: Math.abs(g) < 0.5 ? "#dcf5ec" : "#fde5e5", border: `1px solid ${Math.abs(g) < 0.5 ? "#9bdac9" : "#f1b3ad"}` }}>
      <span>TIE-OUT&nbsp;GAP</span>
      <b style={{ fontSize: 17, color: Math.abs(g) < 0.5 ? "#0b8f80" : "#b42318" }}>{Math.abs(g) < 0.5 ? "₹0 ✓" : `${g > 0 ? "+" : ""}${inr(g)}`}</b>
      {Math.abs(g) >= 0.5 && <span style={{ color: "#7a4b10", fontSize: 12 }}>add / adjust deductions until the gap is zero: that is the reconciliation</span>}
    </div>
  );

  return (
    <Modal title={<span className="mh"><span className="mh-ic" style={{ background: isCR ? "#dcf5ec" : "#fde5e5", color: isCR ? "#0b8f80" : "#b42318" }}>{isCR ? "↘" : "↗"}</span>
      {isCR ? "Settle credit" : "Vendor payment / debit"}<small>{txn.txn_id} · {dmy(txn.value_date)} · {inr(num(txn.amount))}</small></span>} onClose={onClose} wide
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: "var(--indigo)" }} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save settlement"}</button>
      </>}>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 190px", gap: 10 }}>
        <div>
          <label className="field">Accounting head</label>
          <input className="input" list="sb-heads" value={head} onChange={(e) => setHead(e.target.value)} placeholder="Revenue: Cab Hire / Vendor Payment / Fuel…" />
          <datalist id="sb-heads">{heads.map((h) => <option key={h.head} value={h.head} />)}</datalist>
        </div>
        <div>
          <label className="field">Value date {vdate !== origDate && <span className="pill warn" style={{ fontSize: 9.5 }}>changed</span>}</label>
          <input className="input" type="date" value={vdate} onChange={(e) => setVdate(e.target.value)}
            title="The bank statement date is normally the truth: edit only to repair a typo from the Excel register" />
        </div>
      </div>

      {/* accounting status: park a transaction you can't settle today */}
      <div className="ob-label" style={{ marginTop: 12 }}>Status: if this transaction can't be settled today, park it</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <button className={`btn small ${status === "" ? "primary" : "ghost"}`} onClick={() => setStatus("")}>Open</button>
        {Object.entries(STATUS_DEFS).map(([k, d]) => (
          <button key={k} className={`btn small ${status === k ? "primary" : "ghost"}`}
            style={status === k ? { background: d.fg } : { color: d.fg }}
            onClick={() => setStatus(status === k ? "" : k)}>{d.icon} {d.label}</button>
        ))}
        <input className="input" style={{ flex: 1, minWidth: 180 }} value={qnote}
          onChange={(e) => setQnote(e.target.value)}
          placeholder="Query note: what is pending / whom to chase…" />
      </div>

      <div className="ob-label" style={{ marginTop: 14 }}>Invoice connection: searched in the Zoho mirror</div>
      <div style={{ display: "flex", gap: 8 }}>
        <input className="input" style={{ flex: 1 }} placeholder="Invoice no / customer / GEMC…" value={q}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
        <button className="btn ghost small" onClick={search}>Search</button>
        {inv && <button className="btn ghost small" onClick={() => { setInv(null); setQ(""); }}>Unlink</button>}
      </div>

      {sugg && sugg.length > 0 && !inv && (
        <div style={{ border: "1px dashed #99cfc9", background: "#f0faf8", borderRadius: 10, padding: "8px 12px", marginTop: 8, fontSize: 12.5 }}>
          🎯 <b>Auto-suggest:</b>
          {sugg.map((m) => (
            <div key={m.invoice_number} style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 0" }}>
              <button className="btn small" style={{ background: "#0d9488" }} onClick={() => pick(m)}>{m.invoice_number}</button>
              <span>{m.customer_name} · {rup(m.total)}{num(m.balance) > 0 ? ` · bal ${rup(m.balance)}` : ""}</span>
              <span className="cb-ref">{m.reason}</span>
            </div>
          ))}
        </div>
      )}
      {hits.length > 0 && (
        <div style={{ border: "1px solid var(--line)", borderRadius: 10, marginTop: 8 }}>
          {hits.map((m) => (
            <div key={m.invoice_number} onClick={() => pick(m)} style={{ display: "flex", gap: 10, padding: "7px 12px", cursor: "pointer", borderBottom: "1px solid #f0f4f5", fontSize: 12.8 }}>
              <b>{m.invoice_number}</b><span style={{ flex: 1 }}>{m.customer_name}</span>
              <span>{rup(m.total)}</span><span className="cb-ref">bal {rup(m.balance)}</span>
            </div>
          ))}
        </div>
      )}
      {inv && (
        <div style={{ border: "1.5px solid #4f46e5", background: "#eef2ff", borderRadius: 12, padding: "10px 14px", marginTop: 8, fontSize: 13 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}><b>{inv.invoice_number} · {inv.customer_name || "-"}</b>
            {inv.balance != null && <span className="pill warn" style={{ fontSize: 10.5 }}>Zoho bal {rup(inv.balance)}</span>}</div>
          <div style={{ display: "flex", gap: 18, marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
            <span>Basic <b>{rup(inv.sub_total)}</b></span><span>GST <b>{rup(inv.tax_total)}</b></span><span>Total <b>{rup(inv.total)}</b></span>
          </div>
          {(inv.contract_no || inv.vehicle_no) && <div className="cb-ref" style={{ marginTop: 3 }}>{[inv.contract_no, inv.vehicle_no].filter(Boolean).join(" · ")}</div>}
        </div>
      )}

      {isCR && (
        <>
          <div className="ob-label" style={{ marginTop: 14 }}>Deductions: why {rup(invTotal || null)} became {rup(txn.amount)}</div>
          {num(txn.imported_tds) > 0 && dedSum === 0 && (
            <div className="ds-note warn" style={{ marginBottom: 6 }}>
              Excel carried approx TDS <b>{rup(txn.imported_tds)}</b> (unsplit).&nbsp;
              <a style={{ cursor: "pointer", fontWeight: 700 }} onClick={() => { const half = Math.round(num(txn.imported_tds) / 2 * 100) / 100; setDed((d) => ({ ...d, ded_itds: half, ded_gst_tds: Math.round((num(txn.imported_tds) - half) * 100) / 100 })); }}>split 50/50</a> ·&nbsp;
              <a style={{ cursor: "pointer", fontWeight: 700 }} onClick={() => setDed((d) => ({ ...d, ded_itds: num(txn.imported_tds) }))}>all ITDS</a>
            </div>
          )}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "4px 0 8px" }}>
            <button className="btn ghost small" disabled={!basic} onClick={() => setDed((d) => ({ ...d, ded_itds: pct2 }))}>+ ITDS 2% = {inr(pct2)}</button>
            <button className="btn ghost small" disabled={!basic} onClick={() => setDed((d) => ({ ...d, ded_gst_tds: pct2 }))}>+ GST-TDS 2% = {inr(pct2)}</button>
            <button className="btn ghost small" disabled={!basic} onClick={() => setDed((d) => ({ ...d, ded_itds: pct2, ded_gst_tds: pct2 }))}>⚡ both (govt default)</button>
            {gap != null && Math.abs(gap) >= 0.5 && <button className="btn ghost small" onClick={() => setDed((d) => ({ ...d, ded_other: Math.round((num(d.ded_other) + gap) * 100) / 100 }))}>put gap in Other</button>}
          </div>
          <div className="form-grid">
            {DED_KEYS.map(([k, label]) => (
              <div key={k}><label className="field">{label}</label>
                <input className="input" inputMode="decimal" value={ded[k]} placeholder="0"
                  onChange={(e) => setDed((d) => ({ ...d, [k]: e.target.value.replace(/[^0-9.]/g, "") }))} /></div>
            ))}
          </div>
          {tie(gap)}
        </>
      )}

      {!isCR && (
        <>
          <div className="ob-label" style={{ marginTop: 14 }}>Reconcile to vendor payment</div>
          {vpid ? (
            <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 10, background: "#dcf5ec", border: "1px solid #9bdac9", marginBottom: 10 }}>
              <span style={{ fontSize: 13 }}>✓ Matched to vendor payment <b>#{vpid}</b>{vendor ? ` · ${vendor}` : ""}{utr ? ` · ${utr}` : ""}: that payment is the source of truth for the 194C</span>
              <button className="btn ghost small" style={{ marginLeft: "auto" }} onClick={() => setVpid(null)}>Unmatch</button>
            </div>
          ) : (
            <div style={{ marginBottom: 10 }}>
              <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                <input className="input" placeholder="Search vendor / UTR / bill / invoice" value={vpQ}
                  onChange={(e) => setVpQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && vpSearch(vpQ)} />
                <button className="btn ghost small" onClick={() => vpSearch(vpQ)} disabled={vpBusy}>{vpBusy ? "…" : "Search"}</button>
              </div>
              {vpHits.length ? (
                <div className="table-wrap" style={{ maxHeight: 168, overflow: "auto" }}>
                  <table><tbody>
                    {vpHits.map((h) => (
                      <tr key={h.id}>
                        <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>{dmy(h.pay_date)}{h.pay_time ? ` ${h.pay_time}` : ""}</td>
                        <td style={{ fontSize: 12.5 }}>{h.vendor || "-"}<div className="cb-ref">{[h.invoice_no || h.bill_no, h.reference].filter(Boolean).join(" · ")}</div></td>
                        <td style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{rup(h.amount)}{h.tds_amount ? <div className="cb-ref">TDS {rup(h.tds_amount)}</div> : null}</td>
                        <td><button className="btn small" onClick={() => linkVp(h)}>Link</button></td>
                      </tr>
                    ))}
                  </tbody></table>
                </div>
              ) : <div className="cb-ref">No operational payment matches this amount: record it in Vendor Reconciliation, or fill the fields below for a legacy bank row.</div>}
            </div>
          )}

          <div className="ob-label">Vendor payout{vpid ? <span className="cb-ref"> · legacy fields (matched payment is authoritative)</span> : null}</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8, opacity: vpid ? 0.5 : 1 }}>
            {[["contractor", "Contractor · 194C"], ["salary", "Salary · 192"], ["none", "No TDS"]].map(([v, label]) => (
              <button key={v} className={`btn small ${payNature === v ? "primary" : "ghost"}`}
                onClick={() => { setPayNature(v); if (v !== "contractor") setTdsPay(""); }}>{label}</button>
            ))}
            <span className="cb-ref" style={{ alignSelf: "center" }}>
              {payNature === "salary" ? "Sec 192: no 194C withheld" : payNature === "none" ? "Below threshold / reimbursement" : "1-2% withheld → 194C register"}
            </span>
          </div>
          <div className="form-grid">
            <div><label className="field">Vendor / driver</label>
              <input className="input" list="sb-vendors" value={vendor} onChange={(e) => setVendor(e.target.value)} />
              <datalist id="sb-vendors">{vendors.map((v) => <option key={v} value={v} />)}</datalist></div>
            <div><label className="field">Agreed amount (this bill)</label>
              <input className="input" inputMode="decimal" value={agreed} onChange={(e) => setAgreed(e.target.value.replace(/[^0-9.]/g, ""))} /></div>
            <div><label className="field">UTR / payment ref</label>
              <input className="input" value={utr} placeholder={txn.txn_id} onChange={(e) => setUtr(e.target.value)} /></div>
            <div><label className="field">TDS withheld <span className="cb-ref">(194C payable register)</span></label>
              <input className="input" inputMode="decimal" value={tdsPay} disabled={payNature === "salary" || payNature === "none"}
                onChange={(e) => setTdsPay(e.target.value.replace(/[^0-9.]/g, ""))} /></div>
          </div>
          {payNature !== "salary" && payNature !== "none" && (
            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
              {[1, 2].map((p) => (
                <button key={p} className="btn ghost small" disabled={agreed === ""}
                  onClick={() => { setPayNature("contractor"); setTdsPay(String(Math.round(num(agreed) * p) / 100)); }}>TDS {p}% = {agreed === "" ? "-" : inr(Math.round(num(agreed) * p) / 100)}</button>
              ))}
            </div>
          )}
          {tie(vGap)}
        </>
      )}

      <div className="ob-label" style={{ marginTop: 12 }}>Note</div>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="cess ₹486 · water charges · short-payment chased…" />
      {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

/* ───────────────────────── green sheet ───────────────────────── */
function GreenSheet({ filters }) {
  const { data, loading } = useAsync(() => api(`/finance/sb/green?${qs(filters)}`), [JSON.stringify(filters)]);
  if (loading) return <div className="empty">Building the green sheet…</div>;
  const groups = data?.groups || [];
  const T = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
  let tot = { invoice_total: 0, tds_ded: 0, received: 0, agreed: 0, vendor_paid: 0, vendor_tds: 0 };
  groups.forEach((g) => g.rows.forEach((r) => { for (const k of Object.keys(tot)) tot[k] += num(r[k]); }));
  return (
    <table className="table">
      <thead><tr><th>Invoice No</th><th>Date</th><th style={T}>Invoice Amt</th><th style={T}>TDS Ded.</th><th style={T}>Payment Rec</th>
        <th>Rec. Date</th><th>Vendor / Driver</th><th style={T}>Agreed</th><th style={T}>Paid</th><th style={T}>TDS Pay</th><th style={T}>Margin</th><th>Status</th></tr></thead>
      <tbody>
        {groups.map((g) => (
          <React.Fragment key={g.key}>
            <tr><td colSpan={12} style={{ background: "#134e4a", color: "#d7f5f0", fontWeight: 700, fontSize: 12 }}>
              {g.customer_name}{g.contract_no ? ` · ${g.contract_no}` : ""}</td></tr>
            {g.rows.map((r) => (
              <tr key={r.invoice_no}>
                <td style={{ fontFamily: "monospace", fontSize: 12 }}>{r.invoice_no}</td>
                <td style={{ whiteSpace: "nowrap" }}>{dmy(r.invoice_date)}</td>
                <td style={T}>{rup(r.invoice_total)}</td><td style={T}>{rup(r.tds_ded)}</td>
                <td style={{ ...T, color: "#0b8f80", fontWeight: 700 }}>{rup(r.received)}</td>
                <td style={{ whiteSpace: "nowrap" }}>{dmy(r.rec_date)}</td>
                <td style={{ fontSize: 12.5 }}>{r.vendors.join(", ") || "-"}{r.vehicle_no ? <div className="cb-ref">{r.vehicle_no}</div> : null}</td>
                <td style={T}>{r.agreed ? rup(r.agreed) : "-"}</td><td style={T}>{rup(r.vendor_paid)}</td><td style={T}>{rup(r.vendor_tds)}</td>
                <td style={{ ...T, color: r.margin > 0 ? "#0b8f80" : "#b42318", fontWeight: 700 }}>{r.margin != null ? rup(r.margin) : "-"}</td>
                <td><span className={`pill ${r.state === "settled" ? "ok" : "warn"}`} style={{ fontSize: 10.5 }}>{r.state}</span></td>
              </tr>
            ))}
          </React.Fragment>
        ))}
        {groups.length > 0 && (
          <tr style={{ fontWeight: 800, background: "#f6fbfa" }}>
            <td colSpan={2}>TOTAL ({groups.reduce((n, g) => n + g.rows.length, 0)} invoices)</td>
            <td style={T}>{rup(tot.invoice_total)}</td><td style={T}>{rup(tot.tds_ded)}</td><td style={T}>{rup(tot.received)}</td>
            <td></td><td></td><td style={T}>{rup(tot.agreed)}</td><td style={T}>{rup(tot.vendor_paid)}</td><td style={T}>{rup(tot.vendor_tds)}</td><td></td><td></td>
          </tr>
        )}
        {!groups.length && <tr><td colSpan={12} className="empty" style={{ padding: 18 }}>No linked invoices in this filter yet: connect credits in the Bank Book tab.</td></tr>}
      </tbody>
    </table>
  );
}

/* ───────────────────────── TDS register ───────────────────────── */
function TdsRegister({ filters }) {
  const { data, loading } = useAsync(() => api(`/finance/sb/tds?${qs(filters)}`), [JSON.stringify(filters)]);
  if (loading) return <div className="empty">Working out the registers…</div>;
  const T = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
  const months = data?.months || [];
  return (
    <table className="table">
      <thead><tr><th>Month</th><th style={T}>ITDS on us (26AS)</th><th style={T}>GST-TDS on us (GSTR-7)</th>
        <th style={T}>Approx TDS (unsplit)</th><th style={T}>Penalty/SD/Cess/Other</th><th style={T}>TDS payable on vendors</th></tr></thead>
      <tbody>
        {months.map((m) => (
          <tr key={m.month}>
            <td>{new Date(m.month + "-01").toLocaleDateString("en-GB", { month: "short", year: "numeric" })}</td>
            <td style={T}>{rup(m.itds_on_us)}</td><td style={T}>{rup(m.gst_tds_on_us)}</td>
            <td style={{ ...T, color: m.imported_unsplit ? "#b45309" : undefined }}>{rup(m.imported_unsplit)}</td>
            <td style={T}>{rup(m.other_ded)}</td>
            <td style={{ ...T, color: "#b42318" }}>{rup(m.tds_payable)}</td>
          </tr>
        ))}
        {!months.length && <tr><td colSpan={6} className="empty" style={{ padding: 18 }}>Nothing in this filter.</td></tr>}
      </tbody>
    </table>
  );
}

/* ─────────────────── one-invoice money map (1 invoice = N vendor parts) ─────────────────── */
function InvoiceMap({ invoiceNo, onClose }) {
  const { data, loading, error } = useAsync(() => api(`/finance/sb/invoice/${encodeURIComponent(invoiceNo)}`), [invoiceNo]);
  const T = { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
  const natureLabel = { contractor: "194C", salary: "192", none: "-" };

  return (
    <Modal wide onClose={onClose}
      title={<span className="mh"><span className="mh-ic" style={{ background: "#eef2ff", color: "#4f46e5" }}>₹</span>
        Invoice money map<small>{invoiceNo}{data?.customer ? ` · ${data.customer}` : ""}</small></span>}>
      {loading && <div className="empty">Loading…</div>}
      {error && <div className="error-note">{error}</div>}
      {data && (
        <>
          {/* money-in side */}
          <div className="ob-label">Money in: from client</div>
          <div className="stat-row" style={{ marginBottom: 10 }}>
            <div className="stat"><div className="k">Invoice total</div><div className="v">{rup(data.invoice_total)}</div></div>
            <div className="stat accent"><div className="k">Received</div><div className="v">{rup(data.received)}</div></div>
            <div className="stat"><div className="k">ITDS 194C</div><div className="v">{rup(data.itds)}</div></div>
            <div className="stat"><div className="k">GST-TDS Sec 51</div><div className="v">{rup(data.gst_tds)}</div></div>
          </div>
          {!!data.receipts.length && (
            <div className="table-wrap" style={{ marginBottom: 14 }}>
              <table><thead><tr><th>Receipt date</th><th>UTR</th><th style={T}>Amount</th><th style={T}>ITDS</th><th style={T}>GST-TDS</th><th style={T}>Other</th></tr></thead>
                <tbody>{data.receipts.map((r) => (
                  <tr key={r.id}><td>{dmy(r.date)}</td><td className="cb-ref">{r.utr || "-"}</td>
                    <td style={{ ...T, color: "#0b8f80", fontWeight: 700 }}>{rup(r.amount)}</td>
                    <td style={T}>{rup(r.itds)}</td><td style={T}>{rup(r.gst_tds)}</td><td style={T}>{rup(r.other)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}

          {/* money-out side: the vendor parts */}
          <div className="ob-label">Money out: vendor / driver payouts · <b>{data.part_count}</b> part{data.part_count === 1 ? "" : "s"}</div>
          <div className="table-wrap">
            <table><thead><tr><th>#</th><th>Paid on</th><th>UTR / ref</th><th>Vendor / driver</th><th>Nature</th><th style={T}>Amount</th><th style={T}>TDS</th></tr></thead>
              <tbody>
                {data.parts.map((p, i) => (
                  <tr key={p.id}>
                    <td className="cb-ref">{i + 1}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{dmy(p.date)}</td>
                    <td className="cb-ref" style={{ fontFamily: "monospace" }}>{p.utr || "-"}</td>
                    <td style={{ fontSize: 12.5 }}>{p.vendor}{p.vehicle_no ? <div className="cb-ref">{p.vehicle_no}</div> : null}</td>
                    <td><span className="pill" style={{ fontSize: 10 }}>{p.pay_nature ? `${p.pay_nature} · ${natureLabel[p.pay_nature] || ""}` : "-"}</span></td>
                    <td style={{ ...T, color: "#b42318", fontWeight: 700 }}>{rup(p.amount)}</td>
                    <td style={T}>{p.tds_payable ? rup(p.tds_payable) : "-"}</td>
                  </tr>
                ))}
                {!data.parts.length && <tr><td colSpan={7} className="empty" style={{ padding: 16 }}>No vendor payouts linked to this invoice yet.</td></tr>}
              </tbody>
              <tfoot>
                <tr style={{ fontWeight: 800, background: "#f6fbfa" }}>
                  <td colSpan={5}>Total paid to vendors</td>
                  <td style={T}>{rup(data.vendor_paid)}</td>
                  <td style={T}>{rup(data.vendor_tds)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* tie-out */}
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 12, alignItems: "center" }}>
            <div className="stat" style={{ minWidth: 160 }}><div className="k">Margin retained</div>
              <div className="v" style={{ color: data.margin_retained >= 0 ? "#0b8f80" : "#b42318" }}>{rup(data.margin_retained)}</div></div>
            <div style={{ borderRadius: 10, padding: "10px 14px", display: "flex", gap: 14, alignItems: "center", fontSize: 13,
              background: data.tie_out ? "#dcf5ec" : "#fde5e5", border: `1px solid ${data.tie_out ? "#9bdac9" : "#f1b3ad"}` }}>
              <span>RECEIPT TIE-OUT</span>
              <b style={{ fontSize: 17, color: data.tie_out ? "#0b8f80" : "#b42318" }}>
                {data.tie_out ? "₹0 ✓" : `${data.receipt_gap > 0 ? "+" : ""}${inr(data.receipt_gap)}`}</b>
              <span className="cb-ref">{data.tie_out ? "invoice = received + deductions" : "add / adjust deductions on the CR row until zero"}</span>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}
