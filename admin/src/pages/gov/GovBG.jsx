import React from "react";
import { useNavigate } from "react-router-dom";
import { api, openDoc } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovCard, GovTable, Pill, inr, dmy } from "./govui.jsx";

export default function GovBG() {
  const nav = useNavigate();
  const { loading, data, error } = useAsync(() => api("/gov/bg"), []);
  if (loading) return <div className="empty">Loading security register…</div>;
  if (error) return <div className="error-note">{error}</div>;

  const live = data.bgs.filter((b) => b.computedStatus !== "Released");

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Bank Guarantee / FD"
        title="Bank Guarantee / FD"
        hint="every bank guarantee and fixed deposit locked up as contract security, nearest expiry first. Lodge or edit one from its contract; this list is for watching dates."
        sub="Performance security per contract: nearest expiry first, so nothing lapses unnoticed"
      />
      <div className="gconsumer">
        Security is <b>lodged from the contract it secures</b>: open a contract in Contract
        Management and use “Lodge BG / FDR”. This register is the consolidated view: it tracks
        expiry, the claim window, and the money locked up. The copy stays in the contract's
        document pack and opens from here.
      </div>
      <GovKpis items={data.kpis} />

      <GovCard
        title="Bank Guarantee / FD register"
        sub={`${live.length} live · ${data.bgs.length - live.length} released: expiring soonest at the top`}
      >
        <GovTable
          cols={["BG / FD no.", "Bank · branch", "Contract", "For", { label: "Amount", num: true }, { label: "Interest", num: true }, "Issued", "Expiry", "Copy", "Status"]}
          rows={data.bgs.map((b) => ({
            __row: b.contract_id,
            cells: [
              <>
                <span className="mono">{b.bg_no || b.fdr_no}</span>
                <div className="gmuted">{b.bg_type}{b.bg_no && b.fdr_no ? ` · FDR ${b.fdr_no}` : ""}</div>
              </>,
              <>{b.bank || "-"}<div className="gmuted">{b.branch || ""}</div></>,
              <>
                <span className="mono">{b.contract}</span>
                <div className="gmuted">{b.department}</div>
              </>,
              b.bg_for || <span className="gmuted">-</span>,
              <>{inr(b.amount)}{Number(b.pct_of_contract) > 0
                  ? <div className="gmuted">{b.pct_of_contract}% of contract</div>
                  : <div className="gmuted">contract value not set</div>}</>,
              b.interest_rate
                ? <>{b.interest_rate}%<div className="gmuted">{inr((Number(b.amount) || 0) * Number(b.interest_rate) / 100)}/yr</div></>
                : <span className="gmuted">-</span>,
              dmy(b.issued_date),
              b.released_on
                ? <span className="gmuted">released {dmy(b.released_on)}</span>
                : <>
                    {dmy(b.expiry_date)}
                    {b.expiryDays != null && b.expiryDays <= 90 && (
                      <div className={b.expiryDays < 0 ? "gbad" : "gwarn"}>{b.expiryDays < 0 ? "expired" : `${b.expiryDays}d left`}</div>
                    )}
                    {b.claim_last_date && <div className="gmuted">claim to {dmy(b.claim_last_date)}</div>}
                  </>,
              b.copy
                ? <button className="glink" onClick={(e) => { e.stopPropagation(); openDoc(b.copy.id); }}>open ↗</button>
                : <span className="gmuted">not attached</span>,
              <Pill>{b.computedStatus}</Pill>,
            ],
          }))}
          onRow={(cid) => cid && nav(`/gov/contracts/${cid}`)}
          empty="No security lodged yet: open a contract and lodge its BG or FDR so its expiry is tracked."
        />
      </GovCard>
    </div>
  );
}
