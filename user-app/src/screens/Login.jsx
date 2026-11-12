import React, { useEffect, useRef, useState } from "react";
import { requestOtp, verifyOtp } from "../api.js";
import { toRoles } from "../session.js";

// Two-step phone login against the unified resolver door. Step 1 sends one OTP;
// step 2 verifies it and hands back every USER-app role the number owns. If the
// number is only a driver/vendor, we say so and point at the partner app rather
// than failing silently.
export default function Login({ onSignedIn }) {
  const [step, setStep] = useState("phone"); // phone | otp
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [ttl, setTtl] = useState(0);
  const otpRef = useRef(null);

  useEffect(() => { if (step === "otp" && otpRef.current) otpRef.current.focus(); }, [step]);
  useEffect(() => { if (ttl <= 0) return; const t = setTimeout(() => setTtl(ttl - 1), 1000); return () => clearTimeout(t); }, [ttl]);

  const send = async (e) => {
    e && e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const r = await requestOtp(phone.trim());
      setStep("otp"); setOtp(""); setTtl(r.ttl_secs || 300);
      // In production this arrives by SMS. In the demo environment the API is
      // configured to surface the code here so you can sign in on stage.
      setNote(r.debug_otp ? `Demo code (SMS in production): ${r.debug_otp}` : "");
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const verify = async (e) => {
    e && e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const resp = await verifyOtp(phone.trim(), otp.trim());
      const { roles, hasPartner } = toRoles(resp);
      if (roles.length === 0) {
        setErr(hasPartner
          ? "This number is registered on the driver / partner app, not here. Open the Partner app to sign in."
          : "No account is registered on this number yet.");
        setBusy(false);
        return;
      }
      onSignedIn(phone.trim(), roles);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="auth">
      <div className="auth-card">
        <div className="brand">
          <div className="brand-mark">ZF</div>
          <div className="brand-name">ZeniaFleets</div>
        </div>

        {step === "phone" ? (
          <form onSubmit={send} className="auth-body">
            <h1>Sign in</h1>
            <p className="muted">Enter your mobile number. We will recognise your account and open the right home.</p>
            <label className="field">
              <span>Mobile number</span>
              <div className="phone-input">
                <span className="cc">+91</span>
                <input inputMode="numeric" autoComplete="tel" placeholder="98765 43210"
                  value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={14} autoFocus />
              </div>
            </label>
            {err && <div className="err">{err}</div>}
            <button className="primary" disabled={busy || phone.replace(/\D/g, "").length < 10}>
              {busy ? "Sending…" : "Send code"}
            </button>
          </form>
        ) : (
          <form onSubmit={verify} className="auth-body">
            <h1>Enter the code</h1>
            <p className="muted">Sent to +91 {phone}. <button type="button" className="link" onClick={() => { setStep("phone"); setErr(""); setNote(""); }}>Change</button></p>
            <label className="field">
              <span>6-digit or 4-digit code</span>
              <input ref={otpRef} inputMode="numeric" autoComplete="one-time-code" placeholder="••••"
                className="otp" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} maxLength={6} />
            </label>
            {note && <div className="note">{note}</div>}
            {err && <div className="err">{err}</div>}
            <button className="primary" disabled={busy || otp.length < 4}>{busy ? "Checking…" : "Verify"}</button>
            <button type="button" className="link resend" disabled={ttl > 0 || busy} onClick={send}>
              {ttl > 0 ? `Resend in ${ttl}s` : "Resend code"}
            </button>
          </form>
        )}
      </div>
      <div className="auth-foot">One number, every service. Powered by ZeniaPex.</div>
    </div>
  );
}
