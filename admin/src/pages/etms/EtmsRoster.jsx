import React, { useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { useCustomer, CustomerBar, statusPill } from "./_shared.jsx";

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

export default function EtmsRoster() {
  const cust = useCustomer();
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(plusDays(today(), 6));
  const [shiftOpen, setShiftOpen] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [err, setErr] = useState("");

  const sites = useAsync(() => (cust.customerId ? api(`/etms/sites?customer_id=${cust.customerId}`) : Promise.resolve({ sites: [] })), [cust.customerId]);
  const siteId = sites.data?.sites?.[0]?.id;
  const shifts = useAsync(() => (siteId ? api(`/etms/shifts?site_id=${siteId}`) : Promise.resolve({ shifts: [] })), [siteId]);
  const roster = useAsync(() => (siteId ? api(`/etms/roster?site_id=${siteId}&from=${from}&to=${to}`) : Promise.resolve({ roster: [] })), [siteId, from, to]);

  const publish = async (date) => {
    try { await api("/etms/roster/publish", { method: "POST", body: { site_id: siteId, ride_date: date } }); roster.reload(); }
    catch (e) { setErr(e.message); }
  };

  const byDate = {};
  (roster.data?.roster || []).forEach((r) => { (byDate[r.ride_date] = byDate[r.ride_date] || []).push(r); });

  return (
    <>
      <div className="page-head">
        <div><h1>Roster &amp; Shifts</h1><div className="sub">Shifts · recurring rosters · publish</div></div>
        <div className="chiprow" style={{ gap: 8 }}>
          <button className="btn" onClick={() => setShiftOpen(true)}>+ Shift</button>
          <button className="btn" style={{ background: "var(--indigo)" }} disabled={!siteId} onClick={() => setGenOpen(true)}>Generate roster</button>
        </div>
      </div>

      <CustomerBar {...cust}>
        <div className="field-block" style={{ marginBottom: 0 }}><label>From</label><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field-block" style={{ marginBottom: 0 }}><label>To</label><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </CustomerBar>

      {err && <div className="error-note">{err}</div>}
      {!siteId && <div className="empty">This client has no site yet. Add a site to build shifts and rosters.</div>}

      <div className="chiprow" style={{ gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
        {(shifts.data?.shifts || []).map((s) => (
          <span key={s.id} className={`pill ${s.is_night ? "warn" : "muted"}`}>{s.code} · {s.direction}{s.is_night ? " · night" : ""}</span>
        ))}
      </div>

      {roster.loading ? <div className="empty">Loading…</div> : Object.keys(byDate).length === 0 ? <div className="empty">No roster in this range.</div> : (
        Object.keys(byDate).sort().map((date) => (
          <div className="card" key={date} style={{ marginBottom: 12 }}>
            <div className="page-head" style={{ marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>{date} · {byDate[date].length} employees</h3>
              <button className="btn small" onClick={() => publish(date)}>Publish</button>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Employee</th><th>Shift</th><th>Direction</th><th>Status</th></tr></thead>
                <tbody>
                  {byDate[date].map((r) => (
                    <tr key={r.id}>
                      <td>{r.etms_employee?.name || r.employee_id}</td>
                      <td>{r.etms_shift?.code || r.shift_id}{r.etms_shift?.is_night ? " · night" : ""}</td>
                      <td>{r.direction}</td>
                      <td>{statusPill(r.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}

      {shiftOpen && <AddShift customerId={cust.customerId} siteId={siteId} onClose={() => setShiftOpen(false)} onDone={() => { setShiftOpen(false); shifts.reload(); }} setErr={setErr} />}
      {genOpen && <GenerateRoster customerId={cust.customerId} siteId={siteId} shifts={shifts.data?.shifts || []} onClose={() => setGenOpen(false)} onDone={() => { setGenOpen(false); roster.reload(); }} setErr={setErr} />}
    </>
  );
}

function AddShift({ customerId, siteId, onClose, onDone, setErr }) {
  const [f, setF] = useState({ code: "", name: "", direction: "logout", is_night: true, rule_pack: "KA" });
  const save = async () => {
    try { await api("/etms/shifts", { method: "POST", body: { customer_id: customerId, site_id: siteId, ...f } }); onDone(); }
    catch (e) { setErr(e.message); }
  };
  return (
    <Modal title="New shift" onClose={onClose} actions={<button className="btn" style={{ background: "var(--indigo)" }} onClick={save}>Save</button>}>
      <div className="field-block"><label>Code</label><input className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></div>
      <div className="field-block"><label>Direction</label>
        <select className="input" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="login">Login</option><option value="logout">Logout</option><option value="both">Both</option></select>
      </div>
      <label className="chiprow" style={{ gap: 8, alignItems: "center" }}><input type="checkbox" checked={f.is_night} onChange={(e) => setF({ ...f, is_night: e.target.checked })} /> Night shift (women-safety rules apply)</label>
    </Modal>
  );
}

function GenerateRoster({ customerId, siteId, shifts, onClose, onDone, setErr }) {
  const [f, setF] = useState({ shift_id: shifts[0]?.id || "", direction: "logout", from: today(), to: plusDays(today(), 4) });
  const [res, setRes] = useState(null);
  const run = async () => {
    try {
      const emps = await api(`/etms/employees?customer_id=${customerId}&limit=200`);
      const employee_ids = (emps.employees || []).map((e) => e.id);
      const r = await api("/etms/roster/generate", { method: "POST", body: { customer_id: customerId, site_id: siteId, shift_id: Number(f.shift_id), direction: f.direction, from: f.from, to: f.to, employee_ids, weekdays: [1, 2, 3, 4, 5] } });
      setRes(r);
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title="Generate roster (Mon-Fri)" onClose={onClose}
      actions={res ? <button className="btn" style={{ background: "var(--indigo)" }} onClick={onDone}>Done</button> : <button className="btn" style={{ background: "var(--indigo)" }} onClick={run}>Generate</button>}>
      <div className="field-block"><label>Shift</label>
        <select className="input" value={f.shift_id} onChange={(e) => setF({ ...f, shift_id: e.target.value })}>{shifts.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}</select>
      </div>
      <div className="field-block"><label>Direction</label>
        <select className="input" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="login">Login</option><option value="logout">Logout</option></select>
      </div>
      <div className="chiprow" style={{ gap: 12 }}>
        <div className="field-block"><label>From</label><input type="date" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
        <div className="field-block"><label>To</label><input type="date" className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
      </div>
      <p className="sub">All active employees, weekdays only, skipping anyone on leave.</p>
      {res && <div className="card">Created {res.created} · Suppressed (leave) {res.suppressed} · Existing {res.existing}</div>}
    </Modal>
  );
}
