import React, { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, openPdf } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { rupees, dmy, todayYmd, StatusPill, DOC_LABEL } from "./invUtil.jsx";
import "./invoices.css";

/**
 * One invoice: a summary rail (what is due, by when, to whom) beside the
 * document itself, with payments and notes below. The next action is always
 * the primary button: Issue for a draft, Record payment while money is due.
 */
const MODES = [["neft", "NEFT / RTGS"], ["imps", "IMPS"], ["upi", "UPI"], ["cheque", "Cheque"], ["cash", "Cash"], ["bank", "Bank transfer"]];

export default function InvoiceView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { loading, data, error, reload } = useAsync(() => api(`/invoices/${id}`), [id]);
  const [modal, setModal] = useState(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const flash = (m) => { setMsg(m); setErr(""); setTimeout(() => setMsg(""), 4000); };

  if (loading && !data) return <div className="empty">Loading…</div>;
  if (error && !data) return <div className="error-note">{error}</div>;
  if (!data) return null;
  const { invoice: inv, lines, receipts, notes, client, supplier, contract, gov_line: gl, advance_available: adv, can_admin: isAdmin } = data;
  // credit notes lower what the invoice can still collect, debit notes raise it;
  // a credit note after payment leaves money with us to refund or carry forward
  const noteNet = inv.notes_net || 0;
  const excess = (inv.amount_paid || 0) + noteNet - (inv.total || 0);
  const st = inv.display_status;
  const isDraft = st === "draft";
  const open = ["unpaid", "partially_paid", "overdue"].includes(st);
  const daysLate = inv.due_date && st === "overdue" ? Math.round((new Date(todayYmd()) - new Date(inv.due_date)) / 86400000) : 0;

  const discard = async () => {
    try { await api(`/invoices/${id}`, { method: "DELETE" }); nav("/invoices"); } catch (e) { setErr(e.message); }
  };
  const send = async () => {
    setErr("");
    try {
      const r = await api(`/invoices/${id}/send`, { method: "POST", body: {} });
      const parts = (r.deliveries || []).map((d) => `${d.channel} to ${d.to}: ${d.status.replace(/_/g, " ")}${d.error ? ` (${d.error})` : ""}`);
      if (r.sent) flash(`Sent. ${parts.join(" · ")}`);
      else setErr(parts.length ? `Not sent. ${parts.join(" · ")}` : `Not sent: ${r.reason || "no notification rule or contact for this client"}. Download the PDF and email it instead.`);
      reload();
    } catch (e) { setErr(e.message); }
  };

  return (
    <>
      <div style={{ marginBottom: 8 }}><Link to="/invoices" className="inv-sub">← All invoices</Link></div>
      <div className="page-head">
        <div>
          <h1 style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {inv.invoice_no || "Draft invoice"} <StatusPill status={st} />
          </h1>
          <div className="sub">{client?.name}{contract ? ` · contract ${contract.gemc_no}` : ""}{inv.period_label ? ` · ${inv.period_label}` : ""}</div>
        </div>
        <div className="inv-actions">
          {isDraft && <>
            <button className="btn ghost" onClick={() => setModal("discard")}>Discard</button>
            <button className="btn" onClick={() => openPdf(`/invoices/${id}/pdf`).catch((e) => setErr(e.message))}>Preview PDF</button>
            <button className="btn" onClick={() => nav(`/invoices/${id}/edit`)}>Edit</button>
            <button className="btn primary" onClick={() => setModal("issue")}>Issue invoice</button>
          </>}
          {!isDraft && <>
            <button className="btn" onClick={() => openPdf(`/invoices/${id}/pdf`, { download: `${inv.invoice_no}.pdf` }).catch((e) => setErr(e.message))}>Download PDF</button>
            {!["cancelled", "credit_note", "debit_note"].includes(st) && <button className="btn" onClick={send}>Send to client</button>}
            {isAdmin && ["unpaid", "partially_paid", "overdue", "paid"].includes(st) && <button className="btn ghost" onClick={() => setModal("note")}>Credit / debit note</button>}
            {open && <button className="btn primary" onClick={() => setModal("pay")}>Record payment</button>}
          </>}
        </div>
      </div>
      {msg && <div className="pill ok" style={{ marginBottom: 12, display: "inline-block" }}>{msg}</div>}
      {err && <div className="error-note">{err}</div>}

      <div className="inv-view">
        <aside className="inv-rail">
          <div className="card">
            <div className="inv-sub">{isDraft ? "Draft total" : open ? "Balance due" : "Total"}</div>
            <div className="big" style={{ color: st === "overdue" ? "var(--bad)" : undefined }}>{rupees(isDraft || !open ? inv.total : inv.balance)}</div>
            <div className="inv-sub" style={{ marginTop: 4 }}>
              {isDraft ? "Not numbered yet: issue it to send and collect." : st === "overdue" ? `${daysLate} day${daysLate === 1 ? "" : "s"} past due (${dmy(inv.due_date)})` : open ? `Due ${dmy(inv.due_date)}` : st === "paid" ? "Paid in full" : DOC_LABEL[inv.doc_type]}
            </div>
          </div>
          <div className="card">
            <dl>
              <dt>Invoice total</dt><dd>{rupees(inv.total)}</dd>
              {!isDraft && <><dt>Received (incl. TDS)</dt><dd>{rupees((inv.amount_paid || 0) - (inv.advance_adjusted || 0))}</dd></>}
              {(inv.advance_adjusted || 0) > 0 && <><dt>Advance adjusted</dt><dd>{rupees(inv.advance_adjusted)}</dd></>}
              {!isDraft && <><dt>Balance</dt><dd>{rupees(inv.balance)}</dd></>}
              {noteNet !== 0 && <><dt>{noteNet > 0 ? "Credit notes" : "Debit notes"}</dt><dd>{noteNet > 0 ? "-" : "+"}{rupees(Math.abs(noteNet))}</dd></>}
              {excess > 0.5 && <><dt>Excess received</dt><dd style={{ color: "var(--warn)" }} title="Refund it or adjust it on the next invoice">{rupees(excess)}</dd></>}
              <dt>Invoice date</dt><dd>{dmy(inv.invoice_date)}</dd>
              <dt>Due date</dt><dd>{dmy(inv.due_date)}</dd>
              {adv > 0 && <><dt>Advance parked</dt><dd>{rupees(adv)}</dd></>}
              {contract && <><dt>Contract</dt><dd><Link to={`/gov/contracts/${contract.id}`}>{contract.gemc_no}</Link></dd></>}
              {inv.sent_at && <><dt>Sent</dt><dd>{dmy(inv.sent_at)}</dd></>}
              {inv.zoho_push_status && <><dt>Zoho Books</dt><dd>{inv.zoho_push_status === "pushed" ? `Pushed ${inv.zoho_ref || ""}` : inv.zoho_push_status.replace(/_/g, " ")}</dd></>}
            </dl>
          </div>
          {gl && (
            <div className="card">
              <div className="inv-sub" style={{ marginBottom: 6 }}>Government money (contract line)</div>
              <dl>
                <dt>IT-TDS 2%</dt><dd>{rupees(gl.it_tds)}</dd>
                <dt>GST-TDS 2%</dt><dd>{rupees(gl.gst_tds)}</dd>
                <dt>Net receivable</dt><dd>{rupees(gl.net)}</dd>
                <dt>Received</dt><dd>{rupees(gl.received)}</dd>
              </dl>
            </div>
          )}
        </aside>

        <div style={{ minWidth: 0 }}>
          <Document inv={inv} lines={lines} client={client} supplier={supplier} contract={contract} />

          <div className="card inv-section">
            <h3>Payments</h3>
            {!receipts.length ? <div className="inv-note">{isDraft ? "Payments are recorded once the invoice is issued." : "No payment recorded yet."}</div> : (
              <div className="table-wrap">
                <table className="inv-table" style={{ cursor: "default" }}>
                  <thead><tr><th>Date</th><th>How</th><th>Reference</th><th className="num">Received</th><th className="num">TDS</th><th className="num">Advance</th><th>By</th></tr></thead>
                  <tbody>
                    {receipts.map((r) => (
                      <tr key={r.id} style={{ cursor: "default" }}>
                        <td>{dmy(r.received_at)}</td><td>{(MODES.find((m) => m[0] === r.mode) || [null, r.mode || "-"])[1]}</td>
                        <td>{r.reference || "-"}</td>
                        <td className="num">{rupees(r.amount)}</td><td className="num">{r.tds_amount ? rupees(r.tds_amount) : "-"}</td>
                        <td className="num">{r.advance_applied ? rupees(r.advance_applied) : "-"}</td>
                        <td className="inv-sub">{r.recorded_by || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {notes.length > 0 && (
            <div className="card inv-section">
              <h3>Credit and debit notes</h3>
              {notes.map((n) => (
                <div key={n.id} style={{ display: "flex", gap: 12, flexWrap: "wrap", padding: "6px 0", borderTop: "1px solid var(--line-2)", fontSize: 13 }}>
                  <b>{n.invoice_no}</b><span>{DOC_LABEL[n.doc_type]}</span><span>{dmy(n.invoice_date)}</span>
                  <span className="inv-sub" style={{ flex: 1 }}>{n.reason}</span><b>{rupees(n.total)}</b>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {modal === "issue" && <IssueModal inv={inv} adv={adv} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); flash("Issued. The invoice is numbered and locked."); }} />}
      {modal === "pay" && <PayModal inv={inv} adv={adv} onClose={() => setModal(null)} onDone={(m) => { setModal(null); reload(); flash(m); }} />}
      {modal === "note" && <NoteModal inv={inv} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); flash("Note issued."); }} />}
      {modal === "discard" && (
        <Modal title="Discard this draft?" onClose={() => setModal(null)}
          actions={<><button className="btn ghost" onClick={() => setModal(null)}>Keep it</button><button className="btn primary" onClick={discard}>Discard draft</button></>}>
          <p className="inv-note">The draft and its lines are removed. Nothing was numbered or sent.</p>
        </Modal>
      )}
    </>
  );
}

/** The invoice as the client will read it (the PDF carries the same content). */
function Document({ inv, lines, client, supplier, contract }) {
  const pct = (lines.find((l) => Number(l.gst_pct) > 0) || {}).gst_pct || 0;
  const received = (inv.amount_paid || 0) - (inv.advance_adjusted || 0);
  return (
    <div className="inv-doc">
      <div className="inv-doc__top">
        <div>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{supplier?.name || "-"}</div>
          <div className="inv-sub">{supplier?.address}</div>
          {supplier?.gstin && <div className="inv-sub">GSTIN {supplier.gstin}</div>}
        </div>
        <div style={{ textAlign: "right" }}>
          <div className="inv-doc__title">{(DOC_LABEL[inv.doc_type] || "Tax invoice").toUpperCase()}</div>
          <div className="inv-doc__no">{inv.invoice_no || "DRAFT"}</div>
        </div>
      </div>
      <div className="inv-parties">
        <div className="inv-party">
          <div className="lbl">Bill to</div>
          <div className="name">{client?.name || "-"}</div>
          {client?.address && <div className="ln">{client.address}</div>}
          {(inv.buyer_gstin || client?.gstin) && <div className="ln">GSTIN {inv.buyer_gstin || client.gstin}</div>}
        </div>
        <div className="inv-party">
          <div className="lbl">Place of supply</div>
          <div className="ln">{inv.place_of_supply || "-"}{inv.rcm ? " · reverse charge" : ""}</div>
          {(inv.contract_ref || contract) && <><div className="lbl" style={{ marginTop: 8 }}>Contract</div><div className="ln">{inv.contract_ref || contract?.gemc_no}</div></>}
        </div>
      </div>
      <div className="inv-meta">
        <div><div className="lbl">Invoice date</div><div className="val">{dmy(inv.invoice_date)}</div></div>
        <div><div className="lbl">Due date</div><div className="val">{dmy(inv.due_date)}</div></div>
        <div><div className="lbl">Billing period</div><div className="val">{inv.period_label || "-"}{inv.period_from && inv.period_to ? ` (${dmy(inv.period_from)} to ${dmy(inv.period_to)})` : ""}</div></div>
        <div><div className="lbl">SAC</div><div className="val">{inv.sac || "-"}</div></div>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table className="inv-items">
          <thead><tr><th>#</th><th>Description</th><th>SAC</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">GST</th><th className="num">Amount</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.id || i}>
                <td>{i + 1}</td><td style={{ minWidth: 160 }}>{l.description}</td><td>{l.sac || "-"}</td>
                <td className="num">{l.qty != null ? l.qty : "-"}{l.qty != null && l.unit ? <div className="inv-sub">{l.unit}</div> : null}</td>
                <td className="num">{l.rate != null ? rupees(l.rate) : "-"}</td>
                <td className="num">{Number(l.gst_pct || 0)}%</td>
                <td className="num">{rupees(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="inv-totals">
        <div><span>Taxable value</span><span>{rupees(inv.subtotal)}</span></div>
        {inv.cgst > 0 && <div><span>CGST ({pct / 2}%)</span><span>{rupees(inv.cgst)}</span></div>}
        {inv.sgst > 0 && <div><span>SGST ({pct / 2}%)</span><span>{rupees(inv.sgst)}</span></div>}
        {inv.igst > 0 && <div><span>IGST ({pct}%)</span><span>{rupees(inv.igst)}</span></div>}
        {inv.round_off ? <div className="muted"><span>Round off</span><span>{rupees(inv.round_off)}</span></div> : null}
        <div className="grand"><span>Total</span><span>{rupees(inv.total)}</span></div>
        {(inv.notes_net || 0) > 0 && <div className="muted"><span>Less credit notes</span><span>-{rupees(inv.notes_net)}</span></div>}
        {(inv.notes_net || 0) < 0 && <div className="muted"><span>Add debit notes</span><span>+{rupees(-inv.notes_net)}</span></div>}
        {(inv.advance_adjusted || 0) > 0 && <div className="muted"><span>Less advance adjusted</span><span>-{rupees(inv.advance_adjusted)}</span></div>}
        {received > 0 && <div className="muted"><span>Less received (incl. TDS)</span><span>-{rupees(received)}</span></div>}
        {inv.status !== "draft" && !["proforma", "credit_note", "debit_note"].includes(inv.doc_type) && <div className={inv.balance > 0 ? "due" : ""}><span>Balance due</span><span>{rupees(inv.balance)}</span></div>}
      </div>
      <div className="inv-foot">
        <div>{inv.notes ? <><b>Notes</b><div style={{ whiteSpace: "pre-wrap" }}>{inv.notes}</div></> : <span className="inv-sub">No notes.</span>}</div>
        {supplier?.bank && (
          <div><b>Pay to</b><div>{supplier.bank.account_name || supplier.name}</div><div>A/c {supplier.bank.account_no} · {supplier.bank.ifsc}</div><div>{supplier.bank.name}{supplier.bank.branch ? `, ${supplier.bank.branch}` : ""}</div></div>
        )}
      </div>
    </div>
  );
}

function IssueModal({ inv, adv, onClose, onDone }) {
  const max = Math.min(adv || 0, inv.total || 0);
  const [use, setUse] = useState(max > 0 ? String(max) : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // QA-2026-11 (gov): a second invoice on a contract month needs an explicit tick
  const [second, setSecond] = useState(false);
  const go = async () => {
    setBusy(true); setErr("");
    try { await api(`/invoices/${inv.id}/issue`, { method: "POST", body: { apply_advance: Number(use) || 0, allow_second: second } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title="Issue this invoice" onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={go}>{busy ? "Issuing…" : `Issue for ${rupees(inv.total)}`}</button></>}>
      <p className="inv-note">Issuing gives the invoice its number from the GST series, locks it, and books it in the accounts{inv.gov_contract_id ? " and on the contract" : ""}. After this, corrections are made with a credit or debit note.</p>
      {max > 0 && (
        <label className="inv-field" style={{ marginTop: 10 }}>Adjust advance already received (up to {rupees(max)})
          <input className="input" type="number" min="0" max={max} step="any" value={use} onChange={(e) => setUse(e.target.value)} />
        </label>
      )}
      {inv.gov_contract_id ? (
        <label className="inv-field" style={{ marginTop: 10, display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={second} onChange={(e) => setSecond(e.target.checked)} />
          Second invoice for this month (the contract already has one for {inv.period_label || "this period"})
        </label>
      ) : null}
      {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

function PayModal({ inv, adv, onClose, onDone }) {
  const [v, setV] = useState({ amount: String(inv.balance || ""), tds_amount: "", advance_applied: "", received_at: todayYmd(), mode: "neft", reference: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const settles = (Number(v.amount) || 0) + (Number(v.tds_amount) || 0) + (Number(v.advance_applied) || 0);
  const after = Math.round(((inv.balance || 0) - settles) * 100) / 100;
  const go = async () => {
    setBusy(true); setErr("");
    try {
      await api(`/invoices/${inv.id}/payments`, { method: "POST", body: { ...v, amount: Number(v.amount) || 0, tds_amount: Number(v.tds_amount) || 0, advance_applied: Number(v.advance_applied) || 0 } });
      onDone(after <= 0.01 ? "Payment recorded. The invoice is paid in full." : `Payment recorded. ${rupees(after)} is still due.`);
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Record payment · ${inv.invoice_no}`} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || settles <= 0 || after < -0.01} onClick={go}>{busy ? "Saving…" : "Record payment"}</button></>}>
      <div className="inv-grid">
        <label>Amount received (₹)<input className="input" type="number" min="0" step="any" value={v.amount} onChange={set("amount")} autoFocus /></label>
        <label>TDS withheld by client (₹)<input className="input" type="number" min="0" step="any" value={v.tds_amount} onChange={set("tds_amount")} placeholder="0" /></label>
        {adv > 0 && <label>Adjust advance (₹, up to {rupees(adv)})<input className="input" type="number" min="0" max={adv} step="any" value={v.advance_applied} onChange={set("advance_applied")} placeholder="0" /></label>}
        <label>Received on<input className="input" type="date" value={v.received_at} onChange={set("received_at")} /></label>
        <label>Paid by
          <select className="input" value={v.mode} onChange={set("mode")}>{MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label>UTR / cheque / reference<input className="input" value={v.reference} onChange={set("reference")} placeholder="Required when money is received" /></label>
      </div>
      <label className="inv-field" style={{ marginTop: 10 }}>Note (optional)<input className="input" value={v.note} onChange={set("note")} /></label>
      <div className="inv-settle">
        <div className="row"><span>Balance before</span><span>{rupees(inv.balance)}</span></div>
        <div className="row"><span>This settles</span><span>{rupees(settles)}</span></div>
        <div className="row" style={{ fontWeight: 700, color: after < -0.01 ? "var(--bad)" : undefined }}><span>{after < -0.01 ? "More than is due" : "Balance after"}</span><span>{rupees(Math.max(after, after < -0.01 ? after : 0))}</span></div>
      </div>
      {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

function NoteModal({ inv, onClose, onDone }) {
  const [kind, setKind] = useState("credit");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try { await api(`/invoices/${inv.id}/note`, { method: "POST", body: { kind, amount: Number(amount) || 0, reason } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Credit or debit note · ${inv.invoice_no}`} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !(Number(amount) > 0) || !reason.trim()} onClick={go}>{busy ? "Issuing…" : "Issue note"}</button></>}>
      <div className="inv-grid">
        <label>Type
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="credit">Credit note (reduce what is owed)</option>
            <option value="debit">Debit note (add to what is owed)</option>
          </select>
        </label>
        <label>Taxable value (₹)<input className="input" type="number" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      </div>
      <label className="inv-field" style={{ marginTop: 10 }}>Reason (printed on the note and reported in GSTR-1)
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. vehicle off road for 2 days in October" />
      </label>
      <p className="inv-note" style={{ marginTop: 8 }}>GST is added at the invoice's own rate and split.</p>
      {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}
