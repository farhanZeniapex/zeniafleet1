import React, { useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { RentalPill, useRentalMaps, Kpi, fmtDate, rupees } from "./_shared.jsx";
import { AgreementSigner, TripPhotos } from "./_evidence.jsx";

const DEPOSIT_METHODS = ["cash", "upi", "card", "bank_transfer", "hold"];

export default function RentalHandover() {
  const maps = useRentalMaps();
  const [sel, setSel] = useState(null);
  const confirmed = useAsync(() => api("/rental/bookings?status=confirmed"), []);
  const ready = useAsync(() => api("/rental/bookings?status=ready"), []);
  const rows = [...(ready.data?.bookings || []), ...(confirmed.data?.bookings || [])];

  const reloadAll = () => { confirmed.reload(); ready.reload(); };

  return (
    <>
      <div className="page-head">
        <div><h1>Handover &amp; Inspection</h1><div className="sub">Verify KYC, the renter signs by code, hold the deposit, take photos, then hand over</div></div>
      </div>

      <div className="kpi-row" style={{ marginBottom: 16 }}>
        <Kpi value={ready.data?.bookings?.length ?? "-"} label="Ready for handover" tone={ready.data?.bookings?.length ? "good" : undefined} />
        <Kpi value={confirmed.data?.bookings?.length ?? "-"} label="Confirmed (upcoming)" />
      </div>

      {(confirmed.loading || ready.loading) && !rows.length ? <div className="empty">Loading…</div> : !rows.length ? <div className="empty">Nothing waiting for handover.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Booking</th><th>Customer</th><th>Vehicle</th><th>Pickup</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td><strong>{b.booking_no}</strong></td>
                <td>{maps.custLabel(b.customer_ref)}<div className="muted-sub">{maps.custPhone(b.customer_ref)}</div></td>
                <td>{maps.vehLabel(b.vehicle_id)}<div className="muted-sub">{maps.vehSub(b.vehicle_id)}</div></td>
                <td>{fmtDate(b.pickup_at)}</td>
                <td><RentalPill status={b.status} /></td>
                <td style={{ textAlign: "right" }}><button className="btn primary small" onClick={() => setSel(b)}>Prepare handover</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {sel && <HandoverWizard booking={sel} maps={maps} onClose={() => setSel(null)} onDone={() => { setSel(null); reloadAll(); }} />}
    </>
  );
}

function HandoverWizard({ booking, maps, onClose, onDone }) {
  const [b, setB] = useState(booking);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [signedBy] = useState(maps.custLabel(booking.customer_ref)); // inspection sign-off name, not the agreement
  const [agreed, setAgreed] = useState(false);
  const [shots, setShots] = useState({ have: 0, min: 4 });
  const [depAmt, setDepAmt] = useState(booking.deposit_amount || "");
  const [depMethod, setDepMethod] = useState("upi");
  const [odo, setOdo] = useState("");
  const [fuel, setFuel] = useState(100);

  const elig = useAsync(() => (b.customer_ref ? api(`/rental/customers/${b.customer_ref}/eligibility?date=${(b.pickup_at || "").slice(0, 10)}`) : Promise.resolve({ eligible: false, blockers: ["No customer on this booking"] })), [b.customer_ref, b.id]);
  const insp = useAsync(() => api(`/rental/bookings/${b.id}/inspections`), [b.id]);
  const agreements = insp; // inspections list also drives the "done" view after handover

  const step = async (name, fn) => { setErr(""); setBusy(name); try { const r = await fn(); if (r?.booking) setB(r.booking); return r; } catch (e) { setErr(e.message); throw e; } finally { setBusy(""); } };
  const markReady = () => step("ready", () => api(`/rental/bookings/${b.id}/transition`, { method: "POST", body: { to: "ready" } }));
  const hold = () => step("dep", () => api(`/rental/bookings/${b.id}/deposit`, { method: "POST", body: { amount: Number(depAmt), method: depMethod } }));
  const handover = () => step("ho", () => api(`/rental/bookings/${b.id}/handover`, { method: "POST", body: { odo_km: Number(odo), fuel_level: Number(fuel), signed_by: signedBy } }))
    .then(() => { insp.reload(); onDone(); });

  const eligible = elig.data?.eligible;
  const done = b.status === "active";

  return (
    <Modal title={`Handover · ${b.booking_no}`} onClose={onClose} wide>
      {err && <div className="error-note">{err}</div>}
      <div className="rental-grid2" style={{ marginBottom: 8 }}>
        <Field k="Customer" v={maps.custLabel(b.customer_ref)} sub={maps.custPhone(b.customer_ref)} />
        <Field k="Vehicle" v={maps.vehLabel(b.vehicle_id)} sub={maps.vehSub(b.vehicle_id)} />
        <Field k="Pickup" v={fmtDate(b.pickup_at)} />
        <Field k="Status" v={<RentalPill status={b.status} />} />
      </div>

      {done ? (
        <div className="card" style={{ borderLeft: "3px solid var(--ok)" }}>
          <span className="pill ok">Handed over</span> Vehicle is now on rent.
          {(insp.data?.inspections || []).filter((i) => i.kind === "handover").map((i) => (
            <div key={i.id} className="muted-sub" style={{ marginTop: 6 }}>Odometer {i.odo_km} km · fuel {i.fuel_level}%</div>
          ))}
        </div>
      ) : (
        <ol className="ho-steps">
          <Step n={1} title="Eligibility (KYC · DL · age)" done={eligible}>
            {elig.loading ? <span className="muted-sub">Checking…</span> : eligible
              ? <span className="pill ok">Cleared</span>
              : <div>{(elig.data?.blockers || []).map((x, i) => <span key={i} className="pill bad" style={{ marginRight: 6 }}>{x}</span>)}<div className="muted-sub" style={{ marginTop: 6 }}>Resolve KYC on the Customers screen, then reopen.</div></div>}
          </Step>

          <Step n={2} title="Mark ready" done={b.status === "ready" || b.status === "active"}>
            {b.status === "confirmed"
              ? <button className="btn small" disabled={busy} onClick={markReady}>{busy === "ready" ? "…" : "Mark ready for handover"}</button>
              : <span className="pill ok">Ready</span>}
          </Step>

          <Step n={3} title="Rental agreement" done={agreed}>
            {b.customer_ref
              ? <AgreementSigner bookingId={b.id} renterName={maps.custLabel(b.customer_ref)} disabled={b.status !== "ready"} onStatus={setAgreed} />
              : <div className="muted-sub">No renter on this booking, so nobody can sign. Add the renter first.</div>}
          </Step>

          <Step n={4} title="Security deposit" done={false}>
            <div className="chiprow" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
              <div className="field-block" style={{ marginBottom: 0, maxWidth: 140 }}><label className="field">Amount</label><input type="number" className="input" value={depAmt} onChange={(e) => setDepAmt(e.target.value)} /></div>
              <div className="field-block" style={{ marginBottom: 0, maxWidth: 160 }}><label className="field">Method</label><select className="input" value={depMethod} onChange={(e) => setDepMethod(e.target.value)}>{DEPOSIT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
              <button className="btn small" disabled={busy || b.status !== "ready"} onClick={hold}>{busy === "dep" ? "…" : "Hold deposit"}</button>
            </div>
          </Step>

          <Step n={5} title="Photos, odometer and fuel" done={false}>
            <TripPhotos bookingId={b.id} stage="handover" disabled={!["confirmed", "ready"].includes(b.status)} onCount={(have, min) => setShots({ have, min })} />
            <div className="chiprow" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginTop: 10 }}>
              <div className="field-block" style={{ marginBottom: 0, maxWidth: 140 }}><label className="field">Odometer (km)</label><input type="number" className="input" value={odo} onChange={(e) => setOdo(e.target.value)} /></div>
              <div className="field-block" style={{ marginBottom: 0, maxWidth: 140 }}><label className="field">Fuel %</label><input type="number" min="0" max="100" className="input" value={fuel} onChange={(e) => setFuel(e.target.value)} /></div>
              <button className="btn primary small" disabled={busy || b.status !== "ready" || !eligible || !odo || shots.have < shots.min} onClick={handover}>{busy === "ho" ? "Handing over…" : "Complete handover"}</button>
            </div>
            <div className="muted-sub" style={{ marginTop: 6 }}>Handover checks everything again on the server: eligibility, the renter's signature, the deposit, the odometer, the fuel level and at least {shots.min} photos.</div>
          </Step>
        </ol>
      )}
    </Modal>
  );
}

function Step({ n, title, done, children }) {
  return (
    <li className="ho-step">
      <div className="ho-step__hd"><span className={`ho-step__n${done ? " ho-step__n--done" : ""}`}>{done ? "✓" : n}</span><strong>{title}</strong></div>
      <div className="ho-step__body">{children}</div>
    </li>
  );
}

function Field({ k, v, sub }) {
  return <div className="field-ro"><label>{k}</label><div className="field-ro__v">{v}</div>{sub ? <div className="muted-sub">{sub}</div> : null}</div>;
}
