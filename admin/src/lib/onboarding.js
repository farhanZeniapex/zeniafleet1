import React from "react";
import { api } from "../api.js";

/**
 * Getting started status, shared by the sidebar item, the welcome tour and the
 * Getting started page, so the three never disagree: one GET
 * /settings/onboarding, read again when something changes.
 *
 *   ONBOARDING_CHANGED  fire after a write (hide, show again, tour seen); every
 *                       reader refreshes
 *   WALKTHROUGH_OPEN    fire to replay the welcome tour
 */
export const ONBOARDING_CHANGED = "zenia:onboarding-changed";
export const WALKTHROUGH_OPEN = "zenia:walkthrough-open";

let state = { data: null, error: "" };
let fetchedAt = 0;
let inflight = null;
const subs = new Set();

function publish(next) {
  state = next;
  subs.forEach((fn) => fn(state));
}

/**
 * Read the status. Without `force`, an answer younger than `maxAgeMs` is reused,
 * so navigating around the console does not hit the API on every click.
 * `fresh` asks the API to count again instead of answering from its own short
 * cache (it caches a complete or hidden company for ten minutes); the Getting
 * started page uses it, the sidebar item does not.
 * A failed read keeps the last good answer: it never shows or hides anything.
 */
let inflightFresh = false;
export function refreshOnboarding({ force = false, fresh = false, maxAgeMs = 30000 } = {}) {
  if (!force && !fresh && state.data && Date.now() - fetchedAt < maxAgeMs) return Promise.resolve(state.data);
  if (inflight && (!fresh || inflightFresh)) return inflight;
  inflightFresh = fresh;
  const req = api(fresh ? "/settings/onboarding?fresh=1" : "/settings/onboarding")
    .then((data) => { fetchedAt = Date.now(); publish({ data, error: "" }); return data; })
    .catch((e) => { publish({ data: state.data, error: e.message }); return state.data; })
    .finally(() => { if (inflight === req) { inflight = null; inflightFresh = false; } });
  inflight = req;
  return req;
}

/** { data, error } for the current company; re-renders on every refresh. */
export function useOnboarding() {
  const [s, setS] = React.useState(state);
  React.useEffect(() => {
    subs.add(setS);
    setS(state);
    return () => { subs.delete(setS); };
  }, []);
  return s;
}

export const onboardingChanged = () => window.dispatchEvent(new Event(ONBOARDING_CHANGED));
export const openWalkthrough = () => window.dispatchEvent(new Event(WALKTHROUGH_OPEN));

/* The welcome tour is remembered per user twice: here in the browser, and on
   the company (tenant_settings.extra.onboarding.walkthrough_seen_by). Either
   one is enough to keep it from opening again. */
const tourKey = (tenantId, userId) => `zf_tour_seen:${tenantId || 0}:${userId || 0}`;
export function tourSeenHere(tenantId, userId) {
  try { return localStorage.getItem(tourKey(tenantId, userId)) === "1"; } catch { return false; }
}
export function markTourSeenHere(tenantId, userId) {
  try { localStorage.setItem(tourKey(tenantId, userId), "1"); } catch { /* private mode: the company record still remembers */ }
}
