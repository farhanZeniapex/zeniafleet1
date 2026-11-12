import React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { StatCard, StatGrid, Card, Button, Badge, EmptyState, Skeleton, Segmented } from "../../components/ui.jsx";
import Icon from "../../icons.jsx";

/**
 * Enterprise Core > Live Tracking: every tracked vehicle this tenant runs, on
 * ONE map, whichever workspace it works for. It reads the control towers that
 * already exist instead of keeping its own copy:
 *   Vehicle Rental      /rental/gps/live   (any GPS provider, via the rental tower)
 *   Employee Transport  /etms/tower/live   (driver-app pings on active trips)
 * A workspace the tenant does not have (or the user cannot open) is simply
 * absent, never an error. Each dot links back to the tower that owns it.
 */
const SOURCES = {
  rental: { label: "Vehicle Rental", tower: "/w/vehicle_rental/tracking", color: "var(--brand)" },
  etms: { label: "Employee Transport", tower: "/w/corporate_live/transport-control-tower", color: "#6366F1" },
};
const REFRESH_MS = 20000;
const ONLINE_MIN = 15;

function toPoints(rental, etms) {
  const out = [];
  for (const v of rental?.vehicles || []) {
    if (v.lat == null || v.lng == null) continue;
    const moving = Number(v.speed_kmph || 0) > 3;
    const state = !v.online ? "offline" : Number(v.speed_kmph || 0) > 120 ? "overspeed" : v.booking_id ? "on_duty" : "idle";
    out.push({ key: `r${v.vehicle_id}`, source: "rental", lat: Number(v.lat), lng: Number(v.lng), label: v.registration_number || `Vehicle #${v.vehicle_id}`, sub: [v.brand_model, v.booking_no ? `booking ${v.booking_no}` : v.home_location].filter(Boolean).join(" · "), speed: v.speed_kmph, at: v.last_ping_at, state, moving, booked: !!v.booking_id });
  }
  for (const r of etms?.live || []) {
    const t = r.trip || {}; const l = r.last;
    if (!l || l.lat == null || l.lng == null) continue;
    const ageMin = l.recorded_at ? (Date.now() - new Date(l.recorded_at).getTime()) / 60000 : 999;
    const state = ageMin > ONLINE_MIN ? "offline" : Number(l.speed_kmph || 0) > 120 ? "overspeed" : "on_duty";
    out.push({ key: `e${t.id}`, source: "etms", lat: Number(l.lat), lng: Number(l.lng), label: t.trip_code || t.trip_no || t.code || `Trip #${t.id}`, sub: [t.shift_type || t.direction || "", t.status].filter(Boolean).join(" · "), speed: l.speed_kmph, at: l.recorded_at, state, moving: Number(l.speed_kmph || 0) > 3 });
  }
  return out;
}

const STATE_COLOR = { offline: "#94A3B8", overspeed: "#E5484D" };

function UnifiedMap({ points, selected, onSelect }) {
  const W = 1000, H = 520, pad = 48;
  if (!points.length) return <EmptyState icon="map" title="No positioned vehicles right now" hint="Rental cars appear as soon as their tracker pings; employee transport cabs appear while a trip is dispatched or on the road." />;
  const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
  const b = { minLat: Math.min(...lats), maxLat: Math.max(...lats), minLng: Math.min(...lngs), maxLng: Math.max(...lngs) };
  const dLat = Math.max(0.01, b.maxLat - b.minLat), dLng = Math.max(0.01, b.maxLng - b.minLng);
  const x = (lng) => pad + ((lng - b.minLng) / dLng) * (W - 2 * pad);
  const y = (lat) => H - pad - ((lat - b.minLat) / dLat) * (H - 2 * pad); // north up
  const grid = [];
  for (let i = 1; i < 10; i++) grid.push(<line key={"v" + i} x1={(W * i) / 10} y1="0" x2={(W * i) / 10} y2={H} stroke="var(--line)" strokeWidth="1" />);
  for (let i = 1; i < 6; i++) grid.push(<line key={"h" + i} x1="0" y1={(H * i) / 6} x2={W} y2={(H * i) / 6} stroke="var(--line)" strokeWidth="1" />);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", display: "block", background: "var(--surface-2, #F5F7FB)", borderRadius: 14 }} role="img" aria-label="Map of tracked vehicles">
      {grid}
      {points.map((p) => {
        const fill = STATE_COLOR[p.state] || SOURCES[p.source].color;
        const on = selected === p.key;
        return (
          <g key={p.key} transform={`translate(${x(p.lng)},${y(p.lat)})`} style={{ cursor: "pointer" }} onClick={() => onSelect(p.key)}>
            {p.moving && p.state !== "offline" && <circle r="16" fill={fill} opacity=".16" />}
            {p.source === "etms"
              ? <rect x="-7" y="-7" width="14" height="14" rx="4" fill={fill} stroke="#fff" strokeWidth={on ? 3.5 : 2.5} />
              : <circle r="7.5" fill={fill} stroke="#fff" strokeWidth={on ? 3.5 : 2.5} />}
            {on && <g transform="translate(12,-12)"><rect width={Math.max(90, p.label.length * 7.4 + 16)} height="24" rx="7" fill="var(--ink, #1C2430)" /><text x="8" y="16" fontSize="12" fontWeight="650" fill="#fff" fontFamily="Inter, sans-serif">{p.label}</text></g>}
          </g>
        );
      })}
    </svg>
  );
}

export default function CoreLiveTracking() {
  const navigate = useNavigate();
  const [data, setData] = React.useState({ rental: null, etms: null, reach: { rental: false, etms: false } });
  const [loading, setLoading] = React.useState(true);
  const [filter, setFilter] = React.useState("all");
  const [sel, setSel] = React.useState(null);
  const [at, setAt] = React.useState(null);
  const load = React.useCallback(async () => {
    const [r, e] = await Promise.all([
      api("/rental/gps/live").then((d) => ({ ok: true, d })).catch(() => ({ ok: false })),
      api("/etms/tower/live").then((d) => ({ ok: true, d })).catch(() => ({ ok: false })),
    ]);
    setData({ rental: r.ok ? r.d : null, etms: e.ok ? e.d : null, reach: { rental: r.ok, etms: e.ok } });
    setLoading(false); setAt(new Date());
  }, []);
  React.useEffect(() => { load(); const t = setInterval(load, REFRESH_MS); return () => clearInterval(t); }, [load]);

  const all = toPoints(data.rental, data.etms);
  const points = filter === "all" ? all : all.filter((p) => p.source === filter);
  const count = (fn) => all.filter(fn).length;
  const selected = all.find((p) => p.key === sel) || null;
  const sources = Object.entries(SOURCES).filter(([k]) => data.reach[k]);

  return (
    <>
      <div className="page-head">
        <div><h1>Live Tracking</h1><div className="sub">Every tracked vehicle across your workspaces on one map: rental cars from their GPS trackers and employee transport cabs on active trips. Refreshes every {REFRESH_MS / 1000} seconds{at ? `, last at ${at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : ""}.</div></div>
        <div className="page-head__actions"><Button icon="refresh" onClick={load}>Refresh</Button></div>
      </div>

      <StatGrid cols={5}>
        <StatCard label="Tracked now" value={all.length} icon="navigation" tone="brand" sub={`${sources.length} control tower${sources.length === 1 ? "" : "s"} connected`} loading={loading} />
        <StatCard label="Rental cars" value={count((p) => p.source === "rental")} icon="car" tone="info" sub={data.reach.rental ? `${count((p) => p.source === "rental" && p.booked)} on rent` : "not in this plan"} loading={loading} />
        <StatCard label="Transport cabs" value={count((p) => p.source === "etms")} icon="users" tone="info" sub={data.reach.etms ? "on active trips" : "not in this plan"} loading={loading} />
        <StatCard label="Overspeeding" value={count((p) => p.state === "overspeed")} icon="zap" tone={count((p) => p.state === "overspeed") ? "bad" : "ok"} sub="above 120 km/h" loading={loading} />
        <StatCard label="Offline" value={count((p) => p.state === "offline")} icon="alertCircle" tone={count((p) => p.state === "offline") ? "warn" : "ok"} sub={`no ping in ${ONLINE_MIN} min`} loading={loading} />
      </StatGrid>

      <div className="u-between" style={{ margin: "4px 0 12px", gap: 12, flexWrap: "wrap" }}>
        <Segmented value={filter} onChange={setFilter} options={[{ value: "all", label: `All (${all.length})`, icon: "grid" }, ...sources.map(([k, s]) => ({ value: k, label: `${s.label} (${count((p) => p.source === k)})`, icon: k === "rental" ? "car" : "users" }))]} />
        <div className="u-flex" style={{ gap: 14, fontSize: 12.5, color: "var(--text-3)" }}>
          <span className="u-flex" style={{ gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 5, background: SOURCES.rental.color, display: "inline-block" }} />Rental</span>
          <span className="u-flex" style={{ gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: SOURCES.etms.color, display: "inline-block" }} />Transport</span>
          <span className="u-flex" style={{ gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 5, background: STATE_COLOR.overspeed, display: "inline-block" }} />Overspeed</span>
          <span className="u-flex" style={{ gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 5, background: STATE_COLOR.offline, display: "inline-block" }} />Offline</span>
        </div>
      </div>

      <div className="grid-2-1">
        <Card>{loading ? <Skeleton card style={{ height: 420 }} /> : <UnifiedMap points={points} selected={sel} onSelect={setSel} />}</Card>
        <Card title={selected ? selected.label : "Vehicles"} sub={selected ? SOURCES[selected.source].label : `${points.length} on the map`}>
          {selected ? (
            <div style={{ display: "grid", gap: 10 }}>
              <div className="u-flex" style={{ gap: 8, flexWrap: "wrap" }}>
                <Badge tone={selected.state === "offline" ? "muted" : selected.state === "overspeed" ? "bad" : "ok"} dot>{selected.state.replace(/_/g, " ")}</Badge>
                {selected.speed != null && <Badge>{Math.round(selected.speed)} km/h</Badge>}
              </div>
              {selected.sub && <div className="sub">{selected.sub}</div>}
              {selected.at && <div className="sub">Last ping {new Date(selected.at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</div>}
              <div className="mono sub">{selected.lat.toFixed(5)}, {selected.lng.toFixed(5)}</div>
              <div className="u-flex" style={{ gap: 8 }}>
                <Button small primary icon="monitor" onClick={() => navigate(SOURCES[selected.source].tower)}>Open its control tower</Button>
                <Button small onClick={() => setSel(null)}>Back to list</Button>
              </div>
            </div>
          ) : !points.length ? <div className="sub">Nothing positioned in this view.</div> : (
            <div style={{ display: "grid", gap: 2, maxHeight: 440, overflow: "auto" }}>
              {points.map((p) => (
                <button key={p.key} type="button" className="notif" onClick={() => setSel(p.key)} style={{ width: "100%" }}>
                  <span className="notif__ic" style={{ color: STATE_COLOR[p.state] || SOURCES[p.source].color }}><Icon name={p.source === "rental" ? "car" : "users"} size={15} /></span>
                  <span className="notif__body"><span className="notif__t">{p.label}<small>{p.speed != null ? `${Math.round(p.speed)} km/h` : ""}</small></span><span className="notif__s">{SOURCES[p.source].label}{p.sub ? ` · ${p.sub}` : ""}</span></span>
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
