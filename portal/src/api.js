// One fetch wrapper. The token lives under its own key so a fleet-console
// session in the same browser can never bleed into the client portal.
const KEY = "zenia_client_token";

export const getToken = () => localStorage.getItem(KEY) || "";
export const setToken = (t) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));

export async function api(path, { method = "GET", body } = {}) {
  const res = await fetch("/client/v1" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith("/auth")) {
    setToken(null);
    window.location.href = "/";
    throw new Error("Signed out");
  }
  if (!res.ok || j.ok === false) throw new Error(j.message || `Request failed (${res.status})`);
  return j;
}

/** PDFs need the bearer header: a plain <a href> would 401. */
export async function openPdf(path) {
  const w = window.open("", "_blank"); // open BEFORE the await or popup blockers eat it
  try {
    const res = await fetch("/client/v1" + path, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error("Could not load the PDF");
    const blob = await res.blob();
    w.location = URL.createObjectURL(blob);
  } catch (e) {
    w.close();
    throw e;
  }
}

export const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
export const dt = (v, time = false) => {
  if (!v) return "-";
  const d = new Date(v);
  if (isNaN(d)) return String(v);
  const day = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return time ? `${day} · ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : day;
};
