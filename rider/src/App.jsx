import React, { createContext, useContext, useEffect, useState } from "react";
import { Routes, Route, NavLink, Navigate, useLocation } from "react-router-dom";
import { portal, getToken, setToken, getCachedMe, setCachedMe, fullName } from "./api.js";
import Auth from "./pages/Auth.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Book from "./pages/Book.jsx";
import Trips from "./pages/Trips.jsx";
import Invoices from "./pages/Invoices.jsx";
import Profile from "./pages/Profile.jsx";

const Ctx = createContext(null);
export const useSession = () => useContext(Ctx);

/* Dark mode: explicit choice wins, otherwise follow the OS. */
function useTheme() {
  const [theme, setTheme] = useState(() =>
    localStorage.getItem("pulpit_rider_theme") ||
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("pulpit_rider_theme", theme);
  }, [theme]);
  return [theme, setTheme];
}

function Shell({ children }) {
  const { me, theme, setTheme } = useSession();
  const loc = useLocation();
  const links = [
    { to: "/", label: "Home", ico: "⌂" },
    { to: "/trips", label: "My Trips", ico: "🚕" },
    { to: "/book", label: "Book", ico: "＋", cta: true },
    { to: "/invoices", label: "Wallet", ico: "🎁" },
    { to: "/profile", label: "Profile", ico: "👤" },
  ];
  return (
    <>
      <header className="topbar">
        <div className="topbar__inner">
          <NavLink to="/" className="brand">
            <img src="/brand/pulpit.png" alt="Pulpit Cabs" />
            <span>Pulpit Cabs<small>Rider Portal</small></span>
          </NavLink>
          <nav className="topnav">
            {links.filter((l) => !l.cta).map((l) => (
              <NavLink key={l.to} to={l.to} end={l.to === "/"} className={({ isActive }) => (isActive ? "on" : "")}>{l.label}</NavLink>
            ))}
            <NavLink to="/book" className={({ isActive }) => (isActive ? "on" : "")}>Book a Cab</NavLink>
            {/* Book a Cab link intentionally kept — it opens the real pulpitcabs.com fare flow */}
          </nav>
          <div style={{ flex: 1 }} />
          <button className="iconbtn" title="Switch theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? "☀️" : "🌙"}
          </button>
          <NavLink to="/profile" className="iconbtn" title={fullName(me)} style={{ fontWeight: 800, fontSize: 14 }}>
            {fullName(me).trim().charAt(0).toUpperCase()}
          </NavLink>
        </div>
      </header>
      <main className="shell" key={loc.pathname}>{children}</main>
      <nav className="bottomnav">
        {links.map((l) =>
          l.cta ? (
            <NavLink key={l.to} to={l.to} className="cta">
              <span className="pin">＋</span><span>Book</span>
            </NavLink>
          ) : (
            <NavLink key={l.to} to={l.to} end={l.to === "/"} className={({ isActive }) => (isActive ? "on" : "")}>
              <span className="ico">{l.ico}</span><span>{l.label}</span>
            </NavLink>
          )
        )}
      </nav>
    </>
  );
}

export default function App() {
  const [theme, setTheme] = useTheme();
  const [token, setTok] = useState(getToken());
  const [me, setMe] = useState(getCachedMe());

  const signIn = (t, rider) => { setToken(t); setCachedMe(rider); setTok(t); setMe(rider); };
  const signOut = () => { setToken(null); setCachedMe(null); setTok(""); setMe(null); };

  // refresh the profile silently so name/credit edits stick, and so a stale
  // token gets signed out on load
  useEffect(() => {
    if (!token) return;
    portal("/me").then((d) => { setMe(d.profile); setCachedMe(d.profile); }).catch(() => {});
  }, [token]);

  const ctx = { token, me, setMe: (r) => { setMe(r); setCachedMe(r); }, signIn, signOut, theme, setTheme };

  if (!token) {
    return (
      <Ctx.Provider value={ctx}>
        <Routes>
          <Route path="*" element={<Auth />} />
        </Routes>
      </Ctx.Provider>
    );
  }
  return (
    <Ctx.Provider value={ctx}>
      <Shell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/book" element={<Book />} />
          <Route path="/trips" element={<Trips />} />
          <Route path="/trips/:id" element={<Trips />} />
          <Route path="/invoices" element={<Invoices />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Shell>
    </Ctx.Provider>
  );
}
