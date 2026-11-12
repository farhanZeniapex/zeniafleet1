import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import Icon from "../../icons.jsx";
import { api } from "../../api.js";
import {
  Alert, CopyText, Empty, ErrorState, Field, Loading, Progress, Segmented, Sheet, SortTh, Status, sortRows, useLoad, useToast,
} from "./ui.jsx";
import { ACCOUNT_META, ACCOUNT_TYPES, EMAIL_RE, count, rupees, slugify } from "./model.js";

/**
 * CUSTOMERS: every tenant account. New customers normally arrive from a lead
 * (Sales, Start trial). "Create account" stays for internal and demo accounts.
 */
export default function Customers() {
  const [params, setParams] = useSearchParams();
  const type = params.get("type") || "all";
  const plan = params.get("plan") || "";
  const [text, setText] = useState(params.get("q") || "");
  const [sort, setSort] = useState({ key: "name", dir: "asc" });
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const q = useLoad(() => api("/platform/tenants"), []);

  const setParam = (k, v) => {
    const next = new URLSearchParams(params);
    if (v && v !== "all") next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  const tenants = q.data?.tenants || [];
  const plans = useMemo(() => {
    const m = new Map();
    tenants.forEach((t) => { if (t.plan_key) m.set(t.plan_key, t.plan_name || t.plan_key); });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [tenants]);
  const typeOf = (t) => t.account_type || "paying";
  const counts = Object.fromEntries(ACCOUNT_TYPES.map((a) => [a.key, tenants.filter((t) => typeOf(t) === a.key).length]));

  const s = text.trim().toLowerCase();
  const filtered = tenants.filter((t) =>
    (type === "all" || typeOf(t) === type)
    && (!plan || t.plan_key === plan)
    && (!s || [t.name, t.slug, t.plan_name].some((v) => String(v || "").toLowerCase().includes(s))));
  const rows = sortRows(filtered, sort, (t, k) => (
    k === "onboarding_progress" || k === "monthly" || k === "cabs" || k === "workspace_count" || k === "trial_days_left"
      ? (t[k] == null ? null : Number(t[k]))
      : k === "account_type" ? typeOf(t) : t[k]));

  return (
    <div>
      <div className="zc-pagehead">
        <div>
          <h2>Customers</h2>
          <p>Every account on ZeniaFleets: paying customers, trials, demos and our own internal accounts.</p>
        </div>
        <div className="zc-pagehead__actions">
          <button type="button" className="zc-btn" onClick={() => setCreating(true)} title="For internal and demo accounts">Create account</button>
          <Link className="zc-btn zc-btn--primary" to="/zenia/sales?new=1"><Icon name="plus" size={15} />Add lead</Link>
        </div>
      </div>

      <div className="zc-card">
        <div className="zc-toolbar">
          <Segmented label="Account type" value={type} onChange={(v) => setParam("type", v)}
            options={[{ value: "all", label: "All", count: tenants.length }, ...ACCOUNT_TYPES.map((a) => ({ value: a.key, label: a.label, count: counts[a.key] }))]} />
          <div className="zc-toolbar__right">
            <div className="zc-filter-search">
              <Icon name="search" size={14} />
              <label className="zc-sr" htmlFor="zc-cust-q">Search customers</label>
              <input id="zc-cust-q" className="zc-input" type="search" placeholder="Name or slug" value={text}
                onChange={(e) => { setText(e.target.value); setParam("q", e.target.value.trim()); }} />
            </div>
            <label className="zc-sr" htmlFor="zc-cust-plan">Plan</label>
            <select id="zc-cust-plan" className="zc-select" value={plan} onChange={(e) => setParam("plan", e.target.value)}>
              <option value="">All plans</option>
              {plans.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
          </div>
        </div>

        {q.error && !q.data ? <ErrorState compact what="customers" error={q.error} onRetry={q.reload} />
          : !q.data ? <Loading compact label="Loading customers" />
          : rows.length === 0 ? (
            <Empty compact title={tenants.length ? "No customer matches" : "No customers yet"}>
              {tenants.length ? "Clear the search or pick another account type." : "Start a trial from a lead in Sales and the account appears here."}
            </Empty>
          ) : (
            <div className="zc-tablewrap">
              <table className="zc-table">
                <thead>
                  <tr>
                    <SortTh k="name" sort={sort} setSort={setSort}>Customer</SortTh>
                    <SortTh k="account_type" sort={sort} setSort={setSort}>Type</SortTh>
                    <SortTh k="plan_name" sort={sort} setSort={setSort}>Plan</SortTh>
                    <SortTh k="workspace_count" sort={sort} setSort={setSort} right>Workspaces</SortTh>
                    <SortTh k="cabs" sort={sort} setSort={setSort} right>Cabs</SortTh>
                    <SortTh k="monthly" sort={sort} setSort={setSort} right>MRR</SortTh>
                    <SortTh k="trial_days_left" sort={sort} setSort={setSort}>Trial</SortTh>
                    <SortTh k="onboarding_progress" sort={sort} setSort={setSort}>Onboarding</SortTh>
                    <SortTh k="status" sort={sort} setSort={setSort}>Status</SortTh>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => {
                    const acct = ACCOUNT_META[typeOf(t)] || ACCOUNT_META.paying;
                    const suspended = t.status === "suspended" || t.sub_status === "suspended";
                    return (
                      <tr key={t.id} className="zc-click" onClick={(e) => { if (!e.target.closest("a,button")) navigate(`/zenia/customers/${t.id}`); }}>
                        <td className="zc-cellmain"><Link to={`/zenia/customers/${t.id}`}><b>{t.name}</b></Link><small className="zc-mono">{t.slug}</small></td>
                        <td><Status tone={acct.tone}>{acct.label}</Status></td>
                        <td className="zc-sub">{t.plan_name || <span className="zc-mut">No plan</span>}</td>
                        <td className="zc-r zc-num">{count(t.workspace_count)}</td>
                        <td className="zc-r zc-num">{count(t.cabs)}</td>
                        <td className="zc-r zc-num">{rupees(t.monthly)}</td>
                        <td>
                          {typeOf(t) === "trial" && t.trial_days_left != null
                            ? <span className={t.trial_days_left <= 3 ? "zc-due zc-due--late" : "zc-due"}>{t.trial_days_left <= 0 ? "Ended" : `${t.trial_days_left} days left`}</span>
                            : <span className="zc-mut">None</span>}
                        </td>
                        <td>
                          {t.onboarding_progress == null ? <span className="zc-mut">Not tracked</span> : (
                            <span className="zc-minibar"><Progress value={t.onboarding_progress} label={`${t.name} onboarding`} /><span className="zc-num zc-small">{Math.round(t.onboarding_progress)}%</span></span>
                          )}
                        </td>
                        <td>
                          {suspended ? <Status tone="bad">Suspended</Status> : <Status tone="ok">Active</Status>}
                          {t.payment_status && t.payment_status !== "paid" && typeOf(t) === "paying" ? <> <Status tone="warn">{t.payment_status === "overdue" ? "Overdue" : "Unpaid"}</Status></> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </div>

      {creating && <CreateAccountSheet onClose={() => setCreating(false)} onCreated={() => q.reload()} />}
    </div>
  );
}

/**
 * Direct account creation for internal and demo accounts. Same call as the
 * original platform console (POST /platform/tenants): tenant, subscription,
 * entitlements and document folder in one go. Real customers should come
 * through a lead so the sale is tracked.
 */
function CreateAccountSheet({ onClose, onCreated }) {
  const say = useToast();
  const navigate = useNavigate();
  const [f, setF] = useState({ name: "", slug: "", plan_key: "", billing_cycle: "monthly", trial: false, admin_name: "", admin_email: "", admin_password: "" });
  const [plans, setPlans] = useState(null);
  const [plansErr, setPlansErr] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(null);

  useEffect(() => {
    api("/platform/plans")
      .then((r) => { setPlans(r.plans || []); setF((v) => (v.plan_key ? v : { ...v, plan_key: (r.plans || [])[0]?.plan_key || "" })); })
      .catch((e) => setPlansErr(e.message));
  }, []);

  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const slug = slugify(f.slug || f.name);
  const anyAdmin = f.admin_name || f.admin_email || f.admin_password;
  const problems = {
    name: !f.name.trim() ? "Enter the account name." : "",
    slug: slug.length < 3 ? "The slug needs at least 3 letters or numbers." : "",
    plan_key: !f.plan_key ? "Pick a plan." : "",
    admin_email: anyAdmin && !EMAIL_RE.test(f.admin_email.trim()) ? "Enter a valid email, or clear the admin fields." : "",
    admin_password: anyAdmin && f.admin_password.length < 10 ? "Use at least 10 characters." : "",
  };
  const invalid = Object.values(problems).some(Boolean);
  const show = (k) => (touched ? problems[k] : "");

  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (invalid) return;
    setBusy(true); setErr("");
    try {
      const res = await api("/platform/tenants", { method: "POST", body: { ...f, name: f.name.trim(), slug } });
      setDone(res);
      onCreated?.();
      say(`${res.tenant?.name || f.name} created`);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Sheet key="done" title={`${done.tenant?.name || f.name} is ready`} sub="The account, its subscription and its document folder exist." onClose={onClose}
        footer={<>
          <button type="button" className="zc-btn" onClick={onClose}>Close</button>
          <button type="button" className="zc-btn zc-btn--dark" onClick={() => navigate(`/zenia/customers/${done.tenant?.id}`)}>Open account</button>
        </>}>
        <div className="zc-stack">
          <dl className="zc-dl">
            <dt>Plan</dt><dd>{done.plan}</dd>
            <dt>Workspaces</dt><dd>{(done.workspaces || []).length}</dd>
            <dt>Document folder</dt><dd className="zc-mono">{done.storage?.prefix || `${done.tenant?.slug} (local disk)`}</dd>
            <dt>First admin</dt><dd>{done.admin_user ? done.admin_user.email : "None yet. Add a user before anyone can sign in."}</dd>
          </dl>
          {done.storage && !done.storage.ok && <Alert tone="warn">{done.storage.note}</Alert>}
          {done.tenant?.slug && <Field label="Slug"><div><CopyText label="slug" value={done.tenant.slug} /></div></Field>}
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet key="form" title="Create account" sub="For internal and demo accounts. Customers should start as a lead so the sale is tracked." onClose={onClose}
      footer={<>
        <button type="button" className="zc-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="zc-create-acct" className="zc-btn zc-btn--primary" disabled={busy || !plans}>{busy ? "Creating" : "Create account"}</button>
      </>}>
      <form id="zc-create-acct" className="zc-form" onSubmit={submit} noValidate>
        <div className="zc-field--full">
          <Alert tone="info">Selling to a new customer? <Link to="/zenia/sales?new=1" onClick={onClose}>Add a lead</Link> and use Start trial instead.</Alert>
        </div>
        {err && <div className="zc-field--full"><Alert tone="bad">Could not create the account: {err}</Alert></div>}
        {plansErr && <div className="zc-field--full"><Alert tone="bad">Could not load plans: {plansErr}. Reload the page and try again.</Alert></div>}
        <Field label="Account name" full error={show("name")}><input className="zc-input" value={f.name} onChange={set("name")} placeholder="e.g. ZeniaFleets Demo" data-autofocus /></Field>
        <Field label="Slug" error={show("slug")} hint={`Documents are filed under ZENIA_DOCS/${(slug || "SLUG").toUpperCase()}/. This cannot be changed later.`}>
          <input className="zc-input zc-mono" value={f.slug} onChange={set("slug")} placeholder={slug || "auto from the name"} />
        </Field>
        <Field label="Plan" error={show("plan_key")}>
          <select className="zc-select" value={f.plan_key} onChange={set("plan_key")} disabled={!plans}>
            {!plans && <option value="">Loading plans</option>}
            {(plans || []).map((p) => <option key={p.plan_key} value={p.plan_key}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Billing cycle">
          <select className="zc-select" value={f.billing_cycle} onChange={set("billing_cycle")}>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </select>
        </Field>
        <div className="zc-field" style={{ justifyContent: "flex-end" }}>
          <label className="zc-check" style={{ height: 36 }}><input type="checkbox" checked={f.trial} onChange={set("trial")} />Start on a 14-day trial</label>
        </div>
        <p className="zc-field--full zc-label" style={{ marginTop: 6 }}>First admin (optional, you can add one later)</p>
        <Field label="Name"><input className="zc-input" value={f.admin_name} onChange={set("admin_name")} /></Field>
        <Field label="Email" error={show("admin_email")}><input className="zc-input" type="email" value={f.admin_email} onChange={set("admin_email")} /></Field>
        <Field label="Initial password" full error={show("admin_password")} hint="You set it and hand it over yourself. At least 10 characters.">
          <input className="zc-input" type="password" autoComplete="new-password" value={f.admin_password} onChange={set("admin_password")} />
        </Field>
      </form>
    </Sheet>
  );
}
