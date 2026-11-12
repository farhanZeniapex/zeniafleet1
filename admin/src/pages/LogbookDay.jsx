import React, { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";

/**
 * THE DRIVER'S DAILY LOGBOOK: public, one link per cab, no login.
 *
 * This is the printed Pulpit sheet as one day on a phone. The office used to
 * transcribe a month of these from memory at billing time; here the man who
 * drove it fills in his own row, and the odometer photo and the two signatures
 * are captured where they actually happen.
 *
 * Deliberately plain: big fields, no navigation, nothing that needs explaining
 * to someone standing next to a car.
 */
const API = import.meta.env.VITE_API_BASE || "http://localhost:5055";

async function lapi(path, body) {
  const res = await fetch(`${API}/log${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({ ok: false, message: "Network error" }));
  if (!j.ok) throw new Error(j.message || "Something went wrong");
  return j;
}

/** Downscale on the phone: a 12MP odometer shot is 4 MB of nothing useful. */
function shrink(file, max = 1100) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.72));
    };
    img.onerror = () => resolve(null);
    img.src = URL.createObjectURL(file);
  });
}

export default function LogbookDay() {
  const { token } = useParams();
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [geo, setGeo] = useState(null);
  const [f, setF] = useState({
    log_date: "", start_time: "", end_time: "", start_km: "", end_km: "",
    from_place: "", to_place: "", purpose: "", day_status: "Duty", used_by: "", remarks: "",
  });
  const [startPhoto, setStartPhoto] = useState(null);
  const [endPhoto, setEndPhoto] = useState(null);
  const [userSign, setUserSign] = useState(null);
  const [driverSign, setDriverSign] = useState(null);

  useEffect(() => {
    lapi(`/${token}`)
      .then((d) => {
        setInfo(d);
        setF((s) => ({ ...s, log_date: d.today, start_km: d.suggested_start_km ?? "", day_status: d.statuses?.[0] || "Duty" }));
      })
      .catch((e) => setErr(e.message));
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (p) => setGeo({ lat: p.coords.latitude, lng: p.coords.longitude }),
        () => {}, { timeout: 8000 }
      );
    }
  }, [token]);

  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const km = f.start_km !== "" && f.end_km !== "" ? Math.max(0, Number(f.end_km) - Number(f.start_km)) : null;
  const onDuty = f.day_status === "Duty" || (info?.statuses || []).indexOf(f.day_status) === 0;

  const save = async () => {
    setBusy(true); setErr("");
    try {
      await lapi(`/${token}/day`, {
        ...f,
        start_photo: startPhoto, end_photo: endPhoto,
        user_sign: userSign, driver_sign: driverSign,
        lat: geo?.lat, lng: geo?.lng,
      });
      setSaved(true);
      const fresh = await lapi(`/${token}`);
      setInfo(fresh);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  if (err && !info) return <div className="lg-wrap"><div className="lg-card"><div className="lg-err">{err}</div></div></div>;
  if (!info) return <div className="lg-wrap"><div className="lg-card">Loading…</div></div>;

  if (saved) {
    return (
      <div className="lg-wrap">
        <div className="lg-card lg-done">
          <div className="lg-tick">✓</div>
          <h2>Day saved</h2>
          <div className="lg-muted">{f.log_date} · {km != null ? `${km} km` : f.day_status}</div>
          <button className="lg-btn" onClick={() => { setSaved(false); setStartPhoto(null); setEndPhoto(null); setUserSign(null); setDriverSign(null); }}>
            Log another day
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="lg-wrap">
      <div className="lg-head">
        <div>
          <div className="lg-reg">{info.vehicle.registration_number}</div>
          <div className="lg-muted">{info.vehicle.model}{info.contract ? ` · ${info.contract.gemc_no}` : ""}</div>
        </div>
      </div>

      <div className="lg-card">
        <label className="lg-l">Date</label>
        <input className="lg-in" type="date" max={info.today} value={f.log_date} onChange={set("log_date")} />

        <label className="lg-l">Day</label>
        <div className="lg-chips">
          {info.statuses.map((st) => (
            <button key={st} className={`lg-chip ${f.day_status === st ? "on" : ""}`} onClick={() => setF((s) => ({ ...s, day_status: st }))}>{st}</button>
          ))}
        </div>

        {onDuty ? (
          <>
            <div className="lg-row">
              <div><label className="lg-l">Start time</label><input className="lg-in" type="time" value={f.start_time} onChange={set("start_time")} /></div>
              <div><label className="lg-l">End time</label><input className="lg-in" type="time" value={f.end_time} onChange={set("end_time")} /></div>
            </div>

            <div className="lg-row">
              <div>
                <label className="lg-l">Start KM</label>
                <input className="lg-in" inputMode="numeric" value={f.start_km} onChange={(e) => setF((s) => ({ ...s, start_km: e.target.value.replace(/\D+/g, "") }))} />
                {info.suggested_start_km != null && String(f.start_km) !== String(info.suggested_start_km) && (
                  <div className="lg-hint">last close was {info.suggested_start_km}</div>
                )}
              </div>
              <div>
                <label className="lg-l">End KM</label>
                <input className="lg-in" inputMode="numeric" value={f.end_km} onChange={(e) => setF((s) => ({ ...s, end_km: e.target.value.replace(/\D+/g, "") }))} />
              </div>
            </div>
            {km != null && <div className="lg-km">{km} km today</div>}

            <div className="lg-row">
              <div><label className="lg-l">From</label><input className="lg-in" value={f.from_place} onChange={set("from_place")} /></div>
              <div><label className="lg-l">To</label><input className="lg-in" value={f.to_place} onChange={set("to_place")} /></div>
            </div>

            <label className="lg-l">Purpose</label>
            <input className="lg-in" list="purposes" placeholder="why the trip was made" value={f.purpose} onChange={set("purpose")} />
            <datalist id="purposes">{info.purposes.map((p) => <option key={p} value={p} />)}</datalist>

            <label className="lg-l">Used by</label>
            <input className="lg-in" placeholder="officer / passenger name" value={f.used_by} onChange={set("used_by")} />

            <div className="lg-shots">
              <PhotoBox label="Start odometer" value={startPhoto} onPick={setStartPhoto} />
              <PhotoBox label="End odometer" value={endPhoto} onPick={setEndPhoto} />
            </div>
            <div className="lg-hint">Photos are optional: the sheet is accepted without them, but they settle any question about the reading.</div>

            <label className="lg-l">User's signature</label>
            <SignPad value={userSign} onChange={setUserSign} />
            <label className="lg-l">Driver's signature</label>
            <SignPad value={driverSign} onChange={setDriverSign} />
          </>
        ) : (
          <div className="lg-note">No running today: <b>{f.day_status}</b>. The day still goes on the sheet, so the month has no unexplained gap.</div>
        )}

        <label className="lg-l">Remarks</label>
        <input className="lg-in" value={f.remarks} onChange={set("remarks")} />

        {err && <div className="lg-err">{err}</div>}
        <button className="lg-btn" disabled={busy || !f.log_date} onClick={save}>{busy ? "Saving…" : "Save this day"}</button>
      </div>

      {info.recent.length > 0 && (
        <div className="lg-card">
          <div className="lg-l" style={{ marginTop: 0 }}>Recent days</div>
          {info.recent.map((r) => (
            <div key={r.id} className="lg-recent">
              <b>{r.log_date}</b>
              <span>{r.day_status || "Duty"}</span>
              <span className="lg-muted">{r.total_km ? `${r.total_km} km` : "-"}</span>
              <span className="lg-muted">{r.entered_by === "driver" ? "by you" : "office"}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PhotoBox({ label, value, onPick }) {
  const ref = useRef(null);
  return (
    <div className="lg-shot">
      <span className="lg-l">{label}</span>
      {value
        ? <img src={value} alt={label} onClick={() => ref.current?.click()} />
        : <button className="lg-shotbtn" onClick={() => ref.current?.click()}>📷 Take photo</button>}
      <input ref={ref} type="file" accept="image/*" capture="environment" style={{ display: "none" }}
        onChange={async (e) => { const file = e.target.files?.[0]; if (file) onPick(await shrink(file)); }} />
    </div>
  );
}

/** Finger signature: the same thing the paper sheet asks for, on glass. */
function SignPad({ value, onChange }) {
  const cv = useRef(null);
  const drawing = useRef(false);
  const dirty = useRef(false);

  const pos = (e) => {
    const r = cv.current.getBoundingClientRect();
    const t = e.touches?.[0] || e;
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  };
  const start = (e) => { e.preventDefault(); drawing.current = true; const c = cv.current.getContext("2d"); const p = pos(e); c.beginPath(); c.moveTo(p.x, p.y); };
  const move = (e) => {
    if (!drawing.current) return;
    e.preventDefault();
    const c = cv.current.getContext("2d");
    c.lineWidth = 2.2; c.lineCap = "round"; c.strokeStyle = "#0f172a";
    const p = pos(e); c.lineTo(p.x, p.y); c.stroke();
    dirty.current = true;
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (dirty.current) onChange(cv.current.toDataURL("image/png"));
  };
  const clear = () => {
    const c = cv.current.getContext("2d");
    c.clearRect(0, 0, cv.current.width, cv.current.height);
    dirty.current = false; onChange(null);
  };

  return (
    <div className="lg-sign">
      <canvas ref={cv} width={520} height={130}
        onMouseDown={start} onMouseMove={move} onMouseUp={end} onMouseLeave={end}
        onTouchStart={start} onTouchMove={move} onTouchEnd={end} />
      <div className="lg-signrow">
        <span className="lg-muted">{value ? "signed" : "sign above with your finger: optional"}</span>
        {value && <button className="lg-clear" onClick={clear}>clear</button>}
      </div>
    </div>
  );
}
