import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { Pill } from "./coreui.jsx";

/**
 * THE TENANT'S OWN BILL.
 *
 * Every figure comes from /core/subscription, which runs the same engine that
 * issues the invoice: so what a customer reads here and what they are charged
 * cannot disagree. The page it replaced hardcoded its module prices, its GSTIN
 * and three imaginary invoices.
 *
 * The organising idea: show the ARITHMETIC, not just the total. A metered bill
 * that a customer cannot reconstruct is a support ticket every month.
 */

const bar = (pct, over, near) => ({
  width: Math.min(100, pct ?? 0) + "%",
  background: over ? "#e11d48" : near ? "#d97706" : "#0d9488",
});

/** One live meter with its plan limit. Unlimited draws no track: a bar that can
 *  never fill is noise. */
function Meter({ u }) {
  return (
    <div className="meter">
      <div className="meter__top">
        <span className="meter__label">{u.label}</span>
        <span className="meter__val">
          <b>{u.value.toLocaleString("en-IN")}</b>
          {u.unlimited ? <span className="meter__lim"> / ∞</span> : <span className="meter__lim"> / {u.limit.toLocaleString("en-IN")}</span>}
        </span>
      </div>
      {!u.unlimited && <div className="meter__track"><span style={bar(u.pct, u.over, u.near)} /></div>}
      <div className="meter__foot">
        {u.billable ? <Pill tone="info">billed</Pill> : null}
        {u.over ? <span className="meter__warn">over plan limit</span>
          : u.near ? <span className="meter__warn">{u.limit - u.value} left</span>
          : u.peak > u.value ? <span className="cmut">peak {u.peak} this month</span>
          : null}
      </div>
    </div>
  );
}

export default function CoreSubscription() {
  const { loading, data, error, reload } = useAsync(() => api("/core/subscription"), []);
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState("");
  const [showPlans, setShowPlans] = useState(false);
  const say = (m) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? "" : t)), 3600); };

  // Switching a workspace rewrites tenants.workspaces AND every entitlement row
  // under it; the switcher and the API both follow on the next call.
  const toggleWs = async (w) => {
    setBusy(w.key);
    try {
      const r = await api("/core/subscription/workspaces", { method: "PATCH", body: { key: w.key, on: !w.on } });
      say(`${w.label} ${w.on ? "switched off" : "switched on"}: ${r.modules_affected} modules`);
      reload();
      window.dispatchEvent(new Event("zenia:entitlements-changed"));
    } catch (e) { say(e.message); }
    setBusy("");
  };

  if (error) return <div className="core"><div className="error-note">{error}</div></div>;
  if (loading || !data) return <div className="core"><div className="empty">Loading…</div></div>;

  const d = data;
  const cycleNote = d.subscription.billing_cycle === "yearly" ? "billed yearly" : "billed monthly";

  return (
    <div className="core">
      <div className="core__crumb">Enterprise Core · Subscription &amp; Billing</div>
      <div className="page-head core__head">
        <div>
          <h1>Subscription &amp; Billing</h1>
          <div className="sub">
            Your Zenia plan: what you are on, what you are using, and exactly how this month's figure is reached
          </div>
        </div>
        <button className="btn ghost small" onClick={() => setShowPlans((v) => !v)}>
          {showPlans ? "Hide plans" : "Compare plans"}
        </button>
      </div>

      <div className="core__grid2">
        {/* ── the bill, itemised ─────────────────────────────────────────── */}
        <div className="plan-hero" style={d.plan.color ? { background: `linear-gradient(150deg, ${d.plan.color}, #0b3f3a)` } : undefined}>
          <div className="plan-hero__row">
            <span className="plan-hero__name">{d.plan.name}</span>
            <span className="plan-hero__since">
              {d.period} · {cycleNote}
              {d.subscription.negotiated ? " · negotiated rate" : ""}
            </span>
          </div>

          <div className="plan-hero__lines">
            {d.lines.length === 0 && <div className="plan-hero__line"><span>Nothing metered yet this period</span><span className="mono">₹0</span></div>}
            {d.lines.map((l, i) => (
              <div key={i} className="plan-hero__line">
                {/* the detail string IS the arithmetic: "15 peak − 10 included = 5 × ₹90" */}
                <span>{l.label}{l.detail ? <em className="plan-hero__calc"> {l.detail}</em> : null}</span>
                <span className="mono">{l.amount_label}</span>
              </div>
            ))}
            {d.preview.discount_amount > 0 && (
              <div className="plan-hero__line"><span>Discount ({d.totals.discount_percent}%)</span><span className="mono">− {d.totals.discount}</span></div>
            )}
            <div className="plan-hero__line"><span>GST {d.totals.gst_percent}%</span><span className="mono">{d.totals.gst}</span></div>
          </div>

          <div className="plan-hero__total">
            <span>This month</span>
            <span className="plan-hero__total-v">{d.totals.total}</span>
          </div>

          <div className="plan-hero__foot">
            <div>
              <span className="plan-hero__lbl">Status</span>
              <div style={{ textTransform: "capitalize" }}>{d.subscription.status} · {d.subscription.payment_status}</div>
            </div>
            <div>
              <span className="plan-hero__lbl">Next renewal</span>
              <div>{d.subscription.renewal_date ? new Date(d.subscription.renewal_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-"}</div>
            </div>
            <div>
              <span className="plan-hero__lbl">GSTIN</span>
              <div className="mono">{d.subscription.gstin || "not set"}</div>
            </div>
          </div>
        </div>

        {/* ── live meters ───────────────────────────────────────────────── */}
        <div className="ccard">
          <div className="ccard__head">
            <div className="ccard__title">Usage this period</div>
            <div className="ccard__sub">
              Counted from the masters, not a stored number. Capacity meters bill on the month's <b>peak</b>,
              so scaling down late in the month does not rewrite a bill already incurred.
            </div>
          </div>
          <div className="meters">
            {d.usage.map((u) => <Meter key={u.key} u={u} />)}
          </div>
        </div>
      </div>

      {/* ── plan comparison ─────────────────────────────────────────────── */}
      {showPlans && (
        <div className="ccard">
          <div className="ccard__head">
            <div className="ccard__title">Plans above yours</div>
            <div className="ccard__sub">What each would add. Changing tier is done by your Zenia account manager.</div>
          </div>
          {d.upgrades.length === 0 ? (
            <div className="empty">You are on the highest available plan.</div>
          ) : (
            <div className="plangrid">
              {d.upgrades.map((p) => (
                <div key={p.key} className="plancard" style={{ borderTopColor: p.color }}>
                  <div className="plancard__name">{p.name}</div>
                  <div className="plancard__price">
                    {p.billing_mode === "per_trip_pack"
                      ? <>₹{p.price_per_trip_pack}<span> / {p.trip_pack_size} trips</span></>
                      : p.billing_mode === "per_cab"
                      ? <>₹{p.price_per_cab}<span> / cab / mo</span></>
                      : <>₹{p.base_price.toLocaleString("en-IN")}<span> / mo + ₹{p.price_per_cab}/cab</span></>}
                  </div>
                  <div className="plancard__desc">{p.description}</div>
                  {p.adds_workspaces.length > 0 && (
                    <div className="plancard__adds">
                      <span className="plan-hero__lbl" style={{ color: "#64748b" }}>Adds</span>
                      {p.adds_workspaces.map((w) => <Pill key={w.key} tone="info">{w.label}</Pill>)}
                    </div>
                  )}
                  <div className="plancard__limits">
                    {p.limits?.cabs === -1 ? "Unlimited cabs" : `Up to ${p.limits?.cabs} cabs`}
                    {" · "}
                    {p.limits?.users === -1 ? "unlimited users" : `${p.limits?.users} users`}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── workspace entitlements ──────────────────────────────────────── */}
      <div className="ccard">
        <div className="ccard__head">
          <div>
            <div className="ccard__title">Workspace entitlements</div>
            <div className="ccard__sub">
              Switching one off removes it from the switcher and the API begins refusing it on the next
              request. Data is retained, so switching it back on restores exactly what was there.
            </div>
          </div>
          <div className="ccard__sub mono">{d.entitled_modules} modules entitled</div>
        </div>
        <div className="wsgrid">
          {d.wsCards.map((w) => (
            <button key={w.key} className={`wsent wsent--btn ${w.on ? "on" : "off"}`}
              disabled={busy === w.key || w.key === "enterprise_core"}
              title={w.key === "enterprise_core"
                ? "Enterprise Core holds the masters every workspace reads: it cannot be switched off"
                : w.on ? "Click to switch off" : "Click to switch on"}
              onClick={() => toggleWs(w)}>
              <div className="wsent__top">
                <b>{w.label}</b>
                <Pill tone={w.on ? "ok" : "mut"}>{busy === w.key ? "…" : w.on ? "Active" : "Off"}</Pill>
              </div>
              <div className="wsent__sub">
                {w.modules} modules{!w.in_plan && w.on ? " · added to your plan" : ""}
                {!w.on && w.in_plan ? " · included in your plan" : ""}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* ── add-ons, only when there are any ────────────────────────────── */}
      {d.addons.length > 0 && (
        <div className="ccard">
          <div className="ccard__head">
            <div className="ccard__title">Add-on modules</div>
            <div className="ccard__sub">Sold on top of the plan and billed separately</div>
          </div>
          <div className="table-wrap">
            <table className="ctable">
              <thead><tr><th>Module</th><th>Monthly</th></tr></thead>
              <tbody>
                {d.addons.map((a) => (
                  <tr key={a.module_key}><td>{a.label}</td><td className="mono">₹{a.price_monthly.toLocaleString("en-IN")}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── real invoices ───────────────────────────────────────────────── */}
      <div className="ccard">
        <div className="ccard__head">
          <div className="ccard__title">Platform invoices</div>
          <div className="ccard__sub">Zenia's invoices to you for the subscription itself: not your invoices to your own clients</div>
        </div>
        {d.invoices.length === 0 ? (
          <div className="empty">No invoice has been issued yet. The first is raised at the end of this period.</div>
        ) : (
          <div className="table-wrap">
            <table className="ctable">
              <thead><tr><th>Invoice</th><th>Period</th><th>Amount</th><th>Status</th><th>Issued</th></tr></thead>
              <tbody>
                {d.invoices.map((iv) => (
                  <tr key={iv.id}>
                    <td className="mono">{iv.invoice_no}</td>
                    <td>{iv.period}</td>
                    <td className="mono">{iv.amount}</td>
                    <td><Pill tone={iv.tone}>{iv.status}</Pill></td>
                    <td className="cmut">{iv.issued_at ? new Date(iv.issued_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {toast && <div className="ctoast">{toast}</div>}
    </div>
  );
}
