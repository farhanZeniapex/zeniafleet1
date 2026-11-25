const BASE = "/admin/v1";

/**
 * TWO SESSIONS, SIDE BY SIDE.
 *
 * Zenia staff and a tenant operator are different people with different doors.
 * If they shared one storage key, a Zenia engineer signing in to reproduce a
 * customer's bug would silently sign that customer's own session out: and,
 * worse, whichever token happened to be last written would be the one attached
 * to every request.
 *
 * So the realm is chosen from the REQUEST PATH, not from the browser URL:
 * anything under /platform carries the platform token, everything else carries
 * the tenant one. Deterministic, and it cannot be confused by a stale tab.
 */
const REALMS = {
  tenant: { token: "fleet_ops_token", user: "fleet_ops_user", login: "/login" },
  platform: { token: "zenia_platform_token", user: "zenia_platform_user", login: "/zenia/login" },
};

const realmFor = (path) => (String(path || "").startsWith("/platform") ? "platform" : "tenant");

export function getToken(realm = "tenant") {
  try {
    if (typeof window !== "undefined" && window.location?.search) {
      const q = new URLSearchParams(window.location.search);
      const urlToken = q.get("token") || q.get("auth_token");
      if (urlToken) {
        localStorage.setItem(REALMS[realm].token, urlToken);
        return urlToken;
      }
    }
  } catch (_) {}
  return localStorage.getItem(REALMS[realm].token) || "";
}
export function setSession(token, user, realm = "tenant") {
  localStorage.setItem(REALMS[realm].token, token);
  localStorage.setItem(REALMS[realm].user, JSON.stringify(user));
}
export function clearSession(realm = "tenant") {
  localStorage.removeItem(REALMS[realm].token);
  localStorage.removeItem(REALMS[realm].user);
}
export function currentUser(realm = "tenant") {
  try {
    return JSON.parse(localStorage.getItem(REALMS[realm].user)) || null;
  } catch {
    return null;
  }
}

/**
 * Read-cache generation.
 *
 * Every screen's data is cached so re-opening a workspace paints from memory
 * instead of staring at "Loading…" for a round trip. The risk that buys is
 * stale money on screen, so the rule is blunt and automatic: ANY write bumps
 * this counter, and every cached read taken before the bump is discarded.
 * No screen has to remember to invalidate anything.
 */
let cacheEpoch = 0;
export const readEpoch = () => cacheEpoch;
export const bumpEpoch = () => { cacheEpoch += 1; };

/** Fired around every request so the shell can show a progress bar. */
const inflight = { n: 0 };
function mark(delta) {
  inflight.n = Math.max(0, inflight.n + delta);
  window.dispatchEvent(new CustomEvent("zenia:inflight", { detail: inflight.n }));
}

export async function api(path, { method = "GET", body } = {}) {
  const realm = realmFor(path);
  const token = getToken(realm);
  mark(1);
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } finally {
    mark(-1);
  }
  // A write can change anything the console is showing: a settlement moves the
  // dashboard's revenue, an assignment moves the bookings list. Cheaper and far
  // safer to drop every cached read than to reason about which ones survived.
  if (method !== "GET") bumpEpoch();
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith("/auth")) {
    // Expire only the realm that failed: a dead platform token must not sign
    // the tenant operator out of the console they are working in.
    clearSession(realm);
    window.location.href = REALMS[realm].login;
    throw new Error("Session expired");
  }
  if (!res.ok || json.ok === false) {
    throw new Error(json.message || `Request failed (${res.status})`);
  }
  return json;
}

/**
 * Multipart upload. Deliberately does NOT set Content-Type: the browser has to
 * write its own multipart boundary, and forcing application/json here is exactly
 * what silently breaks file uploads.
 */
export async function apiUpload(path, formData) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
    body: formData,
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) { clearSession(); window.location.href = "/login"; throw new Error("Session expired"); }
  if (!res.ok || json.ok === false) throw new Error(json.message || `Upload failed (${res.status})`);
  return json;
}

/**
 * Open a stored document.
 *
 * Documents in S3 get a short-lived presigned URL, so the bytes travel from S3
 * to the browser and never through the API box. On-disk documents (anything
 * uploaded before the S3 migration) have no such URL, so they are streamed
 * through /file with the bearer token and handed over as a blob.
 *
 * The tab is opened SYNCHRONOUSLY, before any await: a window.open() that
 * happens after a network round-trip has lost its user-gesture context and gets
 * swallowed by the popup blocker.
 */
export async function openDoc(id) {
  const tab = window.open("", "_blank", "noopener");
  try {
    const auth = { ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) };
    const linkRes = await fetch(`${BASE}/docs/${id}/link`, { headers: auth });
    const link = await linkRes.json().catch(() => ({}));

    if (linkRes.ok && link.url) {
      if (tab) tab.location.href = link.url; else window.location.href = link.url;
      return;
    }

    const res = await fetch(`${BASE}/docs/${id}/file`, { headers: auth });
    if (!res.ok) throw new Error(`Could not open file (${res.status})`);
    const blobUrl = URL.createObjectURL(await res.blob());
    if (tab) tab.location.href = blobUrl; else window.open(blobUrl, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  } catch (e) {
    if (tab) tab.close(); // don't strand an about:blank tab on failure
    throw e;
  }
}

/**
 * Open a PDF the API generates on the fly (trip confirmation, duty slip).
 *
 * It cannot be a plain <a href>: every admin route needs the bearer token, and
 * an anchor cannot carry a header. So the bytes are fetched and handed to the
 * tab as a blob, and the tab is opened BEFORE the await for the same
 * popup-blocker reason as openDoc().
 */
export async function openPdf(path, { download } = {}) {
  const tab = download ? null : window.open("", "_blank", "noopener");
  try {
    const res = await fetch(BASE + path, { headers: { ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) } });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.message || `Could not build the PDF (${res.status})`);
    }
    const blobUrl = URL.createObjectURL(await res.blob());
    if (download) {
      const a = document.createElement("a");
      a.href = blobUrl; a.download = download; a.click();
    } else if (tab) tab.location.href = blobUrl;
    else {
      // Popup blocked (tab === null). A second window.open here is blocked
      // just the same, and the click died silently. An anchor with `download`
      // is exempt from popup blocking: the PDF still reaches the user.
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = decodeURIComponent(path.split("/").pop() || "document.pdf");
      document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  } catch (e) {
    if (tab) tab.close();
    throw e;
  }
}

export const TRIP_TYPES = { 1: "Local", 2: "Rental", 3: "Outstation" };

// trip_bookings_offline.status: live admin semantics
export const BOOKING_STATUS = {
  1: { label: "Unassigned", tone: "warn" },
  2: { label: "Driver assigned", tone: "accent" },
  3: { label: "Completed", tone: "ok" },
  4: { label: "Cancelled", tone: "bad" },
};

// trip_bookings_offline_visitor.status: contact status, live semantics
export const CONTACT_STATUS = {
  1: { label: "Contact pending", tone: "warn" },
  2: { label: "Team reached out", tone: "ok" },
};
export const inr = (n) =>
  n == null ? "-" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });

/**
 * Timestamps are stored in UTC; this desk is in India, so ALWAYS show IST
 * (Asia/Kolkata). Slicing the raw ISO string (the old pattern) showed UTC and
 * read 5h30 early. These convert. Pass a full timestamp (created_at, quoted_at);
 * do NOT pass a DATEONLY travel date (booked_date): that's a calendar date with
 * no timezone and should be shown as-is.
 */
export const istDate = (v) => (v ? new Date(v).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "");
export const istTime = (v) =>
  (v ? new Date(v).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }) : "");
export const istDateTime = (v) => (v ? `${istDate(v)} ${istTime(v)}` : "");
