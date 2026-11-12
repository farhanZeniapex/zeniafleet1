import React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";

/**
 * App Console: the live control room for Pulpit's Partner (driver) and Rider
 * apps. Every number is a COUNT on the same tables the apps write to when a
 * rider or driver signs in via OTP or books a trip, so opening this page tells
 * an operator what is happening right now: new users, who is waiting for
 * approval, which drivers are online, and the trips in play. New ride-hailing
 * pieces (real-time dispatch, in-app tracking, escrow) land here as built.
 */
const num = (...v) => { for (const x of v) if (x != null && !Number.isNaN(Number(x))) return Number(x); return 0; };

export default function AppsConsole() {
  const nav = useNavigate();
  const { loading, data, error } = useAsync(() => api("/apps/overview"), []);
  const d = data || {};
  const riders = d.riders || {}, drivers = d.drivers || {}, trips = d.trips || {}, approvals = d.approvals || {}, vehicles = d.vehicles || {};
  const dash = (v) => (loading ? "…" : num(v));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Apps</h1>
          <div className="sub">The Partner (driver) and Rider apps for Pulpit, run from one place: sign-ins, approval, drivers online, and trips in play.</div>
        </div>
      </div>

      {error && <div className="error-note">{error}</div>}

      {/* top-line dashboard, like the old partner dashboard */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 16 }}>
        <Tile label="New riders today" value={dash(riders.new_today)} sub={`${num(riders.new_week)} this week`} tone="info" onClick={() => nav("/riders?ws=apps")} />
        <Tile label="Pending approval" value={dash(num(approvals.pending) + num(drivers.pending))} sub={`${num(approvals.pending)} registrations, ${num(drivers.pending)} drivers`} tone={num(approvals.pending) + num(drivers.pending) ? "warn" : ""} onClick={() => nav(num(approvals.pending) ? "/vendor-registrations?ws=apps" : "/core/drivers?ws=apps&status=pending")} />
        <Tile label="Dispatch-ready drivers" value={dash(drivers.available)} sub={`${num(drivers.on_trip)} on trip`} tone="ok" onClick={() => nav("/core/drivers?ws=apps")} />
        <Tile label="Live trips" value={dash(trips.live)} sub={`${num(trips.unassigned)} to allot`} onClick={() => nav("/bookings?ws=apps")} />
        <Tile label="Trips today" value={dash(trips.today)} onClick={() => nav("/bookings?ws=apps")} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16, marginBottom: 18 }}>
        <AppCard
          title="Partner App"
          tag="driver & vendor"
          note="Registration, document approval, and the drivers and fleet behind every trip."
          kpis={[
            { label: "Drivers", value: dash(drivers.total), sub: `${num(drivers.active)} active`, to: "/core/drivers?ws=apps" },
            { label: "Dispatch-ready", value: dash(drivers.available), sub: `${num(drivers.on_trip)} on trip`, to: "/core/drivers?ws=apps" },
            { label: "Pending approval", value: dash(num(approvals.pending) + num(drivers.pending)), sub: `${num(drivers.pending)} drivers`, tone: num(approvals.pending) + num(drivers.pending) ? "warn" : "", to: "/vendor-registrations?ws=apps" },
            { label: "Vehicles", value: dash(vehicles.total), to: "/core/vehicles?ws=apps" },
          ]}
          actions={[
            ["Registrations & approval", "/vendor-registrations?ws=apps"],
            ["Drivers", "/core/drivers?ws=apps"],
            ["Vehicles", "/core/vehicles?ws=apps"],
          ]}
          nav={nav}
        />
        <AppCard
          title="Rider App"
          tag="customer"
          note="Retail riders who sign in by OTP, their bookings and trips."
          kpis={[
            { label: "Riders", value: dash(riders.total), to: "/riders?ws=apps" },
            { label: "New today", value: dash(riders.new_today), sub: `${num(riders.new_week)} this week`, to: "/riders?ws=apps" },
            { label: "Live trips", value: dash(trips.live), sub: `${num(trips.unassigned)} to allot`, to: "/bookings?ws=apps" },
          ]}
          actions={[
            ["Riders", "/riders?ws=apps"],
            ["Bookings", "/bookings?ws=apps"],
          ]}
          nav={nav}
        />
      </div>

      {num(d.collisions?.count) > 0 && (
        <div className="card" style={{ padding: "16px 18px", marginBottom: 18, borderLeft: "4px solid #d97706" }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>To do: {d.collisions.count} phone number{d.collisions.count === 1 ? " is" : "s are"} shared by more than one person</div>
          <div className="cmut" style={{ fontSize: 13, marginBottom: 10 }}>App sign-in is by phone, so a shared number signs in as several people. Give each person their own number.</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {d.collisions.items.map((c) => (
              <li key={c.phone} style={{ marginBottom: 4 }}>
                <b>{c.phone}</b>: {c.people.map((p, i) => (
                  <span key={`${p.kind}-${p.id}`}>{i ? ", " : ""}<a href={p.to} onClick={(e) => { e.preventDefault(); nav(p.to); }}>{p.name || `#${p.id}`}</a> ({p.kind === "driver" ? "driver" : "ETMS employee"})</span>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card" style={{ padding: "16px 18px" }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>App build status</div>
        <div className="cmut" style={{ fontSize: 13, marginBottom: 10 }}>What the apps do today, and what is being added.</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
          <Line ok label="OTP sign-in feeds the console" detail="Rider and driver OTP (2Factor) write to the same tables these counts read, so a sign-in shows here." />
          <Line ok label="Registration & approval" detail="Partner wizard, per-document verify, approve provisions the vendor/vehicle/driver." />
          <Line ok label="RC auto-fetch" detail="Parivahan/Vahan lookup on the review screen (pluggable provider)." />
          <Line label="Real-time online / live tracking" detail="True online heartbeat and a live trip map: arrives with the ride-hailing engine and the data migration." />
          <Line label="Driver wallet, payout & escrow" detail="Cashfree bank/UPI verify, payouts and payment-request hold." />
          <Line label="Outstation bidding & social trips" detail="Negotiated fares and posting trips to social/Telegram." />
        </div>
      </div>
    </>
  );
}

function Tile({ label, value, sub, tone, onClick }) {
  return (
    <button onClick={onClick} style={{ textAlign: "left", cursor: onClick ? "pointer" : "default", background: "var(--surface, #fff)", border: "1px solid var(--line, #eee)", borderRadius: 10, padding: "12px 14px" }}>
      <div className="cmut" style={{ fontSize: 11.5 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1.1, color: tone === "warn" ? "var(--warn, #c98a2b)" : tone === "ok" ? "var(--ok, #1E8E5A)" : tone === "info" ? "var(--info, #2F6FDB)" : "inherit" }}>{value}</div>
      {sub && <div className="cmut" style={{ fontSize: 11 }}>{sub}</div>}
    </button>
  );
}

function AppCard({ title, tag, note, kpis, actions, nav }) {
  return (
    <div className="card" style={{ padding: "16px 18px" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <div style={{ fontWeight: 700, fontSize: 16 }}>{title}</div>
        <span className="pill" style={{ fontSize: 10 }}>{tag}</span>
      </div>
      <div className="cmut" style={{ fontSize: 12.5, margin: "4px 0 12px" }}>{note}</div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        {kpis.map((k, i) => (
          <button key={i} onClick={() => k.to && nav(k.to)} style={{ textAlign: "left", cursor: k.to ? "pointer" : "default", background: "var(--surface-2, #f6f4f1)", border: "1px solid var(--line, #eee)", borderRadius: 8, padding: "8px 12px", minWidth: 96 }}>
            <div className="cmut" style={{ fontSize: 11 }}>{k.label}</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: k.tone === "warn" ? "var(--warn, #c98a2b)" : "inherit" }}>{k.value}</div>
            {k.sub && <div className="cmut" style={{ fontSize: 11 }}>{k.sub}</div>}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {actions.map(([label, to]) => (
          <button key={to} className="btn ghost small" onClick={() => nav(to)}>{label}</button>
        ))}
      </div>
    </div>
  );
}

function Line({ ok, label, detail }) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
      <span className={`pill ${ok ? "ok" : "warn"}`} style={{ fontSize: 10, marginTop: 1 }}>{ok ? "live" : "next"}</span>
      <div>
        <div style={{ fontSize: 13, fontWeight: 600 }}>{label}</div>
        <div className="cmut" style={{ fontSize: 11.5 }}>{detail}</div>
      </div>
    </div>
  );
}
