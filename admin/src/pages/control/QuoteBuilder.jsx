import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api.js";
import { ErrorState, Field, Loading, Segmented, useLoad } from "./ui.jsx";
import { explain, rupees } from "./model.js";

/**
 * QUOTE BUILDER. Pick a bundle, or workspaces with their unit counts, plus the
 * billing cycle and a setup package. Every change is priced live by
 * POST /platform/pricing/quote, so the number on screen is always the price
 * book's number, never arithmetic done in the browser.
 *
 * Used inside a lead (with "Save quote to lead") and standalone on Pricing.
 */

const toInt = (v) => {
  const n = Number(String(v ?? "").trim());
  return Number.isInteger(n) && n >= 0 ? n : null;
};

export default function QuoteBuilder({ initial, onSave, saveLabel = "Save quote to lead" }) {
  const book = useLoad(() => api("/platform/pricing/book"), []);
  const [mode, setMode] = useState(initial?.bundle ? "bundle" : "workspaces");
  const [bundle, setBundle] = useState(initial?.bundle || "");
  const [bundleUnits, setBundleUnits] = useState(String(initial?.items?.[0]?.units ?? initial?.units ?? 10));
  const [sel, setSel] = useState(() => {
    const items = initial?.items?.length ? initial.items : [{ workspace: "fleet_ops", units: initial?.units ?? 10 }];
    return Object.fromEntries(items.map((i) => [i.workspace, String(i.units ?? 0)]));
  });
  const [cycle, setCycle] = useState(initial?.cycle || "monthly");
  const [setup, setSetup] = useState(initial?.setup || "none");
  const [result, setResult] = useState(null);
  const [qErr, setQErr] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState("");
  const gen = useRef(0);

  const b = book.data?.book;
  const workspaces = (b?.workspaces || []).filter((w) => w.active !== false);
  const bundles = b?.bundles || [];
  const wsLabel = (k) => (b?.workspaces || []).find((w) => w.key === k)?.label || k;

  useEffect(() => {
    if (mode === "bundle" && !bundle && bundles[0]) setBundle(bundles[0].key);
  }, [mode, bundle, bundles]);

  const unitErr = mode === "bundle"
    ? (toInt(bundleUnits) == null ? "Enter a whole number, 0 or more." : "")
    : Object.values(sel).some((u) => toInt(u) == null) ? "Every unit count must be a whole number, 0 or more." : "";

  const request = useMemo(() => {
    if (!b || unitErr) return null;
    if (mode === "bundle") {
      const bd = bundles.find((x) => x.key === bundle);
      if (!bd) return null;
      const units = toInt(bundleUnits);
      // One unit count applies to the whole bundle; it is sent against each of
      // the bundle's workspaces so the server can read it from slab_from.
      return { bundle: bd.key, items: (bd.workspaces || [bd.slab_from]).map((w) => ({ workspace: w, units })), cycle, setup };
    }
    const items = Object.entries(sel).map(([workspace, units]) => ({ workspace, units: toInt(units) }));
    if (!items.length) return null;
    return { bundle: null, items, cycle, setup };
  }, [b, mode, bundle, bundleUnits, sel, cycle, setup, bundles, unitErr]);

  const reqKey = request ? JSON.stringify(request) : "";
  useEffect(() => {
    if (!reqKey) { setResult(null); return undefined; }
    const mine = ++gen.current;
    setQuoting(true);
    const t = setTimeout(() => {
      api("/platform/pricing/quote", { method: "POST", body: JSON.parse(reqKey) })
        .then((r) => { if (mine === gen.current) { setResult(r.quote || r); setQErr(""); } })
        .catch((e) => { if (mine === gen.current) { setResult(null); setQErr(e.message); } })
        .finally(() => { if (mine === gen.current) setQuoting(false); });
    }, 300);
    return () => clearTimeout(t);
  }, [reqKey]);

  if (book.error && !book.data) return <ErrorState compact what="the price book" error={book.error} onRetry={book.reload} />;
  if (!book.data) return <Loading compact label="Loading the price book" />;
  if (!b) return <ErrorState compact what="the price book" error="The server answered without a price book." onRetry={book.reload} />;

  const toggleWs = (key, on) => setSel((v) => {
    const next = { ...v };
    if (on) next[key] = next[key] ?? String(workspaces.find((w) => w.key === key)?.included_units ?? 0);
    else delete next[key];
    return next;
  });
  const setup0 = b.terms?.setup || {};
  const current = bundles.find((x) => x.key === bundle);

  const save = async () => {
    if (!request || !onSave) return;
    setSaving(true);
    setSaveErr("");
    try { await onSave(request, result); } catch (e) { setSaveErr(e.message); } finally { setSaving(false); }
  };

  return (
    <div className="zc-qgrid">
      <div className="zc-stack">
        <Segmented label="Quote type" value={mode} onChange={setMode}
          options={[{ value: "workspaces", label: "Pick workspaces" }, { value: "bundle", label: "Bundle", count: bundles.length || null }]} />

        {mode === "bundle" ? (
          bundles.length === 0 ? <p className="zc-mut">The price book has no bundles yet. Add one on Pricing, or pick workspaces.</p> : (
            <div className="zc-form">
              <Field label="Bundle">
                <select className="zc-select" value={bundle} onChange={(e) => setBundle(e.target.value)}>
                  {bundles.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                </select>
              </Field>
              <Field label={`Number of ${current?.unit || "cab"}s`} error={unitErr}>
                <input className="zc-input zc-input--num" inputMode="numeric" value={bundleUnits} onChange={(e) => setBundleUnits(e.target.value)} />
              </Field>
              {current && (
                <p className="zc-field--full zc-small zc-sub">
                  {rupees(current.base_monthly)} a month with {current.included_units} {current.unit || "cab"}s included.
                  {" "}Covers {(current.workspaces || []).map(wsLabel).join(", ")}.{current.note ? ` ${current.note}` : ""}
                </p>
              )}
            </div>
          )
        ) : (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="zc-label" style={{ marginBottom: 8 }}>Workspaces and units</legend>
            {workspaces.length === 0 && <p className="zc-mut">No active workspaces in the price book.</p>}
            {workspaces.map((w) => {
              const on = w.key in sel;
              return (
                <div key={w.key} className="zc-quote__ws">
                  <label className="zc-check">
                    <input type="checkbox" checked={on} onChange={(e) => toggleWs(w.key, e.target.checked)} />
                    <span>
                      <span className="zc-strong">{w.label}</span>
                      <span className="zc-small zc-mut"> {rupees(w.base_monthly)} base, {w.included_note || `${w.included_units} ${w.unit_label || w.unit}s included`}</span>
                    </span>
                  </label>
                  <input className="zc-input zc-input--sm zc-input--num" inputMode="numeric" disabled={!on}
                    aria-label={`${w.label}: number of ${w.unit_label || w.unit || "unit"}s`}
                    value={on ? sel[w.key] : ""} placeholder={`${w.unit_label || w.unit || "unit"}s`}
                    onChange={(e) => setSel((v) => ({ ...v, [w.key]: e.target.value }))} />
                </div>
              );
            })}
            {unitErr && <p className="zc-field__err" style={{ marginTop: 6 }}>{unitErr}</p>}
            {mode === "workspaces" && Object.keys(sel).length === 0 && <p className="zc-field__hint" style={{ marginTop: 6 }}>Pick at least one workspace to see a price.</p>}
          </fieldset>
        )}

        <div className="zc-form">
          <div className="zc-field">
            <span className="zc-label">Billing cycle</span>
            <Segmented label="Billing cycle" value={cycle} onChange={setCycle}
              options={[{ value: "monthly", label: "Monthly" }, { value: "yearly", label: "Yearly" }]} />
            {b.terms?.annual_free_months ? <span className="zc-small zc-mut">Yearly gets {b.terms.annual_free_months} months free</span> : null}
          </div>
          <Field label="Setup">
            <select className="zc-select" value={setup} onChange={(e) => setSetup(e.target.value)}>
              <option value="none">No setup package</option>
              <option value="assisted">Assisted setup, {rupees(setup0.assisted)}{setup0.assisted_free_on_annual ? " (free on yearly)" : ""}</option>
              <option value="migration">Data migration, {rupees(setup0.migration)}</option>
            </select>
          </Field>
        </div>
      </div>

      <aside className="zc-qresult" aria-live="polite" aria-busy={quoting}>
        <div className="zc-row" style={{ marginBottom: 8 }}>
          <h3 style={{ fontSize: 14 }}>Price</h3>
          {quoting && <span className="zc-spinner" aria-label="Pricing" style={{ marginLeft: "auto" }} />}
        </div>
        {qErr ? <p className="zc-field__err">Could not price this: {explain(qErr)}</p>
          : !result ? <p className="zc-mut zc-small">{request ? "Pricing" : "Choose what to quote and the price appears here."}</p>
          : <QuoteSummary quote={result} />}
        {onSave && (
          <>
            <button type="button" className="zc-btn zc-btn--primary zc-btn--block" style={{ marginTop: 14 }}
              disabled={!request || !result || quoting || saving} onClick={save}>
              {saving ? "Saving" : saveLabel}
            </button>
            {saveErr && <p className="zc-field__err" style={{ marginTop: 6 }}>Could not save: {saveErr}</p>}
          </>
        )}
      </aside>
    </div>
  );
}

/** Lines and totals of a priced quote, as returned by the API. */
export function QuoteSummary({ quote }) {
  if (!quote) return null;
  const yearly = quote.cycle === "yearly";
  return (
    <>
      {(quote.lines || []).length > 0 && (
        <table className="zc-quote__lines">
          <tbody>
            {quote.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.label}{l.detail && <small>{l.detail}</small>}</td>
                <td>{rupees(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <dl className="zc-quote__tot">
        <dt>Monthly</dt><dd>{rupees(quote.monthly)}</dd>
        <dt>Yearly</dt><dd>{rupees(quote.yearly)}</dd>
        {Number(quote.setup_fee) > 0 && <><dt>Setup</dt><dd>{rupees(quote.setup_fee)}</dd></>}
        <dt>GST</dt><dd>{rupees(quote.gst)}</dd>
        <dt className="zc-quote__big">First invoice</dt><dd className="zc-quote__big">{rupees(quote.first_invoice)}</dd>
      </dl>
      <p className="zc-small zc-mut" style={{ marginTop: 8 }}>
        {yearly ? "Billed yearly." : "Billed monthly."} First invoice includes GST{Number(quote.setup_fee) > 0 ? " and setup" : ""}.
      </p>
    </>
  );
}
