import React, { useState } from "react";
import { api } from "../api.js";
import { useAsync } from "../components/bits.jsx";

/**
 * Sign-in security (ported from Yug P0, 4d62b6c; platform-wide here).
 * Every console sign-in attempt for this company, who is locked right now, and
 * an unlock for admins. Five failed attempts in 30 minutes lock an account; the
 * company's admins get a WhatsApp / email / in-app alert when that happens.
 */
const REASON = {
  ok: ["ok", "Signed in"],
  bad_password: ["warn", "Wrong password"],
  unknown_email: ["warn", "Unknown email"],
  locked: ["bad", "Blocked: locked"],
  unlocked: ["info", "Unlocked by admin"],
};
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "");

export default function SettingsSecurity() {
  const q = useAsync(() => api("/settings/security/logins?limit=150"), []);
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const d = q.data || {};
  const rows = (d.attempts || []).filter((r) => filter === "all" || (filter === "failed" ? !r.ok && r.reason !== "unlocked" : r.ok));
  const failedToday = (d.attempts || []).filter((r) => !r.ok && r.reason !== "unlocked" && Date.now() - new Date(r.at).getTime() < 86400000).length;

  const unlock = async (email) => {
    setErr(""); setBusy(email);
    try { await api("/settings/security/unlock", { method: "POST", body: { email } }); setMsg(`${email} unlocked. They can sign in again now.`); q.reload(); setTimeout(() => setMsg(""), 4000); }
    catch (e) { setErr(e.message); } finally { setBusy(""); }
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Sign-in security</h1><div className="sub">Every console sign-in for this company. {d.max_fails || 5} failed attempts in {d.window_min || 30} minutes lock an account and alert the admins.</div></div>
        <button className="btn" onClick={() => q.reload()}>Refresh</button>
      </div>
      {err && <div className="error-note">{err}</div>}
      {msg && <div className="pill ok" style={{ marginBottom: 12 }}>{msg}</div>}

      <div className="kpi-row kpi-row--3" style={{ marginBottom: 16 }}>
        <div className="kpi"><div className="kpi__label">Locked now</div><div className="kpi__value">{(d.locked || []).length}</div><div className="kpi__foot">unlock below if it was your team</div></div>
        <div className="kpi"><div className="kpi__label">Failed in the last 24 hours</div><div className="kpi__value">{failedToday}</div><div className="kpi__foot">wrong password or unknown email</div></div>
        <div className="kpi"><div className="kpi__label">Attempts shown</div><div className="kpi__value">{(d.attempts || []).length}</div><div className="kpi__foot">latest first</div></div>
      </div>

      {(d.locked || []).length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Locked accounts</h3>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Account</th><th>Failed attempts</th><th></th></tr></thead>
            <tbody>{d.locked.map((email) => (
              <tr key={email}>
                <td><strong>{email}</strong></td>
                <td>{d.fails_by?.[email]} in the last {d.window_min} minutes</td>
                <td style={{ textAlign: "right" }}><button className="btn primary small" disabled={busy === email} onClick={() => unlock(email)}>{busy === email ? "Unlocking…" : "Unlock"}</button></td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="sub" style={{ marginTop: 8 }}>Only an admin can unlock. If you don't recognise the attempts, reset that user's password in Roles &amp; Access instead.</div>
        </div>
      )}

      <div className="card">
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, marginRight: "auto" }}>Sign-in log</h3>
          {[["all", "All"], ["failed", "Failed"], ["ok", "Successful"]].map(([k, l]) => (
            <button key={k} className={`chip${filter === k ? " on" : ""}`} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
        {q.loading && !q.data ? <div className="empty">Loading the sign-in log…</div> : !rows.length ? (
          <div className="empty">No sign-in attempts {filter === "all" ? "recorded yet" : `of this kind`}.</div>
        ) : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>When</th><th>Account</th><th>Result</th><th>Door</th><th>IP address</th></tr></thead>
            <tbody>{rows.map((r) => {
              const [tone, label] = REASON[r.reason] || [r.ok ? "ok" : "warn", r.reason || (r.ok ? "Signed in" : "Failed")];
              return (
                <tr key={r.id}>
                  <td>{when(r.at)}</td>
                  <td>{r.email}</td>
                  <td><span className={`pill ${tone}`}>{label}</span></td>
                  <td>{r.door === "platform" ? "Platform" : "Console"}</td>
                  <td className="mono">{r.ip || "unknown"}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
