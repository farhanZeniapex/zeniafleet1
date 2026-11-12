import React from "react";
import { api } from "../../api.js";

// Full-screen control-tower board for an office TV. Auto-refreshes; dark, high-contrast.
export default function RentalTV() {
  const [live, setLive] = React.useState(null);
  const [counts, setCounts] = React.useState(null);
  const [tick, setTick] = React.useState(0);
  const [tenant, setTenant] = React.useState(null);
  React.useEffect(() => { api("/me").then((m) => setTenant(m.tenant || null)).catch(() => {}); }, []);
  const tName = tenant?.name || "Fleet";
  React.useEffect(() => {
    let on = true;
    const load = async () => {
      try { const [l, o] = await Promise.all([api("/rental/gps/live"), api("/rental/ops-board")]); if (on) { setLive(l); setCounts(o.counts); } } catch (e) {}
    };
    load(); const t = setInterval(() => { load(); setTick((x) => x + 1); }, 15000);
    return () => { on = false; clearInterval(t); };
  }, []);
  const vehicles = live?.vehicles || []; const bounds = live?.bounds;
  const running = vehicles.filter((v) => v.online && v.booking_id).length;
  const idle = vehicles.filter((v) => v.online && !v.booking_id).length;
  const offline = vehicles.filter((v) => !v.online).length;
  const over = counts?.overdue ?? 0;

  const W = 1000, H = 560, pad = 40;
  const plot = (v) => {
    if (!bounds) return [W / 2, H / 2];
    const dLat = Math.max(0.002, bounds.max_lat - bounds.min_lat), dLng = Math.max(0.002, bounds.max_lng - bounds.min_lng);
    return [pad + ((v.lng - bounds.min_lng) / dLng) * (W - 2 * pad), H - pad - ((v.lat - bounds.min_lat) / dLat) * (H - 2 * pad)];
  };
  const color = (v) => (!v.online ? "#6b7280" : v.speed_kmph > 120 ? "#f87171" : v.booking_id ? "#F0A050" : "#4ade80");

  return (
    <div style={{ position: "fixed", inset: 0, background: "#0b0f16", color: "#e8eaed", fontFamily: "Inter, system-ui, sans-serif", display: "flex", flexDirection: "column", zIndex: 9999, padding: "18px 24px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 14 }}>
        <div style={{ width: 40, height: 40, borderRadius: 10, background: "var(--brand)", display: "grid", placeItems: "center", fontWeight: 800, fontSize: 20, boxShadow: "0 8px 20px -6px rgba(var(--brand-rgb),.7)" }}>{tName.trim()[0].toUpperCase()}</div>
        <div><div style={{ fontWeight: 750, fontSize: 22, letterSpacing: "-0.02em" }}>{tName} Control Tower</div><div style={{ fontSize: 12, color: "#8a94a2" }}>Live fleet board · every GPS provider</div></div>
        <a href="/w/vehicle_rental/ops-board" onClick={(e) => { e.preventDefault(); window.history.length > 1 ? window.history.back() : (window.location.href = "/w/vehicle_rental/ops-board"); }}
          style={{ marginLeft: 18, color: "#c8cdd4", textDecoration: "none", fontSize: 12.5, fontWeight: 600, border: "1px solid #2a3442", borderRadius: 10, padding: "8px 12px", background: "#131a25" }}>Exit board</a>
        <div style={{ marginLeft: "auto", display: "flex", gap: 22 }}>
          <TvStat n={vehicles.length} l="Tracked" c="#e8eaed" />
          <TvStat n={running} l="On rent" c="#F0A050" />
          <TvStat n={idle} l="Idle" c="#4ade80" />
          <TvStat n={offline} l="Offline" c="#6b7280" />
          <TvStat n={over} l="Overdue" c="#f87171" />
        </div>
      </div>
      <div style={{ flex: 1, position: "relative", borderRadius: 16, overflow: "hidden", background: "linear-gradient(180deg,#0f1520,#0b0f16)", border: "1px solid #1c2430" }}>
        {!vehicles.length ? <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#6b7280", fontSize: 18 }}>Waiting for GPS fixes…</div> : (
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" style={{ width: "100%", height: "100%" }}>
            {[0.25, 0.5, 0.75].map((f) => <line key={"h" + f} x1={pad} x2={W - pad} y1={pad + f * (H - 2 * pad)} y2={pad + f * (H - 2 * pad)} stroke="#1c2430" strokeWidth="1" />)}
            {[0.25, 0.5, 0.75].map((f) => <line key={"v" + f} y1={pad} y2={H - pad} x1={pad + f * (W - 2 * pad)} x2={pad + f * (W - 2 * pad)} stroke="#1c2430" strokeWidth="1" />)}
            {vehicles.map((v) => { const [x, y] = plot(v); const c = color(v); return (
              <g key={v.vehicle_id}>
                <circle cx={x} cy={y} r="16" fill={c} opacity="0.16" />
                <circle cx={x} cy={y} r="7" fill={c} stroke="#0b0f16" strokeWidth="2" />
                <text x={x + String(v.registration_number || "").length * 8.8 + 16 > W ? x - 12 : x + 11} y={y + 5} textAnchor={x + String(v.registration_number || "").length * 8.8 + 16 > W ? "end" : "start"} fontSize="14" fontWeight="600" fill="#c8cdd4">{v.registration_number}</text>
              </g>
            ); })}
          </svg>
        )}
        <div style={{ position: "absolute", left: 16, bottom: 12, display: "flex", gap: 18, fontSize: 13, color: "#9aa4b2" }}>
          <span><span style={{ color: "#F0A050" }}>&#9679;</span> on rent</span>
          <span><span style={{ color: "#4ade80" }}>&#9679;</span> idle</span>
          <span><span style={{ color: "#f87171" }}>&#9679;</span> overspeed</span>
          <span><span style={{ color: "#6b7280" }}>&#9679;</span> offline</span>
        </div>
        <div style={{ position: "absolute", right: 16, bottom: 12, fontSize: 12, color: "#4b5563" }}>auto-refresh 15s · updated {new Date().toLocaleTimeString("en-IN")}</div>
      </div>
    </div>
  );
}
function TvStat({ n, l, c }) {
  return <div style={{ textAlign: "center" }}><div style={{ fontWeight: 800, fontSize: 30, color: c, lineHeight: 1, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums" }}>{n}</div><div style={{ fontSize: 11, color: "#8a94a2", letterSpacing: ".08em", textTransform: "uppercase", marginTop: 4 }}>{l}</div></div>;
}
