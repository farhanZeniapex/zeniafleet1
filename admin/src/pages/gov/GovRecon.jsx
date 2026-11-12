import React from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovCard, GovTable, Pill, inrShort, Meter } from "./govui.jsx";

export default function GovRecon() {
  const { loading, data, error } = useAsync(() => api("/gov/recon"), []);
  if (loading) return <div className="empty">Loading reconciliation…</div>;
  if (error) return <div className="error-note">{error}</div>;

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Payment sheet (archive)"
        title="Payment sheet (archive)"
        sub="The imported payment sheet, kept for reference: the live money per contract now lives in Cycles & money on each contract, and in Reports"
      />
      <div className="gnote gnote--warn" style={{ margin: "0 0 14px" }}>
        This is the original imported sheet. It has been consolidated into the per-contract money spine (Cycles → Invoice → Payouts). Record new money on the contract's Cycles &amp; money panel, not here.
      </div>
      <GovKpis items={data.kpis} />
      <GovCard title="Reconciliation by department" sub="Ageing is measured from the oldest unpaid bill period">
        <GovTable
          cols={["Department", { label: "Billed", num: true }, { label: "Received", num: true }, { label: "Balance", num: true }, "Collected", "Bills", "Ageing", "Status"]}
          rows={data.recon.map((r) => ({
            cells: [
              <b>{r.department}</b>,
              inrShort(r.billed),
              inrShort(r.received),
              <span className={r.balance > 0 ? "gwarn" : "gok"}>{inrShort(r.balance)}</span>,
              <div style={{ minWidth: 110 }}>
                <div className="gmuted">{r.collectedPct}%</div>
                <Meter pct={r.collectedPct} />
              </div>,
              `${r.bills} bills · ${r.contracts} contract${r.contracts === 1 ? "" : "s"}`,
              r.ageing,
              <Pill>{r.status}</Pill>,
            ],
          }))}
          empty="Nothing to reconcile."
        />
      </GovCard>
    </div>
  );
}
