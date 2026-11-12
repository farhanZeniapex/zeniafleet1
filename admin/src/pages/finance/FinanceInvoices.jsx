import React, { useMemo, useState } from "react";
import { api, inr, openPdf } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

/**
 * ZENIA FINANCE F2: GST documents raised over trips.
 *
 * One screen, three jobs: see who has un-invoiced trips, raise the document
 * (tax invoice / bill of supply / proforma, RCM decided by the client's GST
 * profile), and manage what's issued: PDF, credit/debit notes, lock-after-
 * filing, cancel. During the parallel run Zoho stays the statutory books;
 * the banner says so, so nobody files from here by habit.
 */
const EM = "#047857";
const num = (n) => { const v = Math.round(Number(n) || 0); return v === 0 ? "₹0" : inr(v); };
const td = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
const dmy = (v) => (v ? new Date(v).toLocaleDateString("en-GB") : "-");

const DOC_LABEL = {
  tax_invoice: "Tax Invoice", bill_of_supply: "Bill of Supply", proforma: "Proforma",
  credit_note: "Credit Note", debit_note: "Debit Note",
};
const DOC_TONE = { proforma: "warn", credit_note: "bad", debit_note: "warn" };

function useIsMaster() {
  return useMemo(() => {
    try {
      const u = JSON.parse(localStorage.getItem("fleet_ops_user") || "{}");
      return ["org_owner", "org_admin", "platform_admin"].includes(u.role)
        || u.is_admin_role || u.role_key === "super" || /super admin/i.test(u.roleLabel || "");
    } catch { return false; }
  }, []);
}

/* -------------------------------------------------- raise-invoice wizard --- */
function RaiseModal({ row, onClose, onDone }) {
  const { data } = useAsync(() => api(`/corporate/trips?client_id=${row.client_id}`), [row.client_id]);
  const { data: regData, reload: reloadRegs } = useAsync(
    () => api(`/corporate/clients/${row.client_id}/gst-registrations`), [row.client_id]);
  const regs = regData?.registrations || [];
  const billableTrips = useMemo(
    () => (data?.trips || []).filter((t) => !t.invoice_id && !t.archived_at
      && ["completed", "billed", "settled"].includes(t.status)
      && Number(t.final_client_billing ?? t.client_billing) > 0),
    [data]);
  const [sel, setSel] = useState(null); // null = all
  const [docType, setDocType] = useState("tax_invoice");
  const [invDate, setInvDate] = useState(new Date().toISOString().slice(0, 10));
  const [period, setPeriod] = useState(new Date().toLocaleString("en-US", { month: "short", year: "numeric" }));
  const [gst, setGst] = useState({ gstin: row.gstin || "", home_state: row.home_state || "", rcm: !!row.rcm });
  const [regId, setRegId] = useState(null);       // null = first/default registration
  const [addReg, setAddReg] = useState(false);
  const [newReg, setNewReg] = useState({ gstin: "", label: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const chosenReg = regs.find((r) => r.id === (regId ?? regs[0]?.id)) || null;
  const saveReg = async () => {
    setErr("");
    try {
      const r = await api(`/corporate/clients/${row.client_id}/gst-registrations`, {
        method: "POST", body: { gstin: newReg.gstin, label: newReg.label || undefined },
      });
      setAddReg(false); setNewReg({ gstin: "", label: "" });
      setRegId(r.registration.id); reloadRegs();
    } catch (e) { setErr(e.message); }
  };

  const chosen = billableTrips.filter((t) => !sel || sel.has(t.id));
  const amt = (t) => Number(t.final_client_billing ?? t.client_billing) || 0;
  const subtotal = chosen.reduce((s, t) => s + amt(t), 0);
  const pct = docType === "bill_of_supply" || gst.rcm ? 0 : Number(chosen[0]?.gst_pct ?? 5);
  const tax = Math.round(subtotal * pct) / 100;
  const grand = Math.round(subtotal + tax);
  const roundOff = Math.round((grand - subtotal - tax) * 100) / 100;
  const toggle = (id) => {
    const next = new Set(sel || billableTrips.map((t) => t.id));
    next.has(id) ? next.delete(id) : next.add(id);
    setSel(next);
  };

  const issue = async () => {
    setBusy(true); setErr("");
    try {
      // the RCM decision is part of the document: save it first so the issue
      // uses what the screen shows (GSTIN comes from the chosen registration)
      await api(`/corporate/clients/${row.client_id}/gst`, {
        method: "PATCH",
        body: regs.length ? { rcm: gst.rcm } : gst,
      });
      const r = await api("/corporate/invoices", {
        method: "POST",
        body: {
          client_id: row.client_id, doc_type: docType, invoice_date: invDate, period_label: period,
          trip_ids: sel ? [...sel] : undefined,
          gst_reg_id: chosenReg?.id,
        },
      });
      onDone(r.invoice);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={`Raise · ${row.client_name}`} onClose={onClose} wide>
      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 16 }}>
        <div>
          <div className="section-title" style={{ marginTop: 0 }}>Trips ({chosen.length} of {billableTrips.length} selected)</div>
          <div style={{ maxHeight: 300, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 8 }}>
            <table className="table small">
              <tbody>
                {billableTrips.map((t) => {
                  const on = !sel || sel.has(t.id);
                  return (
                    <tr key={t.id} style={{ opacity: on ? 1 : 0.45, cursor: "pointer" }} onClick={() => toggle(t.id)}>
                      <td style={{ width: 26 }}><input type="checkbox" readOnly checked={on} /></td>
                      <td>{t.trip_code}<div className="cb-ref">{dmy(t.trip_date)} · {t.guest_name || "-"}</div></td>
                      <td>{t.vehicle_class || "-"}<div className="cb-ref">{t.state || ""}</div></td>
                      <td style={td}>{num(amt(t))}</td>
                    </tr>
                  );
                })}
                {!billableTrips.length && <tr><td style={{ padding: 14, color: "var(--ink-faint)" }}>No billable trips: bill or complete them first.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="section-title">Bill to which GST registration? <span style={{ fontWeight: 400, color: "var(--ink-faint)" }}>(one company holds one GSTIN per state: the CGST/SGST-vs-IGST split follows the one you pick)</span></div>
          {regs.length > 0 ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <select className="input" style={{ flex: 1 }} value={regId ?? regs[0]?.id} onChange={(e) => setRegId(Number(e.target.value))}>
                {regs.map((r) => (
                  <option key={r.id} value={r.id}>{r.gstin} · {r.state}{r.label && r.label !== r.state ? ` · ${r.label}` : ""}</option>
                ))}
              </select>
              <button className="btn ghost small" onClick={() => setAddReg(!addReg)}>+ GSTIN</button>
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label className="field"><span>GSTIN</span>
                <input className="input" value={gst.gstin} placeholder="24XXXXXXXXXXXZH" onChange={(e) => setGst({ ...gst, gstin: e.target.value.toUpperCase() })} /></label>
              <label className="field"><span>Home state (place of supply)</span>
                <input className="input" value={gst.home_state} placeholder="Gujarat" onChange={(e) => setGst({ ...gst, home_state: e.target.value })} /></label>
            </div>
          )}
          {addReg && (
            <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "flex-end" }}>
              <label className="field" style={{ flex: 1 }}><span>New GSTIN (state auto-detected from the first 2 digits)</span>
                <input className="input" value={newReg.gstin} placeholder="21XXXXXXXXXXXZY"
                  onChange={(e) => setNewReg({ ...newReg, gstin: e.target.value.toUpperCase() })} /></label>
              <label className="field" style={{ width: 130 }}><span>Label</span>
                <input className="input" value={newReg.label} placeholder="Odisha site" onChange={(e) => setNewReg({ ...newReg, label: e.target.value })} /></label>
              <button className="btn primary small" onClick={saveReg}>Save</button>
            </div>
          )}
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 8, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={gst.rcm} onChange={(e) => setGst({ ...gst, rcm: e.target.checked })} style={{ marginTop: 2 }} />
            <span><b>Reverse charge (RCM)</b>, body corporate client: our invoice carries <b>no tax</b>;
              the client pays GST @5% to the government themselves (Notif. 13/2017).</span>
          </label>
        </div>

        <div>
          <div className="section-title" style={{ marginTop: 0 }}>Document</div>
          <label className="field"><span>Type</span>
            <select className="input" value={docType} onChange={(e) => setDocType(e.target.value)}>
              <option value="tax_invoice">Tax Invoice (statutory series)</option>
              <option value="bill_of_supply">Bill of Supply (no tax)</option>
              <option value="proforma">Proforma (PF series, posts nothing)</option>
            </select></label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label className="field"><span>Invoice date</span>
              <input className="input" type="date" value={invDate} onChange={(e) => setInvDate(e.target.value)} /></label>
            <label className="field"><span>Period</span>
              <input className="input" value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
          </div>

          <div className="card" style={{ marginTop: 12, fontVariantNumeric: "tabular-nums" }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}><span>Taxable value</span><b>{inr(subtotal)}</b></div>
            {gst.rcm
              ? <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", color: "#8a6d1a" }}><span>GST</span><b>RCM: payable by client</b></div>
              : <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}><span>GST @{pct}%{chosenReg ? ` · POS ${chosenReg.state}` : ""}</span><b>{inr(tax)}</b></div>}
            {roundOff !== 0 && <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}><span>Round off</span><b>{roundOff > 0 ? "+" : ""}{roundOff.toFixed(2)}</b></div>}
            <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderTop: "1px solid var(--line)", fontSize: 16 }}>
              <span><b>Total</b></span><b style={{ color: EM }}>{inr(grand)}</b>
            </div>
            <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 4 }}>
              CGST+SGST vs IGST is decided at issue from the place of supply; the exact split is on the document.
            </div>
          </div>

          {err && <div className="pill bad" style={{ marginTop: 10 }}>{err}</div>}
          <button className="btn primary" style={{ marginTop: 12, width: "100%" }} disabled={busy || !chosen.length} onClick={issue}>
            {busy ? "Issuing…" : docType === "proforma" ? `Create proforma · ${inr(grand)}` : `Issue · ${inr(grand)}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* --------------------------------------------------------- note modal ------ */
function NoteModal({ inv, onClose, onDone }) {
  const [kind, setKind] = useState("credit");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try {
      await api(`/corporate/invoices/${inv.id}/note`, { method: "POST", body: { kind, amount: parseFloat(amount), reason } });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Note against ${inv.invoice_no}`} onClose={onClose}>
      <label className="field"><span>Kind</span>
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="credit">Credit note: reduce what the client owes</option>
          <option value="debit">Debit note: charge the client more</option>
        </select></label>
      <label className="field"><span>Taxable amount (₹): tax follows the invoice's own split</span>
        <input className="input" type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="field"><span>Reason (goes to GSTR-1)</span>
        <input className="input" value={reason} placeholder="Rate difference / trip disputed / …" onChange={(e) => setReason(e.target.value)} /></label>
      {err && <div className="pill bad" style={{ marginTop: 8 }}>{err}</div>}
      <button className="btn primary" style={{ marginTop: 12 }} disabled={busy} onClick={go}>{busy ? "Posting…" : "Issue note"}</button>
    </Modal>
  );
}

/* ------------------------------------------------------- detail drawer ----- */
function DetailModal({ id, onClose }) {
  const { data } = useAsync(() => api(`/corporate/invoices/${id}`), [id]);
  const inv = data?.invoice;
  if (!inv) return <Modal title="Invoice" onClose={onClose}><div style={{ padding: 20, color: "var(--ink-faint)" }}>Loading…</div></Modal>;
  return (
    <Modal title={`${DOC_LABEL[inv.doc_type] || "Invoice"} ${inv.invoice_no}`} onClose={onClose} wide>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <span className="pill">{inv.customer?.name}</span>
        <span className="pill">{dmy(inv.invoice_date || inv.issued_at)} · {inv.period_label}</span>
        {inv.rcm ? <span className="pill warn">RCM: tax payable by recipient</span> : null}
        {inv.locked ? <span className="pill bad">LOCKED (filed) {inv.locked_by ? `by ${inv.locked_by}` : ""}</span> : null}
        {inv.place_of_supply ? <span className="pill">POS: {inv.place_of_supply}</span> : null}
      </div>
      <table className="table small">
        <thead><tr><th>Trip</th><th>Date</th><th>SAC</th><th style={td}>Km</th><th style={td}>Amount</th></tr></thead>
        <tbody>
          {(inv.corporate_invoice_lines || []).map((l) => (
            <tr key={l.id}>
              <td style={{ maxWidth: 340 }}>{l.description}</td>
              <td>{dmy(l.trip_date)}</td><td>{l.sac}</td>
              <td style={td}>{l.qty ?? "-"}</td><td style={td}>{inr(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
        <table style={{ fontVariantNumeric: "tabular-nums", fontSize: 13.5 }}>
          <tbody>
            <tr><td style={{ paddingRight: 24 }}>Taxable</td><td style={td}>{inr(inv.subtotal)}</td></tr>
            {inv.cgst > 0 && <tr><td>CGST</td><td style={td}>{inr(inv.cgst)}</td></tr>}
            {inv.sgst > 0 && <tr><td>SGST</td><td style={td}>{inr(inv.sgst)}</td></tr>}
            {inv.igst > 0 && <tr><td>IGST</td><td style={td}>{inr(inv.igst)}</td></tr>}
            {Number(inv.round_off) !== 0 && <tr><td>Round off</td><td style={td}>{Number(inv.round_off).toFixed(2)}</td></tr>}
            <tr style={{ fontWeight: 700 }}><td>Total</td><td style={{ ...td, color: EM }}>{inr(inv.total)}</td></tr>
          </tbody>
        </table>
      </div>
      {(data?.notes || []).length > 0 && (
        <>
          <div className="section-title">Notes against this invoice</div>
          {(data.notes).map((n) => (
            <div key={n.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
              <span>{DOC_LABEL[n.doc_type]} <b>{n.invoice_no}</b> · {n.reason}</span>
              <b>{inr(n.total)}</b>
            </div>
          ))}
        </>
      )}
      {(inv.revisions || []).length > 0 && (
        <>
          <div className="section-title">Revision history</div>
          {(inv.revisions).map((r, i) => (
            <div key={i} style={{ fontSize: 12.5, color: "var(--ink-soft)", padding: "3px 0" }}>
              {new Date(r.at).toLocaleString("en-GB")} · {r.by} · {Object.entries(r.patch).map(([k, v]) => `${k} → ${v}`).join(", ")}
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------- screen ------ */
export default function FinanceInvoices() {
  const { data, reload } = useAsync(() => api("/corporate/invoices"), []);
  const isMaster = useIsMaster();
  const [raise, setRaise] = useState(null);
  const [note, setNote] = useState(null);
  const [detail, setDetail] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [err, setErr] = useState("");

  const act = async (id, path, confirmMsg) => {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setBusyId(id); setErr("");
    try { await api(`/corporate/invoices/${id}/${path}`, { method: "POST", body: {} }); reload(); }
    catch (e) { setErr(e.message); }
    finally { setBusyId(null); }
  };

  const invoices = data?.invoices || [];
  const open = invoices.filter((i) => ["issued", "partially_paid", "overdue"].includes(i.status) && !["proforma", "credit_note", "debit_note"].includes(i.doc_type || "tax_invoice"));

  return (
    <>
      <div className="page-head">
        <div><h1>Invoices</h1><div className="sub">GST documents over trips · consolidated & monthly · F2</div></div>
      </div>
      <div className="card" style={{ background: "#fffbeb", border: "1px solid #f2e2b3", fontSize: 12.5, color: "#8a6d1a", marginBottom: 14 }}>
        <b>Parallel run:</b> Zoho Books (org 60032384610) remains the statutory books of record.
        Documents issued here post to Zenia's own ledger; file GST from Zoho until the cutover is announced.
      </div>
      <div className="stat-row">
        <div className="stat"><div className="k">Open receivable (invoiced)</div><div className="v">{num(data?.receivable)}</div></div>
        <div className="stat"><div className="k">Documents issued</div><div className="v">{invoices.filter((i) => i.status !== "cancelled").length}</div></div>
        <div className="stat"><div className="k">Locked (filed)</div><div className="v">{invoices.filter((i) => i.locked).length}</div></div>
        <div className="stat accent"><div className="k">Clients with billable trips</div><div className="v">{(data?.billable || []).length}</div></div>
      </div>

      {(data?.billable || []).length > 0 && (
        <>
          <div className="section-title">Ready to invoice</div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
            {(data.billable).map((b) => (
              <div key={b.client_id} className="card" style={{ minWidth: 240, flex: "0 1 300px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <b style={{ fontSize: 14 }}>{b.client_name}</b>
                  {b.rcm ? <span className="pill warn" style={{ fontSize: 10 }}>RCM</span> : null}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--ink-soft)", margin: "4px 0 8px" }}>
                  {b.trip_count} trip{b.trip_count > 1 ? "s" : ""} · taxable {num(b.subtotal)}{b.gst ? ` · GST ${num(b.gst)}` : " · no tax (RCM)"}
                </div>
                <button className="btn primary small" onClick={() => setRaise(b)}>Raise invoice · {num(b.total)}</button>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="section-title">Issued documents</div>
      {err && <div className="pill bad" style={{ marginBottom: 8 }}>{err}</div>}
      <table className="table">
        <thead><tr>
          <th>No</th><th>Type</th><th>Client</th><th>Date</th><th>Period</th>
          <th style={td}>Taxable</th><th style={td}>Tax</th><th style={td}>Total</th><th>Status</th><th></th>
        </tr></thead>
        <tbody>
          {invoices.map((i) => {
            const dt = i.doc_type || "tax_invoice";
            return (
              <tr key={i.id} style={i.status === "cancelled" ? { opacity: 0.5 } : undefined}>
                <td><a style={{ cursor: "pointer", color: EM, fontWeight: 600 }} onClick={() => setDetail(i.id)}>{i.invoice_no}</a></td>
                <td><span className={`pill ${DOC_TONE[dt] || ""}`} style={{ fontSize: 10.5 }}>{DOC_LABEL[dt]}</span>{i.rcm ? <span className="cb-ref"> RCM</span> : null}</td>
                <td>{i.customer?.name || i.client_id}</td>
                <td>{dmy(i.invoice_date || i.issued_at)}</td>
                <td>{i.period_label}</td>
                <td style={td}>{num(i.subtotal)}</td>
                <td style={td}>{num(i.gst)}</td>
                <td style={{ ...td, fontWeight: 700 }}>{num(i.total)}</td>
                <td>
                  {i.locked
                    ? <span className="pill bad">🔒 filed</span>
                    : <span className={`pill ${i.status === "cancelled" ? "" : "ok"}`}>{i.status}</span>}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button className="btn ghost small" onClick={() => openPdf(`/corporate/invoices/${i.id}/pdf`)}>PDF</button>
                  {isMaster && !i.locked && i.status !== "cancelled" && !["proforma", "credit_note", "debit_note"].includes(dt) && (
                    <>
                      <button className="btn ghost small" disabled={busyId === i.id} onClick={() => setNote(i)}>Note</button>
                      <button className="btn ghost small" disabled={busyId === i.id}
                        onClick={() => act(i.id, "lock", `Lock ${i.invoice_no}? After filing this is one-way: the document and its journal become immutable.`)}>Lock</button>
                      <button className="btn ghost small danger" disabled={busyId === i.id}
                        onClick={() => act(i.id, "cancel", `Cancel ${i.invoice_no}? Its journal is withdrawn and the trips become invoicable again.`)}>Cancel</button>
                    </>
                  )}
                  {isMaster && !i.locked && i.status !== "cancelled" && dt === "proforma" && (
                    <button className="btn ghost small danger" disabled={busyId === i.id}
                      onClick={() => act(i.id, "cancel", `Cancel proforma ${i.invoice_no}?`)}>Cancel</button>
                  )}
                </td>
              </tr>
            );
          })}
          {!invoices.length && <tr><td colSpan={10} style={{ padding: 20, color: "var(--ink-faint)" }}>No documents yet: raise the first one from a "Ready to invoice" card above.</td></tr>}
        </tbody>
      </table>

      {raise && <RaiseModal row={raise} onClose={() => setRaise(null)} onDone={() => { setRaise(null); reload(); }} />}
      {note && <NoteModal inv={note} onClose={() => setNote(null)} onDone={() => { setNote(null); reload(); }} />}
      {detail && <DetailModal id={detail} onClose={() => setDetail(null)} />}
    </>
  );
}
