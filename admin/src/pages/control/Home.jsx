import React from "react";
import { Link } from "react-router-dom";
import { api } from "../../api.js";
import { Empty, ErrorState, Loading, Progress, Status, Avatar, useLoad } from "./ui.jsx";
import { STAGES, count, isOverdue, rupees, shortDate } from "./model.js";

/**
 * HOME: is the business healthy, and what needs a person today.
 * One request (GET /platform/home); every row links to the record it is about.
 */
export default function Home() {
  const q = useLoad(() => api("/platform/home"), []);
  if (q.error && !q.data) return <ErrorState what="the home summary" error={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading label="Loading the home summary" />;

  const d = q.data;
  const k = d.kpis || {};
  return (
    <div className="zc-stack">
      <div className="zc-kpis">
        <Kpi t="MRR" v={rupees(k.mrr)} s="monthly recurring revenue" />
        <Kpi t="ARR" v={rupees(k.arr)} s="MRR times twelve" />
        <Kpi t="Paying customers" v={count(k.paying)} s={k.conversion_pct != null ? `${Math.round(k.conversion_pct)}% lead to customer` : ""} />
        <Kpi t="Active trials" v={count(k.trials_active)} s={`${count(k.trials_ending_7d)} ending in 7 days`} />
        <Kpi t="Pipeline value" v={rupees(k.pipeline_value)} s="per month, open leads" />
        <Kpi t="Won this month" v={count(k.won_this_month)} s={`${rupees(k.won_mrr_this_month)} new MRR, ${count(k.leads_this_month)} new leads`} />
      </div>

      <div className="zc-grid-side">
        <section className="zc-card" aria-labelledby="zc-funnel-h">
          <div className="zc-card__head">
            <div>
              <h2 id="zc-funnel-h">Pipeline by stage</h2>
              <p>Leads sitting in each stage now, with the share that reached the next stage</p>
            </div>
            <div className="zc-card__right"><Link className="zc-btn zc-btn--sm" to="/zenia/sales">Open pipeline</Link></div>
          </div>
          <Funnel rows={d.funnel || []} />
        </section>

        <section className="zc-card" aria-labelledby="zc-fu-h">
          <div className="zc-card__head">
            <div><h2 id="zc-fu-h">Follow-ups due today</h2><p>Next actions due today or already late</p></div>
          </div>
          <RowList items={d.follow_ups_due} empty="No follow-ups due. Nice." render={(r) => (
            <Link className="zc-list__item" to={`/zenia/sales/${r.lead_id}`}>
              <Avatar who={r.owner} />
              <div className="zc-list__main"><b>{r.company}</b><small>{r.next_action || "Follow up"}</small></div>
              <span className={`zc-list__end ${isOverdue(r.next_action_at) ? "zc-due zc-due--late" : "zc-due"}`}>
                {isOverdue(r.next_action_at) ? "Overdue, " : ""}{shortDate(r.next_action_at)}
              </span>
            </Link>
          )} />
        </section>
      </div>

      <div className="zc-grid2">
        <section className="zc-card" aria-labelledby="zc-tr-h">
          <div className="zc-card__head"><div><h2 id="zc-tr-h">Trials to act on</h2><p>Ending in the next 7 days or already ended: convert, extend or close</p></div></div>
          <RowList items={d.trials_ending} empty="No trials end in the next 7 days." render={(r) => (
            <Link className="zc-list__item" to={`/zenia/customers/${r.tenant_id}`}>
              <div className="zc-list__main"><b>{r.name}</b><small>Ends {shortDate(r.trial_ends_at)}</small></div>
              <span className="zc-list__end">
                <Status tone={r.days_left <= 2 ? "bad" : "warn"}>{r.days_left < 0 ? `Ended ${-r.days_left} day${r.days_left === -1 ? "" : "s"} ago` : r.days_left === 0 ? "Ends today" : `${r.days_left} day${r.days_left === 1 ? "" : "s"} left`}</Status>
              </span>
            </Link>
          )} />
        </section>

        <section className="zc-card" aria-labelledby="zc-ob-h">
          <div className="zc-card__head"><div><h2 id="zc-ob-h">Onboarding stuck</h2><p>Accounts that have stopped moving through setup</p></div></div>
          <RowList items={d.onboarding_stuck} empty="Every onboarding is moving." render={(r) => (
            <Link className="zc-list__item" to={`/zenia/customers/${r.tenant_id}/onboarding`}>
              <div className="zc-list__main"><b>{r.name}</b><small>Started {count(r.days_since_start)} days ago</small></div>
              <span className="zc-list__end zc-minibar"><Progress value={r.progress} label={`${r.name} onboarding`} /><span className="zc-num">{Math.round(r.progress || 0)}%</span></span>
            </Link>
          )} />
        </section>

        <section className="zc-card" aria-labelledby="zc-un-h">
          <div className="zc-card__head">
            <div><h2 id="zc-un-h">Unpaid invoices</h2><p>Issued and not yet marked paid</p></div>
            <div className="zc-card__right"><Link className="zc-btn zc-btn--sm" to="/zenia/billing">Open billing</Link></div>
          </div>
          <RowList items={d.unpaid_invoices} empty="Every invoice is paid." render={(r) => (
            <Link className="zc-list__item" to="/zenia/billing?view=unpaid">
              <div className="zc-list__main"><b>{r.tenant}</b><small className="zc-mono">{r.number}</small></div>
              <span className="zc-list__end">
                <span className="zc-num zc-strong">{rupees(r.total)}</span>
                <br />
                {r.days_overdue > 0 ? <span className="zc-due zc-due--late">{r.days_overdue} days overdue</span> : <span className="zc-mut zc-small">Not due yet</span>}
              </span>
            </Link>
          )} />
        </section>
      </div>
    </div>
  );
}

function Kpi({ t, v, s }) {
  return (
    <div className="zc-card zc-kpi">
      <div className="zc-kpi__t">{t}</div>
      <div className="zc-kpi__v">{v}</div>
      {s && <div className="zc-kpi__s">{s}</div>}
    </div>
  );
}

function RowList({ items, empty, render }) {
  if (!items || items.length === 0) return <Empty compact>{empty}</Empty>;
  return <ul className="zc-list">{items.map((r, i) => <li key={r.id || r.lead_id || r.tenant_id || i}>{render(r)}</li>)}</ul>;
}

/** Stage bars in pipeline order, with stage-to-stage conversion between open stages. */
function Funnel({ rows }) {
  const byKey = Object.fromEntries(rows.map((r) => [r.stage, r]));
  const ordered = STAGES.map((s) => ({ stage: s.key, label: byKey[s.key]?.label || s.label, count: Number(byKey[s.key]?.count) || 0 }));
  const max = Math.max(1, ...ordered.map((r) => r.count));
  if (ordered.every((r) => r.count === 0)) {
    return <Empty compact title="No leads yet">Add the first lead in Sales and the funnel fills in here.</Empty>;
  }
  return (
    <div className="zc-funnel">
      {ordered.map((r, i) => {
        const next = ordered[i + 1];
        const showConv = next && r.stage !== "won" && next.stage !== "lost";
        const conv = r.count > 0 && next ? Math.round((next.count / r.count) * 100) : null;
        return (
          <React.Fragment key={r.stage}>
            <Link to={`/zenia/sales?view=list&stage=${r.stage}`} className={`zc-funnel__row${r.stage === "lost" ? " zc-funnel__row--lost" : ""}`}
              aria-label={`${r.label}: ${r.count} leads`}>
              <span className="zc-funnel__label">{r.label}</span>
              <span className="zc-funnel__track"><span style={{ width: `${(r.count / max) * 100}%` }} /></span>
              <span className="zc-funnel__n">{count(r.count)}</span>
            </Link>
            {showConv && <div className="zc-funnel__conv">{conv == null ? "No leads to convert" : `${conv}% to ${next.label}`}</div>}
          </React.Fragment>
        );
      })}
    </div>
  );
}
