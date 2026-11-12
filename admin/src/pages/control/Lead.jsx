import React, { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Icon from "../../icons.jsx";
import { api } from "../../api.js";
import {
  Alert, ChipPicker, CopyText, Dialog, Empty, ErrorState, Field, Loading, Segmented, Sheet, useLoad, useToast,
} from "./ui.jsx";
import QuoteBuilder, { QuoteSummary } from "./QuoteBuilder.jsx";
import { LostDialog, StagePill } from "./Sales.jsx";
import {
  ACTIVITY_KINDS, ACTIVITY_META, EMAIL_RE, SEGMENTS, SEGMENT_LABEL, SOURCES, SOURCE_LABEL, STAGES, STAGE_LABEL,
  WORKSPACE_OPTIONS, consoleSignInUrl, count, dateTime, isOverdue, rupees, shortDate, slugify, workspaceLabel,
} from "./model.js";

/**
 * ONE LEAD. Three columns, Dock record-page style:
 *   left   contact details, edited in place
 *   centre stage, next step, and the activity timeline with a composer
 *   right  value, quote, trial
 */
export default function LeadPage() {
  const { leadId } = useParams();
  const navigate = useNavigate();
  const say = useToast();
  const q = useLoad(() => api(`/platform/sales/leads/${leadId}`), [leadId]);
  const [lostOpen, setLostOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [trialOpen, setTrialOpen] = useState(false);
  const [contact, setContact] = useState(null); // "call" | "whatsapp" | "email"
  const [delOpen, setDelOpen] = useState(false);
  const composerRef = useRef(null);

  if (q.error && !q.data) {
    return (
      <div>
        <div className="zc-crumbs"><Link to="/zenia/sales">Sales</Link><span>/</span><span>Lead {leadId}</span></div>
        <ErrorState what="this lead" error={q.error} onRetry={q.reload} />
      </div>
    );
  }
  if (!q.data) return <Loading label="Loading the lead" />;

  const { lead, tenant } = q.data;
  const activities = [...(q.data.activities || [])].sort((a, b) => String(b.at || b.created_at || "").localeCompare(String(a.at || a.created_at || "")));
  if (!lead) return <Empty title="Lead not found">It may have been deleted. <Link to="/zenia/sales">Back to the pipeline</Link></Empty>;

  const patch = async (body) => {
    const res = await api(`/platform/sales/leads/${lead.id}`, { method: "PATCH", body });
    q.setData((d) => ({ ...d, lead: res.lead || { ...d.lead, ...body } }));
    return res;
  };
  const save = (field, cast) => async (v) => {
    await patch({ [field]: cast ? cast(v) : v });
    say("Saved");
  };
  const moveStage = async (stage, lost_reason) => {
    if (stage === lead.stage) return;
    if (stage === "lost" && !lost_reason) { setLostOpen(true); return; }
    try {
      await patch({ stage, ...(lost_reason ? { lost_reason } : {}) });
      say(`Moved to ${STAGE_LABEL[stage]}`);
      q.reload(); // picks up the automatic stage entry in the timeline
    } catch (e) {
      say(`Could not change the stage: ${e.message}`, "bad");
    }
  };
  const logFrom = (kind) => {
    setContact(null);
    composerRef.current?.preset(kind);
  };

  return (
    <div>
      <div className="zc-crumbs"><Link to="/zenia/sales">Sales</Link><span>/</span><span>{lead.company}</span></div>
      <div className="zc-rechead">
        <div>
          <h2>{lead.company}</h2>
          <div className="zc-rechead__meta">
            <StagePill stage={lead.stage} />
            {lead.city && <span>{lead.city}{lead.state ? `, ${lead.state}` : ""}</span>}
            {lead.fleet_size ? <span>{count(lead.fleet_size)} cabs</span> : null}
            {lead.segment && <span>{SEGMENT_LABEL[lead.segment] || lead.segment}</span>}
            <span>Added {shortDate(lead.created_at)}</span>
          </div>
        </div>
        <div className="zc-rechead__actions">
          <button type="button" className="zc-btn" onClick={() => setContact("call")}><Icon name="phone" size={14} />Call</button>
          <button type="button" className="zc-btn" onClick={() => setContact("whatsapp")}><Icon name="message" size={14} />WhatsApp</button>
          <button type="button" className="zc-btn" onClick={() => setContact("email")}><Icon name="mail" size={14} />Email</button>
        </div>
      </div>

      <div className="zc-grid3">
        {/* left: contact */}
        <section className="zc-card" aria-labelledby="zc-lead-contact">
          <div className="zc-card__head"><h3 id="zc-lead-contact">Details</h3></div>
          <div className="zc-card__body" style={{ paddingTop: 8 }}>
            <InlineField label="Company" value={lead.company} onSave={save("company")} required />
            <InlineField label="Contact" value={lead.contact_name} onSave={save("contact_name")} />
            <InlineField label="Phone" value={lead.phone} type="tel" onSave={save("phone")} />
            <InlineField label="Email" value={lead.email} type="email" onSave={save("email")}
              validate={(v) => (v && !EMAIL_RE.test(v) ? "Enter a valid email." : "")} />
            <InlineField label="City" value={lead.city} onSave={save("city")} />
            <InlineField label="State" value={lead.state} onSave={save("state")} />
            <InlineField label="Fleet size" value={lead.fleet_size ?? ""} type="number" display={lead.fleet_size ? `${count(lead.fleet_size)} cabs` : ""}
              onSave={save("fleet_size", (v) => (v === "" ? null : Number(v)))} validate={(v) => (v !== "" && !/^\d+$/.test(v) ? "Enter a whole number." : "")} />
            <InlineField label="Segment" value={lead.segment || ""} options={SEGMENTS} display={SEGMENT_LABEL[lead.segment]} onSave={save("segment")} />
            <InlineField label="Source" value={lead.source || ""} options={SOURCES} display={SOURCE_LABEL[lead.source]} onSave={save("source")} />
            <InlineField label="Owner" value={lead.owner} type="email" onSave={save("owner")} />
            <hr className="zc-divider" />
            <WorkspacesField lead={lead} onSave={save("workspaces")} />
            <hr className="zc-divider" />
            <InlineField label="Notes" value={lead.notes} multiline onSave={save("notes")} />
          </div>
        </section>

        {/* centre: stage + activity */}
        <div className="zc-stack">
          <section className="zc-card" aria-labelledby="zc-lead-stage">
            <div className="zc-card__head"><h3 id="zc-lead-stage">Stage</h3>
              <div className="zc-card__right">
                {lead.stage !== "lost"
                  ? <button type="button" className="zc-btn zc-btn--sm zc-btn--danger" onClick={() => setLostOpen(true)}>Mark lost</button>
                  : <button type="button" className="zc-btn zc-btn--sm" onClick={() => moveStage("contacted")}>Reopen</button>}
              </div>
            </div>
            <div className="zc-card__body">
              <div className="zc-stages" role="group" aria-label="Move to stage">
                {STAGES.filter((s) => s.key !== "lost").map((s, i, arr) => {
                  const cur = arr.findIndex((x) => x.key === lead.stage);
                  const cls = s.key === lead.stage ? "on" : cur > -1 && i < cur ? "past" : "";
                  return (
                    <button key={s.key} type="button" className={cls} aria-pressed={s.key === lead.stage} onClick={() => moveStage(s.key)}>
                      {s.label}
                    </button>
                  );
                })}
              </div>
              {lead.stage === "lost" && (
                <div style={{ marginTop: 12 }}><Alert tone="bad">Lost: {lead.lost_reason || "no reason recorded"}</Alert></div>
              )}
              <div className="zc-row" style={{ marginTop: 12, fontSize: 13 }}>
                <span className="zc-mut">Next step:</span>
                {lead.next_action_at || lead.next_action ? (
                  <span className={isOverdue(lead.next_action_at) ? "zc-due zc-due--late" : ""}>
                    {lead.next_action || "Follow up"}{lead.next_action_at ? `, ${isOverdue(lead.next_action_at) ? "overdue since " : ""}${shortDate(lead.next_action_at)}` : ""}
                  </span>
                ) : <span className="zc-mut">None set. Log an activity with a next action date.</span>}
              </div>
            </div>
          </section>

          <section className="zc-card" aria-labelledby="zc-lead-activity">
            <div className="zc-card__head"><h3 id="zc-lead-activity">Activity</h3></div>
            <Composer ref={composerRef} leadId={lead.id} onLogged={(res) => {
              q.setData((d) => ({ ...d, lead: res.lead || d.lead, activities: [res.activity, ...(d.activities || [])].filter(Boolean) }));
              say("Activity logged");
            }} />
            {activities.length === 0
              ? <Empty compact>Nothing logged yet. Calls, messages and meetings you log show up here.</Empty>
              : (
                <ol className="zc-timeline" aria-label="Activity timeline">
                  {activities.map((a) => <TimelineItem key={a.id} a={a} />)}
                </ol>
              )}
          </section>
        </div>

        {/* right: deal */}
        <div className="zc-stack">
          <section className="zc-card" aria-labelledby="zc-lead-deal">
            <div className="zc-card__head"><h3 id="zc-lead-deal">Deal</h3></div>
            <div className="zc-card__body" style={{ paddingTop: 8 }}>
              <InlineField label="Value / month" value={lead.value_monthly ?? ""} type="number" display={lead.value_monthly != null ? rupees(lead.value_monthly) : ""}
                onSave={save("value_monthly", (v) => (v === "" ? null : Number(v)))} validate={(v) => (v !== "" && !/^\d+$/.test(v) ? "Enter whole rupees." : "")} />
              <hr className="zc-divider" />
              {lead.quote ? (
                <>
                  <div className="zc-row" style={{ marginBottom: 6 }}>
                    <span className="zc-strong">Saved quote</span>
                    <span className="zc-mut zc-small">{lead.quote.cycle === "yearly" ? "Yearly" : "Monthly"}</span>
                  </div>
                  <QuoteSummary quote={lead.quote} />
                  <button type="button" className="zc-btn zc-btn--block" style={{ marginTop: 12 }} onClick={() => setQuoteOpen(true)}>Change quote</button>
                </>
              ) : (
                <>
                  <p className="zc-mut zc-small">No quote yet. Build one from the price book; saving it sets the deal value.</p>
                  <button type="button" className="zc-btn zc-btn--block" style={{ marginTop: 10 }} onClick={() => setQuoteOpen(true)}>Build quote</button>
                </>
              )}
            </div>
          </section>

          <section className="zc-card" aria-labelledby="zc-lead-trial">
            <div className="zc-card__head"><h3 id="zc-lead-trial">Account</h3></div>
            <div className="zc-card__body">
              {tenant ? (
                <>
                  <p className="zc-small zc-sub">This lead has an account.</p>
                  <Link to={`/zenia/customers/${tenant.id}`} className="zc-list__item" style={{ padding: "10px 0" }}>
                    <Icon name="building" size={16} />
                    <div className="zc-list__main"><b>{tenant.name}</b><small className="zc-mono">{tenant.slug}</small></div>
                    <Icon name="external" size={14} />
                  </Link>
                </>
              ) : (
                <>
                  <p className="zc-small zc-sub">Start a free trial: creates their account, the first admin, and optional demo data.</p>
                  <button type="button" className="zc-btn zc-btn--primary zc-btn--block" style={{ marginTop: 10 }} onClick={() => setTrialOpen(true)}>Start trial</button>
                </>
              )}
            </div>
          </section>

          {!tenant && (
            <button type="button" className="zc-btn zc-btn--ghost zc-btn--sm" style={{ alignSelf: "flex-start", color: "var(--zc-bad)" }} onClick={() => setDelOpen(true)}>
              <Icon name="trash" size={14} />Delete lead
            </button>
          )}
        </div>
      </div>

      {lostOpen && (
        <LostDialog lead={lead} onClose={() => setLostOpen(false)}
          onConfirm={async (reason) => { setLostOpen(false); await moveStage("lost", reason); }} />
      )}
      {quoteOpen && (
        <Sheet wide title={`Quote for ${lead.company}`} sub="Priced live from the price book. Saving it stores the quote on the lead and sets the deal value."
          onClose={() => setQuoteOpen(false)}>
          <QuoteBuilder
            initial={lead.quote?.request || { items: (lead.workspaces?.length ? lead.workspaces : ["fleet_ops"]).map((w) => ({ workspace: w, units: lead.fleet_size || 10 })) }}
            onSave={async (request) => {
              const res = await api(`/platform/sales/leads/${lead.id}/quote`, { method: "POST", body: request });
              q.setData((d) => ({ ...d, lead: res.lead || { ...d.lead, quote: res.quote } }));
              setQuoteOpen(false);
              say("Quote saved to the lead");
            }} />
        </Sheet>
      )}
      {trialOpen && (
        <StartTrialDialog lead={lead} onClose={() => setTrialOpen(false)} onDone={() => { setTrialOpen(false); q.reload(); }} />
      )}
      {contact && <ContactDialog kind={contact} lead={lead} onClose={() => setContact(null)} onLog={logFrom} />}
      {delOpen && (
        <DeleteLeadDialog lead={lead} onClose={() => setDelOpen(false)} onDeleted={() => { say(`${lead.company} deleted`); navigate("/zenia/sales"); }} />
      )}
    </div>
  );
}

// ── inline field ────────────────────────────────────────────────────────────
function InlineField({ label, value, display, type = "text", options, multiline, onSave, validate, required }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const id = React.useId();
  const shown = display ?? value;

  const start = () => { setV(value == null ? "" : String(value)); setErr(""); setEditing(true); };
  const commit = async (next = v) => {
    const val = typeof next === "string" ? next.trim() : next;
    if (String(val) === String(value ?? "")) { setEditing(false); return; }
    if (required && !val) { setErr(`${label} cannot be empty.`); return; }
    const vErr = validate ? validate(val) : "";
    if (vErr) { setErr(vErr); return; }
    setBusy(true);
    try { await onSave(val); setEditing(false); setErr(""); }
    catch (e) { setErr(`Not saved: ${e.message}`); }
    finally { setBusy(false); }
  };
  const onKey = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); setEditing(false); setErr(""); }
    if (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); }
  };

  return (
    <div className="zc-ifield">
      <label className="zc-ifield__label" htmlFor={id}>{label}</label>
      <div>
        {editing ? (
          options ? (
            <select id={id} className="zc-select" autoFocus value={v} disabled={busy}
              onChange={(e) => { setV(e.target.value); commit(e.target.value); }} onBlur={() => !busy && setEditing(false)} onKeyDown={onKey}>
              <option value="">Not set</option>
              {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          ) : multiline ? (
            <textarea id={id} className="zc-textarea" autoFocus value={v} disabled={busy} onChange={(e) => setV(e.target.value)} onBlur={() => commit()} onKeyDown={onKey} />
          ) : (
            <input id={id} className="zc-input" autoFocus type={type === "number" ? "text" : type} inputMode={type === "number" ? "numeric" : undefined}
              value={v} disabled={busy} onChange={(e) => setV(e.target.value)} onBlur={() => commit()} onKeyDown={onKey} />
          )
        ) : (
          <button id={id} type="button" className="zc-ifield__val" onClick={start} aria-label={`${label}: ${shown || "not set"}. Edit`}>
            <span style={{ userSelect: "text" }}>{shown || <span className="zc-mut">Add</span>}</span>
            <Icon name="edit" size={13} />
          </button>
        )}
        {err && <span className="zc-field__err" role="alert">{err}</span>}
      </div>
    </div>
  );
}

function WorkspacesField({ lead, onSave }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div className="zc-field">
      <span className="zc-label">Workspaces they need</span>
      <ChipPicker label="Workspaces they need" options={WORKSPACE_OPTIONS} value={lead.workspaces || []}
        onChange={async (w) => {
          setBusy(true); setErr("");
          try { await onSave(w); } catch (e) { setErr(`Not saved: ${e.message}`); } finally { setBusy(false); }
        }} />
      {busy && <span className="zc-field__hint">Saving</span>}
      {err && <span className="zc-field__err" role="alert">{err}</span>}
    </div>
  );
}

// ── activity ────────────────────────────────────────────────────────────────
const Composer = React.forwardRef(function Composer({ leadId, onLogged }, ref) {
  const [kind, setKind] = useState("call");
  const [summary, setSummary] = useState("");
  const [outcome, setOutcome] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [nextAt, setNextAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const areaRef = useRef(null);

  React.useImperativeHandle(ref, () => ({
    preset(k) { setKind(k); setTimeout(() => areaRef.current?.focus(), 0); },
  }));

  const submit = async (e) => {
    e.preventDefault();
    if (!summary.trim()) { setErr("Write what happened before logging."); areaRef.current?.focus(); return; }
    setBusy(true); setErr("");
    try {
      const res = await api(`/platform/sales/leads/${leadId}/activities`, {
        method: "POST",
        body: { kind, summary: summary.trim(), outcome: outcome.trim() || undefined, next_action: nextAction.trim() || undefined, next_action_at: nextAt || undefined },
      });
      setSummary(""); setOutcome(""); setNextAction(""); setNextAt("");
      onLogged(res);
    } catch (e2) {
      setErr(`Could not log it: ${e2.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="zc-composer" onSubmit={submit} aria-label="Log an activity">
      <Segmented label="Activity type" value={kind} onChange={setKind} options={ACTIVITY_KINDS.map((k) => ({ value: k.key, label: k.label }))} />
      <label className="zc-sr" htmlFor="zc-act-summary">What happened</label>
      <textarea id="zc-act-summary" ref={areaRef} className="zc-textarea" style={{ minHeight: 64 }} value={summary}
        placeholder={`What happened on this ${ACTIVITY_META[kind]?.label.toLowerCase()}?`} onChange={(e) => setSummary(e.target.value)} />
      <div className="zc-form zc-form--3">
        <Field label="Outcome"><input className="zc-input" value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="e.g. Interested, wants pricing" /></Field>
        <Field label="Next action"><input className="zc-input" value={nextAction} onChange={(e) => setNextAction(e.target.value)} placeholder="e.g. Send proposal" /></Field>
        <Field label="Next action date"><input className="zc-input" type="date" value={nextAt} onChange={(e) => setNextAt(e.target.value)} /></Field>
      </div>
      <div className="zc-row">
        {err && <span className="zc-field__err" role="alert">{err}</span>}
        <button type="submit" className="zc-btn zc-btn--dark" style={{ marginLeft: "auto" }} disabled={busy}>{busy ? "Logging" : "Log activity"}</button>
      </div>
    </form>
  );
});

function TimelineItem({ a }) {
  const stage = a.kind === "stage";
  const meta = ACTIVITY_META[a.kind];
  return (
    <li className={`zc-tl${stage ? " zc-tl--stage" : ""}`}>
      <span className="zc-tl__icon" aria-hidden="true"><Icon name={stage ? "activity" : meta?.icon || "dot"} size={14} /></span>
      <div>
        <div className="zc-tl__head">
          <b>{stage ? "Stage changed" : meta?.label || a.kind}</b>
          <span>{dateTime(a.at || a.created_at)}</span>
          {a.by && <span>by {a.by}</span>}
        </div>
        {a.summary && <div className="zc-tl__body">{a.summary}</div>}
        {a.outcome && <div className="zc-tl__outcome">Outcome: {a.outcome}</div>}
      </div>
    </li>
  );
}

// ── quick contact ───────────────────────────────────────────────────────────
function ContactDialog({ kind, lead, onClose, onLog }) {
  const value = kind === "email" ? lead.email : lead.phone;
  const name = lead.contact_name || lead.company;
  const title = kind === "call" ? `Call ${name}` : kind === "whatsapp" ? `WhatsApp ${name}` : `Email ${name}`;
  return (
    <Dialog title={title} sub={kind === "email" ? "Copy the address into your mail app." : "Dial or message from your phone, then log what happened."} onClose={onClose}
      footer={<>
        <button type="button" className="zc-btn" onClick={onClose}>Close</button>
        <button type="button" className="zc-btn zc-btn--dark" onClick={() => onLog(kind)}>Log this {kind === "whatsapp" ? "message" : kind}</button>
      </>}>
      {value
        ? <CopyText big label={kind === "email" ? "email address" : "phone number"} value={value} />
        : <Alert tone="warn">No {kind === "email" ? "email address" : "phone number"} on this lead yet. Add it in Details first.</Alert>}
    </Dialog>
  );
}

function DeleteLeadDialog({ lead, onClose, onDeleted }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const del = async () => {
    setBusy(true); setErr("");
    try { await api(`/platform/sales/leads/${lead.id}`, { method: "DELETE" }); onDeleted(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Dialog title={`Delete ${lead.company}?`} sub="The lead and its activity history are removed. This cannot be undone." onClose={onClose}
      footer={<>
        <button type="button" className="zc-btn" onClick={onClose}>Keep lead</button>
        <button type="button" className="zc-btn zc-btn--danger" onClick={del} disabled={busy}>{busy ? "Deleting" : "Delete lead"}</button>
      </>}>
      <p className="zc-sub">If the company is simply not buying, mark the lead as lost instead so the reason is kept.</p>
      {err && <div style={{ marginTop: 10 }}><Alert tone="bad">Could not delete: {err}</Alert></div>}
    </Dialog>
  );
}

// ── start trial ─────────────────────────────────────────────────────────────
function StartTrialDialog({ lead, onClose, onDone }) {
  const [f, setF] = useState({
    tenant_name: lead.company || "",
    slug: slugify(lead.company),
    admin_name: lead.contact_name || "",
    admin_email: lead.email || "",
    trial_days: "14",
    demo_data: true,
    workspaces: lead.workspaces?.length ? lead.workspaces : ["fleet_ops"],
  });
  const [slugTouched, setSlugTouched] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(null);
  const set = (k) => (e) => {
    const val = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setF((v) => ({ ...v, [k]: val, ...(k === "tenant_name" && !slugTouched ? { slug: slugify(val) } : {}) }));
  };

  const problems = {
    tenant_name: !f.tenant_name.trim() ? "Enter the account name." : "",
    slug: !/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(f.slug) ? "Use 3 to 40 lowercase letters, numbers or hyphens." : "",
    admin_name: !f.admin_name.trim() ? "Enter who will sign in first." : "",
    admin_email: !EMAIL_RE.test(f.admin_email.trim()) ? "Enter a valid email; it is their sign-in." : "",
    trial_days: !/^\d+$/.test(f.trial_days) || Number(f.trial_days) < 1 || Number(f.trial_days) > 90 ? "Enter 1 to 90 days." : "",
    workspaces: f.workspaces.length === 0 ? "Pick at least one workspace." : "",
  };
  const invalid = Object.values(problems).some(Boolean);
  const show = (k) => (touched ? problems[k] : "");

  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (invalid) return;
    setBusy(true); setErr("");
    try {
      const res = await api(`/platform/sales/leads/${lead.id}/start-trial`, {
        method: "POST",
        body: {
          slug: f.slug, tenant_name: f.tenant_name.trim(), admin_name: f.admin_name.trim(), admin_email: f.admin_email.trim(),
          trial_days: Number(f.trial_days), demo_data: f.demo_data, workspaces: f.workspaces,
        },
      });
      setDone(res);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    const signIn = consoleSignInUrl(done.console_url);
    return (
      <Dialog key="done" title={`${f.tenant_name} trial started`}
        sub={done.lead_linked === false ? `${f.trial_days}-day trial. The lead is not linked yet.` : `${f.trial_days}-day trial. The lead is now in Trial.`}
        footer={<>
          <Link className="zc-btn" to={`/zenia/customers/${done.tenant_id}/onboarding`} onClick={onDone}>Open onboarding</Link>
          <button type="button" className="zc-btn zc-btn--dark" onClick={onDone} data-autofocus>Done, I have copied it</button>
        </>}>
        <div className="zc-stack">
          {done.warning && <Alert tone="bad">{done.warning}</Alert>}
          <Alert tone="warn">
            <b>Copy this password now. It is shown once and will not be shown again.</b> Send it to the customer over a private channel.
            If it is lost, reset the admin's password from their console.
          </Alert>
          <Field label="One-time admin password"><div><CopyText big label="one-time password" value={done.temp_password || "Not returned by the server"} /></div></Field>
          <Field label="Admin sign-in email"><div><CopyText label="admin email" value={done.admin_email || f.admin_email} /></div></Field>
          <Field label="Console sign-in address"><div><CopyText label="sign-in address" value={signIn} /></div></Field>
          <p className="zc-small zc-mut">Account slug <span className="zc-mono">{done.slug || f.slug}</span>. Ask them to change it right after the first sign-in: profile picture, then Security, then Current password and New password.</p>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog key="form" wide title="Start trial" sub={`Creates the ${lead.company} account, its first admin and a one-time password.`} onClose={busy ? undefined : onClose}
      footer={<>
        <button type="button" className="zc-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="zc-trial" className="zc-btn zc-btn--primary" disabled={busy}>{busy ? "Starting trial" : "Start trial"}</button>
      </>}>
      <form id="zc-trial" className="zc-form" onSubmit={submit} noValidate>
        {err && <div className="zc-field--full"><Alert tone="bad">Could not start the trial: {err}</Alert></div>}
        <Field label="Account name" error={show("tenant_name")}><input className="zc-input" value={f.tenant_name} onChange={set("tenant_name")} data-autofocus /></Field>
        <Field label="Slug" hint="Used in their document folder. It cannot be changed later." error={show("slug")}>
          <input className="zc-input zc-mono" value={f.slug} onChange={(e) => { setSlugTouched(true); setF((v) => ({ ...v, slug: e.target.value.toLowerCase() })); }} />
        </Field>
        <Field label="Admin name" error={show("admin_name")}><input className="zc-input" value={f.admin_name} onChange={set("admin_name")} /></Field>
        <Field label="Admin email" error={show("admin_email")}><input className="zc-input" type="email" value={f.admin_email} onChange={set("admin_email")} /></Field>
        <Field label="Trial length in days" error={show("trial_days")}><input className="zc-input zc-input--num" inputMode="numeric" value={f.trial_days} onChange={set("trial_days")} /></Field>
        <div className="zc-field" style={{ justifyContent: "flex-end" }}>
          <label className="zc-check" style={{ height: 36 }}>
            <input type="checkbox" checked={f.demo_data} onChange={set("demo_data")} />
            Load demo data so the console is not empty
          </label>
        </div>
        <div className="zc-field zc-field--full">
          <span className="zc-label">Workspaces</span>
          <ChipPicker label="Workspaces" options={WORKSPACE_OPTIONS} value={f.workspaces} onChange={(w) => setF((v) => ({ ...v, workspaces: w }))} />
          {show("workspaces") && <span className="zc-field__err">{show("workspaces")}</span>}
          <span className="zc-field__hint">Prefilled from the lead: {(lead.workspaces || []).map(workspaceLabel).join(", ") || "none recorded"}.</span>
        </div>
      </form>
    </Dialog>
  );
}
