import React, { useState } from "react";
import { api, inr } from "../api.js";
import { Modal, useAsync } from "../components/bits.jsx";

/**
 * The real book: Zoho Books, mirrored.
 *
 * One component serves both workspaces; `segment` decides which customer list is
 * shown. The numbers are Zoho's own, to the paisa, and the invoice view is laid
 * out the way Zoho's PDF is, so an operator reading it on screen and an
 * accountant reading the PDF are looking at the same document.
 */
const SEG_LABEL = { government: "Government", corporate: "Corporate", retail: "Retail" };

const day = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "-");
const STATUS_TONE = { paid: "ok", overdue: "bad", draft: "muted", sent: "accent", void: "muted", partially_paid: "warn" };

/** Indian numbering, the way an invoice says it out loud. */
function amountInWords(n) {
  const v = Math.floor(Math.abs(Number(n) || 0));
  if (!v) return "Zero Rupees Only";
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x) => (x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? " " + ones[x % 10] : ""}`);
  const three = (x) => (x >= 100 ? `${ones[Math.floor(x / 100)]} Hundred${x % 100 ? " " + two(x % 100) : ""}` : two(x));
  const parts = [];
  const crore = Math.floor(v / 10000000);
  const lakh = Math.floor((v % 10000000) / 100000);
  const thousand = Math.floor((v % 100000) / 1000);
  const rest = v % 1000;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${three(lakh)} Lakh`);
  if (thousand) parts.push(`${three(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  const paise = Math.round((Math.abs(Number(n) || 0) - v) * 100);
  return `${parts.join(" ")} Rupees${paise ? ` and ${two(paise)} Paise` : ""} Only`;
}

export default function ZohoInvoices({ segment = "corporate" }) {
  const [tab, setTab] = useState("customers");
  const [q, setQ] = useState("");
  const [customerId, setCustomerId] = useState(null);
  const [openInvoice, setOpenInvoice] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");

  const { data: status, reload: reloadStatus } = useAsync(() => api("/zoho/status"), []);
  // the signed-in company: its own name and state head the invoice view
  const { data: me } = useAsync(() => api("/me"), []);

  const runSync = async () => {
    setSyncing(true); setSyncMsg("");
    try {
      const r = await api("/zoho/sync", { method: "POST", body: {} });
      setSyncMsg((r.summary || []).slice(-2).join(" · ") || "Synced.");
      reloadStatus();
    } catch (e) {
      setSyncMsg(e.message);
    }
    setSyncing(false);
  };
  const custQ = useAsync(() => api(`/zoho/customers?segment=${segment}&q=${encodeURIComponent(q)}`), [segment, q]);

  const invParams = new URLSearchParams({ segment, page: "1", limit: "60" });
  if (customerId) invParams.set("customer_id", customerId);
  if (q && tab === "invoices") invParams.set("q", q);
  const invQ = useAsync(() => api(`/zoho/invoices?${invParams}`), [segment, customerId, tab, q]);

  const t = custQ.data?.totals;
  const chosen = custQ.data?.customers?.find((c) => c.id === customerId);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{SEG_LABEL[segment]} customers &amp; invoices</h1>
          <div className="sub">
            The accounting book, mirrored
            {status?.provider_short && <> · <span className="pill muted" title={`Connected provider: ${status.provider}`} style={{ fontSize: 10 }}>via {status.provider_short}</span></>}
            {status && <> · {status.invoices} invoices in the book</>}
          </div>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button className={`fpill ${tab === "customers" ? "active" : ""}`} onClick={() => { setTab("customers"); setCustomerId(null); }}>Customers</button>
          <button className={`fpill ${tab === "invoices" ? "active" : ""}`} onClick={() => setTab("invoices")}>Invoices</button>
          {/* The accounting connection belongs to one company; nobody else may sync it (the API refuses too). */}
          {!status?.other_company && (
            <button className="btn small" disabled={syncing} onClick={runSync}
              title={status?.connected ? `Pull current invoices and customers from ${status?.provider || "the accounting provider"}` : "Needs the accounting provider's API credentials on the server"}>
              {syncing ? "Syncing…" : `Sync${status?.connected && status?.provider_short ? ` from ${status.provider_short}` : ""}`}
            </button>
          )}
        </div>
      </div>

      {/* Where the numbers come from, stated up front. A snapshot presented as
          live is the one thing that would make this screen untrustworthy. */}
      {status && !status.connected && (
        <div className="error-note" style={{ marginBottom: 14 }}>
          {status.note}
          {status.synced_at && <> Last import {String(status.synced_at).replace("T", " ").slice(0, 16)}.</>}
        </div>
      )}
      {syncMsg && <div className="error-note" style={{ marginBottom: 14 }}>{syncMsg}</div>}

      {t && (
        <div className="stat-row">
          <div className="stat accent"><div className="k">Customers</div><div className="v">{t.customers}</div>
            {t.needs_review > 0 && <div className="stat__note">{t.needs_review} classified by us: worth a check</div>}
          </div>
          <div className="stat"><div className="k">Invoiced</div><div className="v">{inr(Math.round(t.invoiced))}</div></div>
          <div className="stat"><div className="k">Outstanding</div>
            <div className="v" style={{ color: t.outstanding > 0 ? "var(--bad, #c0392b)" : "var(--ok)" }}>{inr(Math.round(t.outstanding))}</div>
          </div>
        </div>
      )}

      <div className="toolbar">
        <input className="input" placeholder={tab === "customers" ? "Search customer…" : "Search invoice no, customer, vehicle, contract…"}
          value={q} onChange={(e) => setQ(e.target.value)} />
        {customerId && (
          <button className="fpill active" onClick={() => setCustomerId(null)}>
            {chosen?.name || "Selected customer"} ✕
          </button>
        )}
      </div>

      {tab === "customers" ? (
        <CustomerTable qs={custQ} onOpen={(c) => { setCustomerId(c.id); setTab("invoices"); }} segment={segment} />
      ) : (
        <InvoiceTable qs={invQ} onOpen={setOpenInvoice} />
      )}

      {openInvoice && <InvoiceModal id={openInvoice} company={me?.tenant} onClose={() => setOpenInvoice(null)} />}
    </>
  );
}

function CustomerTable({ qs, onOpen, segment }) {
  const [moving, setMoving] = useState(null);
  if (qs.loading && !qs.data) return <div className="empty">Loading customers…</div>;
  if (qs.error && !qs.data) return <div className="error-note">{qs.error}</div>;
  const rows = qs.data?.customers || [];

  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Customer</th><th>GSTIN</th><th>State</th><th>Invoices</th><th>Invoiced</th><th>Outstanding</th><th>Last invoice</th><th>Filed by</th><th></th></tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td><b>{c.name}</b>{c.email && <div className="cmut">{c.email}</div>}</td>
                <td className="mono">{c.gstin || "-"}</td>
                <td>{c.home_state || "-"}</td>
                <td className="num">{c.invoices}</td>
                <td className="num">{inr(Math.round(c.invoiced))}</td>
                <td className="num" style={{ fontWeight: c.outstanding > 0 ? 800 : 400, color: c.outstanding > 0 ? "var(--bad, #c0392b)" : "var(--ink-faint)" }}>
                  {c.outstanding > 0 ? inr(Math.round(c.outstanding)) : "-"}
                </td>
                <td className="num">{day(c.last_invoice)}</td>
                {/* Provenance in the open. "Zoho said so" and "we worked it out"
                    are different claims, and only one of them is a fact. */}
                <td>
                  {c.classified_by === "zoho" && <span className="pill ok" title="Type set by the accounting provider">Zoho</span>}
                  {c.classified_by === "manual" && <span className="pill accent" title="Corrected here by hand">Set by us</span>}
                  {c.classified_by === "inferred" && (
                    <span className={`pill ${c.needs_review ? "warn" : "muted"}`} title="Worked out from the name: Zoho had no type set">
                      {c.needs_review ? "Check this" : "Inferred"}
                    </span>
                  )}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button className="btn ghost small" onClick={() => onOpen(c)}>Invoices</button>
                  <button className="btn ghost small" style={{ marginLeft: 6 }} onClick={() => setMoving(c)}>Move</button>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="9" className="empty">No customers in this list.</td></tr>}
          </tbody>
        </table>
      </div>
      {moving && <MoveModal customer={moving} current={segment} onClose={() => setMoving(null)} onDone={() => { setMoving(null); qs.reload(); }} />}
    </>
  );
}

function MoveModal({ customer, current, onClose, onDone }) {
  const [segment, setSegment] = useState(current === "government" ? "corporate" : "government");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setBusy(true); setErr("");
    try { await api(`/zoho/customers/${customer.id}/segment`, { method: "POST", body: { segment } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Move ${customer.name}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? "Moving…" : "Move customer"}</button>
      </>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <p className="cmut" style={{ marginBottom: 12 }}>
        Moves the customer and all {customer.invoices} of their invoices to the other list.
        The choice is remembered: a later Zoho sync will not undo it.
      </p>
      <label className="field">List</label>
      <select className="input" value={segment} onChange={(e) => setSegment(e.target.value)}>
        <option value="government">Government</option>
        <option value="corporate">Corporate</option>
        <option value="retail">Retail</option>
      </select>
    </Modal>
  );
}

function InvoiceTable({ qs, onOpen }) {
  if (qs.loading && !qs.data) return <div className="empty">Loading invoices…</div>;
  if (qs.error && !qs.data) return <div className="error-note">{qs.error}</div>;
  const rows = qs.data?.invoices || [];
  const s = qs.data?.stats;
  return (
    <>
      {s && (
        <div className="cmut" style={{ margin: "0 0 10px" }}>
          {s.count} invoice{s.count === 1 ? "" : "s"} · {inr(Math.round(s.invoiced))} invoiced · {inr(Math.round(s.outstanding))} outstanding
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Vehicle</th><th>Period</th><th>Days</th><th>Total</th><th>Balance</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id}>
                <td className="mono"><b>{i.invoice_number}</b>{i.contract_no && <div className="cmut">{i.contract_no}</div>}</td>
                <td className="num">{day(i.date)}</td>
                <td>{i.customer_name}</td>
                <td className="mono">{i.vehicle_no || "-"}{i.vehicle_type && <div className="cmut">{i.vehicle_type}</div>}</td>
                <td className="num">{i.period_start ? `${day(i.period_start)} to ${day(i.period_end)}` : "-"}</td>
                <td className="num">{i.total_days ?? "-"}</td>
                <td className="num">{inr(i.total)}</td>
                <td className="num" style={{ color: i.balance > 0 ? "var(--bad, #c0392b)" : "var(--ok)", fontWeight: i.balance > 0 ? 700 : 400 }}>
                  {i.balance > 0 ? inr(i.balance) : "settled"}
                </td>
                <td><span className={`pill ${STATUS_TONE[i.status] || "muted"}`}>{i.status}</span></td>
                <td><button className="btn ghost small" onClick={() => onOpen(i.id)}>Open</button></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="10" className="empty">No invoices match.</td></tr>}
          </tbody>
        </table>
      </div>
      {qs.data?.total > rows.length && (
        <div className="cmut" style={{ marginTop: 10 }}>Showing the {rows.length} most recent of {qs.data.total}. Narrow with the search box.</div>
      )}
    </>
  );
}

/** The invoice laid out as Zoho's own PDF has it. */
function InvoiceModal({ id, company, onClose }) {
  const { loading, data, error, reload } = useAsync(() => api(`/zoho/invoices/${id}`), [id]);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshErr, setRefreshErr] = useState("");

  const refresh = async () => {
    setRefreshing(true); setRefreshErr("");
    try { await api(`/zoho/invoices/${id}?refresh=1`); await reload(); }
    catch (e) { setRefreshErr(e.message); }
    finally { setRefreshing(false); }
  };

  if (loading) return <Modal title="Invoice" onClose={onClose}><div className="empty">Loading…</div></Modal>;
  if (error) return <Modal title="Invoice" onClose={onClose}><div className="error-note">{error}</div></Modal>;

  const i = data.invoice;
  const d = data.detail;
  const addr = i.billing_address;
  const lines = d?.line_items || [];
  const taxes = d?.taxes || [];
  const intra = (i.tax_specification || d?.tax_specification) !== "inter";

  return (
    <Modal title={`Invoice ${i.invoice_number}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn ghost" onClick={() => window.print()}>Print</button>
        {data.can_refresh && <button className="btn" onClick={refresh} disabled={refreshing}>{refreshing ? "Fetching…" : "Refresh from the book"}</button>}
      </>}>
      {refreshErr && <div className="error-note" style={{ marginBottom: 10 }}>{refreshErr}</div>}

      <div className="zdoc">
        <div className="zdoc__head">
          <div>
            <div className="zdoc__org">{String(company?.name || "").toUpperCase()}</div>
            <div className="zdoc__mut">{[company?.state, "India"].filter(Boolean).join(", ")}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="zdoc__title">TAX INVOICE</div>
            <div className="zdoc__mut"># {i.invoice_number}</div>
            <span className={`pill ${STATUS_TONE[i.status] || "muted"}`}>{i.status}</span>
          </div>
        </div>

        <div className="zdoc__party">
          <div>
            <div className="zdoc__label">Bill To</div>
            <div className="zdoc__name">{i.customer_name}</div>
            {addr && (
              <div className="zdoc__mut" style={{ whiteSpace: "pre-line" }}>
                {[addr.address, addr.street2, [addr.city, addr.state, addr.zip].filter(Boolean).join(", "), addr.country]
                  .filter(Boolean).join("\n")}
              </div>
            )}
            {i.gst_no && <div className="zdoc__mut">GSTIN {i.gst_no}</div>}
            {i.place_of_supply && <div className="zdoc__mut">Place of Supply: {i.place_of_supply}</div>}
          </div>
          <div className="zdoc__meta">
            <div><span>Invoice Date</span><b>{day(i.date)}</b></div>
            <div><span>Due Date</span><b>{day(i.due_date)}</b></div>
            {d?.payment_terms_label && <div><span>Terms</span><b>{d.payment_terms_label}</b></div>}
            {i.reference_number && <div><span>Reference</span><b>{i.reference_number}</b></div>}
            {i.salesperson && <div><span>Sales Person</span><b>{i.salesperson}</b></div>}
          </div>
        </div>

        {d?.subject_content && <div className="zdoc__subject">{d.subject_content}</div>}

        {/* Zoho prints whichever custom fields are flagged show_on_pdf, and the
            two templates in use here flag different ones: so this follows the
            invoice rather than hard-coding a field list. */}
        {(d?.pdf_fields?.length || i.vehicle_no) && (
          <div className="zdoc__fields">
            {(d?.pdf_fields || [
              { label: "Type of Vehicle", value: i.vehicle_type },
              { label: "Vehicle No", value: i.vehicle_no },
              { label: "Start Date", value: day(i.period_start) },
              { label: "End Date", value: day(i.period_end) },
              { label: "Total Days", value: i.total_days },
              { label: "RCM", value: i.rcm },
              { label: "Contract No", value: i.contract_no },
            ]).filter((f) => f.value != null && f.value !== "" && f.value !== "-").map((f) => (
              <div key={f.label}><span>{f.label}</span><b>{String(f.value)}</b></div>
            ))}
          </div>
        )}

        <table className="zdoc__items">
          <thead>
            <tr><th>#</th><th>Item &amp; Description</th><th>HSN/SAC</th><th>Qty</th><th>Rate</th><th>CGST</th><th>SGST</th><th>Amount</th></tr>
          </thead>
          <tbody>
            {lines.map((l, n) => {
              const cg = (l.line_item_taxes || []).find((x) => /CGST/i.test(x.tax_name));
              const sg = (l.line_item_taxes || []).find((x) => /SGST|IGST/i.test(x.tax_name));
              return (
                <tr key={n}>
                  <td className="num">{n + 1}</td>
                  <td>
                    <b>{l.name || (l.description || "").split("\n")[0]}</b>
                    {l.name && l.description && <div className="zdoc__mut" style={{ whiteSpace: "pre-line" }}>{l.description}</div>}
                    {!l.name && (l.description || "").includes("\n") && (
                      <div className="zdoc__mut" style={{ whiteSpace: "pre-line" }}>{(l.description || "").split("\n").slice(1).join("\n")}</div>
                    )}
                    {(l.item_custom_fields || []).map((cf) => (
                      <div className="zdoc__mut" key={cf.label}>{cf.label}: {cf.value}</div>
                    ))}
                  </td>
                  <td className="num">{l.hsn_or_sac || "-"}</td>
                  <td className="num">{l.quantity}</td>
                  <td className="num">{inr(l.rate)}</td>
                  <td className="num">{cg ? inr(cg.tax_amount) : "-"}</td>
                  <td className="num">{sg ? inr(sg.tax_amount) : "-"}</td>
                  <td className="num"><b>{inr(l.item_total)}</b></td>
                </tr>
              );
            })}
            {!lines.length && (
              <tr><td colSpan="8" className="empty">
                Line items are not stored for this invoice: the Zoho list API does not return them.
                {data.can_refresh
                  ? " Use “Refresh from the book” to fetch them."
                  : " Connect the accounting provider on the server to fetch them. Every figure below is the exact amount from the book."}
              </td></tr>
            )}
          </tbody>
        </table>

        <div className="zdoc__foot">
          <div className="zdoc__words">
            <div className="zdoc__label">Total In Words</div>
            <b><i>Indian Rupee {amountInWords(i.total)}</i></b>
            {d?.notes && <div className="zdoc__notes">{d.notes}</div>}
          </div>
          <div className="zdoc__totals">
            {d?.sub_total != null && <div><span>Sub Total</span><b>{inr(d.sub_total)}</b></div>}
            {taxes.map((t) => (
              <div key={t.tax_name}><span>{t.tax_name}{intra ? "" : " (IGST)"}</span><b>{inr(t.tax_amount)}</b></div>
            ))}
            {!taxes.length && i.tax_total != null && <div><span>Tax</span><b>{inr(i.tax_total)}</b></div>}
            {!!Number(d?.adjustment ?? i.adjustment) && (
              <div><span>{d?.adjustment_description || "Adjustment"}</span><b>{inr(d?.adjustment ?? i.adjustment)}</b></div>
            )}
            <div className="zdoc__grand"><span>Total</span><b>{inr(i.total)}</b></div>
            <div className={i.balance > 0 ? "zdoc__due" : ""}><span>Balance Due</span><b>{inr(i.balance)}</b></div>
          </div>
        </div>

        <div className="zdoc__mut" style={{ marginTop: 18, borderTop: "1px solid var(--rule)", paddingTop: 10 }}>
          Mirrored from the accounting book{i.synced_at ? ` · last synced ${String(i.synced_at).replace("T", " ").slice(0, 16)}` : ""}
          {d?.template_name ? ` · template “${d.template_name}”` : ""}
        </div>
      </div>
    </Modal>
  );
}
