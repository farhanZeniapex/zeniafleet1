import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { Pill } from "../core/coreui.jsx";

/**
 * ONE TENANT'S COMMERCIAL TERMS.
 *
 * The screen a Zenia account manager lives in: move them to another tier,
 * negotiate a per-cab rate, grant a workspace their plan does not include, and
 * issue the month's invoice: each action writing an audit row that explains
 * itself later.
 *
 * A deliberate constraint: every rate input is BLANK when the tenant inherits
 * the plan's value, and shows a number only when a rate has actually been
 * negotiated. Pre-filling with the inherited figure would silently convert every
 * tenant into a bespoke deal the moment someone opened this page and saved.
 */

const money = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

function Field({ label, hint, children }) {
  return (
    <label className="pfield">
      <span className="pfield__label">{label}</span>
      {children}
      {hint ? <span className="pfield__hint">{hint}</span> : null}
    </label>
  );
}

export default function PlatformTenant({ id, onBack }) {
  const { loading, data, error, reload } = useAsync(() => api(`/platform/tenants/${id}`), [id]);
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState("");
  const [draft, setDraft] = useState(null);
  const [reason, setReason] = useState("");
  const say = (m) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? "" : t)), 3600); };

  const patch = async (body, label) => {
    setBusy(label);
    try {
      await api(`/platform/tenants/${id}/subscription`, { method: "PATCH", body: { ...body, reason: reason || undefined } });
      say(`${label} updated`);
      setDraft(null); setReason("");
      reload();
    } catch (e) { say(e.message); }
    setBusy("");
  };

  const toggleWs = async (w) => {
    setBusy(w.key);
    try {
      const r = await api(`/platform/tenants/${id}/workspaces`, { method: "PATCH", body: { key: w.key, on: !w.on, reason: reason || undefined } });
      say(`${w.label} ${w.on ? "revoked" : "granted"}: ${r.modules_affected} modules`);
      reload();
    } catch (e) { say(e.message); }
    setBusy("");
  };

  const issue = async () => {
    setBusy("invoice");
    try {
      const r = await api(`/platform/tenants/${id}/invoice`, { method: "POST", body: {} });
      say(r.already_existed
        ? `${r.invoice.invoice_no} already exists for this period, not re-issued`
        : `Issued ${r.invoice.invoice_no} · ${money(r.invoice.total)}`);
      reload();
    } catch (e) { say(e.message); }
    setBusy("");
  };

  if (error) return <div className="core"><div className="error-note">{error}</div></div>;
  if (loading || !data) return <div className="core"><div className="empty">Loading…</div></div>;

  const d = data;
  const sub = d.subscription || {};
  const v = (k) => (draft && k in draft ? draft[k] : sub[k] ?? "");
  const set = (k) => (e) => setDraft({ ...(draft || {}), [k]: e.target.value === "" ? null : e.target.value });

  return (
    <div className="core">
      <div className="core__crumb">
        <button className="linkish" onClick={onBack}>Zenia Platform</button> · {d.tenant.name}
      </div>
      <div className="page-head core__head">
        <div>
          <h1>{d.tenant.name}</h1>
          <div className="sub">
            {d.plan?.name} · {d.rates.billing_cycle} · {d.resolved.workspaces.length} workspaces · {d.resolved.modules.length} modules
          </div>
        </div>
        <div className="core__headbtns">
          <button className="btn ghost small" onClick={onBack}>← All tenants</button>
          <button className="btn small" disabled={busy === "invoice"} onClick={issue}>
            {busy === "invoice" ? "Issuing…" : "Issue invoice"}
          </button>
        </div>
      </div>

      <div className="core__grid2">
        {/* ── this period's bill ─────────────────────────────────────────── */}
        <div className="ccard">
          <div className="ccard__head">
            <div className="ccard__title">This period · {d.period}</div>
            <div className="ccard__sub">What the invoice will say if issued now</div>
          </div>
          <div className="table-wrap">
            <table className="ctable">
              <thead><tr><th>Line</th><th>Calculation</th><th>Amount</th></tr></thead>
              <tbody>
                {d.preview.lines.map((l, i) => (
                  <tr key={i}>
                    <td>{l.label}</td>
                    <td className="cmut mono">{l.detail || "-"}</td>
                    <td className="mono">{money(l.amount)}</td>
                  </tr>
                ))}
                {d.preview.discount_amount > 0 && (
                  <tr><td className="cmut">Discount ({d.preview.discount_percent}%)</td><td /><td className="mono">− {money(d.preview.discount_amount)}</td></tr>
                )}
                <tr><td className="cmut">GST {d.preview.gst_percent}%</td><td /><td className="mono">{money(d.preview.gst_amount)}</td></tr>
                <tr><td><b>Total</b></td><td /><td className="mono"><b>{money(d.preview.total)}</b></td></tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* ── usage vs limits ────────────────────────────────────────────── */}
        <div className="ccard">
          <div className="ccard__head">
            <div className="ccard__title">Usage against plan limits</div>
            <div className="ccard__sub">A tenant sitting over a limit is the signal to call them, not to cut them off</div>
          </div>
          <div className="cbars">
            {d.usage.map((u) => (
              <div key={u.key} className="cbar">
                <div className="cbar__label">{u.label}</div>
                <div className="cbar__track">
                  <span style={{
                    width: (u.pct == null ? 6 : Math.min(100, u.pct)) + "%",
                    background: u.over ? "#e11d48" : u.pct >= 85 ? "#d97706" : "#0d9488",
                  }} />
                </div>
                <div className="cbar__amt">{u.value}{u.limit == null ? " / ∞" : ` / ${u.limit}`}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── commercial terms ───────────────────────────────────────────── */}
      <div className="ccard">
        <div className="ccard__head">
          <div>
            <div className="ccard__title">Commercial terms</div>
            <div className="ccard__sub">
              Leave a rate blank to inherit the plan's value. An empty box means “whatever {d.plan?.name} charges”,
              so a later price rise reaches this tenant. Type a number only to override it permanently.
            </div>
          </div>
        </div>

        <div className="pform">
          <Field label="Plan" hint={`${d.plan?.billing_mode} billing`}>
            <select value={v("plan_key") || d.plan?.plan_key} onChange={set("plan_key")}>
              {d.plans.map((p) => <option key={p.plan_key} value={p.plan_key}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Billing cycle" hint="yearly applies the plan's annual discount">
            <select value={v("billing_cycle") || "monthly"} onChange={set("billing_cycle")}>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </Field>
          <Field label="Status">
            <select value={v("status") || "active"} onChange={set("status")}>
              <option value="active">Active</option>
              <option value="trial">Trial</option>
              <option value="suspended">Suspended</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </Field>
          <Field label="Payment">
            <select value={v("payment_status") || "pending"} onChange={set("payment_status")}>
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
              <option value="overdue">Overdue</option>
            </select>
          </Field>

          <Field label="Base ₹ / month" hint={`plan: ${money(d.plan?.base_price)}`}>
            <input type="number" value={v("base_price") ?? ""} placeholder={String(d.plan?.base_price ?? 0)} onChange={set("base_price")} />
          </Field>
          <Field label="₹ per cab" hint={`plan: ${money(d.plan?.price_per_cab)}`}>
            <input type="number" value={v("price_per_cab") ?? ""} placeholder={String(d.plan?.price_per_cab ?? 0)} onChange={set("price_per_cab")} />
          </Field>
          <Field label="Included cabs" hint={`plan: ${d.plan?.included_cabs ?? 0}`}>
            <input type="number" value={v("included_cabs") ?? ""} placeholder={String(d.plan?.included_cabs ?? 0)} onChange={set("included_cabs")} />
          </Field>
          <Field label={`₹ per ${d.plan?.trip_pack_size || 10}-trip pack`} hint={`plan: ${money(d.plan?.price_per_trip_pack)}`}>
            <input type="number" value={v("price_per_trip_pack") ?? ""} placeholder={String(d.plan?.price_per_trip_pack ?? 0)} onChange={set("price_per_trip_pack")} />
          </Field>
          <Field label="Discount %" hint="stacks with the yearly discount">
            <input type="number" value={v("discount_percent") ?? ""} placeholder="0" onChange={set("discount_percent")} />
          </Field>
          <Field label="GSTIN" hint="snapshotted onto each invoice">
            <input value={v("gstin") ?? ""} placeholder="not set" onChange={set("gstin")} />
          </Field>
        </div>

        <div className="pform__foot">
          <input className="pform__reason" placeholder="Why is this changing? (recorded in the audit trail)"
            value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn" disabled={!draft || busy === "terms"} onClick={() => patch(draft, "terms")}>
            {busy === "terms" ? "Saving…" : "Save terms"}
          </button>
          {draft && <button className="btn ghost" onClick={() => setDraft(null)}>Discard</button>}
        </div>
      </div>

      {/* ── workspace grants ───────────────────────────────────────────── */}
      <div className="ccard">
        <div className="ccard__head">
          <div>
            <div className="ccard__title">Workspace grants</div>
            <div className="ccard__sub">
              Granting a workspace the plan does not include marks this tenant as a bespoke deal: the
              negotiated list then wins over the plan, including after a tier change.
            </div>
          </div>
        </div>
        <div className="wsgrid">
          {d.workspaces.map((w) => (
            <button key={w.key} className={`wsent wsent--btn ${w.on ? "on" : "off"}`}
              disabled={busy === w.key || w.key === "enterprise_core"}
              title={w.key === "enterprise_core" ? "Holds the masters every workspace reads, so it cannot be revoked" : ""}
              onClick={() => toggleWs(w)}>
              <div className="wsent__top">
                <b>{w.label}</b>
                <Pill tone={w.on ? "ok" : "mut"}>{busy === w.key ? "…" : w.on ? "Granted" : "Off"}</Pill>
              </div>
              <div className="wsent__sub">{w.modules.filter((m) => m.on).length} / {w.modules.length} modules</div>
            </button>
          ))}
        </div>
      </div>

      {/* ── history ────────────────────────────────────────────────────── */}
      <div className="core__grid2">
        <div className="ccard">
          <div className="ccard__head"><div className="ccard__title">Invoices</div></div>
          {d.invoices.length === 0 ? <div className="empty">None issued yet.</div> : (
            <div className="table-wrap">
              <table className="ctable">
                <thead><tr><th>Invoice</th><th>Period</th><th>Total</th><th>Status</th></tr></thead>
                <tbody>
                  {d.invoices.map((i) => (
                    <tr key={i.id}>
                      <td className="mono">{i.invoice_no}</td><td>{i.period}</td>
                      <td className="mono">{money(i.total)}</td>
                      <td><Pill tone={i.status === "paid" ? "ok" : i.status === "void" ? "mut" : "warn"}>{i.status}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="ccard">
          <div className="ccard__head"><div className="ccard__title">Change history</div></div>
          {d.audit.length === 0 ? <div className="empty">No changes recorded.</div> : (
            <div className="table-wrap">
              <table className="ctable">
                <thead><tr><th>When</th><th>Field</th><th>Change</th><th>Reason</th></tr></thead>
                <tbody>
                  {d.audit.map((a) => (
                    <tr key={a.id}>
                      <td className="cmut">{new Date(a.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                      <td className="mono">{a.field}</td>
                      <td className="mono"><span className="cmut">{a.old_value || "empty"}</span> to <b>{a.new_value || "empty"}</b></td>
                      <td className="cmut">{a.reason || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {toast && <div className="ctoast">{toast}</div>}
    </div>
  );
}
