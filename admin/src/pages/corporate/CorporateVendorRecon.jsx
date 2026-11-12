import React, { useState } from "react";
import { api, apiUpload, inr, openDoc } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

const TONE = { matched: "ok", unmatched: "warn", disputed: "bad", awaiting_receipt: "muted" };

/**
 * THE SUPPLY SIDE'S MONEY, IN ONE PLACE.
 *
 * Three questions, three tabs, one screen: because they are the same
 * conversation with the same people:
 *   · reconciliation: did what the client paid us match what we owe out
 *   · vendor bills  : the vendor's one invoice for many trips, paid once
 *   · reimbursements: what the company owes a PERSON who paid out of pocket
 *
 * They are tabs and not three menu entries deliberately: a screen per question
 * is how the Bookings board and the Bookings list ended up duplicating each
 * other.
 */
const TABS = [
  ["recon", "Reconciliation"],
  ["bills", "Vendor Bills"],
  ["reimb", "Reimbursements"],
  ["tds", "TDS Payable"],
];

export default function CorporateVendorRecon() {
  const { loading, data, error, reload } = useAsync(() => api("/corporate/vendor-recon"), []);
  const [tab, setTab] = useState("recon");
  const [payFor, setPayFor] = useState(null);
  const [disputeFor, setDisputeFor] = useState(null);
  const [busyId, setBusyId] = useState(null);

  if (loading) return <div className="empty">Loading reconciliation…</div>;
  if (error) return <div className="error-note">{error}</div>;
  const { recons, kpis } = data;

  const resolve = async (id) => {
    setBusyId(id);
    try { await api(`/corporate/vendor-recon/${id}/dispute`, { method: "POST", body: { resolve: true } }); await reload(); }
    finally { setBusyId(null); }
  };

  const head = (
    <>
      <div className="page-head">
        <div>
          <h1>Vendor Reconciliation</h1>
          <div className="sub">Client receipt vs sub-vendor payout leg</div>
        </div>
      </div>
      <div className="cb-ranges" style={{ marginBottom: 14 }}>
        {TABS.map(([k, label]) => (
          <button key={k} className={`ph-chip ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
    </>
  );

  if (tab === "bills") return <>{head}<VendorBills /></>;
  if (tab === "reimb") return <>{head}<Reimbursements /></>;
  if (tab === "tds") return <>{head}<TdsPayable /></>;

  return (
    <>
      {head}

      <div className="stat-row">
        <div className="stat accent"><div className="k">Received</div><div className="v">{inr(kpis.received)}</div></div>
        <div className="stat"><div className="k">Payout due</div><div className="v">{inr(kpis.payoutDue)}</div></div>
        <div className="stat"><div className="k">Matched</div><div className="v">{kpis.matched}</div></div>
        <div className="stat"><div className="k">Disputed</div><div className="v" style={{ color: kpis.disputed ? "var(--bad)" : "inherit" }}>{kpis.disputed}</div></div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Ref</th><th>Client · invoice</th><th>Received (UTR)</th><th>Vendor</th><th>Due</th><th>Paid</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {recons.map((r) => (
              <tr key={r.id}>
                <td className="num">{r.code}</td>
                <td>{r.client_name}<div style={{ fontSize: 11, color: "var(--ink-faint)" }}>{r.client_invoice_ref}</div></td>
                <td className="num">{r.received ? inr(r.received) : "-"}<div style={{ fontSize: 11, color: "var(--ink-faint)" }}>{r.received_utr || ""}</div></td>
                <td>{r.vendor_name}</td>
                <td className="num">{inr(r.due)}</td>
                <td className="num">{inr(r.paid)}<div style={{ fontSize: 11, color: "var(--ink-faint)" }}>{r.payout_ref || ""}</div></td>
                <td>
                  <span className={`pill ${TONE[r.status]}`}>{r.status.replace(/_/g, " ")}</span>
                  {r.dispute_note && <div style={{ fontSize: 11, color: "var(--bad)" }}>{r.dispute_note}</div>}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {r.paid < r.due && <button className="btn small" onClick={() => setPayFor(r)}>Record payout</button>}
                  {r.status === "disputed" && <button className="btn ghost small" disabled={busyId === r.id} onClick={() => resolve(r.id)} style={{ marginLeft: 6 }}>Resolve</button>}
                  {r.status !== "disputed" && r.paid >= r.due && <button className="btn ghost small" onClick={() => setDisputeFor(r)}>Dispute</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {payFor && <PayoutModal recon={payFor} onClose={() => setPayFor(null)} onDone={() => { setPayFor(null); reload(); }} />}
      {disputeFor && <DisputeModal recon={disputeFor} onClose={() => setDisputeFor(null)} onDone={() => { setDisputeFor(null); reload(); }} />}
    </>
  );
}

/* ═══════════ VENDOR BILLS: many trips, one invoice, one transfer ═══════════ */
function VendorBills() {
  const { loading, data, error, reload } = useAsync(() => api("/corporate/vendor-bills"), []);
  const [makeFor, setMakeFor] = useState(null);   // {vendor_id, vendor_name, state, trips}
  const [payFor, setPayFor] = useState(null);
  const [invoiceFor, setInvoiceFor] = useState(null);
  const [stateFilter, setStateFilter] = useState("all");

  if (loading) return <div className="empty">Loading vendor bills…</div>;
  if (error) return <div className="error-note">{error}</div>;
  const { bills, unbilled } = data;
  // A vendor supplying in two states is two bills: one per place of supply.
  const states = [...new Set(unbilled.map((g) => g.state))].sort();
  const shown = stateFilter === "all" ? unbilled : unbilled.filter((g) => g.state === stateFilter);

  return (
    <>
      <div className="section-title">Not yet on a bill</div>
      {states.length > 1 && (
        <div className="cb-ranges" style={{ marginBottom: 10 }}>
          <button className={`ph-chip ${stateFilter === "all" ? "on" : ""}`} onClick={() => setStateFilter("all")}>All states</button>
          {states.map((s) => (
            <button key={s} className={`ph-chip ${stateFilter === s ? "on" : ""}`} onClick={() => setStateFilter(s)}>{s}</button>
          ))}
        </div>
      )}
      {unbilled.length === 0 ? (
        <div className="empty">Every vendor-supplied trip is on a bill.</div>
      ) : shown.map((g) => (
        <div key={`${g.vendor_id || g.vendor_name}|${g.state}`} className="vb-group">
          <div className="vb-group__head">
            <div>
              <b>{g.vendor_name}</b> <span className="pill muted">{g.state}</span>
              <div className="cb-ref">
                {g.vendor_city ? `${g.vendor_city} · ` : ""}{g.trips.length} trip{g.trips.length === 1 ? "" : "s"} · {inr(g.amount)} due{g.paid ? ` · ${inr(g.paid)} already paid` : ""}
              </div>
            </div>
            <button className="btn small" style={{ background: "var(--indigo)" }} onClick={() => setMakeFor(g)}>Combine into one bill</button>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Trip</th><th>Date</th><th>Client</th><th>Cab</th><th className="num">KM</th><th className="num">Payout</th><th className="num">Due</th></tr></thead>
              <tbody>
                {g.trips.map((t) => (
                  <tr key={t.id}>
                    <td><b>{t.trip_code}</b><div className="cb-ref">{t.guest_name || "-"}</div></td>
                    <td>{t.trip_date || "-"}</td>
                    <td>{t.client_name || "-"}</td>
                    <td>{(t.vehicle_label || "-").split("·")[0]}<div className="cb-ref">{t.driver_name || ""}</div></td>
                    <td className="num">{t.distance_km ?? "-"}{t.garage_km ? ` +${t.garage_km}` : ""}</td>
                    <td className="num">{inr(t.vendor_cost)}</td>
                    <td className="num">{inr(t.due)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      <div className="section-title" style={{ marginTop: 20 }}>Bills raised</div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Bill</th><th>Vendor</th><th>Period</th><th className="num">Trips</th><th className="num">We owe</th><th className="num">They claim</th><th className="num">Paid</th><th>Invoice</th><th></th></tr></thead>
          <tbody>
            {bills.map((b) => {
              const gap = b.claimed_amount != null ? b.claimed_amount - b.amount : null;
              return (
                <tr key={b.id}>
                  <td><b>{b.bill_no}</b><div className="cb-ref">{b.vendor_invoice_no ? `their inv ${b.vendor_invoice_no}` : "no invoice number"}</div></td>
                  <td>{b.vendor_name || "-"}</td>
                  <td>{b.period_from || "-"} → {b.period_to || "-"}</td>
                  <td className="num">{b.trip_count}</td>
                  <td className="num">{inr(b.amount)}</td>
                  {/* the gap between our figure and theirs is the whole point of
                      reconciling: never hide it behind one number */}
                  <td className="num">
                    {b.claimed_amount != null ? inr(b.claimed_amount) : "-"}
                    {gap ? <div className={`cb-ref ${Math.abs(gap) > 0 ? "" : ""}`} style={{ color: gap > 0 ? "var(--bad)" : "var(--ok)" }}>{gap > 0 ? "+" : ""}{inr(gap)} vs ours</div> : null}
                  </td>
                  <td className="num">{inr(b.amount_paid)}{b.due > 0 && <div className="cb-ref" style={{ color: "var(--bad)" }}>{inr(b.due)} due</div>}</td>
                  <td>
                    {b.invoice_doc_id
                      ? <button className="btn ghost small" onClick={() => openDoc(b.invoice_doc_id)}>Open ↗</button>
                      : <button className="btn ghost small" onClick={() => setInvoiceFor(b)}>Upload</button>}
                  </td>
                  <td>
                    <span className={`pill ${b.status === "paid" ? "ok" : b.status === "invoiced" ? "info" : "muted"}`}>{b.status}</span>
                    {b.due > 0 && <button className="btn small" style={{ background: "var(--indigo)", marginLeft: 6 }} onClick={() => setPayFor(b)}>Pay</button>}
                  </td>
                </tr>
              );
            })}
            {!bills.length && <tr><td colSpan={9} className="empty">No vendor bills raised yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {makeFor && <MakeBillModal group={makeFor} onClose={() => setMakeFor(null)} onDone={() => { setMakeFor(null); reload(); }} />}
      {payFor && <PayBillModal bill={payFor} onClose={() => setPayFor(null)} onDone={() => { setPayFor(null); reload(); }} />}
      {invoiceFor && <VendorInvoiceModal bill={invoiceFor} onClose={() => setInvoiceFor(null)} onDone={() => { setInvoiceFor(null); reload(); }} />}
    </>
  );
}

function MakeBillModal({ group, onClose, onDone }) {
  const [picked, setPicked] = useState(() => new Set(group.trips.map((t) => t.id)));
  const [f, setF] = useState({ bill_no: "", vendor_invoice_no: "", claimed_amount: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const total = group.trips.filter((t) => picked.has(t.id)).reduce((s, t) => s + (t.vendor_cost || 0), 0);
  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const submit = async () => {
    setBusy(true); setError("");
    try {
      await api("/corporate/vendor-bills", {
        method: "POST",
        body: { ...f, vendor_id: group.vendor_id, state: group.state, trip_ids: [...picked] },
      });
      onDone();
    } catch (e) { setError(e.message); setBusy(false); }
  };

  return (
    <Modal title={`Combine trips into one bill: ${group.vendor_name}${group.state ? ` · ${group.state}` : ""}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: "var(--indigo)" }} onClick={submit} disabled={busy || !picked.size}>{busy ? "Creating…" : `Create bill · ${inr(total)}`}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="vb-pick">
        {group.trips.map((t) => (
          <label key={t.id} className={`vb-pickrow ${picked.has(t.id) ? "on" : ""}`}>
            <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
            <div>
              <b>{t.trip_code}</b> <span className="cb-ref">{t.trip_date || "no date"} · {t.client_name || "-"} · {(t.vehicle_label || "").split("·")[0]}</span>
            </div>
            <span className="num">{inr(t.vendor_cost)}</span>
          </label>
        ))}
      </div>
      <div className="form-grid" style={{ marginTop: 12 }}>
        <div><label className="field">Our bill number <span className="cb-ref">(blank = auto)</span></label><input className="input" value={f.bill_no} onChange={set("bill_no")} /></div>
        <div><label className="field">Vendor's invoice number</label><input className="input" value={f.vendor_invoice_no} onChange={set("vendor_invoice_no")} /></div>
        <div>
          <label className="field">Amount they claim ₹ <span className="cb-ref">(if it differs)</span></label>
          <input className="input" type="number" step="0.01" value={f.claimed_amount} onChange={set("claimed_amount")} placeholder={String(total)} />
        </div>
        <div><label className="field">Notes</label><input className="input" value={f.notes} onChange={set("notes")} /></div>
      </div>
      <div className="close-totals" style={{ marginTop: 12 }}>
        <div><span>TRIPS</span><b>{picked.size}</b></div>
        <div className="hl"><span>WE OWE</span><b>{inr(total)}</b></div>
      </div>
    </Modal>
  );
}

// One vendor bill, paid in parts: each transfer with its own date/time/UTR,
// TDS 194C (or salary = none) withheld, all tied back to the client invoice.
function PayBillModal({ bill, onClose, onDone }) {
  const { loading, data, error: loadErr, reload } = useAsync(() => api(`/corporate/vendor-bills/${bill.id}`), [bill.id]);
  const [tab, setTab] = useState("pay");
  const [plan, setPlan] = useState(null);
  const [asDefault, setAsDefault] = useState(false);
  const [f, setF] = useState({ amount: "", mode: "NEFT / RTGS", reference: "", pay_date: "", pay_time: "", tds_amount: "", paid_by_party: "company", paid_by_name: "" });
  const [proof, setProof] = useState(null);
  const [upBusy, setUpBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setPay = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const setPl = (k) => (e) => setPlan((s) => ({ ...s, [k]: e.target.value }));

  React.useEffect(() => {
    if (data?.bill && !plan) {
      const b = data.bill;
      setPlan({
        pay_type: b.pay_type || "vendor_hire", tds_section: b.tds_section || "194C",
        tds_pct: b.tds_pct != null ? String(b.tds_pct) : "1", tds_mode: b.tds_mode || "bill",
        other_ded: b.other_ded || "", taxable_base: b.taxable_base ?? "",
        client_invoice_id: b.client_invoice_id || "",
      });
    }
  }, [data, plan]);

  const upload = async (file) => {
    if (!file) return;
    setUpBusy(true); setError("");
    try {
      const fd = new FormData();
      fd.append("file", file); fd.append("owner_type", "vendor_bill");
      fd.append("owner_id", bill.id); fd.append("slot", "Payment proof (bank / UPI)");
      const r = await apiUpload("/docs", fd);
      setProof({ id: r.document.id, name: r.document.name });
    } catch (e) { setError(e.message); }
    setUpBusy(false);
  };

  if (loading || !plan) return <Modal wide title={`Pay ${bill.vendor_name}: ${bill.bill_no}`} onClose={onClose}><div className="empty">Loading…</div></Modal>;
  if (loadErr) return <Modal title="Error" onClose={onClose}><div className="error-note">{loadErr}</div></Modal>;

  const tie = data.tie, parts = data.parts || [], perPart = data.bill.tds_mode === "part";

  const savePlan = async () => {
    setBusy(true); setError("");
    try {
      await api(`/corporate/vendor-bills/${bill.id}/plan`, { method: "PATCH", body: {
        pay_type: plan.pay_type, tds_section: plan.tds_section, tds_pct: Number(plan.tds_pct) || 0,
        tds_mode: plan.tds_mode, other_ded: Number(plan.other_ded) || 0,
        taxable_base: plan.taxable_base === "" ? undefined : Number(plan.taxable_base),
        client_invoice_id: plan.client_invoice_id || null,
        set_vendor_default: asDefault,
      } });
      await reload(); setTab("pay");
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const applyDefault = () => {
    const d = data.vendor_default; if (!d) return;
    setPlan((s) => ({ ...s, pay_type: d.pay_type || "vendor_hire", tds_section: d.tds_section || "194C",
      tds_pct: String(d.tds_pct ?? 0), tds_mode: d.tds_mode || "bill" }));
  };

  const addPart = async () => {
    if (!(parseFloat(f.amount) > 0)) return setError("Enter the amount transferred.");
    if (!f.reference.trim()) return setError("UTR / reference is required.");
    setBusy(true); setError("");
    try {
      await api(`/corporate/vendor-bills/${bill.id}/pay`, { method: "POST", body: {
        amount: Number(f.amount), mode: f.mode, reference: f.reference,
        pay_date: f.pay_date || undefined, pay_time: f.pay_time || undefined,
        tds_amount: perPart ? Number(f.tds_amount) || 0 : undefined,
        paid_by_party: f.paid_by_party, paid_by_name: f.paid_by_name || undefined,
        proof_doc_id: proof?.id || null,
      } });
      setF((s) => ({ ...s, amount: "", reference: "", pay_time: "", tds_amount: "" })); setProof(null);
      await reload();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const removePart = async (partId) => {
    setBusy(true); setError("");
    try { await api(`/corporate/vendor-bills/${bill.id}/pay/${partId}`, { method: "DELETE" }); await reload(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal wide title={`Pay ${data.bill.vendor_name}: ${data.bill.bill_no}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        {tie.fully && <button className="btn" style={{ background: "var(--ok)" }} onClick={onDone}>Done ✓</button>}
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="cb-ref" style={{ marginBottom: 8 }}>
        {data.client_invoice
          ? <>Settles client invoice <b>{data.client_invoice.invoice_no}</b> · {inr(data.client_invoice.total)}</>
          : "Not linked to a client invoice yet: set it under Deductions & link."}
        {" · "}<b>{data.bill.pay_type === "salary" ? "Salary (no vendor TDS)" : `Vendor hire · ${data.bill.tds_section || "194C"} ${data.bill.tds_pct || 0}%`}</b>
      </div>

      {data.vendor_summary && (
        <>
          <div className="section-title" style={{ marginBottom: 6 }}>{data.vendor_summary.vendor_name}: all bills ({data.vendor_summary.bills})</div>
          <div className="cb-summary" style={{ background: "var(--teal-wash)" }}>
            <div><span>Total agreed</span><b>{inr(data.vendor_summary.total_agreed)}</b></div>
            <div><span>Payment done</span><b>{inr(data.vendor_summary.total_paid)}</b></div>
            {data.vendor_summary.total_tds ? <div><span>TDS withheld</span><b>{inr(data.vendor_summary.total_tds)}</b></div> : null}
            <div><span>Balance</span><b style={{ color: data.vendor_summary.balance > 1 ? "var(--bad)" : "var(--ok)" }}>{inr(data.vendor_summary.balance)}</b></div>
          </div>
        </>
      )}

      <div className="section-title" style={{ margin: "10px 0 6px" }}>This bill: {data.bill.bill_no}</div>
      <div className="cb-summary">
        <div><span>We owe</span><b>{inr(tie.owed)}</b></div>
        <div><span>TDS {data.bill.tds_section || ""}</span><b>−{inr(tie.tds)}</b></div>
        {tie.other ? <div><span>Other</span><b>−{inr(tie.other)}</b></div> : null}
        <div><span>Net payable</span><b>{inr(tie.net_payable)}</b></div>
        <div><span>Paid</span><b>{inr(tie.paid)}</b></div>
        <div><span>{tie.fully ? "Settled" : "Gap"}</span><b style={{ color: tie.fully ? "var(--ok)" : "var(--bad)" }}>{tie.fully ? "✓ 0" : inr(tie.gap)}</b></div>
      </div>

      <div className="cb-ranges" style={{ margin: "12px 0" }}>
        <button className={`ph-chip ${tab === "pay" ? "on" : ""}`} onClick={() => setTab("pay")}>Payments · {parts.length}</button>
        <button className={`ph-chip ${tab === "plan" ? "on" : ""}`} onClick={() => setTab("plan")}>Deductions &amp; link</button>
      </div>

      {tab === "plan" ? (
        <>
          <div className="form-grid">
            <div><label className="field">How do we pay this?</label>
              <select className="input" value={plan.pay_type} onChange={setPl("pay_type")}>
                <option value="vendor_hire">Vendor hire (194C TDS)</option>
                <option value="salary">Salary (no vendor TDS)</option>
              </select></div>
            <div><label className="field">TDS section</label><input className="input" value={plan.tds_section} onChange={setPl("tds_section")} /></div>
            <div><label className="field">TDS %</label>
              <select className="input" value={String(plan.tds_pct)} onChange={setPl("tds_pct")}>{["0", "1", "2"].map((v) => <option key={v} value={v}>{v}%</option>)}</select></div>
            <div><label className="field">Deduct TDS</label>
              <select className="input" value={plan.tds_mode} onChange={setPl("tds_mode")}>
                <option value="bill">Whole bill, up front</option>
                <option value="part">Per payment part</option>
              </select></div>
            <div><label className="field">Taxable base (blank = owed)</label><input className="input" type="number" value={plan.taxable_base} onChange={setPl("taxable_base")} placeholder={String(tie.owed)} /></div>
            <div><label className="field">Other deduction ₹</label><input className="input" type="number" value={plan.other_ded} onChange={setPl("other_ded")} /></div>
            <div><label className="field">Client invoice</label>
              <select className="input" value={plan.client_invoice_id} onChange={setPl("client_invoice_id")}>
                <option value="">- none -</option>
                {(data.candidate_invoices || []).map((c) => <option key={c.id} value={c.id}>{c.invoice_no} · {inr(c.total)}</option>)}
                {data.client_invoice && !(data.candidate_invoices || []).some((c) => c.id === data.client_invoice.id) &&
                  <option value={data.client_invoice.id}>{data.client_invoice.invoice_no}</option>}
              </select></div>
          </div>
          {data.vendor_default && (
            <div className="cb-ref" style={{ marginTop: 10 }}>
              {data.vendor_summary?.vendor_name}'s default: <b>{data.vendor_default.pay_type === "salary"
                ? "Salary (no vendor TDS)"
                : `${data.vendor_default.tds_section || "194C"} ${data.vendor_default.tds_pct || 0}% · ${data.vendor_default.tds_mode === "part" ? "per part" : "whole bill"}`}</b>
              <button className="btn ghost small" style={{ marginLeft: 8 }} onClick={applyDefault}>Apply to this bill</button>
            </div>
          )}
          <div className="actions" style={{ marginTop: 12, alignItems: "center" }}>
            <label className="cb-ref" style={{ display: "flex", alignItems: "center", gap: 6, marginRight: "auto", cursor: "pointer" }}>
              <input type="checkbox" checked={asDefault} onChange={(e) => setAsDefault(e.target.checked)} />
              Set as {data.vendor_summary?.vendor_name || "this vendor"}'s default (every bill)
            </label>
            <button className="btn" style={{ background: "var(--indigo)" }} onClick={savePlan} disabled={busy}>{busy ? "Saving…" : "Save plan"}</button>
          </div>
        </>
      ) : (
        <>
          <div className="table-wrap">
            <table>
              <thead><tr><th>#</th><th>Date</th><th>Time</th><th>UTR</th><th>Mode</th><th className="num">Amount</th>{perPart && <th className="num">TDS</th>}<th></th></tr></thead>
              <tbody>
                {parts.map((p) => (
                  <tr key={p.id}>
                    <td>{p.part_no}</td><td>{p.pay_date || "-"}</td><td>{p.pay_time || "-"}</td>
                    <td className="num">{p.reference || "-"}</td><td>{p.mode || "-"}</td>
                    <td className="num">{inr(p.amount)}</td>{perPart && <td className="num">{inr(p.tds_amount)}</td>}
                    <td><button className="btn ghost small" title="Remove" onClick={() => removePart(p.id)} disabled={busy}>×</button></td>
                  </tr>
                ))}
                {!parts.length && <tr><td colSpan={perPart ? 8 : 7} className="empty">No parts yet: record the first transfer below.</td></tr>}
              </tbody>
            </table>
          </div>
          {tie.fully ? (
            <div className="cb-ref" style={{ marginTop: 12, color: "var(--ok)" }}>Fully settled: the parts tie out to the net payable. TDS {inr(tie.tds)} is withheld for remittance.</div>
          ) : (
            <>
              <div className="section-title" style={{ marginTop: 14 }}>Add payment part {parts.length + 1}</div>
              <div className="form-grid">
                <div><label className="field">Amount ₹ *</label><input className="input" type="number" step="0.01" value={f.amount} onChange={setPay("amount")} placeholder={String(tie.gap)} /></div>
                <div><label className="field">Mode *</label><select className="input" value={f.mode} onChange={setPay("mode")}>{["NEFT / RTGS", "UPI", "Cash", "Cheque", "Adjustment"].map((m) => <option key={m}>{m}</option>)}</select></div>
                <div><label className="field">UTR / reference *</label><input className="input" value={f.reference} onChange={setPay("reference")} /></div>
                <div><label className="field">Date</label><input className="input" type="date" value={f.pay_date} onChange={setPay("pay_date")} /></div>
                <div><label className="field">Time</label><input className="input" type="time" value={f.pay_time} onChange={setPay("pay_time")} /></div>
                {perPart && <div><label className="field">TDS this part ₹</label><input className="input" type="number" value={f.tds_amount} onChange={setPay("tds_amount")} /></div>}
                <div><label className="field">Paid by</label>
                  <select className="input" value={f.paid_by_party} onChange={setPay("paid_by_party")}>
                    {[["company", "The company"], ["owner", "The owner"], ["employee", "An employee"], ["other", "Someone else"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select></div>
                {f.paid_by_party !== "company" && <div><label className="field">Who exactly?</label><input className="input" value={f.paid_by_name} onChange={setPay("paid_by_name")} /></div>}
              </div>
              <div className="pay-proof" style={{ marginTop: 10 }}>
                <div><b>Payment proof</b><div className="cb-ref">{proof ? `${proof.name} · stored` : "bank / UPI screenshot"}</div></div>
                <label className="btn small" style={{ cursor: "pointer" }}>{upBusy ? "Uploading…" : proof ? "Replace" : "Choose file"}
                  <input type="file" accept="image/*,application/pdf" style={{ display: "none" }} disabled={upBusy} onChange={(e) => upload(e.target.files?.[0])} /></label>
              </div>
              <div className="actions" style={{ marginTop: 12 }}>
                <button className="btn" style={{ background: "var(--indigo)" }} onClick={addPart} disabled={busy}>{busy ? "Recording…" : "Record this transfer"}</button>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}

function VendorInvoiceModal({ bill, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [f, setF] = useState({ vendor_invoice_no: bill.vendor_invoice_no || "", claimed_amount: bill.claimed_amount ?? "" });

  const upload = async (file) => {
    if (!file) return;
    setBusy(true); setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("owner_type", "vendor_bill");
      fd.append("owner_id", bill.id);
      fd.append("slot", "Vendor invoice");
      if (f.vendor_invoice_no) fd.append("doc_no", f.vendor_invoice_no);
      const r = await apiUpload("/docs", fd);
      await api(`/corporate/vendor-bills/${bill.id}`, {
        method: "PATCH",
        body: { invoice_doc_id: r.document.id, vendor_invoice_no: f.vendor_invoice_no || null, claimed_amount: f.claimed_amount },
      });
      onDone();
    } catch (e) { setError(e.message); setBusy(false); }
  };

  return (
    <Modal title={`Vendor's invoice: ${bill.bill_no}`} onClose={onClose}
      actions={<button className="btn ghost" onClick={onClose}>Close</button>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="form-grid">
        <div><label className="field">Their invoice number</label><input className="input" value={f.vendor_invoice_no} onChange={(e) => setF((s) => ({ ...s, vendor_invoice_no: e.target.value }))} /></div>
        <div><label className="field">Amount they claim ₹</label><input className="input" type="number" step="0.01" value={f.claimed_amount} onChange={(e) => setF((s) => ({ ...s, claimed_amount: e.target.value }))} placeholder={String(bill.amount)} /></div>
      </div>
      <div className="pay-proof" style={{ marginTop: 12 }}>
        <div><b>Invoice file</b><div className="cb-ref">PDF or scan: filed against this bill</div></div>
        <label className="btn small" style={{ background: "#0b8f80", cursor: "pointer" }}>
          {busy ? "Uploading…" : "Choose file"}
          <input type="file" accept="image/*,application/pdf" style={{ display: "none" }} disabled={busy} onChange={(e) => upload(e.target.files?.[0])} />
        </label>
      </div>
    </Modal>
  );
}

/* ═══════════ REIMBURSEMENTS: what the company owes a person ═══════════ */
function Reimbursements() {
  const { loading, data, error, reload } = useAsync(() => api("/corporate/reimbursements"), []);
  const [settleFor, setSettleFor] = useState(null);
  if (loading) return <div className="empty">Loading reimbursements…</div>;
  if (error) return <div className="error-note">{error}</div>;
  const rows = data.reimbursements || [];

  return (
    <>
      <div className="stat-row">
        <div className="stat accent"><div className="k">Owed to people</div><div className="v">{inr(data.outstanding)}</div></div>
        <div className="stat"><div className="k">Records</div><div className="v">{rows.length}</div></div>
      </div>
      <div className="cb-ref" style={{ marginBottom: 10 }}>
        Money a person put in: a driver paying a toll, an employee paying a vendor in cash. It is company expense, and it stays here until it is paid back.
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Paid by</th><th>Trip</th><th className="num">Amount</th><th>Mode / ref</th><th>When</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><b>{r.paid_by_name || "-"}</b><div className="cb-ref">{r.paid_by_party}</div></td>
                <td>{r.trip ? <>{r.trip.trip_code}<div className="cb-ref">{r.trip.guest_name || ""}</div></> : "-"}</td>
                <td className="num">{inr(r.amount)}</td>
                <td>{[r.mode, r.reference].filter(Boolean).join(" · ") || "-"}</td>
                <td>{(r.paid_at || "").slice(0, 10) || "-"}</td>
                <td>{r.reimbursed_at
                  ? <><span className="pill ok">Reimbursed</span><div className="cb-ref">{r.reimburse_ref}</div></>
                  : <span className="pill bad">Owed back</span>}</td>
                <td>{!r.reimbursed_at && <button className="btn small" onClick={() => setSettleFor(r)}>Settle</button>}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="empty">Nobody is out of pocket: every payment so far was made by the company.</td></tr>}
          </tbody>
        </table>
      </div>
      {settleFor && <SettleModal row={settleFor} onClose={() => setSettleFor(null)} onDone={() => { setSettleFor(null); reload(); }} />}
    </>
  );
}

function SettleModal({ row, onClose, onDone }) {
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true); setError("");
    try { await api(`/corporate/reimbursements/${row.id}/settle`, { method: "POST", body: { reference: ref } }); onDone(); }
    catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Reimburse ${row.paid_by_name || "-"}: ${inr(row.amount)}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={submit} disabled={busy || !ref.trim()}>{busy ? "Saving…" : "Mark reimbursed"}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="cb-ref" style={{ marginBottom: 10 }}>
        {row.paid_by_name} paid {inr(row.amount)} on {row.trip?.trip_code || "a trip"}{row.mode ? ` by ${row.mode}` : ""}.
      </div>
      <label className="field">UTR / reference of the reimbursement *</label>
      <input className="input" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="how the money went back to them" />
    </Modal>
  );
}

function PayoutModal({ recon, onClose, onDone }) {
  const balance = Math.max(0, (recon.due || 0) - (recon.paid || 0));
  const [amount, setAmount] = useState(balance ? String(balance) : "");
  const [ref, setRef] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError("");
    try { await api(`/corporate/vendor-recon/${recon.id}/payout`, { method: "POST", body: { amount: Number(amount), payout_ref: ref || undefined } }); onDone(); }
    catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Record payout: ${recon.code} · ${recon.vendor_name}`} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Close</button><button className="btn" onClick={submit} disabled={busy || !amount}>{busy ? "Saving…" : "Record payout"}</button></>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div style={{ marginBottom: 12, fontSize: 13, color: "var(--ink-soft)" }}>Due {inr(recon.due)} · paid {inr(recon.paid)} · balance {inr(balance)}</div>
      <div className="form-grid">
        <div><label className="field">Payout amount ₹</label><input className="input" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div><label className="field">Payout ref (UTR)</label><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="PAY-4482" /></div>
      </div>
    </Modal>
  );
}

function DisputeModal({ recon, onClose, onDone }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { await api(`/corporate/vendor-recon/${recon.id}/dispute`, { method: "POST", body: { dispute_note: note } }); onDone(); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={`Raise dispute: ${recon.code}`} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Close</button><button className="btn danger" onClick={submit} disabled={busy || !note}>{busy ? "Saving…" : "Mark disputed"}</button></>}>
      <label className="field">Dispute note</label>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. short ₹5,700 vs vendor invoice" />
    </Modal>
  );
}

/* ═══════════════ TDS Payable: 194C / 192 we deducted from vendors ═══════════════ */
function TdsPayable() {
  const { loading, data, error, reload } = useAsync(() => api("/corporate/tds-payable"), []);
  const [remitFor, setRemitFor] = useState(null);
  const [openMonth, setOpenMonth] = useState("");
  const [busy, setBusy] = useState("");

  if (loading) return <div className="empty">Loading TDS…</div>;
  if (error) return <div className="error-note">{error}</div>;
  const { periods, challans, totals } = data;

  const undo = async (id) => {
    setBusy(id);
    try { await api(`/corporate/tds-payable/remit/${id}`, { method: "DELETE" }); await reload(); }
    finally { setBusy(""); }
  };

  return (
    <>
      <div className="stat-row">
        <div className="stat"><div className="k">TDS withheld</div><div className="v">{inr(totals.withheld)}</div></div>
        <div className="stat"><div className="k">Remitted</div><div className="v">{inr(totals.remitted)}</div></div>
        <div className="stat accent"><div className="k">Outstanding</div><div className="v" style={{ color: totals.outstanding > 0 ? "var(--bad)" : "var(--ok)" }}>{inr(totals.outstanding)}</div></div>
      </div>

      <div className="cb-ref" style={{ margin: "6px 0 12px" }}>
        194C (cab vendors) / 192 (salary) deducted by us. Deposit each month's TDS by the 7th of the next month, then record the challan here.
      </div>

      <div className="section-title">By month</div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Month</th><th>Section</th><th className="num">Withheld</th><th className="num">Remitted</th><th className="num">Outstanding</th><th>Due by</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {periods.map((p) => {
              const k = `${p.month}|${p.section}`;
              const on = openMonth === k;
              return (
                <React.Fragment key={k}>
                  <tr>
                    <td><b>{p.month}</b></td>
                    <td>{p.section}{p.accrued_only ? <span className="cb-ref"> · accrued</span> : null}</td>
                    <td className="num">{inr(p.withheld)}</td>
                    <td className="num">{inr(p.remitted)}</td>
                    <td className="num" style={{ color: p.outstanding > 0 ? "var(--bad)" : "var(--ok)" }}>{inr(p.outstanding)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{p.due_date || "-"}</td>
                    <td><span className={`pill ${p.status === "paid" ? "ok" : p.status === "part" ? "warn" : "bad"}`}>{p.status}</span></td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button className="btn ghost small" onClick={() => setOpenMonth(on ? "" : k)}>{on ? "Hide" : `${p.lines.length} line${p.lines.length === 1 ? "" : "s"}`}</button>
                      {p.outstanding > 0 && <button className="btn small" style={{ background: "var(--indigo)", marginLeft: 6 }} onClick={() => setRemitFor(p)}>Record challan</button>}
                    </td>
                  </tr>
                  {on && (
                    <tr><td colSpan={8} style={{ background: "#f8fafc" }}>
                      <table style={{ margin: 0 }}>
                        <thead><tr><th>Date</th><th>Vendor</th><th>Bill</th><th className="num">TDS</th></tr></thead>
                        <tbody>{p.lines.map((l, i) => (
                          <tr key={i}><td>{l.date || "-"}</td><td>{l.vendor || "-"}</td><td>{l.bill_no || "-"}{l.deducted ? "" : <span className="cb-ref"> · bill not yet paid</span>}</td><td className="num">{inr(l.amount)}</td></tr>
                        ))}</tbody>
                      </table>
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}
            {!periods.length && <tr><td colSpan={8} className="empty">No TDS withheld yet: set 194C on a vendor bill and record a payment.</td></tr>}
          </tbody>
        </table>
      </div>

      {challans.length > 0 && (
        <>
          <div className="section-title" style={{ marginTop: 20 }}>Challans recorded</div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Paid on</th><th>Month</th><th>Section</th><th>Challan / CIN</th><th>BSR</th><th className="num">Amount</th><th></th></tr></thead>
              <tbody>{challans.map((c) => (
                <tr key={c.id}>
                  <td>{c.paid_date || "-"}</td><td>{c.period_month}</td><td>{c.section}</td>
                  <td>{c.challan_no || "-"}</td><td>{c.bsr_code || "-"}</td><td className="num">{inr(c.amount)}</td>
                  <td><button className="btn ghost small" title="Remove" disabled={busy === c.id} onClick={() => undo(c.id)}>×</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}

      {remitFor && <RemitModal period={remitFor} onClose={() => setRemitFor(null)} onDone={() => { setRemitFor(null); reload(); }} />}
    </>
  );
}

function RemitModal({ period, onClose, onDone }) {
  const [f, setF] = useState({ amount: String(period.outstanding || ""), challan_no: "", bsr_code: "", paid_date: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const submit = async () => {
    if (!(parseFloat(f.amount) > 0)) return setError("Enter the amount remitted.");
    setBusy(true); setError("");
    try {
      await api("/corporate/tds-payable/remit", { method: "POST", body: {
        period_month: period.month, section: period.section, amount: Number(f.amount),
        challan_no: f.challan_no || undefined, bsr_code: f.bsr_code || undefined,
        paid_date: f.paid_date || undefined, note: f.note || undefined,
      } });
      onDone();
    } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Record TDS challan: ${period.month} · ${period.section}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: "var(--indigo)" }} onClick={submit} disabled={busy}>{busy ? "Saving…" : "Record challan"}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="cb-ref" style={{ marginBottom: 10 }}>Outstanding for {period.month} · {period.section}: <b>{inr(period.outstanding)}</b> (due {period.due_date}).</div>
      <div className="form-grid">
        <div><label className="field">Amount ₹ *</label><input className="input" type="number" step="0.01" value={f.amount} onChange={set("amount")} /></div>
        <div><label className="field">Challan / CIN</label><input className="input" value={f.challan_no} onChange={set("challan_no")} /></div>
        <div><label className="field">BSR code</label><input className="input" value={f.bsr_code} onChange={set("bsr_code")} /></div>
        <div><label className="field">Paid on</label><input className="input" type="date" value={f.paid_date} onChange={set("paid_date")} /></div>
      </div>
    </Modal>
  );
}
