import React, { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { rupees0, dmy, StatusPill, DOC_LABEL } from "./invUtil.jsx";
import "./invoices.css";

/**
 * Invoices: every invoice the company raises, corporate trips, government
 * contracts and hand-written ones, in one list with the money that matters on
 * top: what is outstanding, what is overdue, what came in this month.
 */
const TABS = [
  ["", "All"], ["draft", "Drafts"], ["open", "Unpaid"], ["overdue", "Overdue"], ["partially_paid", "Partly paid"], ["paid", "Paid"],
];
// QA-2026-11 P2: one tab per invoice register. Corporate and government read the
// invoice documents; rental, retail and "every register" read the unified
// register (GET /invoices?register=1), which also carries the government ledger
// lines raised before the invoice engine existed.
const SEGMENTS = [
  ["", "Invoices"], ["corporate", "Corporate"], ["government", "Government"], ["rental", "Rental"], ["retail", "Retail"], ["all", "Every register"],
];
const SEG_LABEL = { corporate: "Corporate", government: "Government", rental: "Rental", retail: "Retail" };

export default function InvoicesHome() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") || "";
  const segment = params.get("segment") || "";
  const [q, setQ] = useState(params.get("q") || "");
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (status) p.set("status", status);
    if (segment) p.set("segment", segment);
    if (["government", "rental", "retail", "all"].includes(segment)) p.set("register", "1");
    if (q.trim()) p.set("q", q.trim());
    return p.toString();
  }, [status, segment, q]);
  const { loading, data, error } = useAsync(() => api(`/invoices${qs ? `?${qs}` : ""}`), [qs]);
  const rows = data?.invoices || [];
  const s = data?.summary || {};
  const registerOnly = ["rental", "retail", "all"].includes(segment);
  // on the government tab the documents table already lists engine invoices;
  // the register adds only the older contract-ledger lines
  const reg = (data?.register || []).filter((r) => segment !== "government" || r.source !== "invoice");
  const rs = data?.register_summary || {};
  const set = (k, v) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Invoices</h1>
          <div className="sub">Corporate, government and one-off invoices in one place: raise, send, collect.</div>
        </div>
        <div className="inv-actions">
          <button className="btn ghost" onClick={() => nav("/corporate/invoicing")} title="Bill completed corporate trips">From completed trips</button>
          <button className="btn primary" onClick={() => nav(`/invoices/new${segment === "government" ? "?segment=government" : ""}`)}>+ New invoice</button>
        </div>
      </div>
      {error && <div className="error-note">{error}</div>}

      <div className="inv-toolbar" role="tablist" aria-label="Invoice register">
        <div className="tabs">
          {SEGMENTS.map(([k, l]) => <button key={k || "docs"} role="tab" aria-selected={segment === k} className={segment === k ? "active" : ""} onClick={() => set("segment", k)}>{l}</button>)}
        </div>
      </div>

      {registerOnly ? (
        <div className="inv-summary" aria-label="Register summary">
          <div><div className="k">Documents</div><div className="v">{reg.length}</div><div className="s">{segment === "all" ? "across every register" : `${SEG_LABEL[segment]} register`}</div></div>
          <div><div className="k">Billed</div><div className="v">{rupees0(rs.total)}</div><div className="s">excluding drafts and cancelled</div></div>
          <div><div className="k">Received</div><div className="v ok">{rupees0(rs.received)}</div><div className="s">recorded against these</div></div>
          <div><div className="k">Open</div><div className="v warn">{rupees0((Number(rs.total) || 0) - (Number(rs.received) || 0))}</div><div className="s">billed minus received</div></div>
        </div>
      ) : (
      <div className="inv-summary" aria-label="Money summary">
        <div><div className="k">Outstanding</div><div className="v warn">{rupees0(s.outstanding)}</div><div className="s">across unpaid invoices</div></div>
        <div><div className="k">Overdue</div><div className="v bad">{rupees0(s.overdue)}</div><div className="s">{s.overdue_count || 0} invoice{s.overdue_count === 1 ? "" : "s"} past due date</div></div>
        <div><div className="k">Collected this month</div><div className="v ok">{rupees0(s.collected_this_month)}</div><div className="s">money received</div></div>
        <div><div className="k">Invoiced</div><div className="v">{rupees0(s.invoiced)}</div><div className="s">{s.drafts ? `${s.drafts} draft${s.drafts === 1 ? "" : "s"} not issued yet` : "all issued"}</div></div>
      </div>
      )}

      <div className="inv-toolbar">
        <div className="tabs">
          {TABS.map(([k, l]) => <button key={k || "all"} className={status === k ? "active" : ""} onClick={() => set("status", k)}>{l}</button>)}
        </div>
        <span className="grow" />
        <input className="input" style={{ width: 260 }} placeholder="Search invoice no, client, contract…" value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Search invoices" />
      </div>

      {registerOnly ? null : loading && !rows.length ? <div className="empty">Loading…</div> : !rows.length ? (
        <div className="empty">No invoices in this view. <button className="btn small" style={{ marginLeft: 8 }} onClick={() => nav("/invoices/new")}>+ New invoice</button></div>
      ) : (
        <div className="table-wrap">
          <table className="inv-table">
            <thead>
              <tr><th>Invoice</th><th>Client</th><th>Period</th><th>Date</th><th>Due</th><th className="num">Total</th><th className="num">Balance</th><th>Status</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => nav(`/invoices/${r.id}`)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && nav(`/invoices/${r.id}`)}>
                  <td>
                    <div className="inv-no">{r.invoice_no || "Draft"}</div>
                    <div className="inv-sub">{DOC_LABEL[r.doc_type] || "Tax invoice"}{r.source === "trips" ? " · trips" : r.source === "gov_contract" ? " · contract" : ""}</div>
                  </td>
                  <td style={{ minWidth: 0 }}>
                    <div>{r.client_name}</div>
                    <div className="inv-sub">{r.segment === "government" ? "Government" : "Corporate"}{r.contract_ref ? ` · ${r.contract_ref}` : ""}</div>
                  </td>
                  <td>{r.period_label || "-"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{dmy(r.invoice_date)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{r.status === "draft" ? "-" : dmy(r.due_date)}</td>
                  <td className="num">{rupees0(r.total)}</td>
                  <td className="num">{["paid", "cancelled", "draft", "proforma"].includes(r.status) ? "-" : rupees0(r.balance)}</td>
                  <td><StatusPill status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {reg.length || registerOnly ? (
        <>
          {segment === "government" && reg.length ? <h3 style={{ margin: "22px 0 8px" }}>Contract ledger invoices (raised before the invoice workspace)</h3> : null}
          {loading && !reg.length ? <div className="empty">Loading…</div> : !reg.length ? (
            <div className="empty">No invoices in this register yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="inv-table">
                <thead>
                  <tr><th>Number</th><th>Client</th><th>Register</th><th>Date</th><th className="num">Taxable</th><th className="num">GST</th><th className="num">Total</th><th className="num">Received</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {reg.map((r) => (
                    <tr key={r.id} onClick={() => r.link && nav(r.link)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && r.link && nav(r.link)}>
                      <td><div className="inv-no">{r.number}</div>{r.contract ? <div className="inv-sub">{r.contract}</div> : null}</td>
                      <td style={{ minWidth: 0 }}>{r.client}</td>
                      <td>{SEG_LABEL[r.segment] || r.segment}</td>
                      <td style={{ whiteSpace: "nowrap" }}>{dmy(r.date)}</td>
                      <td className="num">{r.taxable == null ? "-" : rupees0(r.taxable)}</td>
                      <td className="num">{r.gst == null ? "-" : rupees0(r.gst)}</td>
                      <td className="num">{rupees0(r.total)}</td>
                      <td className="num">{rupees0(r.received)}</td>
                      <td><StatusPill status={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </>
  );
}
