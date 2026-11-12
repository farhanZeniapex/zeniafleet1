// Session store for the USER app.
//
// Abstracted behind load/save/clear so the Flutter port swaps localStorage for
// flutter_secure_storage without touching call sites.
//
// Shape:
//   {
//     phone: "9876500123",
//     roles: [ { role, aud, label, token, name, source, meta } ],  // user-app grants only
//     activeRole: "rider" | null                                    // which one is open
//   }
const KEY = "zf_user_session";

export function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
}
export function save(s) { localStorage.setItem(KEY, JSON.stringify(s)); }
export function clear() { localStorage.removeItem(KEY); }

/**
 * Flatten the verify-otp response into the list of role-grants the USER app can
 * open. A vendor/driver-only number yields an empty list here (that person
 * belongs to the partner app); we keep whether any partner profile existed so
 * the login screen can point them at the right app instead of a dead end.
 */
export function toRoles(verifyResponse) {
  const userProfiles = (verifyResponse.apps && verifyResponse.apps.user) || [];
  const roles = [];
  for (const p of userProfiles) {
    for (const g of p.grants) {
      roles.push({ role: g.role, aud: g.aud, label: g.label, token: g.token, name: p.name, source: p.source, meta: p.meta || {} });
    }
  }
  const hasPartner = !!(verifyResponse.apps && verifyResponse.apps.partner && verifyResponse.apps.partner.length);
  return { roles, hasPartner };
}
