import React, { useMemo, useState } from "react";
import { api, inr } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";

const STATUS_TONE = {
  issued: "info", partially_paid: "warn", paid: "ok", overdue: "bad",
  draft: "muted", proforma: "muted", cancelled: "bad", credit_note: "warn", debit_note: "warn",
};
const DOC_TYPES = [
  { v: "tax_invoice", label: "Tax Invoice" },
  { v: "proforma", label: "Proforma (estimate)" },
  { v: "bill_of_supply", label: "Bill of Supply" },
];

/**
 * SaaS-configurable GST treatment of reimbursed charges. Toll & parking are
 * pass-through by default (no GST); each is a switch so a new tenant can be set
 * up however they bill. This is the reusable settings block that the onboarding
 * flow will also carry.
 */
function ChargeTaxRules() {
  const { data, reload } = useAsync(() => api("/corporate/settings/tax-rules"), []);
  const [saving, setSaving] = useState("");
  const [open, setOpen] = useState(false);
  const r = data?.rules;
  const toggle = async (key, val) => {
    setSaving(key);
    try { await api("/corporate/settings/tax-rules", { method: "PATCH", body: { [key]: val } }); reload(); }
    catch (e) { window.alert(e.message); }
    setSaving("");
  };
  const saveGst = async (val) => {
    setSaving("gst_pct");
    try { await api("/corporate/settings/tax-rules", { method: "PATCH", body: { gst_pct: Number(val) } }); reload(); }
    catch (e) { window.alert(e.message); }
    setSaving("");
  };
  if (!r) return null;
  const rows = [
    ["gst_on_toll", "Toll", "Actuals paid at the plaza: usually a reimbursement (no GST)"],
    ["gst_on_parking", "Parking", "Actuals paid on the ground: usually a reimbursement (no GST)"],
    ["gst_on_other", "Other charges", "Miscellaneous: taxed by default"],
  ];
  return (
    <div className="card" style={{ marginBottom: 12, padding: "12px 16px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }} onClick={() => setOpen((o) => !o)}>
        <div>
          <b style={{ fontSize: 13.5 }}>Tax rules · what carries GST</b>
          <div className="sub" style={{ fontSize: 12 }}>
            GST {r.gst_pct}% on fare &amp; driver allowance · toll {r.gst_on_toll ? "taxed" : "no GST"} · parking {r.gst_on_parking ? "taxed" : "no GST"} · other {r.gst_on_other ? "taxed" : "no GST"}
          </div>
        </div>
        <span className="cb-ref">{open ? "▲ hide" : "▼ edit"}</span>
      </div>
      {open && (
        <div style={{ marginTop: 12, borderTop: "1px solid var(--rule)", paddingTop: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <label className="field" style={{ margin: 0 }}>GST rate (%)</label>
            <input className="input" style={{ width: 90 }} defaultValue={r.gst_pct} inputMode="decimal"
              onBlur={(e) => { if (Number(e.target.value) !== Number(r.gst_pct)) saveGst(e.target.value); }} />
            {saving === "gst_pct" && <span className="cb-ref">saving…</span>}
          </div>
          {rows.map(([key, label, hint]) => (
            <label key={key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--rule)", cursor: "pointer" }}>
              <input type="checkbox" checked={!!r[key]} disabled={saving === key} onChange={(e) => toggle(key, e.target.checked)} style={{ width: 16, height: 16 }} />
              <span>
                <b style={{ fontSize: 13 }}>Charge GST on {label}</b>
                <div className="cb-ref" style={{ fontSize: 11.5 }}>{hint} · currently <b>{r[key] ? "GST applies" : "no GST (reimbursement)"}</b></div>
              </span>
            </label>
          ))}
          <div className="cb-ref" style={{ marginTop: 8, fontSize: 11 }}>Applies to new duty slips and invoices. Toll/parking left unticked are added to the total but never taxed.</div>
        </div>
      )}
    </div>
  );
}

export default function CorporateInvoicing() {
  const { loading, data, error, reload } = useAsync(() => api("/corporate/invoices"), []);
  const [review, setReview] = useState(null); // { client, regs, rows, sel:Set, amt:{}, docType, gstRegId, period, notes }
  const [opening, setOpening] = useState("");  // client_id being fetched
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [pushing, setPushing] = useState("");  // invoice id being pushed to Zoho

  const pushZoho = async (id) => {
    setPushing(id); setNote("");
    try {
      const r = await api(`/corporate/invoices/${id}/push-zoho`, { method: "POST" });
      setNote(`Pushed to Zoho as a draft: ${r.invoice.zoho_ref || "created"}. Confirm GST and approve in Zoho.`);
      await reload();
    } catch (e) { setNote(e.message); await reload(); }
    finally { setPushing(""); }
  };

  // Clicking "Raise invoice" no longer bills straight away: it pulls the trips
  // that WOULD be billed so they can be reviewed, dropped or corrected first.
  const openReview = async (b) => {
    setOpening(b.client_id); setNote("");
    try {
      const r = await api(`/corporate/invoices/billable/${b.client_id}`);
      const amt = {}, sel = new Set();
      r.trips.forEach((t) => { amt[t.id] = String(t.amount); if (t.amount > 0) sel.add(t.id); });
      setReview({
        client: r.client, regs: r.regs || [], rows: r.trips, sel, amt,
        docType: "tax_invoice",
        gstRegId: (r.regs && r.regs.length === 1) ? r.regs[0].id : "",
        period: "", notes: "",
      });
    } catch (e) { setNote(e.message); }
    finally { setOpening(""); }
  };

  const toggle = (id) => setReview((r) => {
    const s = new Set(r.sel); s.has(id) ? s.delete(id) : s.add(id); return { ...r, sel: s };
  });
  const setAmt = (id, v) => setReview((r) => ({ ...r, amt: { ...r.amt, [id]: v.replace(/[^0-9.]/g, "") } }));

  const raise = async () => {
    if (!review) return;
    setBusy(true); setNote("");
    const sel = review.rows.filter((t) => review.sel.has(t.id));
    const overrides = {};
    sel.forEach((t) => { const v = Number(review.amt[t.id]); if (v !== Number(t.amount)) overrides[t.id] = v; });
    try {
      const r = await api("/corporate/invoices", { method: "POST", body: {
        client_id: review.client.id, trip_ids: sel.map((t) => t.id), overrides,
        doc_type: review.docType,
        gst_reg_id: review.gstRegId || undefined,
        period_label: review.period || undefined,
        notes: review.notes || undefined,
      } });
      setNote(`Raised ${r.invoice.invoice_no}: ${inr(r.invoice.total)}`);
      setReview(null); await reload();
    } catch (e) { setNote(e.message); }
    finally { setBusy(false); }
  };

  const totals = useMemo(() => {
    if (!review) return null;
    const noGst = review.client.rcm || review.docType === "bill_of_supply";
    const sel = review.rows.filter((t) => review.sel.has(t.id));
    const sub = sel.reduce((s, t) => s + (Number(review.amt[t.id]) || 0), 0);
    const gst = noGst ? 0 : sel.reduce((s, t) => s + (Number(review.amt[t.id]) || 0) * (t.gst_pct || 5) / 100, 0);
    const zero = sel.filter((t) => !(Number(review.amt[t.id]) > 0)).length;
    return { count: sel.length, sub: Math.round(sub * 100) / 100, gst: Math.round(gst * 100) / 100, total: Math.round((sub + gst) * 100) / 100, noGst, zero };
  }, [review]);

  if (loading) return <div className="empty">Loading…</div>;
  if (error) return <div className="error-note">{error}</div>;

  const dl = DOC_TYPES.find((d) => d.v === review?.docType) || DOC_TYPES[0];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Invoicing</h1>
          <div className="sub">CREDIT-leg billing: review the trips, adjust, then raise the invoice</div>
        </div>
      </div>

      <ChargeTaxRules />

      <div className="stat-row">
        <div className="stat accent"><div className="k">Receivable (open)</div><div className="v">{inr(data.receivable)}</div></div>
        <div className="stat"><div className="k">Billable clients</div><div className="v">{data.billable.length}</div></div>
        <div className="stat"><div className="k">Invoices raised</div><div className="v">{data.invoices.length}</div></div>
      </div>

      {note && <div className="error-note" style={{ background: "var(--teal-wash)", color: "var(--teal-dark)", marginBottom: 14 }}>{note}</div>}

      <div className="section-title">Billable by client</div>
      {data.billable.length ? (
        <div className="client-grid" style={{ marginBottom: 22 }}>
          {data.billable.map((b) => (
            <div className="client-card" key={b.client_id}>
              <div className="client-card__name">{b.client_name}</div>
              <div className="client-card__roll" style={{ borderTop: "none", paddingTop: 8 }}>
                <span><b>{b.trip_count}</b> completed trips</span>
                <span><b>{inr(b.subtotal)}</b> + GST {inr(b.gst)}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
                <div style={{ fontSize: 18, fontWeight: 800 }}>{inr(b.total)}</div>
                <button className="btn small" disabled={opening === b.client_id} onClick={() => openReview(b)}>
                  {opening === b.client_id ? "Opening…" : "Raise invoice"}
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : <div className="empty" style={{ marginBottom: 22 }}>No billable trips: complete some corporate trips first.</div>}

      <div className="section-title">Recent invoices</div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Invoice</th><th>Client</th><th>Period</th><th>Trips</th><th>Total</th><th>Paid</th><th>Status</th><th>Book</th></tr></thead>
          <tbody>
            {data.invoices.map((i) => (
              <tr key={i.id}>
                <td className="num">{i.invoice_no}</td>
                <td>{i.customer?.name || "-"}</td>
                <td>{i.period_label}</td>
                <td className="num">{i.trip_count}</td>
                <td className="num">{inr(i.total)}</td>
                <td className="num">{inr(i.amount_paid)}</td>
                <td><span className={`pill ${STATUS_TONE[i.status] || "muted"}`}>{i.status.replace(/_/g, " ")}</span></td>
                <td className="num">
                  {i.zoho_ref
                    ? <span className="pill ok" title={i.zoho_pushed_at ? `Pushed ${new Date(i.zoho_pushed_at).toLocaleDateString()}` : "In Zoho Books"}>{i.zoho_ref}</span>
                    : (["tax_invoice", "bill_of_supply"].includes(i.doc_type) && i.status !== "cancelled"
                        ? <button className="btn ghost small" disabled={pushing === i.id} onClick={() => pushZoho(i.id)}>{pushing === i.id ? "Pushing…" : "Push to Zoho"}</button>
                        : "-")}
                  {i.zoho_push_status === "error" && !i.zoho_ref
                    ? <div className="cb-ref" style={{ color: "var(--bad)" }}>push failed: retry</div> : null}
                </td>
              </tr>
            ))}
            {!data.invoices.length && <tr><td colSpan="8" className="empty">No invoices raised yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {review && totals && (
        <Modal wide onClose={() => !busy && setReview(null)}
          title={<span className="mh"><span className="mh-ic" style={{ background: "#eef2ff", color: "#4f46e5" }}>🧾</span>
            Review bill<small>{review.client.name}{review.client.gstin ? ` · ${review.client.gstin}` : ""}{review.client.rcm ? " · RCM (tax paid by recipient)" : ""}</small></span>}
          actions={<>
            <button className="btn ghost" disabled={busy} onClick={() => setReview(null)}>Cancel</button>
            <button className="btn" disabled={busy || !totals.count} onClick={raise}>
              {busy ? "Raising…" : `Raise ${dl.label} · ${inr(totals.total)}`}
            </button>
          </>}>
          {/* document type + place-of-supply (only when the client has >1 GSTIN) */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10, alignItems: "center" }}>
            {DOC_TYPES.map((d) => (
              <button key={d.v} className={`btn small ${review.docType === d.v ? "primary" : "ghost"}`}
                onClick={() => setReview((r) => ({ ...r, docType: d.v }))}>{d.label}</button>
            ))}
            {review.regs.length > 1 && (
              <select className="input" style={{ width: "auto", marginLeft: "auto" }} value={review.gstRegId}
                onChange={(e) => setReview((r) => ({ ...r, gstRegId: e.target.value }))}>
                <option value="">Place of supply: default</option>
                {review.regs.map((g) => <option key={g.id} value={g.id}>{g.state} · {g.gstin}</option>)}
              </select>
            )}
          </div>

          <div className="table-wrap">
            <table>
              <thead><tr><th style={{ width: 34 }}></th><th>Trip</th><th>Date</th><th>Guest</th><th>Route</th><th>Vehicle</th><th style={{ textAlign: "right" }}>Amount ₹</th></tr></thead>
              <tbody>
                {review.rows.map((t) => {
                  const on = review.sel.has(t.id);
                  const zero = !(Number(review.amt[t.id]) > 0);
                  return (
                    <tr key={t.id} style={{ opacity: on ? 1 : 0.45, background: on && zero ? "#fff5f5" : undefined }}>
                      <td><input type="checkbox" checked={on} onChange={() => toggle(t.id)} /></td>
                      <td className="num" style={{ fontSize: 12.5 }}>{t.trip_code}</td>
                      <td style={{ whiteSpace: "nowrap" }}>{t.trip_date}</td>
                      <td style={{ fontSize: 12.5 }}>{t.guest_name || "-"}</td>
                      <td style={{ fontSize: 12, maxWidth: 220 }}>{[t.pickup, t.drop].filter(Boolean).join(" → ") || "-"}</td>
                      <td style={{ fontSize: 12.5 }}>{t.vehicle_class || "-"}{t.distance_km ? <span className="cb-ref"> · {t.distance_km}km</span> : null}</td>
                      <td style={{ textAlign: "right" }}>
                        <input className="input" style={{ width: 100, textAlign: "right", ...(on && zero ? { borderColor: "#f1b3ad" } : {}) }}
                          inputMode="decimal" value={review.amt[t.id]} disabled={!on}
                          onChange={(e) => setAmt(t.id, e.target.value)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totals.zero > 0 && (
            <div className="error-note" style={{ marginTop: 10 }}>
              {totals.zero} selected trip(s) have ₹0: set an amount or uncheck them before raising.
            </div>
          )}

          <div className="form-grid" style={{ marginTop: 12 }}>
            <div><label className="field">Period label</label>
              <input className="input" value={review.period} placeholder="e.g. Jun 2026"
                onChange={(e) => setReview((r) => ({ ...r, period: e.target.value }))} /></div>
            <div style={{ gridColumn: "span 2" }}><label className="field">Notes (printed on the document)</label>
              <input className="input" value={review.notes} placeholder="PO ref, remarks…"
                onChange={(e) => setReview((r) => ({ ...r, notes: e.target.value }))} /></div>
          </div>

          <div style={{ display: "flex", gap: 18, justifyContent: "flex-end", alignItems: "center", marginTop: 14, fontSize: 14, flexWrap: "wrap" }}>
            <span>{totals.count} trip{totals.count === 1 ? "" : "s"}</span>
            <span>Subtotal <b>{inr(totals.sub)}</b></span>
            <span>{review.client.rcm ? "GST (RCM) " : "GST "}<b>{inr(totals.gst)}</b></span>
            <span style={{ fontSize: 18, fontWeight: 800 }}>Total {inr(totals.total)}</span>
          </div>
          <div className="cb-ref" style={{ textAlign: "right", marginTop: 4 }}>
            {review.docType === "proforma"
              ? "Proforma reserves nothing: the trips stay billable until you raise the tax invoice."
              : "Raising absorbs these trips onto the invoice and posts to the books."}
          </div>
        </Modal>
      )}
    </>
  );
}
