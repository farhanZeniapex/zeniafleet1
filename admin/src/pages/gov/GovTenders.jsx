import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovCard, GovTable, Pill, inrShort, dmy } from "./govui.jsx";
import { DocPackModal } from "../../components/DocPack.jsx";

const DOCS = [
  ["doc_tender", "Tender document (GeM PDF)"],
  ["doc_rate_approval", "Rate approval from director"],
  ["doc_emd_receipt", "EMD payment receipt"],
  ["doc_technical_bid", "Technical bid documents"],
];
// QA-2026-11: the stages the API accepts (PATCH /gov/tenders/:id whitelists them)
const STAGES = ["Found", "Under Preparation", "Submitted", "Won", "Lost", "Dropped"];

export default function GovTenders() {
  const { loading, data, error, reload } = useAsync(() => api("/gov/tenders"), []);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ bid_id: "GEM/2026/B/", department_name: "", requirement: "Sedan ×1 · 2,000 km", est_value_yearly: "", due_date: "", emd_amount: "" });
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [packFor, setPackFor] = useState(null); // tender whose bid pack is open
  const [convert, setConvert] = useState(null); // QA-2026-11 T9.4: {tender, gemc_no, cycle_day, start_date, end_date}
  const nav = useNavigate();

  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 3500); };
  const setStage = async (t, stage) => {
    try { await api(`/gov/tenders/${t.id}`, { method: "PATCH", body: { stage } }); reload(); }
    catch (e) { flash(e.message); }
  };
  const doConvert = async () => {
    setBusy(true);
    try {
      const { tender, ...body } = convert;
      const res = await api(`/gov/tenders/${tender.id}/convert`, { method: "POST", body });
      setConvert(null);
      flash(res.message);
      reload();
      if (res.contract?.id) nav(`/gov/contracts/${res.contract.id}`);
    } catch (e) { flash(e.message); }
    setBusy(false);
  };

  const submit = async () => {
    setBusy(true);
    try {
      const res = await api("/gov/tenders", { method: "POST", body: form });
      setToast(res.message);
      setOpen(false);
      setForm({ ...form, bid_id: "GEM/2026/B/", department_name: "" });
      reload();
      // straight into the bid's document pack: that's what promotes it past Found
      setPackFor(res.tender);
      setTimeout(() => setToast(""), 3500);
    } catch (e) { setToast(e.message); }
    setBusy(false);
  };

  if (loading) return <div className="empty">Loading tender pipeline…</div>;
  if (error) return <div className="error-note">{error}</div>;

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Tender Pipeline"
        title="Tender Pipeline"
        hint="every bid you are chasing, from found to won or lost. A won bid becomes a contract with one click, so the contract is never typed a second time."
        sub="GeM bids · Found → Under Preparation → Submitted → Won / Lost / Dropped"
        actions={<button className="btn" onClick={() => setOpen(true)}>+ Log new bid</button>}
      />
      {toast && <div className="gtoast">{toast}</div>}

      <GovKpis items={data.kpis} />

      <GovCard title="Tender / bid pipeline" sub="A Won bid converts to a contract · the 4-document pack promotes a bid past Found">
        <GovTable
          cols={["Bid ID", "Department", "Requirement", { label: "Est. value", num: true }, "Due date", { label: "EMD", num: true }, "Docs", "Stage"]}
          rows={data.tenders.map((t) => ({
            cells: [
              <span className="mono">{t.bid_id}</span>,
              <b>{t.department_name}</b>,
              t.requirement || "-",
              t.est_value_yearly ? `${inrShort(t.est_value_yearly)} / yr` : "-",
              t.due_date ? <span className={t.dueDays != null && t.dueDays <= 7 ? "gwarn" : ""}>{dmy(t.due_date)}{t.dueDays != null && t.dueDays >= 0 ? ` · ${t.dueDays}d` : ""}</span> : "-",
              t.emd_amount ? inrShort(t.emd_amount) : "-",
              <button className={`docbtn ${t.docsDone === 4 ? "docbtn--go" : "docbtn--bad"}`} onClick={() => setPackFor(t)}>{t.docsDone}/4 docs</button>,
              <span style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <select className="input" style={{ padding: "2px 6px", fontSize: 12 }} value={t.stage} onChange={(e) => setStage(t, e.target.value)} disabled={!!t.converted_contract_id}>
                  {STAGES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                {t.converted_contract_id
                  ? <button className="glink" onClick={() => nav(`/gov/contracts/${t.converted_contract_id}`)}>contract ↗</button>
                  : !["Lost", "Dropped"].includes(t.stage) && (
                    <button className="btn ghost small" onClick={() => setConvert({ tender: t, gemc_no: "", cycle_day: "", start_date: "", end_date: "" })}>Convert to contract</button>
                  )}
              </span>,
            ],
          }))}
          empty="No bids logged."
        />
      </GovCard>

      {open && (
        <div className="gmodal-wrap" onClick={() => setOpen(false)}>
          <div className="gmodal" onClick={(e) => e.stopPropagation()}>
            <h2>Log new GeM bid</h2>
            <div className="gmodal__sub">Enters the pipeline at Found stage · a complete pack moves it to Under Preparation</div>
            <div className="gform">
              <label>Bid ID<input className="input" value={form.bid_id} onChange={(e) => setForm({ ...form, bid_id: e.target.value })} /></label>
              <label>Department<input className="input" value={form.department_name} onChange={(e) => setForm({ ...form, department_name: e.target.value })} placeholder="e.g. CPWD · Gandhinagar" /></label>
              <label>Requirement<input className="input" value={form.requirement} onChange={(e) => setForm({ ...form, requirement: e.target.value })} /></label>
              <label>Est. value / yr (₹)<input className="input" type="number" value={form.est_value_yearly} onChange={(e) => setForm({ ...form, est_value_yearly: e.target.value })} /></label>
              <label>Due date<input className="input" type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} /></label>
              <label>EMD (₹)<input className="input" type="number" value={form.emd_amount} onChange={(e) => setForm({ ...form, emd_amount: e.target.value })} /></label>
            </div>
            <div className="gnote">The 4-document bid pack is attached on the next step: a complete pack moves the bid from Found to Under Preparation.</div>
            <div className="gmodal__foot">
              <button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
              <button className="btn" disabled={busy || !form.bid_id} onClick={submit}>
                {busy ? "Creating…" : "Create bid & attach documents"}
              </button>
            </div>
          </div>
        </div>
      )}

      {convert && (
        <div className="gmodal-wrap" onClick={() => setConvert(null)}>
          <div className="gmodal" onClick={(e) => e.stopPropagation()}>
            <h2>Convert bid to contract</h2>
            <div className="gmodal__sub">{convert.tender.bid_id} · {convert.tender.department_name} · marks the bid Won and opens the new contract</div>
            <div className="gform">
              <label>GEMC / work-order no.<input className="input mono" value={convert.gemc_no} onChange={(e) => setConvert({ ...convert, gemc_no: e.target.value })} placeholder="GEMC-..." /></label>
              <label>Billing day (1-28)<input className="input" type="number" min="1" max="28" value={convert.cycle_day} onChange={(e) => setConvert({ ...convert, cycle_day: e.target.value })} /></label>
              <label>Start date<input className="input" type="date" value={convert.start_date} onChange={(e) => setConvert({ ...convert, start_date: e.target.value })} /></label>
              <label>End date<input className="input" type="date" value={convert.end_date} onChange={(e) => setConvert({ ...convert, end_date: e.target.value })} /></label>
            </div>
            <div className="gnote">Monthly rate starts at the bid's yearly value / 12{convert.tender.est_value_yearly ? ` (${inrShort(Number(convert.tender.est_value_yearly) / 12)})` : ""}; the EMD carries over. Edit both on the contract.</div>
            <div className="gmodal__foot">
              <button className="btn ghost" onClick={() => setConvert(null)}>Cancel</button>
              <button className="btn" disabled={busy || !convert.gemc_no.trim()} onClick={doConvert}>{busy ? "Converting…" : "Create contract"}</button>
            </div>
          </div>
        </div>
      )}

      <DocPackModal
        open={!!packFor}
        onClose={() => { setPackFor(null); reload(); }}
        title={packFor ? `Bid document pack: ${packFor.bid_id}` : ""}
        sub="Attaching all four documents promotes the bid from Found to Under Preparation."
        ownerType="gov_tender"
        ownerId={packFor?.id}
        slots={DOCS.map(([, label]) => label)}
        onChange={reload}
      />
    </div>
  );
}
