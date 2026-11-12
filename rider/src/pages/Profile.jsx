import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { portal, inr, fullName } from "../api.js";
import { useSession } from "../App.jsx";

function Field({ label, hint, ...props }) {
  return (
    <div className="field">
      <label>{label}</label>
      <input {...props} />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export default function Profile() {
  const { me, setMe, signOut } = useSession();
  const nav = useNavigate();
  const [f, setF] = useState(me || null);
  const [pickups, setPickups] = useState([]);
  const [note, setNote] = useState(["", ""]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    portal("/me").then((d) => { setF(d.profile); setMe(d.profile); }).catch(() => {});
    portal("/recent_pickups").then((d) => setPickups(d.pickups || [])).catch(() => {});
  }, []); // eslint-disable-line

  const say = (text, tone = "good") => { setNote([text, tone]); window.scrollTo({ top: 0, behavior: "smooth" }); };

  const save = async () => {
    setBusy(true); setNote(["", ""]);
    try {
      const d = await portal("/me", { method: "PUT", body: { first_name: f.first_name, last_name: f.last_name, email: f.email } });
      setF(d.profile); setMe(d.profile);
      say("Profile updated");
    } catch (e) { say(e.message, "bad"); } finally { setBusy(false); }
  };

  if (!f) return <div className="skeleton" style={{ height: 240, marginTop: 20 }} />;

  return (
    <div style={{ maxWidth: 640, margin: "0 auto" }}>
      <div className="rise" style={{ margin: "20px 0 14px" }}>
        <div className="h1">Profile</div>
        <div className="sub">Signed in as +91 {f.mobile_number}</div>
      </div>

      {note[0] ? <div className={`note note--${note[1]} rise`}>{note[0]}</div> : null}

      <div className="card rise-1" style={{ marginBottom: 14 }}>
        <div className="h2" style={{ marginBottom: 12 }}>My details</div>
        <div className="row2">
          <Field label="First name" value={f.first_name || ""} onChange={(e) => setF({ ...f, first_name: e.target.value })} placeholder="Your first name" />
          <Field label="Last name" value={f.last_name || ""} onChange={(e) => setF({ ...f, last_name: e.target.value })} placeholder="Your last name" />
        </div>
        <Field label="Email (for invoices & receipts)" type="email" value={f.email || ""} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="you@example.com" />
        <Field label="Mobile number" value={f.mobile_number || ""} disabled hint="This is your sign-in number" />
        <button className="btn btn--primary" disabled={busy} onClick={save}>{busy ? <span className="spin" /> : "Save changes"}</button>
      </div>

      {f.credit_balance > 0 ? (
        <div className="card card--tap rise-2" style={{ marginBottom: 14 }} onClick={() => nav("/invoices")}>
          <div className="spread">
            <div>
              <div className="h2" style={{ color: "var(--orange)" }}>🎁 {inr(f.credit_balance)} credit</div>
              <div className="sub">Applied automatically on your bookings.</div>
            </div>
            <span style={{ fontSize: 20 }}>›</span>
          </div>
        </div>
      ) : null}

      <div className="card rise-2" style={{ marginBottom: 14 }}>
        <div className="h2" style={{ marginBottom: 4 }}>Recent pickups</div>
        <p className="sub" style={{ marginBottom: 8 }}>Tap to start a booking from here.</p>
        {pickups.length === 0 ? (
          <div className="sub">No pickups yet — they'll appear here after your first booking.</div>
        ) : (
          pickups.map((p, i) => (
            <div className="addr" key={i} onClick={() => nav(`/book?pickup=${encodeURIComponent(p.address)}&city=${encodeURIComponent(p.city || "")}`)} style={{ cursor: "pointer" }}>
              <span style={{ fontSize: 17 }}>📍</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.address}</div>
                {p.city ? <div className="sub" style={{ fontSize: 12 }}>{p.city}</div> : null}
              </div>
              <span style={{ fontSize: 18 }}>›</span>
            </div>
          ))
        )}
      </div>

      <div className="rise-3" style={{ textAlign: "center", marginBottom: 30 }}>
        <button className="btn btn--ghost" onClick={signOut}>Sign out</button>
      </div>
    </div>
  );
}
