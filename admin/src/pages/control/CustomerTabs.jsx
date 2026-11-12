import React, { useState } from "react";
import { Link } from "react-router-dom";
import Icon from "../../icons.jsx";
import { api } from "../../api.js";
import {
  Alert, ChipPicker, CopyText, Empty, ErrorState, Field, Loading, Progress, Status, Switch, useLoad, useToast,
} from "./ui.jsx";
import { InvoiceStatus, markInvoicePaid } from "./Billing.jsx";
import { ORIGIN_RE, PLATFORM_HOST, WORKSPACE_OPTIONS, count, dateTime, rupees, shortDate, workspaceLabel } from "./model.js";

/**
 * Inline confirm step, built into the page instead of a pop-up: the first
 * click opens this panel next to the control, the second click does the work.
 */
export function Confirm({ open, children, confirmLabel, danger, busy, error, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <div className="zc-confirm" role="group" aria-label="Confirm">
      <div className="zc-confirm__text">{children}</div>
      {error && <p className="zc-field__err" role="alert">{error}</p>}
      <div className="zc-row">
        <button type="button" className={`zc-btn zc-btn--sm ${danger ? "zc-btn--danger" : "zc-btn--dark"}`} disabled={busy} onClick={onConfirm} autoFocus>
          {busy ? "Working" : confirmLabel}
        </button>
        <button type="button" className="zc-btn zc-btn--sm zc-btn--ghost" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// ── onboarding (Doppler getting-started pattern) ────────────────────────────
export function OnboardingTab({ id, onChanged }) {
  const say = useToast();
  const q = useLoad(() => api(`/platform/tenants/${id}/onboarding`), [id]);
  const [openKey, setOpenKey] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [askLive, setAskLive] = useState(false);

  if (q.error && !q.data) return <ErrorState what="the onboarding checklist" error={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading label="Loading the onboarding checklist" />;

  const d = q.data;
  const steps = d.steps || [];
  const done = steps.filter((s) => s.done).length;
  const progress = d.progress ?? (steps.length ? Math.round((done / steps.length) * 100) : 0);
  const v = (k) => (draft && k in draft ? draft[k] : k === "go_live_target" ? String(d[k] || "").slice(0, 10) : d[k] || "");
  const set = (k) => (e) => setDraft((x) => ({ ...(x || {}), [k]: e.target.value }));
  const isLive = steps.find((s) => s.key === "live")?.done;
  const firstOpen = openKey ?? (steps.find((s) => !s.done)?.key || null);

  const patch = async (key, body, msg) => {
    setBusy(key); setErr("");
    try {
      await api(`/platform/tenants/${id}/onboarding`, { method: "PATCH", body });
      say(msg); setDraft(null); setAskLive(false);
      q.reload(); onChanged?.();
    } catch (e) { setErr(e.message); }
    finally { setBusy(""); }
  };

  return (
    <div className="zc-grid-side">
      <section className="zc-card" aria-labelledby="zc-onb-h">
        <div className="zc-check-head">
          <div className="zc-check-head__row">
            <b id="zc-onb-h">Getting started</b>
            <span className="zc-mut">{done} of {steps.length} steps done</span>
            <span style={{ marginLeft: "auto" }}>{isLive ? <Status tone="ok">Live</Status> : <Status tone="info">In progress</Status>}</span>
          </div>
          <Progress large value={progress} label="Onboarding progress" />
          {d.started_at && <span className="zc-small zc-mut">Started {shortDate(d.started_at)}. Steps tick themselves from real activity in the account.</span>}
        </div>
        {steps.length === 0 ? <Empty compact>No onboarding steps returned for this account.</Empty> : (
          <ul className="zc-steps">
            {steps.map((s) => {
              const open = firstOpen === s.key;
              return (
                <li key={s.key} className={`zc-step${s.done ? " zc-step--done" : ""}${open ? " open" : ""}`}>
                  <button type="button" className="zc-step__btn" aria-expanded={open} onClick={() => setOpenKey(open ? "" : s.key)}>
                    <span className="zc-step__mark" aria-hidden="true">{s.done && <Icon name="check" size={13} strokeWidth={2.6} />}</span>
                    <span className="zc-step__label">{s.label}</span>
                    <span className="zc-sr">{s.done ? "Done" : "Not done"}</span>
                    {s.done ? <span className="zc-small zc-mut">Done</span> : <span className="zc-small zc-mut">To do</span>}
                    <svg className="zc-step__chev" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
                  </button>
                  {open && (
                    <div className="zc-step__detail">
                      <span>{s.detail || (s.done ? "Done." : "Not done yet.")}</span>
                      {s.where && <span className="zc-step__where"><Icon name="pin" size={13} />Where: {s.where}</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <aside className="zc-stack">
        <section className="zc-card" aria-labelledby="zc-onb-side">
          <div className="zc-card__head"><h3 id="zc-onb-side">Owner and plan</h3></div>
          <div className="zc-card__body zc-stack">
            <Field label="Owner" hint="Staff email"><input className="zc-input" type="email" value={v("owner")} onChange={set("owner")} /></Field>
            <Field label="Go-live target"><input className="zc-input" type="date" value={v("go_live_target")} onChange={set("go_live_target")} /></Field>
            <Field label="Notes"><textarea className="zc-textarea" value={v("notes")} onChange={set("notes")} placeholder="Blockers, contacts, what was promised" /></Field>
            {err && !askLive && <Alert tone="bad">Not saved: {err}</Alert>}
            <div className="zc-row">
              <button type="button" className="zc-btn" disabled={!draft || busy === "save"}
                onClick={() => patch("save", { ...draft, ...(draft?.go_live_target === "" ? { go_live_target: null } : {}) }, "Onboarding details saved")}>
                {busy === "save" ? "Saving" : "Save"}
              </button>
              {draft && <button type="button" className="zc-btn zc-btn--ghost" onClick={() => setDraft(null)}>Discard</button>}
            </div>
          </div>
        </section>

        <section className="zc-card" aria-labelledby="zc-onb-live">
          <div className="zc-card__head"><div><h3 id="zc-onb-live">Go live</h3><p>Mark the account live once they run real trips on it.</p></div></div>
          <div className="zc-card__body zc-stack">
            {isLive ? <Status tone="ok">This account is live</Status> : (
              <>
                {!askLive && <button type="button" className="zc-btn zc-btn--dark" style={{ alignSelf: "flex-start" }} onClick={() => setAskLive(true)}>Mark live</button>}
                <Confirm open={askLive} busy={busy === "live"} error={askLive ? err : ""} confirmLabel="Yes, mark live"
                  onCancel={() => { setAskLive(false); setErr(""); }}
                  onConfirm={() => patch("live", { live: true }, "Marked live")}>
                  {done < steps.length ? `${steps.length - done} steps are still open. ` : ""}Mark this account live? Onboarding closes and it leaves the stuck list.
                </Confirm>
              </>
            )}
          </div>
        </section>
      </aside>
    </div>
  );
}

// ── integrations ────────────────────────────────────────────────────────────
const INTEGRATION_WORD = { ok: ["ok", "Connected"], warn: ["warn", "Needs attention"], off: ["neutral", "Not set up"] };

export function IntegrationsTab({ id }) {
  const q = useLoad(() => api(`/platform/tenants/${id}/integrations`), [id]);
  if (q.error && !q.data) return <ErrorState what="integrations" error={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading label="Checking integrations" />;
  const items = q.data.items || [];
  return (
    <section className="zc-card" aria-labelledby="zc-int-h">
      <div className="zc-card__head">
        <div><h3 id="zc-int-h">Integrations</h3><p>Read from the account's own settings. The customer changes these in their console.</p></div>
        <div className="zc-card__right"><button type="button" className="zc-btn zc-btn--sm" onClick={q.reload}><Icon name="refresh" size={14} />Check again</button></div>
      </div>
      {items.length === 0 ? <Empty compact>No integrations reported for this account.</Empty> : (
        <div className="zc-tablewrap">
          <table className="zc-table">
            <thead><tr><th>Integration</th><th>Status</th><th>Why</th></tr></thead>
            <tbody>
              {items.map((it) => {
                const [tone, word] = INTEGRATION_WORD[it.status] || INTEGRATION_WORD.off;
                return (
                  <tr key={it.key}>
                    <td className="zc-strong">{it.label}</td>
                    <td><Status tone={tone}>{word}</Status></td>
                    <td className="zc-wrap zc-sub">{it.detail || <span className="zc-mut">No detail</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ── website keys and domains ────────────────────────────────────────────────
function originProblems(text) {
  const lines = text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const bad = lines.map((o) => {
    if (/^http:\/\//i.test(o)) return `${o}: use https, not http.`;
    if (!/^https:\/\//i.test(o)) return `${o}: start with https://`;
    if (/\/$/.test(o)) return `${o}: remove the trailing slash.`;
    if (!ORIGIN_RE.test(o)) return `${o}: use only the scheme and host, for example https://abctravels.in`;
    return "";
  }).filter(Boolean);
  return { lines, bad };
}

export function WebsiteTab({ id }) {
  const say = useToast();
  const q = useLoad(() => api(`/platform/tenants/${id}/site-keys`), [id]);
  const [label, setLabel] = useState("");
  const [origins, setOrigins] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [askDel, setAskDel] = useState(null);

  const { lines, bad } = originProblems(origins);
  const formErr = !label.trim() ? "Give the key a label, for example Main website." : lines.length === 0 ? "Add at least one allowed origin." : bad[0] || "";

  const add = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (formErr) return;
    setBusy("add"); setErr("");
    try {
      await api(`/platform/tenants/${id}/site-keys`, { method: "POST", body: { label: label.trim(), allowed_origins: lines.map((o) => o.toLowerCase()) } });
      setLabel(""); setOrigins(""); setTouched(false);
      say("Site key added");
      q.reload();
    } catch (e2) { setErr(e2.message); }
    finally { setBusy(""); }
  };
  const toggle = async (k, active) => {
    setBusy(`t${k.id}`);
    try { await api(`/platform/site-keys/${k.id}`, { method: "PATCH", body: { active } }); say(active ? "Key turned on" : "Key turned off"); q.reload(); }
    catch (e) { say(`Could not change the key: ${e.message}`, "bad"); }
    finally { setBusy(""); }
  };
  const del = async (k) => {
    setBusy(`d${k.id}`);
    try { await api(`/platform/site-keys/${k.id}`, { method: "DELETE" }); say("Key deleted"); setAskDel(null); q.reload(); }
    catch (e) { say(`Could not delete the key: ${e.message}`, "bad"); }
    finally { setBusy(""); }
  };

  const keys = q.data?.keys || [];
  const firstActive = keys.find((k) => k.active);
  // embed_note: the server has no public address to put in a snippet yet, so
  // no snippet is guessed here either (a wrong address silently breaks the form)
  const embedNote = q.data?.embed_note || "";
  const embed = embedNote ? "" : q.data?.embed || (firstActive
    ? `<div id="zf-enquiry"></div>\n<script src="https://${PLATFORM_HOST}/widget/v1/enquiry.js?key=${firstActive.public_key}" async></script>`
    : "");

  return (
    <div className="zc-grid-side">
      <div className="zc-stack">
        <section className="zc-card" aria-labelledby="zc-keys-h">
          <div className="zc-card__head"><div><h3 id="zc-keys-h">Website enquiry keys</h3><p>A key lets the customer's own website send enquiries into their console. It only works from the origins listed.</p></div></div>
          {q.error && !q.data ? <ErrorState compact what="site keys" error={q.error} onRetry={q.reload} />
            : !q.data ? <Loading compact label="Loading site keys" />
            : keys.length === 0 ? <Empty compact title="No keys yet">Add a key below, then paste the embed snippet into their website.</Empty>
            : (
              <div className="zc-tablewrap">
                <table className="zc-table">
                  <thead><tr><th>Label</th><th>Public key</th><th>Allowed origins</th><th>Active</th><th className="zc-r">Uses</th><th>Last used</th><th><span className="zc-sr">Actions</span></th></tr></thead>
                  <tbody>
                    {keys.map((k) => (
                      <tr key={k.id}>
                        <td className="zc-strong">{k.label}</td>
                        <td><code className="zc-mono" style={{ userSelect: "all" }}>{k.public_key}</code></td>
                        <td className="zc-wrap zc-mono" style={{ minWidth: 180 }}>{(k.allowed_origins || []).join(", ") || <span className="zc-mut">None</span>}</td>
                        <td><Switch checked={k.active} disabled={busy === `t${k.id}`} onChange={(on) => toggle(k, on)} label={k.active ? "On" : "Off"} /></td>
                        <td className="zc-r zc-num">{count(k.uses)}</td>
                        <td className="zc-sub">{k.last_used_at ? dateTime(k.last_used_at) : <span className="zc-mut">Never</span>}</td>
                        <td>
                          {askDel === k.id ? (
                            <span className="zc-row" style={{ flexWrap: "nowrap" }}>
                              <span className="zc-small">Sites using it stop sending enquiries.</span>
                              <button type="button" className="zc-btn zc-btn--sm zc-btn--danger" disabled={busy === `d${k.id}`} onClick={() => del(k)} autoFocus>Delete key</button>
                              <button type="button" className="zc-btn zc-btn--sm zc-btn--ghost" onClick={() => setAskDel(null)}>Cancel</button>
                            </span>
                          ) : (
                            <button type="button" className="zc-btn zc-btn--sm zc-btn--ghost" onClick={() => setAskDel(k.id)} aria-label={`Delete ${k.label}`}><Icon name="trash" size={14} />Delete</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          <form className="zc-card__body zc-stack" style={{ borderTop: "1px solid var(--zc-line)" }} onSubmit={add} noValidate aria-label="Add a site key">
            <div className="zc-form">
              <Field label="Label"><input className="zc-input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Main website" /></Field>
              <Field label="Allowed origins" hint="One per line. Scheme and host only, for example https://abctravels.in"
                error={touched && lines.length > 0 && bad.length ? bad.join(" ") : ""}>
                <textarea className="zc-textarea zc-mono" style={{ minHeight: 64 }} value={origins} onChange={(e) => setOrigins(e.target.value)} placeholder={"https://abctravels.in\nhttps://www.abctravels.in"} />
              </Field>
            </div>
            {touched && formErr && !(lines.length > 0 && bad.length) && <span className="zc-field__err" role="alert">{formErr}</span>}
            {err && <Alert tone="bad">Could not add the key: {err}</Alert>}
            <button type="submit" className="zc-btn zc-btn--dark" style={{ alignSelf: "flex-start" }} disabled={busy === "add"}>{busy === "add" ? "Adding" : "Add key"}</button>
          </form>
        </section>

        <section className="zc-card" aria-labelledby="zc-embed-h">
          <div className="zc-card__head"><div><h3 id="zc-embed-h">Embed snippet</h3><p>Paste this where the enquiry form should appear on their website.</p></div></div>
          <div className="zc-card__body">
            {embedNote ? <Alert tone="warn">{embedNote}</Alert>
              : embed ? <CopyText multiline label="embed snippet" value={embed} /> : <p className="zc-mut">Add an active key first; the snippet uses it.</p>}
          </div>
        </section>
      </div>

      <section className="zc-card" aria-labelledby="zc-dom-h">
        <div className="zc-card__head"><div><h3 id="zc-dom-h">Custom console domain</h3><p>Read only. The customer sets this up themselves.</p></div></div>
        <div className="zc-card__body zc-stack zc-small zc-sub" style={{ lineHeight: 1.6 }}>
          <p>Customers can open their console on their own address, for example fleet.theircompany.com.</p>
          <ol style={{ margin: 0, paddingLeft: 18 }}>
            <li>In their DNS, add a CNAME record for the subdomain pointing to <code className="zc-mono">{PLATFORM_HOST}</code>.</li>
            <li>In their console, open Enterprise Core, White-label, and add the domain.</li>
            <li>The console picks up their branding from the domain before anyone signs in.</li>
          </ol>
          <CopyText label="CNAME target" value={PLATFORM_HOST} />
          <p className="zc-mut">Nothing to change here. If the domain does not load, check the CNAME first, then the domain list in their White-label settings.</p>
        </div>
      </section>
    </div>
  );
}

// ── demo data ───────────────────────────────────────────────────────────────
function countsText(c) {
  if (!c || typeof c !== "object") return "";
  return Object.entries(c).filter(([, n]) => Number(n) > 0).map(([k, n]) => `${count(n)} ${k.replace(/_/g, " ")}`).join(", ");
}

export function DemoTab({ id, slug, accountType }) {
  const say = useToast();
  const q = useLoad(() => api(`/platform/tenants/${id}/demo`), [id]);
  const [ws, setWs] = useState(["fleet_ops"]);
  const [force, setForce] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const paying = accountType === "paying";

  const load = async () => {
    setBusy("load"); setErr("");
    try {
      await api(`/platform/tenants/${id}/demo`, { method: "POST", body: { workspaces: ws, ...(paying && force ? { force: true } : {}) } });
      say("Demo data loaded"); setForce(false); q.reload();
    } catch (e) { setErr(`Could not load demo data: ${e.message}`); }
    finally { setBusy(""); }
  };
  const removeAll = async () => {
    setBusy("rm"); setErr("");
    try {
      await api(`/platform/tenants/${id}/demo`, { method: "DELETE" });
      say("Demo data removed"); setTyped(""); q.reload();
    } catch (e) { setErr(`Could not remove demo data: ${e.message}`); }
    finally { setBusy(""); }
  };

  const batches = q.data?.batches || [];
  return (
    <div className="zc-grid-side">
      <section className="zc-card" aria-labelledby="zc-demo-h">
        <div className="zc-card__head"><div><h3 id="zc-demo-h">Demo batches</h3><p>Every demo row is recorded in a batch, so removing it never touches real data.</p></div></div>
        {q.error && !q.data ? <ErrorState compact what="demo batches" error={q.error} onRetry={q.reload} />
          : !q.data ? <Loading compact label="Loading demo batches" />
          : batches.length === 0 ? <Empty compact>No demo data in this account.</Empty>
          : (
            <div className="zc-tablewrap">
              <table className="zc-table">
                <thead><tr><th>Loaded</th><th>By</th><th>Workspaces</th><th>Rows</th></tr></thead>
                <tbody>
                  {batches.map((b) => (
                    <tr key={b.id}>
                      <td className="zc-sub">{dateTime(b.created_at)}</td>
                      <td className="zc-sub">{b.created_by || <span className="zc-mut">Unknown</span>}</td>
                      <td>{(b.workspaces || []).map(workspaceLabel).join(", ")}</td>
                      <td className="zc-wrap zc-sub">{countsText(b.counts) || <span className="zc-mut">None</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>

      <aside className="zc-stack">
        <section className="zc-card" aria-labelledby="zc-demo-load">
          <div className="zc-card__head"><h3 id="zc-demo-load">Load demo data</h3></div>
          <div className="zc-card__body zc-stack">
            <ChipPicker label="Workspaces to fill" options={WORKSPACE_OPTIONS} value={ws} onChange={setWs} />
            {paying && (
              <>
                <Alert tone="warn">This is a paying customer. Demo rows would sit next to their real trips and invoices.</Alert>
                <label className="zc-check"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />Load it anyway, the customer asked for it</label>
              </>
            )}
            {err && <Alert tone="bad">{err}</Alert>}
            <button type="button" className="zc-btn zc-btn--dark" style={{ alignSelf: "flex-start" }}
              disabled={busy === "load" || ws.length === 0 || (paying && !force)} onClick={load}>
              {busy === "load" ? "Loading demo data" : "Load demo data"}
            </button>
            {ws.length === 0 && <span className="zc-field__hint">Pick at least one workspace.</span>}
          </div>
        </section>

        <section className="zc-card" aria-labelledby="zc-demo-rm">
          <div className="zc-card__head"><div><h3 id="zc-demo-rm">Remove all demo data</h3><p>Deletes every row recorded in this account's demo batches.</p></div></div>
          <div className="zc-card__body zc-stack">
            <Field label={<>Type <span className="zc-mono">{slug || "the account slug"}</span> to confirm</>}>
              <input className="zc-input zc-mono" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
            </Field>
            <button type="button" className="zc-btn zc-btn--danger" style={{ alignSelf: "flex-start" }}
              disabled={!slug || typed.trim() !== slug || busy === "rm" || batches.length === 0} onClick={removeAll}>
              {busy === "rm" ? "Removing" : "Remove all demo data"}
            </button>
            {batches.length === 0 && q.data && <span className="zc-field__hint">Nothing to remove.</span>}
          </div>
        </section>
      </aside>
    </div>
  );
}

// ── invoices ────────────────────────────────────────────────────────────────
export function InvoicesTab({ id, detail }) {
  const say = useToast();
  const [busy, setBusy] = useState(0);
  if (detail.error && !detail.data) return <ErrorState what="invoices" error={detail.error} onRetry={detail.reload} />;
  if (!detail.data) return <Loading label="Loading invoices" />;
  const invoices = detail.data.invoices || [];
  const mark = async (i) => {
    setBusy(i.id);
    try { await markInvoicePaid(i.id); say(`${i.invoice_no} marked paid`); detail.reload(); }
    catch (e) { say(`Could not mark it paid: ${e.message}`, "bad"); }
    finally { setBusy(0); }
  };
  return (
    <section className="zc-card" aria-labelledby="zc-cinv-h">
      <div className="zc-card__head">
        <div><h3 id="zc-cinv-h">Invoices</h3><p>Issued to this customer. Issue the next one from Plan & billing.</p></div>
        <div className="zc-card__right"><Link className="zc-btn zc-btn--sm" to={`/zenia/customers/${id}/plan`}>Go to Plan & billing</Link></div>
      </div>
      {invoices.length === 0 ? <Empty compact>No invoices issued yet.</Empty> : (
        <div className="zc-tablewrap">
          <table className="zc-table">
            <thead><tr><th>Invoice</th><th>Period</th><th className="zc-r">Total</th><th>Status</th><th><span className="zc-sr">Actions</span></th></tr></thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td className="zc-mono">{i.invoice_no}</td>
                  <td className="zc-sub">{i.period}</td>
                  <td className="zc-r zc-num zc-strong">{rupees(i.total)}</td>
                  <td><InvoiceStatus status={i.status} /></td>
                  <td>{i.status === "issued" && (
                    <button type="button" className="zc-btn zc-btn--sm" disabled={busy === i.id} onClick={() => mark(i)}>{busy === i.id ? "Saving" : "Mark paid"}</button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
