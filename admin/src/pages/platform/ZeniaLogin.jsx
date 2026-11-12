import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, setSession } from "../../api.js";

/**
 * ZENIA STAFF SIGN-IN: a separate door from the tenant console.
 *
 * Deliberately a different colour and a different name from the operator login.
 * Someone who has both accounts should never have to read the URL to know which
 * side they are on: this console shows every customer's commercial terms, and
 * "which console am I in" is not a question worth getting wrong.
 *
 * The session lands in the PLATFORM realm (see api.js), so signing in here does
 * not disturb a tenant session already open in another tab.
 */
export default function ZeniaLogin() {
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
      setError(err.message);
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
        <h1>Platform Console</h1>
        <div className="zlogin__sub">
          Staff access: plan catalogue, tenant subscriptions and platform billing
        </div>

        {error && <div className="zlogin__err">{error}</div>}

        <form onSubmit={submit}>
          <label className="zlogin__label">Work email</label>
          <input className="zlogin__input" type="email" value={email} autoComplete="username"
            placeholder="you@zenia.local" onChange={(e) => setEmail(e.target.value)} />

          <label className="zlogin__label">Password</label>
          <input className="zlogin__input" type="password" value={password} autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)} />

          <button className="zlogin__btn" disabled={busy || !email || !password}>
            {busy ? "Signing in…" : "Sign in to Zenia"}
          </button>
        </form>

        <div className="zlogin__foot">
          Operating a fleet? <a href="/login">Sign in to your fleet console</a>
        </div>
        <div className="zlogin__powered">Powered by ZeniaPex India Pvt Ltd</div>
      </div>
    </div>
  );
}
