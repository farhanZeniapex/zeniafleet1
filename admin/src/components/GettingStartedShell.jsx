import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api.js";
import Icon from "../icons.jsx";
import { WORKSPACES } from "../workspaces.js";
import {
  ONBOARDING_CHANGED, WALKTHROUGH_OPEN, refreshOnboarding, useOnboarding, onboardingChanged,
  tourSeenHere, markTourSeenHere,
} from "../lib/onboarding.js";
import "./GettingStartedShell.css";

/**
 * The two pieces of Getting started that live in the console shell:
 *
 *   <GettingStartedNavItem />   one menu item at the top of the sidebar, with a
 *                               "6/11" count. Shown to the company's admins
 *                               only while setup is open: it goes away by
 *                               itself once every required step is done, or
 *                               when an admin hides it. The page itself stays
 *                               reachable from the account menu (Setup guide).
 *   <WelcomeWalkthrough ctx />  a five-step welcome tour in a centred dialog.
 *                               Opens once for an admin of a new company whose
 *                               setup is open; anyone can replay it from the
 *                               Getting started page.
 *
 * Both read the shared status in lib/onboarding.js; the API decides who sees
 * what (GET /settings/onboarding: show_menu, show_walkthrough).
 */
export function GettingStartedNavItem() {
  const { data: s } = useOnboarding();
  const { pathname } = useLocation();
  useEffect(() => {
    refreshOnboarding({ force: true });
    const on = () => refreshOnboarding({ force: true });
    window.addEventListener(ONBOARDING_CHANGED, on);
    return () => window.removeEventListener(ONBOARDING_CHANGED, on);
  }, []);
  const open = !!s?.show_menu;
  // While setup is open, a step finished on another screen shows here within 30 s.
  useEffect(() => { if (open) refreshOnboarding(); }, [pathname, open]);
  if (!open) return null;
  return (
    <NavLink to="/getting-started" className="side__link gs-navlink" title={`Getting started: ${s.done} of ${s.total} done`}>
      <span className="side__link-icon"><Icon name="checkCircle" size={17} /></span>
      <span className="lbl">Getting started</span>
      <span className="gs-navcount" aria-label={`${s.done} of ${s.total} done`}>{s.done}/{s.total}</span>
    </NavLink>
  );
}

export function WelcomeWalkthrough({ ctx }) {
  const { data: s } = useOnboarding();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const tenantId = ctx?.tenant?.id;
  const userId = ctx?.user?.id;

  // First run: once per user, for an admin of a new company with setup open.
  useEffect(() => {
    if (!s?.show_walkthrough || !tenantId || !userId) return;
    if (pathname.endsWith("/tv") || tourSeenHere(tenantId, userId)) return;
    setStep(0);
    setOpen(true);
  }, [s?.show_walkthrough, tenantId, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Replay on request (Getting started > Replay the walkthrough).
  useEffect(() => {
    const on = () => { setStep(0); setOpen(true); };
    window.addEventListener(WALKTHROUGH_OPEN, on);
    return () => window.removeEventListener(WALKTHROUGH_OPEN, on);
  }, []);

  if (!open) return null;

  // Closing in any way counts as seen, so the tour never opens by itself again.
  const close = (to) => {
    setOpen(false);
    markTourSeenHere(tenantId, userId);
    if (s?.can_manage && !s.walkthrough_seen) {
      api("/settings/onboarding/walkthrough", { method: "POST" }).then(onboardingChanged).catch(() => {});
    }
    if (to) navigate(to);
  };
  return createPortal(<Tour s={s} step={step} setStep={setStep} onClose={close} />, document.body);
}

function Fact({ label, value, ok = !!value }) {
  return (
    <li>
      <i className={`gs-dot ${ok ? "ok" : "warn"}`} aria-hidden="true" />
      <span>{label}</span>
      <b>{value || (ok ? "On file" : "Missing")}</b>
    </li>
  );
}

function tourSteps(s) {
  const name = s?.company?.name || "your company";
  const ws = (s?.workspaces || []).filter((k) => WORKSPACES[k]);
  const links = s?.links || {};
  const c = s?.company || {};
  const details = "legal_name" in c; // the company's details come to admins only
  return [
    {
      icon: "sparkles",
      title: `Welcome, ${name}`,
      body: (
        <>
          <p>This console runs your transport business in one place: bookings, drivers and vehicles, trips, bills and payments.</p>
          <p>Here is a one minute tour of where things live. You can replay it any time from Getting started.</p>
        </>
      ),
    },
    {
      icon: "layout",
      title: "Your workspaces",
      body: (
        <>
          <p>
            {ws.length ? `${name} has ${ws.length} workspace${ws.length === 1 ? "" : "s"} switched on. ` : ""}
            Each workspace has its own menu. Switch between them at the bottom of the left menu.
          </p>
          {ws.length > 0 && (
            <ul className="gs-tour__ws">
              {ws.map((k) => (
                <li key={k}>
                  <span className="gs-tour__wsic"><Icon name={WORKSPACES[k].icon} size={15} /></span>
                  <span><b>{WORKSPACES[k].label}</b><small>{WORKSPACES[k].sub}</small></span>
                </li>
              ))}
            </ul>
          )}
        </>
      ),
    },
    {
      icon: "building",
      title: "Your company details",
      body: (
        <>
          <p>Your legal name, registered address, GSTIN and bank account print on every invoice and bill. Check them before you raise the first one.</p>
          {details && (
            <ul className="gs-tour__facts">
              <Fact label="Legal name" value={c.legal_name} />
              <Fact label="Registered address" ok={!!c.address} />
              <Fact label="GSTIN" value={c.gstin} />
              <Fact label="Bank account" ok={!!c.bank} />
            </ul>
          )}
        </>
      ),
      actions: links.company ? [{ label: "Open company details", to: links.company, icon: "building" }] : [],
    },
    {
      icon: "car",
      title: "Add your first vehicle and driver",
      body: (
        <>
          <p>Bookings, duty slips and bills all draw from your vehicle and driver lists, so start there.</p>
          <p>Add the insurance, permit and licence expiry dates, and the console warns you before they lapse.</p>
        </>
      ),
      actions: [
        links.vehicle && { label: "Add a vehicle", to: links.vehicle, icon: "car" },
        links.driver && { label: "Add a driver", to: links.driver, icon: "person" },
      ].filter(Boolean),
    },
    {
      icon: "userPlus",
      title: "Invite your team",
      body: (
        <>
          <p>Give each person their own sign-in and a role, so dispatch and accounts each see only the screens they need.</p>
          <p>Hand each new password over yourself, on a call or in person. Getting started then shows what is left to set up.</p>
        </>
      ),
      actions: links.team ? [{ label: "Invite people", to: links.team, icon: "userPlus" }] : [],
    },
  ];
}

function Tour({ s, step, setStep, onClose }) {
  const steps = tourSteps(s);
  const last = steps.length - 1;
  const at = Math.min(step, last);
  const cur = steps[at];
  const boxRef = useRef(null);
  const titleRef = useRef(null);
  const returnTo = useRef(typeof document !== "undefined" ? document.activeElement : null);

  // Hold the page still behind the dialog; give focus back when it closes.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const back = returnTo.current;
    return () => {
      document.body.style.overflow = prev;
      try { if (back && document.contains(back)) back.focus(); } catch { /* element gone */ }
    };
  }, []);
  // Each step moves focus to its title, so a screen reader reads the new step.
  useEffect(() => { titleRef.current?.focus(); }, [at]);

  const onKeyDown = (e) => {
    if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
    if (e.key !== "Tab") return;
    const f = boxRef.current?.querySelectorAll("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])");
    if (!f || !f.length) return;
    const first = f[0];
    const end = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === titleRef.current)) { e.preventDefault(); end.focus(); }
    else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first.focus(); }
  };

  return (
    <div className="gs-tour-wrap" onKeyDown={onKeyDown}>
      <div className="gs-tour" ref={boxRef} role="dialog" aria-modal="true" aria-labelledby="gs-tour-title" aria-describedby="gs-tour-body">
        <div className="gs-tour__top">
          <span className="gs-tour__count">Step {at + 1} of {steps.length}</span>
          <button type="button" className="gs-tour__skip" onClick={() => onClose()}>Skip tour</button>
        </div>
        <div className="gs-tour__panel" key={at}>
          <span className="gs-tour__ic" aria-hidden="true"><Icon name={cur.icon} size={20} /></span>
          <h2 id="gs-tour-title" ref={titleRef} tabIndex={-1}>{cur.title}</h2>
          <div id="gs-tour-body" className="gs-tour__body">{cur.body}</div>
          {cur.actions?.length > 0 && (
            <div className="gs-tour__actions">
              {cur.actions.map((a) => (
                <button key={a.to + a.label} type="button" className="btn small" onClick={() => onClose(a.to)}>
                  <Icon name={a.icon} size={14} />{a.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="gs-tour__foot">
          <div className="gs-tour__dots" aria-hidden="true">
            {steps.map((_, k) => <i key={k} className={k === at ? "on" : ""} />)}
          </div>
          <div className="gs-tour__nav">
            {at > 0 && <button type="button" className="btn plain" onClick={() => setStep(at - 1)}>Back</button>}
            {at < last
              ? <button type="button" className="btn primary" onClick={() => setStep(at + 1)}>Next</button>
              : <button type="button" className="btn primary" onClick={() => onClose("/getting-started")}>Open Getting started</button>}
          </div>
        </div>
      </div>
    </div>
  );
}
