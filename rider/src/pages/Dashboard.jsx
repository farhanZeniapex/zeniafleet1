import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { portal, inr, dt, hhmm, fullName, bucketBadge } from "../api.js";
import { useSession } from "../App.jsx";

function TripRow({ b }) {
  const nav = useNavigate();
  const s = bucketBadge(b.bucket);
  const route =
    (b.pickup_city || b.pickup_address || "Pickup") +
    (b.drop_city || b.drop_address ? ` → ${b.drop_city || b.drop_address}` : "");
  return (
    <div className="card card--tap" onClick={() => nav(`/trips/${b.id}`)}>
      <div className="spread" style={{ marginBottom: 8 }}>
        <span className="chip chip--soft">{b.trip_type}{b.is_round_trip ? " · Round trip" : ""}</span>
        <span className={`chip chip--${s.tone}`}>{s.label}</span>
      </div>
      <div style={{ fontWeight: 700, fontSize: 15 }}>{route}</div>
      <div className="sub" style={{ marginTop: 4 }}>
        {dt(b.booked_date)}{b.booked_time ? ` · ${hhmm(b.booked_time)}` : ""}
      </div>
      <div className="spread" style={{ marginTop: 10 }}>
        <span className="sub">{b.coupon_code ? `Coupon ${b.coupon_code}` : ""}</span>
        <span style={{ fontWeight: 800, color: "var(--teal)" }}>
          {b.fare != null ? inr(b.fare) : "Fare on confirmation"}
        </span>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { me } = useSession();
  const nav = useNavigate();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    Promise.all([
      portal("/trips").catch(() => ({ trips: [], tally: {} })),
      portal("/recent_pickups").catch(() => ({ pickups: [] })),
      portal("/credits").catch(() => ({ balance: 0 })),
      portal("/coupons").catch(() => ({ mine: [], offers: [] })),
    ])
      .then(([t, p, c, cp]) => setD({
        trips: t.trips || [],
        tally: t.tally || {},
        pickups: p.pickups || [],
        balance: c.balance || 0,
        coupons: [...(cp.mine || []), ...(cp.offers || [])],
      }))
      .catch((e) => setErr(e.message));
  }, []);

  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = fullName(me).split(/\s+/)[0];

  const upcoming = d?.trips.find((t) => t.bucket === "upcoming");
  const lastTrip = d?.trips.find((t) => t.bucket === "completed") || d?.trips[0];

  return (
    <div>
      <div className="spread rise" style={{ margin: "20px 0 16px" }}>
        <div>
          <div className="h1">{hello}{first ? `, ${first}` : ""} 👋</div>
          <div className="sub">Where are we taking you next?</div>
        </div>
      </div>

      {err ? <div className="note note--bad">{err}</div> : null}

      {/* credit banner — only when the desk has granted this rider credit */}
      {d && d.balance > 0 ? (
        <div className="card rise-1" style={{ marginBottom: 16, borderColor: "var(--orange)", background: "var(--orange-soft, transparent)" }}>
          <div className="spread">
            <div>
              <div className="h2" style={{ color: "var(--orange)" }}>🎁 {inr(d.balance)} Pulpit credit</div>
              <div className="sub">Applied automatically on your next booking.</div>
            </div>
            <button className="btn btn--orange btn--sm" onClick={() => nav("/book")}>Use now</button>
          </div>
        </div>
      ) : null}

      {/* quick actions */}
      <div className="grid grid--2 rise-1" style={{ marginBottom: 16 }}>
        <button className="btn btn--orange" onClick={() => nav("/book")}>＋ Book a Cab</button>
        <button
          className="btn btn--ghost"
          onClick={() => nav(d?.pickups[0] ? `/book?pickup=${encodeURIComponent(d.pickups[0].address)}&city=${encodeURIComponent(d.pickups[0].city || "")}` : "/book")}
        >
          ↻ Book from last pickup
        </button>
      </div>

      {!d ? (
        <div className="grid" style={{ gap: 14 }}>
          <div className="skeleton" style={{ height: 90 }} />
          <div className="skeleton" style={{ height: 130 }} />
        </div>
      ) : (
        <>
          {/* recent pickups — one tap prefills the booking form */}
          {d.pickups.length > 0 ? (
            <div className="rise-2" style={{ marginBottom: 16 }}>
              <div className="h2" style={{ marginBottom: 8 }}>Recent pickups</div>
              <div className="chips">
                {d.pickups.slice(0, 6).map((p, i) => (
                  <button
                    key={i}
                    className="chip chip--pick"
                    title={p.address}
                    onClick={() => nav(`/book?pickup=${encodeURIComponent(p.address)}&city=${encodeURIComponent(p.city || "")}`)}
                  >
                    📍 {p.address.length > 34 ? p.address.slice(0, 34) + "…" : p.address}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* trip counters */}
          <div className="grid grid--3 rise-2" style={{ marginBottom: 16 }}>
            <div className="card kpi"><span className="ico ico--teal">🧭</span><span className="n">{d.tally.total || 0}</span><span className="l">All bookings</span></div>
            <div className="card kpi card--tap" onClick={() => nav("/trips")}><span className="ico ico--teal">🚗</span><span className="n">{d.tally.completed || 0}</span><span className="l">Completed</span></div>
            <div className="card kpi card--tap" onClick={() => nav("/invoices")}><span className="ico ico--orange">🎁</span><span className="n">{d.coupons.length}</span><span className="l">Offers & credit</span></div>
          </div>

          {upcoming ? (
            <div className="rise-3" style={{ marginBottom: 16 }}>
              <div className="h2" style={{ marginBottom: 8 }}>Upcoming</div>
              <TripRow b={upcoming} />
            </div>
          ) : null}

          <div className="rise-3">
            <div className="spread" style={{ marginBottom: 8 }}>
              <div className="h2">Recent trips</div>
              <Link to="/trips" className="sub" style={{ fontWeight: 600 }}>View all</Link>
            </div>
            {d.trips.length === 0 ? (
              <div className="card" style={{ textAlign: "center", padding: 28 }}>
                <div style={{ fontSize: 30, marginBottom: 6 }}>🚕</div>
                <div className="h2">No trips yet</div>
                <div className="sub" style={{ margin: "6px 0 14px" }}>Book your first Pulpit ride.</div>
                <Link to="/book" className="btn btn--primary">Book a cab</Link>
              </div>
            ) : (
              <div className="grid" style={{ gap: 12 }}>
                {d.trips.slice(0, 4).map((t) => <TripRow key={t.id} b={t} />)}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
