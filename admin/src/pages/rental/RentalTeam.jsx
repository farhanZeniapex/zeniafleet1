import React from "react";
import { api } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { StatCard, StatGrid, Button, Badge, Avatar, EmptyState, Skeleton, Callout } from "../../components/ui.jsx";
import { toast } from "../../components/toast.jsx";
import Icon from "../../icons.jsx";

const roleLabel = (u) => (u.role_key || u.role || "").replace(/rental_/g, "").replace(/_/g, " ");

export default function RentalTeam() {
  const q = useAsync(() => api("/rental/team"), []);
  const lq = useAsync(() => api("/rental/locations"), []);
  const [add, setAdd] = React.useState(false);
  const [scope, setScope] = React.useState(null);
  const team = q.data?.team || [];
  const locations = lq.data?.locations || [];
  const supervisors = team.filter((u) => (u.role_key || "").includes("supervisor"));
  const admins = team.filter((u) => /owner|admin/.test(u.role_key || u.role || ""));
  const loading = q.loading && !q.data;
  return (
    <>
      <div className="page-head">
        <div><h1>Team &amp; Access</h1><div className="sub">Operations staff and the locations each supervisor can work. A supervisor sees only their locations; the API enforces it.</div></div>
        <div className="page-head__actions"><Button primary icon="userPlus" onClick={() => setAdd(true)}>Add supervisor</Button></div>
      </div>
      <StatGrid cols={4}>
        <StatCard label="Team members" value={team.length} icon="users" tone="brand" loading={loading} />
        <StatCard label="Administrators" value={admins.length} icon="shield" tone="ink" sub="see every location" loading={loading} />
        <StatCard label="Location supervisors" value={supervisors.length} icon="pin" tone="info" sub="scoped by location" loading={loading} />
        <StatCard label="Locations" value={locations.length} icon="building" tone="ok" sub="cities, hubs and yards" loading={loading} />
      </StatGrid>
      {loading ? <Skeleton rows={4} /> : !team.length ? <EmptyState icon="users" title="No team members yet" action={<Button primary icon="userPlus" onClick={() => setAdd(true)}>Add supervisor</Button>} /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Member</th><th>Role</th><th>Locations</th><th></th></tr></thead>
          <tbody>
            {team.map((u) => (
              <tr key={u.id}>
                <td><div className="tbl-user"><Avatar name={u.name} ink={/owner|admin/.test(u.role_key || u.role || "")} /><div><b>{u.name}</b><small>{u.email}</small></div></div></td>
                <td><Badge tone={/owner|admin/.test(u.role_key || u.role || "") ? "ink" : /supervisor/.test(u.role_key || "") ? "info" : "muted"} style={{ textTransform: "capitalize" }}>{roleLabel(u) || "staff"}</Badge></td>
                <td>{u.locations.length ? <div className="chiprow" style={{ gap: 4 }}>{u.locations.map((l) => <span key={l.id} className="pill tiny"><Icon name="pin" size={10} />{l.name}</span>)}</div> : <span className="sub">All locations</span>}</td>
                <td className="u-right"><Button small icon="pin" onClick={() => setScope(u)}>Locations</Button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {add && <AddModal locations={locations} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); q.reload?.(); toast.ok("Login created", "Hand over the temporary password in person"); }} />}
      {scope && <ScopeModal user={scope} locations={locations} onClose={() => setScope(null)} onSaved={() => { setScope(null); q.reload?.(); toast.ok("Locations updated"); }} />}
    </>
  );
}

function LocationChips({ locations, selected, onToggle }) {
  return (
    <div className="chiprow">
      {locations.map((l) => (
        <button key={l.id} type="button" className={`chip ${selected.includes(l.id) ? "on" : ""}`} onClick={() => onToggle(l.id)}>
          {selected.includes(l.id) && <Icon name="checkSmall" size={12} strokeWidth={2.6} />}{l.name}<span style={{ opacity: .7, fontWeight: 500 }}>{l.kind}</span>
        </button>
      ))}
    </div>
  );
}

function AddModal({ locations, onClose, onSaved }) {
  const [f, setF] = React.useState({ name: "", email: "", phone: "", password: "", location_ids: [] });
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const toggle = (id) => setF((s) => ({ ...s, location_ids: s.location_ids.includes(id) ? s.location_ids.filter((x) => x !== id) : [...s.location_ids, id] }));
  async function save() { setErr(""); setBusy(true); try { await api("/rental/team", { method: "POST", body: f }); onSaved(); } catch (e) { setErr(e.message); setBusy(false); } }
  return (
    <Modal title="Add supervisor" onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button primary icon="userPlus" busy={busy} disabled={!f.name || !f.email || !f.password} onClick={save}>Create login</Button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="rental-grid2">
        <label className="field">Name<input value={f.name} onChange={set("name")} /></label>
        <label className="field">Phone<input value={f.phone} onChange={set("phone")} inputMode="numeric" /></label>
        <label className="field">Email (login)<input type="email" value={f.email} onChange={set("email")} /></label>
        <label className="field">Temporary password<input value={f.password} onChange={set("password")} className="mono" /><div className="field-hint">They change it from My profile</div></label>
      </div>
      <div style={{ marginTop: 14 }}>
        <div className="eyebrow" style={{ marginBottom: 8 }}>Locations this supervisor can work</div>
        <LocationChips locations={locations} selected={f.location_ids} onToggle={toggle} />
        <div className="sub" style={{ marginTop: 8 }}>{f.location_ids.length ? `${f.location_ids.length} selected` : "None selected: they can work every location"}</div>
      </div>
    </Modal>
  );
}

function ScopeModal({ user, locations, onClose, onSaved }) {
  const [sel, setSel] = React.useState(user.locations.map((l) => l.id));
  const [busy, setBusy] = React.useState(false);
  const toggle = (id) => setSel((s) => s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
  async function save() { setBusy(true); try { await api(`/rental/team/${user.id}/locations`, { method: "POST", body: { location_ids: sel } }); onSaved(); } catch (e) { toast.bad("Could not save", e.message); } finally { setBusy(false); } }
  return (
    <Modal title={<span className="mh"><Avatar name={user.name} /><span>{user.name}<small>Location scope</small></span></span>} onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button primary icon="checkSmall" busy={busy} onClick={save}>Save</Button></>}>
      <Callout icon="info">No selection means this person can work every location. Pick specific hubs to restrict what they see.</Callout>
      <div style={{ marginTop: 14 }}><LocationChips locations={locations} selected={sel} onToggle={toggle} /></div>
    </Modal>
  );
}
