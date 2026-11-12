import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import "./allot.css";

/**
 * Driver and cab pickers for allotting one booking or corporate trip.
 *
 * They ask the server (GET /dispatch/drivers, /dispatch/vehicles) instead of
 * loading the master into the browser: the old pickers read the 500 newest
 * drivers, so most of a 7,000-driver master could never be chosen. Each option
 * says what it is doing on THIS trip's dates (free, or busy with which trip),
 * so a clash is visible before the allotment, not after the driver calls.
 */
const dmy = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "");
const span = (w) => (!w?.from ? "" : w.to && w.to !== w.from ? `${dmy(w.from)} to ${dmy(w.to)}` : dmy(w.from));

function useOptions(path, q, deps) {
  const [state, setState] = useState({ loading: true, data: null, error: "" });
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      setState((s) => ({ ...s, loading: true, error: "" }));
      api(`${path}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`)
        .then((data) => live && setState({ loading: false, data, error: "" }))
        .catch((e) => live && setState({ loading: false, data: null, error: e.message }));
    }, q.trim() ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [path, q, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

/** Free on the dates, or busy with what; plus anything wrong with the papers. */
export function Availability({ o, window: w }) {
  return (
    <div className="ap-chips">
      {o.conflicts.length === 0 && !o.flags.some((f) => f.tone === "bad") && (
        <span className={`ap-chip ${o.free ? "ok" : "warn"}`}>{o.free ? `Free ${span(w)}` : "No other trip"}</span>
      )}
      {o.conflicts.slice(0, 2).map((c) => (
        <span key={`${c.kind}${c.id}`} className="ap-chip bad" title={`${c.ref} on ${dmy(c.date)}${c.time ? ` at ${c.time}` : ""}`}>
          Busy {dmy(c.date)}{c.time ? ` ${c.time}` : ""}: {c.ref}
        </span>
      ))}
      {o.conflicts.length > 2 && <span className="ap-chip bad">+{o.conflicts.length - 2} more</span>}
      {o.flags.map((f) => <span key={f.text} className={`ap-chip ${f.tone}`}>{f.text}</span>)}
    </div>
  );
}

export function DriverPicker({ kind, id, value, onPick }) {
  const [q, setQ] = useState("");
  const { loading, data, error } = useOptions(`/dispatch/drivers?kind=${kind}&id=${id}`, q, []);
  const opts = data?.options || [];
  const w = data?.window;
  return (
    <div className="ap">
      <input className="input" placeholder="Search every driver: name, mobile, code, cab or city" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="ap-note">
        {q.trim()
          ? `${opts.length} driver${opts.length === 1 ? "" : "s"} matching "${q.trim()}"`
          : w?.city ? `Drivers based near ${w.city} and those who drove for you lately` : "Drivers who drove for you lately"}
        {w?.from ? ` · availability for ${span(w)}` : ""}
      </div>
      {error && <div className="error-note">{error}</div>}
      {loading && !opts.length ? <div className="ap-empty">Loading drivers…</div> : !opts.length ? (
        <div className="ap-empty">{q.trim() ? "No driver matches. Try the mobile number, or add the driver." : "No suggestion yet: search the driver master above."}</div>
      ) : (
        <div className="pickgrid ap-grid">
          {opts.map((o) => (
            <button type="button" key={o.id} className={`pickcard ap-card${String(value) === String(o.id) ? " is-on" : ""}${o.free ? "" : " ap-card--busy"}`} onClick={() => onPick(o)}>
              <div className="pickcard__n">{o.name}{o.current && <span className="ap-tag">on this trip</span>}</div>
              <div className="pickcard__m">{o.phone || "no mobile on file"}{o.code ? ` · ${o.code}` : ""}</div>
              <div className="pickcard__m">{o.city || "city not on file"}{o.local ? <em>pickup city</em> : null}</div>
              {o.cab && <div className="pickcard__v">{o.cab}</div>}
              <Availability o={o} window={w} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function VehiclePicker({ kind, id, driverId, include, value, onPick, onSync, allowNone = true }) {
  const [q, setQ] = useState("");
  const extra = `${driverId ? `&driver_id=${driverId}` : ""}${include ? `&include=${include}` : ""}`;
  const { loading, data, error } = useOptions(`/dispatch/vehicles?kind=${kind}&id=${id}${extra}`, q, []);
  const opts = data?.options || [];
  const w = data?.window;
  // a cab chosen for the dispatcher (their last cab) reports its own clashes too
  useEffect(() => {
    if (!onSync || !value) return;
    const o = opts.find((x) => String(x.id) === String(value));
    if (o) onSync(o);
  }, [data, value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="ap">
      <input className="input" placeholder="Search every cab: registration, model or city" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="ap-note">
        {q.trim() ? `${opts.length} cab${opts.length === 1 ? "" : "s"} matching "${q.trim()}"` : `${w?.vehicle_class ? `${w.vehicle_class} cabs first` : "Cabs"}${w?.city ? `, those based near ${w.city} first` : ""}`}
        {w?.from ? ` · availability for ${span(w)}` : ""}
      </div>
      {error && <div className="error-note">{error}</div>}
      {loading && !opts.length ? <div className="ap-empty">Loading cabs…</div> : (
        <div className="pickgrid ap-grid">
          {allowNone && (
            <button type="button" className={`pickcard ap-card${!value ? " is-on" : ""}`} onClick={() => onPick(null)}>
              <div className="pickcard__n">No cab yet</div>
              <div className="pickcard__m">Allot the driver now, the cab later</div>
            </button>
          )}
          {opts.map((o) => (
            <button type="button" key={o.id} className={`pickcard ap-card${String(value) === String(o.id) ? " is-on" : ""}${o.free ? "" : " ap-card--busy"}`} onClick={() => onPick(o)}>
              <div className="pickcard__n">{o.reg}{o.drivers_cab && <span className="ap-tag">driver's cab</span>}{o.current && !o.drivers_cab && <span className="ap-tag">on this trip</span>}</div>
              <div className="pickcard__m">{[o.model, o.class].filter(Boolean).join(" · ") || "model not on file"}</div>
              <div className="pickcard__m">{o.city || "city not on file"}{o.ownership ? ` · ${o.ownership === "owned" ? "own cab" : "vendor cab"}` : ""}</div>
              <Availability o={o} window={w} />
            </button>
          ))}
          {!opts.length && <div className="ap-empty">{q.trim() ? "No cab matches." : "No cab suggestion: search above."}</div>}
        </div>
      )}
    </div>
  );
}

/**
 * The clash, said before it happens (and acknowledged, not hidden): a driver
 * or cab already out on these dates can still be allotted, but only on purpose.
 */
export function ClashConfirm({ driver, vehicle, ack, onAck }) {
  const items = [];
  for (const o of [driver, vehicle]) {
    if (!o) continue;
    const name = o.name || o.reg;
    for (const c of o.conflicts || []) items.push(`${name} is already on ${c.ref} on ${dmy(c.date)}${c.time ? ` at ${c.time}` : ""}${c.route ? ` (${c.route})` : ""}.`);
    for (const f of (o.flags || []).filter((x) => x.tone === "bad")) items.push(`${name}: ${f.text}.`);
    if (o.flags?.some((f) => f.text === "On a government contract")) items.push(`${name} is deployed on a government contract.`);
  }
  if (!items.length) return null;
  return (
    <div className="ap-clash" role="alert">
      <div className="ap-clash__t">Check before allotting</div>
      <ul>{items.map((t) => <li key={t}>{t}</li>)}</ul>
      <label className="ap-clash__ack"><input type="checkbox" checked={!!ack} onChange={(e) => onAck(e.target.checked)} /> Allot anyway: I have checked this</label>
    </div>
  );
}

/** True when the picked driver / cab needs the clash acknowledged first. */
export const needsAck = (driver, vehicle) => [driver, vehicle].some((o) => o && ((o.conflicts || []).length || (o.flags || []).some((f) => f.tone === "bad" || f.text === "On a government contract")));
