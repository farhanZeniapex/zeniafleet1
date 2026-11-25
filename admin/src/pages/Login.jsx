import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, setSession } from "../api.js";
import "./login.css";

/**
 * The front door. Split screen: the glass login panel on the left, the
 * fleet-ecosystem illustration on the right.
 *
 * The CAPTCHA is a first-line bot brake drawn and checked in the browser:
 * the real protections stay server-side (bcrypt, rate of the API, JWT).
 * OTP sign-in is not wired to a provider yet, and the buttons SAY so
 * rather than pretending.
 */

/* ---- the brand of the address ----------------------------------------------
 * One console for every company. The page asks the API which company owns the
 * host it was opened on (GET /admin/v1/branding?host=) and shows that brand:
 * admin.pulpitcabs.com gets Pulpit exactly as before, a host that belongs to no
 * company gets ZeniaFleets. Nothing brand-specific is written in this file.
 * Until the answer arrives the page is a plain skeleton, so one company's page
 * never flashes another company's logo. In dev, ?brand_host=<host> pretends to
 * be another host so each look can be checked on localhost.
 */
const PLATFORM_BRAND = {
  is_tenant: false, brand_name: "ZeniaFleets", short_name: "ZeniaFleets",
  console_label: "ZeniaFleets Console", console_title: "ZeniaFleets Console",
  logo: null, logo_url: null, login_theme: null, tagline: null, support_email: null,
  links: { website: "https://www.zeniafleets.com", privacy: null, terms: null, support: null },
};

function brandHost() {
  let h = window.location.hostname;
  if (import.meta.env.DEV) {
    const q = new URLSearchParams(window.location.search).get("brand_host");
    if (q) h = q.trim().toLowerCase();
  }
  return h;
}

function useHostBrand() {
  const [brand, setBrand] = useState(null);
  useEffect(() => {
    let live = true;
    fetch(`/admin/v1/branding?host=${encodeURIComponent(brandHost())}`)
      .then((r) => r.json())
      .then((j) => { if (live) setBrand(j && j.ok && j.branding ? j.branding : PLATFORM_BRAND); })
      .catch(() => { if (live) setBrand(PLATFORM_BRAND); });
    return () => { live = false; };
  }, []);
  return brand;
}

const hexRgb = (h) => { const n = parseInt(String(h).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgba = (h, a) => `rgba(${hexRgb(h).join(", ")}, ${a})`;
/** Blend two #RRGGBB colours; w is the share of the first. */
const mix = (a, b, w) => "#" + hexRgb(a).map((v, i) => Math.round(v * w + hexRgb(b)[i] * (1 - w)).toString(16).padStart(2, "0")).join("");

/**
 * A company's sign-in colours as CSS variables. Keys the company did not set
 * are derived from its primary colour; the neutral text and line colours stay
 * on the stylesheet defaults. No theme = the ZeniaFleets look from login.css.
 */
function themeStyle(t) {
  if (!t || !t.primary) return undefined;
  const p = t.primary;
  const deep = t.deep || mix(p, "#000000", 0.55);
  const tint = t.tint || mix(p, "#ffffff", 0.1);
  const tintMid = t.tint_mid || mix(p, "#ffffff", 0.05);
  const v = {
    "--zl-primary": p,
    "--zl-accent": t.accent || p,
    "--zl-deep": deep,
    "--zl-link": t.link || mix(p, "#000000", 0.85),
    "--zl-tint": tint,
    "--zl-tint-mid": tintMid,
    "--zl-soft": t.soft || mix(p, "#ffffff", 0.08),
    "--zl-soft-hover": t.soft_hover || mix(p, "#ffffff", 0.2),
    "--zl-hub-sub": t.hub_sub || mix(p, "#ffffff", 0.2),
    "--zl-canvas": `linear-gradient(135deg, #ffffff 0%, ${tintMid} 55%, ${tint} 100%)`,
    "--zl-btn": `linear-gradient(93deg, ${deep} 0%, ${p} 100%)`,
    "--zl-btn-shadow": rgba(p, ".30"),
    "--zl-btn-shadow-hover": rgba(p, ".38"),
    "--zl-ring": rgba(p, ".15"),
    "--zl-ring-soft": rgba(p, ".12"),
    "--zl-mark-shadow": rgba(p, ".28"),
    "--zl-panel-shadow": `0 24px 60px ${rgba(deep, ".12")}, 0 2px 8px ${rgba(t.ink || "#191922", ".05")}`,
  };
  for (const k of ["ink", "muted", "body", "line"]) if (t[k]) v[`--zl-${k}`] = t[k];
  return v;
}

const mailto = (email, subject) => `mailto:${email}?subject=${encodeURIComponent(subject)}`;
const siteLabel = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

const CAPTCHA_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no O/0/I/1 look-alikes
const newCaptcha = () =>
  Array.from({ length: 6 }, () => CAPTCHA_CHARS[Math.floor(Math.random() * CAPTCHA_CHARS.length)]).join("");

function CaptchaArt({ code }) {
  // deterministic wobble per character so refreshes look hand-made
  return (
    <svg width="128" height="40" viewBox="0 0 128 40" aria-hidden="true">
      <line x1="4" y1="30" x2="124" y2="12" stroke="#b6c8e2" strokeWidth="1.4" />
      <line x1="2" y1="14" x2="126" y2="26" stroke="#c7d6ea" strokeWidth="1.2" />
      {code.split("").map((ch, i) => (
        <text key={i}
          x={12 + i * 19}
          y={26 + ((ch.charCodeAt(0) * (i + 3)) % 9) - 4}
          transform={`rotate(${(((ch.charCodeAt(0) * (i + 7)) % 29) - 14)} ${12 + i * 19} 24)`}
          style={{ font: `800 ${19 + ((ch.charCodeAt(0) + i) % 4)}px monospace`, fill: i % 2 ? "#17171f" : "#334155" }}>
          {ch}
        </text>
      ))}
    </svg>
  );
}

/** One floating chip in the hero scene: a rounded card with a tiny glyph + label.
 * The bob animation lives on an INNER group: a CSS transform would override
 * the outer translate attribute and pile every chip onto the origin. */
function Chip({ x, y, w = 92, label, children, bob }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className={bob ? "zl-bob" : "zl-bob2"}>
        <rect width={w} height="34" rx="10" fill="#ffffff" stroke="#dbe7f5" />
        <g transform="translate(9 8)">{children}</g>
        <text x="32" y="21" style={{ font: "700 10.5px sans-serif", fill: "#334155" }}>{label}</text>
      </g>
    </g>
  );
}

function HeroScene({ name, hub }) {
  // the hub card is 120 wide: a long company name gets a smaller font, a short one stays at 15px
  const hubSize = Math.min(15, Math.floor((104 / (Math.max(hub.length, 1) * 0.82)) * 10) / 10);
  return (
    <svg className="zfl__scene" viewBox="0 0 720 430" role="img"
      aria-label={`The ${name} ecosystem: vehicles, drivers, contracts, billing and tracking connected as one platform`}>
      {/* route lines tying the ecosystem together */}
      <path className="zl-dash" d="M120 340 C 200 240, 300 250, 360 215 S 540 140, 620 120" fill="none" stroke="#8fb8dd" strokeWidth="2" />
      <path className="zl-dash" d="M110 130 C 210 170, 300 180, 360 215 S 520 300, 610 320" fill="none" stroke="#a5c6e5" strokeWidth="2" />
      <path className="zl-dash" d="M360 215 C 360 150, 420 120, 470 96" fill="none" stroke="#b9d3ea" strokeWidth="1.6" />
      <path className="zl-dash" d="M360 215 C 300 300, 260 320, 210 350" fill="none" stroke="#b9d3ea" strokeWidth="1.6" />

      {/* corporate office */}
      <g transform="translate(62 66)">
        <rect width="76" height="96" rx="8" fill="#ffffff" stroke="#dbe7f5" />
        <rect x="10" y="12" width="14" height="12" rx="2.5" fill="#cfe3f7" />
        <rect x="31" y="12" width="14" height="12" rx="2.5" fill="#cfe3f7" />
        <rect x="52" y="12" width="14" height="12" rx="2.5" fill="#cfe3f7" />
        <rect x="10" y="32" width="14" height="12" rx="2.5" fill="#e3eef9" />
        <rect x="31" y="32" width="14" height="12" rx="2.5" fill="#cfe3f7" />
        <rect x="52" y="32" width="14" height="12" rx="2.5" fill="#e3eef9" />
        <rect x="10" y="52" width="14" height="12" rx="2.5" fill="#cfe3f7" />
        <rect x="31" y="52" width="14" height="12" rx="2.5" fill="#e3eef9" />
        <rect x="52" y="52" width="14" height="12" rx="2.5" fill="#cfe3f7" />
        <rect x="28" y="74" width="20" height="22" rx="3" fill="#17171f" />
        <text x="8" y="112" style={{ font: "700 10px sans-serif", fill: "#64748b" }}>Corporate HQ</text>
      </g>

      {/* the platform hub */}
      <g transform="translate(300 178)">
        <rect width="120" height="74" rx="16" style={{ fill: "var(--zl-primary)" }} opacity="0.97" />
        <rect x="4" y="4" width="112" height="66" rx="13" fill="none" stroke="#ffffff" strokeOpacity=".35" />
        <text x="60" y="32" textAnchor="middle" style={{ font: `800 ${hubSize}px sans-serif`, fill: "#fff", letterSpacing: ".08em" }}>{hub}</text>
        <text x="60" y="49" textAnchor="middle" style={{ font: "600 8.5px sans-serif", fill: "var(--zl-hub-sub)", letterSpacing: ".14em" }}>ONE PLATFORM</text>
      </g>

      {/* road with moving vehicles */}
      <g transform="translate(0 358)">
        <rect x="30" y="8" width="660" height="26" rx="13" fill="#e8f1fa" />
        <line className="zl-dash" x1="48" y1="21" x2="672" y2="21" stroke="#b6c8e2" strokeWidth="2" />
        {/* taxi */}
        <g className="zl-drive">
          <g transform="translate(0 2)">
            <rect x="0" y="6" width="44" height="14" rx="6" fill="#f5b301" />
            <rect x="10" y="0" width="22" height="10" rx="4" fill="#f8c73d" />
            <rect x="17" y="-4" width="8" height="5" rx="2" fill="#334155" />
            <circle cx="10" cy="21" r="4.5" fill="#334155" /><circle cx="34" cy="21" r="4.5" fill="#334155" />
          </g>
        </g>
        {/* bus, offset by delay via begin translate */}
        <g className="zl-drive" style={{ animationDelay: "-7s" }}>
          <g transform="translate(0 -1)">
            <rect x="0" y="0" width="64" height="22" rx="6" fill="#17171f" />
            <rect x="5" y="4" width="10" height="8" rx="2" fill="#d6ecf5" />
            <rect x="19" y="4" width="10" height="8" rx="2" fill="#d6ecf5" />
            <rect x="33" y="4" width="10" height="8" rx="2" fill="#d6ecf5" />
            <rect x="47" y="4" width="10" height="8" rx="2" fill="#d6ecf5" />
            <circle cx="14" cy="24" r="4.5" fill="#334155" /><circle cx="50" cy="24" r="4.5" fill="#334155" />
          </g>
        </g>
      </g>

      {/* SUV + sedan parked near the hub */}
      <g transform="translate(452 246)">
        <rect x="0" y="8" width="52" height="16" rx="7" fill="#334155" />
        <rect x="8" y="0" width="30" height="12" rx="5" fill="#475569" />
        <circle cx="12" cy="25" r="5" fill="#0f172a" /><circle cx="40" cy="25" r="5" fill="#0f172a" />
        <text x="-2" y="44" style={{ font: "700 10px sans-serif", fill: "#64748b" }}>SUV · Sedan · Traveller</text>
      </g>

      {/* driver with phone */}
      <g transform="translate(206 260)" className="zl-bob-wrap">
        <circle cx="12" cy="8" r="8" fill="#f2c9a0" />
        <rect x="2" y="18" width="20" height="26" rx="8" style={{ fill: "var(--zl-accent)" }} />
        <rect x="24" y="22" width="10" height="16" rx="2.5" fill="#0f172a" />
        <rect x="25.5" y="24" width="7" height="10" rx="1.5" fill="#7dd3fc" />
        <text x="-6" y="58" style={{ font: "700 10px sans-serif", fill: "#64748b" }}>Driver app</text>
      </g>

      {/* GPS pin pulsing over the hub */}
      <g transform="translate(348 128)">
        <circle className="zl-pulse" cx="12" cy="34" r="12" style={{ fill: "var(--zl-primary)" }} opacity=".25" />
        <path d="M12 0 C 5 0 0 5.4 0 12 C 0 21 12 32 12 32 S 24 21 24 12 C 24 5.4 19 0 12 0 Z" fill="#e11d48" />
        <circle cx="12" cy="12" r="5" fill="#fff" />
      </g>

      {/* floating capability chips */}
      <Chip x={470} y={70} w={120} label="GeM contract" bob>
        <rect width="14" height="17" rx="2.5" fill="#eaf2fb" stroke="#17171f" />
        <line x1="3" y1="5" x2="11" y2="5" stroke="#17171f" strokeWidth="1.4" />
        <line x1="3" y1="8.5" x2="11" y2="8.5" stroke="#17171f" strokeWidth="1.4" />
        <line x1="3" y1="12" x2="8" y2="12" stroke="#17171f" strokeWidth="1.4" />
      </Chip>
      <Chip x={598} y={102} w={92} label="Invoices" bob={false}>
        <rect width="13" height="16" rx="2" fill="#fff7ed" stroke="#d97706" />
        <text x="2.5" y="12" style={{ font: "800 9px sans-serif", fill: "#d97706" }}>₹</text>
      </Chip>
      <Chip x={588} y={298} w={110} label="Digital payment" bob>
        <rect width="16" height="11" y="3" rx="2.5" fill="#ecfdf5" stroke="#059669" />
        <line x1="0" y1="7" x2="16" y2="7" stroke="#059669" strokeWidth="2" />
      </Chip>
      <Chip x={92} y={196} w={104} label="Live tracking" bob={false}>
        <circle cx="8" cy="8" r="7" fill="none" style={{ stroke: "var(--zl-primary)" }} strokeWidth="1.6" />
        <circle className="zl-pulse" cx="8" cy="8" r="2.8" style={{ fill: "var(--zl-primary)" }} />
      </Chip>
      <Chip x={128} y={300} w={96} label="Analytics" bob>
        <rect x="0" y="9" width="3.6" height="8" rx="1" fill="#17171f" />
        <rect x="5.4" y="5" width="3.6" height="12" rx="1" style={{ fill: "var(--zl-accent)" }} />
        <rect x="10.8" y="1" width="3.6" height="16" rx="1" fill="#34d399" />
      </Chip>
      <Chip x={252} y={92} w={92} label="AI assist" bob>
        <rect x="0" y="2" width="15" height="13" rx="4" fill="#eef2ff" stroke="#6366f1" />
        <circle cx="5" cy="8.5" r="1.6" fill="#6366f1" /><circle cx="10" cy="8.5" r="1.6" fill="#6366f1" />
      </Chip>
      <Chip x={470} y={162} w={104} label="Cloud sync" bob={false}>
        <path d="M4 12 a4 4 0 0 1 .6-8 a5 5 0 0 1 9.5 1.4 a3.4 3.4 0 0 1 -.6 6.6 Z" fill="#e0f2fe" stroke="#0284c7" strokeWidth="1.2" />
      </Chip>
      <Chip x={64} y={252} w={110} label="Maintenance" bob2>
        <path d="M11 2 a5 5 0 0 0 -6.4 6.4 L1 12 l3 3 l3.6 -3.6 A5 5 0 0 0 14 5 l-3 3 l-2 -2 Z" fill="#f1f5f9" stroke="#64748b" strokeWidth="1.1" />
      </Chip>
      <Chip x={244} y={330} w={92} label="Fuel" bob={false}>
        <rect width="10" height="16" rx="2" fill="#fef2f2" stroke="#dc2626" />
        <path d="M11 4 l4 4 v6 a2 2 0 0 1 -4 0" fill="none" stroke="#dc2626" strokeWidth="1.3" />
      </Chip>
      <Chip x={366} y={302} w={100} label="Alerts" bob>
        <path d="M8 1 a5.5 5.5 0 0 1 5.5 5.5 c0 4 1.8 5 1.8 6.5 H.7 c0 -1.5 1.8 -2.5 1.8 -6.5 A5.5 5.5 0 0 1 8 1 Z" fill="#fffbeb" stroke="#d97706" strokeWidth="1.2" />
      </Chip>
    </svg>
  );
}

export default function Login() {
  const brand = useHostBrand();
  const remembered = useMemo(() => {
    try { return JSON.parse(localStorage.getItem("zenia_login_prefs") || "{}"); } catch { return {}; }
  }, []);
  const [company, setCompany] = useState(remembered.company || "");
  const [email, setEmail] = useState(remembered.email || "");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [caps, setCaps] = useState(false);
  const [remember, setRemember] = useState(remembered.remember !== false);
  const [captcha, setCaptcha] = useState(newCaptcha);
  const [capIn, setCapIn] = useState("");
  const [capSpin, setCapSpin] = useState(false);
  const [otpNote, setOtpNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const capRef = useRef(null);

  const capState = capIn.length === 0 ? "" : capIn.toUpperCase() === captcha ? "ok" : "bad";

  const refreshCaptcha = () => {
    setCaptcha(newCaptcha());
    setCapIn("");
    setCapSpin(true);
    setTimeout(() => setCapSpin(false), 500);
  };

  const speakCaptcha = () => {
    try {
      const u = new SpeechSynthesisUtterance(captcha.split("").join(", "));
      u.rate = 0.7;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch { /* no speech on this browser: the visual stays */ }
  };

  useEffect(() => () => { try { window.speechSynthesis.cancel(); } catch { /* noop */ } }, []);

  // the tab names the console of this address ("Pulpit Admin Console", "ZeniaFleets Console")
  useEffect(() => { if (brand) document.title = brand.console_title || brand.console_label || PLATFORM_BRAND.console_title; }, [brand]);

  const submit = async (e) => {
    e.preventDefault();
    if (capState !== "ok") {
      setError("Enter the CAPTCHA exactly as shown: refresh it if it is hard to read.");
      capRef.current?.focus();
      return;
    }
    setBusy(true); setError("");
    try {
      const res = await api("/auth/login", { method: "POST", body: { email, password } });
      localStorage.setItem("zenia_login_prefs", JSON.stringify(
        remember ? { email, company, remember: true } : { remember: false }
      ));
      setSession(res.token, res.user);
      navigate("/");
    } catch (err) {
      setError(err.message);
      refreshCaptcha();
    } finally {
      setBusy(false);
    }
  };

  const otpSoon = (kind) => setOtpNote(
    `${kind} sign-in is not enabled on this workspace yet: it arrives with the OTP provider hookup. Use your email and password.`
  );

  // neutral skeleton until the brand of this address is known: no logo, no colours
  if (!brand) {
    return (
      <div className="zfl zfl--wait" aria-busy="true">
        <div className="zfl__left"><div className="zfl__panel zfl__panel--wait" /></div>
        <div className="zfl__right" />
      </div>
    );
  }

  const isPlatform = !brand.is_tenant;
  const shortName = brand.short_name || brand.brand_name || PLATFORM_BRAND.short_name;
  const logoSrc = brand.logo || brand.logo_url || null;
  const links = { ...PLATFORM_BRAND.links, ...(isPlatform ? {} : { website: null }), ...(brand.links || {}) };
  const supportEmail = brand.support_email || null;
  // footer: privacy, terms, the website when neither legal page exists, then support
  const legal = [
    links.privacy && <a key="privacy" href={links.privacy} target="_blank" rel="noreferrer">Privacy Policy</a>,
    links.terms && <a key="terms" href={links.terms} target="_blank" rel="noreferrer">Terms</a>,
    !links.privacy && !links.terms && links.website && <a key="site" href={links.website} target="_blank" rel="noreferrer">{siteLabel(links.website)}</a>,
    links.support && (links.support.startsWith("mailto:")
      ? <a key="support" href={links.support}>Support</a>
      : <a key="support" href={links.support} target="_blank" rel="noreferrer">Support</a>),
  ].filter(Boolean);

  return (
    <div className="zfl" style={themeStyle(brand.login_theme)}>
      <div className="zfl__left">
        <div className="zfl__brand">
          {logoSrc
            ? <img className="zfl__logo" src={logoSrc} alt={shortName} />
            : (
              <div className="zfl__brandrow">
                {isPlatform
                  ? <img className="zfl__mark-img" src="/brand/zeniafleets.svg" alt="" />
                  : <span className="zfl__mark">{((brand.brand_name || "").trim()[0] || "Z").toUpperCase()}</span>}
                <span className="zfl__brandname">{isPlatform ? PLATFORM_BRAND.brand_name : brand.brand_name}</span>
              </div>
            )}
          <div className="zfl__brandtag">{brand.tagline || "Fleet & Ride Management Platform"}</div>
        </div>

        <form className="zfl__panel" onSubmit={submit}>
          <h1 className="zfl__h1">Welcome Back</h1>
          <div className="zfl__sub">
            Securely access your fleet operations, drivers, corporate bookings, invoices, and transport management dashboard.
          </div>

          {import.meta.env.DEV && (
            <div style={{
              marginBottom: 16,
              padding: "10px 14px",
              background: "#eff6ff",
              border: "1px solid #bfdbfe",
              borderRadius: 8,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between"
            }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#1e3a8a" }}>Farhan Kureshi (Zeniaone)</div>
                <div style={{ fontSize: 11, color: "#3b82f6" }}>kureshif624@gmail.com</div>
              </div>
              <button
                type="button"
                style={{
                  padding: "6px 12px",
                  fontSize: 12,
                  fontWeight: 600,
                  background: "#2563eb",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: 6,
                  cursor: "pointer",
                  boxShadow: "0 1px 2px rgba(0,0,0,0.1)"
                }}
                onClick={() => {
                  setEmail("kureshif624@gmail.com");
                  setPassword("Farhan@5482");
                  setCompany("zeniaone");
                  setCapIn(captcha);
                }}
              >
                ⚡ Auto-Fill Credentials
              </button>
            </div>
          )}

          {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}

          <div className="zfl__field">
            <label className="zfl__label">Company / Workspace ID <span style={{ color: "#94a3b8", fontWeight: 500 }}>(optional)</span></label>
            <div className="zfl__inwrap">
              <svg className="zicon" viewBox="0 0 16 16" fill="none"><rect x="2" y="1.5" width="9" height="13" rx="1.2" stroke="currentColor" strokeWidth="1.4"/><rect x="11" y="6" width="3" height="8.5" rx="1" stroke="currentColor" strokeWidth="1.2"/><path d="M4.5 4.5h1.5M7 4.5h1.5M4.5 7.5h1.5M7 7.5h1.5M4.5 10.5h1.5M7 10.5h1.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
              <input className="zfl__input" placeholder="Enter Company ID" value={company}
                onChange={(e) => setCompany(e.target.value)} autoComplete="organization" />
            </div>
          </div>

          <div className="zfl__field">
            <label className="zfl__label">Login ID / Email</label>
            <div className="zfl__inwrap">
              <svg className="zicon" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="5.2" r="3" stroke="currentColor" strokeWidth="1.4"/><path d="M2.5 14.2 C 3 10.8 5.3 9.6 8 9.6 s 5 1.2 5.5 4.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>
              <input className="zfl__input" type="email" placeholder="Enter Login ID or Email" value={email}
                onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
            </div>
          </div>

          <div className="zfl__field">
            <label className="zfl__label">Password</label>
            <div className="zfl__inwrap">
              <svg className="zicon" viewBox="0 0 16 16" fill="none"><rect x="2.5" y="6.5" width="11" height="8" rx="2" stroke="currentColor" strokeWidth="1.4"/><path d="M5 6.5 V5 a3 3 0 0 1 6 0 v1.5" stroke="currentColor" strokeWidth="1.4"/></svg>
              <input className="zfl__input" type={showPw ? "text" : "password"} placeholder="Enter Password" value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyUp={(e) => setCaps(e.getModifierState && e.getModifierState("CapsLock"))}
                autoComplete="current-password" required />
              <button type="button" className="zfl__eye" title={showPw ? "Hide password" : "Show password"}
                onClick={() => setShowPw(!showPw)} aria-label={showPw ? "Hide password" : "Show password"}>
                {showPw
                  ? <svg width="17" height="17" viewBox="0 0 16 16" fill="none"><path d="M2 2l12 12M6.3 6.4A2.4 2.4 0 0 0 9.6 9.7M4.6 4.7C3 5.7 1.8 7.2 1.3 8c1.5 2.6 4 4.3 6.7 4.3 1.1 0 2.2-.3 3.2-.8M7 3.8c.3 0 .7-.1 1-.1 2.7 0 5.2 1.7 6.7 4.3-.3.6-.9 1.4-1.7 2.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
                  : <svg width="17" height="17" viewBox="0 0 16 16" fill="none"><path d="M1.3 8 C 2.8 5.4 5.3 3.7 8 3.7 s 5.2 1.7 6.7 4.3 C 13.2 10.6 10.7 12.3 8 12.3 S 2.8 10.6 1.3 8 Z" stroke="currentColor" strokeWidth="1.3"/><circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.3"/></svg>}
              </button>
            </div>
            {caps && <div className="zfl__caps">⇪ Caps Lock is on</div>}
          </div>

          <div className="zfl__captcha">
            <label className="zfl__label">CAPTCHA verification</label>
            <div className="zfl__captcha-row">
              <div className="zfl__captcha-img"><CaptchaArt code={captcha} /></div>
              <button type="button" className={`zfl__cap-btn${capSpin ? " spin" : ""}`} onClick={refreshCaptcha} title="New CAPTCHA" aria-label="Refresh CAPTCHA">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M13.7 6.5 A 6 6 0 1 0 14 9.5 M13.7 2.5 v4 h-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </button>
              <button type="button" className="zfl__cap-btn" onClick={speakCaptcha} title="Listen to the CAPTCHA" aria-label="Audio CAPTCHA">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M2 6 v4 h2.5 L 8 13 V3 L 4.5 6 Z" fill="currentColor"/><path d="M10.5 5.5 a 3.5 3.5 0 0 1 0 5 M12.3 3.7 a 6 6 0 0 1 0 8.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
              </button>
              <input ref={capRef} className={capState} placeholder="Enter code" value={capIn} maxLength={6}
                onChange={(e) => setCapIn(e.target.value)} aria-label="Enter the CAPTCHA characters" />
            </div>
          </div>

          <button className="zfl__primary" disabled={busy}>
            {busy && <span className="zfl__spinner" aria-hidden="true" />}
            {busy ? "Signing in…" : "Sign In"}
          </button>

          <div className="zfl__links">
            {supportEmail ? (
              <>
                <a href={mailto(supportEmail, `${shortName} admin password reset`)} title="Your administrator resets passwords from User Management">Forgot Password</a>
                <a href={mailto(supportEmail, `${shortName} admin help`)}>Need Help?</a>
              </>
            ) : (
              <span className="zfl__help">Forgot your password? Contact your administrator.</span>
            )}
          </div>

          <div className="zfl__divider">OR</div>
          <div className="zfl__otp">
            <button type="button" onClick={() => otpSoon("Email OTP")}>📧 Continue with Email OTP</button>
            <button type="button" onClick={() => otpSoon("Mobile OTP")}>📱 Continue with Mobile OTP</button>
          </div>
          {otpNote && <div className="zfl__note">{otpNote}</div>}

          <label className="zfl__remember">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Keep me signed in on this device
          </label>
        </form>

        <div className="zfl__secfoot">
          <div className="zfl__chips">
            <span className="zfl__chip">🔒 SSL Secured</span>
            <span className="zfl__chip">🛡 Enterprise Security</span>
            <span className="zfl__chip">🔑 Role-Based Access</span>
          </div>
          <div className="zfl__legal">
            {`Powered by ZeniaPex India Pvt Ltd · ${brand.console_label || PLATFORM_BRAND.console_label} ·`}
            {legal.map((el, i) => <React.Fragment key={i}>{i > 0 && "|"}{el}</React.Fragment>)}
          </div>
        </div>
      </div>

      <div className="zfl__right">
        <h2 className="zfl__hero-h">Manage Every Journey with <span className="accent">Confidence</span></h2>
        <p className="zfl__hero-sub">
          Fleet Operations, Corporate Mobility, Driver Management, Vehicle Tracking, Billing,
          Government Contracts, and AI Automation: all from one secure platform.
        </p>
        <HeroScene name={isPlatform ? PLATFORM_BRAND.brand_name : shortName} hub={shortName.toUpperCase()} />
      </div>
    </div>
  );
}
