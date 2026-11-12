import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { statusPill } from "./_shared.jsx";

const fmtTime = (t) => (t ? new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");
const mapsHref = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

export default function EtmsTower() {
  const live = useAsync(() => api("/etms/tower/live"), []);
  const night = useAsync(() => api("/etms/sos/night-board"), []);
  const sos = useAsync(() => api("/etms/sos?status=raised"), []);
  const alertsQ = useAsync(() => api("/etms/tower/alerts?unacked=1"), []);
  const rows = live.data?.live || [];
  const nb = night.data?.night_board || [];
  const open = sos.data?.sos || [];
  const alerts = alertsQ.data?.alerts || [];
  const risky = nb.filter((n) => n.female_first_or_last && !n.has_escort);

  const [tripId, setTripId] = useState(null);   // open trip detail modal
  const [sosEv, setSosEv] = useState(null);     // open SOS modal

  const ackAlert = async (id) => { try { await api(`/etms/tower/alerts/${id}/ack`, { method: "POST" }); alertsQ.reload(); } catch (_) {} };
  const jump = (id) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const refreshAll = () => { live.reload(); night.reload(); sos.reload(); alertsQ.reload(); };

  return (
    <>
      <div className="page-head">
        <div><h1>Transport Control Tower</h1><div className="sub">Live trips · night-safety · SOS · click any row to open it</div></div>
        <button className="btn small" onClick={refreshAll}>↻ Refresh</button>
      </div>

      {/* KPIs: each jumps to its section */}
      <div className="kpi-row" style={{ marginBottom: 16 }}>
        <KpiCard n={rows.length} label="Live trips" onClick={() => jump("sec-live")} />
        <KpiCard n={open.length} label="Open SOS" danger={open.length > 0} onClick={() => jump("sec-sos")} />
        <KpiCard n={nb.length} label="Night trips" onClick={() => jump("sec-night")} />
        <KpiCard n={risky.length} label="Night trips missing escort" danger={risky.length > 0} good={risky.length === 0} onClick={() => jump("sec-night")} />
        <KpiCard n={alerts.length} label="Unacked driving alerts" danger={alerts.length > 0} onClick={() => jump("sec-alerts")} />
      </div>

      {/* Driving alerts */}
      {alerts.length > 0 && (
        <div className="card" id="sec-alerts" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Driving alerts (overspeed / halt)</h3>
          <div className="table-wrap"><table className="table table--click">
            <thead><tr><th>Trip</th><th>Kind</th><th>Detail</th><th></th></tr></thead>
            <tbody>
              {alerts.map((a) => (
                <tr key={a.id} onClick={() => setTripId(a.trip_id)} title="Open trip">
                  <td>#{a.trip_id}</td>
                  <td><span className={`pill ${a.kind === "overspeed" ? "bad" : "warn"}`}>{a.kind}</span></td>
                  <td>{a.detail}</td>
                  <td style={{ textAlign: "right" }}><button className="btn small" onClick={(e) => { e.stopPropagation(); ackAlert(a.id); }}>Acknowledge</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}

      {/* Active SOS */}
      {open.length > 0 && (
        <div className="card" id="sec-sos" style={{ marginBottom: 16, borderLeft: "3px solid var(--danger, #d92d20)" }}>
          <h3 style={{ marginTop: 0 }}>Active SOS · {open.length}</h3>
          <div className="table-wrap"><table className="table table--click">
            <thead><tr><th>SOS</th><th>Raised by</th><th>Trip</th><th>When</th><th>Status</th></tr></thead>
            <tbody>
              {open.map((s) => (
                <tr key={s.id} onClick={() => setSosEv(s)} title="Open SOS">
                  <td>#{s.id}</td>
                  <td style={{ textTransform: "capitalize" }}>{s.raised_by_kind || "-"}</td>
                  <td>{s.trip_id ? `#${s.trip_id}` : "-"}</td>
                  <td>{fmtTime(s.raised_at)}</td>
                  <td><span className="pill bad">{String(s.status || "").replace(/_/g, " ")}</span></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}

      {/* Live trips */}
      <h3 id="sec-live">Live trips</h3>
      {live.loading ? <div className="empty">Loading…</div> : !rows.length ? <div className="empty">No trips are live right now.</div> : (
        <div className="table-wrap"><table className="table table--click">
          <thead><tr><th>Trip</th><th>Status</th><th>Last position</th><th>Speed</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.trip.id} onClick={() => setTripId(r.trip.id)} title="Open trip">
                <td>#{r.trip.id}{r.trip.is_night ? <span className="pill warn" style={{ marginLeft: 6 }}>night</span> : null}</td>
                <td>{statusPill(r.trip.status)}</td>
                <td>{r.last ? `${Number(r.last.lat).toFixed(4)}, ${Number(r.last.lng).toFixed(4)}` : <span className="muted">no ping</span>}</td>
                <td>{r.last?.speed_kmph != null ? `${r.last.speed_kmph} km/h` : "-"}</td>
                <td style={{ textAlign: "right" }}>
                  {r.last && <a className="btn small" href={mapsHref(r.last.lat, r.last.lng)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Map</a>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {/* Night-safety board */}
      <h3 id="sec-night" style={{ marginTop: 20 }}>Night-safety board</h3>
      {!nb.length ? <div className="empty">No night trips live.</div> : (
        <div className="table-wrap"><table className="table table--click">
          <thead><tr><th>Trip</th><th>Female onboard</th><th>Female first/last</th><th>Escort</th></tr></thead>
          <tbody>
            {nb.map((n) => (
              <tr key={n.trip_id} onClick={() => setTripId(n.trip_id)} title="Open trip">
                <td>#{n.trip_id}</td>
                <td>{n.female_onboard ? "Yes" : "-"}</td>
                <td>{n.female_first_or_last ? <span className="pill warn">Yes</span> : "-"}</td>
                <td>{n.has_escort ? <span className="pill ok">Escort</span> : (n.female_first_or_last ? <span className="pill bad">Missing</span> : "-")}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {tripId != null && <TripModal tripId={tripId} onClose={() => setTripId(null)} />}
      {sosEv && <SosModal ev={sosEv} onClose={() => setSosEv(null)} onChanged={() => { setSosEv(null); refreshAll(); }} />}
    </>
  );
}

function KpiCard({ n, label, danger, good, onClick }) {
  return (
    <button type="button" onClick={onClick}
      className={`kpi kpi--btn ${danger ? "kpi--danger" : good ? "kpi--good" : ""}`}
      style={{ cursor: "pointer", textAlign: "left", font: "inherit" }}>
      <div className="stat">{n}</div><label style={{ cursor: "pointer" }}>{label}</label>
    </button>
  );
}

// ---- Trip detail (fetched on open) ----
function TripModal({ tripId, onClose }) {
  const q = useAsync(() => api(`/etms/trips/${tripId}`), [tripId]);
  const trip = q.data?.trip;
  const stops = trip?.etms_trip_stops || trip?.stops || [];
  const driver = trip?.driver || trip?.Driver;
  const veh = trip?.fleet_vehicle || trip?.FleetVehicle || trip?.fleet_vehicles;
  return (
    <Modal title={trip ? `Trip #${trip.id}` : "Trip"} onClose={onClose} wide>
      {q.loading ? <div className="empty">Loading trip…</div>
        : q.error ? <div className="empty">Could not load this trip.</div>
        : !trip ? <div className="empty">Trip not found.</div> : (
        <>
          <div className="chiprow" style={{ gap: 8, marginBottom: 12 }}>
            {statusPill(trip.status)}
            {trip.is_night ? <span className="pill warn">night</span> : null}
            {trip.direction ? <span className="pill muted">{String(trip.direction).replace(/_/g, " ")}</span> : null}
          </div>
          <div className="kv-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
            <Field k="Driver" v={driver ? `${driver.name}${driver.phone_number ? " · " + driver.phone_number : ""}` : "Not assigned"} />
            <Field k="Vehicle" v={veh ? `${veh.registration_number || veh.vehicle_label || "-"}${veh.seats ? " · " + veh.seats + " seats" : ""}` : "Not assigned"} />
            <Field k="Shift / date" v={[trip.shift_label || trip.shift, trip.trip_date].filter(Boolean).join(" · ") || "-"} />
            <Field k="Stops" v={`${stops.length} stop${stops.length === 1 ? "" : "s"}`} />
          </div>

          <h3 style={{ margin: "8px 0" }}>Route</h3>
          {!stops.length ? <div className="empty">No stops on this trip.</div> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>#</th><th>Employee</th><th>Point</th><th>Status</th><th>ETA / at</th></tr></thead>
              <tbody>
                {stops.map((s, i) => (
                  <tr key={s.id || i}>
                    <td>{s.seq ?? i + 1}</td>
                    <td>{s.employee_name || s.name || (s.employee_id ? `Emp #${s.employee_id}` : "-")}</td>
                    <td>{s.address || s.point || (s.lat != null ? `${Number(s.lat).toFixed(4)}, ${Number(s.lng).toFixed(4)}` : "-")}</td>
                    <td>{statusPill(s.status)}</td>
                    <td>{fmtTime(s.boarded_at || s.dropped_at || s.eta)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </>
      )}
    </Modal>
  );
}

// ---- SOS detail + actions ----
function SosModal({ ev, onClose, onChanged }) {
  const [busy, setBusy] = useState("");
  const act = async (path, body) => {
    setBusy(path);
    try { await api(`/etms/sos/${ev.id}/${path}`, { method: "POST", body }); onChanged(); }
    catch (e) { alert(e.message); setBusy(""); }
  };
  return (
    <Modal title={`SOS #${ev.id}`} onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={() => act("ack")} disabled={!!busy}>Acknowledge</button>
          <button className="btn" onClick={() => act("resolve")} disabled={!!busy}>Mark resolved</button>
          <button className="btn ghost" onClick={() => act("resolve", { false_alarm: true })} disabled={!!busy}>False alarm</button>
        </>
      }>
      <div className="kv-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Field k="Status" v={<span className="pill bad">{String(ev.status || "").replace(/_/g, " ")}</span>} />
        <Field k="Raised by" v={<span style={{ textTransform: "capitalize" }}>{ev.raised_by_kind || "-"}</span>} />
        <Field k="Trip" v={ev.trip_id ? `#${ev.trip_id}` : "-"} />
        <Field k="Raised at" v={fmtTime(ev.raised_at)} />
        {ev.lat != null && <Field k="Location" v={<a href={mapsHref(ev.lat, ev.lng)} target="_blank" rel="noreferrer">{Number(ev.lat).toFixed(4)}, {Number(ev.lng).toFixed(4)} · map</a>} />}
        {ev.note && <Field k="Note" v={ev.note} />}
      </div>
    </Modal>
  );
}

const Field = ({ k, v }) => (
  <div><div className="muted" style={{ fontSize: 10, letterSpacing: ".08em", textTransform: "uppercase", marginBottom: 2 }}>{k}</div><div style={{ fontWeight: 600 }}>{v}</div></div>
);
