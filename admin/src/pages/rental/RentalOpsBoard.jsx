import React from "react";
import { useNavigate } from "react-router-dom";
import { api, currentUser } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { StatCard, StatGrid, Card, Button, EmptyState, Skeleton, greeting } from "../../components/ui.jsx";
import { BarChart, DonutChart, LineChart } from "../../components/charts.jsx";
import Icon from "../../icons.jsx";
import { CarTypeList, Agenda, CarArt, Plate, BookingTypePill } from "../../components/car.jsx";
import { useRentalMaps, fmtDateTime, rupees, rupeesShort, RentalPill } from "./_shared.jsx";

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// Monday-first weekday index for a yyyy-mm-dd date
const wdIndex = (iso) => (new Date(iso + "T00:00:00").getDay() + 6) % 7;
const loadLevel = (n) => (n >= 10 ? "l3" : n >= 6 ? "l2" : n >= 1 ? "l1" : "");
const barColor = (n) => (n >= 10 ? "var(--bad)" : n >= 6 ? "var(--warn)" : "var(--brand)");
const shortDay = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short" });

/**
 * Operations Board: the desk's first screen. Today at a glance, the next 30
 * days of cars out, the fleet split, and everything that needs a human now.
 */
export default function RentalOpsBoard() {
  const navigate = useNavigate();
  const user = currentUser();
  const q = useAsync(() => api("/rental/ops-board"), []);
  const fleet = useAsync(() => api("/rental/analytics/fleet").catch(() => null), []);
  const maps = useRentalMaps();
  const [sel, setSel] = React.useState(null);

  const d = q.data;
  const counts = d?.counts || {};
  const cal = d?.calendar || [];
  const win = d?.window_bookings || [];
  const by = fleet.data?.by_status || {};
  const fleetTotal = fleet.data?.total ?? Object.values(by).reduce((s, n) => s + (Number(n) || 0), 0);

  const byDay = React.useMemo(() => {
    const m = {};
    const ms = (x) => new Date(x).getTime();
    for (const c of cal) {
      const dStart = new Date(c.date + "T00:00:00").getTime(), dEnd = dStart + 86400000;
      m[c.date] = win.filter((b) => ms(b.pickup_at) < dEnd && ms(b.return_at) >= dStart);
    }
    return m;
  }, [cal, win]);

  const lead = cal.length ? wdIndex(cal[0].date) : 0;
  const today = cal[0];
  const outSeries = cal.map((c) => c.cars_out);
  const peak = cal.reduce((m, c) => Math.max(m, c.cars_out), 0);
  const peakDay = cal.find((c) => c.cars_out === peak);
  const utilisation = fleetTotal ? Math.round(((today?.cars_out || 0) / fleetTotal) * 100) : null;

  const attention = [
    counts.overdue > 0 && { tone: "bad", icon: "clock", t: `${counts.overdue} overdue return${counts.overdue > 1 ? "s" : ""}`, s: "Call the customer; escalate on tracking if unreachable", to: "/w/vehicle_rental/reservations" },
    counts.inquiries > 0 && { tone: "warn", icon: "phone", t: `${counts.inquiries} inquir${counts.inquiries > 1 ? "ies" : "y"} waiting for a call`, s: "No rates go out until the office confirms", to: "/w/vehicle_rental/inquiries" },
    counts.pending > 0 && { tone: "warn", icon: "calendar", t: `${counts.pending} booking${counts.pending > 1 ? "s" : ""} awaiting confirmation`, s: "Confirm or release the car", to: "/w/vehicle_rental/reservations" },
    counts.returning_today > 0 && { tone: "info", icon: "recon", t: `${counts.returning_today} return${counts.returning_today > 1 ? "s" : ""} due today`, s: "Inspection and settlement at the yard", to: "/w/vehicle_rental/returns-charges" },
    (by.maintenance || 0) > 0 && { tone: "warn", icon: "wrench", t: `${by.maintenance} car${by.maintenance > 1 ? "s" : ""} in maintenance`, s: "Not bookable until released", to: "/w/vehicle_rental/compliance" },
  ].filter(Boolean);

  const todayIso = cal[0]?.date;
  const yard = React.useMemo(() => {
    if (!todayIso) return [];
    const ds = new Date(todayIso + "T00:00:00").getTime(), de = ds + 86400000, items = [];
    for (const b of win) {
      const p = new Date(b.pickup_at).getTime(), r = new Date(b.actual_return_at || b.return_at).getTime();
      if (p >= ds && p < de) items.push({ at: b.pickup_at, title: `Pickup · ${maps.vehLabel(b.vehicle_id)} · ${b.booking_no || "#" + b.id}`, sub: `${maps.custLabel(b.customer_ref)} · ${maps.vehSub(b.vehicle_id)}`, tone: "info", icon: "key", onClick: () => navigate("/w/vehicle_rental/reservations") });
      if (r >= ds && r < de) items.push({ at: b.actual_return_at || b.return_at, title: `Return · ${maps.vehLabel(b.vehicle_id)} · ${b.booking_no || "#" + b.id}`, sub: `${maps.custLabel(b.customer_ref)} · inspection and settlement`, tone: b.status === "overdue" ? "bad" : "ok", icon: "recon", onClick: () => navigate("/w/vehicle_rental/returns-charges") });
    }
    return items.sort((a, b) => new Date(a.at) - new Date(b.at));
  }, [win, todayIso, maps.vehicles.length, maps.customers.length]); // eslint-disable-line
  const dateLong = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  const loading = q.loading && !d;

  return (
    <>
      <div className="hero">
        <div>
          <div className="hero__hi">{greeting()}, {(user?.name || "there").split(" ")[0]}</div>
          <div className="hero__sub">{dateLong} · {today ? `${today.cars_out} car${today.cars_out === 1 ? "" : "s"} out today, ${today.returns} returning, ${today.pickups} going out` : "loading today's board"}</div>
        </div>
        <div className="hero__actions">
          <Button primary icon="plus" onClick={() => navigate("/w/vehicle_rental/reservations")}>New reservation</Button>
          <Button icon="send" onClick={() => navigate("/w/vehicle_rental/vendors")}>Push a duty</Button>
          <Button icon="refresh" aria-label="Refresh" title="Refresh" onClick={() => { q.reload?.(); fleet.reload?.(); }} />
        </div>
      </div>

      <StatGrid cols={6}>
        <StatCard label="On trip now" value={counts.on_trip ?? 0} icon="car" tone="info" spark={outSeries.slice(0, 14)} sub="cars out right now" onClick={() => navigate("/w/vehicle_rental/reservations")} loading={loading} />
        <StatCard label="Upcoming duties" value={counts.upcoming ?? 0} icon="calendar" tone="brand" sub="confirmed, not yet handed over" onClick={() => navigate("/w/vehicle_rental/reservations")} loading={loading} />
        <StatCard label="Returning today" value={counts.returning_today ?? 0} icon="recon" tone="ok" sub="due back at the yard" onClick={() => navigate("/w/vehicle_rental/returns-charges")} loading={loading} />
        <StatCard label="Overdue" value={counts.overdue ?? 0} icon="clock" tone={counts.overdue ? "bad" : "ink"} sub={counts.overdue ? "needs a call now" : "nothing overdue"} onClick={() => navigate("/w/vehicle_rental/reservations")} loading={loading} />
        <StatCard label="Pending confirmation" value={counts.pending ?? 0} icon="alertCircle" tone={counts.pending ? "warn" : "ink"} sub="hold the car or release it" onClick={() => navigate("/w/vehicle_rental/reservations")} loading={loading} />
        <StatCard label="Inquiries waiting" value={counts.inquiries ?? 0} icon="phone" tone={counts.inquiries ? "warn" : "ink"} sub="website, app and phone leads" onClick={() => navigate("/w/vehicle_rental/inquiries")} loading={loading} />
      </StatGrid>

      <div className="grid-2-1" style={{ marginBottom: 16 }}>
        <Card title="Cars out, next 30 days" sub={peakDay ? `Peak ${peak} on ${shortDay(peakDay.date)}. Amber from 6 cars, red from 10.` : "How many cars are on the road each day"}
          actions={<span className="pill outline">{utilisation != null ? `${utilisation}% of fleet today` : "live"}</span>}>
          {loading ? <Skeleton card style={{ height: 200 }} /> : (
            <BarChart height={200} data={cal.map((c) => ({ label: new Date(c.date + "T00:00:00").getDate(), tip: shortDay(c.date), value: c.cars_out, color: barColor(c.cars_out) }))} format={(v) => `${Math.round(v)}${v === 1 ? " car" : " cars"}`} />
          )}
        </Card>
        <Card title="Fleet status" sub="Every listed car, by what it is doing now">
          {fleet.loading && !fleet.data ? <Skeleton card style={{ height: 180 }} /> : !fleetTotal ? (
            <EmptyState compact icon="car" title="No cars listed yet" hint="Onboard a car in Onboarding & Compliance and it appears here." />
          ) : (
            <DonutChart size={150} thickness={16} centerValue={fleetTotal} centerLabel="cars" segments={[
              { label: "Available", value: by.available || 0, color: "var(--ok)" },
              { label: "On rent", value: by.on_rent || 0, color: "var(--brand)" },
              { label: "Booked", value: by.booked || 0, color: "var(--info)" },
              { label: "Maintenance", value: by.maintenance || 0, color: "var(--bad)" },
              { label: "Inspection", value: by.inspection || 0, color: "var(--violet)" },
            ].filter((s) => s.value > 0)} />
          )}
          <div className="divider" />
          <div className="kv" style={{ margin: 0, gridTemplateColumns: "1fr 1fr 1fr" }}>
            <div><span>Completed 30d</span><b>{counts.completed_30d ?? 0}</b></div>
            <div><span>Revenue 30d</span><b>{rupees(counts.revenue_30d)}</b></div>
            <div><span>Cancelled 30d</span><b className={counts.cancelled_30d ? "t-warn" : ""}>{counts.cancelled_30d ?? 0}</b></div>
          </div>
        </Card>
      </div>

      <div className="grid-2-1" style={{ marginBottom: 16 }}>
        <Card title="Next 30 days" sub="Each day shows how many cars are out. Click a day to see which."
          actions={<div className="heat-legend"><span><i style={{ background: "var(--surface)" }} />free</span><span><i style={{ background: "var(--ok-50)" }} />1 to 5</span><span><i style={{ background: "var(--warn-50)" }} />6 to 9</span><span><i style={{ background: "var(--bad-50)" }} />10+</span></div>}>
          {loading ? <Skeleton rows={4} /> : (
            <>
              <div className="heat" style={{ marginBottom: 8 }}>{WD.map((w) => <div key={w} className="heat__dow">{w}</div>)}</div>
              <div className="heat">
                {Array.from({ length: lead }).map((_, i) => <div key={"e" + i} className="heat__cell heat__pad" />)}
                {cal.map((c, i) => {
                  const dd = new Date(c.date + "T00:00:00");
                  return (
                    <button key={c.date} type="button" className={`heat__cell ${loadLevel(c.cars_out)} ${sel === c.date ? "on" : ""} ${i === 0 ? "today" : ""}`} onClick={() => setSel(sel === c.date ? null : c.date)}>
                      <span className="heat__d">{dd.getDate()} <span style={{ color: "var(--text-4)", fontWeight: 500 }}>{dd.toLocaleDateString("en-IN", { month: "short" })}</span></span>
                      <span className="heat__n">{c.cars_out}<small>out</small></span>
                      <span className="heat__io">
                        {c.pickups > 0 && <span className="out" title="pickups"><Icon name="arrowUpRight" size={10} strokeWidth={2.4} /> {c.pickups}</span>}
                        {c.returns > 0 && <span className="in" title="returns"><Icon name="arrowDownRight" size={10} strokeWidth={2.4} /> {c.returns}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </Card>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Card title="Needs attention" sub={attention.length ? `${attention.length} item${attention.length > 1 ? "s" : ""} waiting on the desk` : "Everything is on track"}>
            {!attention.length ? (
              <div className="u-flex" style={{ gap: 10, color: "var(--ok-700)", fontWeight: 600, padding: "6px 0" }}><Icon name="checkCircle" size={18} />All clear right now.</div>
            ) : (
              <div className="list list--tight">
                {attention.map((a) => (
                  <button key={a.t} type="button" className={`notif notif--${a.tone}`} style={{ padding: "8px 6px" }} onClick={() => navigate(a.to)}>
                    <span className="notif__ic"><Icon name={a.icon} size={16} /></span>
                    <span className="notif__body"><span className="notif__t">{a.t}</span><span className="notif__s">{a.s}</span></span>
                    <Icon name="chevronRight" size={14} style={{ color: "var(--text-4)", alignSelf: "center" }} />
                  </button>
                ))}
              </div>
            )}
          </Card>
          <Card title="Pickups vs returns" sub="Movements at the yard over the next 30 days">
            {loading ? <Skeleton card style={{ height: 150 }} /> : (
              <>
                <LineChart height={150} labels={cal.map((c) => new Date(c.date + "T00:00:00").getDate())} series={[
                  { name: "Pickups", data: cal.map((c) => c.pickups), color: "var(--info)" },
                  { name: "Returns", data: cal.map((c) => c.returns), color: "var(--ok)" },
                ]} format={(v) => Math.round(v)} />
                <div className="chart__legend"><span><i style={{ background: "var(--info)" }} />Pickups</span><span><i style={{ background: "var(--ok)" }} />Returns</span></div>
              </>
            )}
          </Card>
        </div>
      </div>

      <div className="grid-1-2" style={{ marginBottom: 16 }}>
        <Card title="Fleet by class" sub="Listed cars and how many of each are out right now" actions={<Button small onClick={() => navigate("/w/vehicle_rental/compliance")}>Fleet</Button>}>
          {maps.loading && !maps.vehicles.length ? <Skeleton rows={3} /> : <CarTypeList vehicles={maps.vehicles.filter((v) => v.listed)} onPick={() => navigate("/w/vehicle_rental/availability-calendar")} />}
        </Card>
        <Card title="Today at the yard" sub={yard.length ? `${yard.length} movement${yard.length === 1 ? "" : "s"} today, in time order` : "No pickups or returns scheduled today"} actions={<Button small icon="calendar" onClick={() => navigate("/w/vehicle_rental/availability-calendar")}>Calendar</Button>}>
          {loading ? <Skeleton rows={3} /> : <Agenda items={yard} empty="No pickups or returns today. The yard is quiet." />}
        </Card>
      </div>

      {sel && (
        <Card title={new Date(sel + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "long" })}
          sub={`${(byDay[sel] || []).length} car${(byDay[sel] || []).length === 1 ? "" : "s"} out on this day`}
          actions={<Button small icon="x" onClick={() => setSel(null)}>Close</Button>} flush>
          {!(byDay[sel] || []).length ? <EmptyState compact icon="car" title="No cars out on this day" /> : (
            <div className="table-wrap" style={{ border: 0, borderRadius: 0, boxShadow: "none" }}><table className="table">
              <thead><tr><th>Booking</th><th>Vehicle</th><th>Customer</th><th>Out</th><th>Due back</th><th>Status</th></tr></thead>
              <tbody>
                {(byDay[sel] || []).map((b) => (
                  <tr key={b.id} className="row-click" onClick={() => navigate("/w/vehicle_rental/reservations")}>
                    <td><strong>{b.booking_no || "#" + b.id}</strong></td>
                    <td>{maps.vehLabel ? maps.vehLabel(b.vehicle_id) : "#" + b.vehicle_id}<div className="sub">{maps.vehSub?.(b.vehicle_id)}</div></td>
                    <td>{maps.custLabel ? maps.custLabel(b.customer_ref) : (b.customer_ref ? "#" + b.customer_ref : "walk-in")}</td>
                    <td>{fmtDateTime(b.pickup_at)}</td>
                    <td>{fmtDateTime(b.return_at)}</td>
                    <td><RentalPill status={b.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </Card>
      )}
    </>
  );
}
