import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { SearchSelect } from "../../components/bits.jsx";
import { rupees, todayYmd, priceLines } from "./invUtil.jsx";
import "./invoices.css";

/**
 * New invoice / edit draft. Bill to a client (corporate or a government
 * department), optionally against a contract, with any lines: a month's
 * vehicle hire, extra km, tolls at 0%, a one-off charge. Totals and the GST
 * split update as you type; the server re-prices on save with the same rules.
 * Nothing is numbered until the draft is issued.
 */
const blankLine = (gst = 5, sac = "9966") => ({ description: "", sac, qty: 1, unit: "month", rate: "", gst_pct: gst });
const addDays = (ymd, n) => new Date(new Date(`${ymd}T00:00:00Z`).getTime() + (Number(n) || 0) * 86400000).toISOString().slice(0, 10);

export default function InvoiceEditor() {
  const nav = useNavigate();
  const { id } = useParams();
  const [params] = useSearchParams();
  const govContract = params.get("gov_contract");
  const [meta, setMeta] = useState(null);
  const [client, setClient] = useState(null);
  const [clientText, setClientText] = useState("");
  const [contract, setContract] = useState(null);
  const [missing, setMissing] = useState([]);
  const [advance, setAdvance] = useState(0);
  const [f, setF] = useState({
    doc_type: "tax_invoice", invoice_date: todayYmd(), due_date: "", period_label: "", period_from: "", period_to: "",
    contract_ref: "", notes: "", gst_reg_id: "", gov_contract_id: null, lines: [blankLine()],
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  // load: company defaults, then either the draft, a contract prefill, or a blank form
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const m = await api("/invoices/meta");
        if (!live) return;
        setMeta(m);
        const gst = m.supplier?.gst_pct ?? 5, sac = m.supplier?.sac || "9966";
        if (id) {
          const d = await api(`/invoices/${id}`);
          if (d.invoice.status !== "draft") { nav(`/invoices/${id}`, { replace: true }); return; }
          setClient(d.client); setClientText(d.client?.name || ""); setContract(d.contract); setAdvance(d.advance_available || 0);
          const reg = (d.client?.gst_registrations || []).find((g) => g.gstin === d.invoice.buyer_gstin);
          setF({
            doc_type: d.invoice.doc_type || "tax_invoice", invoice_date: d.invoice.invoice_date || todayYmd(),
            due_date: d.invoice.due_date || "", period_label: d.invoice.period_label || "",
            period_from: d.invoice.period_from || "", period_to: d.invoice.period_to || "",
            contract_ref: d.invoice.contract_ref || "", notes: d.invoice.notes || "",
            gst_reg_id: reg ? String(reg.id) : "", gov_contract_id: d.invoice.gov_contract_id || null,
            lines: d.lines.length ? d.lines.map((l) => ({ description: l.description, sac: l.sac, qty: l.qty ?? "", unit: l.unit || "", rate: l.rate ?? (l.qty ? "" : l.amount), amount: l.amount, gst_pct: l.gst_pct ?? gst })) : [blankLine(gst, sac)],
          });
        } else if (govContract) {
          const p = await api(`/invoices/prefill/gov/${govContract}`);
          setClient(p.client); setClientText(p.client?.name || ""); setContract(p.contract); setMissing(p.missing || []); setAdvance(p.advance_available || 0);
          setF((st) => ({ ...st, ...p.draft, gst_reg_id: "", lines: p.draft.lines.length ? p.draft.lines : [blankLine(gst, sac)] }));
        } else {
          setF((st) => ({ ...st, lines: [blankLine(gst, sac)] }));
        }
      } catch (e) { setErr(e.message); }
      if (live) setLoading(false);
    })();
    return () => { live = false; };
  }, [id, govContract, nav]);

  const set = (k) => (e) => setF((st) => ({ ...st, [k]: e.target.value }));
  const setLine = (i, k, v) => setF((st) => ({ ...st, lines: st.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)) }));
  const addLine = () => setF((st) => ({ ...st, lines: [...st.lines, blankLine(meta?.supplier?.gst_pct ?? 5, meta?.supplier?.sac || "9966")] }));
  const dropLine = (i) => setF((st) => ({ ...st, lines: st.lines.length > 1 ? st.lines.filter((_, j) => j !== i) : st.lines }));

  const reg = (client?.gst_registrations || []).find((g) => String(g.id) === String(f.gst_reg_id));
  const pos = reg?.state || client?.state || null;
  const totals = useMemo(() => priceLines({ lines: f.lines, supplierState: meta?.supplier?.state, placeOfSupply: pos, rcm: client?.rcm, docType: f.doc_type, defaultPct: meta?.supplier?.gst_pct ?? 5 }),
    [f.lines, meta, pos, client, f.doc_type]);

  const pickClient = async (o) => {
    try {
      const r = await api(`/invoices/clients?id=${o.id}`);
      const c = r.clients?.[0];
      if (!c) return;
      setClient(c); setClientText(c.name);
      setF((st) => ({
        ...st, gst_reg_id: "", contract_ref: st.contract_ref || c.contract_ref || "",
        due_date: addDays(st.invoice_date || todayYmd(), c.credit_days ?? 30),
      }));
    } catch (e) { setErr(e.message); }
  };
  const searchClients = async (q) => ((await api(`/invoices/clients?q=${encodeURIComponent(q)}`)).clients || [])
    .map((c) => ({ label: c.name, sub: [c.segment === "government" ? "Government" : "Corporate", c.gstin, c.city].filter(Boolean).join(" · "), id: c.id }));

  const save = async (then) => {
    setErr("");
    if (!client) { setErr("Choose the client to bill."); return; }
    if (!f.lines.some((l) => String(l.description || "").trim())) { setErr("Add at least one line with a description."); return; }
    setBusy(true);
    try {
      const body = { ...f, client_id: client.id, gst_reg_id: f.gst_reg_id || null };
      const r = id ? await api(`/invoices/${id}`, { method: "PATCH", body }) : await api("/invoices", { method: "POST", body });
      const newId = r.invoice.id;
      nav(then === "view" ? `/invoices/${newId}` : `/invoices/${newId}/edit`, { replace: true });
      if (then !== "view") setBusy(false);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  if (loading) return <div className="empty">Loading…</div>;
  const sup = meta?.supplier || {};
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{id ? "Edit draft invoice" : contract ? "New contract invoice" : "New invoice"}</h1>
          <div className="sub">{contract ? `Contract ${contract.gemc_no}${contract.name ? ` · ${contract.name}` : ""} · ${contract.vehicles} vehicle${contract.vehicles === 1 ? "" : "s"} deployed` : "Bill any client: corporate, a government department or a one-off customer."}</div>
        </div>
        <div className="inv-actions">
          <button className="btn ghost" disabled={busy} onClick={() => nav(id ? `/invoices/${id}` : "/invoices")}>Cancel</button>
          <button className="btn" disabled={busy} onClick={() => save("edit")}>Save draft</button>
          <button className="btn primary" disabled={busy} onClick={() => save("view")}>{busy ? "Saving…" : "Save & review"}</button>
        </div>
      </div>
      {err && <div className="error-note">{err}</div>}
      {missing.map((m) => <div key={m} className="inv-warn" style={{ marginBottom: 8 }}>{m}</div>)}

      <div className="inv-edit">
        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Bill to</h3>
            <div className="inv-grid">
              <label>Client
                <SearchSelect value={clientText} placeholder="Type the client or department name…"
                  options={client ? [{ label: client.name, id: client.id, sub: client.gstin || "" }] : []}
                  search={searchClients}
                  onChange={(v) => { setClientText(v); if (!v) setClient(null); }}
                  onPick={pickClient} />
              </label>
              {client && (client.gst_registrations || []).length > 0 && (
                <label>GST registration billed
                  <select className="input" value={f.gst_reg_id} onChange={set("gst_reg_id")}>
                    <option value="">{client.gstin ? `${client.gstin} (main)` : "Main registration"}</option>
                    {client.gst_registrations.map((g) => <option key={g.id} value={g.id}>{g.gstin} · {g.state}</option>)}
                  </select>
                </label>
              )}
              <label>Contract / work order no.
                <input className="input" value={f.contract_ref} onChange={set("contract_ref")} placeholder="GEMC / WO / agreement no." />
              </label>
            </div>
            {client && (
              <div className="inv-note" style={{ marginTop: 10 }}>
                {[client.address, client.state, reg?.gstin || client.gstin ? `GSTIN ${reg?.gstin || client.gstin}` : "No GSTIN on file", client.rcm ? "Reverse charge: no GST on our invoice" : null, `Credit ${client.credit_days ?? 30} days`].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Invoice details</h3>
            <div className="inv-grid">
              <label>Type
                <select className="input" value={f.doc_type} onChange={set("doc_type")}>
                  <option value="tax_invoice">Tax invoice</option>
                  <option value="bill_of_supply">Bill of supply (no GST)</option>
                  <option value="proforma">Proforma (estimate)</option>
                </select>
              </label>
              <label>Invoice date<input className="input" type="date" value={f.invoice_date} onChange={set("invoice_date")} /></label>
              <label>Due date<input className="input" type="date" value={f.due_date} onChange={set("due_date")} /></label>
              <label>Billing period name<input className="input" value={f.period_label} onChange={set("period_label")} placeholder="e.g. October 2026" /></label>
              <label>Period from<input className="input" type="date" value={f.period_from} onChange={set("period_from")} /></label>
              <label>Period to<input className="input" type="date" value={f.period_to} onChange={set("period_to")} /></label>
            </div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Items</h3>
            <div className="inv-lines-wrap">
              <table className="inv-lines">
                <thead><tr><th style={{ width: "38%" }}>Description</th><th>SAC</th><th className="num">Qty</th><th>Unit</th><th className="num">Rate (₹)</th><th>GST</th><th className="num">Amount</th><th /></tr></thead>
                <tbody>
                  {f.lines.map((l, i) => (
                    <tr key={i}>
                      <td style={{ minWidth: 220 }}><textarea className="input" rows={2} value={l.description} onChange={(e) => setLine(i, "description", e.target.value)} placeholder="e.g. Hiring of SUV with driver, October 2026" aria-label={`Line ${i + 1} description`} /></td>
                      <td><input className="input" value={l.sac} onChange={(e) => setLine(i, "sac", e.target.value)} style={{ width: 74 }} aria-label="SAC" /></td>
                      <td><input className="input num" type="number" min="0" step="any" value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} style={{ width: 70 }} aria-label="Quantity" /></td>
                      <td>
                        <select className="input" value={l.unit || ""} onChange={(e) => setLine(i, "unit", e.target.value)} style={{ width: 120 }} aria-label="Unit">
                          <option value="">-</option>
                          {(meta?.units || []).map((u) => <option key={u} value={u}>{u}</option>)}
                        </select>
                      </td>
                      <td><input className="input num" type="number" min="0" step="any" value={l.rate} onChange={(e) => setLine(i, "rate", e.target.value)} style={{ width: 110 }} aria-label="Rate" /></td>
                      <td>
                        <select className="input" value={String(l.gst_pct ?? 0)} onChange={(e) => setLine(i, "gst_pct", Number(e.target.value))} style={{ width: 78 }} aria-label="GST rate">
                          {(meta?.gst_rates || [0, 5, 12, 18, 28]).map((g) => <option key={g} value={g}>{g}%</option>)}
                        </select>
                      </td>
                      <td className="amt">{rupees(totals.rows[i]?.amount)}</td>
                      <td><button className="btn ghost small" type="button" onClick={() => dropLine(i)} disabled={f.lines.length === 1} aria-label={`Remove line ${i + 1}`}>✕</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button className="btn ghost small" type="button" style={{ marginTop: 8 }} onClick={addLine}>+ Add line</button>
            <div className="inv-note" style={{ marginTop: 8 }}>Tolls, parking and other reimbursements are usually billed at 0% GST.</div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Notes on the invoice</h3>
            <textarea className="input" rows={3} value={f.notes} onChange={set("notes")} placeholder="Shown on the invoice (e.g. contract terms, bank instructions)" style={{ width: "100%" }} />
          </div>
        </div>

        <div className="inv-sticky" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Totals</h3>
            <div className="inv-totals" style={{ width: "100%", marginTop: 0 }}>
              <div><span>Taxable value</span><span>{rupees(totals.subtotal)}</span></div>
              {totals.cgst > 0 && <div><span>CGST</span><span>{rupees(totals.cgst)}</span></div>}
              {totals.sgst > 0 && <div><span>SGST</span><span>{rupees(totals.sgst)}</span></div>}
              {totals.igst > 0 && <div><span>IGST</span><span>{rupees(totals.igst)}</span></div>}
              {totals.round_off !== 0 && <div className="muted"><span>Round off</span><span>{rupees(totals.round_off)}</span></div>}
              <div className="grand"><span>Total</span><span>{rupees(totals.total)}</span></div>
            </div>
            <div className="inv-note" style={{ marginTop: 8 }}>
              {client?.rcm ? "Reverse charge: the client pays the GST." : totals.tax > 0 ? (totals.intra ? `CGST + SGST: billed within ${meta?.supplier?.state || "our state"}.` : `IGST: billed to ${pos}.`) : "No GST on these lines."}
            </div>
            {advance > 0 && <div className="inv-note" style={{ marginTop: 6 }}>{rupees(advance)} advance is parked{contract ? " on this contract" : ""}: you can adjust it when you issue.</div>}
          </div>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>From</h3>
            <div style={{ fontWeight: 700 }}>{sup.name || "-"}</div>
            <div className="inv-note">{[sup.address, sup.gstin ? `GSTIN ${sup.gstin}` : "No GSTIN on file: add it in Company details"].filter(Boolean).join(" · ")}</div>
          </div>
        </div>
      </div>
    </>
  );
}
