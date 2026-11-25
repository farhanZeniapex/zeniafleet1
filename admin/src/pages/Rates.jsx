import React, { useState } from "react";
import { api, inr } from "../api.js";
import { Modal, useAsync } from "../components/bits.jsx";
import { CityPicker } from "../components/CityPicker.jsx";

/**
 * Rate Cards: one state at a time.
 *
 * A customer is priced on the card for the state they are standing in, so this
 * screen edits exactly one state's card and says which. There is deliberately
 * no "all states" grid: 36 cards side by side is a screen where somebody edits
 * Kerala while believing they are editing Gujarat.
 */
export default function Rates() {
  const [tab, setTab] = useState("outstation");
  const [state, setState] = useState("");   // a state code; opens on the home state once known
  const [busy, setBusy] = useState(false);
  const { data: statesData, reload: reloadStates } = useAsync(() => api("/rates/states"), []);
  const states = statesData?.states || [];
  const card = states.find((s) => s.state_code === state) || null;
  const home = statesData?.home_state_code || "";
  // No "default card" any more: pickups the map cannot place are priced on the
  // home state's card, so the page opens there and every edit is a state's edit.
  React.useEffect(() => { if (!state && home) setState(home); }, [home]); // eslint-disable-line

  const reviewed = states.filter((s) => s.reviewed);
  const provisional = states.filter((s) => !s.reviewed);

  const markReviewed = async (yes) => {
    if (!card) return;
    setBusy(true);
    try {
      await api(`/rates/states/${card.state_code}/review`, { method: "POST", body: { reviewed: yes } });
      reloadStates();
    } finally { setBusy(false); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Rate Cards</h1>
          <div className="sub">These tables ARE the fare algorithm: every website quote reads them live.</div>
        </div>
      </div>

      <div className="statebar">
        <label className="field" style={{ margin: 0 }}>Rate card for</label>
        <select className="input" style={{ width: 280 }} value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">Default rate card</option>
          {reviewed.length > 0 && (
            <optgroup label="Reviewed">
              {reviewed.map((s) => <option key={s.state_code} value={s.state_code}>{s.state} · {s.state_code}</option>)}
            </optgroup>
          )}
          {provisional.length > 0 && (
            <optgroup label={`Provisional: still on ${provisional[0].cloned_from || "cloned"} rates`}>
              {provisional.map((s) => <option key={s.state_code} value={s.state_code}>{s.state} · {s.state_code}</option>)}
            </optgroup>
          )}
        </select>
        {card && (
          <span className={`pill ${card.reviewed ? "ok" : "warn"}`}>
            {card.reviewed ? "Reviewed" : "Provisional"}
          </span>
        )}
        {card && (
          <button className="btn ghost small" disabled={busy} onClick={() => markReviewed(!card.reviewed)}>
            {card.reviewed ? "Mark provisional again" : "Mark this state reviewed"}
          </button>
        )}
        {statesData && (
          <span className="statebar__tally">
            {statesData.reviewed_count} of {states.length} states reviewed
          </span>
        )}
      </div>

      {statesData && states.length === 0 && (
        <div className="warn-note" style={{ marginBottom: 14 }}>
          This new account has no state-specific cards yet. The <b>Default rate card</b> is selected; add your first Local or Rental fare below, then configure state cards when your tariffs are ready.
        </div>
      )}

      {/* The whole point of the registry: a cloned card prices real customers at
          another state's rates, and looks identical to one somebody checked. */}
      {card && !card.reviewed && (
        <div className="warn-note" style={{ marginBottom: 14 }}>
          <b>{card.state} is quoting {card.cloned_from ? `${card.cloned_from}'s` : "cloned"} rates.</b>{" "}
          These numbers were copied so the state could go live, not agreed for it. Check the per-km rate,
          driver allowance and minimum km against what a trip there actually costs, then mark it reviewed.
        </div>
      )}
      {card && card.state_code === home && (
        <div className="cmut" style={{ marginBottom: 14 }}>
          Home card. Pickups the map cannot place (an address Google can't classify, or a coordinate outside the
          directory) are priced here too. Route overrides and fixed cities marked "all states" apply everywhere.
        </div>
      )}

      <div className="tabs">
        {["outstation", "local", "rental", "route overrides", "fixed cities"].map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {tab === "outstation" && <Outstation state={state} />}
      {tab === "local" && <LocalRental kind="local" state={state} />}
      {tab === "rental" && <LocalRental kind="rental" state={state} />}
      {tab === "route overrides" && <RouteOverrides state={state} />}
      {tab === "fixed cities" && <FixedCities state={state} />}
    </>
  );
}

/** `?state=MH`; a state is always selected once the registry has loaded. */
const scope = (state) => (state ? `?state=${encodeURIComponent(state)}` : "");

function Outstation({ state }) {
  const { loading, data, error, reload } = useAsync(() => api(`/rates/outstation${scope(state)}`), [state]);
  const [edit, setEdit] = useState(null);

  return (
    <>
      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Vehicle</th>
                <th>One way<br /><span className="th-sub">₹/km · extra · min km · DA</span></th>
                <th>Round trip<br /><span className="th-sub">₹/km · extra · km/day · DA</span></th>
                <th>GST %</th><th>Advance %</th><th>Shown for</th><th>Status</th><th></th>
              </tr>
            </thead>
            <tbody>
              {(data?.rates || []).map((r) => {
                const flag = String(r.display_on_trip_flag ?? "").trim();
                const ow = !flag || flag.split(",").map((s) => s.trim()).includes("1");
                const rt = !flag || flag.split(",").map((s) => s.trim()).includes("2");
                return (
                  <tr key={r.id}>
                    <td>{r.vehicle_type?.name}</td>
                    <td className="num">₹{r.per_km} · ₹{Number(r.one_way_extra_per_km) || r.per_km} · {r.local_base_km_per_day} km · ₹{r.local_driver_allowances}</td>
                    <td className="num">₹{Number(r.round_per_km) || r.per_km} · ₹{Number(r.round_extra_per_km) || r.per_km} · {Number(r.base_km_per_day) || 300}/day · ₹{r.driver_allowances}</td>
                    <td className="num">{r.gst}</td>
                    <td className="num">{r.advance_booking}</td>
                    <td>{[ow && "One way", rt && "Round"].filter(Boolean).join(" + ") || <span className="pill muted">hidden</span>}</td>
                    <td><span className={`pill ${r.status ? "ok" : "muted"}`}>{r.status ? "active" : "off"}</span></td>
                    <td><button className="btn ghost small" onClick={() => setEdit(r)}>Edit</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p style={{ color: "var(--ink-faint)", fontSize: 12.5, marginTop: 10 }}>
        One-way: route override wins if the city pair is priced; else max(km, min km) × one-way ₹/km + one-way DA.
        Round trip: max(km×2, km/day × days) × round ₹/km + round DA, then min km. GST on top.
        A class unchecked for a trip kind is not quoted for it.
      </p>
      {edit && (
        <OutstationEditModal
          rate={edit}
          onSave={async (v) => { await api(`/rates/outstation/${edit.id}`, { method: "PATCH", body: v }); setEdit(null); reload(); }}
          onClose={() => setEdit(null)}
        />
      )}
    </>
  );
}

/** Mirrors the legacy admin's "Edit OutStation Trip Fare" form, field for field. */
function OutstationEditModal({ rate, onSave, onClose }) {
  const flagSet = new Set(String(rate.display_on_trip_flag ?? "1,2").split(",").map((s) => s.trim()).filter(Boolean));
  const [v, setV] = useState({
    gst: rate.gst ?? "", min_bid_percentage: rate.min_bid_percentage ?? "", max_bid_percentage: rate.max_bid_percentage ?? "",
    advance_booking: rate.advance_booking ?? "",
    per_km: rate.per_km ?? "", one_way_extra_per_km: rate.one_way_extra_per_km ?? "",
    local_base_km_per_day: rate.local_base_km_per_day ?? "", local_driver_allowances: rate.local_driver_allowances ?? "",
    round_per_km: rate.round_per_km ?? "", round_extra_per_km: rate.round_extra_per_km ?? "",
    base_km_per_day: rate.base_km_per_day ?? "", driver_allowances: rate.driver_allowances ?? "",
    short_description: rate.short_description ?? "", description: rate.description ?? "",
  });
  const [oneWay, setOneWay] = useState(flagSet.size === 0 || flagSet.has("1"));
  const [roundWay, setRoundWay] = useState(flagSet.size === 0 || flagSet.has("2"));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
  const num = (k, label, hint) => (
    <div>
      <label className="field">{label}</label>
      <input className="input" type="number" step="0.01" value={v[k]} onChange={set(k)} />
      {hint && <div style={{ color: "var(--ink-faint)", fontSize: 11.5, marginTop: 2 }}>{hint}</div>}
    </div>
  );

  const submit = async () => {
    if (!oneWay && !roundWay) { setError("Pick at least one of One Way / Round Way: unchecking both hides the vehicle from every quote."); return; }
    setBusy(true); setError("");
    try {
      await onSave({ ...v, display_on_trip_flag: [oneWay && "1", roundWay && "2"].filter(Boolean).join(",") });
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal
      title={`Edit OutStation Trip Fare: ${rate.vehicle_type?.name}`}
      onClose={onClose}
      actions={
        <>
          <button className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </>
      }
    >
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="form-grid">
        {num("gst", "GST (%)")}
        {num("min_bid_percentage", "Min Bid %", "0% to 50%")}
        {num("max_bid_percentage", "Max Bid %", "0% to 100%")}
        {num("advance_booking", "Advance Booking (%)")}
      </div>
      <div style={{ display: "flex", gap: 24, margin: "12px 0 4px" }}>
        <label className="field" style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
          <input type="checkbox" checked={oneWay} onChange={(e) => setOneWay(e.target.checked)} /> One Way display on website
        </label>
        <label className="field" style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
          <input type="checkbox" checked={roundWay} onChange={(e) => setRoundWay(e.target.checked)} /> Round Way display on website
        </label>
      </div>
      <div className="section-title">One Way Trip</div>
      <div className="form-grid">
        {num("per_km", "Base Per KM")}
        {num("one_way_extra_per_km", "Extra Per KM", "shown as “Extra km fare” on the website")}
        {num("local_base_km_per_day", "Base KM / minimum billed km")}
        {num("local_driver_allowances", "Driver Allowances")}
      </div>
      <div className="section-title">Round Trip</div>
      <div className="form-grid">
        {num("round_per_km", "Base Per KM")}
        {num("round_extra_per_km", "Extra Per KM")}
        {num("base_km_per_day", "Base KM/Day", "billed floor = this × trip days")}
        {num("driver_allowances", "Driver Allowances")}
      </div>
      <div className="section-title">Descriptions</div>
      <div className="form-grid">
        <div>
          <label className="field">Short Description</label>
          <textarea className="input" rows={2} value={v.short_description} onChange={set("short_description")} />
        </div>
        <div>
          <label className="field">Description</label>
          <textarea className="input" rows={2} value={v.description} onChange={set("description")} />
        </div>
      </div>
    </Modal>
  );
}

function LocalRental({ kind, state }) {
  const { loading, data, error, reload } = useAsync(() => api(`/rates/${kind}${scope(state)}`), [kind, state]);
  const [edit, setEdit] = useState(null);
  const [adding, setAdding] = useState(false);

  return (
    <>
      {error && <div className="error-note">{error}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
        <button className="btn small" onClick={() => setAdding(true)}>+ Add {kind} fare</button>
      </div>
      {loading ? <div className="empty">Loading…</div> : (
        (data?.rates || []).map((r) => (
          <div className="card" key={r.id} style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <strong>{r.vehicle_type?.name}</strong>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span className="pill muted">GST {r.gst}%</span>
                {kind === "local" && <span className="pill muted">base fare {inr(r.base_fare)}</span>}
                <button className="btn ghost small" onClick={() => setEdit(r)}>Edit</button>
              </div>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  {kind === "local"
                    ? <tr><th>From km</th><th>To km</th><th>₹/km</th></tr>
                    : <tr><th>Hours</th><th>Km included</th><th>Package ₹</th></tr>}
                </thead>
                <tbody>
                  {(kind === "local" ? r.website_local_trip_fare_ranges : r.website_rental_trip_fare_ranges || []).map((band) => (
                    kind === "local"
                      ? <tr key={band.id}><td className="num">{band.from_km_range}</td><td className="num">{band.to_km_range}</td><td className="num">{band.per_km}</td></tr>
                      : <tr key={band.id}><td className="num">{band.hours}</td><td className="num">{band.km_included ?? "-"}</td><td className="num">{inr(band.prices)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
      {edit && kind === "local" && (
        <RateEditModal
          title={`Local: ${edit.vehicle_type?.name}`}
          fields={[["base_fare", "Base fare ₹"], ["gst", "GST %"], ["advance_booking", "Advance %"]]}
          bands={{ key: "ranges", rows: edit.website_local_trip_fare_ranges, cols: [["from_km_range", "From km"], ["to_km_range", "To km"], ["per_km", "₹/km"]] }}
          initial={edit}
          onSave={async (v, bands) => { await api(`/rates/local/${edit.id}`, { method: "PATCH", body: { ...v, ranges: bands } }); setEdit(null); reload(); }}
          onClose={() => setEdit(null)}
        />
      )}
      {edit && kind === "rental" && (
        <RateEditModal
          title={`Rental: ${edit.vehicle_type?.name}`}
          fields={[["gst", "GST %"], ["advance_booking", "Advance %"]]}
          bands={{ key: "slabs", rows: edit.website_rental_trip_fare_ranges, cols: [["hours", "Hours"], ["km_included", "Km incl."], ["prices", "Package ₹"]] }}
          initial={edit}
          onSave={async (v, bands) => { await api(`/rates/rental/${edit.id}`, { method: "PATCH", body: { ...v, slabs: bands } }); setEdit(null); reload(); }}
          onClose={() => setEdit(null)}
        />
      )}
      {adding && (
        <AddFareModal
          kind={kind}
          state={state}
          existingVehicleIds={(data?.rates || []).map((r) => r.vehicle_type_id)}
          onDone={() => { setAdding(false); reload(); }}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}

/** Create a local/rental fare for a vehicle class that has none on this card yet. */
function AddFareModal({ kind, state, existingVehicleIds, onDone, onClose }) {
  const { data: vt } = useAsync(() => api("/vehicle_types"), []);
  const vehicles = (vt?.vehicle_types || vt?.rows || []).filter((v) => !existingVehicleIds.includes(v.id));
  const isLocal = kind === "local";
  const [v, setV] = useState({ vehicle_type_id: "", base_fare: "", gst: 5, advance_booking: 20 });
  const [rows, setRows] = useState(
    isLocal ? [{ from_km_range: 0, to_km_range: 80, per_km: "" }] : [{ hours: 8, km_included: 80, prices: "" }]
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const cols = isLocal
    ? [["from_km_range", "From km"], ["to_km_range", "To km"], ["per_km", "₹/km"]]
    : [["hours", "Hours"], ["km_included", "Km incl."], ["prices", "Package ₹"]];

  const submit = async () => {
    if (!v.vehicle_type_id) { setError("Pick a vehicle class."); return; }
    setBusy(true); setError("");
    try {
      const body = { ...v, [isLocal ? "ranges" : "slabs"]: rows };
      await api(`/rates/${kind}${scope(state)}`, { method: "POST", body });
      onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal
      title={`Add ${isLocal ? "Local" : "Rental"} Fare${state ? `: ${state}` : ": Default card"}`}
      onClose={onClose}
      actions={
        <>
          <button className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Create fare"}</button>
        </>
      }
    >
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      {!vehicles.length && <div className="error-note" style={{ marginBottom: 12 }}>Every vehicle class already has a {kind} fare on this card: edit those instead.</div>}
      <div className="form-grid">
        <div>
          <label className="field">Vehicle</label>
          <select className="input" value={v.vehicle_type_id} onChange={(e) => setV((s) => ({ ...s, vehicle_type_id: e.target.value }))}>
            <option value="">Select vehicle…</option>
            {vehicles.map((veh) => <option key={veh.id} value={veh.id}>{veh.name}</option>)}
          </select>
        </div>
        {isLocal && (
          <div>
            <label className="field">Base fare ₹</label>
            <input className="input" type="number" step="0.01" value={v.base_fare} onChange={(e) => setV((s) => ({ ...s, base_fare: e.target.value }))} />
          </div>
        )}
        <div>
          <label className="field">GST %</label>
          <input className="input" type="number" step="0.01" value={v.gst} onChange={(e) => setV((s) => ({ ...s, gst: e.target.value }))} />
        </div>
        <div>
          <label className="field">Advance %</label>
          <input className="input" type="number" step="0.01" value={v.advance_booking} onChange={(e) => setV((s) => ({ ...s, advance_booking: e.target.value }))} />
        </div>
      </div>
      <div className="section-title">{isLocal ? "Km bands" : "Hour packages"}</div>
      {rows.map((row, i) => (
        <div className="form-grid" key={i} style={{ marginBottom: 8, alignItems: "end" }}>
          {cols.map(([key, label]) => (
            <div key={key}>
              <label className="field">{label}</label>
              <input className="input" type="number" step="0.01" value={row[key]} onChange={(e) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [key]: e.target.value } : r)))} />
            </div>
          ))}
          <div>
            <button className="btn ghost small" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} disabled={rows.length === 1}>Remove</button>
          </div>
        </div>
      ))}
      <button className="btn ghost small" onClick={() => setRows((rs) => [...rs, isLocal ? { from_km_range: "", to_km_range: "", per_km: "" } : { hours: "", km_included: "", prices: "" }])}>
        + Add {isLocal ? "band" : "package"}
      </button>
    </Modal>
  );
}

function RateEditModal({ title, fields, bands, initial, onSave, onClose }) {
  const [values, setValues] = useState(() => {
    const v = {};
    for (const [key] of fields) v[key] = initial[key] ?? "";
    return v;
  });
  const [bandRows, setBandRows] = useState(bands ? bands.rows.map((r) => ({ ...r })) : []);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await onSave(values, bandRows);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      actions={
        <>
          <button className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </>
      }
    >
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="form-grid">
        {fields.map(([key, label]) => (
          <div key={key}>
            <label className="field">{label}</label>
            <input className="input" type="number" step="0.01" value={values[key]}
              onChange={(e) => setValues((s) => ({ ...s, [key]: e.target.value }))} />
          </div>
        ))}
      </div>
      {bands && (
        <>
          <div className="section-title">Bands</div>
          {bandRows.filter((r) => !r._delete).map((row) => {
            const i = bandRows.indexOf(row);
            return (
              <div className="form-grid" key={row.id ?? `new-${i}`} style={{ marginBottom: 8, alignItems: "end" }}>
                {bands.cols.map(([key, label]) => (
                  <div key={key}>
                    <label className="field">{label}</label>
                    <input className="input" type="number" step="0.01" value={row[key] ?? ""}
                      onChange={(e) => setBandRows((rows) => rows.map((r, j) => (j === i ? { ...r, [key]: e.target.value } : r)))} />
                  </div>
                ))}
                <div>
                  <button className="btn ghost small" onClick={() =>
                    setBandRows((rows) => row.id
                      ? rows.map((r, j) => (j === i ? { ...r, _delete: true } : r))
                      : rows.filter((_, j) => j !== i))
                  }>Remove</button>
                </div>
              </div>
            );
          })}
          <button className="btn ghost small" onClick={() =>
            setBandRows((rows) => [...rows, Object.fromEntries(bands.cols.map(([k]) => [k, ""]))])
          }>+ Add row</button>
        </>
      )}
    </Modal>
  );
}

function RouteOverrides({ state }) {
  const { loading, data, error, reload } = useAsync(() => api(`/rates/route_overrides${scope(state)}`), [state]);
  const [edit, setEdit] = useState(null);

  const parse = (s) => { try { return JSON.parse(s); } catch { return []; } };

  return (
    <>
      <div className="toolbar">
        <button className="btn" onClick={() => setEdit({ from_city: "", to_city: "", KM: "", vehicles_details: "[]" })}>
          Add route override
        </button>
      </div>
      <p style={{ color: "var(--ink-faint)", fontSize: 12.5, marginBottom: 12 }}>
        Exact from→to pairs with hand-set prices per vehicle class. Matched in both directions on city name.
      </p>
      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>From</th><th>To</th><th>Km</th><th>Prices</th><th>Applies to</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {(data?.overrides || []).map((o) => (
                <tr key={o.id}>
                  <td>{o.from_city}</td>
                  <td>{o.to_city}</td>
                  <td className="num">{o.KM}</td>
                  <td>{parse(o.vehicles_details).map((v) => `${v.vehicle_type} ${inr(v.prices)}`).join(" · ") || "-"}</td>
                  <td>{o.shared ? <span className="pill info">all states</span> : <span className="pill muted">{o.state_code} only</span>}</td>
                  <td><span className={`pill ${o.status ? "ok" : "muted"}`}>{o.status ? "active" : "off"}</span></td>
                  <td><button className="btn ghost small" onClick={() => setEdit(o)}>Edit</button></td>
                </tr>
              ))}
              {!(data?.overrides || []).length && <tr><td colSpan="7" className="empty">No route overrides: quotes use the state card.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {edit && <OverrideModal initial={edit} state={state} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </>
  );
}

// "Add Cities" style editor (mirrors the live admin): per-vehicle Amount + Add-On %
// → computed Final Amount. Builds vehicles_details = [{vehicle_type, prices: final}].
function OverrideModal({ initial, state, onClose, onDone }) {
  const { data: typesData } = useAsync(() => api("/vehicle_types"), []);
  const [from_city, setFrom] = useState(initial.from_city || "");
  const [to_city, setTo] = useState(initial.to_city || "");
  const [KM, setKM] = useState(initial.KM || "");
  const [status, setStatus] = useState(initial.status ?? 1);
  const [rows, setRows] = useState([]); // { name, amount, addOn }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Google-verified picks. When both ends are picked, the road distance fills
  // itself in from the same service the quotes use; it stays editable.
  const [fromPick, setFromPick] = useState(null);
  const [toPick, setToPick] = useState(null);
  React.useEffect(() => {
    if (!fromPick || !toPick) return;
    let alive = true;
    const qs = (o, k) => `${k}=${encodeURIComponent(o.formatted || o.name)}&${k}_lat=${o.lat ?? ""}&${k}_lng=${o.lng ?? ""}`;
    api(`/places/distance?${qs(fromPick, "from")}&${qs(toPick, "to")}`)
      .then((r) => { if (alive && r.km) setKM(String(r.km)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [fromPick, toPick]);

  // seed rows once vehicle types load: pre-fill amounts from an existing override
  React.useEffect(() => {
    if (!typesData?.vehicle_types) return;
    let existing = [];
    try { existing = typeof initial.vehicles_details === "string" ? JSON.parse(initial.vehicles_details || "[]") : (initial.vehicles_details || []); } catch { existing = []; }
    setRows(typesData.vehicle_types.filter((t) => t.status).map((t) => {
      const hit = existing.find((e) => String(e.vehicle_type) === String(t.name));
      return { name: t.name, amount: hit ? String(hit.prices) : "", addOn: "0" };
    }));
  }, [typesData]); // eslint-disable-line

  const finalOf = (r) => {
    const base = parseFloat(r.amount) || 0;
    const pct = parseFloat(r.addOn) || 0;
    return Math.round(base * (1 + pct / 100) * 100) / 100;
  };
  const setRow = (i, k, v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  const submit = async () => {
    if (!from_city.trim() || !to_city.trim()) { setError("From and To city are required"); return; }
    if (!KM) { setError("Distance (KM) is required"); return; }
    const priced = rows.filter((r) => parseFloat(r.amount) > 0).map((r) => ({ vehicle_type: r.name, prices: String(finalOf(r)) }));
    if (!priced.length) { setError("Set an amount for at least one vehicle type"); return; }
    setBusy(true); setError("");
    const body = { from_city, to_city, KM, status, vehicles_details: JSON.stringify(priced) };
    try {
      if (initial.id) await api(`/rates/route_overrides/${initial.id}`, { method: "PATCH", body });
      else await api(`/rates/route_overrides${scope(state)}`, { method: "POST", body });
      onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal
      title={initial.id ? `Edit route: ${initial.from_city} → ${initial.to_city}` : "Add cities (route override)"}
      onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Save route"}</button>
      </>}
    >
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="form-grid">
        <div><label className="field">Pickup city</label><CityPicker value={from_city} onChange={setFrom} onPick={setFromPick} placeholder="e.g. Gandhinagar" autoFocus /></div>
        <div><label className="field">Drop city</label><CityPicker value={to_city} onChange={setTo} onPick={setToPick} placeholder="e.g. Rajkot" /></div>
        <div><label className="field">Distance (KM)</label><input className="input" type="number" value={KM} onChange={(e) => setKM(e.target.value)} placeholder="244" /><div className="cmut" style={{ fontSize: 11.5, marginTop: 4 }}>Fills in from Google once both cities are picked from the list; you can still edit it.</div></div>
        <div>
          <label className="field">Status</label>
          <select className="input" value={status} onChange={(e) => setStatus(Number(e.target.value))}>
            <option value={1}>Active</option><option value={0}>Off</option>
          </select>
        </div>
      </div>

      <div className="section-title">Per-vehicle fare</div>
      <div className="veh-rate-head">
        <span>Vehicle type</span><span>Amount ₹</span><span>Add-on %</span><span>Final ₹</span>
      </div>
      {rows.map((r, i) => (
        <div className="veh-rate-row" key={r.name}>
          <div className="veh-rate-row__name">{r.name}</div>
          <input className="input" type="number" min="0" value={r.amount} onChange={(e) => setRow(i, "amount", e.target.value)} placeholder="0" />
          <input className="input" type="number" min="0" value={r.addOn} onChange={(e) => setRow(i, "addOn", e.target.value)} />
          <div className="veh-rate-row__final">{finalOf(r) ? inr(finalOf(r)) : "-"}</div>
        </div>
      ))}
      <p style={{ color: "var(--ink-faint)", fontSize: 12, marginTop: 10 }}>
        Final = Amount × (1 + Add-on%). Leave a vehicle's amount blank to skip it. Saved prices are what the website quotes for this exact route (both directions).
      </p>
    </Modal>
  );
}

function FixedCities({ state }) {
  const { loading, data, error, reload } = useAsync(() => api(`/rates/fixed_cities${scope(state)}`), [state]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      // Created INTO the selected state, not globally: adding a city while
      // looking at Kerala must not silently change what Gujarat quotes.
      await api(`/rates/fixed_cities${scope(state)}`, { method: "POST", body: { city_name: name.trim() } });
      setName("");
      reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p style={{ color: "var(--ink-faint)", fontSize: 12.5, marginBottom: 12 }}>
        If pickup or drop city matches a fixed city: fare = km × class ₹/km + class base fare (no minimum-km floor).
      </p>
      <div className="toolbar">
        <div style={{ flex: 1, minWidth: 260 }}><CityPicker value={name} onChange={setName} placeholder="City name" /></div>
        <button className="btn" onClick={add} disabled={busy || !name.trim()}>Add city</button>
      </div>
      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>City</th><th>Applies to</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {(data?.cities || []).map((c) => (
                <tr key={c.id}>
                  <td>{c.city_name}</td>
                  <td>{c.shared ? <span className="pill info">all states</span> : <span className="pill muted">{c.state_code} only</span>}</td>
                  <td><span className={`pill ${c.status ? "ok" : "muted"}`}>{c.status ? "active" : "off"}</span></td>
                  <td>
                    <button className="btn ghost small"
                      onClick={async () => { await api(`/rates/fixed_cities/${c.id}`, { method: "PATCH", body: { status: c.status ? 0 : 1 } }); reload(); }}>
                      {c.status ? "Disable" : "Enable"}
                    </button>
                  </td>
                </tr>
              ))}
              {!(data?.cities || []).length && <tr><td colSpan="4" className="empty">No fixed-city overrides.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
