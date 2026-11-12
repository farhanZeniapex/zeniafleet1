import React from "react";
import { ROLE } from "../App.jsx";

// Shown only when the number owns more than one USER-app role. One tap chooses
// which home to open; the choice is remembered until sign-out or an explicit
// switch. Roles from the same underlying record (a rider is also a self-drive
// renter) simply appear as two cards, which is exactly how the person thinks
// about them.
export default function Switcher({ session, onPick, onSignOut }) {
  return (
    <div className="switch">
      <header className="switch-head">
        <div className="brand-mark sm">ZF</div>
        <div>
          <div className="switch-title">Choose a service</div>
          <div className="muted sm">Signed in as +91 {session.phone}</div>
        </div>
      </header>

      <div className="switch-grid">
        {session.roles.map((r) => {
          const meta = ROLE[r.role] || { accent: "#F94F10", blurb: "" };
          return (
            <button key={r.role} className="role-card" style={{ "--accent": meta.accent }} onClick={() => onPick(r.role)}>
              <div className="role-badge">{r.label.slice(0, 1)}</div>
              <div className="role-text">
                <div className="role-label">{r.label}</div>
                <div className="role-blurb">{meta.blurb}</div>
                {r.name && <div className="role-who">{r.name}{r.meta?.company_name ? ` · ${r.meta.company_name}` : ""}</div>}
              </div>
              <div className="role-go" aria-hidden>›</div>
            </button>
          );
        })}
      </div>

      <button className="ghost wide" onClick={onSignOut}>Sign out</button>
    </div>
  );
}
