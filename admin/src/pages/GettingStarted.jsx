import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../api.js";
import Icon from "../icons.jsx";
import { WORKSPACES } from "../workspaces.js";
import { toast } from "../components/toast.jsx";
import { refreshOnboarding, useOnboarding, onboardingChanged, openWalkthrough } from "../lib/onboarding.js";
import { HOW as FLEET_HOW } from "./FleetOnboarding.jsx";
import { HOW as CORPORATE_HOW } from "./corporate/CorporateOnboarding.jsx";
import { HOW as GOV_HOW } from "./gov/GovOnboarding.jsx";
import "./GettingStarted.css";

/**
 * GETTING STARTED: one setup checklist for the whole console.
 *
 * It replaces the "Onboarding & Setup" item each workspace used to carry. The
 * steps come from GET /settings/onboarding, which runs each switched-on
 * workspace's own onboarding check, so a step reads the same here as on the
 * old workspace page (still reachable by URL). Company details and GSTIN,
 * which every workspace repeated, show once under "Your company".
 *
 * Admins see the checklist and can hide the guide from the menu; everyone can
 * read how each workspace works and replay the welcome tour. Once setup is
 * finished the menu item goes away and this page stays under Setup guide in
 * the account menu. /getting-started?tour=1 opens the tour straight away.
 */
const HOW = { fleet_ops: FLEET_HOW, corporate: CORPORATE_HOW, gov_contracts: GOV_HOW };
const GROUP_ICON = { company: "building" };
const fmtDate = (v) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

export default function GettingStarted() {
  const navigate = useNavigate();
  const location = useLocation();
  const { data: s, error } = useOnboarding();
  const [loaded, setLoaded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  // the page itself always counts again: the API's short cache is for the sidebar item
  useEffect(() => { refreshOnboarding({ force: true, fresh: true }).finally(() => setLoaded(true)); }, []);
  useEffect(() => {
    if (new URLSearchParams(location.search).get("tour") === "1") openWalkthrough();
  }, [location.search]);

  const write = async (path, ok) => {
    setBusy(true);
    try {
      await api(path, { method: "POST" });
      ok();
      onboardingChanged();
      await refreshOnboarding({ force: true, fresh: true });
    } catch (e) {
      toast.bad("Could not save", e.message);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };
  const hide = () => write("/settings/onboarding/dismiss", () => toast.ok("Getting started is hidden", "Open it again any time from your account menu > Setup guide."));
  const restore = () => write("/settings/onboarding/restore", () => toast.ok("Getting started is back in the menu"));

  const head = (
    <div className="page-head">
      <div>
        <h1>Getting started</h1>
        <div className="sub">
          {s?.company?.name ? `Set ${s.company.name} up once. ` : ""}Each step ticks itself from your real data, so there is nothing to mark by hand.
        </div>
      </div>
      <div className="page-head__actions">
        <button type="button" className="btn plain small" onClick={openWalkthrough}><Icon name="sparkles" size={14} />Replay the walkthrough</button>
        {s?.can_manage && !s.dismissed && !s.complete && (
          <button type="button" className="btn plain small" onClick={() => setConfirming(true)}>Hide getting started</button>
        )}
      </div>
    </div>
  );

  if (!s) {
    return (
      <>
        {head}
        {!loaded && <div className="loading-row"><span className="spinner" />Checking your setup…</div>}
        {loaded && <div className="error-note">{error || "Could not read your setup just now. Refresh the page to try again."}</div>}
      </>
    );
  }

  const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
  const left = s.required_total - s.required_done;
  const groups = s.groups || [];
  // The one accented button: the first required step still open.
  const next = groups.flatMap((g) => g.steps).find((x) => x.required && !x.done && x.link);
  const unavailable = (s.unavailable || []).map((k) => WORKSPACES[k]?.label || k);

  return (
    <div className="gs">
      {head}

      <div className="card gs-progress" aria-live="polite">
        <div className="gs-progress__row">
          <div>
            <div className="gs-progress__big">{s.done} of {s.total} done</div>
            <div className="gs-progress__sub">
              {s.complete
                ? (s.done < s.total
                  ? "Setup is complete. What is left are first-use steps you reach as you work."
                  : "Setup is complete. Everything here is done.")
                : `${left} required step${left === 1 ? "" : "s"} left. Optional steps are marked.`}
            </div>
          </div>
          <span className="gs-progress__pct">{pct}%</span>
        </div>
        <div className="gs-bar" role="progressbar" aria-valuemin={0} aria-valuemax={s.total} aria-valuenow={s.done} aria-label="Setup progress">
          <span style={{ width: `${pct}%` }} />
        </div>
      </div>

      {s.dismissed && !s.complete && (
        <div className="callout gs-note">
          <Icon name="info" size={16} />
          <div>
            Hidden from the menu{s.dismissed_by ? ` by ${s.dismissed_by}` : ""}{s.dismissed_at ? ` on ${fmtDate(s.dismissed_at)}` : ""}. The checklist stays here under Setup guide in your account menu.
            {s.can_manage && <> <button type="button" className="btn link small" disabled={busy} onClick={restore}>Show it in the menu again</button></>}
          </div>
        </div>
      )}
      {!s.can_manage && (
        <div className="callout gs-note">
          <Icon name="info" size={16} />
          <div>Your company's admin works through the setup steps. Below is how each of your workspaces works.</div>
        </div>
      )}
      {unavailable.length > 0 && (
        <div className="callout gs-note">
          <Icon name="alertCircle" size={16} />
          <div>We could not check {unavailable.join(" and ")} just now, so setup cannot show as complete. Refresh the page to try again.</div>
        </div>
      )}

      {groups.map((g) => (
        <section key={g.key} className="card card--flush gs-group" aria-labelledby={`gs-${g.key}`}>
          <header className="gs-group__head">
            <span className="gs-group__ic" aria-hidden="true"><Icon name={GROUP_ICON[g.key] || WORKSPACES[g.key]?.icon || "layout"} size={16} /></span>
            <div className="gs-group__title">
              <h2 id={`gs-${g.key}`}>{g.label}</h2>
              <small>{g.done} of {g.total} done</small>
            </div>
          </header>
          <ol className="gs-steps">
            {g.steps.map((x) => (
              <li key={x.key} className={`gs-step ${x.done ? "is-done" : ""}`}>
                <span className="gs-step__mark" aria-hidden="true">{x.done && <Icon name="checkSmall" size={14} />}</span>
                <div className="gs-step__text">
                  <div className="gs-step__label">
                    {x.label}
                    <span className="gs-sr">{x.done ? ", done" : ", not done"}</span>
                    {!x.required && <span className="gs-tag">Optional</span>}
                  </div>
                  {x.detail && <div className="gs-step__why">{x.detail}</div>}
                </div>
                {x.link
                  ? (
                    <button
                      type="button"
                      className={`btn small ${x === next ? "primary" : x.done ? "plain" : ""}`}
                      onClick={() => navigate(x.link)}
                      aria-label={`${x.done ? "Review" : "Do it"}: ${x.label}`}
                    >
                      {x.done ? "Review" : "Do it"}
                    </button>
                  )
                  : !x.done && <span className="gs-step__note">ZeniaFleets does this</span>}
              </li>
            ))}
          </ol>
          {HOW[g.key] && <HowItWorks label={g.label} how={HOW[g.key]} />}
        </section>
      ))}

      {!s.can_manage && (s.workspaces || []).filter((k) => HOW[k]).map((k) => (
        <section key={k} className="card card--flush gs-group">
          <header className="gs-group__head">
            <span className="gs-group__ic" aria-hidden="true"><Icon name={WORKSPACES[k]?.icon || "layout"} size={16} /></span>
            <div className="gs-group__title"><h2>{WORKSPACES[k]?.label || k}</h2></div>
          </header>
          <HowItWorks label={WORKSPACES[k]?.label || k} how={HOW[k]} />
        </section>
      ))}

      {confirming && <ConfirmHide name={s.company?.name} left={left} busy={busy} onCancel={() => setConfirming(false)} onConfirm={hide} />}
    </div>
  );
}

/** The workspace's reference notes, folded away until someone wants to learn. */
function HowItWorks({ label, how }) {
  return (
    <details className="gs-how">
      <summary><Icon name="book" size={14} />How {label} works<Icon name="chevronDown" size={14} className="gs-how__chev" /></summary>
      <div className="gs-how__grid">
        {how.map((h) => (
          <div key={h.title} className="gs-how__card">
            <b>{h.title}</b>
            {h.body.map((p, i) => (typeof p === "string"
              ? <p key={i}>{p}</p>
              : <ul key={i}>{p.map((li, j) => <li key={j}>{li}</li>)}</ul>))}
          </div>
        ))}
      </div>
    </details>
  );
}

function ConfirmHide({ name, left, busy, onCancel, onConfirm }) {
  const cancelRef = useRef(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    cancelRef.current?.focus();
    const esc = (e) => { if (e.key === "Escape") cancel.current(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  return createPortal(
    <div className="gmodal-wrap" onClick={onCancel}>
      <div className="gmodal gs-confirm" role="alertdialog" aria-modal="true" aria-labelledby="gs-confirm-title" aria-describedby="gs-confirm-body" onClick={(e) => e.stopPropagation()}>
        <h2 id="gs-confirm-title">Hide Getting started?</h2>
        <div id="gs-confirm-body" className="gmodal__sub">
          The menu item goes away for every admin at {name || "your company"}
          {left > 0 ? `, with ${left} required step${left === 1 ? "" : "s"} still open` : ""}. Nothing is deleted:
          the checklist stays under Setup guide in your account menu, and you can put it back in the menu from there.
        </div>
        <div className="gmodal__foot">
          <button ref={cancelRef} type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn primary" disabled={busy} onClick={onConfirm}>{busy ? "Hiding…" : "Hide it"}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
