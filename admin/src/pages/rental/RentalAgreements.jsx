import React, { useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { RentalPill, useRentalMaps, Kpi, fmtDate, rupees } from "./_shared.jsx";
import { AgreementSigner } from "./_evidence.jsx";

// The standing terms a renter signs. Editable copy would live in settings; shown
// here so the desk and the renter read the same contract before signature.
const TERMS = [
  "The vehicle is rented for self-drive use only; the named driver on the KYC is the sole authorised driver.",
  "A valid driving licence and government ID are mandatory and were verified at booking.",
  "The security deposit is held against damage, traffic challans and fuel/KM overages, and refunded after inspection.",
  "Kilometres beyond the included allowance are billed at the rate-plan extra-km rate.",
  "Fuel is returned per the vehicle's fuel policy; shortfalls are adjusted from the deposit.",
  "Traffic offences during the rental are the renter's liability and recovered under the e-challan process.",
  "The vehicle must be returned at the agreed time and place; late return is charged per day begun.",
];

export default function RentalAgreements() {
  const maps = useRentalMaps();
  const [sel, setSel] = useState(null);
  const ready = useAsync(() => api("/rental/bookings?status=ready"), []);
  const active = useAsync(() => api("/rental/bookings?status=active"), []);
  const confirmed = useAsync(() => api("/rental/bookings?status=confirmed"), []);
  const pending = [...(ready.data?.bookings || []), ...(confirmed.data?.bookings || [])];
  const onContract = active.data?.bookings || [];

  return (
    <>
      <div className="page-head">
        <div><h1>Rental Agreements</h1><div className="sub">The contract each renter signs before the keys change hands</div></div>
      </div>

      <div className="kpi-row" style={{ marginBottom: 16 }}>
        <Kpi value={pending.length} label="Awaiting signature" tone={pending.length ? "danger" : undefined} />
        <Kpi value={onContract.length} label="Live contracts" tone="good" />
      </div>

      <h3>Awaiting signature</h3>
      {(ready.loading || confirmed.loading) && !pending.length ? <div className="empty">Loading…</div> : !pending.length ? <div className="empty">No contracts waiting to be signed.</div> : (
        <AgTable rows={pending} maps={maps} onOpen={setSel} cta="Review and sign" />
      )}

      <h3 style={{ marginTop: 20 }}>Live contracts</h3>
      {!onContract.length ? <div className="empty">No live contracts.</div> : (
        <AgTable rows={onContract} maps={maps} onOpen={setSel} cta="View" />
      )}

      {sel && <AgreementModal booking={sel} maps={maps} onClose={() => setSel(null)} onSigned={() => { ready.reload(); confirmed.reload(); active.reload(); }} />}
    </>
  );
}

function AgTable({ rows, maps, onOpen, cta }) {
  return (
    <div className="table-wrap"><table className="table">
      <thead><tr><th>Booking</th><th>Renter</th><th>Vehicle</th><th>Period</th><th>Status</th><th></th></tr></thead>
      <tbody>
        {rows.map((b) => (
          <tr key={b.id}>
            <td><strong>{b.booking_no}</strong></td>
            <td>{maps.custLabel(b.customer_ref)}</td>
            <td>{maps.vehLabel(b.vehicle_id)}<div className="muted-sub">{maps.vehSub(b.vehicle_id)}</div></td>
            <td>{fmtDate(b.pickup_at)} → {fmtDate(b.return_at)}</td>
            <td><RentalPill status={b.status} /></td>
            <td style={{ textAlign: "right" }}><button className="btn primary small" onClick={() => onOpen(b)}>{cta}</button></td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function AgreementModal({ booking, maps, onClose, onSigned }) {
  // The renter signs with a one-time code on their own phone; the office never
  // types a signature (the server refuses one, ADMIN_CANNOT_SIGN).
  return (
    <Modal title={`Agreement · ${booking.booking_no}`} onClose={onClose} wide
      actions={<button className="btn" onClick={onClose}>Close</button>}>
      <div className="rental-grid2" style={{ marginBottom: 8 }}>
        <Field k="Renter" v={maps.custLabel(booking.customer_ref)} sub={maps.custPhone(booking.customer_ref)} />
        <Field k="Vehicle" v={maps.vehLabel(booking.vehicle_id)} sub={maps.vehSub(booking.vehicle_id)} />
        <Field k="Period" v={`${fmtDate(booking.pickup_at)} → ${fmtDate(booking.return_at)}`} />
        <Field k="Deposit" v={rupees(booking.deposit_amount)} />
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Terms of the rental</h3>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7, color: "var(--ink-soft)", fontSize: 13 }}>
          {TERMS.map((t, i) => <li key={i}>{t}</li>)}
        </ol>
      </div>

      <div className="card" style={{ marginTop: 8 }}>
        <h3 style={{ marginTop: 0 }}>Renter's signature</h3>
        {booking.customer_ref
          ? <AgreementSigner bookingId={booking.id} renterName={maps.custLabel(booking.customer_ref)} onSigned={onSigned} />
          : <div className="muted-sub">Add the renter to this booking first. A walk-in without a renter on file cannot sign.</div>}
      </div>
    </Modal>
  );
}

function Field({ k, v, sub }) {
  return <div className="field-ro"><label>{k}</label><div className="field-ro__v">{v}</div>{sub ? <div className="muted-sub">{sub}</div> : null}</div>;
}
