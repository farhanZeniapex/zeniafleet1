import React, { useMemo, useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { StatCard, StatGrid, Card, Button, Segmented, EmptyState, Skeleton, Badge } from "../../components/ui.jsx";
import { CarArt, Plate, CarTypeList, carClass, classLabel, CLASS_ORDER, RENT_STATUS_TONE, RENT_STATUS_LABEL, Agenda, BookingTypePill, VehiclePicker } from "../../components/car.jsx";
import { toast } from "../../components/toast.jsx";
import Icon from "../../icons.jsx";
import { RENTAL_STATUS, RentalPill, useRentalMaps, rupees, fmtDate, fmtDateTime } from "./_shared.jsx";

const DAY = 86400000;
const HOLD = ["confirmed", "ready", "handover", "active", "extension_requested", "overdue", "inspection"];
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const iso = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
const toneOf = (st) => RENTAL_STATUS[st]?.tone || "muted";
// A car still out after its return time has not come back: draw its booking up
// to now (the API keeps it blocked until check-in), not up to the missed time.
const OUT = ["handover", "active", "extension_requested", "overdue"];
const endOf = (b) => {
  if (b.actual_return_at) return new Date(b.actual_return_at).getTime();
  const r = new Date(b.return_at).getTime();
  return OUT.includes(b.status) && r < Date.now() ? Date.now() : r;
};
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Availability Calendar in three calendar types, the way a rental desk reads it:
 *  Timeline: one lane per car, booking bars across the days (who has which car, when).
 *  Month: cars out per day with the bookings listed inside each day.
 *  Day: the yard schedule for one day, pickups and returns in time order.
 */
export default function RentalAvailability() {
  const [view, setView] = useState("timeline");
  const [span, setSpan] = useState(14);
  const [anchor, setAnchor] = useState(() => iso(new Date()));
  const [cls, setCls] = useState("");
  const [selDay, setSelDay] = useState(null);
  const [probe, setProbe] = useState(false);
  const [sel, setSel] = useState(null);

  const fleetQ = useAsync(() => api("/rental/vehicles"), []);
  const bookingsQ = useAsync(() => api("/rental/bookings?limit=500"), []);
  const maps = useRentalMaps();
  const allVehicles = (fleetQ.data?.vehicles || []).filter((v) => v.listed);
  const vehicles = cls ? allVehicles.filter((v) => carClass(v) === cls) : allVehicles;
  const bookings = (bookingsQ.data?.bookings || []).filter((b) => HOLD.includes(b.status));
  const vehIds = new Set(vehicles.map((v) => v.vehicle_id));

  const byStatus = {};
  for (const v of allVehicles) byStatus[v.rental_status] = (byStatus[v.rental_status] || 0) + 1;
  const today0 = startOfDay(new Date()).getTime();
  const next7 = bookings.filter((b) => { const s = new Date(b.pickup_at).getTime(), e = endOf(b); return s < today0 + 7 * DAY && e > today0; }).length;

  const bookingsFor = (v) => bookings.filter((b) => b.vehicle_id === v.vehicle_id);
  const shift = (dir) => {
    const d = new Date(anchor + "T00:00:00");
    if (view === "month") d.setMonth(d.getMonth() + dir); else if (view === "day") d.setDate(d.getDate() + dir); else d.setDate(d.getDate() + dir * span);
    setAnchor(iso(d)); setSelDay(null);
  };
  const loading = fleetQ.loading && !fleetQ.data;

  return (
    <>
      <div className="page-head">
        <div><h1>Availability Calendar</h1><div className="sub">Every listed car, day by day, from live reservations. Switch between the per-car timeline, the month grid and the day schedule.</div></div>
        <div className="page-head__actions">
          <Button icon="search" primary onClick={() => setProbe(true)}>Check a window</Button>
        </div>
      </div>

      <StatGrid cols={5}>
        <StatCard label="Listed cars" value={allVehicles.length} icon="car" tone="brand" loading={loading} />
        <StatCard label="Available now" value={byStatus.available || 0} icon="checkCircle" tone="ok" loading={loading} />
        <StatCard label="On rent" value={byStatus.on_rent || 0} icon="navigation" tone="info" loading={loading} />
        <StatCard label="Booked next 7 days" value={next7} icon="calendar" tone="violet" sub="reservations touching the week" loading={loading} />
        <StatCard label="Maintenance" value={byStatus.maintenance || 0} icon="wrench" tone={byStatus.maintenance ? "bad" : "ink"} loading={loading} />
      </StatGrid>

      <div className="u-between" style={{ marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div className="u-flex" style={{ gap: 10, flexWrap: "wrap" }}>
          <Segmented value={view} onChange={(v) => { setView(v); setSelDay(null); }} options={[
            { value: "timeline", label: "Timeline", icon: "timeline" }, { value: "month", label: "Month", icon: "grid" }, { value: "day", label: "Day", icon: "rows" },
          ]} />
          <div className="chiprow">
            <button type="button" className={`chip ${cls === "" ? "on" : ""}`} onClick={() => setCls("")}>All classes</button>
            {CLASS_ORDER.filter((k) => allVehicles.some((v) => carClass(v) === k)).map((k) => (
              <button key={k} type="button" className={`chip ${cls === k ? "on" : ""}`} onClick={() => setCls(k)}><CarArt cls={k} width={30} plain style={{ marginLeft: -4 }} />{classLabel(k)}</button>
            ))}
          </div>
        </div>
        <div className="u-flex" style={{ gap: 6 }}>
          <Button icon="chevronLeft" aria-label="Earlier" onClick={() => shift(-1)} />
          <input type="date" className="input" style={{ width: 160 }} value={anchor} onChange={(e) => { setAnchor(e.target.value || iso(new Date())); setSelDay(null); }} />
          {view === "timeline" && <select className="input" style={{ width: 110 }} value={span} onChange={(e) => setSpan(Number(e.target.value))}>{[7, 14, 21, 30].map((n) => <option key={n} value={n}>{n} days</option>)}</select>}
          <Button icon="chevronRight" aria-label="Later" onClick={() => shift(1)} />
          <Button onClick={() => { setAnchor(iso(new Date())); setSelDay(null); }}>Today</Button>
        </div>
      </div>

      {loading ? <Skeleton rows={4} /> : !vehicles.length ? (
        <EmptyState icon="car" title="No cars listed for rental yet" hint="List a car from Onboarding & Compliance and it appears here with its bookings." />
      ) : view === "timeline" ? (
        <Timeline vehicles={vehicles} bookingsFor={bookingsFor} anchor={anchor} span={span} maps={maps} onPick={setSel} />
      ) : view === "month" ? (
        <MonthGrid vehicles={vehicles} bookings={bookings.filter((b) => vehIds.has(b.vehicle_id))} anchor={anchor} selDay={selDay} onSelDay={setSelDay} maps={maps} onPick={setSel} />
      ) : (
        <DayView vehicles={vehicles} bookings={bookings.filter((b) => vehIds.has(b.vehicle_id))} day={anchor} maps={maps} onPick={setSel} />
      )}

      {view === "timeline" && (
        <div className="dotlist" style={{ marginTop: 12 }}>
          <span><i style={{ background: "var(--info)" }} />Confirmed / ready</span><span><i style={{ background: "var(--ok)" }} />On rent</span><span><i style={{ background: "var(--warn)" }} />Handover / inspection</span><span><i style={{ background: "var(--bad)" }} />Overdue</span><span><i style={{ background: "#CBD3E1" }} />Maintenance</span>
        </div>
      )}

      {sel && <BookingPeek b={sel} maps={maps} onClose={() => setSel(null)} />}
      {probe && <ProbeModal vehicles={allVehicles} onClose={() => setProbe(false)} />}
    </>
  );
}

/* ---------------- Timeline: one lane per car ---------------- */
function Timeline({ vehicles, bookingsFor, anchor, span, maps, onPick }) {
  const day0 = startOfDay(anchor + "T00:00:00").getTime();
  const days = Array.from({ length: span }, (_, i) => new Date(day0 + i * DAY));
  const total = span * DAY;
  const now = Date.now();
  const nowPct = now > day0 && now < day0 + total ? ((now - day0) / total) * 100 : null;
  const gridCols = `repeat(${span}, minmax(0, 1fr))`;
  return (
    <div className="tlcal">
      <div className="tlcal__corner">{vehicles.length} cars · {span} days</div>
      <div className="tlcal__days" style={{ gridTemplateColumns: gridCols }}>
        {days.map((d, i) => { const t = iso(d) === iso(new Date()); const w = d.getDay() === 0 || d.getDay() === 6; return <div key={i} className={`tlcal__day ${t ? "today" : ""} ${w ? "wknd" : ""}`}><small>{WD[(d.getDay() + 6) % 7]}</small>{d.getDate()}{span <= 14 ? <small style={{ textTransform: "none", letterSpacing: 0 }}>{d.toLocaleDateString("en-IN", { month: "short" })}</small> : null}</div>; })}
      </div>
      {vehicles.map((v) => {
        const list = bookingsFor(v).filter((b) => { const s = new Date(b.pickup_at).getTime(), e = endOf(b); return e > day0 && s < day0 + total; });
        const maint = v.rental_status === "maintenance";
        return (
          <React.Fragment key={v.vehicle_id}>
            <div className="tlcal__veh">
              <CarArt cls={v} width={54} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <b className="u-ellipsis">{v.brand_model || "Vehicle"}</b>
                <div className="u-flex" style={{ gap: 6, rowGap: 4, marginTop: 3, flexWrap: "wrap" }}><Plate no={v.registration_number} size="sm" /><span className={`pill tiny ${RENT_STATUS_TONE[v.rental_status] || "muted"}`}>{RENT_STATUS_LABEL[v.rental_status] || "Listed"}</span></div>
              </div>
            </div>
            <div className={`tlcal__lane ${maint ? "maint" : ""}`} style={{ backgroundSize: `${100 / span}% 100%` }}>
              {nowPct != null && <span className="tlcal__now" style={{ left: `${nowPct}%` }} />}
              {list.map((b) => {
                const s = Math.max(day0, new Date(b.pickup_at).getTime()), e = Math.min(day0 + total, endOf(b));
                const left = ((s - day0) / total) * 100, width = Math.max(1.2, ((e - s) / total) * 100);
                const tone = toneOf(b.status);
                return (
                  <button key={b.id} type="button" className={`tlcal__bar tlcal__bar--${tone}`} style={{ left: `calc(${left}% + 2px)`, width: `calc(${width}% - 4px)` }} onClick={() => onPick(b)} title={`${b.booking_no} · ${RENTAL_STATUS[b.status]?.label || b.status} · ${fmtDate(b.pickup_at)} to ${fmtDate(b.return_at)}`}>
                    <span className="u-ellipsis">{b.booking_no || "#" + b.id}</span>
                    {width > 14 && <small className="u-ellipsis">{maps.custLabel(b.customer_ref)}</small>}
                  </button>
                );
              })}
              {!list.length && !maint && <span style={{ position: "absolute", left: 10, top: 22, fontSize: 11.5, color: "var(--text-4)", fontWeight: 600 }}>Free all window</span>}
              {maint && <span style={{ position: "absolute", left: 10, top: 22, fontSize: 11.5, color: "var(--text-3)", fontWeight: 600 }}><Icon name="wrench" size={12} /> In maintenance</span>}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}

/* ---------------- Month grid: cars out per day ---------------- */
function MonthGrid({ vehicles, bookings, anchor, selDay, onSelDay, maps, onPick }) {
  const a = new Date(anchor + "T00:00:00");
  const first = new Date(a.getFullYear(), a.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7;
  const nDays = new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: nDays }, (_, i) => new Date(a.getFullYear(), a.getMonth(), i + 1));
  const todayIso = iso(new Date());
  const perDay = useMemo(() => {
    const m = {};
    for (const d of cells) {
      const ds = d.getTime(), de = ds + DAY;
      const out = bookings.filter((b) => new Date(b.pickup_at).getTime() < de && endOf(b) > ds);
      const pick = out.filter((b) => new Date(b.pickup_at).getTime() >= ds && new Date(b.pickup_at).getTime() < de).length;
      const ret = out.filter((b) => { const e = new Date(b.actual_return_at || b.return_at).getTime(); return e >= ds && e < de; }).length;
      m[iso(d)] = { out, pick, ret };
    }
    return m;
  }, [bookings, anchor]); // eslint-disable-line
  const cap = vehicles.length || 1;
  const level = (n) => (n === 0 ? "" : n / cap >= 0.9 ? "l3" : n / cap >= 0.6 ? "l2" : "l1");
  const day = selDay && perDay[selDay];
  return (
    <>
      <Card flush style={{ padding: 16 }}>
        <div className="u-between" style={{ marginBottom: 12 }}>
          <div><b style={{ fontSize: 15 }}>{a.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</b><div className="sub">Each day lists the bookings that hold a car. Click a day for the full schedule.</div></div>
          <div className="dotlist"><span><i style={{ background: "var(--ok-100)", border: "1px solid var(--ok)" }} />under 60% of fleet out</span><span><i style={{ background: "var(--warn-100)", border: "1px solid var(--warn)" }} />60 to 90%</span><span><i style={{ background: "var(--bad-100)", border: "1px solid var(--bad)" }} />90%+ (nearly sold out)</span></div>
        </div>
        <div className="mcal" style={{ marginBottom: 6 }}>{WD.map((w) => <div key={w} className="mcal__dow">{w}</div>)}</div>
        <div className="mcal">
          {Array.from({ length: lead }).map((_, i) => <div key={"p" + i} className="mcal__cell pad" />)}
          {cells.map((d) => {
            const k = iso(d), info = perDay[k], lv = level(info.out.length);
            const bg = lv === "l3" ? "var(--bad-50)" : lv === "l2" ? "var(--warn-50)" : lv === "l1" ? "var(--ok-50)" : "var(--surface)";
            return (
              <button key={k} type="button" className={`mcal__cell ${k === todayIso ? "today" : ""} ${selDay === k ? "on" : ""}`} style={{ background: bg }} onClick={() => onSelDay(selDay === k ? null : k)}>
                <div className="mcal__d"><span>{d.getDate()}</span>{info.out.length > 0 && <small>{info.out.length} / {cap} out</small>}</div>
                <div className="mcal__chips">
                  {info.out.slice(0, 2).map((b) => <span key={b.id} className={`mcal__chip`} style={{ background: `var(--${toneOf(b.status) === "muted" ? "text-4" : toneOf(b.status)})`, color: toneOf(b.status) === "warn" ? "#1C2430" : "#fff" }}>{b.booking_no || "#" + b.id} · {maps.vehLabel(b.vehicle_id).slice(-4)}</span>)}
                  {info.out.length > 2 && <span className="mcal__more">+{info.out.length - 2} more</span>}
                </div>
                {(info.pick > 0 || info.ret > 0) && <div className="sub" style={{ fontSize: 10.5, marginTop: "auto" }}>{info.pick ? `${info.pick} pickup${info.pick > 1 ? "s" : ""}` : ""}{info.pick && info.ret ? " · " : ""}{info.ret ? `${info.ret} return${info.ret > 1 ? "s" : ""}` : ""}</div>}
              </button>
            );
          })}
        </div>
      </Card>
      {selDay && (
        <Card title={new Date(selDay + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "long" })} sub={`${day.out.length} car${day.out.length === 1 ? "" : "s"} out · ${day.pick} pickup${day.pick === 1 ? "" : "s"} · ${day.ret} return${day.ret === 1 ? "" : "s"}`} actions={<Button small icon="x" onClick={() => onSelDay(null)}>Close</Button>} style={{ marginTop: 14 }}>
          <DayAgenda bookings={day.out} day={selDay} maps={maps} onPick={onPick} />
        </Card>
      )}
    </>
  );
}

/* ---------------- Day view: the yard schedule ---------------- */
function DayView({ vehicles, bookings, day, maps, onPick }) {
  const ds = new Date(day + "T00:00:00").getTime(), de = ds + DAY;
  const out = bookings.filter((b) => new Date(b.pickup_at).getTime() < de && endOf(b) > ds);
  const busyIds = new Set(out.map((b) => b.vehicle_id));
  const free = vehicles.filter((v) => !busyIds.has(v.vehicle_id) && v.rental_status !== "maintenance");
  const maint = vehicles.filter((v) => v.rental_status === "maintenance");
  return (
    <div className="grid-2-1">
      <Card title={new Date(day + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "long" })} sub="Pickups and returns at the yard, in time order">
        <DayAgenda bookings={out} day={day} maps={maps} onPick={onPick} />
      </Card>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Card title="Free that day" sub={`${free.length} car${free.length === 1 ? "" : "s"} can still be booked`}>
          {!free.length ? <div className="empty" style={{ padding: "14px 0" }}>Fully booked.</div> : (
            <div className="rows" style={{ display: "flex", flexDirection: "column" }}>
              {free.map((v) => <div key={v.vehicle_id} className="u-flex" style={{ gap: 10, padding: "7px 0", borderBottom: "1px solid var(--line-2)" }}><CarArt cls={v} width={46} /><div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 13 }}>{v.brand_model}</b><div className="sub">{classLabel(carClass(v))}{v.daily_rate ? ` · ${rupees(v.daily_rate)}/day` : ""}</div></div><Plate no={v.registration_number} size="sm" /></div>)}
            </div>
          )}
        </Card>
        {maint.length > 0 && <Card title="In maintenance" sub="Not bookable until released">{maint.map((v) => <div key={v.vehicle_id} className="u-flex" style={{ gap: 10, padding: "6px 0" }}><CarArt cls={v} width={46} /><b style={{ fontSize: 13 }}>{v.brand_model}</b><Plate no={v.registration_number} size="sm" /></div>)}</Card>}
      </div>
    </div>
  );
}

function DayAgenda({ bookings, day, maps, onPick }) {
  const ds = new Date(day + "T00:00:00").getTime(), de = ds + DAY;
  const items = [];
  for (const b of bookings) {
    const p = new Date(b.pickup_at).getTime(), r = new Date(b.actual_return_at || b.return_at).getTime();
    if (p >= ds && p < de) items.push({ at: b.pickup_at, title: `Pickup · ${maps.vehLabel(b.vehicle_id)} · ${b.booking_no || "#" + b.id}`, sub: `${maps.custLabel(b.customer_ref)} · ${maps.vehSub(b.vehicle_id)} · ${b.pickup_location || "hub"}`, tone: "info", icon: "key", onClick: () => onPick(b) });
    if (r >= ds && r < de) items.push({ at: b.actual_return_at || b.return_at, title: `Return · ${maps.vehLabel(b.vehicle_id)} · ${b.booking_no || "#" + b.id}`, sub: `${maps.custLabel(b.customer_ref)} · ${b.status === "overdue" ? "OVERDUE" : "inspection and settlement"}`, tone: b.status === "overdue" ? "bad" : "ok", icon: "recon", onClick: () => onPick(b) });
    if (p < ds && r >= de) items.push({ at: new Date(ds + 8 * 36e5).toISOString(), title: `On rent · ${maps.vehLabel(b.vehicle_id)} · ${b.booking_no || "#" + b.id}`, sub: `${maps.custLabel(b.customer_ref)} · out since ${fmtDate(b.pickup_at)}, due ${fmtDate(b.return_at)}`, tone: b.status === "overdue" ? "bad" : "brand", icon: "navigation", onClick: () => onPick(b) });
  }
  items.sort((a, b) => new Date(a.at) - new Date(b.at));
  return <Agenda items={items} empty="No pickups, returns or cars out on this day." />;
}

/* ---------------- one booking, peeked from any calendar ---------------- */
function BookingPeek({ b, maps, onClose }) {
  const v = maps.vBy[b.vehicle_id];
  return (
    <Modal title={<span className="mh"><CarArt cls={v || b} width={64} /><span>{b.booking_no || "#" + b.id}<small>{maps.vehLabel(b.vehicle_id)} · {v?.brand_model || ""}</small></span></span>} onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      <div className="u-flex" style={{ gap: 8, marginBottom: 12, flexWrap: "wrap" }}><RentalPill status={b.status} /><BookingTypePill b={b} /><Badge>{b.source || "office"}</Badge></div>
      <div className="kv">
        <div><span>Customer</span><b>{maps.custLabel(b.customer_ref)}</b></div>
        <div><span>Car</span><b><Plate no={v?.registration_number} size="sm" /></b></div>
        <div><span>Pickup</span><b>{fmtDateTime(b.pickup_at)}</b></div>
        <div><span>Return</span><b>{fmtDateTime(b.actual_return_at || b.return_at)}</b></div>
        <div><span>Total</span><b>{rupees(b.total)}</b></div>
        <div><span>Deposit</span><b>{rupees(b.deposit_amount)}</b></div>
      </div>
      <div className="callout" style={{ marginTop: 14 }}><Icon name="info" size={15} /><div>Open <b>Reservations</b> to confirm, allot, hand over or cancel this booking.</div></div>
    </Modal>
  );
}

function ProbeModal({ vehicles, onClose }) {
  const [vehId, setVehId] = useState("");
  const [pickup, setPickup] = useState("");
  const [ret, setRet] = useState("");
  const [res, setRes] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setErr(""); setRes(null); setBusy(true);
    try { setRes(await api("/rental/availability", { method: "POST", body: { vehicle_id: Number(vehId), pickup_at: pickup, return_at: ret } })); }
    catch (e) { setErr(e.message); toast.bad("Check failed", e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Check a window" wide onClose={onClose}
      actions={<><Button onClick={onClose}>Close</Button><Button primary icon="search" busy={busy} disabled={!vehId || !pickup || !ret} onClick={run}>Check availability</Button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="eyebrow" style={{ marginBottom: 8 }}>Car</div>
      <VehiclePicker vehicles={vehicles} value={vehId} onChange={(id) => { setVehId(String(id)); setRes(null); }} rate={(v) => (v.daily_rate ? rupees(v.daily_rate) + "/day" : "")} />
      <div className="rental-grid2" style={{ marginTop: 14 }}>
        <label className="field">Pickup<input type="datetime-local" value={pickup} onChange={(e) => { setPickup(e.target.value); setRes(null); }} /></label>
        <label className="field">Return<input type="datetime-local" value={ret} onChange={(e) => { setRet(e.target.value); setRes(null); }} /></label>
      </div>
      {res && (res.available
        ? <div className="ok-note" style={{ marginTop: 14 }}><Icon name="checkCircle" size={16} /><div><b>Available</b> for this window.</div></div>
        : <div className="error-note" style={{ marginTop: 14, flexDirection: "column", alignItems: "stretch" }}><div className="u-flex"><Icon name="alert" size={16} /><b>Not available</b></div>
            {res.conflicts?.length ? <div style={{ marginTop: 6 }}>{res.conflicts.map((c) => <div key={c.id} className="sub" style={{ color: "inherit" }}>{c.booking_no || `#${c.id}`}: {fmtDate(c.pickup_at)} to {fmtDate(c.return_at)}</div>)}</div> : null}
          </div>)}
    </Modal>
  );
}
