import React, { useEffect, useState } from "react";
import { ROLE } from "../App.jsx";
import * as api from "../api.js";

// A tiny async helper so each home reads the same way. Maps cleanly onto a
// FutureBuilder when this is ported to Flutter.
function useAsync(fn, deps) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  useEffect(() => {
    let live = true;
    setState({ loading: true, data: null, error: null });
    fn().then((d) => live && setState({ loading: false, data: d, error: null }))
      .catch((e) => live && setState({ loading: false, data: null, error: e.message }));
    return () => { live = false; };
  }, deps); // eslint-disable-line
  return state;
}

const money = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");
const dOnly = (s) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "");

export default function Home({ grant, canSwitch, onSwitch, onSignOut }) {
  const meta = ROLE[grant.role] || { tag: "", accent: "#F94F10" };
  return (
    <div className="app" style={{ "--accent": meta.accent }}>
      <header className="app-head">
        <div className="app-head-l">
          <span className="role-pill">{meta.tag}</span>
          <span className="app-who">{grant.name || "Welcome"}</span>
        </div>
        <div className="app-head-r">
          {canSwitch && <button className="head-btn" onClick={onSwitch}>Switch</button>}
          <button className="head-btn" onClick={onSignOut}>Sign out</button>
        </div>
      </header>

      <main className="app-body">
        {grant.role === "rider" && <RiderHome t={grant.token} />}
        {grant.role === "cust" && <RenterHome t={grant.token} />}
        {grant.role === "emp" && <EmployeeHome t={grant.token} name={grant.name} />}
        {grant.role === "client" && <DeskHome t={grant.token} />}
      </main>
    </div>
  );
}

function Loading() { return <div className="loading"><div className="spinner" /></div>; }
function ErrorBox({ msg }) { return <div className="err block">{msg}</div>; }

// ---- rider ---------------------------------------------------------------
function RiderHome({ t }) {
  const { loading, data, error } = useAsync(() => api.riderDashboard(t), [t]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox msg={error} />;
  const d = data || {};
  const next = d.next_trip || d.upcoming || null;
  return (
    <>
      <h2 className="hi">Hello{d.name ? `, ${String(d.name).split(" ")[0]}` : ""}</h2>
      <div className="stat-row">
        <Stat n={d.total_trips ?? 0} l="Trips" />
        <Stat n={money(d.total_spent)} l="Spent" />
        <Stat n={d.pending_payments ?? 0} l="Pending" />
      </div>
      <Card title="Next trip">
        {next ? (
          <div className="trip">
            <div className="trip-route">{next.pickup || next.from || "Pickup"} → {next.drop || next.to || "Drop"}</div>
            <div className="muted sm">{dOnly(next.date || next.pickup_time)} · {next.trip_type || next.service_type || "Cab"}</div>
          </div>
        ) : <Empty text="No upcoming trip." />}
      </Card>
      <ActionGrid actions={["Book a cab", "My trips", "Invoices"]} />
    </>
  );
}

// ---- self-drive renter ---------------------------------------------------
function RenterHome({ t }) {
  const { loading, data, error } = useAsync(() => api.custMe(t), [t]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox msg={error} />;
  const d = data || {};
  const kyc = d.kyc || d.rental_kyc || null;
  const status = (kyc && (kyc.status || kyc.kyc_status)) || "not started";
  const verified = String(status).toLowerCase().includes("verif");
  return (
    <>
      <h2 className="hi">Self-drive rental</h2>
      <Card title="Your KYC">
        <div className="kyc-row">
          <span className={`chip ${verified ? "ok" : "warn"}`}>{status}</span>
          <span className="muted sm">{verified ? "You can book and drive." : "Complete KYC to unlock booking."}</span>
        </div>
      </Card>
      <Card title="Profile">
        <Line k="Name" v={d.name} />
        <Line k="Phone" v={d.phone} />
        <Line k="Email" v={d.email} />
      </Card>
      <ActionGrid actions={["Search vehicles", "My rentals", kyc ? "Update KYC" : "Start KYC"]} />
    </>
  );
}

// ---- employee shuttle ----------------------------------------------------
function EmployeeHome({ t, name }) {
  const from = new Date().toISOString().slice(0, 10);
  const to = new Date(Date.now() + 6 * 864e5).toISOString().slice(0, 10);
  const me = useAsync(() => api.empMe(t), [t]);
  const roster = useAsync(() => api.empRoster(t, from, to), [t]);
  const [sosBusy, setSosBusy] = useState(false);
  const [sosDone, setSosDone] = useState(false);

  const raiseSos = async () => {
    if (!window.confirm("Raise an SOS alert to your transport desk now?")) return;
    setSosBusy(true);
    try { await api.empSos(t); setSosDone(true); }
    catch (e) { alert(e.message); }
    finally { setSosBusy(false); }
  };

  if (me.loading) return <Loading />;
  if (me.error) return <ErrorBox msg={me.error} />;
  const e = (me.data && me.data.employee) || {};
  const list = (roster.data && roster.data.roster) || [];
  return (
    <>
      <h2 className="hi">Hi{name ? `, ${String(name).split(" ")[0]}` : ""}</h2>
      <LiveTrip t={t} />
      <Card title="Your details">
        <Line k="Employee" v={e.emp_code} />
        <Line k="Department" v={e.department} />
      </Card>
      <Card title="This week's roster">
        {roster.loading ? <Loading /> : list.length ? (
          <div className="roster">
            {list.slice(0, 7).map((r) => (
              <div key={r.id} className="roster-row">
                <div className="roster-date">{dOnly(r.ride_date)}</div>
                <div className="roster-shift">{r.etms_shift?.name || r.shift_code || "Shift"} · {r.etms_shift?.direction || r.direction || ""}</div>
                {(r.etms_shift?.is_night) ? <span className="chip warn sm">Night</span> : null}
              </div>
            ))}
          </div>
        ) : <Empty text="No roster this week." />}
      </Card>
      <button className={`sos ${sosDone ? "done" : ""}`} disabled={sosBusy || sosDone} onClick={raiseSos}>
        {sosDone ? "SOS sent — help is being notified" : sosBusy ? "Sending…" : "Raise SOS"}
      </button>
    </>
  );
}

// Live-tracking card: the "your cab is coming, here it is on the map" moment.
// Polls the employee's active trip + the vehicle's last known position.
function LiveTrip({ t }) {
  const [trip, setTrip] = useState(null);
  const [track, setTrack] = useState(null);
  const [otp, setOtp] = useState(null);
  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const a = await api.empActiveTrip(t);
        if (!live) return;
        if (!a.trip) { setTrip(null); return; }
        setTrip(a.trip);
        const [tk, o] = await Promise.all([api.empTrack(t, a.trip.id).catch(() => null), api.empBoardingOtp(t, a.trip.id)]);
        if (!live) return;
        setTrack(tk); if (o && o.otp) setOtp(o.otp);
      } catch (_) { /* card just stays hidden */ }
    }
    load();
    const timer = setInterval(load, 12000);
    return () => { live = false; clearInterval(timer); };
  }, [t]);
  if (!trip) return null;
  const v = track && track.vehicle;
  const d = track && track.driver;
  const mapHref = v ? `https://www.google.com/maps?q=${v.lat},${v.lng}` : null;
  return (
    <section className="card live">
      <div className="live-top"><span className="live-dot" /><span className="live-label">Your cab is on the way</span></div>
      <div className="live-veh">{(d && d.vehicle_label) || trip.vehicle_label || "Cab assigned"}</div>
      <div className="muted sm">{d ? `${d.name} · ${d.phone_masked}` : "Driver assigned"}</div>
      <div className="live-actions">
        {mapHref && <a className="track-btn" href={mapHref} target="_blank" rel="noreferrer">Track on map</a>}
        {otp && <div className="board-otp"><span className="muted sm">Boarding OTP</span><span className="otp-code">{otp}</span></div>}
      </div>
    </section>
  );
}

// ---- corporate desk ------------------------------------------------------
function DeskHome({ t }) {
  const { loading, data, error } = useAsync(() => api.clientDashboard(t), [t]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox msg={error} />;
  const d = data || {};
  const recent = d.recent || d.recent_trips || [];
  return (
    <>
      <h2 className="hi">Travel desk</h2>
      <div className="stat-row">
        <Stat n={money(d.cycle_spend ?? d.spend)} l="This cycle" />
        <Stat n={d.cycle_trips ?? d.trips ?? 0} l="Trips" />
        <Stat n={money(d.outstanding)} l="Outstanding" />
      </div>
      <Card title="Live now">
        <div className="kyc-row">
          <span className="chip">{d.active ?? d.live ?? 0} active</span>
          <span className="chip warn">{d.pending ?? d.pending_requests ?? 0} pending</span>
        </div>
      </Card>
      <Card title="Recent trips">
        {recent.length ? (
          <div className="roster">
            {recent.slice(0, 6).map((r, i) => (
              <div key={r.id || i} className="roster-row">
                <div className="roster-date">{dOnly(r.date || r.trip_date)}</div>
                <div className="roster-shift">{r.guest || r.guest_name || "Guest"} · {r.route || `${r.from || ""}→${r.to || ""}`}</div>
              </div>
            ))}
          </div>
        ) : <Empty text="No trips this cycle." />}
      </Card>
      <ActionGrid actions={["Book a trip", "Invoices", "MIS pack"]} />
    </>
  );
}

// ---- shared bits ---------------------------------------------------------
function Stat({ n, l }) { return <div className="stat"><div className="stat-n">{n}</div><div className="stat-l">{l}</div></div>; }
function Card({ title, children }) { return <section className="card"><div className="card-t">{title}</div>{children}</section>; }
function Line({ k, v }) { return v ? <div className="line"><span className="line-k">{k}</span><span className="line-v">{v}</span></div> : null; }
function Empty({ text }) { return <div className="empty">{text}</div>; }
function ActionGrid({ actions }) {
  // These open the deeper flows, wired next as each role's screens land. For now
  // they are clearly inert so nothing pretends to work that does not.
  return (
    <div className="actions">
      {actions.map((a) => <button key={a} className="action" onClick={() => alert(`${a}: coming in the next build`)}>{a}</button>)}
    </div>
  );
}
