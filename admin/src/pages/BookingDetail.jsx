import React, { useState, useEffect, useMemo } from "react";
import { useParams, Link } from "react-router-dom";
import { api, inr, TRIP_TYPES } from "../api.js";
import { BookingStatusPill, PaymentPill, Modal, useAsync, WaLink, MobileField, MOBILE_LABEL } from "../components/bits.jsx";
import Communications from "../components/Communications.jsx";
import Lifecycle from "../components/Lifecycle.jsx";
import { DriverPicker, VehiclePicker, ClashConfirm, needsAck } from "../components/AllotPickers.jsx";

/** "Outstation · Round trip": the two facts the desk is asked for first. */
export function tripTypeLabel(b) {
  const base = TRIP_TYPES[Number(b.trip_type)] || `Type ${b.trip_type}`;
  if (Number(b.trip_type) !== 3) return base;
  return `${base} · ${Number(b.is_round_trip) === 1 ? "Round trip" : "One way"}`;
}

const dt = (v) => (v ? String(v).replace("T", " ").slice(0, 16) : "-");
const day = (v) => (v ? String(v).slice(0, 10) : "-");

const REFUND_TONE = {
  pending_approval: "warn", approved: "accent", processed: "ok", settled: "ok", rejected: "bad",
};
const REFUND_LABEL = {
  pending_approval: "Awaiting approval", approved: "Approved: not sent", processed: "Sent to bank",
  settled: "Refunded", rejected: "Refused",
};

/**
 * The booking's life as steps, from the data it already carries: booked, paid,
 * driver and cab allotted, trip completed, customer paid in full, driver paid.
 * A website booking has no duty slip or tax invoice of its own (the payment
 * receipt is its paper), so those steps are not shown rather than shown empty.
 */
function bookingSteps(b) {
  const settles = [...(b.trip_bookings_offline_payment_settlements || [])].sort((x, y) => new Date(x.created_at) - new Date(y.created_at));
  // newest first, so the first match is the latest time it happened
  const said = (re) => (b.booking_histories || []).find((h) => re.test(h.message || "")) || {};
  const paid = Number(b.payment_amount) || 0;
  const total = Number(b.grand_total) || 0;
  const done = Number(b.status) === 3;
  const fin = said(/Trip has been Completed/i);
  const owed = Number(b.driver_amount) || 0;
  const gave = Number(b.driver_paid) || 0;
  return [
    { key: "booked", label: "Booked", done: true, at: b.created_at, note: b.source || null },
    { key: "paid", label: "Payment received", done: paid > 0 || ["PAID", "PARTIAL"].includes(String(b.payment_status || "").toUpperCase()),
      at: settles[0]?.created_at, note: total ? `${inr(paid)} of ${inr(total)}` : null },
    { key: "allot", label: "Driver & cab allotted", done: !!b.assign_driver_id, at: b.assigned_at, by: b.assigned_by,
      note: b.driver ? `${b.driver.name}${b.fleet_vehicle ? ` · ${b.fleet_vehicle.registration_number}` : " · no cab yet"}` : null },
    { key: "trip", label: "Trip completed", done, at: fin.created_at, by: fin.login_user },
    { key: "collected", label: "Customer paid in full", done: total > 0 && paid >= total - 0.5,
      at: total > 0 && paid >= total - 0.5 ? settles[settles.length - 1]?.created_at : null,
      note: total > 0 && paid < total - 0.5 ? `${inr(total - paid)} still due` : null },
    { key: "driver_paid", label: "Driver paid", done: owed > 0 && gave >= owed - 0.5, at: b.driver_payout_at, by: b.driver_payout_by,
      note: owed ? `${inr(gave)} of ${inr(owed)}` : null },
  ];
}

export default function BookingDetail() {
  const { id } = useParams();
  const { loading, data, error, reload } = useAsync(() => api(`/bookings/${id}`), [id]);
  const [assignOpen, setAssignOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editNote, setEditNote] = useState(null);   // what the last edit changed, and any clash
  const [assignWarn, setAssignWarn] = useState([]); // QA-2026-11 T67: lapsed papers on the cab or driver just allotted
  const [settleOpen, setSettleOpen] = useState(false);
  const [driverPayOpen, setDriverPayOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  if (loading) return <div className="empty">Loading booking…</div>;
  if (error && !data) return <div className="error-note">{error}</div>;
  const b = data.booking;
  const breakdown = data.breakdown;
  const refunds = b.booking_refunds || [];
  const canApprove = data.can_approve_refund;

  const act = async (fn) => {
    setBusy(true); setActionError("");
    try { await fn(); await reload(); }
    catch (err) { setActionError(err.message); }
    finally { setBusy(false); }
  };
  const setStatus = (status, extra = {}) =>
    act(() => api(`/bookings/${b.id}/assigned_driver`, { method: "POST", body: { status, ...extra } }));

  const paid = b.payment_amount || 0;
  const balance = Math.max(0, (b.grand_total || 0) - paid);
  const cancelled = Number(b.status) === 4;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{b.order_id} <BookingStatusPill status={b.status} /></h1>
          <div className="sub">
            {tripTypeLabel(b)} · created {dt(b.created_at)}
            {b.visitor_id ? ` · from enquiry #${b.visitor_id}` : ""} · <span className="pill muted">{b.source}</span>
          </div>
        </div>
        <Link to="/bookings" className="btn ghost small">← All bookings</Link>
      </div>

      {actionError && <div className="error-note" style={{ marginBottom: 14 }}>{actionError}</div>}
      {error && <div className="error-note" style={{ marginBottom: 14 }}>Showing the last loaded copy: {error}</div>}

      <Lifecycle steps={bookingSteps(b)} stop={cancelled ? { label: "Cancelled", note: b.reason || null } : null} />
      {assignWarn.length > 0 && (
        <div className="ap-clash" style={{ margin: "10px 0", display: "block" }}>
          <b>Allotted with lapsed papers:</b>
          <ul style={{ margin: "6px 0 0" }}>{assignWarn.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      {editNote && (
        <div className={editNote.clashes?.length ? "ap-clash" : "pill ok"} style={{ margin: "10px 0", display: editNote.clashes?.length ? "block" : "inline-block" }}>
          {editNote.changed?.length ? `Changed: ${editNote.changed.join("; ")}.` : "Nothing changed."}
          {editNote.clashes?.length > 0 && (
            <ul style={{ margin: "6px 0 0" }}>
              {editNote.clashes.map((c) => <li key={`${c.who}${c.kind}${c.id}`}>The allotted {c.who} is also on {c.ref} on {c.date}{c.time ? ` at ${c.time}` : ""}: re-assign or move that trip.</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="card">
        <div className="detail-grid">
          <div className="item"><div className="k">Route</div><div className="v">{b.pickup_address}{b.drop_address ? ` → ${b.drop_address}` : ""}</div></div>
          <div className="item"><div className="k">Trip type</div><div className="v">{tripTypeLabel(b)}</div></div>
          <div className="item">
            <div className="k">Travel</div>
            <div className="v">
              {day(b.booked_date)} {String(b.booked_time || "").slice(0, 5)}
              {Number(b.is_round_trip) === 1 && (
                <div style={{ fontSize: 12, color: "var(--ink-faint)" }}>returns {day(b.return_date)}</div>
              )}
            </div>
          </div>
          <div className="item"><div className="k">Distance</div><div className="v">{b.KM ? `${b.KM} km` : "-"}</div></div>
          <div className="item"><div className="k">Customer</div><div className="v">{b.first_name ? `${b.first_name} ${b.last_name || ""}` : "-"}</div></div>
          <div className="item">
            <div className="k">Phone</div>
            <div className="v">
              {b.phone_number || "-"}
              <WaLink phone={b.phone_number} />
            </div>
          </div>
          <div className="item"><div className="k">Vehicle class</div><div className="v">{b.vehicle_type?.name || "-"}</div></div>
        </div>

        <div className="section-title">Money</div>
        <div className="detail-grid">
          <div className="item"><div className="k">Grand total</div><div className="v">{b.grand_total == null ? <span className="pill bad">not recorded</span> : inr(b.grand_total)}</div></div>
          <div className="item"><div className="k">GST</div><div className="v">{b.GST ? `${b.GST}% · ${inr(b.GSTCalculate)}` : "-"}</div></div>
          <div className="item"><div className="k">Advance</div><div className="v">{b.advance_booking ? `${b.advance_booking}% · ${inr(b.advance_booking_amount)}` : "-"}</div></div>
          <div className="item"><div className="k">Received</div><div className="v" style={{ color: "var(--ok)", fontWeight: 800 }}>{inr(paid)}</div></div>
          {/* Green when nothing is outstanding, red when it is: the one number
              the desk scans for before a driver is sent. */}
          <div className="item">
            <div className="k">Balance pending</div>
            <div className="v" style={{ color: balance > 0.5 ? "var(--bad, #c0392b)" : "var(--ok)", fontWeight: 800 }}>
              {balance > 0.5 ? `${inr(balance)} due` : "Nothing pending"}
            </div>
          </div>
          <div className="item"><div className="k">Payment status</div><div className="v"><PaymentPill status={b.payment_status} /></div></div>
        </div>

        <PaymentReference bookingId={b.id} refs={data.payment_refs || []} />

        <div className="section-title">Dispatch</div>
        {b.driver || b.fleet_vehicle ? (
          <DriverPanel b={b} ledger={data.driver_ledger} onPay={cancelled ? null : () => setDriverPayOpen(true)} disabled={busy} />
        ) : (
          <div className="empty" style={{ textAlign: "left", padding: "10px 2px" }}>
            No driver or cab allotted yet.
          </div>
        )}

        <div className="actions" style={{ display: "flex", gap: 10, marginTop: 22, flexWrap: "wrap" }}>
          {[1, 2].includes(Number(b.status)) && (
            <button className="btn" onClick={() => setAssignOpen(true)} disabled={busy}>
              {Number(b.status) === 2 ? "Re-assign driver" : "Assign driver & cab"}
            </button>
          )}
          {Number(b.status) === 2 && (
            <button className="btn" disabled={busy} onClick={() => setStatus(3)}>Mark completed</button>
          )}
          {Number(b.status) === 2 && (
            <button className="btn ghost" disabled={busy} onClick={() => setStatus(1)}>Un-assign</button>
          )}
          {[1, 2].includes(Number(b.status)) && (
            <button className="btn ghost" disabled={busy} onClick={() => setEditOpen(true)}>Edit booking</button>
          )}
          {/* Recording a payment against a cancelled trip is never the right
              move: the money question there is a refund, not a receipt. */}
          {!cancelled && (
            <button className="btn ghost" onClick={() => setSettleOpen(true)} disabled={busy}>Record payment</button>
          )}
          {![3, 4].includes(Number(b.status)) && (
            <button className="btn danger" disabled={busy} onClick={() => setCancelOpen(true)}>Cancel booking</button>
          )}
        </div>
      </div>

      {(cancelled || refunds.length > 0) && (
        <RefundPanel booking={b} refunds={refunds} canApprove={canApprove} onDone={reload} />
      )}

      <FareBreakdown b={b} breakdown={breakdown} />

      <Communications entityType="booking" entityId={b.id} title="Communications: this trip" />

      <div className="section-title">Settlement history</div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>When</th><th>Mode</th><th>Reference / paid by</th><th>Amount</th></tr></thead>
          <tbody>
            {(b.trip_bookings_offline_payment_settlements || []).map((s) => (
              <tr key={s.id}>
                <td className="num">{dt(s.created_at)}</td>
                <td><span className="pill muted">{s.payment_mode}</span></td>
                <td className="small mono">{s.reference_text || <span className="cmut">-</span>}</td>
                <td className="num">{inr(s.amount)}</td>
              </tr>
            ))}
            {!(b.trip_bookings_offline_payment_settlements || []).length && <tr><td colSpan="4" className="empty">No payments recorded.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="section-title">Activity history</div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>When</th><th>Event</th><th>By</th></tr></thead>
          <tbody>
            {(b.booking_histories || []).map((h) => (
              <tr key={h.id}>
                <td className="num" style={{ whiteSpace: "nowrap" }}>{dt(h.created_at)}</td>
                <td>{h.message}</td>
                <td>{h.login_user || "-"}</td>
              </tr>
            ))}
            {!(b.booking_histories || []).length && <tr><td colSpan="3" className="empty">No activity yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {assignOpen && <AssignModal booking={b} onClose={() => setAssignOpen(false)} onDone={(r) => { setAssignOpen(false); setAssignWarn(r?.warnings || []); reload(); }} />}
      {editOpen && <EditBookingModal booking={b} onClose={() => setEditOpen(false)} onDone={(r) => { setEditOpen(false); setEditNote(r); reload(); }} />}
      {settleOpen && <SettleModal booking={b} suggestedBalance={balance} canOverpay={canApprove} onClose={() => setSettleOpen(false)} onDone={() => { setSettleOpen(false); reload(); }} />}
      {driverPayOpen && <DriverPayModal booking={b} ledger={data.driver_ledger} onClose={() => setDriverPayOpen(false)} onDone={() => { setDriverPayOpen(false); reload(); }} />}
      {cancelOpen && <CancelModal booking={b} canApprove={canApprove} onClose={() => setCancelOpen(false)} onDone={() => { setCancelOpen(false); reload(); }} />}
    </>
  );
}

/**
 * Everything about the person driving this trip, and what they are owed.
 *
 * `driver_amount` on its own is not settleable: the question at payout time is
 * always "how much of this has already gone out", so the advance and the derived
 * balance sit next to it rather than in a separate screen.
 */
const TERMS_LABEL = {
  on_completion: "Full payment on completion",
  advance_balance: "Advance now, balance on completion",
  monthly: "Monthly settlement",
  vendor_credit: "Billed to the vendor on credit",
};

const DRIVER_PAY_TONE = { paid: "ok", part_paid: "warn", unpaid: "bad", no_terms: "muted" };
const DRIVER_PAY_LABEL = { paid: "Paid in full", part_paid: "Part paid", unpaid: "Not paid", no_terms: "No amount set" };

function DriverPanel({ b, ledger, onPay, disabled }) {
  // The ledger is computed server-side (margin with the grand-total→received
  // fallback, paid-vs-owed) so the panel never re-derives money and drifts.
  const L = ledger || {};
  const amount = L.amount ?? (b.driver_amount == null ? null : Number(b.driver_amount));
  const owed = L.owed ?? 0;
  const margin = L.margin;
  const marginPct = L.margin_pct;

  return (
    <div className="driver-box">
      <div className="driver-box__head">
        <span className="driver-box__avatar">{(b.driver?.name || "?").slice(0, 1).toUpperCase()}</span>
        <div style={{ flex: 1 }}>
          <b>{b.driver?.name || "Driver not set"}</b>
          <div className="cmut">
            {b.assigned_mobile_number || b.driver?.phone_number || "no number"}
            {b.driver?.home_city ? ` · ${b.driver.home_city}` : ""}
            {b.driver?.home_state ? `, ${b.driver.home_state}` : ""}
          </div>
        </div>
        {L.status && amount > 0 && (
          <span className={`pill ${DRIVER_PAY_TONE[L.status]}`} style={{ marginRight: 8 }}>{DRIVER_PAY_LABEL[L.status]}</span>
        )}
        {(b.assigned_mobile_number || b.driver?.phone_number) && (
          <WaLink
            phone={b.assigned_mobile_number || b.driver.phone_number}
            label="Message driver"
            text={`Trip ${b.order_id}: ${b.pickup_address || ""} to ${b.drop_address || ""} on ${day(b.booked_date)} at ${String(b.booked_time || "").slice(0, 5)}.`}
          />
        )}
      </div>

      <div className="detail-grid">
        <div className="item"><div className="k">Cab</div><div className="v">{b.fleet_vehicle ? `${b.fleet_vehicle.registration_number}` : "Not assigned"}<div className="cmut">{b.fleet_vehicle?.brand_model || ""}</div></div></div>
        <div className="item"><div className="k">Licence</div><div className="v">{b.driver?.licence_number || "-"}</div></div>
        <div className="item"><div className="k">Payment terms</div><div className="v">{TERMS_LABEL[b.driver_terms] || "Not set"}</div></div>
        <div className="item"><div className="k">Driver amount</div><div className="v">{amount == null ? "-" : inr(amount)}</div></div>
        <div className="item"><div className="k">Advance promised</div><div className="v">{L.advance > 0 ? inr(L.advance) : "None"}</div></div>
        <div className="item"><div className="k">Paid to driver</div><div className="v" style={{ color: L.paid > 0 ? "var(--ok)" : "var(--ink-faint)", fontWeight: 700 }}>{inr(L.paid || 0)}</div></div>
        <div className="item">
          <div className="k">Still owed to driver</div>
          <div className="v" style={{ color: owed > 0.5 ? "var(--bad, #c0392b)" : "var(--ok)", fontWeight: 800 }}>
            {amount == null ? "-" : owed > 0.5 ? inr(owed) : "Settled"}
          </div>
        </div>
        <div className="item">
          <div className="k">Margin on this trip</div>
          <div className="v">
            {margin == null ? "-" : (
              <span style={{ color: margin >= 0 ? "var(--ok)" : "var(--bad, #c0392b)", fontWeight: 800 }}>
                {inr(margin)}{marginPct != null ? ` · ${marginPct}%` : ""}
              </span>
            )}
            {/* Says which figure the margin is measured against, because on a
                booking with no grand total it is received, not the sell price. */}
            {margin != null && (
              <div className="cmut">
                {L.margin_basis === "received" ? "vs received (no grand total on file)" : "vs grand total"}
              </div>
            )}
          </div>
        </div>
        <div className="item"><div className="k">Allotted</div><div className="v">{dt(b.assigned_at)}<div className="cmut">{b.assigned_by || ""}</div></div></div>
      </div>

      {/* How the driver was actually paid, when there is a payout on record. */}
      {L.last_ref && (
        <div className="payref" style={{ marginTop: 12 }}>
          <div className="payref__row">
            <span className="cmut">Last payout · </span>
            <span className="pill muted">{L.last_mode}</span>
            <span className="mono" style={{ marginLeft: 8 }}>{L.last_ref}</span>
            <span className="cmut"> · {dt(L.last_at)}</span>
          </div>
        </div>
      )}

      {(b.driver_notes || b.reason) && (
        <div className="driver-box__note">
          {b.driver_notes && <div><b>Driver note:</b> {b.driver_notes}</div>}
          {b.reason && <div><b>Trip note:</b> {b.reason}</div>}
        </div>
      )}

      {/* Pay the driver, the mirror of Record payment: only when money is owed,
          and never on a cancelled trip (QA-2026-11 T38: onPay is null there). */}
      {onPay && b.assign_driver_id && amount > 0 && owed > 0.005 && (
        <div className="row-actions" style={{ marginTop: 12 }}>
          <button className="btn small" onClick={onPay} disabled={disabled}>Record driver payment</button>
          <span className="cmut">{inr(owed)} still owed · pay by cash, UPI, bank transfer or RazorpayX</span>
        </div>
      )}
    </div>
  );
}

/** The gateway's own record: fetched on demand because the desk rarely needs it. */
function PaymentReference({ bookingId, refs }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ loading: false, data: null, error: "" });

  const load = async () => {
    setOpen(true);
    if (state.data || state.loading) return;
    setState({ loading: true, data: null, error: "" });
    try { setState({ loading: false, data: await api(`/bookings/${bookingId}/payment_reference`), error: "" }); }
    catch (err) { setState({ loading: false, data: null, error: err.message }); }
  };

  if (!refs.length) return null;
  const last = refs[refs.length - 1];
  const p = state.data?.payment;

  return (
    <div className="payref">
      <div className="payref__row">
        <span className="cmut">Paid online · </span>
        <span className="mono">{last.razorpay_payment_id}</span>
        <span className="cmut"> · {last.via === "webhook" ? "confirmed by webhook" : "confirmed at checkout"}</span>
        {!open && <button className="btn ghost small" style={{ marginLeft: 10 }} onClick={load}>Payment details / UTR</button>}
      </div>
      {open && (
        <div className="payref__body">
          {state.loading && <span className="cmut">Asking Razorpay…</span>}
          {state.error && <span className="error-note">{state.error}</span>}
          {state.data && !p && <span className="cmut">{state.data.message}</span>}
          {p && (
            <div className="detail-grid">
              <div className="item"><div className="k">Method</div><div className="v">{p.method || "-"}{p.vpa ? ` · ${p.vpa}` : ""}{p.card_last4 ? ` · ${p.card_network} ••${p.card_last4}` : ""}{p.bank ? ` · ${p.bank}` : ""}</div></div>
              <div className="item"><div className="k">UTR / RRN</div><div className="v mono">{p.utr || "not issued yet"}</div></div>
              <div className="item"><div className="k">Amount</div><div className="v">{inr(p.amount)}</div></div>
              <div className="item"><div className="k">Already refunded</div><div className="v">{p.amount_refunded > 0 ? inr(p.amount_refunded) : "-"}</div></div>
              <div className="item"><div className="k">Status</div><div className="v">{p.status}{p.captured ? " · captured" : ""}</div></div>
              <div className="item"><div className="k">Paid at</div><div className="v">{dt(p.created_at)}</div></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Refund state, and the master-admin controls that move it along. */
function RefundPanel({ booking, refunds, canApprove, onDone }) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [settleFor, setSettleFor] = useState(null);

  const run = async (id, verb, body) => {
    setBusy(`${id}:${verb}`); setErr("");
    try { await api(`/refunds/${id}/${verb}`, { method: "POST", body }); await onDone(); }
    catch (e) { setErr(e.message); }
    finally { setBusy(""); }
  };

  if (!refunds.length) {
    return (
      <>
        <div className="section-title">Refund</div>
        <div className="card"><div className="cmut">
          This booking was cancelled with no refund due: nothing was received, or the
          cancellation policy did not entitle the customer to one. The reason is in the
          activity history below.
        </div></div>
      </>
    );
  }

  return (
    <>
      <div className="section-title">Refund</div>
      {err && <div className="error-note" style={{ marginBottom: 10 }}>{err}</div>}
      {refunds.map((r) => (
        <div className="card refund-card" key={r.id}>
          <div className="refund-card__head">
            <div>
              <span className={`pill ${REFUND_TONE[r.state] || "muted"}`}>{REFUND_LABEL[r.state] || r.state}</span>
              <b style={{ marginLeft: 10, fontSize: 20 }}>{inr(r.amount)}</b>
              <span className="cmut"> of {inr(r.received_amount)} received</span>
            </div>
            <span className="cmut">requested {dt(r.requested_at)} by {r.requested_by || "-"}</span>
          </div>

          <div className="detail-grid">
            <div className="item"><div className="k">Policy applied</div><div className="v">{r.policy_label || "-"}<div className="cmut">{r.policy_refund_pct}% of what was received{r.hours_to_pickup != null ? ` · cancelled ${r.hours_to_pickup} h before pickup` : ""}</div></div></div>
            <div className="item"><div className="k">Refunded on</div><div className="v">{r.refunded_at ? dt(r.refunded_at) : <span className="cmut">not sent yet</span>}</div></div>
            <div className="item"><div className="k">UTR / reference</div><div className="v mono">{r.utr || <span className="cmut">issued when the bank moves it</span>}</div></div>
            <div className="item"><div className="k">Payment via</div><div className="v">{r.gateway || "-"}{r.speed ? ` · ${r.speed}` : ""}<div className="cmut mono">{r.razorpay_refund_id || ""}</div></div></div>
            <div className="item"><div className="k">Cancel reason</div><div className="v">{r.cancel_reason || "-"}</div></div>
            {r.override_reason && <div className="item"><div className="k">Override</div><div className="v">{r.override_reason}<div className="cmut">policy amount was {inr(r.policy_amount)}</div></div></div>}
            {r.rejected_reason && <div className="item"><div className="k">Refused because</div><div className="v">{r.rejected_reason}</div></div>}
          </div>

          {r.error_message && <div className="error-note" style={{ marginTop: 10 }}>Last attempt failed: {r.error_message}</div>}

          <div style={{ display: "flex", gap: 10, marginTop: 16, flexWrap: "wrap" }}>
            {canApprove && ["pending_approval", "approved"].includes(r.state) && (
              <button className="btn" disabled={!!busy} onClick={() => run(r.id, "approve")}>
                {busy === `${r.id}:approve` ? "Sending…" : r.state === "approved" ? "Retry sending" : `Approve & refund ${inr(r.amount)}`}
              </button>
            )}
            {canApprove && r.state === "pending_approval" && (
              <button className="btn danger" disabled={!!busy}
                onClick={() => { const why = window.prompt("Why is this refund being refused?"); if (why) run(r.id, "reject", { reason: why }); }}>
                Refuse
              </button>
            )}
            {["processed", "approved"].includes(r.state) && r.razorpay_refund_id && (
              <button className="btn ghost" disabled={!!busy} onClick={() => run(r.id, "refresh")}>
                {busy === `${r.id}:refresh` ? "Checking…" : "Check status / get UTR"}
              </button>
            )}
            {canApprove && ["pending_approval", "approved", "processed"].includes(r.state) && (
              <button className="btn ghost" disabled={!!busy} onClick={() => setSettleFor(r)}>Mark settled by hand</button>
            )}
            {!canApprove && r.state === "pending_approval" && (
              <span className="cmut">Waiting for a master admin to approve this refund.</span>
            )}
          </div>
        </div>
      ))}
      {settleFor && (
        <ManualSettleModal refund={settleFor} onClose={() => setSettleFor(null)}
          onDone={() => { setSettleFor(null); onDone(); }} />
      )}
    </>
  );
}

function ManualSettleModal({ refund, onClose, onDone }) {
  const [utr, setUtr] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setBusy(true); setErr("");
    try { await api(`/refunds/${refund.id}/mark_settled`, { method: "POST", body: { utr } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Record an offline refund: ${inr(refund.amount)}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn" onClick={save} disabled={busy || utr.trim().length < 4}>{busy ? "Saving…" : "Mark settled"}</button>
      </>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <p className="cmut" style={{ marginBottom: 12 }}>
        Use this when the money went back by cash, UPI or a bank transfer rather than
        through Razorpay. Enter the reference the customer can be given.
      </p>
      <label className="field">UTR / reference number</label>
      <input className="input" value={utr} onChange={(e) => setUtr(e.target.value)} placeholder="e.g. 419812345678" />
    </Modal>
  );
}

/**
 * Cancelling asks the policy first and shows the answer before anything happens,
 * so nobody has to know the slabs by heart: and an amount other than the
 * policy's needs a master admin and a written reason.
 */
function CancelModal({ booking, canApprove, onClose, onDone }) {
  const { loading, data } = useAsync(() => api(`/bookings/${booking.id}/cancellation_quote`), [booking.id]);
  const [reason, setReason] = useState("");
  const [override, setOverride] = useState(false);
  const [amount, setAmount] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [approveNow, setApproveNow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const q = data?.quote;
  React.useEffect(() => { if (q && amount === "") setAmount(String(q.amount)); }, [q]); // eslint-disable-line

  const submit = async () => {
    setBusy(true); setErr("");
    try {
      await api(`/bookings/${booking.id}/cancel`, {
        method: "POST",
        body: {
          reason,
          refund_amount: override ? amount : undefined,
          override_reason: override ? overrideReason : undefined,
          approve_now: approveNow,
        },
      });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={`Cancel ${booking.order_id}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn danger" onClick={submit} disabled={busy || reason.trim().length < 3 || loading}>
          {busy ? "Cancelling…" : "Cancel booking"}
        </button>
      </>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      {loading && <div className="empty">Checking the cancellation policy…</div>}
      {q && (
        <div className="policy-box">
          <div className="policy-box__amt">
            {q.refundable ? <>Refund due: <b>{inr(q.amount)}</b></> : <>No refund due</>}
          </div>
          <div className="cmut">{q.reason}</div>
          <div className="cmut" style={{ marginTop: 6 }}>
            Received {inr(q.received)}
            {q.hours_to_pickup != null && ` · pickup is ${q.pickup_passed ? `${Math.abs(q.hours_to_pickup)} h in the past` : `${q.hours_to_pickup} h away`}`}
          </div>
        </div>
      )}

      <div style={{ marginTop: 14 }}>
        <label className="field">Why is it being cancelled?</label>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Customer changed plan / no cab available / duplicate" />
      </div>

      {q && q.received > 0 && (
        <>
          <label className="checkline" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={override} disabled={!canApprove}
              onChange={(e) => setOverride(e.target.checked)} />
            <span>Refund a different amount{!canApprove && " (master admin only)"}</span>
          </label>
          {override && (
            <div className="form-grid" style={{ marginTop: 8 }}>
              <div>
                <label className="field">Refund amount ₹ (max {inr(q.received)})</label>
                <input className="input" type="number" min="0" max={q.received} step="0.01"
                  value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div>
                <label className="field">Reason for the override</label>
                <input className="input" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Goodwill: our driver cancelled" />
              </div>
            </div>
          )}
          {canApprove && (
            <label className="checkline" style={{ marginTop: 10 }}>
              <input type="checkbox" checked={approveNow} onChange={(e) => setApproveNow(e.target.checked)} />
              <span>Approve the refund now (otherwise it waits for approval)</span>
            </label>
          )}
          <p className="cmut" style={{ marginTop: 10 }}>
            Cancelling only <b>records</b> the refund. Money moves when it is approved on
            this booking's Refund panel.
          </p>
        </>
      )}
    </Modal>
  );
}

/**
 * Where the working came from. The desk quotes these numbers to a customer, so
 * the screen has to be straight about whether they are a copy of the accepted
 * quote or a reconstruction that merely proves it can hit the same total.
 */
const FARE_BASIS = {
  quote_snapshot: { tone: "ok", label: "From the quote the customer accepted" },
  rate_card: { tone: "info", label: "Rebuilt from the rate card" },
  booking_package: { tone: "ok", label: "From the package stored on the booking" },
  booking: { tone: "muted", label: "Totals only: no breakdown was stored" },
};

/** The line items behind the total: what the desk reads out on a "why so much" call. */
function FareBreakdown({ b, breakdown }) {
  const [open, setOpen] = useState(false);
  if (!breakdown) return null;
  const basis = FARE_BASIS[breakdown.basis] || FARE_BASIS.booking;
  return (
    <>
      <div className="section-title" style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span>How this fare was calculated</span>
        <button className="btn ghost small" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button>
      </div>
      {open && (
        <div className="card">
          <div className="cmut" style={{ marginBottom: 12, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className={`pill ${basis.tone}`}>{basis.label}</span>
            {breakdown.quote_source_label && <span>Priced by the <b>{breakdown.quote_source_label}</b></span>}
            {breakdown.quoted_at && <span>· quoted {dt(breakdown.quoted_at)}</span>}
            {breakdown.vehicle && <span>· {breakdown.vehicle}</span>}
            {breakdown.round_trip && <span>· round trip</span>}
          </div>

          {/* A reconstruction is only shown at all because it lands on the rupee
              the customer paid. Saying so is what makes it safe to read out. */}
          {breakdown.basis === "rate_card" && (
            <div className="ok-note" style={{ marginBottom: 12 }}>
              No breakdown was stored with this booking, so the rate card was asked to reproduce it:
              these line items come to exactly the {inr(breakdown.grand_total)} that was charged.
            </div>
          )}

          {/* "We only drove 148 km" is a different question from "what is this
              ₹300", and it never gets answered inside a rupee column. */}
          {breakdown.km_basis.length > 1 && (
            <div className="kmsteps">
              <div className="kmsteps__t">How the kilometres were counted</div>
              {breakdown.km_basis.map((s, i) => (
                <div key={i} className={`kmstep${s.applied ? " is-applied" : ""}${s.total ? " is-total" : ""}`}>
                  <span>{s.label}</span>
                  <b>{s.km} km</b>
                  {s.applied && <em>applied: it is the highest</em>}
                </div>
              ))}
            </div>
          )}

          {breakdown.notes.map((n, i) => <div className="error-note" key={i} style={{ marginBottom: 10 }}>{n}</div>)}
          <div className="table-wrap">
            <table>
              <tbody>
                {breakdown.lines.map((l, i) => (
                  <tr key={i}>
                    <td><b>{l.label}</b><div className="cmut">{l.detail}</div></td>
                    <td className="num" style={{ width: 140 }}>{inr(l.amount)}</td>
                  </tr>
                ))}
                <tr><td><b>Subtotal</b></td><td className="num"><b>{inr(breakdown.subtotal)}</b></td></tr>
                {breakdown.discount > 0 && (
                  <tr><td>Coupon {breakdown.coupon_code ? `(${breakdown.coupon_code})` : ""}</td><td className="num">− {inr(breakdown.discount)}</td></tr>
                )}
                <tr>
                  <td>
                    GST @ {breakdown.gst_pct}%
                    {breakdown.gst_mismatch && (
                      <div className="cmut">stored on the booking as {inr(breakdown.gst_stored)}: that figure is wrong</div>
                    )}
                  </td>
                  <td className="num">{inr(breakdown.gst_amount)}</td>
                </tr>
                <tr style={{ background: "var(--teal-wash)" }}>
                  <td><b>Grand total</b></td>
                  <td className="num"><b>{breakdown.total_known ? inr(breakdown.grand_total) : "not recorded"}</b></td>
                </tr>
                <tr><td>Advance charged {breakdown.advance_pct ? `(${breakdown.advance_pct}%)` : ""}</td><td className="num">{inr(breakdown.advance_amount)}</td></tr>
                <tr><td>Received so far</td><td className="num" style={{ color: "var(--ok)", fontWeight: 700 }}>{inr(breakdown.received)}</td></tr>
                <tr>
                  <td><b>Balance to collect</b></td>
                  <td className="num" style={{ color: breakdown.balance > 0.5 ? "var(--bad, #c0392b)" : "var(--ok)", fontWeight: 800 }}>
                    {inr(breakdown.balance)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {breakdown.total_known && !breakdown.reconciles && (
            <div className="error-note" style={{ marginTop: 12 }}>
              These line items do not add up to the stored grand total. The stored total is
              what the customer was charged: check the rate card before quoting the breakdown.
            </div>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Assign driver & cab: the corporate assignment flow, brought over to Fleet Ops.
 *
 * Searchable by name or mobile, filterable by state, and able to create a driver
 * on the spot: the dispatcher is usually on the phone with someone who is not in
 * the master yet, and making them leave the screen to add one is how trips end up
 * assigned to "misc driver".
 */
/**
 * The customer rang to change it: date, time, return, addresses, who travels.
 * The fare stays as booked (a new fare is a new quote and payment), and the
 * server logs every change in the activity history below.
 */
function EditBookingModal({ booking: b, onClose, onDone }) {
  const t5 = (v) => (v ? String(v).slice(0, 5) : "");
  const d10 = (v) => (v ? String(v).slice(0, 10) : "");
  const [f, setF] = useState({
    booked_date: d10(b.booked_date), booked_time: t5(b.booked_time),
    return_date: d10(b.return_date), return_time: t5(b.return_time),
    pickup_address: b.pickup_address || "", drop_address: b.drop_address || "",
    first_name: b.first_name || "", last_name: b.last_name || "", phone_number: b.phone_number || "", email: b.email || "",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const round = Number(b.is_round_trip) === 1;
  const save = async () => {
    setBusy(true); setErr("");
    try { onDone(await api(`/bookings/${b.id}`, { method: "PATCH", body: f })); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Edit booking ${b.order_id}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={save} disabled={busy || !f.booked_date}>{busy ? "Saving…" : "Save changes"}</button>
      </>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="asec">
        <div className="asec__t">When</div>
        <div className="form-grid">
          <div><label className="field">Travel date</label><input className="input" type="date" value={f.booked_date} onChange={set("booked_date")} /></div>
          <div><label className="field">Pickup time</label><input className="input" type="time" value={f.booked_time} onChange={set("booked_time")} /></div>
          {round && <div><label className="field">Return date</label><input className="input" type="date" value={f.return_date} onChange={set("return_date")} /></div>}
          {round && <div><label className="field">Return time</label><input className="input" type="time" value={f.return_time} onChange={set("return_time")} /></div>}
        </div>
      </div>
      <div className="asec">
        <div className="asec__t">Where</div>
        <div className="form-grid">
          <div style={{ gridColumn: "1 / -1" }}><label className="field">Pickup address</label><input className="input" value={f.pickup_address} onChange={set("pickup_address")} /></div>
          <div style={{ gridColumn: "1 / -1" }}><label className="field">Drop address</label><input className="input" value={f.drop_address} onChange={set("drop_address")} /></div>
        </div>
      </div>
      <div className="asec">
        <div className="asec__t">Who travels</div>
        <div className="form-grid">
          <div><label className="field">First name</label><input className="input" value={f.first_name} onChange={set("first_name")} /></div>
          <div><label className="field">Last name</label><input className="input" value={f.last_name} onChange={set("last_name")} /></div>
          <div><MobileField value={f.phone_number} onChange={(v) => setF((s) => ({ ...s, phone_number: v }))} /></div>
          <div><label className="field">Email</label><input className="input" type="email" value={f.email} onChange={set("email")} /></div>
        </div>
      </div>
      <div className="cmut" style={{ marginTop: 10 }}>The fare stays {b.grand_total != null ? inr(b.grand_total) : "as booked"}. If the allotted driver is busy on a new date, you will see it after saving.</div>
    </Modal>
  );
}

// also opened from the Allotment Board (pages/dispatch/AllotmentBoard.jsx)
export function AssignModal({ booking, onClose, onDone }) {
  // Who is free is asked of the server (components/AllotPickers.jsx) across the
  // whole driver master, for this trip's dates. The India directory only feeds
  // the add-a-driver form now.
  const { data } = useAsync(async () => ({
    geo: await api("/geo").then((r) => r.states).catch(() => []),
  }), []);

  const [driver, setDriver] = useState(null);     // the picked option, clashes included
  const [vehicle, setVehicle] = useState(null);
  const [ack, setAck] = useState(false);
  const [driverId, setDriverId] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [pinCab, setPinCab] = useState("");       // the driver's last cab, kept in the cab list
  const [mobile, setMobile] = useState("");
  const [driverAmount, setDriverAmount] = useState("");
  const [advance, setAdvance] = useState("");
  const [terms, setTerms] = useState("on_completion");
  const [notes, setNotes] = useState("");
  const [addNew, setAddNew] = useState(false);
  const [nd, setNd] = useState({ name: "", phone_number: "", licence_number: "", home_city: "", home_state: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastCab, setLastCab] = useState("");

  const geoStates = data?.geo || [];

  /** city (lowercased) -> the state it sits in, from the India directory. */
  const stateOfCity = useMemo(() => {
    const m = new Map();
    for (const s of geoStates) for (const c of s.cities) if (!m.has(c.toLowerCase())) m.set(c.toLowerCase(), s.state);
    return m;
  }, [geoStates]);

  // Cities offered when adding a driver: the chosen state's, or every city we
  // know. This one IS the full directory: it is data entry, not a filter.
  const entryCities = useMemo(() => {
    const hit = geoStates.find((s) => s.state === nd.home_state);
    if (hit) return hit.cities;
    // City names repeat across states: Bilaspur is in both HP and Chhattisgarh,
    // Srinagar in both Uttarakhand and J&K, Udaipur in both Rajasthan and
    // Tripura. Undeduped they collide as React keys and the list keeps stale
    // entries from the previous state's cities.
    return [...new Set(geoStates.flatMap((s) => s.cities))].sort();
  }, [geoStates, nd.home_state]);

  /**
   * Picking a driver pulls their number and, when we know it, the cab they last
   * drove: the pairing is stable in practice, and pre-selecting it saves the
   * dispatcher a lookup while removing the chance of pairing the wrong two.
   */
  const pickDriver = async (o) => {
    setDriver(o); setDriverId(String(o.id)); setAck(false); setLastCab("");
    setMobile(o.phone || "");
    try {
      const res = await api(`/drivers/${o.id}/last_assignment`);
      if (res.vehicle_id) {
        setVehicleId(String(res.vehicle_id)); setPinCab(String(res.vehicle_id)); setVehicle(null);
        setLastCab(res.registration_number || "");
      }
      if (res.driver_amount != null && driverAmount === "") setDriverAmount(String(res.driver_amount));
    } catch { /* a driver with no history is the normal case, not an error */ }
  };
  const pickVehicle = (o) => { setVehicle(o); setVehicleId(o ? String(o.id) : ""); setAck(false); setLastCab(""); };

  const amountNum = parseFloat(driverAmount) || 0;
  const margin = booking.grand_total != null && amountNum > 0 ? Number(booking.grand_total) - amountNum : null;
  const marginPct = margin != null && Number(booking.grand_total) > 0 ? (margin / Number(booking.grand_total)) * 100 : null;

  const submit = async () => {
    setBusy(true); setError("");
    try {
      const res = await api(`/bookings/${booking.id}/assigned_driver`, {
        method: "POST",
        body: {
          status: 2,
          driver_id: driverId ? Number(driverId) : undefined,
          new_driver: addNew && nd.name && nd.phone_number ? nd : undefined,
          vehicle_id: vehicleId ? Number(vehicleId) : undefined,
          mobile_number: mobile || undefined,
          driver_amount: driverAmount === "" ? undefined : Number(driverAmount),
          driver_advance: advance === "" ? undefined : Number(advance),
          driver_terms: terms,
          driver_notes: notes || undefined,
          profit: margin != null ? Math.round(margin * 100) / 100 : undefined,
        },
      });
      onDone(res);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  // a clash (busy that day, papers expired, contract driver) is allotted only on purpose
  const clash = !addNew && needsAck(driver, vehicle);
  const ready = ((addNew ? nd.name && nd.phone_number : driverId) || vehicleId) && (!clash || ack);

  return (
    <Modal title="Assign driver & cab" onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn" onClick={submit} disabled={busy || !ready}>{busy ? "Assigning…" : "Assign & dispatch"}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="asec">
        <div className="asec__t">Who is driving</div>
        <div className="toolbar" style={{ marginBottom: 8, justifyContent: "flex-end" }}>
          <button className={`fpill ${addNew ? "active" : ""}`} onClick={() => { setAddNew(!addNew); setDriverId(""); setDriver(null); setAck(false); }}>
            {addNew ? "Pick an existing driver" : "+ Add driver"}
          </button>
        </div>
        {addNew ? (
          <div className="form-grid">
            <div><label className="field">Name *</label><input className="input" value={nd.name} onChange={(e) => setNd({ ...nd, name: e.target.value })} /></div>
            <div><MobileField required value={nd.phone_number} onChange={(val) => { setNd({ ...nd, phone_number: val }); setMobile(val); }} /></div>
            <div><label className="field">Licence</label><input className="input" value={nd.licence_number} onChange={(e) => setNd({ ...nd, licence_number: e.target.value })} /></div>
            <div>
              <label className="field">State</label>
              <select className="input" value={nd.home_state}
                onChange={(e) => setNd({ ...nd, home_state: e.target.value, home_city: "" })}>
                <option value="">- select -</option>
                {geoStates.map((s) => <option key={s.code} value={s.state}>{s.state}{s.ut ? " (UT)" : ""} · {s.code}</option>)}
              </select>
            </div>
            <div>
              <label className="field">Home city</label>
              {/* A list, not a lock: the directory suggests, and typing a town it
                  has never heard of is still accepted. Naming a known city fills
                  the state in, which is the half of this pair people skip. */}
              <input className="input" list="geo-city-list" value={nd.home_city}
                placeholder={nd.home_state ? `Cities in ${nd.home_state}` : "Type a city: the state fills itself in"}
                onChange={(e) => {
                  const city = e.target.value;
                  const known = stateOfCity.get(city.trim().toLowerCase());
                  setNd({ ...nd, home_city: city, home_state: nd.home_state || known || "" });
                }} />
              <datalist id="geo-city-list">{entryCities.map((c) => <option key={c} value={c} />)}</datalist>
            </div>
            <div className="cmut" style={{ alignSelf: "end" }}>Saved to the driver master, so the next trip can reuse them.</div>
          </div>
        ) : (
          <DriverPicker kind="booking" id={booking.id} value={driverId} onPick={pickDriver} />
        )}
      </div>

      <div className="asec">
        <div className="asec__t">The cab {lastCab && <span className="cmut" style={{ textTransform: "none", letterSpacing: 0 }}>(defaulted to their last cab {lastCab})</span>}</div>
        <VehiclePicker kind="booking" id={booking.id} driverId={driverId} include={pinCab} value={vehicleId}
          onPick={pickVehicle} onSync={(o) => setVehicle(o)} />
        <div className="form-grid" style={{ marginTop: 10 }}>
          <div><MobileField label={`Dispatch on · ${MOBILE_LABEL}`} value={mobile} onChange={setMobile} /></div>
        </div>
        {!addNew && <ClashConfirm driver={driver} vehicle={vehicle} ack={ack} onAck={setAck} />}
      </div>

      <div className="asec">
        <div className="asec__t">What the driver is paid</div>
        <div className="form-grid">
          <div><label className="field">Driver amount ₹</label><input className="input" type="number" value={driverAmount} onChange={(e) => setDriverAmount(e.target.value)} /></div>
          <div><label className="field">Advance paid to driver ₹</label><input className="input" type="number" value={advance} onChange={(e) => setAdvance(e.target.value)} /></div>
          <div>
            <label className="field">Payment terms</label>
            <select className="input" value={terms} onChange={(e) => setTerms(e.target.value)}>
              <option value="on_completion">Full payment on completion</option>
              <option value="advance_balance">Advance now, balance on completion</option>
              <option value="monthly">Monthly settlement</option>
              <option value="vendor_credit">Billed to the vendor on credit</option>
            </select>
          </div>
          <div><label className="field">Note for the driver</label><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Pickup from gate 2, call on arrival" /></div>
        </div>
      </div>

      {/* Computed, not typed: profit is grand total minus what the driver is paid,
          and a dispatcher typing it by hand is a dispatcher guessing it. */}
      <div className="margin-strip">
        <span>Customer pays <b>{booking.grand_total == null ? "-" : inr(booking.grand_total)}</b></span>
        <span>Driver gets <b>{amountNum ? inr(amountNum) : "-"}</b></span>
        <span>Margin{" "}
          <b style={{ color: margin == null ? "inherit" : margin >= 0 ? "var(--ok)" : "var(--bad, #c0392b)" }}>
            {margin == null ? "-" : `${inr(margin)}${marginPct != null ? ` · ${marginPct.toFixed(1)}%` : ""}`}
          </b>
        </span>
      </div>
    </Modal>
  );
}

/**
 * How the money moved, and the proof of it: shared by the customer receipt and
 * the driver payout because "which UPI, whose number, what UTR" is the same
 * question either direction. Each method asks only for what it actually needs:
 * a cash hand-over wants a name, a bank transfer wants a UTR, a Razorpay id gets
 * verified against the gateway on save.
 */
const PAYMENT_METHODS = [
  { key: "cash", label: "Cash" },
  { key: "upi", label: "UPI" },
  { key: "razorpay", label: "Razorpay (online)" },
  { key: "card", label: "Card (machine)" },
  { key: "bank_transfer", label: "Bank transfer / NEFT" },
  { key: "cheque", label: "Cheque" },
];
// RazorpayX only makes sense paying a driver, never receiving from a customer.
const PAYOUT_METHODS = [...PAYMENT_METHODS, { key: "razorpayx", label: "RazorpayX payout" }];

function PaymentFields({ method, setMethod, vals, setVals, methods, party }) {
  const set = (k) => (e) => setVals({ ...vals, [k]: e.target.value });
  const who = party === "driver" ? "driver" : "customer";
  return (
    <>
      <div className="form-grid">
        <div>
          <label className="field">How was it {party === "driver" ? "paid" : "received"}?</label>
          <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
            {methods.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </div>
        <div><label className="field">Amount ₹</label><input className="input" type="number" min="0" step="0.01" value={vals.amount || ""} onChange={set("amount")} placeholder="0" /></div>
      </div>

      {method === "razorpay" && (
        <div className="form-grid" style={{ marginTop: 10 }}>
          <div style={{ gridColumn: "1 / -1" }}>
            <label className="field">Razorpay Payment ID</label>
            <input className="input" value={vals.razorpay_payment_id || ""} onChange={set("razorpay_payment_id")} placeholder="pay_XXXXXXXXXXXXXX" />
            <div className="cmut" style={{ marginTop: 4 }}>Verified against Razorpay on save: the UTR and method are pulled from the gateway, not typed.</div>
          </div>
        </div>
      )}
      {method === "razorpayx" && (
        <div className="form-grid" style={{ marginTop: 10 }}>
          <div><label className="field">Payout ID</label><input className="input" value={vals.razorpay_payout_id || ""} onChange={set("razorpay_payout_id")} placeholder="pout_XXXX" /></div>
          <div><label className="field">UTR</label><input className="input" value={vals.utr || ""} onChange={set("utr")} placeholder="bank UTR" /></div>
        </div>
      )}
      {method === "upi" && (
        <div className="form-grid" style={{ marginTop: 10 }}>
          <div><label className="field">UPI ID {party === "driver" ? "(paid to)" : "(received on)"}</label><input className="input" value={vals.upi_id || ""} onChange={set("upi_id")} placeholder="name@okhdfc" /></div>
          <div><label className="field">UTR / UPI ref</label><input className="input" value={vals.reference || ""} onChange={set("reference")} placeholder="12-digit UTR" /></div>
          <div><label className="field">{who === "driver" ? "Driver" : "Payer"} name</label><input className="input" value={vals.payer_name || ""} onChange={set("payer_name")} placeholder="Name on the UPI" /></div>
          <div><MobileField label={`${who === "driver" ? "Driver" : "Payer"} · ${MOBILE_LABEL}`} value={vals.payer_phone || ""} onChange={(val) => setVals({ ...vals, payer_phone: val })} /></div>
        </div>
      )}
      {(method === "bank_transfer" || method === "cheque") && (
        <div className="form-grid" style={{ marginTop: 10 }}>
          <div><label className="field">{method === "cheque" ? "Cheque number" : "UTR / reference"}</label><input className="input" value={vals.reference || ""} onChange={set("reference")} /></div>
          <div><label className="field">Bank</label><input className="input" value={vals.bank || ""} onChange={set("bank")} placeholder="HDFC" /></div>
        </div>
      )}
      {method === "cash" && (
        <div className="form-grid" style={{ marginTop: 10 }}>
          <div style={{ gridColumn: "1 / -1" }}>
            <label className="field">{party === "driver" ? "Paid by / handed over by" : "Received by"}</label>
            <input className="input" value={vals.received_by || ""} onChange={set("received_by")} placeholder="Name: the only record cash leaves" />
          </div>
        </div>
      )}
      {method === "card" && (
        <div className="cmut" style={{ marginTop: 8 }}>Card on a swipe machine: the machine's receipt is the reference.</div>
      )}
      <div style={{ marginTop: 10 }}>
        <label className="field">Note (optional)</label>
        <input className="input" value={vals.note || ""} onChange={set("note")} />
      </div>
    </>
  );
}

/** Build the POST body from the method + reference fields, dropping blanks. */
function paymentBody(method, vals) {
  const body = { method, amount: Number(vals.amount) };
  for (const k of ["razorpay_payment_id", "razorpay_payout_id", "utr", "upi_id", "reference", "payer_name", "payer_phone", "bank", "received_by", "note"]) {
    if (vals[k]) body[k] = vals[k];
  }
  return body;
}

function SettleModal({ booking, suggestedBalance, canOverpay, onClose, onDone }) {
  const [method, setMethod] = useState("cash");
  const [vals, setVals] = useState({ amount: suggestedBalance ? suggestedBalance.toFixed(2) : "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // QA-2026-11 T48: a receipt above the fare (a tip, an extra on the day) is a
  // master admin decision, ticked on purpose.
  const [overpay, setOverpay] = useState(false);
  const above = Number(vals.amount) > (suggestedBalance || 0) + 0.5;

  const submit = async () => {
    setBusy(true); setError("");
    try {
      await api(`/bookings/${booking.id}/payment_settlement`, { method: "POST", body: { ...paymentBody(method, vals), ...(overpay ? { allow_overpay: true } : {}) } });
      onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title={`Record payment: ${booking.order_id}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn" onClick={submit} disabled={busy || !Number(vals.amount)}>{busy ? "Saving…" : "Save entry"}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <PaymentFields method={method} setMethod={setMethod} vals={vals} setVals={setVals} methods={PAYMENT_METHODS} party="customer" />
      {above && (
        <div className="cmut" style={{ marginTop: 10 }}>
          This is more than the {inr(suggestedBalance || 0)} still due.
          {canOverpay ? (
            <label style={{ display: "block", marginTop: 6 }}>
              <input type="checkbox" checked={overpay} onChange={(e) => setOverpay(e.target.checked)} /> Record it anyway (tip or extra charged on the day)
            </label>
          ) : " Only a master admin can record more than the fare."}
        </div>
      )}
    </Modal>
  );
}

/** Record money paid TO the driver: same capture, the other direction. */
function DriverPayModal({ booking, ledger, onClose, onDone }) {
  const [method, setMethod] = useState("upi");
  const owed = ledger?.owed ?? 0;
  const [vals, setVals] = useState({ amount: owed ? owed.toFixed(2) : "", payer_name: booking.driver?.name || "", payer_phone: booking.assigned_mobile_number || booking.driver?.phone_number || "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true); setError("");
    try {
      await api(`/bookings/${booking.id}/pay_driver`, { method: "POST", body: paymentBody(method, vals) });
      onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title={`Pay driver: ${booking.order_id}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn" onClick={submit} disabled={busy || !Number(vals.amount)}>{busy ? "Saving…" : "Record payout"}</button>
      </>}>
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="quotebar" style={{ marginBottom: 12 }}>
        <span>Driver amount <b>{inr(ledger?.amount)}</b></span>
        <span>Paid so far <b>{inr(ledger?.paid)}</b></span>
        <span>Still owed <b style={{ color: owed > 0.5 ? "var(--bad, #c0392b)" : "var(--ok)" }}>{inr(owed)}</b></span>
      </div>
      <PaymentFields method={method} setMethod={setMethod} vals={vals} setVals={setVals} methods={PAYOUT_METHODS} party="driver" />
    </Modal>
  );
}
