import React, { useEffect, useState, useCallback } from "react";
import { Routes, Route, NavLink, useNavigate, useParams, Navigate } from "react-router-dom";
import { api, openPdf, getToken, setToken, inr, dt } from "./api.js";

/**
 * CP1: the client's own window onto their trips.
 *
 * Everything on these screens is the client's side of the ledger only. The
 * fleet's buy price never reaches this bundle because the API never sends it.
 */

const STATUS_TONE = {
  assign_pending: ["#c98a1e", "#fdf3e2"], assigned: ["#4f46e5", "#eef0fe"],
  on_trip: ["#177a45", "#e9f7ee"], awaiting_slip: ["#b45309", "#fef3c7"],
  completed: ["#5a5680", "#f0f1f8"], billed: ["#9d174d", "#fce7f3"],
  settled: ["#177a45", "#e9f7ee"], cancelled: ["#b91c1c", "#fee2e2"],
};

const Pill = ({ status, label }) => {
  const [c, bg] = STATUS_TONE[status] || ["#5a5680", "#f0f1f8"];
  return <span className="pill" style={{ color: c, background: bg }}>{label || status}</span>;
};

const Err = ({ msg }) => (msg ? <div className="err">{msg}</div> : null);
// today in India, for the booking form's earliest date (QA-2026-11)
const todayIso = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

/* ------------------------------------------------------------ operator ---- */
/**
 * The company that runs this portal account (the client's transport provider):
 * its name for "Powered by ..." and "the ... ops desk", its logo and contact.
 * It comes from the API (identify, login, me), never from this bundle.
 */
const OperatorContext = React.createContext(null);
const useOperator = () => React.useContext(OperatorContext);
/** "the Pulpit ops desk", or "the ops desk" when the operator is not known */
const opsDesk = (op, what = "ops desk") => `the ${op?.name ? op.name + " " : ""}${what}`;
const PORTAL_TITLE = "Corporate Portal";
const titleFor = (op) => (op?.brand_name ? `${PORTAL_TITLE} · Powered by ${op.brand_name}` : PORTAL_TITLE);

/**
 * The brand of the address (step 1): the company that owns this host, or
 * ZeniaFleets on client.zeniafleets.com. A company gets its own client host
 * (for example client.pulpitcabs.com) by adding it to its tenant_settings
 * domains. In dev, ?brand_host=<host> pretends to be another host.
 */
function brandHost() {
  let h = window.location.hostname;
  if (import.meta.env.DEV) {
    const q = new URLSearchParams(window.location.search).get("brand_host");
    if (q) h = q.trim().toLowerCase();
  }
  return h;
}
const PLATFORM_HOST_BRAND = { is_tenant: false };
function useHostBrand() {
  const [brand, setBrand] = useState(null);
  useEffect(() => {
    let live = true;
    // plain fetch on purpose: api() turns a 401 into a reload, which would loop on this screen
    fetch(`/client/v1/branding?host=${encodeURIComponent(brandHost())}`)
      .then((r) => r.json())
      .then((j) => { if (live) setBrand(j && j.ok && j.branding ? j.branding : PLATFORM_HOST_BRAND); })
      .catch(() => { if (live) setBrand(PLATFORM_HOST_BRAND); });
    return () => { live = false; };
  }, []);
  return brand;
}

/** The host's company as an operator, or null on a ZeniaFleets host. */
const hostOperator = (b) => (b && b.is_tenant
  ? { name: b.short_name || b.brand_name, brand_name: b.brand_name, logo: b.logo || b.logo_url || null }
  : null);

/** "Powered by Pulpit · Zenia Fleets" with the operator's small logo, or ZeniaFleets alone. */
function PoweredBy({ op, logo = true }) {
  if (!op) return <div className="login-foot">Powered by ZeniaFleets</div>;
  if (!logo || !op.logo) return <div className="login-foot">{`Powered by ${op.name} · Zenia Fleets`}</div>;
  return (
    <div className="login-foot">
      <img src={op.logo} alt="" className="foot-logo" />{` Powered by ${op.name} · Zenia Fleets`}
    </div>
  );
}

/* --------------------------------------------------------------- login ---- */
/**
 * Two-phase branded sign-in. Phase 1 shows the brand of the address (the
 * company that owns this host, or ZeniaFleets); once the email is recognised,
 * the client's own logo surfaces from the background and the password step
 * slides in under THEIR brand, powered by their operator. Unknown email: an
 * honest no.
 */
function Login({ onIn }) {
  const hostBrand = useHostBrand();
  const [step, setStep] = useState("email"); // email | password
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ident, setIdent] = useState(null); // { company, logo, operator }
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);

  const nope = (msg) => { setErr(msg); setShake((n) => n + 1); };

  // Handoff from the Pulpit rider login (?email=…): prefill and jump straight to
  // this company's branded password step, so the corporate switch feels seamless.
  useEffect(() => {
    const pre = (new URLSearchParams(window.location.search).get("email") || "").trim();
    if (!pre) return;
    setEmail(pre);
    (async () => {
      try {
        const j = await api("/auth/identify", { method: "POST", body: { email: pre } });
        if (j.found) { setIdent({ company: j.company, logo: j.logo, operator: j.operator || null }); setStep("password"); }
      } catch (_) { /* stay on the email step */ }
      window.history.replaceState({}, "", window.location.pathname);
    })();
  }, []);

  const identify = async (e) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      const j = await api("/auth/identify", { method: "POST", body: { email } });
      if (!j.found) nope("This email isn't registered for portal access. Ask your transport provider.");
      else { setIdent({ company: j.company, logo: j.logo, operator: j.operator || null }); setStep("password"); }
    } catch (ex) { nope(ex.message); }
    setBusy(false);
  };

  const signIn = async (e) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      const j = await api("/auth/login", { method: "POST", body: { email, password } });
      setToken(j.token);
      onIn(j);
    } catch (ex) { nope(ex.message); }
    setBusy(false);
  };

  const back = () => { setStep("email"); setIdent(null); setPassword(""); setErr(""); setNote(""); };

  // QA-2026-11: forgot password, by a 6-digit code to the login's email
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const forgot = async () => {
    setBusy(true); setErr(""); setNote("");
    try {
      const j = await api("/auth/forgot", { method: "POST", body: { email } });
      setNote(j.message || "A code is on its way."); setStep("reset"); setPassword("");
    } catch (ex) { nope(ex.message); }
    setBusy(false);
  };
  const doReset = async (e) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      await api("/auth/reset", { method: "POST", body: { email, code, password } });
      setNote("Password changed. Sign in with the new password."); setStep("password"); setPassword(""); setCode("");
    } catch (ex) { nope(ex.message); }
    setBusy(false);
  };

  const hostOp = hostOperator(hostBrand);
  // step 1 carries the brand of the address; once the email is known, its operator
  const op = (step === "password" && ident?.operator) || hostOp;
  useEffect(() => { if (hostBrand) document.title = titleFor(op); }, [hostBrand, op?.brand_name]); // eslint-disable-line

  // a plain card until the brand of this address is known, so no company's logo flashes
  if (!hostBrand) {
    return (
      <div className="login-wrap" aria-busy="true">
        <div className="login-card glass login-wait" />
      </div>
    );
  }

  return (
    <div className="login-wrap">
      <div className="orb orb-a" /><div className="orb orb-b" /><div className="orb orb-c" />
      {ident?.logo && <div className="login-bg-logo" style={{ backgroundImage: `url(${ident.logo})` }} />}
      <form key={shake} className={`login-card glass ${err ? "shake" : ""}`} onSubmit={step === "email" ? identify : step === "reset" ? doReset : signIn}>
        {step === "email" ? (
          <>
            {hostOp
              ? (hostOp.logo
                ? <img className="login-logo saas" src={hostOp.logo} alt={hostOp.name} />
                : <div className="login-mark">{(hostOp.name || "C").slice(0, 1)}</div>)
              : <div className="login-zf"><img src="/brand/zeniafleets.svg" alt="" /><span>ZeniaFleets</span></div>}
            <div className="login-brand">Corporate Client Portal</div>
            <div className="login-sub">Sign in with your company email</div>
            <label>Email</label>
            <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="username" autoFocus required />
            <Err msg={err} />
            <button disabled={busy}>{busy ? "Checking…" : "Continue"}</button>
            <PoweredBy op={hostOp} logo={false} />
          </>
        ) : (
          <>
            {ident?.logo
              ? <img className="login-logo client reveal" src={ident.logo} alt={ident.company} />
              : <div className="login-mark reveal">{(ident?.company || "C").slice(0, 1)}</div>}
            <div className="login-brand rise">{ident?.company}</div>
            <div className="login-sub rise">Corporate travel portal</div>
            <div className="login-email rise">
              <span>{email}</span>
              <button type="button" className="linkish" onClick={back}>Change</button>
            </div>
            {step === "reset" ? (
              <>
                {note && <div className="sub" style={{ marginBottom: 8 }}>{note}</div>}
                <label>6-digit code from the email</label>
                <input value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" autoFocus required />
                <label>New password (at least 8 characters)</label>
                <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" autoComplete="new-password" minLength={8} required />
                <Err msg={err} />
                <button disabled={busy}>{busy ? "Saving…" : "Set new password"}</button>
                <button type="button" className="linkish" onClick={() => { setStep("password"); setErr(""); }}>Back to sign in</button>
              </>
            ) : (
              <>
                {note && <div className="sub" style={{ marginBottom: 8 }}>{note}</div>}
                <label>Password</label>
                <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" autoComplete="current-password" autoFocus required />
                <Err msg={err} />
                <button disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
                <button type="button" className="linkish" onClick={forgot} disabled={busy}>Forgot password?</button>
              </>
            )}
            <PoweredBy op={op} />
          </>
        )}
      </form>
    </div>
  );
}

/* ----------------------------------------------------------- dashboard ---- */
function Dashboard() {
  const op = useOperator();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api("/dashboard").then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  return (
    <>
      <div className="kpis">
        <div className="kpi"><div className="kpi-l">Spend · this cycle</div><div className="kpi-v">{inr(d.spend_cycle)}</div><div className="kpi-s">{d.cycle_trips} trips · {d.cycle_km} km</div></div>
        <div className="kpi"><div className="kpi-l">Active trips</div><div className="kpi-v">{d.active}</div><div className="kpi-s">On the road right now</div></div>
        <div className="kpi"><div className="kpi-l">Awaiting confirmation</div><div className="kpi-v">{d.pending}</div><div className="kpi-s">With {opsDesk(op)}</div></div>
        <div className="kpi"><div className="kpi-l">Outstanding</div><div className="kpi-v">{inr(d.outstanding)}</div><div className="kpi-s">{d.outstanding_bills.join(", ") || "Nothing due"}</div></div>
      </div>
      <div className="card">
        <div className="card-head">Recent trips <NavLink to="/trips">View all →</NavLink></div>
        <TripRows trips={d.recent} />
      </div>
    </>
  );
}

function TripRows({ trips }) {
  const nav = useNavigate();
  if (!trips?.length) return <div className="muted pad">No trips yet: raise your first booking from “Book a Cab”.</div>;
  return (
    <table className="tbl">
      <thead><tr><th>Guest</th><th>Route</th><th>When</th><th>Vehicle</th><th>Fare</th><th>Status</th></tr></thead>
      <tbody>
        {trips.map((t) => (
          <tr key={t.id} onClick={() => nav(`/trips/${t.id}`)}>
            <td><b>{t.guest_name || "-"}</b><div className="sub">{t.trip_code}</div></td>
            <td>{(t.pickup_address || "").split(",")[0]} → {(t.drop_address || "").split(",")[0] || "-"}</td>
            <td>{dt(t.trip_date)}{t.trip_end_date && t.trip_end_date !== t.trip_date ? ` to ${dt(t.trip_end_date)}` : ""}</td>
            <td>{t.vehicle_class || "-"}</td>
            <td>{t.final_client_billing != null ? inr(t.final_client_billing) : t.client_billing != null ? `~${inr(t.client_billing)}` : "-"}</td>
            <td><Pill status={t.status} label={t.status_label} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* --------------------------------------------------------------- trips ---- */
function Trips() {
  const [trips, setTrips] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api("/trips").then((j) => setTrips(j.trips)).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  return <div className="card"><div className="card-head">All trips</div>{trips ? <TripRows trips={trips} /> : <div className="muted pad">Loading…</div>}</div>;
}

function TripDetail() {
  const op = useOperator();
  const { id } = useParams();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [stars, setStars] = useState(0);
  const load = useCallback(() => api(`/trips/${id}`).then(setD).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  const t = d.trip;
  const shots = d.media.filter((m) => m.kind !== "signature");
  const rate = async (n) => {
    setStars(n);
    try { await api(`/trips/${t.id}/rating`, { method: "POST", body: { rating: n } }); load(); }
    catch (e) { setErr(e.message); }
  };
  return (
    <>
      <div className="page-head">
        <div>
          <h2>{t.guest_name || t.trip_code} <Pill status={t.status} label={t.status_label} /></h2>
          <div className="sub">{t.trip_code} · booked {dt(t.booked_at, true)}</div>
        </div>
        <div className="row-gap">
          {t.slip_submitted_at && <button className="ghost" onClick={() => openPdf(`/trips/${t.id}/duty-slip.pdf`)}>View duty memo</button>}
          {t.bill_no && <button onClick={() => openPdf(`/trips/${t.id}/invoice.pdf`)}>Invoice PDF</button>}
        </div>
      </div>

      <div className="grid2">
        <div className="card pad">
          <div className="fgrid">
            <F l="Pickup" v={t.pickup_address} /><F l="Drop" v={t.drop_address} />
            <F l="Date" v={`${dt(t.trip_date)}${t.trip_time ? " · " + String(t.trip_time).slice(0, 5) : ""}`} />
            <F l="Returns" v={t.trip_end_date && t.trip_end_date !== t.trip_date ? dt(t.trip_end_date) : "Same day"} />
            <F l="Vehicle class" v={t.vehicle_class} /><F l="Service" v={[t.service_type, t.rental_package].filter(Boolean).join(" · ")} />
            <F l="Driver" v={t.driver_name ? `${t.driver_name} · ${t.driver_phone || ""}` : "To be allotted"} />
            <F l="Cab" v={t.vehicle_label || "To follow"} />
          </div>
        </div>
        <div className="card pad">
          <div className="card-head" style={{ padding: 0, marginBottom: 10 }}>Fare</div>
          {t.final_client_billing != null ? (
            <>
              <Line k="Trip fare" v={inr(t.final_client_billing - (t.toll || 0) - (t.parking || 0) - (t.other_charges || 0))} />
              {t.toll > 0 && <Line k="Toll (receipt attached)" v={inr(t.toll)} />}
              {t.parking > 0 && <Line k="Parking (receipt attached)" v={inr(t.parking)} />}
              {t.other_charges > 0 && <Line k="Other charges" v={inr(t.other_charges)} />}
              <Line k={`GST ${t.gst_pct ?? 5}%`} v={inr(Math.round(t.final_client_billing * ((t.gst_pct ?? 5) / 100)))} />
              <div className="total-bar"><span>Total</span><b>{inr(t.final_client_billing + Math.round(t.final_client_billing * ((t.gst_pct ?? 5) / 100)))}</b></div>
              {t.bill_no && <div className="sub" style={{ marginTop: 8 }}>Invoice {t.bill_no} · {dt(t.billed_at)}</div>}
            </>
          ) : t.client_billing != null ? (
            <>
              <Line k="Estimate (rate card)" v={inr(t.client_billing)} />
              <div className="sub">Final bill is recomputed from the signed duty slip's odometer.</div>
            </>
          ) : <div className="muted">Priced when the ops desk confirms.</div>}

          {(t.start_km != null || t.end_km != null) && (
            <div className="odostrip">
              <div><span>START KM</span><b>{t.start_km ?? "-"}</b></div>
              <div><span>END KM</span><b>{t.end_km ?? "-"}</b></div>
              <div><span>RUN</span><b>{t.distance_km != null ? `${t.distance_km} km` : "-"}</b></div>
            </div>
          )}
        </div>
      </div>

      {shots.length > 0 && (
        <div className="card pad">
          <div className="card-head" style={{ padding: 0, marginBottom: 10 }}>Photographs from the duty slip</div>
          <div className="shots">
            {shots.map((m, i) => (
              <figure key={i}><img src={m.data_url} alt={m.kind} /><figcaption>{m.label || m.kind}{m.captured_at ? ` · ${dt(m.captured_at, true)}` : ""}</figcaption></figure>
            ))}
          </div>
        </div>
      )}

      {["completed", "billed", "settled"].includes(t.status) && (
        <div className="card pad">
          <div className="card-head" style={{ padding: 0, marginBottom: 6 }}>Your rating</div>
          <div className="stars">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} className={"star" + ((t.guest_rating || stars) >= n ? " on" : "")} onClick={() => rate(n)}>★</button>
            ))}
            <span className="sub">{t.guest_rating ? `Rated ${t.guest_rating}/5` : `Tap a star · shared with ${opsDesk(op, "ops team")}`}</span>
          </div>
        </div>
      )}
    </>
  );
}

const F = ({ l, v }) => (<div><div className="f-l">{l}</div><div className="f-v">{v || "-"}</div></div>);
const Line = ({ k, v }) => (<div className="line"><span>{k}</span><span>{v}</span></div>);

/* ---------------------------------------------------------- book a cab ---- */
function Book() {
  const op = useOperator();
  const [f, setF] = useState({ service_type: "airport", mode: "request", trip_date: "", vehicle_class: "" });
  const [card, setCard] = useState(null);
  const [centres, setCentres] = useState([]);
  const [done, setDone] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api("/rate-card").then(setCard).catch(() => {});
    api("/cost-centres").then((j) => setCentres(j.centres.filter((c) => c.status))).catch(() => {});
  }, []);
  const classes = card ? [...new Set(Object.values(card.cards).flat().map((c) => c.vehicle_class))] : [];
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const go = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { setDone(await api("/bookings", { method: "POST", body: f })); }
    catch (ex) { setErr(ex.message); }
    setBusy(false);
  };
  if (done) return (
    <div className="card pad">
      <h2>Request sent ✓</h2>
      <p className="sub">{done.trip.trip_code} is with {opsDesk(op)}. You'll see the driver and cab on the trip as soon as it's allotted.</p>
      {done.estimate && <p>Estimated fare against your rate card: <b>{inr(done.estimate.total)}</b> (before actuals & GST)</p>}
      {done.estimate_pending && <p className="sub">No contracted rate matches this trip yet: {opsDesk(op)} will confirm the fare.</p>}
      <NavLink to={`/trips/${done.trip.id}`}><button>Open the trip</button></NavLink>
    </div>
  );
  return (
    <form className="card pad book" onSubmit={go}>
      <div className="fgrid">
        <div><label>Trip type</label>
          <select value={f.service_type} onChange={set("service_type")}>
            <option value="airport">Airport / transfer</option><option value="rental">Local / rental</option><option value="outstation">Outstation</option>
          </select></div>
        <div><label>Vehicle class</label>
          <select value={f.vehicle_class} onChange={set("vehicle_class")} required>
            <option value="">Select…</option>{classes.map((c) => <option key={c}>{c}</option>)}
          </select></div>
        <div><label>Pickup</label><input value={f.pickup_address || ""} onChange={set("pickup_address")} required placeholder="Address" /></div>
        <div><label>Drop</label><input value={f.drop_address || ""} onChange={set("drop_address")} placeholder="Address" /></div>
        <div><label>Date</label><input type="date" min={todayIso()} value={f.trip_date} onChange={(e) => setF((s) => ({ ...s, trip_date: e.target.value, trip_end_date: s.trip_end_date && s.trip_end_date < e.target.value ? e.target.value : s.trip_end_date }))} required /></div>
        {f.service_type !== "airport" && (
          <div><label>Returns on</label><input type="date" min={f.trip_date || todayIso()} value={f.trip_end_date || ""} onChange={set("trip_end_date")} /></div>
        )}
        <div><label>Time</label><input type="time" value={f.trip_time || ""} onChange={set("trip_time")} /></div>
        <div><label>Guest name</label><input value={f.guest_name || ""} onChange={set("guest_name")} /></div>
        <div><label>Guest mobile</label><input value={f.guest_phone || ""} onChange={(e) => setF((s) => ({ ...s, guest_phone: e.target.value.replace(/[^0-9]/g, "").slice(0, 10) }))} inputMode="numeric" pattern="[6-9][0-9]{9}" title="10-digit mobile number" /></div>
        {centres.length > 0 && (
          <div><label>Cost centre</label>
            <select value={f.cost_centre || ""} onChange={set("cost_centre")}>
              <option value="">Untagged</option>{centres.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
            </select></div>
        )}
        <div className={centres.length > 0 ? "" : "span2"}><label>Notes for driver / ops (optional)</label><input value={f.notes || ""} onChange={set("notes")} /></div>
      </div>
      <Err msg={err} />
      <button disabled={busy}>{busy ? "Sending…" : "Send booking request"}</button>
      <div className="sub">The ops desk assigns the driver & confirms: your contracted rate card applies.</div>
    </form>
  );
}

/* -------------------------------------------------------------- invoices --- */
function Invoices() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const nav = useNavigate();
  useEffect(() => { api("/invoices").then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  return (
    <>
      <div className="kpis">
        <div className="kpi"><div className="kpi-l">Outstanding</div><div className="kpi-v">{inr(d.outstanding)}</div></div>
        <div className="kpi"><div className="kpi-l">Paid</div><div className="kpi-v">{inr(d.paid_ytd)}</div></div>
        <div className="kpi"><div className="kpi-l">Tax invoices</div><div className="kpi-v">{d.invoices.filter((r) => r.doc_type === "tax_invoice" || r.doc_type === "bill_of_supply").length}</div></div>
      </div>
      <div className="card">
        <div className="card-head">Invoices and proformas: tax invoices are what is due; a proforma fixes a trip's price before the monthly invoice</div>
        {d.invoices.length ? (
          <table className="tbl">
            <thead><tr><th>Document</th><th>Trip</th><th>Guest</th><th>Base</th><th>GST</th><th>Total</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {/* QA-2026-11: documents from the register; a proforma is a price, not a demand */}
              {d.invoices.map((r) => (
                <tr key={r.id || r.bill_no} onClick={() => r.trip_id && nav(`/trips/${r.trip_id}`)}>
                  <td><b>{r.bill_no}</b><div className="sub">{r.doc_label || "Invoice"} · {dt(r.billed_at)}</div></td>
                  <td>{r.trip_code || "-"}</td><td>{r.guest || "-"}</td>
                  <td>{inr(r.base)}</td><td>{inr(r.gst)}</td><td><b>{inr(r.total)}</b></td>
                  <td><Pill status={r.status === "paid" ? "settled" : r.status === "proforma" || r.status === "note" ? "completed" : "billed"}
                    label={r.status === "proforma" ? (r.invoiced_as ? `proforma · invoiced as ${r.invoiced_as}` : "proforma (not a demand)") : r.status === "part_paid" ? `part paid · ${inr(r.balance)} due` : r.status} /></td>
                  <td><button className="ghost small" onClick={(e) => { e.stopPropagation(); openPdf(r.id ? `/invoices/${r.id}/pdf` : `/trips/${r.trip_id}/invoice.pdf`); }}>PDF</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="muted pad">No invoices yet.</div>}
      </div>
    </>
  );
}

/* -------------------------------------------------------------- rate card -- */
function RateCard() {
  const [d, setD] = useState(null);
  const [st, setSt] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => { api("/rate-card").then((j) => { setD(j); setSt(j.states[0] || ""); }).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  if (!d.states.length) return <div className="card pad muted">No rate card on file yet: your bookings are priced by the ops desk until the contract card is loaded.</div>;
  const rows = d.cards[st] || [];
  const svc = [...new Set(rows.map((r) => r.service || r.service_type))];
  return (
    <div className="card pad">
      <div className="row-gap wrap">
        {d.states.map((s) => <button key={s} className={"chipbtn" + (s === st ? " on" : "")} onClick={() => setSt(s)}>{s}</button>)}
        <span className="pill" style={{ marginLeft: "auto", color: "#5a5680", background: "#f0f1f8" }}>Read-only</span>
      </div>
      {svc.map((sv) => (
        <div key={sv}>
          <div className="card-head" style={{ padding: "14px 0 6px" }}>{st}: {sv}</div>
          <table className="tbl">
            <thead><tr><th>Vehicle class</th><th>Slab 1</th><th>Slab 2</th><th>Slab 3 / pkg</th><th>Extra km</th><th>Min km/day</th><th>Driver</th><th>Night</th></tr></thead>
            <tbody>
              {rows.filter((r) => (r.service || r.service_type) === sv).map((r) => (
                <tr key={r.id}>
                  <td><b>{r.vehicle_class}</b></td>
                  <td>{r.slab1 != null ? inr(r.slab1) : "-"}</td>
                  <td>{r.slab2 != null ? inr(r.slab2) : "-"}</td>
                  <td>{r.slab3 != null ? inr(r.slab3) : "-"}</td>
                  <td>{r.extra_km != null ? `₹${r.extra_km}` : "-"}</td>
                  <td>{r.min_km_day ?? "-"}</td>
                  <td>{r.driver_allow != null ? inr(r.driver_allow) : "-"}</td>
                  <td>{r.night_charge != null ? inr(r.night_charge) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------------- users --- */
function Users({ me }) {
  const [users, setUsers] = useState(null);
  const [f, setF] = useState({ role: "desk" });
  const [err, setErr] = useState("");
  const load = () => api("/users").then((j) => setUsers(j.users)).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const add = async (e) => {
    e.preventDefault(); setErr("");
    try { await api("/users", { method: "POST", body: f }); setF({ role: "desk" }); load(); }
    catch (ex) { setErr(ex.message); }
  };
  if (me.user.role !== "admin") return <div className="card pad muted">Only your portal admin manages users.</div>;
  return (
    <div className="grid2">
      <div className="card">
        <div className="card-head">Users</div>
        {users ? (
          <table className="tbl">
            <thead><tr><th>User</th><th>Role</th><th>Last active</th><th></th></tr></thead>
            <tbody>{users.map((u) => (
              <tr key={u.id}>
                <td><b>{u.name}</b><div className="sub">{u.email}</div></td>
                <td>{u.role}</td><td>{dt(u.last_login_at, true)}</td>
                <td>{u.status ? <button className="ghost small" onClick={() => api(`/users/${u.id}`, { method: "PATCH", body: { status: 0 } }).then(load).catch((e) => setErr(e.message))}>Disable</button>
                  : <button className="ghost small" onClick={() => api(`/users/${u.id}`, { method: "PATCH", body: { status: 1 } }).then(load).catch((e) => setErr(e.message))}>Enable</button>}</td>
              </tr>))}</tbody>
          </table>
        ) : <div className="muted pad">Loading…</div>}
      </div>
      <form className="card pad" onSubmit={add}>
        <div className="card-head" style={{ padding: 0, marginBottom: 10 }}>Invite a colleague</div>
        <label>Name</label><input value={f.name || ""} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <label>Email</label><input type="email" value={f.email || ""} onChange={(e) => setF({ ...f, email: e.target.value })} required />
        <label>Role</label>
        <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          <option value="desk">Desk: book & track</option><option value="finance">Finance: invoices & slips</option>
          <option value="viewer">Viewer: read only</option><option value="admin">Admin: everything</option>
        </select>
        <label>Temporary password (min 8, they should change it)</label>
        <input value={f.password || ""} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={8} />
        <Err msg={err} />
        <button>Create user</button>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ duty memos --- */
function Memos() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api("/memos").then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  return (
    <div className="card">
      <div className="card-head">Duty memos: the signed slip behind every bill</div>
      {d.memos.length ? (
        <table className="tbl">
          <thead><tr><th>Trip</th><th>Guest</th><th>Route</th><th>Date</th><th>KM</th><th>Signed</th><th></th></tr></thead>
          <tbody>
            {d.memos.map((m) => (
              <tr key={m.trip_id}>
                <td><b>{m.trip_code}</b>{m.bill_no && <div className="sub">{m.bill_no}</div>}</td>
                <td>{m.guest || "-"}</td><td>{m.route}</td><td>{dt(m.trip_date)}</td>
                <td>{m.km != null ? `${m.km} km` : "-"}</td>
                <td>{m.has_slip ? <span className="pill" style={{ color: "#177a45", background: "#e9f7ee" }}>{m.signed_by || "Signed"}</span>
                  : <span className="pill" style={{ color: "#b45309", background: "#fef3c7" }}>Pending</span>}</td>
                <td>{m.has_slip && <button className="ghost small" onClick={() => openPdf(`/trips/${m.trip_id}/duty-slip.pdf`)}>PDF</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="muted pad">No duty memos yet: they appear as trips complete.</div>}
    </div>
  );
}

/* -------------------------------------------------------------- feedback --- */
function Feedback() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const nav = useNavigate();
  useEffect(() => { api("/feedback").then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  return (
    <>
      <div className="kpis">
        <div className="kpi"><div className="kpi-l">Average rating</div><div className="kpi-v">{d.avg != null ? `${d.avg} ★` : "-"}</div><div className="kpi-s">{d.rated} trips rated</div></div>
        <div className="kpi"><div className="kpi-l">Awaiting rating</div><div className="kpi-v">{d.pending}</div><div className="kpi-s">Open the trip to rate it</div></div>
      </div>
      <div className="card">
        <div className="card-head">Completed trips</div>
        {d.rows.length ? (
          <table className="tbl">
            <thead><tr><th>Trip</th><th>Guest</th><th>Date</th><th>Driver</th><th>Rating</th><th>Feedback</th></tr></thead>
            <tbody>{d.rows.map((r) => (
              <tr key={r.trip_id} onClick={() => nav(`/trips/${r.trip_id}`)}>
                <td><b>{r.trip_code}</b></td><td>{r.guest || "-"}</td><td>{dt(r.trip_date)}</td><td>{r.driver || "-"}</td>
                <td>{r.rating ? "★".repeat(r.rating) : <span className="sub">not rated</span>}</td>
                <td className="sub">{r.feedback || ""}</td>
              </tr>))}</tbody>
          </table>
        ) : <div className="muted pad">Nothing completed yet.</div>}
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- guests --- */
function Guests({ me }) {
  const [d, setD] = useState(null);
  const [f, setF] = useState({});
  const [err, setErr] = useState("");
  const load = () => api("/guests").then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const canAdd = ["admin", "desk"].includes(me.user.role);
  const add = async (e) => {
    e.preventDefault(); setErr("");
    try { await api("/guests", { method: "POST", body: f }); setF({}); load(); }
    catch (ex) { setErr(ex.message); }
  };
  if (err && !d) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  return (
    <div className={canAdd ? "grid2" : ""}>
      <div className="card">
        <div className="card-head">Guests: everyone who has travelled on your account</div>
        {d.guests.length ? (
          <table className="tbl">
            <thead><tr><th>Guest</th><th>Mobile</th><th>Trips</th><th>Last trip</th></tr></thead>
            <tbody>{d.guests.map((g) => (
              <tr key={g.id}>
                <td><b>{g.name}</b>{g.email && <div className="sub">{g.email}</div>}</td>
                <td>{g.phone || "-"}</td><td>{g.trips}</td><td>{g.last_trip ? dt(g.last_trip) : "-"}</td>
              </tr>))}</tbody>
          </table>
        ) : <div className="muted pad">No guests on file yet: add your frequent travellers.</div>}
      </div>
      {canAdd && (
        <form className="card pad" onSubmit={add}>
          <div className="card-head" style={{ padding: 0, marginBottom: 10 }}>Add a guest</div>
          <label>Name</label><input value={f.name || ""} onChange={(e) => setF({ ...f, name: e.target.value })} required />
          <label>Mobile No · 10 DIGIT only</label><input value={f.phone || ""} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })} inputMode="numeric" />
          <label>Email (optional)</label><input type="email" value={f.email || ""} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <Err msg={err} />
          <button>Add guest</button>
        </form>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ ops cockpit --- */
function Cockpit() {
  const op = useOperator();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const nav = useNavigate();
  useEffect(() => {
    const load = () => api("/cockpit").then(setD).catch((e) => setErr(e.message));
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  const Col = ({ label, accent, bg, items }) => (
    <div className="board-col">
      <div className="board-head" style={{ background: bg, color: accent }}>
        <span className="board-dot" style={{ background: accent }} />{label}<b>{items.length}</b>
      </div>
      {items.length ? items.map((t) => (
        <div key={t.trip_id} className="board-card" onClick={() => nav(`/trips/${t.trip_id}`)}>
          <b>{t.guest || t.trip_code}</b>
          <div className="sub">{t.route}</div>
          <div className="sub">{t.when} · {t.driver}{t.cab !== "-" ? ` · ${t.cab}` : ""}</div>
        </div>
      )) : <div className="sub" style={{ padding: "10px 4px" }}>Nothing here right now.</div>}
    </div>
  );
  return (
    <>
      {d.exceptions.length > 0 && (
        <div className="card pad">
          <div className="card-head" style={{ padding: 0, marginBottom: 8 }}>Needs attention</div>
          {d.exceptions.map((x, i) => (
            <div key={i} className="exc" onClick={() => nav(`/trips/${x.trip_id}`)}>
              <span className="pill" style={{ color: "#b91c1c", background: "#fee2e2" }}>{x.kind}</span>
              <span>{x.note}</span>
            </div>
          ))}
        </div>
      )}
      <div className="board">
        <Col label="On trip" accent="#16a34a" bg="#e9f7ee" items={d.on_trip} />
        <Col label="Upcoming" accent="#4f46e5" bg="#eef0fe" items={d.upcoming} />
        <Col label="Awaiting action" accent="#c98a1e" bg="#fdf3e2" items={d.awaiting} />
      </div>
      <div className="sub" style={{ marginTop: 10 }}>Live from {opsDesk(op, "ops pipeline")} · refreshes every minute.</div>
    </>
  );
}

/* -------------------------------------------------------------- approvals --- */
function Approvals({ me }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const nav = useNavigate();
  const load = () => api("/approvals").then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const cancel = async (id) => {
    if (!window.confirm("Cancel this request? The ops desk will not allot a cab for it.")) return;
    try { await api(`/trips/${id}/cancel`, { method: "POST" }); load(); }
    catch (ex) { setErr(ex.message); }
  };
  if (err && !d) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  const canAct = ["admin", "desk"].includes(me.user.role);
  return (
    <div className="card">
      <div className="card-head">Booking requests with the ops desk</div>
      {d.requests.length ? (
        <table className="tbl">
          <thead><tr><th>Trip</th><th>Guest</th><th>Route</th><th>When</th><th>Cost centre</th><th>Estimate</th><th>Raised by</th><th></th></tr></thead>
          <tbody>{d.requests.map((r) => (
            <tr key={r.trip_id} onClick={() => nav(`/trips/${r.trip_id}`)}>
              <td><b>{r.trip_code}</b></td><td>{r.guest || "-"}</td><td>{r.route}</td>
              <td>{dt(r.trip_date)}{r.trip_time ? ` · ${String(r.trip_time).slice(0, 5)}` : ""}</td>
              <td>{r.cost_centre || "-"}</td>
              <td>{r.estimate != null ? `~${inr(r.estimate)}` : "-"}</td>
              <td className="sub">{r.booker || (r.portal_raised ? "Portal" : "Ops desk")}</td>
              <td>{canAct && <button className="ghost small" onClick={(e) => { e.stopPropagation(); cancel(r.trip_id); }}>Cancel</button>}</td>
            </tr>))}</tbody>
        </table>
      ) : <div className="muted pad">Nothing awaiting confirmation. Requests appear here until a driver is allotted.</div>}
      <div className="sub pad" style={{ paddingTop: 0 }}>Once a driver is allotted, cancellation goes through the ops desk.</div>
    </div>
  );
}

/* ------------------------------------------------------------ cost centres --- */
function CostCentres({ me }) {
  const [d, setD] = useState(null);
  const [f, setF] = useState({});
  const [err, setErr] = useState("");
  const load = () => api("/cost-centres").then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const isAdmin = me.user.role === "admin";
  const add = async (e) => {
    e.preventDefault(); setErr("");
    try { await api("/cost-centres", { method: "POST", body: f }); setF({}); load(); }
    catch (ex) { setErr(ex.message); }
  };
  if (err && !d) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  return (
    <div className={isAdmin ? "grid2" : ""}>
      <div className="card">
        <div className="card-head">Cost centres: your own chargeback buckets</div>
        {d.centres.length ? (
          <table className="tbl">
            <thead><tr><th>Centre</th><th>This cycle</th><th>Budget</th><th>All time</th><th>Trips</th>{isAdmin && <th></th>}</tr></thead>
            <tbody>{d.centres.map((c) => (
              <tr key={c.id}>
                <td><b>{c.name}</b>{c.code && <div className="sub">{c.code}</div>}</td>
                <td>{inr(c.cycle)}{c.monthly_budget && c.cycle > c.monthly_budget && <span className="pill" style={{ marginLeft: 6, color: "#b91c1c", background: "#fee2e2" }}>over</span>}</td>
                <td>{c.monthly_budget ? inr(c.monthly_budget) : "-"}</td>
                <td>{inr(c.all_time)}</td><td>{c.trips}</td>
                {isAdmin && <td>{c.status ? <button className="ghost small" onClick={() => api(`/cost-centres/${c.id}`, { method: "PATCH", body: { status: 0 } }).then(load)}>Retire</button>
                  : <button className="ghost small" onClick={() => api(`/cost-centres/${c.id}`, { method: "PATCH", body: { status: 1 } }).then(load)}>Restore</button>}</td>}
              </tr>))}</tbody>
          </table>
        ) : <div className="muted pad">No cost centres yet{isAdmin ? ": add your first bucket and tag it while booking." : "."}</div>}
        {d.untagged_billed_trips > 0 && <div className="sub pad" style={{ paddingTop: 0 }}>{d.untagged_billed_trips} billed trip(s) carry no cost centre: tag new bookings to keep the split clean.</div>}
      </div>
      {isAdmin && (
        <form className="card pad" onSubmit={add}>
          <div className="card-head" style={{ padding: 0, marginBottom: 10 }}>New cost centre</div>
          <label>Name</label><input value={f.name || ""} onChange={(e) => setF({ ...f, name: e.target.value })} required placeholder="e.g. Projects · Ahmedabad" />
          <label>Code (optional)</label><input value={f.code || ""} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="CC-PRJ" />
          <label>Monthly budget ₹ (optional: flags overrun, never blocks)</label>
          <input value={f.monthly_budget || ""} onChange={(e) => setF({ ...f, monthly_budget: e.target.value.replace(/\D/g, "") })} inputMode="numeric" />
          <Err msg={err} />
          <button>Add cost centre</button>
        </form>
      )}
    </div>
  );
}

/* ---------------------------------------------------------- safety & kyc --- */
function Safety() {
  const op = useOperator();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api("/safety").then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  const Badge = ({ on, yes, no, unknown }) => on == null
    ? <span className="pill" style={{ color: "#5a5680", background: "#f0f1f8" }}>{unknown}</span>
    : on ? <span className="pill" style={{ color: "#177a45", background: "#e9f7ee" }}>{yes}</span>
      : <span className="pill" style={{ color: "#b91c1c", background: "#fee2e2" }}>{no}</span>;
  return (
    <div className="card">
      <div className="card-head">Drivers who have served your account</div>
      {d.drivers.length ? (
        <table className="tbl">
          <thead><tr><th>Driver</th><th>Trips for you</th><th>Cab(s)</th><th>Licence</th><th>PSV badge</th><th>Rating</th><th>Last trip</th></tr></thead>
          <tbody>{d.drivers.map((r, i) => (
            <tr key={i}>
              <td><b>{r.name}</b><div className="sub">{r.phone || ""}</div></td>
              <td>{r.trips}</td>
              <td className="sub">{r.cabs.join(", ") || "-"}</td>
              <td><Badge on={r.licence_valid} yes={`Valid till ${dt(r.licence_expiry)}`} no="Expired: flagged to ops" unknown={r.licence_on_file ? "On file" : "With ops"} /></td>
              <td><Badge on={r.psv_valid} yes="Valid" no="Expired" unknown="-" /></td>
              <td>{r.avg_rating != null ? `${r.avg_rating} ★` : "-"}</td>
              <td>{r.last_trip ? dt(r.last_trip) : "-"}</td>
            </tr>))}</tbody>
        </table>
      ) : <div className="muted pad">No completed trips yet: driver KYC status appears once trips run.</div>}
      <div className="sub pad" style={{ paddingTop: 0 }}>Verification status only. Documents stay with {op?.name ? `${op.name}'s` : "your transport provider's"} compliance desk.</div>
    </div>
  );
}

/* --------------------------------------------------------- reconciliation --- */
function Recon() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [disputing, setDisputing] = useState(null);
  const nav = useNavigate();
  useEffect(() => { api("/reconciliation").then(setD).catch((e) => setErr(e.message)); }, []);
  const dispute = async (r) => {
    if (!note.trim()) { setErr("Describe the mismatch first"); return; }
    try {
      await api("/messages", { method: "POST", body: { kind: "dispute", trip_id: r.trip_id, body: `KM dispute on ${r.trip_code}${r.bill_no ? ` (${r.bill_no})` : ""}: billed ${r.billed_km} km vs odometer ${r.odo_km} km. ${note}` } });
      setDisputing(null); setNote("");
      alert("Raised with the ops desk: track it under Messages.");
    } catch (ex) { setErr(ex.message); }
  };
  if (err && !d) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  return (
    <div className="card">
      <div className="card-head">Reconciliation: billed km vs the signed odometer <span className="pill" style={{ color: d.flagged ? "#b91c1c" : "#177a45", background: d.flagged ? "#fee2e2" : "#e9f7ee" }}>{d.flagged ? `${d.flagged} flagged` : "all clean"}</span></div>
      {d.rows.length ? (
        <table className="tbl">
          <thead><tr><th>Trip</th><th>Guest</th><th>Date</th><th>Odometer</th><th>Billed</th><th>Δ</th><th>Amount</th><th></th></tr></thead>
          <tbody>{d.rows.map((r) => (
            <tr key={r.trip_id} style={r.flag ? { background: "#fff7f7" } : undefined} onClick={() => nav(`/trips/${r.trip_id}`)}>
              <td><b>{r.trip_code}</b>{r.bill_no && <div className="sub">{r.bill_no}</div>}</td>
              <td>{r.guest || "-"}</td><td>{dt(r.trip_date)}</td>
              <td>{r.odo_km != null ? `${r.odo_km} km` : "-"}</td>
              <td>{r.billed_km != null ? `${r.billed_km} km` : "-"}</td>
              <td>{r.delta != null ? <b style={{ color: r.flag ? "#b91c1c" : "#177a45" }}>{r.delta > 0 ? "+" : ""}{r.delta} km</b> : "-"}</td>
              <td>{r.amount != null ? inr(r.amount) : "-"}</td>
              <td>{r.flag && <button className="ghost small" onClick={(e) => { e.stopPropagation(); setDisputing(r); setErr(""); }}>Raise query</button>}</td>
            </tr>))}</tbody>
        </table>
      ) : <div className="muted pad">Nothing to reconcile yet.</div>}
      {disputing && (
        <div className="pad" style={{ borderTop: "1px solid var(--hair)" }}>
          <div className="card-head" style={{ padding: 0, marginBottom: 6 }}>Query on {disputing.trip_code}</div>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Guest says the trip ended at the office, not the airport" />
          <Err msg={err} />
          <div className="row-gap" style={{ marginTop: 10 }}>
            <button onClick={() => dispute(disputing)}>Send to ops desk</button>
            <button className="ghost" onClick={() => setDisputing(null)}>Close</button>
          </div>
        </div>
      )}
      <div className="sub pad" style={{ paddingTop: 0 }}>Flagged = billed and odometer km differ by more than 5 km.</div>
    </div>
  );
}

/* -------------------------------------------------------------- scorecard --- */
function Scorecard() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api("/scorecard").then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  const maxTrips = Math.max(1, ...d.trend.map((m) => m.trips));
  return (
    <>
      <div className="kpis">
        <div className="kpi"><div className="kpi-l">Completed trips</div><div className="kpi-v">{d.completed}</div><div className="kpi-s">{d.cancelled} cancelled</div></div>
        <div className="kpi"><div className="kpi-l">On-time starts</div><div className="kpi-v">{d.on_time_pct != null ? `${d.on_time_pct}%` : "-"}</div><div className="kpi-s">{d.on_time_basis ? `across ${d.on_time_basis} timed trips` : "needs scheduled + actual start times"}</div></div>
        <div className="kpi"><div className="kpi-l">Guest rating</div><div className="kpi-v">{d.avg_rating != null ? `${d.avg_rating} ★` : "-"}</div><div className="kpi-s">{d.rating_count} ratings</div></div>
      </div>
      <div className="card pad">
        <div className="card-head" style={{ padding: 0, marginBottom: 10 }}>Trips by month</div>
        {d.trend.length ? (
          <div className="bars">
            {d.trend.map((m) => (
              <div key={m.month} className="bar-row">
                <span className="sub" style={{ width: 70 }}>{m.month}</span>
                <div className="bar"><div className="bar-fill" style={{ width: `${(m.trips / maxTrips) * 100}%` }} /></div>
                <span className="sub">{m.trips} trips · {Math.round(m.km)} km</span>
              </div>
            ))}
          </div>
        ) : <div className="muted">No completed trips yet.</div>}
      </div>
      <div className="sub">Every figure on this page is computed from your own trips: nothing is projected.</div>
    </>
  );
}

/* --------------------------------------------------------------- MIS pack --- */
function Mis() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api("/mis").then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  const csv = () => {
    const head = "Month,Trips,KM,Base,GST,Total,Cancelled,Avg rating";
    const rows = d.months.map((m) => [m.month, m.trips, Math.round(m.km), m.base, m.gst, m.total, m.cancelled, m.avg_rating ?? ""].join(","));
    const blob = new Blob([[head, ...rows].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "mis-pack.csv"; a.click();
  };
  return (
    <>
      <div className="card">
        <div className="card-head">Monthly MIS <button className="ghost small" onClick={csv}>Download CSV</button></div>
        {d.months.length ? (
          <table className="tbl">
            <thead><tr><th>Month</th><th>Trips</th><th>KM</th><th>Base</th><th>GST</th><th>Total</th><th>Cancelled</th><th>Rating</th></tr></thead>
            <tbody>{d.months.map((m) => (
              <tr key={m.month}>
                <td><b>{m.month}</b></td><td>{m.trips}</td><td>{Math.round(m.km)}</td>
                <td>{inr(m.base)}</td><td>{inr(m.gst)}</td><td><b>{inr(m.total)}</b></td>
                <td>{m.cancelled || "-"}</td><td>{m.avg_rating != null ? `${m.avg_rating} ★` : "-"}</td>
              </tr>))}</tbody>
          </table>
        ) : <div className="muted pad">Figures appear as trips are billed.</div>}
      </div>
      {d.by_cost_centre.length > 0 && (
        <div className="card">
          <div className="card-head">Spend by cost centre (all time, incl. GST)</div>
          <table className="tbl">
            <thead><tr><th>Cost centre</th><th>Total</th></tr></thead>
            <tbody>{d.by_cost_centre.map((c) => (
              <tr key={c.name}><td><b>{c.name}</b></td><td>{inr(c.total)}</td></tr>))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* --------------------------------------------------------------- messages --- */
function Messages({ refreshUnread }) {
  const op = useOperator();
  const [msgs, setMsgs] = useState(null);
  const [body, setBody] = useState("");
  const [kind, setKind] = useState("chat");
  const [err, setErr] = useState("");
  const load = useCallback(() => api("/messages").then((j) => { setMsgs(j.messages); refreshUnread?.(); }).catch((e) => setErr(e.message)), [refreshUnread]);
  useEffect(() => {
    load();
    const t = setInterval(load, 45000);
    return () => clearInterval(t);
  }, [load]);
  const send = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    try { await api("/messages", { method: "POST", body: { body, kind } }); setBody(""); load(); }
    catch (ex) { setErr(ex.message); }
  };
  if (err && !msgs) return <Err msg={err} />;
  if (!msgs) return <div className="muted">Loading…</div>;
  const KIND_TONE = { dispute: ["#b91c1c", "#fee2e2"], support: ["#0284c7", "#e0f2fe"] };
  return (
    <div className="card pad">
      <div className="card-head" style={{ padding: 0, marginBottom: 10 }}>Messages with {opsDesk(op)}</div>
      <div className="thread">
        {msgs.length ? msgs.map((m) => (
          <div key={m.id} className={"msg" + (m.direction === "client" ? " mine" : "")}>
            {m.kind !== "chat" && <span className="pill" style={{ color: (KIND_TONE[m.kind] || [])[0], background: (KIND_TONE[m.kind] || [])[1], marginBottom: 4 }}>{m.kind}</span>}
            <div>{m.body}</div>
            <div className="sub" style={{ marginTop: 4 }}>{m.sender} · {dt(m.at, true)}</div>
          </div>
        )) : <div className="muted">No messages yet: billing queries and support requests land here too.</div>}
      </div>
      <form className="row-gap" style={{ marginTop: 12 }} onSubmit={send}>
        <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: 130 }}>
          <option value="chat">Message</option><option value="dispute">Dispute</option><option value="support">Support</option>
        </select>
        <input value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write to the ops desk…" />
        <button>Send</button>
      </form>
      <Err msg={err} />
    </div>
  );
}

/* ---------------------------------------------------------------- support --- */
function Support() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const nav = useNavigate();
  useEffect(() => { api("/support").then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  return (
    <div className="grid2">
      <div className="card pad">
        <div className="card-head" style={{ padding: 0, marginBottom: 10 }}>Reach {d.contact.name}</div>
        <div className="fgrid">
          <F l="Ops desk phone" v={d.contact.phone} />
          <F l="Email" v={d.contact.email} />
        </div>
        <div className="sub" style={{ marginTop: 12 }}>For a live trip emergency, always call: the phone line is faster than any portal.</div>
      </div>
      <div className="card pad">
        <div className="card-head" style={{ padding: 0, marginBottom: 10 }}>Raise it in writing</div>
        <p className="sub">Billing queries, KM disputes and support requests go through the Messages thread so there's a record both sides can see.</p>
        {d.unread_replies > 0 && <p><b>{d.unread_replies}</b> unread repl{d.unread_replies === 1 ? "y" : "ies"} from the ops desk.</p>}
        <button onClick={() => nav("/messages")}>Open Messages</button>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- shell --- */
/** The design's full nav: every group except Employee Transport (ETMS, held). */
/* ---------------------------------------------- Employee Transport (ETMS) --- */
function Transport() {
  const [d, setD] = useState(null);
  const [trips, setTrips] = useState([]);
  const [sos, setSos] = useState([]);
  const [err, setErr] = useState("");
  const [csv, setCsv] = useState("emp_code,shift_id,ride_date,direction\n");
  const [up, setUp] = useState(null);
  const load = () => {
    api("/etms/dashboard").then(setD).catch((e) => setErr(e.message));
    api("/etms/trips").then((j) => setTrips(j.trips || [])).catch(() => {});
    api("/etms/sos").then((j) => setSos(j.sos || [])).catch(() => {});
  };
  useEffect(load, []);
  const upload = async () => {
    const lines = csv.trim().split(/\r?\n/);
    const header = lines.shift().split(",").map((s) => s.trim());
    const rows = lines.filter(Boolean).map((ln) => { const c = ln.split(","); const o = {}; header.forEach((h, i) => (o[h] = (c[i] || "").trim())); return o; });
    try { const r = await api("/etms/roster/upload", { method: "POST", body: { rows } }); setUp(r); load(); }
    catch (e) { setErr(e.message); }
  };
  if (err) return <Err msg={err} />;
  if (!d) return <div className="muted">Loading…</div>;
  const Stat = ({ n, label, danger }) => (
    <div className="card" style={{ flex: 1, textAlign: "center", padding: "18px 12px" }}>
      <div style={{ fontSize: 30, fontWeight: 800, color: danger && n > 0 ? "#b91c1c" : "inherit" }}>{n}</div>
      <div className="sub">{label}</div>
    </div>
  );
  return (
    <>
      <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <Stat n={d.employees} label="Employees" />
        <Stat n={d.trips_today} label="Trips today" />
        <Stat n={d.upcoming} label="Upcoming roster" />
        <Stat n={d.sos_open} label="Open safety alerts" danger />
      </div>

      <div className="card">
        <div className="card-head">Upload roster</div>
        <div className="pad">
          <div className="sub" style={{ marginBottom: 8 }}>Paste rows. Header first. Columns: emp_code, shift_id, ride_date (YYYY-MM-DD), direction (login/logout).</div>
          <textarea value={csv} onChange={(e) => setCsv(e.target.value)} style={{ width: "100%", minHeight: 120, fontFamily: "monospace" }} />
          <div style={{ marginTop: 8 }}><button onClick={upload}>Upload roster</button></div>
          {up && <div className="sub" style={{ marginTop: 8 }}>Created {up.created} · Skipped {up.skipped} · Errors {up.errors.length}</div>}
        </div>
      </div>

      <div className="card">
        <div className="card-head">Recent trips</div>
        {trips.length ? (
          <table className="tbl">
            <thead><tr><th>Trip</th><th>Date</th><th>Direction</th><th>Seats</th><th>Status</th></tr></thead>
            <tbody>{trips.slice(0, 30).map((t) => (
              <tr key={t.id}><td>#{t.id}</td><td>{dt(t.ride_date)}</td><td>{t.direction}</td><td>{t.seats_filled}</td><td><span className="pill">{String(t.status).replace(/_/g, " ")}</span></td></tr>
            ))}</tbody>
          </table>
        ) : <div className="muted pad">No trips yet.</div>}
      </div>

      {sos.length > 0 && (
        <div className="card">
          <div className="card-head">Safety alerts</div>
          <table className="tbl">
            <thead><tr><th>#</th><th>Raised by</th><th>Trip</th><th>When</th><th>Status</th></tr></thead>
            <tbody>{sos.map((s) => (
              <tr key={s.id}><td>{s.id}</td><td>{s.raised_by_kind}</td><td>{s.trip_id || "-"}</td><td>{dt(s.raised_at, true)}</td><td><span className="pill" style={{ color: s.status === "resolved" ? "#177a45" : "#b91c1c", background: s.status === "resolved" ? "#e9f7ee" : "#fee2e2" }}>{s.status}</span></td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

const NAV_GROUPS = [
  [null, [["/", "Dashboard"], ["/book", "Book a Cab"], ["/trips", "My Trips"]]],
  ["Control", [["/cockpit", "Ops Cockpit"], ["/approvals", "Approvals"], ["/cost-centres", "Cost Centres"], ["/safety", "Safety & KYC"], ["/recon", "Reconciliation"]]],
  ["Transport", [["/transport", "Employee Transport"]]],
  ["Billing", [["/rate-card", "Rate Card"], ["/invoices", "Invoices"]]],
  ["Records", [["/memos", "Duty Memos"], ["/feedback", "Feedback"], ["/guests", "Guests"]]],
  ["Report", [["/scorecard", "Scorecard"], ["/mis", "MIS Pack"], ["/messages", "Messages"]]],
  ["Admin", [["/users", "Roles & Access"], ["/support", "Support"]]],
];

export default function App() {
  const [me, setMe] = useState(null);
  const [ready, setReady] = useState(false);
  const [unread, setUnread] = useState(0);
  const refreshUnread = useCallback(() => {
    api("/support").then((j) => setUnread(j.unread_replies || 0)).catch(() => {});
  }, []);
  useEffect(() => {
    if (!getToken()) { setReady(true); return; }
    api("/me").then((j) => { setMe(j); setReady(true); }).catch(() => { setToken(null); setReady(true); });
  }, []);
  useEffect(() => {
    if (!me) return;
    refreshUnread();
    const t = setInterval(refreshUnread, 60000);
    return () => clearInterval(t);
  }, [me, refreshUnread]);
  // signed in: the tab names the operator ("Corporate Portal · Powered by Pulpit Cabs")
  useEffect(() => { if (me) document.title = titleFor(me.operator); }, [me]);
  if (!ready) return null;
  if (!me) return <Login onIn={(j) => setMe({ user: j.user, company: j.company, operator: j.operator || null })} />;

  return (
    <OperatorContext.Provider value={me.operator || null}>
    <div className="shell">
      <aside>
        <div className="brand">
          {me.company?.logo
            ? <img className="brand-logo" src={me.company.logo} alt={me.company?.name || "Client"} />
            : <>
                <div className="brand-mark">{(me.company?.name || "C").slice(0, 1)}</div>
                <div><div className="brand-name">{me.company?.name || "Portal"}</div><div className="brand-sub">Corporate Portal</div></div>
              </>}
        </div>
        <nav>
          {NAV_GROUPS.map(([group, items]) => (
            <React.Fragment key={group || "main"}>
              {group && <div className="nav-group">{group}</div>}
              {items.map(([to, label]) => (
                <NavLink key={to} to={to} end={to === "/"}>
                  {label}
                  {to === "/messages" && unread > 0 && <span className="nav-badge">{unread}</span>}
                </NavLink>
              ))}
            </React.Fragment>
          ))}
        </nav>
        <div className="powered">
          <span>Powered by</span> {me.operator?.logo
            ? <img src={me.operator.logo} alt={me.operator.name} />
            : <b>{me.operator?.name || "ZeniaFleets"}</b>}
        </div>
        <div className="me">
          <div><b>{me.user.name}</b><div className="sub">{me.user.role}</div></div>
          <button className="ghost small" onClick={() => { setToken(null); setMe(null); }}>Sign out</button>
        </div>
      </aside>
      <main>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/book" element={<Book />} />
          <Route path="/trips" element={<Trips />} />
          <Route path="/trips/:id" element={<TripDetail />} />
          <Route path="/invoices" element={<Invoices />} />
          <Route path="/rate-card" element={<RateCard />} />
          <Route path="/users" element={<Users me={me} />} />
          <Route path="/memos" element={<Memos />} />
          <Route path="/feedback" element={<Feedback />} />
          <Route path="/guests" element={<Guests me={me} />} />
          <Route path="/cockpit" element={<Cockpit />} />
          <Route path="/approvals" element={<Approvals me={me} />} />
          <Route path="/cost-centres" element={<CostCentres me={me} />} />
          <Route path="/safety" element={<Safety />} />
          <Route path="/transport" element={<Transport />} />
          <Route path="/recon" element={<Recon />} />
          <Route path="/scorecard" element={<Scorecard />} />
          <Route path="/mis" element={<Mis />} />
          <Route path="/messages" element={<Messages refreshUnread={refreshUnread} />} />
          <Route path="/support" element={<Support />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
    </OperatorContext.Provider>
  );
}
