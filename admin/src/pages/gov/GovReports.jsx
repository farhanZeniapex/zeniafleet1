import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovHead, GovCard, GovTable, Tabs, inr } from "./govui.jsx";

const TABS = [
  { key: "collections", label: "Collections", dated: true },
  { key: "payouts", label: "Payouts", dated: true },
  { key: "pnl", label: "Contract P&L", dated: false },
  { key: "exposure", label: "Investment exposure", dated: false },
  // QA-2026-11b: the by-department balances, moved here from the page that is now the archive
  { key: "departments", label: "By department", dated: false },
];
const isMoney = (h) => /gross|tds|net|received|pending|amount|paid out|margin|billed|invested|outstanding/i.test(h || "") && !/%|days/i.test(h || "");

export default function GovReports() {
  const [tab, setTab] = useState("collections");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const meta = TABS.find((t) => t.key === tab);
  const qs = meta.dated ? `?from=${from}&to=${to}` : "";
  const { loading, data, error } = useAsync(() => api(`/gov/reports/${tab}${qs}`), [tab, meta.dated ? from : "", meta.dated ? to : ""]);
  const headers = data?.headers || [];
  const rows = data?.rows || [];
  const totals = data?.totals || {};

  const exportCsv = () => {
    const esc = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const csv = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `gov-${tab}${from || to ? `-${from || "start"}_${to || "now"}` : ""}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(a.href);
  };

  // Build the table on the shared GovTable so Reports reads like every other
  // Government screen: money columns right aligned and tabular, blanks shown as
  // a muted dash, totals in the system's neutral ink rather than loose hex.
  const cols = headers.map((h) => ({ label: h, num: isMoney(h) }));
  const tableRows = rows.map((r) => ({
    cells: r.map((cell, ci) => {
      if (isMoney(headers[ci]) && typeof cell === "number") return <span className="mono">{inr(cell)}</span>;
      if (cell === "" || cell == null) return <span className="gmuted">-</span>;
      return String(cell);
    }),
  }));

  return (
    <div className="gov">
      <GovHead crumb="Government Contracts › Reports" title="Reports"
        hint="the totals across all contracts, read only. Every figure is added up from the invoices, receipts and payouts recorded on the contracts, so it always matches the contract pages and the dashboard."
        sub="collections · payouts · contract P&L · investment exposure · by department" />

      <Tabs items={TABS.map((t) => ({ label: t.label }))} value={meta.label} onPick={(label) => setTab(TABS.find((t) => t.label === label).key)} />

      <GovCard
        title={meta.label}
        sub="read-only · export to CSV any time"
        right={
          <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
            <Totals tab={tab} t={totals} />
            <button className="btn small" onClick={exportCsv} disabled={!rows.length}>{"↓ Export CSV"}</button>
          </div>
        }
      >
        {meta.dated && (
          <div style={{ display: "flex", gap: 14, alignItems: "flex-end", flexWrap: "wrap", padding: "2px 18px 14px", borderBottom: "1px solid var(--rule)" }}>
            <label style={{ fontSize: 12 }}><div className="gmuted" style={{ marginBottom: 3 }}>From</div><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label style={{ fontSize: 12 }}><div className="gmuted" style={{ marginBottom: 3 }}>To</div><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            {(from || to) && <button className="btn ghost small" onClick={() => { setFrom(""); setTo(""); }}>Clear</button>}
          </div>
        )}

        {error && <div className="error-note" style={{ margin: "12px 18px" }}>{error}</div>}
        <GovTable cols={cols} rows={tableRows} empty={loading ? "Loading…" : "No rows for this filter."} />
      </GovCard>
    </div>
  );
}

function Totals({ tab, t }) {
  const Chip = ({ label, v }) => (
    <span style={{ fontSize: 12.5 }}><span className="gmuted">{label} </span><b style={{ fontVariantNumeric: "tabular-nums" }}>{v}</b></span>
  );
  if (tab === "collections") return <><Chip label="Gross" v={inr(t.gross)} /><Chip label="Received" v={inr(t.received)} /><Chip label="Pending" v={inr(t.pending)} /></>;
  if (tab === "payouts") return <><Chip label="Paid" v={inr(t.amount)} /><Chip label="TDS" v={inr(t.tds)} /><Chip label="Rows" v={t.count || 0} /></>;
  if (tab === "pnl") return <><Chip label="Billed" v={inr(t.billed)} /><Chip label="Received" v={inr(t.received)} /><Chip label="Margin" v={inr(t.margin)} /></>;
  if (tab === "exposure") return <Chip label="Invested, not collected" v={inr(t.invested)} />;
  if (tab === "departments") return <><Chip label="Billed" v={inr(t.billed)} /><Chip label="Received" v={inr(t.received)} /><Chip label="Outstanding" v={inr(t.outstanding)} /></>;
  return null;
}
