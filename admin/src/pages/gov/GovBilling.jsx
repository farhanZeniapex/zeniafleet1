import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovCard, GovTable, Pill, inr, dmy } from "./govui.jsx";
import { DocPackModal } from "../../components/DocPack.jsx";

/**
 * The bill's life, exactly as the desk runs it:
 *   Created → Submitted → (Query raised → Solved) → Paid
 * Submission is gated by the supporting pack (the vendor's signed logbook,
 * PF challan, salary bank statement, GST invoice). Paid needs the UTR.
 * Cycles are 20-to-20 / 26-to-26: every bill carries its exact period
 * and a billing-month label.
 */
export default function GovBilling() {
  const { loading, data, error, reload } = useAsync(() => api("/gov/bills"), []);
  const [toast, setToast] = useState("");
  const [packFor, setPackFor] = useState(null);
  const [creating, setCreating] = useState(false);
  const [payFor, setPayFor] = useState(null);   // bill being marked Paid
  const [queryFor, setQueryFor] = useState(null); // bill getting a query note

  const say = (m) => { setToast(m); setTimeout(() => setToast(""), 4200); };

  const move = async (bill, set_status, extra = {}) => {
    try {
      const res = await api(`/gov/bills/${bill.id}`, { method: "PATCH", body: { set_status, ...extra } });
      say(`${bill.bill_no} → ${res.bill.status}`);
      reload();
      return true;
    } catch (e) { say(e.message); return false; }
  };

  if (loading) return <div className="empty">Loading bills…</div>;
  if (error) return <div className="error-note">{error}</div>;

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Money › Bill submission"
        title="Bill submission"
        hint="tracking the paperwork of each bill: the supporting pack, the day it went to the department, their queries, and the UTR when it is paid. It does not add to Billed or Received: record the invoice and its receipt on the contract (Cycles & money)."
        sub="Created → Submitted → Query raised → Solved → Paid · the pack gates submission · Paid is only Paid with the UTR"
        actions={<button className="btn" onClick={() => setCreating(true)}>+ New bill</button>}
      />
      {toast && <div className="gtoast">{toast}</div>}
      <GovKpis items={data.kpis} />

      <GovCard title="Bills & supporting pack" sub="The vendor's signed logbook uploads onto the bill and unlocks submission">
        <GovTable
          cols={["Bill no.", "Contract · Dept", "Billing period", { label: "Amount", num: true }, "Supporting pack", "Status", "Payment", ""]}
          rows={data.bills.map((b) => ({
            cells: [
              <span className="mono">{b.bill_no}</span>,
              <>
                <span className="mono">{b.gemc_no || "-"}</span>
                <div className="gmuted">{b.department}</div>
              </>,
              <>
                <span className="mono">{dmy(b.period_from)} to {dmy(b.period_to)}</span>
                <div className="gmuted">{b.billing_month || ""}</div>
              </>,
              <>{inr(b.amount)}<div className="gmuted">+{b.gst_pct}% GST {inr(b.gstAmount)}</div></>,
              <div className="gpackcell">
                <button className={`docbtn ${b.packComplete ? "docbtn--go" : "docbtn--bad"}`} onClick={() => setPackFor(b)}>
                  {b.pack.filter((p) => p.on).length}/4 attached
                </button>
                {!b.packComplete && <div className="gwarn">missing: {b.packMissing.join(", ")}</div>}
              </div>,
              <>
                <Pill>{b.status}</Pill>
                {b.submitted_on && <div className="gmuted">submitted {dmy(b.submitted_on)}</div>}
                {b.status === "Query raised" && b.query_note && <div className="gwarn">“{b.query_note}”</div>}
                {b.solved_on && b.status !== "Paid" && <div className="gmuted">solved {dmy(b.solved_on)}</div>}
              </>,
              b.paymentReceived ? (
                <>
                  <div className="gok">✓ received {inr(b.paid_amount || b.amount)}</div>
                  <div className="gmuted mono">UTR {b.utr}</div>
                  <div className="gmuted">{dmy(b.paid_on)}{b.bankVerified ? " · on the bank statement" : ""}</div>
                </>
              ) : <span className="gmuted">not received</span>,
              <span style={{ whiteSpace: "nowrap" }}>
                {b.status === "Created" && (
                  <button className="btn small" disabled={!b.packComplete}
                    title={!b.packComplete ? `Missing: ${b.packMissing.join(", ")}` : ""}
                    onClick={() => move(b, "Submitted")}>
                    Submit
                  </button>
                )}
                {["Submitted", "Solved"].includes(b.status) && (<>
                  <button className="btn small" onClick={() => setPayFor(b)}>Mark paid</button>
                  <button className="btn ghost small" style={{ marginLeft: 6 }} onClick={() => setQueryFor(b)}>Raise query</button>
                </>)}
                {b.status === "Query raised" && (
                  <button className="btn small" onClick={() => move(b, "Solved")}>Mark solved</button>
                )}
              </span>,
            ],
          }))}
          empty="No bills raised: create the cycle's bill with + New bill."
        />
      </GovCard>

      <DocPackModal
        open={!!packFor}
        onClose={() => { setPackFor(null); reload(); }}
        title={packFor ? `Supporting pack: ${packFor.bill_no}` : ""}
        sub="Attaching a real file ticks the pack item and unlocks submission; removing it locks the bill again."
        ownerType="gov_bill"
        ownerId={packFor?.id}
        slots={["Signed logbook", "PF challan", "Salary bank statement", "GST invoice"]}
        onChange={reload}
      />

      {creating && <NewBill contracts={data.contracts || []} onDone={() => { setCreating(false); reload(); }} onClose={() => setCreating(false)} />}
      {payFor && <PaidModal bill={payFor} onSave={async (extra) => { if (await move(payFor, "Paid", extra)) setPayFor(null); }} onClose={() => setPayFor(null)} />}
      {queryFor && <QueryModal bill={queryFor} onSave={async (note) => { if (await move(queryFor, "Query raised", { query_note: note })) setQueryFor(null); }} onClose={() => setQueryFor(null)} />}
    </div>
  );
}

function NewBill({ contracts, onDone, onClose }) {
  const [v, setV] = useState({ contract_id: "", bill_no: "", period_from: "", period_to: "", billing_month: "", amount: "", gst_pct: 5, allow_second: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  // period end picked → suggest the billing-month label and the contract rate
  const setTo = (e) => {
    const iso = e.target.value;
    setV((old) => ({
      ...old, period_to: iso,
      billing_month: old.billing_month || (iso ? new Date(iso + "T00:00:00").toLocaleString("en-IN", { month: "short", year: "numeric" }) : ""),
    }));
  };
  const pickContract = (e) => {
    const id = e.target.value;
    const c = contracts.find((x) => String(x.id) === id);
    setV((old) => ({ ...old, contract_id: id, amount: old.amount === "" && c?.monthly_rate ? c.monthly_rate : old.amount }));
  };
  const save = async () => {
    setBusy(true); setErr("");
    try { await api("/gov/bills", { method: "POST", body: v }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>New bill</h2>
        <div className="gmodal__sub">Cycles are not calendar months: enter the exact period the contract runs (20-to-20, 26-to-26…)</div>
        <div className="gform">
          <label>Contract
            <select className="input" value={v.contract_id} onChange={pickContract}>
              <option value="">- choose -</option>
              {contracts.map((c) => <option key={c.id} value={c.id}>{c.gemc_no}</option>)}
            </select>
          </label>
          <label>Bill no.<input className="input" placeholder="PMPL/GEM/…" value={v.bill_no} onChange={set("bill_no")} /></label>
          <label>Period from<input className="input" type="date" value={v.period_from} onChange={set("period_from")} /></label>
          <label>Period to<input className="input" type="date" value={v.period_to} onChange={setTo} /></label>
          <label>Billing month<input className="input" placeholder="auto from period end" value={v.billing_month} onChange={set("billing_month")} /></label>
          <label>Amount (₹)<input className="input" type="number" value={v.amount} onChange={set("amount")} /></label>
        </div>
        {/* QA-2026-11b: one bill per contract and period, unless the desk says it is a supplementary one */}
        <label className="gmuted" style={{ fontSize: 12, display: "block", marginTop: 8 }}>
          <input type="checkbox" checked={v.allow_second} onChange={(e) => setV({ ...v, allow_second: e.target.checked })} /> second bill for this period (supplementary)
        </label>
        {err && <div className="error-note" style={{ marginTop: 8 }}>{err}</div>}
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || !v.contract_id || !v.bill_no || !v.period_from || !v.period_to} onClick={save}>
            {busy ? "Creating…" : "Create bill"}
          </button>
        </div>
      </div>
    </div>
  );
}

function PaidModal({ bill, onSave, onClose }) {
  const [v, setV] = useState({ utr: "", paid_amount: bill.amount, paid_on: new Date().toISOString().slice(0, 10) });
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>Payment received: {bill.bill_no}</h2>
        <div className="gmodal__sub">Paid is only Paid with the UTR. If the statement holds exactly one matching credit, the bill links to it as proof.</div>
        <div className="gform">
          <label>UTR number<input className="input mono" placeholder="e.g. SBIN52026…" value={v.utr} onChange={set("utr")} /></label>
          <label>Amount credited (₹)<input className="input" type="number" value={v.paid_amount} onChange={set("paid_amount")} /></label>
          <label>Credited on<input className="input" type="date" value={v.paid_on} onChange={set("paid_on")} /></label>
        </div>
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={!v.utr.trim()} onClick={() => onSave(v)}>Save payment</button>
        </div>
      </div>
    </div>
  );
}

function QueryModal({ bill, onSave, onClose }) {
  const [note, setNote] = useState("");
  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>Query raised: {bill.bill_no}</h2>
        <div className="gmodal__sub">Record what the department asked, word for word if you can: Solved is measured against this.</div>
        <div className="gform" style={{ gridTemplateColumns: "1fr" }}>
          <label>The department's query
            <input className="input" placeholder="e.g. logbook for 14-16 Jun unsigned" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={!note.trim()} onClick={() => onSave(note)}>Record query</button>
        </div>
      </div>
    </div>
  );
}
