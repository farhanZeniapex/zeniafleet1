import React, { useEffect, useState } from "react";
import * as store from "./session.js";
import Login from "./screens/Login.jsx";
import Switcher from "./screens/Switcher.jsx";
import Home from "./screens/Home.jsx";

// Per-role identity used across screens: accent colour + short tag. The USER app
// carries four roles; each home tints itself so the person always knows which
// hat they are wearing.
export const ROLE = {
  rider:  { accent: "#F94F10", tag: "Cabs",          blurb: "Book and track your rides" },
  cust:   { accent: "#0E9E9B", tag: "Self-drive",    blurb: "Rent a vehicle, self-drive" },
  emp:    { accent: "#2563EB", tag: "Shuttle",       blurb: "Your office transport" },
  client: { accent: "#6D4AFF", tag: "Corporate desk", blurb: "Your company travel desk" },
};

export default function App() {
  const [session, setSession] = useState(() => store.load());

  // keep <meta theme-color> and the root accent in step with the active role
  useEffect(() => {
    const active = session && session.roles.find((r) => r.role === session.activeRole);
    const accent = (active && ROLE[active.role]?.accent) || "#F94F10";
    document.documentElement.style.setProperty("--accent", accent);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", accent);
  }, [session]);

  const onSignedIn = (phone, roles) => {
    const next = { phone, roles, activeRole: roles.length === 1 ? roles[0].role : null };
    store.save(next); setSession(next);
  };
  const pickRole = (role) => { const next = { ...session, activeRole: role }; store.save(next); setSession(next); };
  const backToSwitch = () => { if (session.roles.length > 1) pickRole(null); };
  const signOut = () => { store.clear(); setSession(null); };

  if (!session) return <Login onSignedIn={onSignedIn} />;
  if (!session.activeRole) return <Switcher session={session} onPick={pickRole} onSignOut={signOut} />;

  const active = session.roles.find((r) => r.role === session.activeRole);
  if (!active) { signOut(); return null; }
  return <Home grant={active} canSwitch={session.roles.length > 1} onSwitch={backToSwitch} onSignOut={signOut} />;
}
