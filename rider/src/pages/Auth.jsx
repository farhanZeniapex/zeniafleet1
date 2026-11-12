import React, { useRef, useState } from "react";
import { rider } from "../api.js";
import { useSession } from "../App.jsx";

/* The corporate / contract-client portal lives on its own branded deployment. */
const CORPORATE_URL = import.meta.env.VITE_CORPORATE_URL || "https://client.zeniafleets.com";
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";

/* Boxed OTP input — one string of digits behind the scenes. Any box accepts any
   number of digits and distributes them forward, so fast typing, paste and SMS
   autofill all land no matter where focus happens to be. 4 digits by default. */
export function OtpBoxes({ value, onChange, len = 4 }) {
  const refs = useRef([]);
  const digits = (value + " ".repeat(len)).slice(0, len).split("");
  const put = (i, raw) => {
    const ds = String(raw).replace(/\D/g, "");
    const arr = value.padEnd(len, " ").split("");
    if (!ds) { arr[i] = " "; onChange(arr.join("").trimEnd()); return; }
    let j = i;
    for (const d of ds) { if (j >= len) break; arr[j] = d; j++; }
    onChange(arr.join("").trimEnd());
    refs.current[Math.min(j, len - 1)]?.focus();
  };
  return (
    <div className="otp">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => (refs.current[i] = el)}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          autoFocus={i === 0}
          value={d.trim()}
          onChange={(e) => put(i, e.target.value)}
          onKeyDown={(e) => { if (e.key === "Backspace" && !d.trim() && i > 0) refs.current[i - 1]?.focus(); }}
        />
      ))}
    </div>
  );
}

function Field({ label, hint, right, ...props }) {
  return (
    <div className="field">
      {(label || right) && (
        <div className="field__top">
          <label>{label}</label>
          {right}
        </div>
      )}
      <input {...props} />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

const GoogleGlyph = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
  </svg>
);

/* ─────────────────────────────────────────────────────────────────────────── */
/**
 * Premium dual-identity sign-in for pulpitcabs.com riders AND contract / corporate
 * clients. Riders sign in with the mobile number their bookings are keyed to
 * (real trips, coupons, credits) via a 4-digit OTP, an email + password, or
 * Google. Corporate clients are handed to their own branded portal.
 */
export default function Auth() {
  const { signIn } = useSession();
  const [mode, setMode] = useState("rider");        // rider | corporate
  const [view, setView] = useState("signin");       // signin | signup
  const [method, setMethod] = useState("otp");      // otp | password
  const [step, setStep] = useState("enter");        // enter | otp

  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [otp, setOtp] = useState("");

  const [corpEmail, setCorpEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [good, setGood] = useState("");
  const pending = useRef(null); // signup details applied after verify

  /* Corporate handoff — same tab (never a popup), carrying the work email so the
     branded corporate login continues straight to the password step. */
  const goCorporate = (e) => {
    e.preventDefault();
    const url = corpEmail
      ? `${CORPORATE_URL}/?email=${encodeURIComponent(corpEmail.trim())}`
      : CORPORATE_URL;
    window.location.assign(url);
  };

  const reset = (patch = {}) => { setErr(""); setGood(""); Object.assign({}, patch); };
  async function run(fn) {
    setBusy(true); setErr(""); setGood("");
    try { await fn(); } catch (e) { setErr(e.message || "Something went wrong"); } finally { setBusy(false); }
  }
  const submit = (fn) => (e) => { e.preventDefault(); fn(); };

  // Fleets rider → the app's profile shape (App.jsx refreshes it via /me on load)
  const asProfile = (r) => ({ id: r?.id, first_name: r?.name, mobile_number: r?.phone, email: r?.email, company_name: r?.company_name });

  /* ── Mobile OTP (2Factor via Zenia Fleets) ── */
  const sendOtp = () => run(async () => {
    const d = await rider("/auth/otp-login/request", { method: "POST", auth: false, body: { phone } });
    setStep("otp"); setOtp("");
    setGood(d.message || `Code sent by SMS to +91 ${phone}`);
  });

  const verifyOtp = () => run(async () => {
    const d = await rider("/auth/otp-login/verify", { method: "POST", auth: false, body: { phone, otp } });
    signIn(d.token, asProfile(d.rider));
  });

  /* ── Email + password ── */
  const loginPassword = () => run(async () => {
    try {
      const d = await rider("/auth/login", { method: "POST", auth: false, body: { email, password } });
      signIn(d.token, asProfile(d.rider));
    } catch (e) {
      if (e.code === "EMAIL_NOT_VERIFIED") { setErr("Please verify your email first — check your inbox for the code we sent."); return; }
      throw e;
    }
  });

  /* ── Sign up → create the account, then verify email + sign in ── */
  const startSignup = () => run(async () => {
    if (phone.length !== 10) throw new Error("Enter a valid 10-digit mobile number");
    if (!email) throw new Error("Enter your email address");
    if (!password || password.length < 6) throw new Error("Choose a password (at least 6 characters)");
    const name = [firstName, lastName].filter(Boolean).join(" ").trim();
    await rider("/auth/register", { method: "POST", auth: false, body: { name, email, phone, password } });
    setView("signin"); setMethod("password");
    setGood("Account created! Check your email for a verification code, then sign in below.");
  });

  /* ── Google ── */
  const startGoogle = () => run(async () => {
    if (!GOOGLE_CLIENT_ID) throw new Error("Google sign-in is being set up. Please use OTP or email for now.");
    // With a client id configured this hands off to Google Identity Services.
    const redirect = encodeURIComponent(window.location.origin + "/");
    const url =
      "https://accounts.google.com/o/oauth2/v2/auth" +
      `?client_id=${GOOGLE_CLIENT_ID}&redirect_uri=${redirect}` +
      "&response_type=token&scope=openid%20email%20profile&prompt=select_account";
    window.location.href = url;
  });

  const backToEnter = () => { setStep("enter"); setErr(""); setGood(""); pending.current = null; };

  /* ── copy ── */
  const heading =
    step === "otp" ? "Enter the code"
      : mode === "corporate" ? "Corporate sign in"
      : view === "signup" ? "Create your account"
      : "Welcome back";
  const sub =
    step === "otp" ? `We sent a 4-digit code to +91 ${phone}`
      : mode === "corporate" ? "For contracted businesses & enterprise fleets"
      : view === "signup" ? "Book faster and track every trip in one place"
      : "Sign in to see your trips, invoices and offers";

  return (
    <div className="authx">
      {/* ── left brand rail ── */}
      <aside className="authx__brand">
        <div className="authx__brandtop">
          <span className="authx__logopill">
            <img src="/brand/pulpit-wordmark.webp" alt="Pulpit Cabs — Supermarket of Rides" />
          </span>
        </div>

        <div className="authx__pitch">
          <h2>Every ride,<br/>one trusted account.</h2>
          <p>Outstation, local and rental cabs across India — with your fares, invoices and offers always in one place.</p>
        </div>

        <ul className="authx__trust">
          <li><b>4.7★</b><span>Rated by riders</span></li>
          <li><b>500+</b><span>Cities served</span></li>
          <li><b>24×7</b><span>Support desk</span></li>
        </ul>

        <div className="authx__road" aria-hidden="true">
          <span className="authx__cab">🚕</span>
        </div>
      </aside>

      {/* ── right panel ── */}
      <main className="authx__panel">
        <div className="authx__card rise">
          <div className="authx__logo authx__logo--mobile">
            <img src="/brand/pulpit-wordmark.webp" alt="Pulpit Cabs — Supermarket of Rides" />
          </div>

          {/* identity switch — the "big company" dual login */}
          <div className="authx__modes">
            <button className={mode === "rider" ? "on" : ""} onClick={() => { setMode("rider"); backToEnter(); }}>
              <span className="ic">👤</span> Rider
            </button>
            <button className={mode === "corporate" ? "on" : ""} onClick={() => { setMode("corporate"); backToEnter(); }}>
              <span className="ic">🏢</span> Corporate
            </button>
          </div>

          <div className="authx__head">
            <h1>{heading}</h1>
            <p>{sub}</p>
          </div>

          {err ? <div className="note note--bad">{err}</div> : null}
          {good && !err ? <div className="note note--good">{good}</div> : null}

          {/* ══════════════ CORPORATE ══════════════ */}
          {mode === "corporate" && (
            <form className="authx__corp" onSubmit={goCorporate}>
              <div className="authx__corpcard">
                <div className="authx__corpicon">🏢</div>
                <div>
                  <b>Contract & enterprise clients</b>
                  <span>Duty slips, monthly billing, GST invoices and dashboards for your account.</span>
                </div>
              </div>
              <Field
                label="Work email" type="email" required
                value={corpEmail} onChange={(e) => setCorpEmail(e.target.value)}
                placeholder="you@company.com"
                hint="We'll take you straight to your company's secure sign-in."
              />
              <button className="btn btn--primary btn--wide" type="submit">
                Continue to Corporate Sign-in →
              </button>
              <p className="authx__hint">
                Not a corporate client?{" "}
                <a href="#" onClick={(e) => { e.preventDefault(); setMode("rider"); }}>Sign in as a rider</a>
              </p>
            </form>
          )}

          {/* ══════════════ RIDER ══════════════ */}
          {mode === "rider" && step === "enter" && (
            <>
              {/* sign in / sign up */}
              <div className="authx__tabs">
                <button className={view === "signin" ? "on" : ""} onClick={() => { setView("signin"); reset(); }}>Sign in</button>
                <button className={view === "signup" ? "on" : ""} onClick={() => { setView("signup"); reset(); }}>Sign up</button>
              </div>

              {/* Google + divider (both views) */}
              <button className="authx__google" onClick={startGoogle} disabled={busy}>
                <GoogleGlyph /> Continue with Google
              </button>
              <div className="authx__or"><span>or</span></div>

              {view === "signin" && (
                <>
                  <div className="seg seg--wide" style={{ marginBottom: 16 }}>
                    <button className={method === "otp" ? "on" : ""} onClick={() => { setMethod("otp"); reset(); }}>Mobile OTP</button>
                    <button className={method === "password" ? "on" : ""} onClick={() => { setMethod("password"); reset(); }}>Email & password</button>
                  </div>

                  {method === "otp" && (
                    <form onSubmit={submit(sendOtp)}>
                      <Field
                        label="Mobile number"
                        inputMode="numeric"
                        required
                        maxLength={10}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                        placeholder="10-digit mobile"
                        hint="We'll text a 4-digit code to this number"
                      />
                      <button className="btn btn--primary btn--wide" disabled={busy || phone.length !== 10}>
                        {busy ? <span className="spin" /> : "Send OTP"}
                      </button>
                    </form>
                  )}

                  {method === "password" && (
                    <form onSubmit={submit(loginPassword)}>
                      <Field
                        label="Email address" type="email" required
                        value={email} onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                      />
                      <Field
                        label="Password"
                        right={<button type="button" className="authx__link" onClick={() => setShowPw(!showPw)}>{showPw ? "Hide" : "Show"}</button>}
                        type={showPw ? "text" : "password"} required
                        value={password} onChange={(e) => setPassword(e.target.value)}
                        placeholder="Your password"
                      />
                      <button className="btn btn--primary btn--wide" disabled={busy || !email || !password}>
                        {busy ? <span className="spin" /> : "Sign in"}
                      </button>
                    </form>
                  )}
                </>
              )}

              {view === "signup" && (
                <form onSubmit={submit(startSignup)}>
                  <div className="row2">
                    <Field label="First name" required value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="Rahul" />
                    <Field label="Last name" value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="Mehta" />
                  </div>
                  <Field
                    label="Mobile number" inputMode="numeric" required maxLength={10}
                    value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                    placeholder="10-digit mobile"
                  />
                  <Field label="Email address" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
                  <Field
                    label="Create a password"
                    right={<button type="button" className="authx__link" onClick={() => setShowPw(!showPw)}>{showPw ? "Hide" : "Show"}</button>}
                    type={showPw ? "text" : "password"} required minLength={6}
                    value={password} onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                  />
                  <button className="btn btn--primary btn--wide" disabled={busy || phone.length !== 10 || !firstName || !email || password.length < 6}>
                    {busy ? <span className="spin" /> : "Create account"}
                  </button>
                  <p className="authx__hint" style={{ marginTop: 12 }}>We'll email you a code to verify your account.</p>
                </form>
              )}
            </>
          )}

          {/* ══════════════ OTP STEP ══════════════ */}
          {mode === "rider" && step === "otp" && (
            <form onSubmit={submit(verifyOtp)}>
              <div className="field">
                <div className="field__top"><label>One-time code</label></div>
                <OtpBoxes value={otp} onChange={setOtp} len={4} />
              </div>
              <button className="btn btn--primary btn--wide" disabled={busy || otp.length < 4}>
                {busy ? <span className="spin" /> : "Verify & continue"}
              </button>
              <div className="authx__foot">
                Didn't get it? <a href="#" onClick={(e) => { e.preventDefault(); sendOtp(); }}>Resend</a>
                {" · "}<a href="#" onClick={(e) => { e.preventDefault(); backToEnter(); }}>Change number</a>
              </div>
            </form>
          )}

          <div className="authx__legal">
            By continuing you agree to Pulpit Cabs' <a href="https://pulpitcabs.com/terms" target="_blank" rel="noopener noreferrer">Terms</a> &amp; <a href="https://pulpitcabs.com/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
          </div>
        </div>
      </main>
    </div>
  );
}
