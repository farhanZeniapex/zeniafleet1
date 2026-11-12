// USER app data layer.
//
// Deliberately shaped like the ETMS Flutter `api.dart`: one low-level `http`
// call, a `requestOtp`/`verifyOtp` pair against the unified door, and one typed
// fetcher per role home. When this app is re-skinned in Flutter, this file maps
// one-to-one to a Dart Api class, so nothing here relies on React.
//
// Base URL: same-origin by default (the app is served next to the API and nginx
// proxies each door). Override with VITE_API_BASE for a cross-origin dev run.
const BASE = import.meta.env.VITE_API_BASE || "";

async function http(path, { method = "GET", body, token } = {}) {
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
  } catch (_) {
    throw new ApiError("Cannot reach the server. Check your connection.", 0);
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.ok === false) {
    throw new ApiError(j.message || `Request failed (${res.status})`, res.status, j.code);
  }
  return j;
}

export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

// ---- unified login (the resolver door) ----------------------------------
export const requestOtp = (phone) => http("/auth/v1/request-otp", { method: "POST", body: { phone } });
export const verifyOtp = (phone, otp) => http("/auth/v1/verify-otp", { method: "POST", body: { phone, otp } });

// ---- per-role home data (token comes from the chosen grant) --------------
export const riderDashboard = (t) => http("/rider/v1/dashboard", { token: t });
export const empMe = (t) => http("/emp/v1/me", { token: t });
export const empRoster = (t, from, to) => http(`/emp/v1/roster?from=${from}&to=${to}`, { token: t });
export const empActiveTrip = (t) => http("/emp/v1/trips/active", { token: t });
export const empTrack = (t, tripId) => http(`/emp/v1/trips/${tripId}/track`, { token: t });
export const empBoardingOtp = (t, tripId) => http(`/emp/v1/trips/${tripId}/otp`, { token: t }).catch(() => null);
export const empSos = (t, tripId, lat, lng) => http("/emp/v1/sos", { method: "POST", token: t, body: { trip_id: tripId ?? null, lat: lat ?? null, lng: lng ?? null } });
export const custMe = (t) => http("/cust/v1/me", { token: t });
export const clientDashboard = (t) => http("/client/v1/dashboard", { token: t });

// ---- public per-tenant branding (white-label; falls back to defaults) ----
export async function branding() {
  try { const j = await http("/branding"); return j.branding || null; } catch { return null; }
}
