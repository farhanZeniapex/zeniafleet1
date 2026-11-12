import React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { StatCard, StatGrid, Button, Badge, Avatar, Segmented, EmptyState, Skeleton } from "../../components/ui.jsx";
import { toast } from "../../components/toast.jsx";
import { CarArt, Plate } from "../../components/car.jsx";
import Icon from "../../icons.jsx";
import { rupees } from "./_shared.jsx";

const slaTone = { ok: "muted", amber: "warn", red: "bad" };
const leadTone = { new: "warn", open: "warn", contacted: "info", quoted: "info", booking_pending: "violet", confirmed: "ok", lost: "bad", won: "ok" };
const leadLabel = { booking_pending: "with partners" };
const SRC_ICON = { website: "globe", app: "phone", phone: "phone", office: "building", walkin: "building" };
const CLASSES = ["Hatchback", "Sedan", "SUV", "MUV", "Luxury"];
const fmtAge = (m) => (m < 60 ? m + " min" : m < 2880 ? Math.round(m / 60) + " hr" : Math.round(m / 1440) + " days");
// datetime-local value for a date, in the browser's local time
const local = (d) => { if (!d) return ""; const x = new Date(d); if (Number.isNaN(x.getTime())) return ""; const p = (n) => String(n).padStart(2, "0"); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`; };
const iso = (v) => (v ? new Date(v).toISOString() : null);

/**
 * The booking desk. Every website, app and phone lead lands here with the
 * call clock running. The office calls, agrees the rate, then either books a
 * fleet car on the spot or pushes the duty to partners; either way the lead
 * becomes a booking the customer, the partner and the Reservations screen all
 * see. Rates never go out before the call.
 */
export default function RentalInquiries() {
  const navigate = useNavigate();
  const q = useAsync(() => api("/rental/inquiry-queue"), []);
  const [scope, setScope] = React.useState("open");
  const [booking, setBooking] = React.useState(null);
  const [pushing, setPushing] = React.useState(null);
  const d = q.data; const all = d?.inquiries || []; const c = d?.counts || {};
  const rows = scope === "all" ? all : scope === "open" ? all.filter((r) => r.open) : all.filter((r) => !r.open);
  async function setStatus(id, lead_status) {
    try { await api(`/rental/inquiries/${id}`, { method: "PATCH", body: { lead_status } }); q.reload?.(); toast.ok(lead_status === "contacted" ? "Marked as called" : `Marked ${lead_status}`); }
    catch (e) { toast.bad("Could not update", e.message); }
  }
  const loading = q.loading && !d;
  return (
    <>
      <div className="page-head">
        <div><h1>Inquiries</h1><div className="sub">Every website, app and phone lead in one queue. Call, agree the rate, then book a fleet car or push the duty to partners. No rates go out until the office confirms.</div></div>
        <div className="page-head__actions"><Button icon="refresh" onClick={() => q.reload?.()}>Refresh</Button></div>
      </div>
      <StatGrid cols={5}>
        <StatCard label="Total leads" value={c.total ?? 0} icon="inbox" tone="brand" loading={loading} />
        <StatCard label="Open" value={c.open ?? 0} icon="phone" tone={c.open ? "info" : "ink"} sub="to call, quote or book" loading={loading} />
        <StatCard label="Waiting over 30 min" value={c.uncalled_amber ?? 0} icon="clock" tone={c.uncalled_amber ? "warn" : "ink"} sub="amber SLA" loading={loading} />
        <StatCard label="Waiting over 2 hours" value={c.uncalled_red ?? 0} icon="alert" tone={c.uncalled_red ? "bad" : "ink"} sub="red SLA, call now" loading={loading} />
        <StatCard label="Booked" value={c.won ?? 0} icon="checkCircle" tone="ok" sub="converted to bookings" loading={loading} />
      </StatGrid>

      <div className="u-between" style={{ marginBottom: 12, flexWrap: "wrap" }}>
        <Segmented value={scope} onChange={setScope} options={[
          { value: "open", label: "Open", count: all.filter((r) => r.open).length },
          { value: "closed", label: "Closed", count: all.filter((r) => !r.open).length },
          { value: "all", label: "All", count: all.length },
        ]} />
        <div className="dotlist"><span><i style={{ background: "var(--warn)" }} />over 30 min</span><span><i style={{ background: "var(--bad)" }} />over 2 hours</span></div>
      </div>

      {loading ? <Skeleton rows={4} /> : !rows.length ? (
        <EmptyState icon="inbox" title={scope === "open" ? "No open inquiries" : "Nothing here"} hint="Website, app and phone leads land here the moment they arrive. A tenant website posts its call-back form to the public intake and it appears in this queue." />
      ) : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Lead</th><th>Source</th><th>Wants</th><th>When</th><th>Waiting</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.open && r.sla === "red" ? "tr-tint-bad" : r.open && r.sla === "amber" ? "tr-tint-warn" : ""}>
                <td><div className="tbl-user"><Avatar name={r.name || "?"} size="sm" /><div><b>{r.name || "(no name)"}</b><small>{r.phone || r.email || ""}</small></div></div></td>
                <td><Badge><Icon name={SRC_ICON[r.source] || "globe"} size={11} />{r.source || "office"}</Badge></td>
                <td>{[r.vehicle_type, r.pickup_location].filter(Boolean).join(" · ") || <span className="sub">-</span>}{r.notes ? <div className="sub u-ellipsis" style={{ maxWidth: 260 }}>{r.notes}</div> : ""}</td>
                <td>{r.pickup_at ? <span style={{ whiteSpace: "nowrap" }}>{new Date(r.pickup_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span> : <span className="sub">to ask</span>}{r.return_at ? <div className="sub" style={{ whiteSpace: "nowrap" }}>to {new Date(r.return_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</div> : null}</td>
                <td>{r.open ? <Badge tone={slaTone[r.sla]} dot={r.sla !== "ok"}>{fmtAge(r.age_min)}</Badge> : <span className="sub">{fmtAge(r.age_min)} ago</span>}</td>
                <td>
                  <Badge tone={leadTone[r.lead_status] || "muted"} dot>{leadLabel[r.lead_status] || r.lead_status || "new"}</Badge>
                  {r.booking_no && <div><button type="button" className="btn tiny link" onClick={() => navigate("/w/vehicle_rental/reservations")}>{r.booking_no}</button></div>}
                </td>
                <td className="u-right">
                  {r.open && (
                    <div className="tbl-actions">
                      {["new", "open"].includes(r.lead_status || "new") && <Button small icon="phone" title="Mark as called (stops the SLA clock)" aria-label="Mark as called" onClick={() => setStatus(r.id, "contacted")} />}
                      <Button small primary icon="car" onClick={() => setBooking(r)}>Book a car</Button>
                      {r.lead_status !== "booking_pending" && <Button small icon="send" title="Push the duty to partners" onClick={() => setPushing(r)}>Partners</Button>}
                      <Button small className="danger-soft" icon="x" title="Mark as lost" aria-label="Mark as lost" onClick={() => setStatus(r.id, "lost")} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {booking && <BookModal inq={booking} onClose={() => setBooking(null)} onDone={(b) => { setBooking(null); q.reload?.(); toast.ok(`Booked ${b.booking_no}`, `${rupees(b.total)} confirmed. The customer and Reservations see it now.`); }} />}
      {pushing && <PushModal inq={pushing} onClose={() => setPushing(null)} onDone={(r) => { setPushing(null); q.reload?.(); toast.ok("Duty pushed to partners", `${r.notified} notified, ${r.eligible} eligible. The booking is created when one accepts with a car.`); }} />}
    </>
  );
}

/** Book a fleet car for the lead at the rate agreed on the call. */
function BookModal({ inq, onClose, onDone }) {
  const [win, setWin] = React.useState({ pickup_at: local(inq.pickup_at), return_at: local(inq.return_at) });
  const locs = useAsync(() => api("/rental/locations").catch(() => ({ locations: [] })), []);
  const [loc, setLoc] = React.useState("");
  const ready = win.pickup_at && win.return_at && new Date(win.return_at) > new Date(win.pickup_at);
  const oq = useAsync(() => (ready ? api(`/rental/inquiries/${inq.id}/options?pickup_at=${encodeURIComponent(iso(win.pickup_at))}&return_at=${encodeURIComponent(iso(win.return_at))}${loc ? `&location_id=${loc}` : ""}`) : Promise.resolve(null)), [win.pickup_at, win.return_at, loc]);
  const options = oq.data?.options || [];
  const [pick, setPick] = React.useState(null);
  const [agreed, setAgreed] = React.useState("");
  const [code, setCode] = React.useState("");
  const [deposit, setDeposit] = React.useState("");
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const chosen = options.find((o) => o.vehicle.id === pick) || null;
  React.useEffect(() => { if (chosen?.price) { setAgreed(String(chosen.price.base)); setDeposit(chosen.price.deposit != null ? String(chosen.price.deposit) : ""); } }, [pick]); // eslint-disable-line
  const gst = chosen?.price?.gst_pct || 0;
  const base = Number(agreed || 0);
  async function confirm() {
    setErr(""); setBusy(true);
    try {
      const r = await api(`/rental/inquiries/${inq.id}/convert`, { method: "POST", body: { vehicle_id: pick, rate_plan_id: chosen?.price?.rate_plan_id || null, agreed_base: agreed === "" ? null : Number(agreed), loyalty_code: code.trim() || null, deposit_amount: deposit === "" ? null : Number(deposit), pickup_at: iso(win.pickup_at), return_at: iso(win.return_at) } });
      onDone(r.booking);
    } catch (e) { setErr(e.message); setBusy(false); }
  }
  const hubs = (locs.data?.locations || []).filter((l) => l.kind !== "yard");
  return (
    <Modal wide title={<span className="mh"><Avatar name={inq.name || "?"} /><span>Book a car for {inq.name || "this lead"}<small>{[inq.phone, inq.vehicle_type, inq.pickup_location].filter(Boolean).join(" · ")}</small></span></span>} onClose={onClose}
      actions={<><Button onClick={onClose}>Cancel</Button><Button primary icon="checkSmall" busy={busy} disabled={!chosen || !chosen.available} onClick={confirm}>Confirm booking</Button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="rental-grid2" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
        <label className="field">Pickup<input type="datetime-local" value={win.pickup_at} onChange={(e) => setWin((s) => ({ ...s, pickup_at: e.target.value }))} /></label>
        <label className="field">Return<input type="datetime-local" value={win.return_at} onChange={(e) => setWin((s) => ({ ...s, return_at: e.target.value }))} /></label>
        <label className="field">Near<select value={loc} onChange={(e) => setLoc(e.target.value)}><option value="">Any location</option>{hubs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      </div>
      {!ready ? <div className="callout" style={{ marginTop: 12 }}><Icon name="clock" size={15} />Set the pickup and return the customer asked for.</div> : oq.loading && !oq.data ? <Skeleton rows={3} /> : !options.length ? (
        <EmptyState compact icon="car" title="No listed car in this area" hint="Try Any location, or push the duty to partners instead." />
      ) : (
        <div className="car-grid" style={{ marginTop: 12, maxHeight: 360, overflow: "auto" }}>
          {options.map((o) => (
            <button type="button" key={o.vehicle.id} disabled={!o.available} onClick={() => setPick(o.vehicle.id)} className={`card car-card ${pick === o.vehicle.id ? "car-card--on" : ""}`}
              style={{ textAlign: "left", padding: 12, opacity: o.available ? 1 : 0.55, outline: pick === o.vehicle.id ? "2px solid var(--brand)" : "none", cursor: o.available ? "pointer" : "not-allowed" }}>
              <div className="u-between"><CarArt cls={o.vehicle.vehicle_class || o.vehicle.brand_model} width={92} /><span className="u-flex" style={{ gap: 4 }}>{o.requested && <Badge tone="info" tiny>asked for</Badge>}{o.match && o.available && <Badge tone="ok" tiny>class match</Badge>}</span></div>
              <b style={{ display: "block", marginTop: 6 }}>{o.vehicle.brand_model}</b>
              <div style={{ marginTop: 4, maxWidth: "100%", overflow: "hidden" }}><Plate no={o.vehicle.registration_number} /></div>
              <div className="sub">{o.vehicle.class_label}{o.vehicle.home_location ? " · " + o.vehicle.home_location : ""}{o.vehicle.owner?.kind === "partner" ? " · partner car" : ""}</div>
              <div className="u-between" style={{ marginTop: 8 }}>
                {o.available ? (o.price ? <span><b className="num">{rupees(o.price.base)}</b> <span className="sub">{o.price.package}</span></span> : <span className="sub">no rate plan</span>) : <span className="sub" style={{ color: "var(--bad)" }}>{o.reason || "booked"}</span>}
              </div>
            </button>
          ))}
        </div>
      )}
      {chosen && chosen.available && (
        <div className="callout" style={{ marginTop: 14, display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1.2fr", gap: 12, alignItems: "end" }}>
          <label className="field">Agreed rental (before GST)<input value={agreed} onChange={(e) => setAgreed(e.target.value)} inputMode="numeric" /></label>
          <label className="field">Loyalty or referral code<input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="optional" className="mono" /></label>
          <label className="field">Deposit<input value={deposit} onChange={(e) => setDeposit(e.target.value)} inputMode="numeric" /></label>
          <div style={{ fontSize: 13 }}>
            <div className="u-between"><span className="sub">Rate card</span><span className="num">{rupees(chosen.price?.base)}</span></div>
            <div className="u-between"><span className="sub">GST {gst}%</span><span className="num">{rupees(Math.round(base * gst) / 100)}</span></div>
            <div className="u-between" style={{ fontWeight: 700 }}><span>Customer pays</span><span className="num">{rupees(base + Math.round(base * gst) / 100)}</span></div>
            {chosen.price?.km_included != null && <div className="sub">{chosen.price.km_included} km included{code ? ", code applied at confirm" : ""}</div>}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** No fleet car (or the office prefers a partner): broadcast the duty; the booking is created on the winner's car. */
function PushModal({ inq, onClose, onDone }) {
  const locs = useAsync(() => api("/rental/locations").catch(() => ({ locations: [] })), []);
  const cities = (locs.data?.locations || []).filter((l) => l.kind === "city").map((l) => l.name);
  const cls = CLASSES.find((c) => String(inq.vehicle_type || "").toLowerCase().includes(c.toLowerCase())) || "SUV";
  const [f, setF] = React.useState({ vehicle_class: cls, city: "", vendor_rate: "", customer_base: "" });
  React.useEffect(() => { if (!f.city && cities[0]) setF((s) => ({ ...s, city: cities[0] })); }, [cities.join("|")]); // eslint-disable-line
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const missingWindow = !inq.pickup_at || !inq.return_at;
  async function push() {
    setErr(""); setBusy(true);
    try { const r = await api(`/rental/inquiries/${inq.id}/push`, { method: "POST", body: { ...f, vendor_rate: f.vendor_rate ? Number(f.vendor_rate) : null, customer_base: f.customer_base ? Number(f.customer_base) : null } }); onDone(r); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <Modal title={`Push ${inq.name || "this lead"} to partners`} onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button primary icon="send" busy={busy} disabled={missingWindow || !f.city} onClick={push}>Push duty</Button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      {missingWindow && <div className="error-note" style={{ marginBottom: 12 }}>Add the pickup and return time first (Book a car lets you set them), then push.</div>}
      <div className="rental-grid2">
        <label className="field">Class<select value={f.vehicle_class} onChange={set("vehicle_class")}>{CLASSES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field">City<input list="inq-cities" value={f.city} onChange={set("city")} /><datalist id="inq-cities">{cities.map((c) => <option key={c} value={c} />)}</datalist></label>
        <label className="field">Partner rate (₹)<input value={f.vendor_rate} onChange={set("vendor_rate")} inputMode="numeric" placeholder="what the partner earns" /></label>
        <label className="field">Agreed with customer (₹, before GST)<input value={f.customer_base} onChange={set("customer_base")} inputMode="numeric" placeholder="blank = rate card" /></label>
      </div>
      <div className="sub" style={{ marginTop: 10 }}>Every approved partner in the city with the wallet minimum gets the buzzer (WhatsApp or SMS if set up in the Notification Center). The first to accept names one of their cars and the booking is created on it.</div>
    </Modal>
  );
}
