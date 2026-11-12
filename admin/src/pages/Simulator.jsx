import React, { useState } from "react";
import { api, inr } from "../api.js";

const PRESETS = [
  { label: "Delhi → Agra", pickup: "Delhi, India", drop: "Agra, Uttar Pradesh, India", pickup_lat: 28.7040592, pickup_long: 77.1024902, drop_lat: 27.1766701, drop_long: 78.0080745 },
  { label: "Ahmedabad → Mumbai", pickup: "Ahmedabad, Gujarat, India", drop: "Mumbai, Maharashtra, India", pickup_lat: 23.022505, pickup_long: 72.5713621, drop_lat: 19.0759837, drop_long: 72.8776559 },
  { label: "Delhi → Jaipur", pickup: "Delhi, India", drop: "Jaipur, Rajasthan, India", pickup_lat: 28.7040592, pickup_long: 77.1024902, drop_lat: 26.9124336, drop_long: 75.7872709 },
];

export default function Simulator() {
  const [form, setForm] = useState({
    trip_type: 3, round_trip: 0, ...PRESETS[0],
    pickup_city: "", drop_city: "",
    trip_date: new Date().toISOString().slice(0, 10),
    return_date: "", package_type_in_hours: 8,
  });
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((s) => ({ ...s, [k]: v }));

  const run = async () => {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const res = await api("/fare_simulator", { method: "POST", body: form });
      setResult(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const tripType = Number(form.trip_type);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Fare Simulator</h1>
          <div className="sub">Dry-run the exact website algorithm: no enquiry row is created.</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <div className="toolbar">
          {PRESETS.map((p) => (
            <button key={p.label} className="btn ghost small" onClick={() => setForm((s) => ({ ...s, ...p }))}>{p.label}</button>
          ))}
        </div>
        <div className="form-grid">
          <div>
            <label className="field">Trip type</label>
            <select className="input" value={form.trip_type} onChange={(e) => set("trip_type", Number(e.target.value))}>
              <option value={3}>Outstation</option>
              <option value={1}>Local</option>
              <option value={2}>Rental</option>
            </select>
          </div>
          {tripType === 3 && (
            <div>
              <label className="field">Round trip</label>
              <select className="input" value={form.round_trip} onChange={(e) => set("round_trip", Number(e.target.value))}>
                <option value={0}>One way</option>
                <option value={1}>Round trip</option>
              </select>
            </div>
          )}
          {tripType === 2 ? (
            <div>
              <label className="field">Package hours</label>
              <select className="input" value={form.package_type_in_hours} onChange={(e) => set("package_type_in_hours", Number(e.target.value))}>
                <option value={4}>4h</option><option value={8}>8h</option><option value={12}>12h</option>
              </select>
            </div>
          ) : (
            <>
              <div><label className="field">Pickup</label><input className="input" value={form.pickup} onChange={(e) => set("pickup", e.target.value)} /></div>
              <div><label className="field">Drop</label><input className="input" value={form.drop} onChange={(e) => set("drop", e.target.value)} /></div>
              <div><label className="field">Pickup city (override tier)</label><input className="input" value={form.pickup_city} onChange={(e) => set("pickup_city", e.target.value)} placeholder="blank = default card" /></div>
              <div><label className="field">Drop city (override tier)</label><input className="input" value={form.drop_city} onChange={(e) => set("drop_city", e.target.value)} placeholder="blank = default card" /></div>
            </>
          )}
          {tripType === 3 && Number(form.round_trip) === 1 && (
            <>
              <div><label className="field">Trip date</label><input className="input" type="date" value={form.trip_date} onChange={(e) => set("trip_date", e.target.value)} /></div>
              <div><label className="field">Return date</label><input className="input" type="date" value={form.return_date} onChange={(e) => set("return_date", e.target.value)} /></div>
            </>
          )}
        </div>
        <div style={{ marginTop: 16 }}>
          <button className="btn" onClick={run} disabled={busy}>{busy ? "Calculating…" : "Calculate fare"}</button>
        </div>
      </div>

      {error && <div className="error-note" style={{ marginBottom: 14 }}>{error}</div>}
      {result && (
        <>
          <div className="section-title">
            Quote: {result.distance} km · priced by <span className="pill accent">{result.fare_source}</span>
          </div>
          <div className="quote-cards">
            {result.quote.map((c) => (
              <div className="quote-card" key={c.vehicle_id}>
                <div className="veh">{c.name}</div>
                <div className="amt">{inr(c.total)}</div>
                <div className="meta">
                  Subtotal {inr(c.subtotal)} · GST {inr(c.gst)} ({c.gst_percentage}%)<br />
                  {c.fare_per_km ? `₹${c.fare_per_km}/km` : ""}
                  {c.driver_allowance ? ` · DA ${inr(c.driver_allowance)}` : ""}
                  {c.package_hours ? ` · ${c.package_hours}h package` : ""}<br />
                  Advance {c.advance_booking}% = {inr(c.total * (Number(c.advance_booking) || 0) / 100)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
