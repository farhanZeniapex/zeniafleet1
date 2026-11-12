import React, { useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { RentalPill, useRentalMaps, Kpi, fmtDate, rupees } from "./_shared.jsx";
import { TripPhotos } from "./_evidence.jsx";

export default function RentalReturns() {
  const maps = useRentalMaps();
  const [sel, setSel] = useState(null);
  const active = useAsync(() => api("/rental/bookings?status=active"), []);
  const overdue = useAsync(() => api("/rental/bookings?status=overdue"), []);
  const inspection = useAsync(() => api("/rental/bookings?status=inspection"), []);
  const onRent = [...(overdue.data?.bookings || []), ...(active.data?.bookings || [])];
  const returned = inspection.data?.bookings || [];
  const reloadAll = () => { active.reload(); overdue.reload(); inspection.reload(); };

  return (
    <>
      <div className="page-head">
        <div><h1>Returns &amp; Charges</h1><div className="sub">Bring the vehicle back, price the extras, settle against the deposit</div></div>
      </div>

      <div className="kpi-row" style={{ marginBottom: 16 }}>
        <Kpi value={active.data?.bookings?.length ?? "-"} label="On rent" />
        <Kpi value={overdue.data?.bookings?.length ?? "-"} label="Overdue" tone={overdue.data?.bookings?.length ? "danger" : undefined} />
        <Kpi value={returned.length} label="Awaiting settlement" tone={returned.length ? "good" : undefined} />
      </div>

      <h3>On rent</h3>
      {(active.loading || overdue.loading) && !onRent.length ? <div className="empty">Loading…</div> : !onRent.length ? <div className="empty">No vehicles are out right now.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Booking</th><th>Customer</th><th>Vehicle</th><th>Due back</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {onRent.map((b) => (
              <tr key={b.id}>
                <td><strong>{b.booking_no}</strong></td>
                <td>{maps.custLabel(b.customer_ref)}</td>
                <td>{maps.vehLabel(b.vehicle_id)}<div className="muted-sub">{maps.vehSub(b.vehicle_id)}</div></td>
                <td>{fmtDate(b.return_at)}</td>
                <td><RentalPill status={b.status} /></td>
                <td style={{ textAlign: "right" }}><button className="btn primary small" onClick={() => setSel(b)}>Return</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      <h3 style={{ marginTop: 20 }}>Awaiting settlement</h3>
      {!returned.length ? <div className="empty">Nothing to settle.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Booking</th><th>Customer</th><th>Vehicle</th><th>Returned</th><th></th></tr></thead>
          <tbody>
            {returned.map((b) => (
              <tr key={b.id}>
                <td><strong>{b.booking_no}</strong></td>
                <td>{maps.custLabel(b.customer_ref)}</td>
                <td>{maps.vehLabel(b.vehicle_id)}</td>
                <td>{fmtDate(b.actual_return_at)}</td>
                <td style={{ textAlign: "right" }}><button className="btn primary small" onClick={() => setSel(b)}>Settle</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {sel && <ReturnWizard booking={sel} maps={maps} onClose={() => setSel(null)} onDone={reloadAll} />}
    </>
  );
}

function ReturnWizard({ booking, maps, onClose, onDone }) {
  const [b, setB] = useState(booking);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [odo, setOdo] = useState("");
  const [fuel, setFuel] = useState(100);
  const [shots, setShots] = useState({ have: 0, min: 4 });
  const [charges, setCharges] = useState(null);
  const [extra, setExtra] = useState({ cleaning: 0, late: 0, delivery: 0, discount: 0 });
  const [worksheet, setWorksheet] = useState(null);
  const onRent = ["active", "overdue", "extension_requested"].includes(b.status);

  const doReturn = async () => {
    setErr(""); setBusy(true);
    try {
      const r = await api(`/rental/bookings/${b.id}/return`, { method: "POST", body: { odo_km: Number(odo), fuel_level: Number(fuel) } });
      setCharges(r.charges); setB({ ...b, status: "inspection" });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const doSettle = async () => {
    setErr(""); setBusy(true);
    try {
      const r = await api(`/rental/bookings/${b.id}/settle`, { method: "POST", body: { ...extra } });
      setWorksheet(r); setB({ ...b, status: "completed" }); onDone();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const up = (k) => (e) => setExtra({ ...extra, [k]: Number(e.target.value) });

  return (
    <Modal title={`${onRent ? "Return" : "Settle"} · ${b.booking_no}`} onClose={onClose} wide
      actions={worksheet ? <button className="btn" onClick={onClose}>Done</button> : null}>
      {err && <div className="error-note">{err}</div>}
      <div className="rental-grid2" style={{ marginBottom: 8 }}>
        <Field k="Customer" v={maps.custLabel(b.customer_ref)} />
        <Field k="Vehicle" v={maps.vehLabel(b.vehicle_id)} sub={maps.vehSub(b.vehicle_id)} />
        <Field k="Due back" v={fmtDate(b.return_at)} />
        <Field k="Deposit held" v={rupees(b.deposit_amount)} />
      </div>

      {onRent && !charges && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Return inspection</h3>
          <TripPhotos bookingId={b.id} stage="return" onCount={(have, min) => setShots({ have, min })} />
          <div className="chiprow" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginTop: 10 }}>
            <div className="field-block" style={{ marginBottom: 0, maxWidth: 160 }}><label className="field">Return odometer (km)</label><input type="number" className="input" value={odo} onChange={(e) => setOdo(e.target.value)} /></div>
            <div className="field-block" style={{ marginBottom: 0, maxWidth: 120 }}><label className="field">Fuel %</label><input type="number" min="0" max="100" className="input" value={fuel} onChange={(e) => setFuel(e.target.value)} /></div>
            <button className="btn primary" disabled={busy || !odo || shots.have < shots.min} onClick={doReturn}>{busy ? "Recording…" : "Record return"}</button>
          </div>
        </div>
      )}

      {charges && (
        <div className="card" style={{ borderLeft: "3px solid var(--info)" }}>
          <h3 style={{ marginTop: 0 }}>Return charges</h3>
          <div className="rental-grid2">
            <Field k="Extra km" v={rupees(charges.extra_km_charge)} />
            <Field k="Fuel adjustment" v={rupees(charges.fuel_adjustment)} />
            <Field k="Damages" v={rupees(charges.damage_total)} />
            <Field k="Total return charges" v={<strong>{rupees(charges.total_return_charges)}</strong>} />
          </div>
        </div>
      )}

      {!onRent && !worksheet && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Additional charges</h3>
          <div className="form-grid">
            {["cleaning", "late", "delivery", "discount"].map((k) => (
              <div className="field-block" key={k}><label className="field" style={{ textTransform: "capitalize" }}>{k}</label><input type="number" className="input" value={extra[k]} onChange={up(k)} /></div>
            ))}
          </div>
          <div className="actions" style={{ justifyContent: "flex-start" }}>
            <button className="btn primary" disabled={busy} onClick={doSettle}>{busy ? "Settling…" : "Settle & invoice"}</button>
          </div>
        </div>
      )}

      {worksheet && (
        <div className="card" style={{ borderLeft: "3px solid var(--ok)" }}>
          <h3 style={{ marginTop: 0 }}><span className="pill ok">Settled</span> Invoice {worksheet.invoice?.invoice_no}</h3>
          <div className="rental-grid2">
            <Field k="Taxable" v={rupees(worksheet.invoice?.taxable)} />
            <Field k="GST" v={rupees(worksheet.invoice?.gst)} />
            <Field k="Invoice total" v={<strong>{rupees(worksheet.invoice?.total)}</strong>} />
            <Field k="Deposit adjusted" v={rupees(worksheet.deposit?.adjusted)} />
            <Field k="Deposit refunded" v={rupees(worksheet.deposit?.refunded)} />
            <Field k="Balance due" v={<strong style={{ color: worksheet.balance_due > 0 ? "var(--bad)" : "var(--ok)" }}>{rupees(worksheet.balance_due)}</strong>} />
          </div>
          {worksheet.owner_settlements?.length ? <div className="muted-sub" style={{ marginTop: 8 }}>{worksheet.owner_settlements.length} owner payout(s) accrued.</div> : null}
        </div>
      )}
    </Modal>
  );
}

function Field({ k, v, sub }) {
  return <div className="field-ro"><label>{k}</label><div className="field-ro__v">{v}</div>{sub ? <div className="muted-sub">{sub}</div> : null}</div>;
}
