import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { Pill } from "../core/coreui.jsx";

/**
 * THE PLAN CATALOGUE EDITOR.
 *
 * The point of this screen: unlocking a workspace on a tier should be a data
 * change, not a deploy. Editing "Starter" here changes what every Starter tenant
 * can reach on their very next request.
 *
 * Because that blast radius is real, the save button states how many tenants the
 * change will hit, and the reason field is right next to it: the audit trail is
 * only useful if the reason is captured at the moment of the decision.
 */

const money = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

/** How this plan's price reads in one line: the thing sales says on a call. */
function priceLine(p) {
  if (p.billing_mode === "flat") return `${money(p.base_price)} / month`;
  if (p.billing_mode === "per_cab")
    return `${money(p.price_per_cab)} / cab / month${p.included_cabs ? ` · first ${p.included_cabs} free` : ""}`;
  if (p.billing_mode === "per_trip_pack")
    return `${money(p.price_per_trip_pack)} per ${p.trip_pack_size} trips${p.included_trips ? ` · first ${p.included_trips} free` : ""}`;
  return `${money(p.base_price)} / month + ${money(p.price_per_cab)} / cab${p.included_cabs ? ` beyond ${p.included_cabs}` : ""}`;
}

function PlanEditor({ plan, catalog, onSaved, onCancel }) {
  const [d, setD] = useState({ ...plan });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const set = (k, val) => setD({ ...d, [k]: val });
  const num = (k) => (e) => set(k, e.target.value === "" ? 0 : Number(e.target.value));

  const toggleWs = (key) => {
    const cur = new Set(d.enabled_workspaces || []);
    cur.has(key) ? cur.delete(key) : cur.add(key);
    set("enabled_workspaces", [...cur]);
  };
  const toggleFeature = (key) => set("features", { ...(d.features || {}), [key]: !d.features?.[key] });
  const setLimit = (key, val) => set("limits", { ...(d.limits || {}), [key]: val === "" ? -1 : Number(val) });

  const save = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api(`/platform/plans/${plan.plan_key}`, {
        method: "PATCH",
        body: {
          name: d.name, description: d.description, status: d.status, color: d.color,
          billing_mode: d.billing_mode, base_price: d.base_price, price_per_cab: d.price_per_cab,
          included_cabs: d.included_cabs, trip_pack_size: d.trip_pack_size,
          price_per_trip_pack: d.price_per_trip_pack, included_trips: d.included_trips,
          yearly_discount_pct: d.yearly_discount_pct,
          enabled_workspaces: d.enabled_workspaces, limits: d.limits, features: d.features,
          reason: reason || undefined,
        },
      });
      onSaved(`${d.name} saved: ${r.tenants_affected} tenant(s) affected immediately`);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <div className="ccard planedit">
      <div className="ccard__head">
        <div>
          <div className="ccard__title">Editing {plan.name}</div>
          <div className="ccard__sub">
            {plan.tenants} tenant(s) are on this plan. Saving changes what they can reach on their next request.
          </div>
        </div>
        <button className="btn ghost small" onClick={onCancel}>Cancel</button>
      </div>

      {err && <div className="error-note">{err}</div>}

      <div className="pform">
        <label className="pfield"><span className="pfield__label">Name</span>
          <input value={d.name || ""} onChange={(e) => set("name", e.target.value)} /></label>
        <label className="pfield"><span className="pfield__label">Status</span>
          <select value={d.status} onChange={(e) => set("status", e.target.value)}>
            <option value="active">Active</option><option value="archived">Archived</option>
          </select></label>
        <label className="pfield"><span className="pfield__label">Billing mode</span>
          <select value={d.billing_mode} onChange={(e) => set("billing_mode", e.target.value)}>
            {catalog.billing_modes.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
          <span className="pfield__hint">{catalog.billing_modes.find((m) => m.key === d.billing_mode)?.hint}</span>
        </label>
        <label className="pfield"><span className="pfield__label">Yearly discount %</span>
          <input type="number" value={d.yearly_discount_pct ?? 0} onChange={num("yearly_discount_pct")} /></label>

        <label className="pfield"><span className="pfield__label">Base ₹ / month</span>
          <input type="number" value={d.base_price ?? 0} onChange={num("base_price")} /></label>
        <label className="pfield"><span className="pfield__label">₹ per cab</span>
          <input type="number" value={d.price_per_cab ?? 0} onChange={num("price_per_cab")} /></label>
        <label className="pfield"><span className="pfield__label">Included cabs</span>
          <input type="number" value={d.included_cabs ?? 0} onChange={num("included_cabs")} /></label>
        <label className="pfield"><span className="pfield__label">Trips per pack</span>
          <input type="number" value={d.trip_pack_size ?? 10} onChange={num("trip_pack_size")} /></label>
        <label className="pfield"><span className="pfield__label">₹ per trip pack</span>
          <input type="number" value={d.price_per_trip_pack ?? 0} onChange={num("price_per_trip_pack")} /></label>
        <label className="pfield"><span className="pfield__label">Included trips</span>
          <input type="number" value={d.included_trips ?? 0} onChange={num("included_trips")} /></label>
      </div>

      <label className="pfield pfield--wide"><span className="pfield__label">Description</span>
        <input value={d.description || ""} onChange={(e) => set("description", e.target.value)} /></label>

      <div className="planedit__sec">
        <div className="planedit__sectitle">Workspaces this plan unlocks</div>
        <div className="chiprow">
          {catalog.workspaces.map((w) => {
            const on = (d.enabled_workspaces || []).includes(w.key);
            return (
              <button key={w.key} className={`chip ${on ? "chip--on" : ""}`} onClick={() => toggleWs(w.key)}>
                {w.label} <span className="chip__n">{w.modules}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="planedit__sec">
        <div className="planedit__sectitle">Limits <span className="cmut">(leave blank for unlimited)</span></div>
        <div className="pform">
          {catalog.limits.map((l) => (
            <label key={l.key} className="pfield"><span className="pfield__label">{l.label}</span>
              <input type="number" placeholder="unlimited"
                value={d.limits?.[l.key] === -1 || d.limits?.[l.key] == null ? "" : d.limits[l.key]}
                onChange={(e) => setLimit(l.key, e.target.value)} /></label>
          ))}
        </div>
      </div>

      <div className="planedit__sec">
        <div className="planedit__sectitle">Features</div>
        <div className="chiprow">
          {catalog.features.map((f) => (
            <button key={f.key} className={`chip ${d.features?.[f.key] ? "chip--on" : ""}`} onClick={() => toggleFeature(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="pform__foot">
        <input className="pform__reason" placeholder="Why is this changing? (recorded in the audit trail)"
          value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="btn" disabled={busy} onClick={save}>
          {busy ? "Saving…" : `Save (affects ${plan.tenants} tenant(s))`}
        </button>
      </div>
    </div>
  );
}

export default function PlatformPlans() {
  const { loading, data, error, reload } = useAsync(() => api("/platform/plans"), []);
  const catalog = useAsync(() => api("/platform/catalog"), []);
  const [editing, setEditing] = useState(null);
  const [toast, setToast] = useState("");
  const say = (m) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? "" : t)), 4200); };

  if (error) return <div className="error-note">{error}</div>;
  if (loading || !data || catalog.loading || !catalog.data) return <div className="empty">Loading…</div>;

  if (editing) {
    const plan = data.plans.find((p) => p.plan_key === editing);
    return (
      <>
        <PlanEditor plan={plan} catalog={catalog.data}
          onCancel={() => setEditing(null)}
          onSaved={(m) => { setEditing(null); say(m); reload(); }} />
        {toast && <div className="ctoast">{toast}</div>}
      </>
    );
  }

  return (
    <>
      <div className="ccard">
        <div className="ccard__head">
          <div>
            <div className="ccard__title">Plan catalogue</div>
            <div className="ccard__sub">
              Plans are data, not code: editing one takes effect for every tenant on it immediately, with no release.
            </div>
          </div>
        </div>
        <div className="plangrid">
          {data.plans.map((p) => (
            <div key={p.plan_key} className="plancard plancard--edit" style={{ borderTopColor: p.color }}>
              <div className="plancard__top">
                <div className="plancard__name">{p.name}</div>
                {p.status !== "active" ? <Pill tone="mut">archived</Pill>
                  : p.is_custom ? <Pill tone="violet">bespoke</Pill> : null}
              </div>
              <div className="plancard__price">{priceLine(p)}</div>
              <div className="plancard__desc">{p.description}</div>
              <div className="plancard__meta">
                <span>{p.enabled_workspaces?.length || 0} workspaces</span>
                <span>{p.module_count} modules</span>
                <span>{p.tenants} tenant{p.tenants === 1 ? "" : "s"}</span>
              </div>
              <div className="plancard__limits">
                {p.limits?.cabs === -1 ? "Unlimited cabs" : `${p.limits?.cabs} cabs`}
                {" · "}
                {p.limits?.users === -1 ? "unlimited users" : `${p.limits?.users} users`}
                {p.yearly_discount_pct ? ` · ${p.yearly_discount_pct}% yearly` : ""}
              </div>
              <button className="btn ghost small" onClick={() => setEditing(p.plan_key)}>Edit plan</button>
            </div>
          ))}
        </div>
      </div>
      {toast && <div className="ctoast">{toast}</div>}
    </>
  );
}
