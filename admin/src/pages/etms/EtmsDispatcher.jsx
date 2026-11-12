import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { useCustomer, CustomerBar, statusPill } from "./_shared.jsx";

const today = () => new Date().toISOString().slice(0, 10);

export default function EtmsDispatcher() {
  const cust = useCustomer();
  const [date, setDate] = useState(today());
  const [open, setOpen] = useState(null);
  const [err, setErr] = useState("");
  const sites = useAsync(() => (cust.customerId ? api(`/etms/sites?customer_id=${cust.customerId}`) : Promise.resolve({ sites: [] })), [cust.customerId]);
  const siteId = sites.data?.sites?.[0]?.id;
  const trips = useAsync(() => (siteId ? api(`/etms/trips?site_id=${siteId}&ride_date=${date}`) : Promise.resolve({ trips: [] })), [siteId, date]);

  const live = (trips.data?.trips || []).filter((t) => ["dispatched", "arriving", "on_trip", "allocated"].includes(t.status));

  const act = async (fn) => { try { await fn(); trips.reload(); if (open) reloadDetail(open); } catch (e) { setErr(e.message); } };
  const [detail, setDetail] = useState(null);
  const reloadDetail = async (id) => { const r = await api(`/etms/trips/${id}`); setDetail(r.trip); };
  const openTrip = async (id) => { setOpen(id); await reloadDetail(id); };

  return (
    <>
      <div className="page-head"><div><h1>Dispatcher Tower</h1><div className="sub">Start · OTP boarding · no-show · close</div></div></div>
      <CustomerBar {...cust}>
        <div className="field-block" style={{ marginBottom: 0 }}><label>Date</label><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </CustomerBar>
      {err && <div className="error-note">{err}</div>}

      {!live.length ? <div className="empty">No live trips.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>#</th><th>Status</th><th>Seats</th><th>Driver</th><th></th></tr></thead>
          <tbody>
            {live.map((t) => (
              <tr key={t.id}>
                <td>{t.id}</td><td>{statusPill(t.status)}</td><td>{t.seats_filled}</td><td>{t.driver_id || "-"}</td>
                <td style={{ textAlign: "right" }}>
                  <button className="btn small" onClick={() => openTrip(t.id)}>Open</button>
                  {t.status === "dispatched" && <button className="btn small" style={{ background: "var(--indigo)", marginLeft: 6 }} onClick={() => act(() => api(`/etms/trips/${t.id}/start`, { method: "POST", body: {} }))}>Start</button>}
                  {t.status === "on_trip" && <button className="btn small" style={{ marginLeft: 6 }} onClick={() => act(() => api(`/etms/trips/${t.id}/end`, { method: "POST", body: {} }))}>End</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {open && detail && detail.id === open && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="page-head" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>Trip #{detail.id} manifest</h3>
            <button className="btn small" onClick={() => { setOpen(null); setDetail(null); }}>Close</button>
          </div>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>#</th><th>Stop</th><th>OTP</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {(detail.etms_trip_stops || []).sort((a, b) => a.seq - b.seq).map((s) => (
                <tr key={s.id}>
                  <td>{s.seq}</td>
                  <td>{s.point_addr || "-"}</td>
                  {/* QA-2026-11 P0-9: the console never sees the boarding code; the passenger reads it out */}
                  <td>{s.otp_issued ? "Issued" : "-"}</td>
                  <td>{statusPill(s.boarding_status)}</td>
                  <td style={{ textAlign: "right" }}>
                    {s.boarding_status === "pending" && <>
                      <button className="btn small" disabled={!s.otp_issued || !["dispatched", "on_trip"].includes(detail.status)} title={s.otp_issued ? "Enter the code the passenger reads out" : "Dispatch the trip to issue boarding codes"} onClick={() => { const otp = window.prompt("Boarding OTP read out by the passenger"); if (otp) act(() => api(`/etms/stops/${s.id}/board`, { method: "POST", body: { otp: otp.trim() } })); }}>Board</button>
                      <button className="btn small" style={{ marginLeft: 6 }} onClick={() => act(() => api(`/etms/stops/${s.id}/no-show`, { method: "POST", body: { reason: "not at pickup" } }))}>No-show</button>
                    </>}
                    {s.boarding_status === "boarded" && <button className="btn small" onClick={() => act(() => api(`/etms/stops/${s.id}/drop`, { method: "POST", body: {} }))}>Drop</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}
    </>
  );
}
