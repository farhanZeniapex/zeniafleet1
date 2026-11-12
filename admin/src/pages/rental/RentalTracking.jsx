import React from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { StatCard, StatGrid, Card, Button, Tabs, Badge, EmptyState, Skeleton } from "../../components/ui.jsx";
import { toast } from "../../components/toast.jsx";
import Icon from "../../icons.jsx";
import { fmtDateTime, ago } from "./_shared.jsx";

const provTone = { generic: "muted", traccar: "info", wialon: "ok", loconav: "warn" };
const alertTone = { geofence_enter: "bad", geofence_exit: "warn", overspeed: "warn", offline: "bad", overdue: "bad", ignition_unauthorized: "bad" };
const OVERSPEED = 120;

function MiniMap({ vehicles, bounds, selected, onSelect }) {
  if (!bounds || !vehicles.length) return <EmptyState icon="map" title="No positioned vehicles yet" hint="Pings from any provider (Traccar, Wialon, LocoNav or the generic webhook) appear here the moment they arrive." />;
  const W = 640, H = 360, pad = 30;
  const dLat = Math.max(0.002, bounds.max_lat - bounds.min_lat);
  const dLng = Math.max(0.002, bounds.max_lng - bounds.min_lng);
  const x = (lng) => pad + ((lng - bounds.min_lng) / dLng) * (W - 2 * pad);
  const y = (lat) => H - pad - ((lat - bounds.min_lat) / dLat) * (H - 2 * pad); // north up
  return (
    <div className="mapframe">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", display: "block" }}>
        <defs>
          <pattern id="mapgrid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#E3E8F0" strokeWidth="1" /></pattern>
        </defs>
        <rect width={W} height={H} fill="url(#mapgrid)" />
        {vehicles.map((v) => {
          const cx = x(v.lng), cy = y(v.lat);
          const over = v.speed_kmph != null && v.speed_kmph > OVERSPEED;
          const color = !v.online ? "#9AA5B4" : over ? "var(--bad)" : v.booking_id ? "var(--brand)" : "var(--ok)";
          const on = selected === v.vehicle_id;
          return (
            <g key={v.vehicle_id} style={{ cursor: "pointer" }} onClick={() => onSelect(v.vehicle_id)}>
              {v.online && <circle cx={cx} cy={cy} r={on ? 18 : 12} fill={color} opacity={on ? .22 : .12} />}
              <circle cx={cx} cy={cy} r={on ? 7 : 5.5} fill={color} stroke="#fff" strokeWidth="2.2" />
              <text x={cx > W - 96 ? cx - 11 : cx + 11} y={cy + 4} textAnchor={cx > W - 96 ? "end" : "start"} fontSize="11.5" fontWeight="650" fill="#1C2430" fontFamily="Inter, system-ui, sans-serif">{v.registration_number}</text>
            </g>
          );
        })}
      </svg>
      <div className="maplegend">
        <span><i className="pill dot" style={{ padding: 0, background: "none" }} /><span style={{ color: "var(--brand)" }}>●</span> on rent</span>
        <span><span style={{ color: "var(--ok)" }}>●</span> idle</span>
        <span><span style={{ color: "var(--bad)" }}>●</span> overspeed</span>
        <span><span style={{ color: "#9AA5B4" }}>●</span> offline</span>
      </div>
    </div>
  );
}

export default function RentalTracking() {
  const [tab, setTab] = React.useState("live");
  const live = useAsync(() => api("/rental/gps/live"), []);
  const alerts = useAsync(() => api("/rental/alerts?open=1"), []);
  const devices = useAsync(() => api("/rental/gps/devices"), []);
  const fences = useAsync(() => api("/rental/geofences"), []);
  const [sel, setSel] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [assign, setAssign] = React.useState(null);

  const vehicles = live.data?.vehicles || [];
  const bounds = live.data?.bounds || null;
  const openAlerts = alerts.data?.alerts || [];
  const devs = devices.data?.devices || [];
  const gfs = fences.data?.geofences || [];
  const online = vehicles.filter((v) => v.online).length;
  const onRent = vehicles.filter((v) => v.booking_id).length;
  const loading = live.loading && !live.data;

  async function runSweep() {
    setBusy(true);
    try { const r = await api("/rental/gps/sweep", { method: "POST" }); alerts.reload?.(); live.reload?.(); toast.ok("Sweep complete", `${r.overdue.flagged} overdue, ${r.offline.flagged} offline flagged`); }
    catch (e) { toast.bad("Sweep failed", e.message); } finally { setBusy(false); }
  }
  async function ack(id) { try { await api(`/rental/alerts/${id}/ack`, { method: "POST" }); alerts.reload?.(); toast.ok("Alert acknowledged"); } catch (e) { toast.bad("Could not acknowledge", e.message); } }

  const selVeh = vehicles.find((v) => v.vehicle_id === sel);

  return (
    <>
      <div className="page-head">
        <div><h1>Control Tower</h1><div className="sub">One control tower over every GPS provider. Positions, geofences, alerts and overdue, refreshed by the engines every 5 minutes.</div></div>
        <div className="page-head__actions">
          <Button icon="zap" busy={busy} onClick={runSweep}>Run sweep</Button>
          <Button icon="refresh" onClick={() => { live.reload?.(); alerts.reload?.(); }}>Refresh</Button>
        </div>
      </div>

      <StatGrid cols={4}>
        <StatCard label="Tracked vehicles" value={vehicles.length} icon="navigation" tone="brand" loading={loading} />
        <StatCard label="Online now" value={online} icon="activity" tone={online < vehicles.length ? "warn" : "ok"} sub={vehicles.length ? `${vehicles.length - online} offline` : "no devices yet"} bar={vehicles.length ? (online / vehicles.length) * 100 : 0} loading={loading} />
        <StatCard label="On rent" value={onRent} icon="car" tone="info" sub="with a live booking" loading={loading} />
        <StatCard label="Open alerts" value={openAlerts.length} icon="alert" tone={openAlerts.length ? "bad" : "ok"} sub={openAlerts.length ? "acknowledge after action" : "all quiet"} onClick={() => setTab("alerts")} loading={loading} />
      </StatGrid>

      <Tabs value={tab} onChange={setTab} options={[
        { value: "live", label: "Live map", icon: "map" },
        { value: "alerts", label: "Alerts", icon: "bell", count: openAlerts.length || undefined },
        { value: "devices", label: "Devices", icon: "phone", count: devs.length },
        { value: "geofences", label: "Geofences", icon: "pin", count: gfs.length },
      ]} />

      {tab === "live" && (
        <div className="grid-2-1 side-wide">
          <div>
            {loading ? <Skeleton card style={{ height: 320 }} /> : <MiniMap vehicles={vehicles} bounds={bounds} selected={sel} onSelect={setSel} />}
            {selVeh && (
              <Card style={{ marginTop: 14 }} className="u-between">
                <div className="u-flex" style={{ gap: 12 }}>
                  <span className="sc__icon" style={{ width: 40, height: 40 }}><Icon name="car" size={18} /></span>
                  <div>
                    <b style={{ fontSize: 14 }}>{selVeh.registration_number}</b> <Badge tone={provTone[selVeh.provider] || "muted"} tiny>{selVeh.provider}</Badge>
                    <div className="sub">{selVeh.brand_model || ""}{selVeh.booking_no ? " · " + selVeh.booking_no : ""} · {selVeh.home_location || "no home yard"}</div>
                  </div>
                </div>
                <div className="kv" style={{ margin: 0, gridTemplateColumns: "auto auto auto", gap: "0 22px" }}>
                  <div><span>Position</span><b className="mono">{selVeh.lat.toFixed(4)}, {selVeh.lng.toFixed(4)}</b></div>
                  <div><span>Speed</span><b>{selVeh.speed_kmph != null ? Math.round(selVeh.speed_kmph) + " km/h" : "-"}</b></div>
                  <div><span>Last ping</span><b>{ago(selVeh.last_ping_at)}</b></div>
                </div>
              </Card>
            )}
          </div>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Vehicle</th><th>Provider</th><th className="num">Speed</th><th>Status</th></tr></thead>
            <tbody>
              {!vehicles.length && <tr><td colSpan={4}><div className="empty">No vehicles reporting yet.</div></td></tr>}
              {vehicles.map((v) => (
                <tr key={v.vehicle_id} className="row-click" onClick={() => setSel(v.vehicle_id)} style={sel === v.vehicle_id ? { background: "var(--brand-50)" } : undefined}>
                  <td><strong>{v.registration_number}</strong><div className="sub">{v.brand_model || ""}{v.booking_no ? " · " + v.booking_no : ""}</div></td>
                  <td><Badge tone={provTone[v.provider] || "muted"}>{v.provider}</Badge></td>
                  <td className="num">{v.speed_kmph != null ? Math.round(v.speed_kmph) + " km/h" : <span className="sub">-</span>}</td>
                  <td>{v.online ? <Badge tone="ok" live>Online</Badge> : <Badge>Offline</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}

      {tab === "alerts" && (
        !openAlerts.length ? <EmptyState icon="checkCircle" title="No open alerts" hint="Geofence breaches, overspeed, offline and overdue events land here. Acknowledge each one after the desk has acted on it." /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Kind</th><th>Severity</th><th>Detail</th><th>When</th><th></th></tr></thead>
          <tbody>
            {openAlerts.map((a) => (
              <tr key={a.id} className={alertTone[a.kind] === "bad" ? "tr-tint-bad" : ""}>
                <td><Badge tone={alertTone[a.kind] || "muted"} dot>{a.kind.replace(/_/g, " ")}</Badge></td>
                <td><Badge tone={a.severity === "critical" || a.severity === "high" ? "bad" : a.severity === "medium" ? "warn" : "muted"} tiny>{a.severity}</Badge></td>
                <td>{a.detail || ""}{a.vehicle_id ? <div className="sub">Vehicle #{a.vehicle_id}</div> : null}</td>
                <td>{fmtDateTime(a.at)}<div className="sub">{ago(a.at)}</div></td>
                <td className="u-right"><Button small className="ok-soft" icon="checkSmall" onClick={() => ack(a.id)}>Acknowledge</Button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ))}

      {tab === "devices" && (
        !devs.length ? <EmptyState icon="phone" title="No GPS devices registered" hint="Register a device from the provider webhook or the API, then assign it to a car." /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Device</th><th>Provider</th><th>Vehicle</th><th>Last ping</th><th className="num">Speed</th><th></th></tr></thead>
          <tbody>
            {devs.map((d) => (
              <tr key={d.id}>
                <td><strong className="mono">{d.device_uid}</strong><div className="sub">{d.label || ""}</div></td>
                <td><Badge tone={provTone[d.provider] || "muted"}>{d.provider}</Badge></td>
                <td>{d.vehicle_id ? <Badge tone="ink" tiny>#{d.vehicle_id}</Badge> : <Badge tone="warn" dot>Unassigned</Badge>}</td>
                <td>{d.last_ping_at ? <>{fmtDateTime(d.last_ping_at)}<div className="sub">{ago(d.last_ping_at)}</div></> : <span className="sub">never</span>}</td>
                <td className="num">{d.last_speed_kmph != null ? Math.round(d.last_speed_kmph) + " km/h" : <span className="sub">-</span>}</td>
                <td className="u-right"><Button small icon="car" onClick={() => setAssign(d)}>Assign</Button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ))}

      {tab === "geofences" && (
        !gfs.length ? <EmptyState icon="pin" title="No geofences yet" hint="Add allowed operating areas, yards, or restricted no-go zones. Breaches raise alerts automatically." /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Name</th><th>Kind</th><th>Center</th><th>Radius</th><th>Status</th></tr></thead>
          <tbody>
            {gfs.map((g) => (
              <tr key={g.id}>
                <td><strong>{g.name}</strong></td>
                <td><Badge tone={g.kind === "restricted" ? "bad" : g.kind === "yard" ? "info" : "ok"} dot>{g.kind}</Badge></td>
                <td className="mono">{g.center_lat != null ? `${Number(g.center_lat).toFixed(3)}, ${Number(g.center_lng).toFixed(3)}` : (g.polygon ? "polygon" : "")}</td>
                <td>{g.radius_m ? (g.radius_m >= 1000 ? (g.radius_m / 1000) + " km" : g.radius_m + " m") : ""}</td>
                <td>{g.active ? <Badge tone="ok" dot>Active</Badge> : <Badge>Off</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ))}

      {assign && <AssignModal device={assign} onClose={() => setAssign(null)} onSaved={() => { setAssign(null); devices.reload?.(); live.reload?.(); toast.ok("Device assigned"); }} />}
    </>
  );
}

function AssignModal({ device, onClose, onSaved }) {
  const [vid, setVid] = React.useState(device.vehicle_id || "");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const vehQ = useAsync(() => api("/rental/vehicles"), []);
  const vehicles = vehQ.data?.vehicles || [];
  async function save() {
    setErr(""); setBusy(true);
    try { await api(`/rental/gps/devices/${device.id}`, { method: "PATCH", body: { vehicle_id: vid ? Number(vid) : null } }); onSaved(); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <Modal title={`Assign device ${device.device_uid}`} onClose={onClose}
      actions={<><Button onClick={onClose}>Cancel</Button><Button primary icon="checkSmall" busy={busy} onClick={save}>Save</Button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <label className="field">Vehicle
        <select value={vid} onChange={(e) => setVid(e.target.value)}>
          <option value="">Unassigned</option>
          {vehicles.map((v) => <option key={v.vehicle_id} value={v.vehicle_id}>{v.registration_number} · {v.vehicle_class || ""}</option>)}
        </select>
      </label>
    </Modal>
  );
}
