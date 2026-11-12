import React, { useEffect, useState } from "react";
import { NavLink, Navigate, useParams } from "react-router-dom";
import Icon from "../../icons.jsx";
import { api } from "../../api.js";
import PlatformPlans from "../platform/PlatformPlans.jsx";
import QuoteBuilder from "./QuoteBuilder.jsx";
import { Alert, ChipPicker, ErrorState, Field, Loading, Switch, useLoad, useToast } from "./ui.jsx";
import { dateTime, rupees } from "./model.js";

/**
 * PRICING: the price book every quote is priced from, a standalone quote
 * calculator, and the original plan catalogue editor kept as "Legacy plans"
 * because existing tenants are still billed by plan.
 */
const TABS = [
  ["book", "Price book", "/zenia/pricing"],
  ["quote", "Quote calculator", "/zenia/pricing/quote"],
  ["plans", "Legacy plans", "/zenia/pricing/plans"],
];

export default function Pricing() {
  const { tab = "book" } = useParams();
  if (!TABS.some(([k]) => k === tab)) return <Navigate to="/zenia/pricing" replace />;
  return (
    <div>
      <div className="zc-pagehead">
        <div>
          <h2>Pricing</h2>
          <p>What each workspace costs, the bundles we sell, and the terms every quote follows.</p>
        </div>
      </div>
      <nav className="zc-tabs" aria-label="Pricing sections">
        {TABS.map(([k, label, to]) => (
          <NavLink key={k} to={to} end className={({ isActive }) => `zc-tab${isActive ? " on" : ""}`}>{label}</NavLink>
        ))}
      </nav>
      {tab === "book" && <PriceBook />}
      {tab === "quote" && (
        <section className="zc-card">
          <div className="zc-card__head"><div><h3>Quote calculator</h3><p>Price a deal without a lead. To keep the quote, build it from the lead instead.</p></div></div>
          <div className="zc-card__body"><QuoteBuilder /></div>
        </section>
      )}
      {tab === "plans" && (
        <div className="zc-stack">
          <Alert tone="info">Legacy plans still bill every existing customer. Changes here reach every account on that plan on their next invoice.</Alert>
          <div className="zc-legacy"><PlatformPlans /></div>
        </div>
      )}
    </div>
  );
}

// ── price book editor ───────────────────────────────────────────────────────
const clone = (o) => JSON.parse(JSON.stringify(o));
/** Fills in the nested objects the editor writes into, so a sparse book never crashes it. */
const normalize = (b) => {
  const n = clone(b || {});
  n.workspaces = n.workspaces || [];
  n.bundles = n.bundles || [];
  n.free_tier = n.free_tier || {};
  n.terms = n.terms || {};
  n.terms.setup = n.terms.setup || {};
  return n;
};
const isInt = (n) => typeof n === "number" && Number.isInteger(n) && n >= 0;

function validate(b) {
  const out = [];
  const need = (n, where) => { if (!isInt(n)) out.push(`${where}: enter a whole number, 0 or more.`); };
  need(b.gst_pct, "GST %");
  if (isInt(b.gst_pct) && b.gst_pct > 100) out.push("GST %: must be 100 or less.");
  ["cabs", "users", "trips"].forEach((k) => need(b.free_tier?.[k], `Free tier ${k}`));
  const keys = new Set((b.workspaces || []).map((w) => w.key));
  (b.workspaces || []).forEach((w) => {
    const name = w.label || w.key;
    need(w.base_monthly, `${name} base price`);
    need(w.included_units, `${name} included units`);
    const slabs = w.slabs || [];
    if (!slabs.length) out.push(`${name}: add at least one slab.`);
    let prev = isInt(w.included_units) ? w.included_units : 0;
    slabs.forEach((s, i) => {
      need(s.price, `${name} slab ${i + 1} price`);
      const last = i === slabs.length - 1;
      if (last) { if (s.upto != null) out.push(`${name}: the last slab must be open ended.`); return; }
      if (!isInt(s.upto)) { out.push(`${name} slab ${i + 1}: enter the unit count it runs up to.`); return; }
      if (s.upto <= prev) out.push(`${name} slab ${i + 1}: "up to" must be more than ${prev}.`);
      prev = s.upto;
    });
  });
  const bkeys = new Set();
  (b.bundles || []).forEach((x, i) => {
    const name = x.label || `Bundle ${i + 1}`;
    if (!x.key || !/^[a-z0-9_]+$/.test(x.key)) out.push(`${name}: the key must be lowercase letters, numbers or underscores.`);
    if (bkeys.has(x.key)) out.push(`${name}: two bundles share the key "${x.key}".`);
    bkeys.add(x.key);
    if (!x.label) out.push(`Bundle ${i + 1}: give it a name.`);
    need(x.base_monthly, `${name} base price`);
    need(x.included_units, `${name} included units`);
    if (!(x.workspaces || []).length) out.push(`${name}: pick at least one workspace.`);
    if (x.slab_from && !keys.has(x.slab_from)) out.push(`${name}: extra units must be priced from a workspace in the price book.`);
  });
  const t = b.terms || {};
  need(t.annual_free_months, "Free months on yearly");
  need(t.trial_days, "Trial days");
  need(t.setup?.assisted, "Assisted setup price");
  need(t.setup?.migration, "Migration price");
  need(t.setup?.onsite_from, "On-site setup price");
  return out;
}

function Num({ value, onChange, ...rest }) {
  return (
    <input className="zc-input zc-input--num" type="number" min="0" step="1" value={value ?? ""}
      onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))} {...rest} />
  );
}

function PriceBook() {
  const say = useToast();
  const q = useLoad(() => api("/platform/pricing/book"), []);
  const [draft, setDraft] = useState(null);
  const [problems, setProblems] = useState([]);
  const [serverErr, setServerErr] = useState("");
  const [saving, setSaving] = useState(false);

  const raw = q.data?.book;
  const original = React.useMemo(() => (raw ? normalize(raw) : null), [raw]);
  useEffect(() => { if (original) setDraft(clone(original)); }, [original]);

  if (q.error && !q.data) return <ErrorState what="the price book" error={q.error} onRetry={q.reload} />;
  if (q.data && !raw) return <ErrorState what="the price book" error="The server answered without a price book." onRetry={q.reload} />;
  if (!q.data || !draft) return <Loading label="Loading the price book" />;

  const dirty = JSON.stringify(draft) !== JSON.stringify(original);
  const mut = (fn) => setDraft((d) => { const n = clone(d); fn(n); return n; });
  const wsOptions = (draft.workspaces || []).map((w) => ({ key: w.key, label: w.label || w.key }));

  const save = async () => {
    const p = validate(draft);
    setProblems(p);
    setServerErr("");
    if (p.length) return;
    setSaving(true);
    try {
      const res = await api("/platform/pricing/book", { method: "PUT", body: { book: draft } });
      q.setData({ book: res.book || draft });
      say("Price book saved");
    } catch (e) {
      setServerErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="zc-stack">
      <div className="zc-card" style={{ position: "sticky", top: 72, zIndex: 5 }}>
        <div className="zc-card__head" style={{ borderBottom: 0 }}>
          <div>
            <h3>{dirty ? "Unsaved changes" : "Price book"}</h3>
            <p>{original.updated_at ? `Last saved ${dateTime(original.updated_at)}${original.updated_by ? ` by ${original.updated_by}` : ""}.` : "Not saved yet."} Saving is recorded in the audit trail. Existing customers keep their current terms.</p>
          </div>
          <div className="zc-card__right">
            {dirty && <button type="button" className="zc-btn zc-btn--ghost" onClick={() => { setDraft(clone(original)); setProblems([]); setServerErr(""); }}>Discard</button>}
            <button type="button" className="zc-btn zc-btn--primary" disabled={!dirty || saving} onClick={save}>{saving ? "Saving" : "Save price book"}</button>
          </div>
        </div>
        {(problems.length > 0 || serverErr) && (
          <div className="zc-card__body" style={{ paddingTop: 0 }}>
            {serverErr && <Alert tone="bad">The server refused the price book: {serverErr}</Alert>}
            {problems.length > 0 && (
              <Alert tone="bad">
                Fix these before saving:
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              </Alert>
            )}
          </div>
        )}
      </div>

      <section aria-labelledby="zc-pb-ws">
        <h3 id="zc-pb-ws" className="zc-docsec__title">Workspaces</h3>
        {(draft.workspaces || []).map((w, wi) => (
          <WorkspaceCard key={w.key} w={w} onChange={(fn) => mut((d) => fn(d.workspaces[wi]))} />
        ))}
        {(draft.workspaces || []).length === 0 && <p className="zc-mut">The price book has no workspaces.</p>}
      </section>

      <section className="zc-card" aria-labelledby="zc-pb-bundles">
        <div className="zc-card__head">
          <div><h3 id="zc-pb-bundles">Bundles</h3><p>Several workspaces sold together at one base price. Units beyond the included ones are priced from one workspace's slabs.</p></div>
          <div className="zc-card__right">
            <button type="button" className="zc-btn zc-btn--sm" onClick={() => mut((d) => {
              d.bundles = d.bundles || [];
              d.bundles.push({ key: `bundle_${d.bundles.length + 1}`, label: "", workspaces: [], base_monthly: 0, included_units: 0, unit: "cab", slab_from: d.workspaces?.[0]?.key || "", note: "" });
            })}><Icon name="plus" size={14} />Add bundle</button>
          </div>
        </div>
        {(draft.bundles || []).length === 0 ? <p className="zc-card__body zc-mut">No bundles yet.</p> : (draft.bundles || []).map((b, bi) => (
          <div key={bi} className="zc-card__body" style={{ borderTop: bi ? "1px solid var(--zc-line)" : 0 }}>
            <div className="zc-form zc-form--3">
              <Field label="Name"><input className="zc-input" value={b.label} onChange={(e) => mut((d) => { d.bundles[bi].label = e.target.value; })} /></Field>
              <Field label="Key" hint="Used in quotes. Lowercase."><input className="zc-input zc-mono" value={b.key} onChange={(e) => mut((d) => { d.bundles[bi].key = e.target.value.toLowerCase(); })} /></Field>
              <Field label="Price extra units from">
                <select className="zc-select" value={b.slab_from || ""} onChange={(e) => mut((d) => { d.bundles[bi].slab_from = e.target.value; })}>
                  {wsOptions.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
              </Field>
              <Field label="Base, rupees a month"><Num value={b.base_monthly} onChange={(v) => mut((d) => { d.bundles[bi].base_monthly = v; })} /></Field>
              <Field label={`Included ${b.unit || "cab"}s`}><Num value={b.included_units} onChange={(v) => mut((d) => { d.bundles[bi].included_units = v; })} /></Field>
              <Field label="Note"><input className="zc-input" value={b.note || ""} onChange={(e) => mut((d) => { d.bundles[bi].note = e.target.value; })} /></Field>
              <div className="zc-field zc-field--full">
                <span className="zc-label">Workspaces in this bundle</span>
                <ChipPicker label={`Workspaces in ${b.label || "bundle"}`} options={wsOptions} value={b.workspaces || []} onChange={(v) => mut((d) => { d.bundles[bi].workspaces = v; })} />
              </div>
            </div>
            <button type="button" className="zc-btn zc-btn--sm zc-btn--ghost" style={{ marginTop: 10, color: "var(--zc-bad)" }}
              onClick={() => mut((d) => { d.bundles.splice(bi, 1); })}><Icon name="trash" size={14} />Remove bundle</button>
          </div>
        ))}
      </section>

      <div className="zc-grid2">
        <section className="zc-card" aria-labelledby="zc-pb-free">
          <div className="zc-card__head"><div><h3 id="zc-pb-free">Free tier</h3><p>What an account gets without paying.</p></div></div>
          <div className="zc-card__body zc-form">
            <Field label="Name"><input className="zc-input" value={draft.free_tier?.label || ""} onChange={(e) => mut((d) => { d.free_tier = { ...(d.free_tier || {}), label: e.target.value }; })} /></Field>
            <Field label="Cabs"><Num value={draft.free_tier?.cabs} onChange={(v) => mut((d) => { d.free_tier = { ...(d.free_tier || {}), cabs: v }; })} /></Field>
            <Field label="Users"><Num value={draft.free_tier?.users} onChange={(v) => mut((d) => { d.free_tier = { ...(d.free_tier || {}), users: v }; })} /></Field>
            <Field label="Trips a month"><Num value={draft.free_tier?.trips} onChange={(v) => mut((d) => { d.free_tier = { ...(d.free_tier || {}), trips: v }; })} /></Field>
            <div className="zc-field zc-field--full">
              <span className="zc-label">Workspaces included</span>
              <ChipPicker label="Free tier workspaces" options={wsOptions} value={draft.free_tier?.workspaces || []}
                onChange={(v) => mut((d) => { d.free_tier = { ...(d.free_tier || {}), workspaces: v }; })} />
            </div>
          </div>
        </section>

        <section className="zc-card" aria-labelledby="zc-pb-terms">
          <div className="zc-card__head"><div><h3 id="zc-pb-terms">Terms</h3><p>GST, yearly discount, trial length and setup packages.</p></div></div>
          <div className="zc-card__body zc-form">
            <Field label="GST %"><Num value={draft.gst_pct} onChange={(v) => mut((d) => { d.gst_pct = v; })} /></Field>
            <Field label="Free months on yearly"><Num value={draft.terms?.annual_free_months} onChange={(v) => mut((d) => { d.terms.annual_free_months = v; })} /></Field>
            <Field label="Trial days"><Num value={draft.terms?.trial_days} onChange={(v) => mut((d) => { d.terms.trial_days = v; })} /></Field>
            <Field label="Assisted setup, rupees"><Num value={draft.terms?.setup?.assisted} onChange={(v) => mut((d) => { d.terms.setup = { ...(d.terms.setup || {}), assisted: v }; })} /></Field>
            <Field label="Data migration, rupees"><Num value={draft.terms?.setup?.migration} onChange={(v) => mut((d) => { d.terms.setup = { ...(d.terms.setup || {}), migration: v }; })} /></Field>
            <Field label="On-site setup from, rupees"><Num value={draft.terms?.setup?.onsite_from} onChange={(v) => mut((d) => { d.terms.setup = { ...(d.terms.setup || {}), onsite_from: v }; })} /></Field>
            <div className="zc-field zc-field--full">
              <label className="zc-check">
                <input type="checkbox" checked={!!draft.terms?.setup?.assisted_free_on_annual}
                  onChange={(e) => mut((d) => { d.terms.setup = { ...(d.terms.setup || {}), assisted_free_on_annual: e.target.checked }; })} />
                Assisted setup is free on yearly plans
              </label>
            </div>
            <Field label="Pass-through charges note" full hint="Shown on quotes, for example SMS and WhatsApp charges billed at cost.">
              <textarea className="zc-textarea" style={{ minHeight: 60 }} value={draft.terms?.passthrough_note || ""} onChange={(e) => mut((d) => { d.terms.passthrough_note = e.target.value; })} />
            </Field>
          </div>
        </section>
      </div>
    </div>
  );
}

function WorkspaceCard({ w, onChange }) {
  const slabs = w.slabs || [];
  const unit = w.unit_label || w.unit || "unit";
  const from = (i) => (i === 0 ? (Number(w.included_units) || 0) + 1 : (Number(slabs[i - 1]?.upto) || 0) + 1);
  return (
    <div className={`zc-card zc-wscard${w.active === false ? " zc-wscard--off" : ""}`}>
      <div className="zc-card__head">
        <div><h3>{w.label || w.key}</h3><p className="zc-mono">{w.key}</p></div>
        <div className="zc-card__right">
          <Switch checked={w.active !== false} onChange={(on) => onChange((x) => { x.active = on; })} label={w.active !== false ? "On sale" : "Not on sale"} />
        </div>
      </div>
      <div className="zc-card__body zc-grid2" style={{ alignItems: "start" }}>
        <div className="zc-form">
          <Field label="Name"><input className="zc-input" value={w.label || ""} onChange={(e) => onChange((x) => { x.label = e.target.value; })} /></Field>
          <Field label="Base, rupees a month"><Num value={w.base_monthly} onChange={(v) => onChange((x) => { x.base_monthly = v; })} /></Field>
          <Field label={`Included ${unit}s`}><Num value={w.included_units} onChange={(v) => onChange((x) => { x.included_units = v; })} /></Field>
          <Field label="Unit name" hint="Singular, for example cab"><input className="zc-input" value={w.unit_label || ""} onChange={(e) => onChange((x) => { x.unit_label = e.target.value; })} /></Field>
          <Field label="What is included" full hint="Shown on quotes"><input className="zc-input" value={w.included_note || ""} onChange={(e) => onChange((x) => { x.included_note = e.target.value; })} /></Field>
        </div>
        <div>
          <table className="zc-slabs">
            <caption className="zc-label" style={{ textAlign: "left", paddingBottom: 6 }}>Price per extra {unit}, by slab</caption>
            <thead><tr><th>From</th><th>Up to</th><th>Rupees per {unit}</th><th><span className="zc-sr">Remove</span></th></tr></thead>
            <tbody>
              {slabs.map((s, i) => {
                const last = i === slabs.length - 1;
                return (
                  <tr key={i}>
                    <td className="zc-num zc-sub">{from(i)}</td>
                    <td>{last ? <span className="zc-sub">and above</span> : (
                      <Num value={s.upto} aria-label={`Slab ${i + 1} up to`} onChange={(v) => onChange((x) => { x.slabs[i].upto = v; })} />
                    )}</td>
                    <td><Num value={s.price} aria-label={`Slab ${i + 1} price`} onChange={(v) => onChange((x) => { x.slabs[i].price = v; })} /></td>
                    <td>
                      <button type="button" className="zc-iconbtn" aria-label={`Remove slab ${i + 1}`} disabled={slabs.length <= 1}
                        onClick={() => onChange((x) => {
                          x.slabs.splice(i, 1);
                          if (x.slabs.length) x.slabs[x.slabs.length - 1].upto = null;
                        })}><Icon name="trash" size={14} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button type="button" className="zc-btn zc-btn--sm" style={{ marginTop: 8 }} onClick={() => onChange((x) => {
            x.slabs = x.slabs || [];
            if (!x.slabs.length) { x.slabs.push({ upto: null, price: 0 }); return; }
            const prevUpto = x.slabs.length > 1 ? Number(x.slabs[x.slabs.length - 2].upto) || 0 : Number(x.included_units) || 0;
            const lastPrice = x.slabs[x.slabs.length - 1].price;
            x.slabs.splice(x.slabs.length - 1, 0, { upto: prevUpto + 50, price: lastPrice });
          })}><Icon name="plus" size={14} />Add slab</button>
          <p className="zc-field__hint" style={{ marginTop: 8 }}>
            Example: with {Number(w.included_units) || 0} included, {rupees(w.base_monthly)} covers the first {Number(w.included_units) || 0} {unit}s; each slab prices the {unit}s between its From and Up to.
          </p>
        </div>
      </div>
    </div>
  );
}
