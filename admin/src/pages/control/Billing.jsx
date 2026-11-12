import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import Icon from "../../icons.jsx";
import { api } from "../../api.js";
import { Empty, ErrorState, Loading, Segmented, Status, useLoad, useToast } from "./ui.jsx";
import { dateTime, rupees } from "./model.js";

/**
 * BILLING & AUDIT: the invoice ledger ZeniaFleets has issued to its tenants,
 * and the append-only trail of every commercial change. Same data as the
 * original platform console (GET /platform/invoices, GET /platform/audit),
 * restyled for the Control Center.
 */

export function InvoiceStatus({ status }) {
  if (status === "paid") return <Status tone="ok">Paid</Status>;
  if (status === "void") return <Status tone="neutral">Void</Status>;
  if (status === "overdue") return <Status tone="bad">Overdue</Status>;
  return <Status tone="warn">Unpaid</Status>;
}

/** Marks an issued invoice paid. Resolves to true on success. */
export async function markInvoicePaid(id) {
  await api(`/platform/invoices/${id}`, { method: "PATCH", body: { status: "paid" } });
  return true;
}

export default function Billing() {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") || "all";
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(0);
  const say = useToast();
  const inv = useLoad(() => api("/platform/invoices"), []);
  const audit = useLoad(() => api("/platform/audit"), []);

  const setView = (v) => {
    const next = new URLSearchParams(params);
    if (v === "all") next.delete("view"); else next.set("view", v);
    setParams(next, { replace: true });
  };

  const mark = async (i) => {
    setBusy(i.id);
    try {
      await markInvoicePaid(i.id);
      say(`${i.invoice_no} marked paid`);
      inv.reload();
      audit.reload();
    } catch (e) {
      say(`Could not mark ${i.invoice_no} paid: ${e.message}`, "bad");
    } finally {
      setBusy(0);
    }
  };

  const invoices = inv.data?.invoices || [];
  const s = text.trim().toLowerCase();
  const rows = invoices.filter((i) =>
    (view === "all" || (view === "unpaid" ? i.status === "issued" || i.status === "overdue" : i.status === view))
    && (!s || [i.invoice_no, i.tenant_name, i.period].some((v) => String(v || "").toLowerCase().includes(s))));
  const totals = inv.data?.totals || {};

  return (
    <div className="zc-stack">
      <div className="zc-pagehead" style={{ marginBottom: 0 }}>
        <div>
          <h2>Billing & audit</h2>
          <p>Invoices issued to customers, and who changed which commercial term, when and why.</p>
        </div>
        {inv.data && (
          <div className="zc-pagehead__actions zc-num">
            <span className="zc-sub">{rupees(totals.issued)} outstanding</span>
            <span className="zc-mut">|</span>
            <span className="zc-sub">{rupees(totals.paid)} collected</span>
          </div>
        )}
      </div>

      <section className="zc-card" aria-labelledby="zc-inv-h">
        <div className="zc-card__head">
          <div><h2 id="zc-inv-h">Invoice ledger</h2><p>Issue a new invoice from the customer's Plan & billing tab.</p></div>
        </div>
        <div className="zc-toolbar">
          <Segmented label="Invoice status" value={view} onChange={setView}
            options={[{ value: "all", label: "All" }, { value: "unpaid", label: "Unpaid" }, { value: "paid", label: "Paid" }, { value: "void", label: "Void" }]} />
          <div className="zc-toolbar__right">
            <div className="zc-filter-search">
              <Icon name="search" size={14} />
              <label className="zc-sr" htmlFor="zc-inv-q">Search invoices</label>
              <input id="zc-inv-q" className="zc-input" type="search" placeholder="Invoice, customer, period" value={text} onChange={(e) => setText(e.target.value)} />
            </div>
          </div>
        </div>
        {inv.error && !inv.data ? <ErrorState compact what="invoices" error={inv.error} onRetry={inv.reload} />
          : !inv.data ? <Loading compact label="Loading invoices" />
          : rows.length === 0 ? (
            <Empty compact title={invoices.length ? "No invoice matches" : "No invoices yet"}>
              {invoices.length ? "Pick another status or clear the search." : "Open a customer, go to Plan & billing and use Issue invoice."}
            </Empty>
          ) : (
            <div className="zc-tablewrap">
              <table className="zc-table">
                <thead>
                  <tr>
                    <th>Invoice</th><th>Customer</th><th>Period</th><th>Plan</th><th className="zc-r">Cabs</th>
                    <th className="zc-r">Taxable</th><th className="zc-r">GST</th><th className="zc-r">Total</th><th>Status</th><th><span className="zc-sr">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id}>
                      <td className="zc-mono">{i.invoice_no}</td>
                      <td>{i.tenant_name}</td>
                      <td className="zc-sub">{i.period}</td>
                      <td className="zc-sub">{i.plan_name}</td>
                      <td className="zc-r zc-num">{i.billable_cabs ?? 0}<span className="zc-mut"> / {i.peak_cabs ?? 0}</span></td>
                      <td className="zc-r zc-num">{rupees(i.taxable_amount)}</td>
                      <td className="zc-r zc-num zc-mut">{rupees(i.gst_amount)}</td>
                      <td className="zc-r zc-num zc-strong">{rupees(i.total)}</td>
                      <td><InvoiceStatus status={i.status} /></td>
                      <td>
                        {i.status === "issued" && (
                          <button type="button" className="zc-btn zc-btn--sm" disabled={busy === i.id} onClick={() => mark(i)}>
                            {busy === i.id ? "Saving" : "Mark paid"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>

      <section className="zc-card" aria-labelledby="zc-audit-h">
        <div className="zc-card__head">
          <div><h2 id="zc-audit-h">Billing audit trail</h2><p>Append-only and field level: who moved a customer's rate, when, and why.</p></div>
        </div>
        {audit.error && !audit.data ? <ErrorState compact what="the audit trail" error={audit.error} onRetry={audit.reload} />
          : !audit.data ? <Loading compact label="Loading the audit trail" />
          : (audit.data.audit || []).length === 0 ? <Empty compact>No billing changes recorded yet.</Empty>
          : (
            <div className="zc-tablewrap">
              <table className="zc-table">
                <thead><tr><th>When</th><th>Scope</th><th>Customer</th><th>Field</th><th>Change</th><th>By</th><th>Reason</th></tr></thead>
                <tbody>
                  {audit.data.audit.map((a) => (
                    <tr key={a.id}>
                      <td className="zc-sub">{dateTime(a.created_at)}</td>
                      <td><span className="zc-tag">{a.scope}</span></td>
                      <td>{a.tenant_name || <span className="zc-mut">Platform</span>}</td>
                      <td className="zc-mono">{a.field}</td>
                      <td className="zc-mono">
                        <span className="zc-mut">{a.old_value || "empty"}</span> to <b>{a.new_value || "empty"}</b>
                      </td>
                      <td className="zc-sub">{a.changed_by}</td>
                      <td className="zc-wrap zc-sub">{a.reason || <span className="zc-mut">None given</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
    </div>
  );
}
