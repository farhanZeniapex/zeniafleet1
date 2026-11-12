import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync, MOBILE_LABEL, only10 } from "../../components/bits.jsx";
import { Pill } from "./coreui.jsx";

const WS_TONE = {
  fleet_ops: "#0d9488", corporate: "#7c3aed", corporate_live: "#2563eb",
  gov_contracts: "#1e3a8a", vehicle_rental: "#ea580c", enterprise_core: "#0f766e",
};

/**
 * Roles & Access: the ENFORCED grant matrix.
 *
 * Before Phase C this screen printed a hardcoded array that nothing read.
 * Every cell is now a row in `role_grants`, and the API checks it on every
 * request: clicking a cell changes what that role's users can open on their
 * very next call, without a re-login.
 */
export default function CoreRoles() {
  const { loading, data, error, reload } = useAsync(() => api("/core/roles"), []);
  const usersQ = useAsync(() => api("/core/users"), []);
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState("");
  const [wsFilter, setWsFilter] = useState("all");
  // ?add=1 → arrive with the new-user form already open (profile dialog shortcut).
  // Seed from the param (survives StrictMode double-mount) then clear the URL.
  const [params, setParams] = useSearchParams();
  const [addingUser, setAddingUser] = useState(() => params.get("add") === "1");
  useEffect(() => {
    if (params.get("add") === "1") setParams({}, { replace: true });
  }, []); // eslint-disable-line

  const say = (m) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? "" : t)), 3000); };

  const patchUser = async (u, body, doneMsg) => {
    try {
      await api(`/core/users/${u.id}`, { method: "PATCH", body });
      say(doneMsg);
      usersQ.reload(); reload(); // role user-counts in the matrix header shift too
    } catch (e) { say(e.message); }
  };

  const deleteUser = async (u) => {
    if (!window.confirm(`Delete ${u.name} (${u.email})?\n\nThis removes the account for good: they can no longer sign in and the row is gone. Use Deactivate instead if you only want to block access.`)) return;
    try {
      await api(`/core/users/${u.id}`, { method: "DELETE" });
      say(`${u.name} deleted`);
      usersQ.reload(); reload();
    } catch (e) { say(e.message); }
  };

  const toggle = async (role, mod, on) => {
    const id = `${role.key}:${mod.key}`;
    setBusy(id);
    try {
      await api(`/core/roles/${role.key}/grants`, { method: "PATCH", body: { module_key: mod.key, on } });
      say(`${role.label} ${on ? "granted" : "lost"} ${mod.label}`);
      reload();
    } catch (e) { say(e.message); }
    setBusy("");
  };

  if (loading) return <div className="empty">Loading roles…</div>;
  if (error) return <div className="error-note">{error}</div>;

  const workspaces = [...new Set(data.modules.map((m) => m.workspace))];
  const modules = wsFilter === "all" ? data.modules : data.modules.filter((m) => m.workspace === wsFilter);

  return (
    <div className="core">
      <div className="core__crumb">Enterprise Core · Roles &amp; Access</div>
      <div className="page-head core__head">
        <div>
          <h1>Roles &amp; Access</h1>
          <div className="sub">
            Live permissions: a change here takes effect on that role's next API call
          </div>
        </div>
        <button className="btn" onClick={async () => {
          const label = window.prompt("Name the new role (e.g. Government Desk):");
          if (!label) return;
          const sub = window.prompt("One line on what this role does (optional):") || "";
          try {
            await api("/core/roles", { method: "POST", body: { label, sub } });
            reload();
          } catch (e) { window.alert(e.message); }
        }}>+ New role</button>
      </div>

      <div className="core__toolbar">
        <div className="core__pills">
          <button className={`fpill ${wsFilter === "all" ? "active" : ""}`} onClick={() => setWsFilter("all")}>
            All modules ({data.modules.length})
          </button>
          {workspaces.map((w) => (
            <button key={w} className={`fpill ${wsFilter === w ? "active" : ""}`}
              style={wsFilter === w ? { borderColor: WS_TONE[w], color: WS_TONE[w] } : undefined}
              onClick={() => setWsFilter(w)}>
              {data.workspaces[w] || w} ({data.modules.filter((m) => m.workspace === w).length})
            </button>
          ))}
        </div>
      </div>

      <div className="ccard">
        <div className="ccard__head">
          <div>
            <div className="ccard__title">Console users <span className="cmut" style={{ fontWeight: 400 }}>· {(usersQ.data?.users || []).length}</span></div>
            <div className="ccard__sub">Who can sign in: assigning the role IS the permission grant; its matrix row applies on their next call</div>
          </div>
          <button className="btn" onClick={() => setAddingUser(true)}>+ Add user</button>
        </div>
        <div className="table-wrap">
          <table className="ctable">
            <thead><tr><th>User</th><th>Email (login id)</th><th>Phone</th><th>Role → permissions</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {(usersQ.data?.users || []).map((u) => (
                <tr key={u.id} style={u.active ? undefined : { opacity: .55 }}>
                  <td><b>{u.name}</b>{u.me && <span className="cmut"> · you</span>}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{u.email}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{u.phone || "-"}</td>
                  <td>
                    <select className="input" style={{ height: 32, padding: "0 8px", fontSize: 12.5 }}
                      value={u.role_key || ""}
                      onChange={(e) => patchUser(u, { role_key: e.target.value }, `${u.name} → ${e.target.selectedOptions[0].textContent}`)}>
                      {!u.role_key && <option value="">- no role -</option>}
                      {(usersQ.data?.roles || []).map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                    </select>
                  </td>
                  <td><Pill tone={u.active ? "ok" : "warn"}>{u.active ? "Active" : "Deactivated"}</Pill></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn ghost small" onClick={() => {
                      const pw = window.prompt(`New password for ${u.name} (min 8 chars): you hand it over yourself:`);
                      if (pw) patchUser(u, { new_password: pw }, `Password reset for ${u.name}: hand it over.`);
                    }}>Reset password</button>
                    {!u.me && (
                      <button className="btn ghost small" style={{ marginLeft: 6 }}
                        onClick={() => patchUser(u, { active: !u.active }, `${u.name} ${u.active ? "deactivated" : "reactivated"}`)}>
                        {u.active ? "Deactivate" : "Reactivate"}
                      </button>
                    )}
                    {!u.me && (
                      <button className="btn ghost small" style={{ marginLeft: 6, color: "#dc2626", borderColor: "#f0b4b4" }}
                        onClick={() => deleteUser(u)}>
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!(usersQ.data?.users || []).length && (
                <tr><td colSpan="6" className="cmut">{usersQ.loading ? "Loading users…" : "No users yet."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ccard">
        <div className="ccard__head">
          <div>
            <div className="ccard__title">Access matrix</div>
            <div className="ccard__sub">Click a cell to grant or revoke. Only modules this tenant has purchased are listed.</div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="ctable rolematrix">
            <thead>
              <tr>
                <th style={{ minWidth: 220 }}>Module</th>
                {data.roles.map((r) => (
                  <th key={r.key} className="rolematrix__mod" title={r.sub}>
                    {r.label}
                    <div className="rolematrix__sub">
                      {r.users} user{r.users === 1 ? "" : "s"}
                      {!r.is_admin && r.users === 0 && (
                        <>
                          {" · "}
                          <span style={{ cursor: "pointer", color: "var(--bad, #b91c1c)" }} title="Remove this role"
                            onClick={async () => {
                              if (!window.confirm(`Remove the role "${r.label}"? Its grants go with it.`)) return;
                              try { await api(`/core/roles/${r.key}`, { method: "DELETE" }); reload(); }
                              catch (e) { window.alert(e.message); }
                            }}>
                            remove
                          </span>
                        </>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {modules.map((m) => (
                <tr key={m.key}>
                  <td>
                    <span className="ccell">
                      <span className="ccell__t strong">{m.label}</span>
                      <span className="ccell__s">
                        {data.workspaces[m.workspace] || m.workspace}{m.group ? ` · ${m.group}` : ""}
                      </span>
                    </span>
                  </td>
                  {data.roles.map((r) => {
                    const on = r.grants.includes(m.key);
                    const id = `${r.key}:${m.key}`;
                    return (
                      <td key={r.key} className="rolematrix__cell">
                        <button
                          className={`grantcell ${on ? "grantcell--on" : ""}`}
                          disabled={r.is_admin || busy === id}
                          title={r.is_admin ? `${r.label} always has full access` : on ? "Granted: click to revoke" : "Not granted: click to grant"}
                          onClick={() => toggle(r, m, !on)}
                        >
                          {busy === id ? "…" : on ? "✓" : "·"}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
              {!modules.length && (
                <tr><td colSpan={data.roles.length + 1} className="cmut">No modules in this workspace</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ccard">
        <div className="ccard__head">
          <div className="ccard__title">Roles</div>
          <div className="ccard__sub">Effective access is always the tenant's plan ∩ the role's grants</div>
        </div>
        <div className="table-wrap">
          <table className="ctable">
            <thead><tr><th>Role</th><th>Scope</th><th>Modules granted</th><th>Users</th><th>Status</th></tr></thead>
            <tbody>
              {data.roles.map((r) => (
                <tr key={r.key}>
                  <td><b>{r.label}</b><div className="cmut mono">{r.key}</div></td>
                  <td>{r.sub}</td>
                  <td className="mono">{r.is_admin ? `all ${data.modules.length}` : r.grants.length}</td>
                  <td className="mono">{r.users}</td>
                  <td><Pill tone={r.is_admin ? "info" : "ok"}>{r.is_admin ? "Full access" : "Scoped"}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="core__note">
          <b>Super Admin cannot be edited.</b> It bypasses the matrix on purpose: if a grant
          change ever locks everyone out of this screen, that role is the way back in.
        </div>
      </div>

      {addingUser && (
        <AddUser roles={usersQ.data?.roles || []}
          onDone={() => { setAddingUser(false); usersQ.reload(); reload(); say("User created: hand over the password you set."); }}
          onClose={() => setAddingUser(false)} />
      )}

      {toast && <div className="ctoast">{toast}</div>}
    </div>
  );
}

/** New console user: you set the password here and hand it over yourself:
 * Zenia never generates one, because a generated one would have to travel
 * back through this screen to reach the person. */
function AddUser({ roles, onDone, onClose }) {
  const [v, setV] = useState({ name: "", email: "", phone: "", password: "", role_key: roles.find((r) => !r.is_admin)?.key || "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => {
    setBusy(true); setErr("");
    try { await api("/core/users", { method: "POST", body: v }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>Add user</h2>
        <div className="gmodal__sub">The role decides everything they can open: its row in the matrix above is their permission set</div>
        <div className="gform">
          <label>Name<input className="input" value={v.name} onChange={set("name")} /></label>
          <label>Email · the login id<input className="input" type="email" value={v.email} onChange={set("email")} /></label>
          <label>{MOBILE_LABEL} · for notifications<input className="input" inputMode="numeric" maxLength={10} placeholder="10-digit mobile" value={v.phone} onChange={(e) => setV({ ...v, phone: only10(e.target.value) })} /></label>
          <label>Role → permissions
            <select className="input" value={v.role_key} onChange={set("role_key")}>
              {roles.map((r) => <option key={r.key} value={r.key}>{r.label}{r.is_admin ? ": full access" : ""}</option>)}
            </select>
          </label>
          <label>Initial password (min 8): you hand it over
            <input className="input" type="text" autoComplete="off" value={v.password} onChange={set("password")} />
          </label>
        </div>
        {err && <div className="error-note" style={{ marginTop: 8 }}>{err}</div>}
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || !v.name || !v.email || v.password.length < 8 || !v.role_key} onClick={save}>
            {busy ? "Creating…" : "Create user"}
          </button>
        </div>
      </div>
    </div>
  );
}
