import React, { useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { useCustomer, CustomerBar, statusPill } from "./_shared.jsx";

const today = () => new Date().toISOString().slice(0, 10);
const listOf = (d) => (Array.isArray(d) ? d : d?.rows || d?.drivers || d?.vehicles || d?.escorts || []);

export default function EtmsAllocation() {
  // QA-2026-11 A4-18: the Route Planning nav item opens this screen; say plainly what it does today
  const isRoutePlanning = /route-planning/.test(useLocation().pathname || "");
  const cust = useCustomer();
  const [date, setDate] = useState(today());
  const [sel, setSel] = useState({});
  const [assignFor, setAssignFor] = useState(null);
  const [err, setErr] = useState("");

  const sites = useAsync(() => (cust.customerId ? api(`/etms/sites?customer_id=${cust.customerId}`) : Promise.resolve({ sites: [] })), [cust.customerId]);
  const siteId = sites.data?.sites?.[0]?.id;
  const roster = useAsync(() => (siteId ? api(`/etms/roster?site_id=${siteId}&from=${date}&to=${date}`) : Promise.resolve({ roster: [] })), [siteId, date]);
  const trips = useAsync(() => (siteId ? api(`/etms/trips?site_id=${siteId}&ride_date=${date}`) : Promise.resolve({ trips: [] })), [siteId, date]);

  const unassigned = (roster.data?.roster || []).filter((r) => !r.trip_id && r.status !== "cancelled");
  const picked = Object.keys(sel).filter((k) => sel[k]).map(Number);

  const buildTrip = async () => {
    try {
      await api("/etms/trips", { method: "POST", body: { customer_id: cust.customerId, site_id: siteId, shift_id: unassigned.find((r) => picked.includes(r.id))?.shift_id, ride_date: date, direction: unassigned.find((r) => picked.includes(r.id))?.direction, roster_ids: picked } });
      setSel({}); roster.reload(); trips.reload();
    } catch (e) { setErr(e.message); }
  };
  const dispatch = async (id) => {
    try { await api(`/etms/trips/${id}/dispatch`, { method: "POST" }); trips.reload(); }
    catch (e) { setErr(e.message); }
  };

  return (
    <>
      <div className="page-head">
        <div><h1>{isRoutePlanning ? "Route Planning" : "Cab Allocation"}</h1><div className="sub">Build trips · assign cab &amp; driver · dispatch</div></div>
      </div>
      {isRoutePlanning && (
        <div className="card" style={{ marginBottom: 12, borderLeft: "4px solid var(--indigo)" }}>
          <strong>Route planning: manual sequencing in Cab Allocation; automatic routing coming soon.</strong>
          <div className="sub" style={{ marginTop: 4 }}>Build a trip from the roster below, then set the pickup order in Assign. The night-safety rule is checked on every order you save.</div>
        </div>
      )}

      <CustomerBar {...cust}>
        <div className="field-block" style={{ marginBottom: 0 }}><label>Date</label><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </CustomerBar>

      {err && <div className="error-note">{err}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="page-head" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>Unassigned roster · {unassigned.length}</h3>
          <button className="btn small" style={{ background: "var(--indigo)" }} disabled={!picked.length} onClick={buildTrip}>Build trip ({picked.length})</button>
        </div>
        {!unassigned.length ? <div className="empty">Nothing to allocate.</div> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th></th><th>Employee</th><th>Shift</th><th>Direction</th></tr></thead>
            <tbody>
              {unassigned.map((r) => (
                <tr key={r.id}>
                  <td><input type="checkbox" checked={!!sel[r.id]} onChange={(e) => setSel({ ...sel, [r.id]: e.target.checked })} /></td>
                  <td>{r.etms_employee?.name || r.employee_id} {r.etms_employee?.gender === "F" && <span className="pill warn">F</span>}</td>
                  <td>{r.etms_shift?.code}{r.etms_shift?.is_night ? " · night" : ""}</td>
                  <td>{r.direction}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>

      <h3>Trips · {date}</h3>
      {trips.loading ? <div className="empty">Loading…</div> : !(trips.data?.trips || []).length ? <div className="empty">No trips built yet.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>#</th><th>Seats</th><th>Night</th><th>Driver</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {trips.data.trips.map((t) => (
              <tr key={t.id}>
                <td>{t.id}</td>
                <td>{t.seats_filled}</td>
                <td>{t.is_night ? <span className="pill warn">night</span> : "-"}</td>
                <td>{t.driver_id || "-"}{t.escort_id ? <span className="pill ok" style={{ marginLeft: 6 }}>escort</span> : null}</td>
                <td>{statusPill(t.status)}</td>
                <td style={{ textAlign: "right" }}>
                  {t.status === "planned" && <button className="btn small" onClick={() => setAssignFor(t)}>Assign</button>}
                  {t.status === "allocated" && <button className="btn small" style={{ background: "var(--indigo)" }} onClick={() => dispatch(t.id)}>Dispatch</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {assignFor && <AssignModal trip={assignFor} onClose={() => setAssignFor(null)} onDone={() => { setAssignFor(null); trips.reload(); }} />}
    </>
  );
}

function AssignModal({ trip, onClose, onDone }) {
  const drivers = useAsync(() => api("/drivers"), []);
  const vehicles = useAsync(() => api("/vehicles"), []);
  const escorts = useAsync(() => api("/etms/escorts"), []);
  const [f, setF] = useState({ cab_source: "owned", driver_id: "", vehicle_id: "", escort_id: "" });
  const [err, setErr] = useState("");

  const save = async () => {
    setErr("");
    const body = { cab_source: f.cab_source };
    if (f.driver_id) body.driver_id = Number(f.driver_id);
    if (f.vehicle_id) body.vehicle_id = Number(f.vehicle_id);
    if (f.escort_id) body.escort_id = Number(f.escort_id);
    try { await api(`/etms/trips/${trip.id}/assign`, { method: "PATCH", body }); onDone(); }
    catch (e) { setErr(e.message); }
  };

  return (
    <Modal title={`Assign trip #${trip.id}`} onClose={onClose} actions={<button className="btn" style={{ background: "var(--indigo)" }} onClick={save}>Allocate</button>}>
      {trip.is_night && <div className="pill warn" style={{ marginBottom: 10 }}>Night trip: an escort is required if a woman is first pickup or last drop</div>}
      {err && <div className="error-note">{err}</div>}
      <div className="field-block"><label>Cab source</label>
        <select className="input" value={f.cab_source} onChange={(e) => setF({ ...f, cab_source: e.target.value })}><option value="owned">Owned</option><option value="vendor">Vendor</option></select>
      </div>
      <div className="field-block"><label>Driver</label>
        <select className="input" value={f.driver_id} onChange={(e) => setF({ ...f, driver_id: e.target.value })}>
          <option value="">Select…</option>
          {listOf(drivers.data).map((d) => <option key={d.id} value={d.id}>{d.name} · {d.phone_number}</option>)}
        </select>
      </div>
      <div className="field-block"><label>Vehicle</label>
        <select className="input" value={f.vehicle_id} onChange={(e) => setF({ ...f, vehicle_id: e.target.value })}>
          <option value="">Select…</option>
          {listOf(vehicles.data).map((v) => <option key={v.id} value={v.id}>{v.registration_number} · {v.vehicle_class || v.seats + " seats"}</option>)}
        </select>
      </div>
      <div className="field-block"><label>Escort (night safety)</label>
        <select className="input" value={f.escort_id} onChange={(e) => setF({ ...f, escort_id: e.target.value })}>
          <option value="">None</option>
          {listOf(escorts.data).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
    </Modal>
  );
}
