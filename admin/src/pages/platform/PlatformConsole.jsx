import React, { useEffect, useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { Pill, Kpi } from "../core/coreui.jsx";
import PlatformTenant from "./PlatformTenant.jsx";
import PlatformPlans from "./PlatformPlans.jsx";

/**
 * ZENIA'S OWN CONSOLE: every tenant's commercial terms in one place.
 *
 * This is the surface a SaaS usually bolts on last and regrets: without it,
 * changing a customer's price means a SQL statement, and nobody can answer
 * "what is our MRR" without exporting a spreadsheet.
 *
 * Four tabs, in the order the work actually happens:
 *   Overview  → is the business healthy, who is big, who is unpaid
 *   Tenants   → open one customer, change their terms, issue their invoice
 *   Plans     → change what a tier costs and unlocks, for everyone on it
 *   Billing   → the invoice ledger and the audit trail
 */

const TABS = [
  ["overview", "Overview"],
  ["tenants", "Tenants"],
  ["plans", "Plans"],
  ["billing", "Billing & Audit"],
];

function Overview({ onOpenTenant }) {
  const { loading, data, error } = useAsync(() => api("/platform/overview"), []);
  if (error) return <div className="error-note">{error}</div>;
  if (loading || !data) return <div className="empty">Loading…</div>;
  const k = data.kpis;

  return (
    <>
      <div className="ckpis">
        <Kpi t="Monthly recurring revenue" v={k.mrr_label} s={`${k.arr_label} annualised`} accent="#0d9488" />
        <Kpi t="Tenants" v={k.tenants} s={`${k.active} active · ${k.suspended} suspended`} />
        <Kpi t="Cabs on the platform" v={k.cabs.toLocaleString("en-IN")} s="metered across all tenants" />
        <Kpi t="Trips this period" v={k.trips.toLocaleString("en-IN")} s={`${k.unpaid_invoices} invoice(s) unpaid`}
          accent={k.unpaid_invoices > 0 ? "#d97706" : undefined} />
      </div>

      <div className="core__grid2">
        <div className="ccard">
          <div className="ccard__head">
            <div className="ccard__title">Revenue by tenant</div>
            <div className="ccard__sub">Computed by the billing engine, not estimated: these are the figures that will be invoiced</div>
          </div>
          <div className="table-wrap">
            <table className="ctable">
              <thead><tr><th>Tenant</th><th>Plan</th><th>Cabs</th><th>Trips</th><th>Monthly</th></tr></thead>
              <tbody>
                {data.tenants.map((t) => (
                  <tr key={t.tenant_id} className="row-click" onClick={() => onOpenTenant(t.tenant_id)}>
                    <td><b>{t.name}</b></td>
                    <td><span className="cpill" style={{ background: "#f4f6f9", color: t.color || "#475569" }}>{t.plan_name}</span></td>
                    <td className="mono">{t.cabs}</td>
                    <td className="mono">{t.trips}</td>
                    <td className="mono"><b>{t.monthly_label}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="ccard">
          <div className="ccard__head">
            <div className="ccard__title">Plan mix</div>
            <div className="ccard__sub">Where the customer base sits today</div>
          </div>
          <div className="cbars">
            {data.distribution.map((p) => {
              const pct = k.tenants ? Math.round((p.tenants / k.tenants) * 100) : 0;
              return (
                <div key={p.plan_key} className="cbar">
                  <div className="cbar__label">{p.name}</div>
                  <div className="cbar__track"><span style={{ width: Math.max(pct, p.tenants ? 4 : 0) + "%", background: p.color || "#0d9488" }} /></div>
                  <div className="cbar__amt">{p.tenants}</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}

function Tenants({ onOpenTenant }) {
  const [adding, setAdding] = useState(false);
  const { loading, data, error, reload } = useAsync(() => api("/platform/tenants"), []);
  if (error) return <div className="error-note">{error}</div>;
  if (loading || !data) return <div className="empty">Loading…</div>;

  return (
    <div className="ccard">
      {adding && (
        <OnboardTenant
          onClose={() => setAdding(false)}
          onDone={() => { setAdding(false); reload(); }}
        />
      )}
      <div className="ccard__head">
        <div>
          <div className="ccard__title">All tenants</div>
          <div className="ccard__sub">Open one to change its plan, negotiate rates, grant a workspace or issue an invoice</div>
        </div>
        <div className="ccard__headright">
          <span className="ccard__sub mono">{data.period}</span>
          <button className="btn btn--go" onClick={() => setAdding(true)}>+ New tenant</button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="ctable">
          <thead>
            <tr>
              <th>Tenant</th><th>Plan</th><th>Cycle</th><th>Workspaces</th>
              <th>Cabs</th><th>Drivers</th><th>Trips</th><th>Monthly</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {data.tenants.map((t) => (
              <tr key={t.id} className="row-click" onClick={() => onOpenTenant(t.id)}>
                <td>
                  <b>{t.name}</b>
                  {t.has_overrides ? <span className="cmut" title="This tenant has negotiated terms that differ from the plan"> · bespoke</span> : null}
                </td>
                <td><span className="cpill" style={{ background: "#f4f6f9", color: t.plan_color || "#475569" }}>{t.plan_name}</span></td>
                <td className="cmut">{t.billing_cycle}</td>
                <td className="mono">{t.workspace_count}<span className="cmut"> / {t.module_count} mod</span></td>
                <td className="mono">{t.cabs}</td>
                <td className="mono">{t.drivers}</td>
                <td className="mono">{t.trips}</td>
                <td className="mono"><b>{t.monthly_label}</b></td>
                <td>
                  <Pill tone={t.sub_status === "active" ? "ok" : t.sub_status === "suspended" ? "bad" : "warn"}>{t.sub_status}</Pill>
                  {t.payment_status !== "paid" ? <Pill tone="warn">{t.payment_status}</Pill> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Onboard a new customer.
 *
 * One form, one call: tenant + subscription + entitlements + their folder in
 * the document bucket. The slug is shown as it will appear in S3 because it is
 * the one field here that cannot be changed later: every document a tenant
 * ever uploads is filed under it.
 */
function OnboardTenant({ onClose, onDone }) {
  const [f, setF] = useState({
    name: "", slug: "", plan_key: "", billing_cycle: "monthly", trial: false,
    admin_name: "", admin_email: "", admin_password: "",
  });
  const [plans, setPlans] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(null);

  useEffect(() => {
    api("/platform/plans").then((r) => {
      setPlans(r.plans || []);
      setF((v) => (v.plan_key ? v : { ...v, plan_key: (r.plans || [])[0]?.plan_key || "" }));
    }).catch((e) => setErr(e.message));
  }, []);

  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const autoSlug = String(f.slug || f.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

  const submit = async () => {
    setErr(""); setBusy(true);
    try {
      // api() stringifies the body itself: pre-stringifying here double-encoded
      // the payload and the server refused it as "not valid JSON"
      const res = await api("/platform/tenants", { method: "POST", body: { ...f, slug: autoSlug } });
      setDone(res);
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  if (done) {
    return (
      <div className="gmodal-wrap" onClick={onDone}>
        <div className="gmodal" onClick={(e) => e.stopPropagation()}>
          <h2>{done.tenant.name} is live</h2>
          <div className="gmodal__sub">
            Plan <b>{done.plan}</b> · {done.workspaces.length} workspace(s) · {done.modules} module(s)
          </div>
          <div className="onb__done">
            <div><span>Document folder</span><code>{done.storage.prefix || `${done.tenant.slug} (local disk)`}</code></div>
            <div><span>First admin</span><code>{done.admin_user ? done.admin_user.email : "none yet: add a user before they can sign in"}</code></div>
          </div>
          {!done.storage.ok && <div className="docpack__err">{done.storage.note}</div>}
          <div className="gmodal__foot"><button className="btn" onClick={onDone}>Done</button></div>
        </div>
      </div>
    );
  }

  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>New tenant</h2>
        <div className="gmodal__sub">Creates the company, its subscription, its module access and its folder in the document bucket.</div>

        {err && <div className="docpack__err">{err}</div>}

        <div className="onb__grid">
          <label className="onb__row"><span>Company name</span>
            <input value={f.name} onChange={set("name")} placeholder="e.g. Skyline Travels Pvt Ltd" autoFocus />
          </label>
          <label className="onb__row"><span>Slug</span>
            <input value={f.slug} onChange={set("slug")} placeholder={autoSlug || "auto from the name"} />
          </label>
          <div className="onb__note">
            Documents will be filed under <code>ZENIA_DOCS/{(autoSlug || "SLUG").toUpperCase()}/</code>: this cannot be changed later.
          </div>

          <label className="onb__row"><span>Plan</span>
            <select value={f.plan_key} onChange={set("plan_key")}>
              {plans.map((p) => <option key={p.plan_key} value={p.plan_key}>{p.name}</option>)}
            </select>
          </label>
          <label className="onb__row"><span>Billing cycle</span>
            <select value={f.billing_cycle} onChange={set("billing_cycle")}>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </label>
          <label className="onb__check">
            <input type="checkbox" checked={f.trial} onChange={set("trial")} />
            <span>Start on a 14-day trial</span>
          </label>

          <div className="onb__sep">First admin: optional, add later if you prefer</div>
          <label className="onb__row"><span>Name</span>
            <input value={f.admin_name} onChange={set("admin_name")} placeholder="Their contact person" />
          </label>
          <label className="onb__row"><span>Email</span>
            <input value={f.admin_email} onChange={set("admin_email")} placeholder="owner@company.com" />
          </label>
          <label className="onb__row"><span>Initial password</span>
            <input type="password" value={f.admin_password} onChange={set("admin_password")} placeholder="at least 10 characters" />
          </label>
          <div className="onb__note">
            You set this and hand it over yourself: Zenia never generates a password, because a
            generated one would have to travel back through this screen to reach the customer.
          </div>
        </div>

        <div className="gmodal__foot">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn--go" onClick={submit} disabled={busy || !f.name.trim() || !f.plan_key}>
            {busy ? "Creating…" : "Create tenant"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Billing() {
  const { loading, data, error, reload } = useAsync(() => api("/platform/invoices"), []);
  const audit = useAsync(() => api("/platform/audit"), []);
  const [busy, setBusy] = useState(0);

  const mark = async (id, status) => {
    setBusy(id);
    try { await api(`/platform/invoices/${id}`, { method: "PATCH", body: { status } }); reload(); }
    finally { setBusy(0); }
  };

  if (error) return <div className="error-note">{error}</div>;
  if (loading || !data) return <div className="empty">Loading…</div>;

  return (
    <>
      <div className="ccard">
        <div className="ccard__head">
          <div>
            <div className="ccard__title">Invoice ledger</div>
            <div className="ccard__sub">Every invoice Zenia has issued to a tenant</div>
          </div>
          <div className="ccard__sub mono">
            ₹{data.totals.issued.toLocaleString("en-IN")} outstanding · ₹{data.totals.paid.toLocaleString("en-IN")} collected
          </div>
        </div>
        {data.invoices.length === 0 ? (
          <div className="empty">No invoices issued yet. Open a tenant and use “Issue invoice”.</div>
        ) : (
          <div className="table-wrap">
            <table className="ctable">
              <thead><tr><th>Invoice</th><th>Tenant</th><th>Period</th><th>Plan</th><th>Cabs</th><th>Taxable</th><th>GST</th><th>Total</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {data.invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="mono">{i.invoice_no}</td>
                    <td>{i.tenant_name}</td>
                    <td>{i.period}</td>
                    <td className="cmut">{i.plan_name}</td>
                    <td className="mono">{i.billable_cabs}<span className="cmut"> / {i.peak_cabs}</span></td>
                    <td className="mono">₹{i.taxable_amount.toLocaleString("en-IN")}</td>
                    <td className="mono cmut">₹{i.gst_amount.toLocaleString("en-IN")}</td>
                    <td className="mono"><b>₹{i.total.toLocaleString("en-IN")}</b></td>
                    <td><Pill tone={i.status === "paid" ? "ok" : i.status === "void" ? "mut" : "warn"}>{i.status}</Pill></td>
                    <td>
                      {i.status === "issued" && (
                        <button className="btn small" disabled={busy === i.id} onClick={() => mark(i.id, "paid")}>
                          {busy === i.id ? "…" : "Mark paid"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="ccard">
        <div className="ccard__head">
          <div className="ccard__title">Billing audit trail</div>
          <div className="ccard__sub">
            Append-only and field-level. This is what answers “who moved this tenant's rate, when, and why”.
          </div>
        </div>
        {audit.loading || !audit.data ? <div className="empty">Loading…</div>
          : audit.data.audit.length === 0 ? <div className="empty">No billing changes recorded yet.</div> : (
          <div className="table-wrap">
            <table className="ctable">
              <thead><tr><th>When</th><th>Scope</th><th>Tenant</th><th>Field</th><th>Change</th><th>By</th><th>Reason</th></tr></thead>
              <tbody>
                {audit.data.audit.map((a) => (
                  <tr key={a.id}>
                    <td className="cmut">{new Date(a.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                    <td><Pill tone={a.scope === "invoice" ? "info" : a.scope === "plan" ? "violet" : "mut"}>{a.scope}</Pill></td>
                    <td>{a.tenant_name || <span className="cmut">platform</span>}</td>
                    <td className="mono">{a.field}</td>
                    <td className="mono">
                      <span className="cmut">{a.old_value || "-"}</span> → <b>{a.new_value || "-"}</b>
                    </td>
                    <td className="cmut">{a.changed_by}</td>
                    <td className="cmut">{a.reason || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

export default function PlatformConsole() {
  const [tab, setTab] = useState("overview");
  const [tenantId, setTenantId] = useState(null);

  if (tenantId) return <PlatformTenant id={tenantId} onBack={() => setTenantId(null)} />;

  return (
    <div className="core">
      <div className="core__crumb">Zenia Platform</div>
      <div className="page-head core__head">
        <div>
          <h1>Platform Console</h1>
          <div className="sub">Plans, tenants and platform billing: visible to Zenia staff only</div>
        </div>
      </div>

      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === "overview" && <Overview onOpenTenant={setTenantId} />}
      {tab === "tenants" && <Tenants onOpenTenant={setTenantId} />}
      {tab === "plans" && <PlatformPlans />}
      {tab === "billing" && <Billing />}
    </div>
  );
}
