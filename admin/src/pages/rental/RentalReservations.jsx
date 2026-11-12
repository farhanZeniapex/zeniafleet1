import React, { useMemo, useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { StatCard, StatGrid, Card, Button, Segmented, EmptyState, Skeleton, Avatar, Badge } from "../../components/ui.jsx";
import { CarArt, Plate, Specs, carClass, classLabel, BookingTypePill, BOOKING_TYPES, bookingType, OverviewStrip, overviewCounts, OVERVIEW, VehiclePicker } from "../../components/car.jsx";
import { toast } from "../../components/toast.jsx";
import Icon from "../../icons.jsx";
import { RentalPill, ADMIN_NEXT, RENTAL_STATUS, useRentalMaps, fmtDate, fmtDateTime, days, rupees } from "./_shared.jsx";

/**
 * Reservations: the booking desk. An overview strip (New, Upcoming, Ongoing,
 * Overdue, Completed, Cancelled) filters the list; booking-type chips split it
 * by 12 hr, 24 hr, multi-day, weekly and monthly plans; every row shows the car
 * as a car, not a number.
 */
export default function RentalReservations() {
  const maps = useRentalMaps();
  const [bucket, setBucket] = useState("");
  const [btype, setBtype] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(null);
  const [newOpen, setNewOpen] = useState(false);

  const fleet = useAsync(() => api("/rental/analytics/fleet"), []);
  const summary = useAsync(() => api("/rental/reports/summary"), []);
  const list = useAsync(() => api("/rental/bookings?limit=500"), []);
  const all = list.data?.bookings || [];
  const by = fleet.data?.by_status || {};
  const counts = useMemo(() => overviewCounts(all), [all]);
  const typeCounts = useMemo(() => { const c = {}; for (const b of all) { const k = bookingType(b); c[k] = (c[k] || 0) + 1; } return c; }, [all]);

  const rows = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const bucketStatuses = bucket ? OVERVIEW.find((o) => o.key === bucket)?.statuses || [] : null;
    return all.filter((b) => (!bucketStatuses || bucketStatuses.includes(b.status)) && (!btype || bookingType(b) === btype)
      && (!ql || `${b.booking_no || ""} ${maps.custLabel(b.customer_ref)} ${maps.vehLabel(b.vehicle_id)} ${maps.vehSub(b.vehicle_id)} ${maps.custPhone(b.customer_ref)}`.toLowerCase().includes(ql)));
  }, [all, bucket, btype, q, maps.vehicles.length, maps.customers.length]); // eslint-disable-line

  const loading = list.loading && !list.data;
  const reload = () => { list.reload(); fleet.reload(); summary.reload(); };

  return (
    <>
      <div className="page-head">
        <div><h1>Reservations</h1><div className="sub">Self-drive bookings across the lifecycle, confirmed to settled. Click a row for the car, the charges and the next step.</div></div>
        <div className="page-head__actions">
          <Button icon="refresh" onClick={reload}>Refresh</Button>
          <Button primary icon="plus" onClick={() => setNewOpen(true)}>New reservation</Button>
        </div>
      </div>

      <StatGrid cols={5}>
        <StatCard label="Fleet listed" value={fleet.data?.total ?? "-"} icon="car" tone="brand" />
        <StatCard label="Available now" value={by.available || 0} icon="checkCircle" tone="ok" />
        <StatCard label="On rent" value={by.on_rent || 0} icon="navigation" tone="info" />
        <StatCard label="Revenue (completed)" value={rupees(summary.data?.revenue)} icon="rupee" tone="ok" sub={`${summary.data?.bookings ?? 0} bookings`} />
        <StatCard label="In maintenance" value={by.maintenance || 0} icon="wrench" tone={by.maintenance ? "bad" : "ink"} />
      </StatGrid>

      <div className="eyebrow" style={{ marginBottom: 8 }}>Bookings overview · click to filter</div>
      <OverviewStrip counts={counts} value={bucket} onChange={setBucket} />

      <div className="u-between" style={{ marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
        <div className="chiprow">
          <button type="button" className={`chip ${btype === "" ? "on" : ""}`} onClick={() => setBtype("")}>All types <span className="chip__n">{all.length}</span></button>
          {Object.entries(BOOKING_TYPES).map(([k, t]) => (
            <button key={k} type="button" className={`chip ${btype === k ? "on" : ""}`} onClick={() => setBtype(btype === k ? "" : k)} title={t.hint}><Icon name={t.icon} size={13} strokeWidth={2.2} />{t.label} <span className="chip__n">{typeCounts[k] || 0}</span></button>
          ))}
        </div>
        <div className="search" style={{ width: 300 }}><Icon name="search" size={16} /><input className="input" placeholder="Booking, customer, phone or plate" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>

      {list.error && <div className="error-note" style={{ marginBottom: 12 }}>{list.error}</div>}
      {loading ? <Skeleton rows={5} /> : !rows.length ? (
        <EmptyState icon="calendar" title={all.length ? "No bookings match these filters" : "No reservations yet"} hint={all.length ? "Clear the overview bucket or the booking type to see everything." : "New bookings arrive from the inquiry queue once the office confirms a rate, or straight from this screen."} action={all.length ? <Button onClick={() => { setBucket(""); setBtype(""); setQ(""); }}>Clear filters</Button> : <Button primary icon="plus" onClick={() => setNewOpen(true)}>New reservation</Button>} />
      ) : (
        <div className="table-wrap"><table className="table table--click">
          <thead><tr><th>Booking</th><th>Car</th><th>Customer</th><th>Pickup</th><th>Return</th><th className="num">Days</th><th>Status</th><th className="num">Total</th></tr></thead>
          <tbody>
            {rows.map((b) => {
              const v = maps.vBy[b.vehicle_id];
              return (
                <tr key={b.id} onClick={() => setSel(b)}>
                  <td><strong>{b.booking_no || "#" + b.id}</strong><div style={{ marginTop: 3 }}><BookingTypePill b={b} tiny /></div></td>
                  <td><div className="tbl-user"><CarArt cls={v || b} width={48} /><div><b>{v?.brand_model || maps.vehLabel(b.vehicle_id)}</b><small><Plate no={v?.registration_number} size="sm" /></small></div></div></td>
                  <td><div className="tbl-user"><Avatar name={maps.custLabel(b.customer_ref)} size="sm" /><div><b>{maps.custLabel(b.customer_ref)}</b><small>{maps.custPhone(b.customer_ref) || (b.source || "office")}</small></div></div></td>
                  <td>{fmtDateTime(b.pickup_at)}<div className="sub">{b.pickup_location || ""}</div></td>
                  <td>{fmtDateTime(b.return_at)}{b.actual_return_at && <div className="sub">back {fmtDateTime(b.actual_return_at)}</div>}</td>
                  <td className="num">{days(b.pickup_at, b.return_at)}</td>
                  <td><RentalPill status={b.status} /></td>
                  <td className="num"><strong>{rupees(b.total)}</strong>{Number(b.deposit_amount) > 0 && <div className="sub">dep {rupees(b.deposit_amount)}</div>}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      )}

      {sel && <BookingDetail booking={sel} maps={maps} onClose={() => setSel(null)} onChange={reload} />}
      {newOpen && <NewReservation maps={maps} onClose={() => setNewOpen(false)} onDone={() => { setNewOpen(false); reload(); toast.ok("Reservation confirmed"); }} />}
    </>
  );
}

function BookingDetail({ booking, maps, onClose, onChange }) {
  const [b, setB] = useState(booking);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const detail = useAsync(() => api(`/rental/bookings/${booking.id}`), [booking.id]);
  const items = detail.data?.booking?.rental_booking_items || [];
  const nexts = ADMIN_NEXT[b.status] || [];
  const v = maps.vBy[b.vehicle_id];

  const move = async (to) => {
    setErr(""); setBusy(to);
    try {
      if (to === "cancelled") {
        const reason = window.prompt("Reason for cancellation?") || "";
        const r = await api(`/rental/bookings/${b.id}/cancel`, { method: "POST", body: { reason } });
        setB(r.booking);
      } else {
        const r = await api(`/rental/bookings/${b.id}/transition`, { method: "POST", body: { to } });
        setB(r.booking);
      }
      toast.ok(`Booking ${RENTAL_STATUS[to]?.label || to}`); onChange();
    } catch (e) { setErr(e.message); } finally { setBusy(""); }
  };
  const label = { ready: "Mark ready for handover", confirmed: "Confirm booking", no_show: "Mark no-show", cancelled: "Cancel booking" };

  return (
    <Modal title={<span className="mh"><CarArt cls={v || b} width={72} /><span>Reservation {b.booking_no}<small>{v?.brand_model || maps.vehLabel(b.vehicle_id)} · {classLabel(carClass(v || b))}</small></span></span>} onClose={onClose} wide
      actions={<>
        {nexts.filter((t) => t === "cancelled" || t === "no_show").map((t) => <Button key={t} className="danger-soft" busy={busy === t} disabled={!!busy} onClick={() => move(t)}>{label[t]}</Button>)}
        <Button onClick={onClose}>Close</Button>
        {nexts.filter((t) => t !== "cancelled" && t !== "no_show").map((t) => <Button key={t} primary icon={t === "ready" ? "key" : "checkSmall"} busy={busy === t} disabled={!!busy} onClick={() => move(t)}>{label[t]}</Button>)}
      </>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="u-flex" style={{ gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <RentalPill status={b.status} /><BookingTypePill b={b} /><Badge>{b.source || "office"}</Badge>{b.unlimited_km ? <Badge tone="ok">Unlimited km</Badge> : b.km_included != null ? <Badge>{b.km_included} km included</Badge> : null}
      </div>
      <div className="grid-2" style={{ alignItems: "start" }}>
        <div className="mini-card" style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <CarArt cls={v || b} width={96} />
          <div style={{ minWidth: 0, flex: 1 }}><b style={{ fontSize: 14 }}>{v?.brand_model || "Vehicle"}</b><div style={{ margin: "4px 0 6px" }}><Plate no={v?.registration_number} /></div><Specs v={v} compact /></div>
        </div>
        <div className="mini-card" style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <Avatar name={maps.custLabel(b.customer_ref)} size="lg" />
          <div style={{ minWidth: 0 }}><b style={{ fontSize: 14 }}>{maps.custLabel(b.customer_ref)}</b><div className="sub">{maps.custPhone(b.customer_ref) || "walk-in, add the customer later"}</div><div className="sub">Booked via {b.source || "office"} · {fmtDate(b.created_at)}</div></div>
        </div>
      </div>
      <div className="kv" style={{ margin: "14px 0" }}>
        <div><span>Pickup</span><b>{fmtDateTime(b.pickup_at)}</b>{b.pickup_location && <small className="sub">{b.pickup_location}</small>}</div>
        <div><span>Return</span><b>{fmtDateTime(b.return_at)}</b>{b.return_location && <small className="sub">{b.return_location}</small>}</div>
        <div><span>Duration</span><b>{days(b.pickup_at, b.return_at)} day{days(b.pickup_at, b.return_at) === 1 ? "" : "s"}</b></div>
        <div><span>Deposit</span><b>{rupees(b.deposit_amount)}</b></div>
      </div>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Charges</div>
      <div className="table-wrap" style={{ boxShadow: "none" }}><table className="table">
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {detail.loading && !items.length ? <tr><td colSpan={4}><div className="loading-row"><span className="spinner" />Loading charges…</div></td></tr> : items.length ? items.map((it) => (
            <tr key={it.id}><td>{it.description}</td><td className="num">{it.qty}</td><td className="num">{it.rate != null ? rupees(it.rate) : "-"}</td><td className="num">{rupees(it.amount)}</td></tr>
          )) : <tr><td colSpan={4} className="sub">No line items recorded.</td></tr>}
          <tr><td colSpan={3} className="num">Subtotal</td><td className="num">{rupees(b.subtotal)}</td></tr>
          <tr><td colSpan={3} className="num">Tax</td><td className="num">{rupees(b.tax)}</td></tr>
          <tr className="total"><td colSpan={3} className="num">Total</td><td className="num">{rupees(b.total)}</td></tr>
        </tbody>
      </table></div>
      {!nexts.length && <div className="callout" style={{ marginTop: 14 }}><Icon name="info" size={15} /><div>From here the lifecycle is driven by the Handover, Returns and Settlement screens.</div></div>}
    </Modal>
  );
}

const TYPE_HOURS = { h12: 12, h24: 24, multi: 72, week: 24 * 7, month: 24 * 30 };
const toLocalInput = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };

function NewReservation({ maps, onClose, onDone }) {
  const listable = maps.vehicles.filter((v) => v.listed && v.rate_plan_id);
  const [type, setType] = useState("h24");
  const [vehId, setVehId] = useState("");
  const [custId, setCustId] = useState("");
  const [pickup, setPickup] = useState("");
  const [ret, setRet] = useState("");
  const [priced, setPriced] = useState(null);
  const [avail, setAvail] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const veh = listable.find((v) => v.vehicle_id === Number(vehId));

  const pickType = (k) => { setType(k); setPriced(null); if (pickup) setRet(toLocalInput(new Date(new Date(pickup).getTime() + TYPE_HOURS[k] * 36e5))); };
  const pickPickup = (val) => { setPickup(val); setPriced(null); setAvail(null); if (val) setRet(toLocalInput(new Date(new Date(val).getTime() + TYPE_HOURS[type] * 36e5))); };

  const check = async () => {
    setErr(""); setPriced(null); setAvail(null); setBusy(true);
    try {
      const a = await api("/rental/availability", { method: "POST", body: { vehicle_id: Number(vehId), pickup_at: pickup, return_at: ret } });
      setAvail(a);
      if (a.available) {
        const p = await api("/rental/quotes", { method: "POST", body: { vehicle_id: Number(vehId), rate_plan_id: veh.rate_plan_id, pickup_at: pickup, return_at: ret } });
        setPriced(p.priced);
      }
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const confirm = async () => {
    setErr(""); setBusy(true);
    try {
      await api("/rental/bookings", { method: "POST", body: {
        vehicle_id: Number(vehId), customer_ref: custId ? Number(custId) : null, rate_plan_id: veh.rate_plan_id,
        pickup_at: pickup, return_at: ret, subtotal: priced.subtotal, tax: priced.tax, total: priced.total,
        km_included: priced.km_included, unlimited_km: priced.unlimited_km, deposit_amount: priced.deposit ?? veh.deposit, source: "instant",
      } });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  const ready = vehId && pickup && ret;
  return (
    <Modal title="New reservation" onClose={onClose} wide
      actions={<><Button onClick={onClose}>Cancel</Button>{priced ? <Button primary icon="checkSmall" busy={busy} onClick={confirm}>Confirm · {rupees(priced.total)}</Button> : <Button primary icon="search" busy={busy && !priced} disabled={!ready} onClick={check}>Check availability and price</Button>}</>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="eyebrow" style={{ marginBottom: 8 }}>1 · Booking type</div>
      <div className="chiprow" style={{ marginBottom: 14 }}>
        {Object.entries(BOOKING_TYPES).map(([k, t]) => <button key={k} type="button" className={`chip ${type === k ? "on" : ""}`} onClick={() => pickType(k)} title={t.hint}><Icon name={t.icon} size={13} strokeWidth={2.2} />{t.label}</button>)}
        <span className="sub" style={{ alignSelf: "center" }}>{BOOKING_TYPES[type].hint} · return time fills in automatically</span>
      </div>
      <div className="eyebrow" style={{ marginBottom: 8 }}>2 · Car</div>
      <VehiclePicker vehicles={listable} value={vehId} onChange={(id) => { setVehId(String(id)); setPriced(null); setAvail(null); }} rate={(v) => (v.daily_rate ? rupees(v.daily_rate) + "/day" : "")} />
      <div className="eyebrow" style={{ margin: "14px 0 8px" }}>3 · When and who</div>
      <div className="rental-grid2">
        <label className="field">Pickup<input type="datetime-local" value={pickup} onChange={(e) => pickPickup(e.target.value)} /></label>
        <label className="field">Return<input type="datetime-local" value={ret} onChange={(e) => { setRet(e.target.value); setPriced(null); }} /></label>
        <label className="field" style={{ gridColumn: "1 / -1" }}>Customer (optional)
          <select value={custId} onChange={(e) => setCustId(e.target.value)}>
            <option value="">Walk-in, add later</option>
            {maps.customers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.phone}</option>)}
          </select>
        </label>
      </div>
      {avail && !avail.available && <div className="error-note" style={{ marginTop: 12 }}><Icon name="alert" size={16} /><div>Not available for this window. {avail.conflicts?.length ? `${avail.conflicts.length} conflicting booking(s).` : ""}</div></div>}
      {priced && veh && (
        <div className="card acc" style={{ marginTop: 14, background: "var(--brand-50)", borderColor: "var(--brand-100)" }}>
          <div className="u-between" style={{ marginBottom: 8 }}><span className="u-flex" style={{ gap: 8 }}><Badge tone="ok" dot>Available</Badge><BookingTypePill type={type} /></span><span className="sub">{priced.days} day(s){priced.km_included != null ? ` · ${priced.km_included} km included` : " · unlimited km"}</span></div>
          <div className="kv" style={{ margin: 0 }}>
            <div><span>Subtotal</span><b>{rupees(priced.subtotal)}</b></div>
            <div><span>GST {priced.gst_pct}% · SAC {priced.sac}</span><b>{rupees(priced.tax)}</b></div>
            <div><span>Deposit</span><b>{rupees(priced.deposit ?? veh.deposit)}</b></div>
            <div><span>Total</span><b style={{ fontSize: 18, color: "var(--brand-700)" }}>{rupees(priced.total)}</b></div>
          </div>
        </div>
      )}
    </Modal>
  );
}
