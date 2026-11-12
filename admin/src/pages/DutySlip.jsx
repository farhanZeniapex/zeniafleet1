import React, { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";

// public duty-slip API (NO admin token: this is the driver/guest phone link)
async function dapi(path, body) {
  const res = await fetch(`/duty${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.ok === false) throw new Error(j.message || "Request failed");
  return j;
}

const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

// get GPS (best-effort: preview sandboxes may block it)
function getGeo() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { timeout: 4000, maximumAge: 60000 }
    );
  });
}

/**
 * THE FRAME.
 *
 * 3:2, the same shape as the rectangle the duty slip prints the photograph in.
 * The driver frames the odometer inside it, the capture is cropped to it, and
 * the PDF box is that crop: so what they aimed at is what the client sees,
 * and a row of odometer shots is a row of identical tiles instead of whatever
 * shape each phone happened to be held in.
 */
const FRAME_RATIO = 3 / 2;

/** Centre-crop a drawn image to the frame's aspect. */
function frameCrop(img) {
  const srcRatio = img.width / img.height;
  let sw = img.width, sh = img.height, sx = 0, sy = 0;
  if (srcRatio > FRAME_RATIO) { sw = img.height * FRAME_RATIO; sx = (img.width - sw) / 2; }
  else { sh = img.width / FRAME_RATIO; sy = (img.height - sh) / 2; }
  return { sx, sy, sw, sh };
}

// downscale a captured photo + stamp GPS + date/time onto it (live-photo proof)
function stampPhoto(file, geo, { crop = true } = {}) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const box = crop ? frameCrop(img) : { sx: 0, sy: 0, sw: img.width, sh: img.height };
        const W = Math.min(900, box.sw);
        const H = Math.round((W / box.sw) * box.sh);
        const c = document.createElement("canvas");
        c.width = W; c.height = H;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, box.sx, box.sy, box.sw, box.sh, 0, 0, W, H);
        const now = new Date();
        const stamp = now.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
        const geoTxt = geo ? `📍 ${geo.lat.toFixed(5)}, ${geo.lng.toFixed(5)}` : "📍 GPS unavailable";
        const barH = 46;
        ctx.fillStyle = "rgba(12,16,40,0.72)";
        ctx.fillRect(0, H - barH, W, barH);
        ctx.fillStyle = "#fff";
        ctx.font = "600 14px system-ui, sans-serif";
        ctx.fillText(geoTxt, 10, H - barH + 18);
        ctx.fillText(`🕐 ${stamp}`, 10, H - barH + 37);
        resolve(c.toDataURL("image/jpeg", 0.7));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function DutySlip() {
  const { code } = useParams();
  const [data, setData] = useState(null);
  const [geo, setGeo] = useState(null);
  const [geoState, setGeoState] = useState("asking"); // asking | on | off
  const [err, setErr] = useState("");
  const [flow, setFlow] = useState(null); // local override: "handoff" (driver chose to finish from the Add-day nudge)
  const geoRef = useRef(null);
  const [declined, setDeclined] = useState(null);

  // QA-2026-11: the public GET masks phone numbers; POST /open returns the
  // full numbers (for the call buttons) while the duty is live
  const load = async () => {
    try {
      const j = await dapi(`/${code}/open`, geoRef.current ? { lat: geoRef.current.lat, lng: geoRef.current.lng } : {});
      setData(j);
      setFlow(null); // server step is fresh: clear any local override
      return j;
    } catch (e) { setErr(e.message); }
  };

  // ask for location, record the result, and remember whether it was allowed
  const askLocation = async (record) => {
    const g = await getGeo();
    geoRef.current = g;
    setGeo(g);
    setGeoState(g ? "on" : "off");
    if (record && g) await dapi(`/${code}/open`, { lat: g.lat, lng: g.lng }).catch(() => {});
    return g;
  };

  // on open: capture GPS + record the open event (location/time)
  useEffect(() => {
    (async () => {
      await askLocation(true);
      await load();
    })();
  }, [code]); // eslint-disable-line

  if (declined) return <Screen><div className="ds-card"><div className="ds-step">Duty handed back</div><div className="ds-muted">{declined}</div></div></Screen>;
  if (err) return <Screen><div className="ds-note bad">{err}</div></Screen>;
  if (!data) return <Screen><div className="ds-loading">Loading duty slip…</div></Screen>;

  const t = data.trip;
  const step = data.step;

  return (
    <Screen code={t.trip_code} brand={t.brand}>
      <GeoBanner state={geoState} geo={geo} onEnable={() => { setGeoState("asking"); askLocation(true); }} />
      {flow === "handoff"
        ? <Handoff t={t} geo={geo} reload={load} />
        : step === "submitted"
          ? <Submitted t={t} />
          : step === "day_done"
            ? <AddDay t={t} reload={load} onFinish={() => setFlow("handoff")} />
            : step === "handoff"
              ? <Handoff t={t} geo={geo} reload={load} />
              : (step === "end" || step === "running")
                ? <EndDuty t={t} geo={geo} reload={load} />
                : <StartDuty t={t} geo={geo} reload={load} onDeclined={setDeclined} />}
    </Screen>
  );
}

// live location permission strip: the slip needs GPS to stamp the odometer proof
function GeoBanner({ state, geo, onEnable }) {
  if (state === "on") {
    return (
      <div className="ds-geo on">
        <span>📍 Location on</span>
        <span className="ds-geo__co">{geo ? `${geo.lat.toFixed(4)}, ${geo.lng.toFixed(4)}` : ""}</span>
      </div>
    );
  }
  if (state === "asking") return <div className="ds-geo ask">📍 Requesting your location…</div>;
  return (
    <div className="ds-geo off">
      <span>📍 Location is off: needed to stamp your odometer photos</span>
      <button onClick={onEnable}>Allow location</button>
    </div>
  );
}

/** "<company> office" for the slip's own company (its short name, else its name), from the slip API's brand. */
const officeOf = (t) => {
  const n = t?.brand?.short_name || t?.brand?.name || "";
  return n ? `${n} office` : "office";
};

function Screen({ code, brand, children }) {
  const slug = (brand?.slug || "").toLowerCase();
  // The company's uploaded logo (a data URI from the slip API) wins; without one
  // the page keeps the static /brand/<slug>.png it has always used.
  const logo = brand?.logo || (slug ? `/brand/${slug}.png` : "");
  const [imgOk, setImgOk] = useState(true);
  // Screen mounts first during loading (no brand); re-enable the image once the
  // logo actually arrives, so a null-brand first render doesn't stick the fallback.
  useEffect(() => { setImgOk(true); }, [logo]);
  return (
    <div className="ds-wrap">
      <div className="ds-topbar">
        <div className="ds-brand">
          {logo && imgOk
            ? <img className="ds-brandimg" src={logo} alt={brand?.name || ""} onError={() => setImgOk(false)} />
            : <span className="ds-logo">{(brand?.name || "Z").trim()[0].toUpperCase()}</span>}
          <span className="ds-brandtxt">Digital Duty Slip {code && <span className="ds-code">· {code}</span>}</span>
        </div>
        <span className="ds-offline">Simulate offline</span>
      </div>
      <div className="ds-body">{children}</div>
    </div>
  );
}

function TripHead({ t, hi }) {
  const veh = t.vehicle_label || "";
  const vehModel = veh.split(" · ").slice(1).join(" · ");
  return (
    <div className="ds-hero">
      {hi && <div className="ds-hero__hi">Hi {t.driver_name} 👋</div>}
      <div className="ds-hero__sub">Your trip is confirmed: start when you reach the guest.</div>
      <div className="ds-recap">
        {/* Guest: with a one-tap call button; client shown by reference, never company name */}
        <div className="ds-guest">
          <div>
            <div className="ds-muted" style={{ fontSize: 10 }}>GUEST</div>
            <b>{t.guest_name}</b>
            <div className="ds-muted">{t.guest_phone}{t.client_ref ? ` · Client ${t.client_ref}` : ""}{t.client_no ? ` · ${t.client_no}` : ""}</div>
          </div>
          {t.guest_phone && (
            <a className="ds-call" href={`tel:${String(t.guest_phone).replace(/\s/g, "")}`} aria-label="Call guest">
              <span className="ds-call__ic">📞</span>Call
            </a>
          )}
        </div>
        <div className="ds-recap__grid">
          <Cell k="Pickup" v={t.pickup_address} full />
          <Cell k="Drop" v={t.drop_address} full />
          <Cell k="Reporting" v={t.reporting_at || `${t.trip_date || ""} ${t.trip_time || ""}`} />
          <Cell k="Duty type" v={(t.service_type || "").toUpperCase()} />
        </div>
        <div className="ds-veh">
          <div className="ds-muted" style={{ fontSize: 10 }}>VEHICLE NUMBER</div>
          <b className="ds-vehno">{veh.split(" · ")[0]}</b>
          <div className="ds-muted">{vehModel}{vehModel && t.vehicle_class ? " · " : ""}{t.vehicle_class}</div>
        </div>
      </div>
    </div>
  );
}
const Row = ({ k, v }) => <div className="ds-row"><div className="ds-muted" style={{ fontSize: 10 }}>{k.toUpperCase()}</div><div>{v}</div></div>;
const Cell = ({ k, v, full }) => <div className={full ? "ds-cell--full" : ""}><div className="ds-muted" style={{ fontSize: 10 }}>{k.toUpperCase()}</div><b>{v}</b></div>;

/**
 * A VIEWFINDER WITH THE FRAME DRAWN ON IT.
 *
 * The phone's own camera app cannot be drawn on, so the file-input route can
 * only crop after the fact and hope the reading was somewhere near the middle.
 * Opening the camera INSIDE the page lets the driver see the same rectangle the
 * duty slip will print, and line the odometer up inside it before shooting.
 *
 * Falls back to the plain camera roll whenever getUserMedia is unavailable or
 * refused: an older phone or a denied permission must never leave a driver
 * unable to record a reading.
 */
function FramedCamera({ hint, onShot, onCancel }) {
  const videoRef = useRef();
  const [err, setErr] = useState("");

  useEffect(() => {
    let stream;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } },
          audio: false,
        });
        if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
      } catch (e) {
        setErr(e.name === "NotAllowedError" ? "Camera permission was declined." : "Camera unavailable on this device.");
      }
    })();
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, []);

  const shoot = () => {
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    // crop the video to the guide's aspect, centred: the guide is centred too,
    // so the pixels inside the rectangle are exactly the pixels kept
    const box = frameCrop({ width: v.videoWidth, height: v.videoHeight });
    const W = Math.min(900, box.sw), H = Math.round((W / box.sw) * box.sh);
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    c.getContext("2d").drawImage(v, box.sx, box.sy, box.sw, box.sh, 0, 0, W, H);
    onShot(c.toDataURL("image/jpeg", 0.85));
  };

  return (
    <div className="ds-cam">
      <video ref={videoRef} playsInline muted className="ds-cam__video" />
      <div className="ds-cam__scrim">
        <div className="ds-cam__frame">
          <i className="tl" /><i className="tr" /><i className="bl" /><i className="br" />
        </div>
        <div className="ds-cam__hint">{err || hint}</div>
      </div>
      <div className="ds-cam__bar">
        <button className="ds-cam__cancel" onClick={onCancel}>Cancel</button>
        {!err && <button className="ds-cam__shutter" onClick={shoot} aria-label="Take photo" />}
        <span className="ds-cam__spacer" />
      </div>
    </div>
  );
}

function OdoCapture({ label, value, onChange, photo, onPhoto, geo }) {
  const [busy, setBusy] = useState(false);
  const [cam, setCam] = useState(false);
  const [meta, setMeta] = useState(null); // {at, lat, lng} captured alongside the shot

  // LIVE VIEWFINDER ONLY. The camera-roll fallback let a driver submit
  // yesterday's odometer picture with today's stamp burnt onto it: the exact
  // fraud the stamp exists to prevent. If the camera cannot open, the fix is
  // granting camera permission, not opening the gallery.
  const finish = async (dataUrl) => {
    const fresh = (await getGeo()) || geo;
    const blob = await (await fetch(dataUrl)).blob();
    const url = await stampPhoto(blob, fresh, { crop: false });   // already framed
    setMeta({ at: new Date(), lat: fresh?.lat, lng: fresh?.lng });
    onPhoto(url);
  };

  const retake = () => { onPhoto(null); setMeta(null); setCam(true); };

  return (
    <>
      <label className="ds-label">{label}</label>
      <input className="ds-input" inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ""))} placeholder="e.g. 67867" />

      {cam && (
        <FramedCamera
          hint="Line the odometer up inside the box: this is exactly what prints on the duty slip"
          onCancel={() => setCam(false)}
          onShot={async (url) => { setCam(false); setBusy(true); await finish(url); setBusy(false); }}
        />
      )}

      {photo ? (
        <div className="ds-photo">
          <div className="ds-photo__frame"><img src={photo} alt="odometer" /></div>
          <div className="ds-photo__meta">
            <div className="ds-photo__ok">✓ Live photo · stamped on the image</div>
            <div className="ds-photo__line">🕐 {meta?.at ? meta.at.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-"}</div>
            <div className="ds-photo__line">{(meta?.lat != null) ? `📍 ${meta.lat.toFixed(5)}, ${meta.lng.toFixed(5)}` : "📍 location unavailable: enable it above"}</div>
            <button className="ds-photo__retake" onClick={retake}>Retake photo</button>
          </div>
        </div>
      ) : (
        <>
          <button className="ds-photobtn" onClick={() => setCam(true)} disabled={busy}>
            {busy ? "Processing…" : "📷 Capture odometer photo (live · GPS + time)"}
          </button>
          <div className="cb-ref" style={{ textAlign: "center", marginTop: 6 }}>
            Live camera only: gallery photos are not accepted
          </div>
        </>
      )}
    </>
  );
}

/**
 * A receipt photograph beside the amount it justifies.
 *
 * Same stamping as the odometer shots, GPS and time burnt into the image, so
 * a toll claimed at 2am on the expressway can be shown to have been paid there
 * and then.
 */
function ReceiptShot({ label, value, onPick, geo }) {
  const ref = useRef();
  const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setBusy(true);
    const fresh = (await getGeo()) || geo;
    onPick(await stampPhoto(f, fresh));
    setBusy(false);
  };
  return (
    <div className="ds-receipt">
      <input ref={ref} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={pick} />
      {value
        ? <div className="ds-receipt__has"><img src={value} alt={label} onClick={() => ref.current?.click()} /><span>✓ {label} attached: tap to retake</span></div>
        : <button className="ds-receipt__btn" onClick={() => ref.current?.click()} disabled={busy}>{busy ? "Processing…" : `📷 Photograph the ${label.toLowerCase()} (optional)`}</button>}
    </div>
  );
}

function StartDuty({ t, geo, reload, onDeclined }) {
  const [km, setKm] = useState("");
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  // QA-2026-11 (P2-15): the driver can hand the duty back before starting it
  const decline = async () => {
    setBusy(true); setErr("");
    try { const j = await dapi(`/${t.slip_code}/decline`, { reason }); onDeclined?.(j.message || "The office has been told."); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  // a day added by mistake can be removed before it starts
  const removeDay = async () => {
    setBusy(true); setErr("");
    try { await dapi(`/${t.slip_code}/day/remove`, {}); await reload(); setBusy(false); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    if (!km) return setErr("Enter the start odometer reading");
    if (!photo) return setErr("Capture the odometer photo");
    setBusy(true); setErr("");
    try { await dapi(`/${t.slip_code}/start`, { start_km: Number(km), photo, lat: geo?.lat, lng: geo?.lng }); await reload(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  const day = curDayNo(t);
  const multi = day > 1 || (t.days_expected || 1) > 1;
  return (
    <>
      <TripHead t={t} hi />
      <LegStrip t={t} />
      <div className="ds-card">
        <div className="ds-step">{multi ? `Day ${day} · Start` : "Step 1 · Start duty"}</div>
        <div className="ds-muted" style={{ marginBottom: 10 }}>
          {day > 1
            ? `Starting day ${day} of this duty. Enter this morning's odometer and capture a live photo, then tap Start.`
            : `Enter your odometer reading and capture a live photo, then tap Start. This starts the trip in the ${officeOf(t)} instantly.`}
        </div>
        <OdoCapture label={`Day ${day} start odometer (km)`} value={km} onChange={setKm} photo={photo} onPhoto={setPhoto} geo={geo} />
        {err && <div className="ds-note bad">{err}</div>}
        <button className="ds-btn amber" onClick={go} disabled={busy}>{busy ? "Starting…" : (day > 1 ? `▶ Start day ${day}` : "▶ Start duty & begin trip")}</button>
        {day > 1 && (
          <button className="ds-btn ghost" onClick={removeDay} disabled={busy} style={{ marginTop: 8 }}>Remove day {day} (added by mistake)</button>
        )}
        {t.can_decline && day === 1 && !declining && (
          <button className="ds-btn ghost" onClick={() => setDeclining(true)} disabled={busy} style={{ marginTop: 8 }}>I cannot do this duty</button>
        )}
        {declining && (
          <div style={{ marginTop: 10 }}>
            <div className="ds-muted" style={{ marginBottom: 6 }}>The {officeOf(t)} will be told at once and will assign another driver. This link will stop working.</div>
            <input className="ds-input" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
            <button className="ds-btn" onClick={decline} disabled={busy} style={{ marginTop: 8 }}>{busy ? "Sending…" : "Decline this duty"}</button>
            <button className="ds-btn ghost" onClick={() => setDeclining(false)} disabled={busy} style={{ marginTop: 8 }}>Keep the duty</button>
          </div>
        )}
      </div>
    </>
  );
}

// current day number = the newest leg's day, else day 1
function curDayNo(t) {
  const legs = t.legs || [];
  return legs.length ? legs[legs.length - 1].day_no : 1;
}
function curLeg(t) {
  const legs = t.legs || [];
  return legs.length ? legs[legs.length - 1] : null;
}

// a compact record of the days already captured on this slip
function LegStrip({ t }) {
  const legs = (t.legs || []).filter((l) => l.start_km != null);
  if (legs.length < 1) return null;
  return (
    <div className="ds-card" style={{ padding: "10px 12px" }}>
      <div className="ds-muted" style={{ fontSize: 10, letterSpacing: ".08em", marginBottom: 6 }}>DAYS ON THIS SLIP</div>
      <div style={{ display: "grid", gap: 6 }}>
        {legs.map((l) => (
          <div key={l.day_no} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
            <span style={{ fontWeight: 700, minWidth: 46 }}>Day {l.day_no}</span>
            <span className="ds-muted" style={{ fontVariantNumeric: "tabular-nums" }}>
              {l.start_km != null ? l.start_km.toLocaleString("en-IN") : "-"} → {l.end_km != null ? l.end_km.toLocaleString("en-IN") : "…"}
            </span>
            <span style={{ marginLeft: "auto", fontWeight: 600 }}>{l.distance_km != null ? `${l.distance_km} km` : (l.status === "running" ? "running" : "open")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// Day closed, booked days remain: let the driver open the next day on THIS slip,
// or finish and hand off.
function AddDay({ t, reload, onFinish }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const day = curDayNo(t);
  const nextDate = (() => {
    const l = curLeg(t);
    if (!l?.leg_date) return null;
    const d = new Date(`${String(l.leg_date).slice(0, 10)}T00:00:00`);
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  })();
  const addDay = async () => {
    setBusy(true); setErr("");
    try { await dapi(`/${t.slip_code}/day`, { leg_date: nextDate }); await reload(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <>
      <LegStrip t={t} />
      <div className="ds-card">
        <div className="ds-step">Day {day} closed</div>
        <div className="ds-muted" style={{ marginBottom: 12 }}>
          This is a multi-day duty. Add the next day to keep capturing on this same slip, or finish and hand the slip to the guest.
          {" "}A day beyond the booked dates is sent to the {officeOf(t)} for approval.
        </div>
        {err && <div className="ds-note bad">{err}</div>}
        <button className="ds-btn amber" onClick={addDay} disabled={busy}>{busy ? "Opening…" : `＋ Add day ${day + 1}`}</button>
        <button className="ds-btn ghost" onClick={onFinish} disabled={busy} style={{ marginTop: 8 }}>Finish &amp; hand off</button>
      </div>
    </>
  );
}

function EndDuty({ t, geo, reload }) {
  const [km, setKm] = useState("");
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const leg = curLeg(t);
  const day = curDayNo(t);
  const multi = day > 1 || (t.days_expected || 1) > 1;
  const legStart = leg?.start_km ?? t.start_km;          // this day's opening odometer
  const legStartedAt = leg?.started_at ?? t.started_at;
  const dist = km && legStart != null ? Math.max(0, Number(km) - legStart) : null;
  const go = async () => {
    if (!km) return setErr("Enter the end odometer reading");
    if (!photo) return setErr("Capture the odometer photo");
    setBusy(true); setErr("");
    try { await dapi(`/${t.slip_code}/end`, { end_km: Number(km), photo, lat: geo?.lat, lng: geo?.lng }); await reload(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <>
      <div className="ds-running">🕐 {multi ? `Day ${day} running` : "Trip running"} · started {legStartedAt ? new Date(legStartedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ""} · Start {legStart} km</div>
      {multi && <LegStrip t={t} />}
      <div className="ds-card">
        <div className="ds-step">{multi ? `Day ${day} · End` : "Step 2 · End duty"}</div>
        <div className="ds-muted" style={{ marginBottom: 10 }}>Reached the drop{multi ? " for today" : ""}? Enter the closing odometer, capture a photo, and tap End.</div>
        <OdoCapture label={`Day ${day} end odometer (km)`} value={km} onChange={setKm} photo={photo} onPhoto={setPhoto} geo={geo} />
        {dist != null && <div className="ds-dist">Distance {multi ? `day ${day}` : "this trip"} <b>{dist} km</b></div>}
        {err && <div className="ds-note bad">{err}</div>}
        <button className="ds-btn indigo" onClick={go} disabled={busy}>{busy ? "Ending…" : (multi ? `■ End day ${day}` : "■ End duty")}</button>
      </div>
    </>
  );
}

const RATINGS = [["Very Poor", "😞"], ["Poor", "😐"], ["Good", "🙂"], ["Very Good", "😃"], ["Excellent", "🤩"]];

function Handoff({ t, geo, reload }) {
  const [phase, setPhase] = useState("charges"); // charges → guest
  const [parking, setParking] = useState(t.parking || "");
  const [toll, setToll] = useState(t.toll || "");
  const [other, setOther] = useState(t.other_charges || "");
  // The receipt only exists while the driver is standing there. A figure typed
  // into a phone is a claim; the photograph beside it is what accounts can put
  // in front of a client who queries the bill.
  const [shots, setShots] = useState({ toll: null, parking: null, other: null });
  const total = (Number(parking) || 0) + (Number(toll) || 0) + (Number(other) || 0);
  const [busy, setBusy] = useState(false);
  const saveCharges = async () => {
    setBusy(true);
    try {
      await dapi(`/${t.slip_code}/charges`, {
        parking: Number(parking) || 0, toll: Number(toll) || 0, other_charges: Number(other) || 0,
        toll_photo: shots.toll, parking_photo: shots.parking, other_photo: shots.other,
        lat: geo?.lat, lng: geo?.lng,
      });
      setPhase("guest");
    } finally { setBusy(false); }
  };
  if (phase === "guest") return <GuestSign t={{ ...t, parking, toll, other_charges: other }} total={total} reload={reload} />;
  return (
    <>
      <div className="ds-kmbar">
        <div><span>Start</span><b>{t.start_km}</b></div>
        <div><span>End</span><b>{t.end_km}</b></div>
        <div className="on"><span>Total</span><b>{t.distance_km} km</b></div>
      </div>
      <div className="ds-card">
        <div className="ds-step">Step 3 · Trip charges (if any)</div>
        {[["Parking", parking, setParking, "parking"], ["Toll tax", toll, setToll, "toll"], ["Others", other, setOther, "other"]].map(([lbl, val, set, key]) => (
          <div key={lbl}>
            <div className="ds-charge"><span>{lbl}</span><input className="ds-input sm" inputMode="numeric" value={val} onChange={(e) => set(e.target.value.replace(/[^0-9]/g, ""))} placeholder="0" /></div>
            {/* the receipt only exists while he is standing there */}
            {Number(val) > 0 && (
              <ReceiptShot label={`${lbl} receipt`} value={shots[key]} geo={geo}
                onPick={(url) => setShots((s) => ({ ...s, [key]: url }))} />
            )}
          </div>
        ))}
        <div className="ds-charge total"><span>Total charges</span><b>{inr(total)}</b></div>
      </div>
      <div className="ds-sop">
        <b>☑ Guest hand-off: SOP</b>
        <ol><li>Confirm the closing KM aloud with the guest.</li><li>Tap <b>Hand phone to guest</b> below.</li><li>Give your unlocked phone to the guest.</li><li>Guest verifies KM, rates the ride, and signs / OTPs.</li><li>Guest taps <b>Submit</b>: the signed slip reaches the office instantly.</li></ol>
      </div>
      <button className="ds-btn indigo" onClick={saveCharges} disabled={busy}>📲 Hand phone to guest</button>
    </>
  );
}

function GuestSign({ t, total, reload }) {
  const [rating, setRating] = useState(5);
  const [feedback, setFeedback] = useState("");
  const [method, setMethod] = useState("sign");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(null);
  const [sig, setSig] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const canvasRef = useRef();

  // signature pad
  useEffect(() => {
    if (method !== "sign") return;
    const cv = canvasRef.current; if (!cv) return;
    const ctx = cv.getContext("2d"); ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.strokeStyle = "#1a1f4a";
    let drawing = false, last = null;
    const pos = (e) => { const r = cv.getBoundingClientRect(); const p = e.touches ? e.touches[0] : e; return { x: p.clientX - r.left, y: p.clientY - r.top }; };
    const start = (e) => { drawing = true; last = pos(e); e.preventDefault(); };
    const move = (e) => { if (!drawing) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; setSig(cv.toDataURL("image/png")); e.preventDefault(); };
    const end = () => { drawing = false; };
    cv.addEventListener("mousedown", start); cv.addEventListener("mousemove", move); window.addEventListener("mouseup", end);
    cv.addEventListener("touchstart", start); cv.addEventListener("touchmove", move); cv.addEventListener("touchend", end);
    return () => { cv.removeEventListener("mousedown", start); cv.removeEventListener("mousemove", move); window.removeEventListener("mouseup", end); cv.removeEventListener("touchstart", start); cv.removeEventListener("touchmove", move); cv.removeEventListener("touchend", end); };
  }, [method]);

  const clearSig = () => { const cv = canvasRef.current; cv.getContext("2d").clearRect(0, 0, cv.width, cv.height); setSig(null); };
  const sendOtp = async () => { const r = await dapi(`/${t.slip_code}/otp/send`); setOtpSent(r.demo_otp); };
  const submit = async () => {
    setBusy(true); setErr("");
    try {
      await dapi(`/${t.slip_code}/submit`, { auth_method: method, rating, feedback, otp: method === "otp" ? otp : undefined, signature: method === "sign" ? sig : undefined });
      await reload();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  const canSubmit = method === "otp" ? String(otp) === String(otpSent) : !!sig;

  return (
    <>
      <div className="ds-welcome">Welcome, {t.guest_name} 🙏<div className="ds-muted2">Please confirm your ride and sign below.</div></div>
      <div className="ds-card">
        <div className="ds-kmbar embed">
          <div><span>Start KM</span><b>{t.start_km}</b></div>
          <div><span>End KM</span><b>{t.end_km}</b></div>
          <div className="on"><span>Total</span><b>{t.distance_km} km</b></div>
        </div>
        {[["Toll tax", t.toll], ["Parking", t.parking], ["Others", t.other_charges]].filter(([, v]) => Number(v) > 0).map(([lbl, v]) => (
          <div key={lbl} className="ds-chargeline"><span>{lbl}</span><b>{inr(Number(v))}</b></div>
        ))}
        <div className="ds-chargeline" style={{ fontWeight: 800 }}>Extra charges total <b>{inr(total)}</b></div>
      </div>
      <div className="ds-card">
        <div className="ds-step sm">Rate your driver &amp; ride</div>
        <div className="ds-ratings">
          {RATINGS.map(([lbl, emo], i) => (
            <button key={lbl} className={`ds-rate ${rating === i + 1 ? "on" : ""}`} onClick={() => setRating(i + 1)}><span>{emo}</span>{lbl}</button>
          ))}
        </div>
        <input className="ds-input" value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Add a note (optional)" />
      </div>
      <div className="ds-card">
        <div className="ds-step sm">Authorise this duty slip</div>
        <div className="ds-authtabs">
          <button className={method === "sign" ? "on" : ""} onClick={() => setMethod("sign")}>✍️ Sign on screen</button>
          <button className={method === "otp" ? "on" : ""} onClick={() => { setMethod("otp"); if (!otpSent) sendOtp(); }}>🔒 OTP to mobile</button>
        </div>
        {method === "sign" ? (
          <>
            <div className="ds-sigrow"><span>Sign with your finger</span><button className="ds-clear" onClick={clearSig}>Clear</button></div>
            <canvas ref={canvasRef} width={320} height={150} className="ds-sigpad" />
          </>
        ) : (
          <div className="ds-otp">
            <div className="ds-muted">A 4-digit code was sent by SMS to <b>{t.guest_phone}</b>. Enter it below.</div>
            <input className="ds-input otp" inputMode="numeric" maxLength={4} value={otp} onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ""))} placeholder="• • • •" />
            <div className="ds-muted">Demo code: <b>{otpSent}</b> {canSubmit && <span className="ds-ok">✓ verified</span>}</div>
          </div>
        )}
      </div>
      {err && <div className="ds-note bad">{err}</div>}
      <button className="ds-btn green" onClick={submit} disabled={busy || !canSubmit}>{busy ? "Submitting…" : "✔ Submit & confirm"}</button>
    </>
  );
}

function Submitted({ t }) {
  return (
    <div className="ds-done">
      <div className="ds-done__tick">✓</div>
      <h2>Duty slip submitted</h2>
      <div className="ds-muted">Signed by {t.slip_signed_by} · {t.slip_submitted_at ? new Date(t.slip_submitted_at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</div>
      <div className="ds-card" style={{ marginTop: 16 }}>
        <div className="ds-sumrow"><span>Distance</span><b>{t.distance_km} km</b></div>
        {[["Toll tax", t.toll], ["Parking", t.parking], ["Others", t.other_charges]].filter(([, v]) => Number(v) > 0).map(([lbl, v]) => (
          <div key={lbl} className="ds-sumrow"><span>{lbl}</span><b>{inr(Number(v))}</b></div>
        ))}
        <div className="ds-sumrow"><span>Extra charges total</span><b>{inr((t.parking || 0) + (t.toll || 0) + (t.other_charges || 0))}</b></div>
        <div className="ds-sumrow"><span>Service rating</span><b className="ds-star">★ {RATINGS[(t.guest_rating || 1) - 1]?.[0]}</b></div>
      </div>
      <div className="ds-note ok">✓ Synced to {t?.brand?.short_name || t?.brand?.name ? officeOf(t) : "the office"} · trip ready to close</div>
    </div>
  );
}
