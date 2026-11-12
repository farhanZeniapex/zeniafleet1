import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, setSession } from "../../api.js";
import { isControlHost } from "./host.js";
import { PLATFORM_HOST } from "./model.js";
import "./control.css";

/**
 * ZENIAFLEETS CONTROL sign-in. A separate door from the tenant console, in a
 * different colour and under a different name, so nobody who holds both
 * accounts has to read the URL to know which side they are on.
 *
 * The session lands in the PLATFORM realm (see api.js), so signing in here does
 * not disturb a tenant session already open in another tab.
 */
export default function ControlLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await api("/auth/platform_login", { method: "POST", body: { email, password } });
      setSession(res.token, res.user, "platform");
      navigate("/zenia");
    } catch (err) {
      setError(/\(4\d\d\)|invalid|incorrect|wrong/i.test(err.message)
        ? `${err.message}. Check your work email and password, then try again.`
        : err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="zlogin">
      <div className="zlogin__card">
        <div className="zlogin__mark">
          <img className="zlogin__logo" src="/brand/zeniafleets.svg" alt="" />
          <span>ZENIA<span className="accent">FLEETS</span></span>
        </div>
        <h1>ZeniaFleets Control</h1>
        <div className="zlogin__staff">For ZeniaFleets staff only</div>
        <div className="zlogin__sub">Sales, customers, pricing, onboarding and billing for every ZeniaFleets account.</div>

        {error && <div className="zlogin__err" role="alert">{error}</div>}

        <form onSubmit={submit}>
          <label className="zlogin__label" htmlFor="zc-login-email">Work email</label>
          <input id="zc-login-email" className="zlogin__input" type="email" value={email} autoComplete="username"
            placeholder="you@zeniafleets.com" onChange={(e) => setEmail(e.target.value)} autoFocus />

          <label className="zlogin__label" htmlFor="zc-login-password">Password</label>
          <input id="zc-login-password" className="zlogin__input" type="password" value={password} autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)} />

          <button className="zlogin__btn" disabled={busy || !email || !password}>
            {busy ? "Signing in" : "Sign in"}
          </button>
        </form>

        <div className="zlogin__foot">
          Run a fleet on ZeniaFleets? <a href={isControlHost() ? `https://${PLATFORM_HOST}/login` : "/login"}>Sign in to your fleet console</a>
        </div>
        <div className="zlogin__powered">Powered by ZeniaPex India Pvt Ltd</div>
      </div>
    </div>
  );
}
