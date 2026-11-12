import React, { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { Pill } from "./coreui.jsx";

const TABS = [
  { key: "fare-logic", label: "Fare Logic" },
  { key: "outstation", label: "Outstation Cities" },
  { key: "fixed", label: "Fixed Cities" },
  { key: "fare-management", label: "Fare Management" },
  { key: "bid-requests", label: "Bid Requests" },
];

export default function CorePricing() {
  const { tab = "fare-logic" } = useParams();
  const navigate = useNavigate();
  const { loading, data, error, reload } = useAsync(() => api("/core/pricing"), []);
  const [toast, setToast] = useState("");
  const say = (m) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? "" : t)), 2600); };

  return (
    <div className="core">
      <div className="core__crumb">Enterprise Core · Pricing &amp; Fares</div>
      <div className="page-head core__head">
        <div>
          <h1>Pricing &amp; Fares</h1>
          <div className="sub">One rate engine: every workspace resolves its price from here</div>
        </div>
      </div>

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? "active" : ""} onClick={() => navigate(`/core/pricing/${t.key}`)}>
            {t.label}
          </button>
        ))}
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <>
          {tab === "fare-logic" && <FareLogic logic={data.fareLogic} />}
          {tab === "outstation" && <Outstation cities={data.outstationCities} reload={reload} say={say} />}
          {tab === "fixed" && <Fixed cities={data.fixedCities} types={data.vehicleTypes} reload={reload} say={say} />}
          {tab === "fare-management" && <FareManagement logic={data.fareLogic} fares={data.localFares} unpriced={data.unpricedTypes} reload={reload} say={say} />}
          {tab === "bid-requests" && <BidRequests />}
        </>
      )}
      {toast && <div className="ctoast">{toast}</div>}
    </div>
  );
}

function FareLogic({ logic }) {
  return (
    <>
      <div className="core__consumed">
        <span className="core__consumed-label">Consumed by</span>
        {logic.consumed_by.map((c) => <span key={c} className="cpill" style={{ background: "#effcf9", color: "#0d9488" }}>{c}</span>)}
      </div>
      <div className="ccard">
        <div className="ccard__head">
          <div className="ccard__title">{logic.name} · {logic.trip_type} trips</div>
          <div className="ccard__sub">{logic.formula}</div>
        </div>
        <div className="core__steps">
          {logic.steps.map((s) => (
            <div key={s.n} className="cstep">
              <span className="cstep__n">{s.n}</span>
              <div>
                <div className="cstep__t">{s.title}</div>
                <code className="cstep__code">{s.code}</code>
                {s.note ? <div className="cstep__note">{s.note}</div> : null}
              </div>
            </div>
          ))}
        </div>
        <div className="core__example"><b>Worked example</b> · {logic.example}</div>
      </div>
      <div className="ccard">
        <div className="ccard__head"><div className="ccard__title">Source tables</div><div className="ccard__sub">The live DB tables this logic reads: same rows the website booking engine uses</div></div>
        <div className="table-wrap">
          <table className="ctable">
            <thead><tr><th>Table</th><th>Role</th></tr></thead>
            <tbody>{logic.source_tables.map((t) => <tr key={t.table}><td><code className="mono">{t.table}</code></td><td>{t.note}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function Outstation({ cities, reload, say }) {
  const [add, setAdd] = useState({ from_city: "", to_city: "", km: "" });
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      await api("/core/pricing/outstation", { method: "POST", body: add });
      setAdd({ from_city: "", to_city: "", km: "" });
      say("City pair added: live in every workspace"); reload();
    } catch (e) { say(e.message); }
    setBusy(false);
  };
  const toggle = async (c) => {
    await api(`/core/pricing/outstation/${c.id}`, { method: "PATCH", body: { status: c.status ? 0 : 1 } });
    say(`${c.from_city} → ${c.to_city} ${c.status ? "disabled" : "enabled"}`); reload();
  };

  return (
    <div className="ccard">
      <div className="ccard__head"><div className="ccard__title">Outstation city-pair overrides</div><div className="ccard__sub">Exact from→to routes with a fixed distance: takes priority over per-km logic</div></div>
      <div className="form-grid" style={{ padding: "0 16px 12px" }}>
        <div><label className="field">From city</label><input className="input" value={add.from_city} onChange={(e) => setAdd({ ...add, from_city: e.target.value })} /></div>
        <div><label className="field">To city</label><input className="input" value={add.to_city} onChange={(e) => setAdd({ ...add, to_city: e.target.value })} /></div>
        <div><label className="field">Distance (km)</label><input className="input" value={add.km} onChange={(e) => setAdd({ ...add, km: e.target.value })} /></div>
        <div style={{ display: "flex", alignItems: "flex-end" }}>
          <button className="btn small" disabled={busy || !add.from_city || !add.to_city} onClick={create}>{busy ? "Adding…" : "Add city pair"}</button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="ctable">
          <thead><tr><th>From</th><th>To</th><th>Distance</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {cities.length === 0 ? <tr><td colSpan={5} className="cmut">No city pairs configured</td></tr> :
              cities.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.from_city}</b></td>
                  <td>{c.to_city}</td>
                  <td className="mono">{c.km} km</td>
                  <td><Pill tone={c.status ? "ok" : "mut"}>{c.status ? "Active" : "Inactive"}</Pill></td>
                  <td><button className="btn ghost small" onClick={() => toggle(c)}>{c.status ? "Disable" : "Enable"}</button></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Vehicle-class tariff: the numbers fixed-city quotes are actually built from.
 *
 * Every other pricing tier had a console lever; this one didn't, so fixed-city
 * fares (Ahmedabad, Gandhinagar, Vadodara, Surat) were the one set of quotes
 * nobody could change without SQL. Editing here moves the live website quote.
 */
function VehicleTariff({ types, reload, say }) {
  const [edit, setEdit] = useState(null); // {id, fare_per_km, local_base_fare, gst, advance_booking}
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api(`/core/pricing/vehicle_types/${edit.id}`, {
        method: "PATCH",
        body: {
          fare_per_km: edit.fare_per_km, local_base_fare: edit.local_base_fare,
          gst: edit.gst, advance_booking: edit.advance_booking,
        },
      });
      say(`${edit.name} tariff updated: live on the website now`);
      setEdit(null); reload();
    } catch (e) { say(e.message); }
    setBusy(false);
  };

  return (
    <div className="ccard">
      <div className="ccard__head">
        <div>
          <div className="ccard__title">Vehicle-class tariff</div>
          <div className="ccard__sub">Fixed-city fare = distance × per-km + base. Route-override and rental cards read GST and advance % from here too.</div>
        </div>
      </div>
      <div className="table-wrap">
        <table className="ctable">
          <thead><tr><th>Class</th><th>Per km</th><th>Base fare</th><th>GST %</th><th>Advance %</th><th>Seats</th><th></th></tr></thead>
          <tbody>
            {(types || []).map((t) => {
              const on = edit?.id === t.id;
              const f = (k) => (on ? edit[k] : t[k]);
              const set = (k, v) => setEdit((s) => ({ ...s, [k]: v }));
              return (
                <tr key={t.id}>
                  <td><b>{t.name}</b><div className="cmut">{t.info || "-"}</div></td>
                  {["fare_per_km", "local_base_fare", "gst", "advance_booking"].map((k) => (
                    <td key={k} className="num">
                      {on ? <input className="input" style={{ width: 84 }} type="number" step="0.01" value={f(k)} onChange={(e) => set(k, e.target.value)} />
                        : Number(t[k]).toFixed(k === "advance_booking" ? 0 : 2)}
                    </td>
                  ))}
                  <td className="num">{t.seat_capacity}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {on ? (
                      <>
                        <button className="btn small" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>{" "}
                        <button className="btn ghost small" onClick={() => setEdit(null)}>Cancel</button>
                      </>
                    ) : <button className="btn ghost small" onClick={() => setEdit({ ...t })}>Edit</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Fixed({ cities, types, reload, say }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      await api("/core/pricing/fixed", { method: "POST", body: { city_name: name } });
      setName(""); say(`${name} added as a fixed city`); reload();
    } catch (e) { say(e.message); }
    setBusy(false);
  };
  const toggle = async (c) => {
    await api(`/core/pricing/fixed/${c.id}`, { method: "PATCH", body: { status: c.status ? 0 : 1 } });
    say(`${c.city_name} ${c.status ? "switched off" : "switched on"}`); reload();
  };

  return (
    <>
    <div className="ccard">
      <div className="ccard__head"><div className="ccard__title">Fixed cities</div><div className="ccard__sub">If pickup OR drop matches, fare = distance × vehicle per-km + base (no minimum-km floor)</div></div>
      <div className="form-grid" style={{ padding: "0 16px 12px" }}>
        <div><label className="field">City name</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bhuj" /></div>
        <div style={{ display: "flex", alignItems: "flex-end" }}>
          <button className="btn small" disabled={busy || !name} onClick={create}>{busy ? "Adding…" : "Add fixed city"}</button>
        </div>
      </div>
      <div className="core__chips">
        {cities.length === 0 ? <span className="cmut">No fixed cities configured</span> :
          cities.map((c) => (
            <button key={c.id} className="cfixed" onClick={() => toggle(c)} title="Click to toggle">
              {c.city_name}
              <Pill tone={c.status ? "ok" : "mut"}>{c.status ? "Active" : "Off"}</Pill>
            </button>
          ))}
      </div>
    </div>
    <VehicleTariff types={types} reload={reload} say={say} />
    </>
  );
}

function FareManagement({ logic, fares, unpriced, reload, say }) {
  return (
    <>
      <div className="core__consumed">
        <span className="core__consumed-label">Live from masters · consumed by</span>
        {logic.consumed_by.map((c) => <span key={c} className="cpill" style={{ background: "#effcf9", color: "#0d9488" }}>{c}</span>)}
      </div>
      {(fares || []).length === 0 ? (
        <div className="ccard"><div className="empty">No local fare rows configured</div></div>
      ) : fares.map((f) => <FareCard key={f.id} f={f} reload={reload} say={say} />)}

      {(unpriced || []).length > 0 && <UnpricedCard types={unpriced} reload={reload} say={say} />}

      <div className="core__note">
        <b>Precedence</b>: contracted client rate (Corporate → Rate Cards) beats an outstation city-pair,
        which beats a fixed city, which beats this base + slab table. Editing here changes what the
        website quotes and what every workspace prices from.
      </div>
    </>
  );
}

// Vehicle classes with no list fare. These are NOT back-filled with guessed numbers:
// the website simply cannot quote them until a real rate is entered.
function UnpricedCard({ types, reload, say }) {
  const [pick, setPick] = useState("");
  const [v, setV] = useState({ base_fare: "", per_km: "", to_km_range: 80 });
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      await api("/core/pricing/fares", { method: "POST", body: { vehicle_type_id: pick, ...v } });
      setPick(""); setV({ base_fare: "", per_km: "", to_km_range: 80 });
      say("List fare created: the website can now quote this class"); reload();
    } catch (e) { say(e.message); }
    setBusy(false);
  };

  return (
    <div className="ccard">
      <div className="ccard__head">
        <div>
          <div className="ccard__title">Vehicle classes with no list fare: {types.length}</div>
          <div className="ccard__sub">These classes exist in the fleet but the website cannot quote them. Enter your real rates; nothing is assumed.</div>
        </div>
      </div>
      <div className="core__chips" style={{ padding: "0 16px 8px" }}>
        {types.map((t) => (
          <button key={t.id} className="cfixed" onClick={() => setPick(String(t.id))} title="Set a list fare">
            {t.name}<Pill tone="warn">Unpriced</Pill>
          </button>
        ))}
      </div>
      {pick && (
        <div className="form-grid" style={{ padding: "0 16px 14px" }}>
          <div><label className="field">Class</label>
            <select className="input" value={pick} onChange={(e) => setPick(e.target.value)}>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div><label className="field">Base fare (₹)</label><input className="input" value={v.base_fare} onChange={(e) => setV({ ...v, base_fare: e.target.value })} /></div>
          <div><label className="field">Per km (₹)</label><input className="input" value={v.per_km} onChange={(e) => setV({ ...v, per_km: e.target.value })} /></div>
          <div><label className="field">Slab up to (km)</label><input className="input" value={v.to_km_range} onChange={(e) => setV({ ...v, to_km_range: e.target.value })} /></div>
          <div className="detail__actions" style={{ gridColumn: "1 / -1" }}>
            <button className="btn small" disabled={busy || !v.base_fare || !v.per_km} onClick={create}>{busy ? "Saving…" : "Create list fare"}</button>
            <button className="btn ghost small" onClick={() => setPick("")}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function FareCard({ f, reload, say }) {
  const [v, setV] = useState({ base_fare: f.base_fare, gst: f.gst, advance_booking: f.advance_booking });
  const [busy, setBusy] = useState(false);
  const dirty = String(v.base_fare) !== String(f.base_fare) || String(v.gst) !== String(f.gst) || String(v.advance_booking) !== String(f.advance_booking);

  const save = async () => {
    setBusy(true);
    try { await api(`/core/pricing/fares/${f.id}`, { method: "PATCH", body: v }); say(`${f.vehicle_type} fare updated`); reload(); }
    catch (e) { say(e.message); }
    setBusy(false);
  };
  const saveSlab = async (r, per_km) => {
    await api(`/core/pricing/ranges/${r.id}`, { method: "PATCH", body: { per_km, fare_per_km: per_km } });
    say(`${f.vehicle_type} · ${r.from_km_range}-${r.to_km_range} km → ₹${per_km}/km`); reload();
  };

  return (
    <div className="ccard">
      <div className="ccard__head">
        <div><div className="ccard__title">{f.vehicle_type}</div><div className="ccard__sub">Base fare, GST and advance %: the Local trip formula</div></div>
        <Pill tone={f.status ? "ok" : "mut"}>{f.status ? "Active" : "Inactive"}</Pill>
      </div>
      <div className="form-grid" style={{ padding: "0 16px 12px" }}>
        <div><label className="field">Base fare (₹)</label><input className="input" value={v.base_fare ?? ""} onChange={(e) => setV({ ...v, base_fare: e.target.value })} /></div>
        <div><label className="field">GST (%)</label><input className="input" value={v.gst ?? ""} onChange={(e) => setV({ ...v, gst: e.target.value })} /></div>
        <div><label className="field">Advance at booking (%)</label><input className="input" value={v.advance_booking ?? ""} onChange={(e) => setV({ ...v, advance_booking: e.target.value })} /></div>
        <div style={{ display: "flex", alignItems: "flex-end" }}>
          <button className="btn small" disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : dirty ? "Save fare" : "No changes"}</button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="ctable">
          <thead><tr><th>Distance slab</th><th>Per km (₹)</th><th></th></tr></thead>
          <tbody>
            {f.ranges.length === 0 ? <tr><td colSpan={3} className="cmut">No slabs</td></tr> :
              f.ranges.map((r) => <SlabRow key={r.id} r={r} onSave={saveSlab} />)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SlabRow({ r, onSave }) {
  const [pk, setPk] = useState(r.per_km);
  const dirty = String(pk) !== String(r.per_km);
  return (
    <tr>
      <td className="mono">{r.from_km_range} to {r.to_km_range} km</td>
      <td><input className="input" style={{ maxWidth: 120 }} value={pk ?? ""} onChange={(e) => setPk(e.target.value)} /></td>
      <td><button className="btn ghost small" disabled={!dirty} onClick={() => onSave(r, pk)}>Save</button></td>
    </tr>
  );
}

function BidRequests() {
  return (
    <div className="ccard">
      <div className="ccard__head"><div className="ccard__title">Bid Requests</div><div className="ccard__sub">Rider-posted fare bids awaiting a counter-offer from dispatch</div></div>
      <div className="empty">No open bid requests: rider app bids surface here for the dispatch desk to accept or counter.</div>
    </div>
  );
}
