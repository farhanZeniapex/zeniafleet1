import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { portal, inr, dt, hhmm, bucketBadge } from "../api.js";

const TYPE_ICO = { Local: "🏙️", Rental: "⏱️", Outstation: "🛣️", Trip: "🚕" };
const bookAgainHref = (b) =>
  `/book?pickup=${encodeURIComponent(b.pickup_address || "")}&drop=${encodeURIComponent(b.drop_address || "")}&city=${encodeURIComponent(b.pickup_city || "")}`;

function Detail({ trip, onBack }) {
  const nav = useNavigate();
  if (!trip) return <div className="skeleton" style={{ height: 200, marginTop: 20 }} />;
  const s = bucketBadge(trip.bucket);
  const gst = trip.gst != null ? Number(trip.gst) : 0;

  return (
    <div className="rise" style={{ maxWidth: 640, margin: "0 auto" }}>
      <div className="spread" style={{ margin: "20px 0 14px" }}>
        <button className="btn btn--ghost btn--sm" onClick={onBack}>← My trips</button>
        <span className={`chip chip--${s.tone}`}>{s.label}</span>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="spread" style={{ marginBottom: 8 }}>
          <div className="h1" style={{ fontSize: 19 }}>{TYPE_ICO[trip.trip_type] || "🚕"} {trip.trip_type}{trip.is_round_trip ? " · Round trip" : ""}</div>
          {trip.web_trip_unique_id ? <span className="chip chip--teal">#{trip.id}</span> : null}
        </div>
        <div className="sub" style={{ marginBottom: 12 }}>
          {dt(trip.booked_date)}{trip.booked_time ? ` · ${hhmm(trip.booked_time)}` : ""}
          {trip.return_date ? ` — returns ${dt(trip.return_date)}` : ""}
        </div>
        <div style={{ display: "grid", gap: 8 }}>
          <div style={{ display: "flex", gap: 10 }}>
            <span>🟢</span>
            <div><div className="sub" style={{ fontSize: 11.5 }}>PICKUP</div><div style={{ fontWeight: 600, fontSize: 14 }}>{trip.pickup_address || trip.pickup_city || "—"}</div></div>
          </div>
          {trip.drop_address || trip.drop_city ? (
            <div style={{ display: "flex", gap: 10 }}>
              <span>🔴</span>
              <div><div className="sub" style={{ fontSize: 11.5 }}>DROP</div><div style={{ fontWeight: 600, fontSize: 14 }}>{trip.drop_address || trip.drop_city}</div></div>
            </div>
          ) : null}
          {trip.km ? <div className="sub">Distance: {trip.km} km</div> : null}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="h2" style={{ marginBottom: 10 }}>Fare</div>
        {trip.fare != null ? (
          <>
            {trip.coupon_discount > 0 ? (
              <div className="spread sub" style={{ marginBottom: 6 }}>
                <span>Coupon {trip.coupon_code}</span><span>− {inr(trip.coupon_discount)}</span>
              </div>
            ) : null}
            {gst > 0 ? (
              <div className="spread sub" style={{ marginBottom: 6 }}><span>Incl. GST</span><span>{gst}%</span></div>
            ) : null}
            <div className="spread" style={{ fontWeight: 800 }}>
              <span>Total fare</span><span>{inr(trip.fare)}</span>
            </div>
            <div style={{ marginTop: 10 }}>
              {trip.paid ? <span className="chip chip--good">Paid</span>
                : trip.payment_status ? <span className="chip chip--wait">{trip.payment_status}</span>
                : <span className="sub">Our desk will confirm and share payment options.</span>}
            </div>
          </>
        ) : (
          <p className="sub">This was a fare enquiry. Book it to lock the price.</p>
        )}
      </div>

      <div className="grid grid--2" style={{ marginBottom: 24 }}>
        <span />
        <button className="btn btn--primary" onClick={() => nav(bookAgainHref(trip))}>↻ Book this again</button>
      </div>
    </div>
  );
}

const FILTERS = [
  { key: "all", label: "All" },
  { key: "upcoming", label: "Booked" },
  { key: "completed", label: "Completed" },
  { key: "inquiry", label: "Enquiries" },
];

export default function Trips() {
  const { id } = useParams();
  const nav = useNavigate();
  const [all, setAll] = useState(null);
  const [err, setErr] = useState("");
  const [flt, setFlt] = useState("all");
  const [type, setType] = useState("");

  useEffect(() => {
    portal("/trips").then((d) => setAll(d.trips || [])).catch((e) => setErr(e.message));
  }, []);

  if (id) {
    const trip = all?.find((t) => String(t.id) === String(id));
    if (all && !trip) return <div className="note note--bad" style={{ marginTop: 20 }}>Trip not found.</div>;
    return <Detail trip={trip} onBack={() => nav("/trips")} />;
  }

  const rows = (all || [])
    .filter((t) => flt === "all" || t.bucket === flt)
    .filter((t) => !type || t.trip_type === type);

  return (
    <div>
      <div className="rise" style={{ margin: "20px 0 14px" }}>
        <div className="h1">My trips</div>
        <div className="sub">Your real Pulpit Cabs bookings and enquiries.</div>
      </div>

      <div className="card rise-1" style={{ marginBottom: 14, padding: 14 }}>
        <div className="pill-row" style={{ marginBottom: 10 }}>
          <div className="seg">
            {FILTERS.map((f) => (
              <button key={f.key} className={flt === f.key ? "on" : ""} onClick={() => setFlt(f.key)}>{f.label}</button>
            ))}
          </div>
        </div>
        <div className="pill-row" style={{ marginBottom: 0 }}>
          <div className="seg">
            {["", "Local", "Outstation", "Rental"].map((t) => (
              <button key={t || "all"} className={type === t ? "on" : ""} onClick={() => setType(t)}>{t || "Any type"}</button>
            ))}
          </div>
        </div>
      </div>

      {err ? <div className="note note--bad">{err}</div> : null}

      {!all ? (
        <div className="grid"><div className="skeleton" style={{ height: 76 }} /><div className="skeleton" style={{ height: 76 }} /><div className="skeleton" style={{ height: 76 }} /></div>
      ) : rows.length === 0 ? (
        <div className="card empty rise-2">
          <div className="big">🚕</div>
          <div className="h2">Nothing here yet</div>
          <p className="sub" style={{ margin: "6px 0 14px" }}>Book a cab and it will show up right here.</p>
          <button className="btn btn--primary" onClick={() => nav("/book")}>Book a cab</button>
        </div>
      ) : (
        <div className="card rise-2" style={{ padding: "4px 16px" }}>
          {rows.map((b) => {
            const s = bucketBadge(b.bucket);
            return (
              <div className="trip" key={b.id} onClick={() => nav(`/trips/${b.id}`)}>
                <div className="badge">{TYPE_ICO[b.trip_type] || "🚕"}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="spread">
                    <span style={{ fontWeight: 700, fontSize: 14.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {(b.pickup_city || b.pickup_address || "—")}{b.drop_city || b.drop_address ? ` → ${b.drop_city || b.drop_address}` : ""}
                    </span>
                    <span style={{ fontWeight: 800, flex: "none", marginLeft: 8 }}>{b.fare != null ? inr(b.fare) : "—"}</span>
                  </div>
                  <div className="spread" style={{ marginTop: 3 }}>
                    <span className="sub" style={{ fontSize: 12.5 }}>
                      {dt(b.booked_date)}{b.booked_time ? ` · ${hhmm(b.booked_time)}` : ""} · {b.trip_type}
                    </span>
                    <span className={`chip chip--${s.tone}`} style={{ flex: "none" }}>{s.label}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
