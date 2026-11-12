// Rider Portal data layer.
//
// Auth + account now run on the **Zenia Fleets rider backend** (`/rider/v1`,
// same origin — the rider vhost proxies it to :5055). That backend has working
// 2Factor SMS OTP + email/password login and reads the live booking data, so it
// is the hub. (The old customerapi.pulpitcabs.com `/portal` route was crashing:
// send_otp 500, password-login behind the auth wall.)
//
// Booking FARE quotes still call the public pulpitcabs.com website engine — that
// part was never broken.
const WEBSITE_API = import.meta.env.VITE_WEBSITE_API || "https://customerapi.pulpitcabs.com";

const KEY = "pulpit_rider_token";
const ME = "pulpit_rider_me";

export const getToken = () => localStorage.getItem(KEY) || "";
export const setToken = (t) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));
export const getCachedMe = () => { try { return JSON.parse(localStorage.getItem(ME) || "null"); } catch { return null; } };
export const setCachedMe = (r) => (r ? localStorage.setItem(ME, JSON.stringify(r)) : localStorage.removeItem(ME));

function signOut() {
  setToken(null); setCachedMe(null);
  if (window.location.pathname !== "/") window.location.href = "/";
}

/** Raw call to the Fleets rider backend. Returns the JSON body ({ ok, ...data }). */
export async function rider(path, { method = "GET", body, auth = true } = {}) {
  const res = await fetch("/rider/v1" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth && getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (res.status === 401 && auth) { signOut(); throw new Error("Signed out"); }
  if (!res.ok || j.ok === false) {
    const e = new Error(j.message || `Request failed (${res.status})`);
    e.status = res.status; e.code = j.code; throw e;
  }
  return j;
}

/* rider(name→first/last) + Fleets booking → the shape the account pages expect */
const splitName = (n) => {
  const parts = String(n || "").trim().split(/\s+/);
  return { first_name: parts[0] || "", last_name: parts.slice(1).join(" ") };
};
const toProfile = (r) => (r ? {
  id: r.id, first_name: splitName(r.name).first_name, last_name: splitName(r.name).last_name,
  email: r.email, mobile_number: r.phone, company_name: r.company_name,
  gstin: r.gstin, billing_address: r.billing_address, notif_prefs: r.notif_prefs,
  email_verified: r.email_verified, phone_verified: r.phone_verified, member_since: r.member_since,
} : null);
const todayStr = () => new Date().toISOString().slice(0, 10);
const mapBooking = (b) => {
  const selected = Number(b.status) >= 2 || !!b.driver;
  const paid = String(b.payment_status || "").toUpperCase() === "PAID";
  let bucket = "inquiry";
  if (selected) bucket = (b.booked_date && b.booked_date < todayStr()) ? "completed" : "upcoming";
  return {
    id: b.id, web_trip_unique_id: b.order_id, trip_type: b.trip_type, is_round_trip: b.is_round_trip,
    pickup_address: b.pickup_address, drop_address: b.drop_address, pickup_city: b.pickup_city, drop_city: b.drop_city,
    booked_date: b.booked_date, booked_time: b.booked_time, return_date: b.return_date,
    km: b.km, fare: b.grand_total != null ? Number(b.grand_total) : null,
    amount_paid: b.amount_paid, balance_due: b.balance_due,
    payment_status: b.payment_status, paid, bucket, driver: b.driver, invoice_available: b.invoice_available,
    created_at: b.created_at,
  };
};

/**
 * Back-compat shim: the account pages still call portal("/trips"), portal("/me")
 * etc. Route those to the Fleets rider endpoints and normalise the response.
 * Features that don't exist on the Fleets rider backend yet (credits, coupons,
 * saved-search pickups) degrade to empty rather than erroring.
 */
export async function portal(path, opts = {}) {
  const method = opts.method || "GET";
  if (path === "/me" && method === "GET") { const d = await rider("/me"); return { profile: toProfile(d.rider) }; }
  if (path === "/me" && method === "PUT") {
    const b = opts.body || {};
    const name = [b.first_name, b.last_name].filter(Boolean).join(" ").trim();
    await rider("/me", { method: "PATCH", body: { ...(name ? { name } : {}), ...(b.email != null ? { email: b.email } : {}) } });
    const d = await rider("/me"); return { profile: toProfile(d.rider) };
  }
  if (path === "/trips") {
    const d = await rider("/bookings"); const trips = (d.bookings || []).map(mapBooking);
    const tally = {
      inquiry: trips.filter((t) => t.bucket === "inquiry").length,
      upcoming: trips.filter((t) => t.bucket === "upcoming").length,
      completed: trips.filter((t) => t.bucket === "completed").length,
      total: trips.length,
    };
    return { trips, tally };
  }
  if (path === "/credits") return { balance: 0, ledger: [] };
  if (path === "/coupons") return { mine: [], offers: [] };
  if (path === "/recent_pickups") return { pickups: [] };
  if (path === "/apply_credit") return { applied: 0, grand_total_new: Number(opts.body?.grand_total) || 0, balance_after: 0 };
  const d = await rider(path, opts);
  return d.data ?? d;
}

/** The public pulpitcabs.com website endpoints (no auth) — booking fare quotes. */
export async function website(path, body = {}) {
  const res = await fetch(WEBSITE_API + "/website" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || (j.status && j.status >= 400)) {
    const e = new Error(j.message || `Request failed (${res.status})`);
    e.status = res.status; throw e;
  }
  return j;
}

/* ------------------------------------------------------------ formatting */
export const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });

export const dt = (v, time = false) => {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return String(v);
  const day = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return time ? `${day} · ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : day;
};

/** "14:30" → "2:30 PM" for booking time strings that never carry a date. */
export const hhmm = (t) => {
  if (!t) return "";
  const m = String(t).match(/^(\d{1,2}):(\d{2})/);
  if (!m) return String(t);
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
};

export const fullName = (me) =>
  (me ? [me.first_name, me.last_name].filter(Boolean).join(" ").trim() : "") || me?.mobile_number || "Rider";

/** A rider-friendly badge for a real booking bucket. */
export function bucketBadge(bucket) {
  if (bucket === "completed") return { label: "Completed", tone: "good" };
  if (bucket === "upcoming") return { label: "Booked", tone: "good" };
  return { label: "Enquiry", tone: "wait" };
}

export const TRIP_TYPES = [
  { id: 1, label: "Local", hint: "Within city" },
  { id: 3, label: "Outstation", hint: "City to city" },
  { id: 2, label: "Rental", hint: "Hourly package" },
];
