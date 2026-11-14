import React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovCard, GovTable, inr } from "./govui.jsx";

/**
 * QA-2026-11b: this page IS the archive now.
 *
 * It was titled "Payment sheet (archive)" but showed a live table (billed,
 * received and balance by department), which made the archive look like a
 * second set of books. The live table moved to Reports > By department. What is
 * shown here is the old imported payment sheet itself, contract by contract,
 * read only, with a link to the contract where the live money is.
 */
export default function GovRecon() {
  const nav = useNavigate();
  const { loading, data, error } = useAsync(() => api("/gov/recon"), []);
  if (loading) return <div className="empty">Loading the old payment sheet…</div>;
  if (error) return <div className="error-note">{error}</div>;
  const rows = data.archive || [];

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Archive › Old payment sheet"
        title="Old payment sheet (archive, read only)"
        hint="a frozen copy of the accountant's payment sheet as it was imported. It is kept for looking things up. It is not used in any total on any other screen."
        sub="Live money is on each contract under Cycles & money, and in Reports"
        actions={<button className="btn ghost" onClick={() => nav("/gov/reports")}>Open Reports (live figures)</button>}
      />
      <div className="gnote gnote--warn" style={{ margin: "0 0 14px" }}>
        Do not add these figures to the ones in Reports: they are the same money, copied once into Cycles &amp; money when
        the sheet was imported. Record every new invoice, receipt and payout on the contract, not here.
      </div>
      <GovKpis items={data.archiveKpis || []} />
      <GovCard title="The old sheet, contract by contract" sub="Click a row to open the contract · its own sheet lines are at the bottom of the contract page">
        <GovTable
          cols={["Contract", "Department", { label: "Sheet lines", num: true }, { label: "Invoiced", num: true }, { label: "Received", num: true }, { label: "Paid out", num: true }, "Note"]}
          rows={rows.map((r) => ({
            __row: r.contract_id,
            cells: [
              <span className="mono">{r.gemc_no}</span>,
              r.department,
              r.lines,
              inr(r.invoiced),
              inr(r.received),
              inr(r.paid),
              <>
                {r.tabs > 1 && <span className="gwarn">in {r.tabs} tabs of the sheet: figures may be counted twice</span>}
                {r.tabs > 1 && r.typed_here > 0 && " · "}
                {r.typed_here > 0 && <span className="gmuted">{r.typed_here} line(s) typed in later</span>}
                {r.tabs <= 1 && !r.typed_here && <span className="gmuted">-</span>}
              </>,
            ],
          }))}
          onRow={(id) => id && nav(`/gov/contracts/${id}`)}
          empty="No payment sheet was imported for this company."
        />
      </GovCard>
    </div>
  );
}
