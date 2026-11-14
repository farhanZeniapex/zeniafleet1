import React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovCard, GovTable, Pill, inrShort, Meter } from "./govui.jsx";

export default function GovDashboard() {
  const nav = useNavigate();
  const { loading, data, error } = useAsync(() => api("/gov/overview"), []);
  if (loading) return <div className="empty">Loading Government Contracts…</div>;
  if (error) return <div className="error-note">{error}</div>;

  const { kpis, alerts, byStatus, bars, billed, received, moneyFlow = [], pendingInvoices = [], zohoPending = null } = data;
  const maxBar = Math.max(1, ...bars.items.map((b) => b.v));
  const maxFlow = Math.max(1, ...moneyFlow.map((m) => Math.max(m.received, m.invested)));

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Overview"
        title="Government Contracts"
        hint="the day's picture across all government contracts. Every money figure here is read from the invoices and payouts recorded on the contracts (Cycles & money). Nothing is typed on this screen."
        sub={`GeM tender-to-payment · ${inrShort(billed)} billed · ${inrShort(received)} received`}
      />

      <GovKpis items={kpis} />

      <div className="ggrid-2">
        <GovCard title="Needs attention" sub={`${alerts.length} alert(s): each derived from a live row · scrolls`}>
          <div className="galerts" style={{ maxHeight: 260, overflowY: "auto" }}>
            {alerts.map((a, i) => (
              <button key={i} className={`galert galert--${a.tone}`} onClick={() => nav(a.to)}>
                <span className="galert__dot" />
                <span>{a.text}</span>
                <span className="galert__go">→</span>
              </button>
            ))}
            {!alerts.length && <div className="empty">Nothing needs attention.</div>}
          </div>
        </GovCard>

        <GovCard title="Money flow: received vs paid to vendors" sub="Last 12 months, from the receipts and payouts recorded on the contracts · dark = received from departments, grey = paid to vendors">
          <div style={{ padding: "6px 18px 16px" }}>
            <svg viewBox={`0 0 ${moneyFlow.length * 56} 190`} style={{ width: "100%", height: "auto" }} role="img"
              aria-label="Monthly received versus invested amounts">
              {moneyFlow.map((m, i) => {
                const x = i * 56;
                const rh = Math.round((m.received / maxFlow) * 130);
                const ih = Math.round((m.invested / maxFlow) * 130);
                return (
                  <g key={m.month} transform={`translate(${x} 0)`}>
                    <rect x="8" y={150 - rh} width="17" height={rh} rx="4" fill="var(--text-1)">
                      <title>{`${m.label}: received ${inrShort(m.received)}`}</title>
                    </rect>
                    <rect x="29" y={150 - ih} width="17" height={ih} rx="4" fill="var(--line-strong)">
                      <title>{`${m.label}: paid to vendors ${inrShort(m.invested)}`}</title>
                    </rect>
                    <text x="27" y="168" textAnchor="middle" style={{ font: "700 10px sans-serif", fill: "var(--text-3)" }}>{m.label}</text>
                    {(m.received > 0) && rh > 18 && (
                      <text x="16.5" y={146 - rh} textAnchor="middle" style={{ font: "700 8px sans-serif", fill: "var(--text-1)" }}>{inrShort(m.received)}</text>
                    )}
                  </g>
                );
              })}
              <line x1="0" y1="150" x2={moneyFlow.length * 56} y2="150" stroke="var(--line)" strokeWidth="1.5" />
            </svg>
          </div>
        </GovCard>
      </div>

      <div className="ggrid-2">
        {/* QA-2026-11b: this list is the Zoho mirror, labelled as such. The live receivable is the
            Outstanding tile above; the Zoho figure is shown here, with its list, not as a second tile. */}
        <GovCard title="Unpaid in the Zoho book (mirror, for cross-checking)" sub={`${zohoPending ? `${inrShort(zohoPending.total)} on ${zohoPending.count} invoices in Zoho · ` : ""}the live figure is Outstanding above · oldest first · tap a row to open the Zoho mirror`}>
          <GovTable
            cols={["Invoice", "Department", "Age", { label: "Pending", num: true }]}
            rows={pendingInvoices.map((z) => ({
              cells: [
                <><span className="mono">{z.invoice_number}</span><div className="gmuted mono">{z.contract_no || ""}</div></>,
                <b>{(z.customer_name || "-").slice(0, 34)}</b>,
                z.daysOld != null ? <span className={z.daysOld > 60 ? "gwarn" : ""}>{z.daysOld}d</span> : "-",
                <b>{inrShort(z.balance)}</b>,
              ],
            }))}
            onRow={() => nav("/gov/customers")}
            empty="Nothing unpaid in the Zoho book."
          />
        </GovCard>
      </div>

      <div className="ggrid-2">
        <GovCard title={bars.title} sub="What the running contracts bill per month at their agreed rate (an estimate, not invoices)">
          <div className="gbars">
            {bars.items.map((b) => (
              <div key={b.name} className="gbar">
                <div className="gbar__top"><span>{b.name}</span><b>{inrShort(b.v)}</b></div>
                <Meter pct={(b.v / maxBar) * 100} />
              </div>
            ))}
          </div>
        </GovCard>

        <GovCard title="Bill submission by status" sub="Paperwork tracking of every bill pack · the money is in Outstanding above">
          <GovTable
            cols={["Status", { label: "Bills", num: true }, { label: "Value", num: true }]}
            rows={byStatus.map((r) => ({ cells: [<Pill>{r.status}</Pill>, r.count, inrShort(r.value)] }))}
            onRow={() => nav("/gov/billing")}
            empty="No bills raised yet."
          />
        </GovCard>
      </div>
    </div>
  );
}
