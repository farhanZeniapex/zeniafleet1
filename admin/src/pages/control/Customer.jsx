import React, { useEffect, useState } from "react";
import { Link, NavLink, Navigate, useNavigate, useParams } from "react-router-dom";
import { api } from "../../api.js";
import PlatformTenant from "../platform/PlatformTenant.jsx";
import { Alert, ErrorState, Field, Loading, Segmented, Status, useLoad, useToast } from "./ui.jsx";
import { OnboardingTab, IntegrationsTab, WebsiteTab, DemoTab, InvoicesTab, Confirm } from "./CustomerTabs.jsx";
import { QuoteSummary } from "./QuoteBuilder.jsx";
import { ACCOUNT_META, ACCOUNT_TYPES, count, daysUntil, rupees, shortDate, workspaceLabel } from "./model.js";

/**
 * ONE CUSTOMER ACCOUNT. Tabs in the order the work happens: overview and
 * account controls, the commercial terms (the existing PlatformTenant screen),
 * onboarding, integrations, website keys and domains, demo data, invoices.
 */
/**
 * The quote as the subscription will bill it: without the one-time setup
 * line, with GST on the recurring price only. The setup fee is shown to staff
 * separately, because it has to be invoiced by hand.
 */
function withoutSetup(q) {
  if (!q || !(Number(q.setup_fee) > 0)) return q;
  const pct = Number.isFinite(Number(q.gst_pct)) ? Number(q.gst_pct) : 18;
  const recurring = q.cycle === "yearly" ? q.yearly : q.monthly;
  const gst = Math.round((recurring * pct) / 100);
  return { ...q, lines: (q.lines || []).filter((l) => !l.one_time), setup_fee: 0, gst, first_invoice: recurring + gst };
}

const TABS = [
  ["overview", "Overview"],
  ["plan", "Plan & billing"],
  ["onboarding", "Onboarding"],
  ["integrations", "Integrations"],
  ["website", "Website & domains"],
  ["demo", "Demo data"],
  ["invoices", "Invoices"],
];

export default function Customer() {
  const { tenantId, tab = "overview" } = useParams();
  const navigate = useNavigate();
  const list = useLoad(() => api("/platform/tenants"), []);
  const detail = useLoad(() => api(`/platform/tenants/${tenantId}`), [tenantId]);

  if (!TABS.some(([k]) => k === tab)) return <Navigate to={`/zenia/customers/${tenantId}`} replace />;

  const row = (list.data?.tenants || []).find((t) => String(t.id) === String(tenantId));
  const d = detail.data;
  const name = row?.name || d?.tenant?.name;

  if (!row && !d) {
    if ((list.error && detail.error) || (list.data && !row && detail.error)) {
      return (
        <div>
          <div className="zc-crumbs"><Link to="/zenia/customers">Customers</Link><span>/</span><span>Account {tenantId}</span></div>
          <ErrorState what="this customer" error={detail.error || list.error} onRetry={() => { list.reload(); detail.reload(); }} />
        </div>
      );
    }
    return <Loading label="Loading the customer" />;
  }

  const reloadAll = () => { list.reload(); detail.reload(); };
  const acct = ACCOUNT_META[row?.account_type || "paying"] || ACCOUNT_META.paying;
  const suspended = row?.status === "suspended" || row?.sub_status === "suspended" || d?.tenant?.status === "suspended";
  const slug = row?.slug || d?.tenant?.slug;

  return (
    <div>
      <div className="zc-crumbs"><Link to="/zenia/customers">Customers</Link><span>/</span><span>{name}</span></div>
      <div className="zc-rechead">
        <div>
          <h2>{name}</h2>
          <div className="zc-rechead__meta">
            <Status tone={acct.tone}>{acct.label}</Status>
            {suspended ? <Status tone="bad">Suspended</Status> : <Status tone="ok">Active</Status>}
            {slug && <span className="zc-mono">{slug}</span>}
            {(row?.plan_name || d?.plan?.name) && <span>{row?.plan_name || d?.plan?.name}</span>}
            {row?.account_type === "trial" && row?.trial_days_left != null && <span>{row.trial_days_left < 0 ? `Trial ended ${-row.trial_days_left} days ago` : row.trial_days_left === 0 ? "Trial ends today" : `${row.trial_days_left} trial days left`}</span>}
          </div>
        </div>
      </div>

      <nav className="zc-tabs" aria-label="Customer sections">
        {TABS.map(([k, label]) => (
          <NavLink key={k} end to={k === "overview" ? `/zenia/customers/${tenantId}` : `/zenia/customers/${tenantId}/${k}`}
            className={({ isActive }) => `zc-tab${isActive ? " on" : ""}`}>
            {label}
          </NavLink>
        ))}
      </nav>

      {tab === "overview" && <Overview id={tenantId} row={row} detail={d} detailError={detail.error} onChanged={reloadAll} />}
      {tab === "plan" && (
        <div className="zc-legacy">
          <PlatformTenant id={tenantId} onBack={() => navigate("/zenia/customers")} />
        </div>
      )}
      {tab === "onboarding" && <OnboardingTab id={tenantId} onChanged={list.reload} />}
      {tab === "integrations" && <IntegrationsTab id={tenantId} />}
      {tab === "website" && <WebsiteTab id={tenantId} />}
      {tab === "demo" && <DemoTab id={tenantId} slug={slug} accountType={row?.account_type || "paying"} />}
      {tab === "invoices" && <InvoicesTab id={tenantId} detail={detail} />}
    </div>
  );
}

function Overview({ id, row, detail: d, detailError, onChanged }) {
  const say = useToast();
  const onb = useLoad(() => api(`/platform/tenants/${id}/onboarding`), [id]);
  const leadId = row?.lead_id;
  const lead = useLoad(() => (leadId ? api(`/platform/sales/leads/${leadId}`) : Promise.resolve(null)), [leadId]);

  const type = row?.account_type || "paying";
  const [nextType, setNextType] = useState(type);
  useEffect(() => { setNextType(type); }, [type]);
  const [ask, setAsk] = useState(""); // which confirm is open
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [days, setDays] = useState("7");
  const [planKey, setPlanKey] = useState("");
  const [billBy, setBillBy] = useState(""); // "quote" | "plan": staff must choose, there is no default
  const [owner, setOwner] = useState(null);
  const [goLive, setGoLive] = useState(null);
  const [setupDue, setSetupDue] = useState(0); // a setup fee the last convert left to invoice by hand

  const run = async (key, fn, okMsg) => {
    setBusy(key); setErr("");
    try {
      const r = await fn();
      const msg = typeof okMsg === "function" ? okMsg(r) : okMsg;
      if (msg && typeof msg === "object") say(msg.text, msg.tone); else say(msg);
      setAsk(""); onChanged();
    }
    catch (e) { setErr(`${e.message}`); }
    finally { setBusy(""); }
  };
  const confirmProps = (key) => ({ open: ask === key, busy: busy === key, error: ask === key ? err : "", onCancel: () => { setAsk(""); setErr(""); } });

  const suspended = row?.status === "suspended" || row?.sub_status === "suspended" || d?.tenant?.status === "suspended";
  // the trial plan bills nothing, so it is never a conversion target
  const payingPlans = (d?.plans || []).filter((p) => p.plan_key !== "trial");
  const leadQuote = lead.data?.lead?.quote;
  const quoteReq = leadQuote?.request || null;
  const quoteKey = quoteReq ? JSON.stringify(quoteReq) : "";
  // price the saved request again with today's price book: the server bills
  // what it recomputes, so this is the number staff should see
  const fresh = useLoad(() => (type === "trial" && quoteReq
    ? api("/platform/pricing/quote", { method: "POST", body: quoteReq })
    : Promise.resolve(null)), [type, quoteKey]);
  const freshQuote = fresh.data && Array.isArray(fresh.data.lines) ? fresh.data : null;
  const billedMonthly = freshQuote ? (freshQuote.cycle === "yearly" ? Math.round(freshQuote.yearly / 12) : freshQuote.monthly) : null;
  const canBillQuote = !!(quoteReq && freshQuote);
  // the server refuses to convert while demo rows remain: the cab meter would bill demo vehicles
  const demo = useLoad(() => (type === "trial" ? api(`/platform/tenants/${id}/demo`) : Promise.resolve(null)), [id, type]);
  const demoLeft = (demo.data?.batches || []).length > 0;
  const convertReady = !demoLeft && ((billBy === "quote" && canBillQuote) || (billBy === "plan" && !!planKey));
  const planName = payingPlans.find((p) => p.plan_key === planKey)?.name || planKey;
  // the subscription has no one-time line, so a quoted setup fee is invoiced by hand
  const setupFee = Number(freshQuote?.setup_fee) || 0;
  const convertedMsg = (r) => {
    const missing = (r?.workspaces_not_on || []).map(workspaceLabel);
    const fee = Number(r?.setup_fee_to_invoice) || 0;
    const text = `${row?.name} is now a paying customer${missing.length ? `. Switch on ${missing.join(", ")} on the Plan & billing tab` : ""}`;
    if (fee <= 0) return text;
    setSetupDue(fee);
    return { text: `${text}. The setup fee of ${rupees(fee)} must be invoiced separately: it is not on the subscription.`, tone: "warn" };
  };
  const trialEnds = row?.trial_ends_at;
  const left = row?.trial_days_left ?? (trialEnds ? daysUntil(trialEnds) : null);
  const ob = onb.data;
  const ownerVal = owner ?? ob?.owner ?? "";
  const goLiveVal = goLive ?? (ob?.go_live_target ? String(ob.go_live_target).slice(0, 10) : "");

  return (
    <div className="zc-grid3">
      {/* account summary */}
      <section className="zc-card" aria-labelledby="zc-acct-h">
        <div className="zc-card__head"><h3 id="zc-acct-h">Account</h3></div>
        <div className="zc-card__body">
          {!row && <Alert tone="warn">Account type and trial details could not be loaded. The customer list did not answer.</Alert>}
          <dl className="zc-dl">
            <dt>Type</dt><dd><Status tone={(ACCOUNT_META[type] || ACCOUNT_META.paying).tone}>{(ACCOUNT_META[type] || ACCOUNT_META.paying).label}</Status></dd>
            <dt>Status</dt><dd>{suspended ? <Status tone="bad">Suspended</Status> : <Status tone="ok">Active</Status>}</dd>
            <dt>Plan</dt><dd>{row?.plan_name || d?.plan?.name || "No plan"}</dd>
            <dt>Billing cycle</dt><dd>{row?.billing_cycle === "yearly" ? "Yearly" : "Monthly"}</dd>
            <dt>MRR</dt><dd className="zc-num">{rupees(row?.monthly)}</dd>
            <dt>Payment</dt><dd>{row?.payment_status === "paid" ? <Status tone="ok">Paid</Status> : row?.payment_status ? <Status tone="warn">{row.payment_status === "overdue" ? "Overdue" : "Pending"}</Status> : <span className="zc-mut">Unknown</span>}</dd>
            {type === "trial" && <><dt>Trial ends</dt><dd>{trialEnds ? `${shortDate(trialEnds)}${left != null ? `, ${left} days left` : ""}` : "Not set"}</dd></>}
            <dt>Usage</dt>
            <dd className="zc-num">{count(row?.cabs)} cabs, {count(row?.drivers)} drivers, {count(row?.trips)} trips, {count(row?.users)} users</dd>
            <dt>Workspaces</dt><dd>{(row?.workspaces || d?.resolved?.workspaces || []).map(workspaceLabel).join(", ") || "None"}</dd>
            <dt>Sale</dt>
            <dd>{leadId ? <Link to={`/zenia/sales/${leadId}`}>Open the lead</Link> : <span className="zc-mut">Created directly, no lead</span>}</dd>
          </dl>
          {detailError && !d && <p className="zc-small zc-mut" style={{ marginTop: 10 }}>Plan details did not load: {detailError}</p>}
        </div>
      </section>

      {/* controls */}
      <div className="zc-stack">
        {setupDue > 0 && (
          <Alert tone="warn">
            Setup fee still to invoice: {rupees(setupDue)} plus GST. It is not on the subscription, so no monthly invoice includes it. Raise it as a separate one-time invoice.
          </Alert>
        )}
        <section className="zc-card" aria-labelledby="zc-type-h">
          <div className="zc-card__head"><div><h3 id="zc-type-h">Account type</h3><p>Paying accounts are billed. Trials end. Demo and internal accounts are never billed.</p></div></div>
          <div className="zc-card__body zc-stack">
            <div className="zc-row">
              <Segmented label="Account type" value={nextType} onChange={setNextType} options={ACCOUNT_TYPES.map((a) => ({ value: a.key, label: a.label }))} />
              <button type="button" className="zc-btn zc-btn--sm" disabled={nextType === type || !row} onClick={() => setAsk("type")}>Change type</button>
            </div>
            <Confirm {...confirmProps("type")} confirmLabel={`Make it ${ACCOUNT_META[nextType]?.label}`}
              onConfirm={() => run("type", () => api(`/platform/tenants/${id}/account`, { method: "PATCH", body: { account_type: nextType } }), `Account type set to ${ACCOUNT_META[nextType]?.label}`)}>
              Change {row?.name} from {ACCOUNT_META[type]?.label} to {ACCOUNT_META[nextType]?.label}? The change is recorded in the audit trail.
            </Confirm>
          </div>
        </section>

        {type === "trial" && (
          <section className="zc-card" aria-labelledby="zc-trial-h">
            <div className="zc-card__head"><div><h3 id="zc-trial-h">Trial</h3><p>{trialEnds ? `Ends ${shortDate(trialEnds)}.` : "No end date recorded."} Extend it, or convert to paying when they sign.</p></div></div>
            <div className="zc-card__body zc-stack">
              <div className="zc-row">
                <Field label="Extend by (days)"><input className="zc-input zc-input--num" style={{ width: 110 }} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
                <button type="button" className="zc-btn" style={{ alignSelf: "flex-end" }}
                  disabled={!/^\d+$/.test(days) || Number(days) < 1 || Number(days) > 90} onClick={() => setAsk("extend")}>Extend trial</button>
              </div>
              <Confirm {...confirmProps("extend")} confirmLabel={`Extend by ${days} days`}
                onConfirm={() => run("extend", () => api(`/platform/tenants/${id}/trial/extend`, { method: "POST", body: { days: Number(days) } }), `Trial extended by ${days} days`)}>
                Give {row?.name} {days} more days of trial?
              </Confirm>

              <hr className="zc-divider" style={{ margin: "4px 0" }} />
              <div className="zc-stack" role="radiogroup" aria-labelledby="zc-conv-h">
                <span id="zc-conv-h" className="zc-label">How they will be billed after the trial</span>
                {quoteReq && (
                  <label className="zc-check">
                    <input type="radio" name={`zc-conv-${id}`} value="quote" checked={billBy === "quote"} disabled={!canBillQuote}
                      onChange={() => { setBillBy("quote"); setErr(""); }} />
                    <span>
                      Bill at the quote saved on the lead
                      {canBillQuote && <> ({rupees(billedMonthly)} a month{freshQuote.cycle === "yearly" ? ", the yearly price billed monthly" : ""})</>}
                      {!freshQuote && !fresh.error && <span className="zc-mut"> (pricing it)</span>}
                    </span>
                  </label>
                )}
                {quoteReq && fresh.error && (
                  <span className="zc-field__err" role="alert">The saved quote could not be priced: {fresh.error} Prepare the quote again on the lead, or choose a paying plan.</span>
                )}
                <label className="zc-check">
                  <input type="radio" name={`zc-conv-${id}`} value="plan" checked={billBy === "plan"} onChange={() => { setBillBy("plan"); setErr(""); }} />
                  <span>Put them on a paying plan</span>
                </label>
                {billBy === "plan" && (
                  <Field label="Paying plan" hint="The server refuses a plan that would bill nothing.">
                    <select className="zc-select" value={planKey} onChange={(e) => { setPlanKey(e.target.value); setErr(""); }}>
                      <option value="" disabled>Choose a plan</option>
                      {payingPlans.map((p) => <option key={p.plan_key} value={p.plan_key}>{p.name}</option>)}
                    </select>
                  </Field>
                )}
                {!quoteReq && lead.data && <span className="zc-small zc-mut">No quote is saved on the lead, so choose a paying plan.</span>}
                {billBy === "plan" && setupFee > 0 && (
                  <span className="zc-small zc-mut">The quote saved on the lead also has a setup fee of {rupees(setupFee)}. No plan bills it: if it was agreed, raise it as a separate one-time invoice.</span>
                )}
                {demoLeft && (
                  <Alert tone="warn">
                    This account still has demo data. Remove it on the <Link to={`/zenia/customers/${id}/demo`}>Demo data</Link> tab before converting: demo vehicles would otherwise be billed.
                  </Alert>
                )}
                <button type="button" className="zc-btn zc-btn--dark" style={{ alignSelf: "flex-start" }} disabled={!convertReady || busy === "convert"}
                  onClick={() => { setErr(""); setAsk("convert"); }}>Convert to paying</button>
              </div>
              <Confirm {...confirmProps("convert")} confirmLabel="Convert to paying"
                onConfirm={() => run("convert", () => api(`/platform/tenants/${id}/trial/convert`, {
                  method: "POST",
                  body: billBy === "quote" ? { use_lead_quote: true } : { plan_key: planKey },
                }), convertedMsg)}>
                {billBy === "quote"
                  ? <>
                      {row?.name} becomes a paying account and is billed from the next invoice at the lead's quote, {rupees(billedMonthly)} a month plus GST.
                      {freshQuote?.basis?.units > 0 && freshQuote?.basis?.marginal_price > 0 && <> Vehicles above the {freshQuote.basis.units} quoted are billed at {rupees(freshQuote.basis.marginal_price)} each.</>}
                      {" "}Cabs counted during the trial are not billed: this month's cab count starts again from their fleet today.
                    </>
                  : <>{row?.name} becomes a paying account on the {planName} plan and is billed from the next invoice. Cabs counted during the trial are not billed.</>}
                {billBy === "quote" && setupFee > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <Alert tone="warn">
                      The setup fee of {rupees(setupFee)} plus GST must be invoiced separately. It is not part of the subscription, so no monthly invoice will include it. Raise it as a one-time invoice after converting.
                    </Alert>
                  </div>
                )}
                {billBy === "quote" && freshQuote && <div style={{ marginTop: 10 }}><QuoteSummary quote={withoutSetup(freshQuote)} /></div>}
              </Confirm>
            </div>
          </section>
        )}

        <section className="zc-card" aria-labelledby="zc-susp-h">
          <div className="zc-card__head"><div><h3 id="zc-susp-h">{suspended ? "Resume access" : "Suspend access"}</h3>
            <p>{suspended ? "Their staff cannot sign in. Resume to let them back in." : "Suspending stops their staff signing in. Data is kept."}</p></div></div>
          <div className="zc-card__body zc-stack">
            {suspended
              ? <button type="button" className="zc-btn" style={{ alignSelf: "flex-start" }} disabled={!row} onClick={() => setAsk("resume")}>Resume account</button>
              : <button type="button" className="zc-btn zc-btn--danger" style={{ alignSelf: "flex-start" }} disabled={!row} onClick={() => setAsk("suspend")}>Suspend account</button>}
            <Confirm {...confirmProps("suspend")} danger confirmLabel="Suspend now"
              onConfirm={() => run("suspend", () => api(`/platform/tenants/${id}/account`, { method: "PATCH", body: { status: "suspended" } }), `${row?.name} suspended`)}>
              Everyone at {row?.name} is signed out and cannot sign back in until you resume the account. Nothing is deleted.
            </Confirm>
            <Confirm {...confirmProps("resume")} confirmLabel="Resume now"
              onConfirm={() => run("resume", () => api(`/platform/tenants/${id}/account`, { method: "PATCH", body: { status: "active" } }), `${row?.name} resumed`)}>
              Let {row?.name} sign in again?
            </Confirm>
          </div>
        </section>
      </div>

      {/* owner + go-live */}
      <section className="zc-card" aria-labelledby="zc-own-h">
        <div className="zc-card__head"><div><h3 id="zc-own-h">Owner and go-live</h3><p>Who is responsible for getting them live, and by when.</p></div></div>
        <div className="zc-card__body zc-stack">
          {onb.error && !onb.data ? <ErrorState compact what="onboarding details" error={onb.error} onRetry={onb.reload} />
            : !onb.data ? <Loading compact />
            : (
              <>
                <Field label="Owner" hint="Staff email"><input className="zc-input" type="email" value={ownerVal} onChange={(e) => setOwner(e.target.value)} /></Field>
                <Field label="Go-live target"><input className="zc-input" type="date" value={goLiveVal} onChange={(e) => setGoLive(e.target.value)} /></Field>
                <div className="zc-row">
                  <span className="zc-small zc-mut">Onboarding {Math.round(ob.progress || 0)}% done.</span>
                  <Link className="zc-small" to={`/zenia/customers/${id}/onboarding`} style={{ marginLeft: "auto" }}>Open checklist</Link>
                </div>
                <button type="button" className="zc-btn" style={{ alignSelf: "flex-start" }} disabled={busy === "owner" || (owner == null && goLive == null)}
                  onClick={() => run("owner", () => api(`/platform/tenants/${id}/onboarding`, { method: "PATCH", body: { owner: ownerVal, go_live_target: goLiveVal || null } }).then(() => { setOwner(null); setGoLive(null); onb.reload(); }), "Owner and go-live saved")}>
                  {busy === "owner" ? "Saving" : "Save"}
                </button>
                {ask === "" && err && busy === "" && <span className="zc-field__err" role="alert">{err}</span>}
              </>
            )}
        </div>
      </section>
    </div>
  );
}
