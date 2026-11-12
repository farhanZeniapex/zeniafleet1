import React from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { Kpi } from "./_shared.jsx";

const KIND_LABEL = { city: "City", hub: "Hub", yard: "Yard" };
const KIND_PARENT = { city: null, hub: "city", yard: "hub" };
const kindTone = { city: "info", hub: "ok", yard: "muted" };

// flatten the tree once so we can offer parents and count kinds
function flatten(nodes, depth = 0, out = []) {
  for (const n of nodes || []) { out.push({ ...n, depth }); flatten(n.children, depth + 1, out); }
  return out;
}

export default function RentalLocations() {
  const q = useAsync(() => api("/rental/locations/tree"), []);
  const listQ = useAsync(() => api("/rental/locations"), []); // flat, for parent pickers
  const [edit, setEdit] = React.useState(null);   // location row or {kind} for new
  const [alloc, setAlloc] = React.useState(false);

  const tree = q.data?.tree || [];
  const flat = flatten(tree);
  const all = listQ.data?.locations || [];
  const count = (k) => all.filter((l) => l.kind === k).length;

  const reload = () => { q.reload?.(); listQ.reload?.(); };

  return (
    <>
      <div className="page-head">
        <div><h1>Locations</h1><div className="sub">City, Hub and Yard hierarchy. Vehicles, pricing and access are scoped to these locations.</div></div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" onClick={() => setAlloc(true)}>Allocation check</button>
          <button className="btn primary" onClick={() => setEdit({ kind: "city" })}>Add location</button>
        </div>
      </div>

      <div className="kpi-row" style={{ marginBottom: 16 }}>
        <Kpi value={count("city")} label="Cities" />
        <Kpi value={count("hub")} label="Hubs" />
        <Kpi value={count("yard")} label="Yards" />
        <Kpi value={all.filter((l) => l.active).length} label="Active" />
      </div>

      {q.loading && !flat.length ? <div className="empty">Loading…</div>
        : !flat.length ? <div className="empty">No locations yet. Start with a City (e.g. Ahmedabad), then add Hubs under it, then Yards under each Hub.</div>
        : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Location</th><th>Kind</th><th>Code</th><th>City / State</th><th>Contact</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {flat.map((l) => (
              <tr key={l.id}>
                <td style={{ paddingLeft: 12 + l.depth * 22 }}>
                  {l.depth > 0 && <span style={{ color: "#9aa7b4", marginRight: 6 }}>{"└"}</span>}
                  <strong>{l.name}</strong>
                </td>
                <td><span className={`pill ${kindTone[l.kind] || "muted"}`}>{KIND_LABEL[l.kind] || l.kind}</span></td>
                <td>{l.code || ""}</td>
                <td>{[l.city, l.state].filter(Boolean).join(", ") || ""}</td>
                <td>{l.contact_name || ""}{l.contact_phone ? ` · ${l.contact_phone}` : ""}</td>
                <td><span className={`pill ${l.active ? "ok" : "muted"}`}>{l.active ? "Active" : "Off"}</span></td>
                <td style={{ textAlign: "right" }}>
                  {l.kind !== "yard" && <button className="btn" onClick={() => setEdit({ kind: l.kind === "city" ? "hub" : "yard", parent_id: l.id, parent_name: l.name })} style={{ marginRight: 6 }}>+ {l.kind === "city" ? "Hub" : "Yard"}</button>}
                  <button className="btn" onClick={() => setEdit(all.find((x) => x.id === l.id) || l)}>Edit</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {edit && <LocationModal row={edit} all={all} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {alloc && <AllocationModal locations={all} onClose={() => setAlloc(false)} />}
    </>
  );
}

function LocationModal({ row, all, onClose, onSaved }) {
  const isNew = !row.id;
  const [kind, setKind] = React.useState(row.kind || "city");
  const [f, setF] = React.useState({
    name: row.name || "", code: row.code || "", parent_id: row.parent_id || "",
    address: row.address || "", city: row.city || "", state: row.state || "", pincode: row.pincode || "",
    contact_name: row.contact_name || "", contact_phone: row.contact_phone || "",
    active: row.active != null ? !!row.active : true,
  });
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  const needParent = KIND_PARENT[kind];
  const parentOptions = all.filter((l) => l.kind === needParent);

  async function save() {
    setErr(""); setBusy(true);
    try {
      const body = { ...f, kind, parent_id: needParent ? Number(f.parent_id) || null : null, active: f.active ? 1 : 0 };
      if (isNew) await api("/rental/locations", { method: "POST", body });
      else await api(`/rental/locations/${row.id}`, { method: "PATCH", body });
      onSaved();
    } catch (e) { setErr(e.message); setBusy(false); }
  }

  return (
    <Modal title={isNew ? "Add location" : `Edit ${row.name}`} onClose={onClose}
      actions={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></>}>
      {err && <div className="empty" style={{ color: "#c0392b", marginBottom: 10 }}>{err}</div>}
      <div className="rental-grid2">
        <label className="field">Kind
          <select value={kind} onChange={(e) => setKind(e.target.value)} disabled={!isNew}>
            <option value="city">City</option><option value="hub">Hub</option><option value="yard">Yard</option>
          </select>
        </label>
        {needParent && (
          <label className="field">Parent {needParent}
            <select value={f.parent_id} onChange={set("parent_id")}>
              <option value="">Select {needParent}…</option>
              {parentOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        <label className="field">Name<input value={f.name} onChange={set("name")} placeholder="Satellite Hub" /></label>
        <label className="field">Code<input value={f.code} onChange={set("code")} placeholder="AMD-SAT" /></label>
        <label className="field">City<input value={f.city} onChange={set("city")} /></label>
        <label className="field">State<input value={f.state} onChange={set("state")} /></label>
        <label className="field" style={{ gridColumn: "1 / -1" }}>Address<input value={f.address} onChange={set("address")} /></label>
        <label className="field">Contact name<input value={f.contact_name} onChange={set("contact_name")} /></label>
        <label className="field">Contact phone<input value={f.contact_phone} onChange={set("contact_phone")} /></label>
        <label className="field" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <input type="checkbox" checked={f.active} onChange={set("active")} style={{ width: "auto" }} /> Active
        </label>
      </div>
    </Modal>
  );
}

const PRIORITIES = [
  { v: "same_location_first", label: "Same location first" },
  { v: "least_used", label: "Least used (spread wear)" },
  { v: "longest_idle", label: "Longest idle" },
  { v: "owner_priority", label: "Fleet-owned first" },
];

function AllocationModal({ locations, onClose }) {
  const now = new Date();
  const iso = (d) => new Date(d).toISOString().slice(0, 16);
  const [f, setF] = React.useState({
    location_id: "", priority: "same_location_first",
    pickup_at: iso(now.getTime() + 3600000), return_at: iso(now.getTime() + 4 * 86400000),
  });
  const [res, setRes] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function run() {
    setErr(""); setBusy(true); setRes(null);
    try {
      const r = await api("/rental/allocation", { method: "POST", body: {
        location_id: f.location_id ? Number(f.location_id) : null,
        pickup_at: new Date(f.pickup_at).toISOString(), return_at: new Date(f.return_at).toISOString(),
        priority: f.priority,
      } });
      setRes(r);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }

  return (
    <Modal title="Allocation check" wide onClose={onClose}
      actions={<><button className="btn" onClick={onClose}>Close</button><button className="btn primary" disabled={busy} onClick={run}>{busy ? "Finding…" : "Find vehicles"}</button></>}>
      <div className="sub" style={{ marginBottom: 10 }}>Ranked candidate vehicles for a location and window. Available vehicles rank first; the rest show why they are held.</div>
      <div className="rental-grid2">
        <label className="field">Location
          <select value={f.location_id} onChange={set("location_id")}>
            <option value="">All locations</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{" ".repeat((l.kind === "hub" ? 1 : l.kind === "yard" ? 2 : 0) * 2)}{l.name} ({l.kind})</option>)}
          </select>
        </label>
        <label className="field">Priority
          <select value={f.priority} onChange={set("priority")}>{PRIORITIES.map((p) => <option key={p.v} value={p.v}>{p.label}</option>)}</select>
        </label>
        <label className="field">Pickup<input type="datetime-local" value={f.pickup_at} onChange={set("pickup_at")} /></label>
        <label className="field">Return<input type="datetime-local" value={f.return_at} onChange={set("return_at")} /></label>
      </div>
      {err && <div className="empty" style={{ color: "#c0392b", marginTop: 10 }}>{err}</div>}
      {res && (
        <div style={{ marginTop: 14 }}>
          <div className="sub" style={{ marginBottom: 6 }}>{res.count} in pool · {res.candidates.filter((c) => c.available).length} available</div>
          {!res.candidates.length ? <div className="empty">No vehicles are configured under this location.</div> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Vehicle</th><th>Class</th><th>Home</th><th>Owner</th><th>Rate/day</th><th>Status</th></tr></thead>
              <tbody>
                {res.candidates.map((c) => (
                  <tr key={c.vehicle_id} style={{ opacity: c.available ? 1 : 0.55 }}>
                    <td><strong>{c.registration_number}</strong><div className="sub">{c.brand_model}</div></td>
                    <td>{c.vehicle_class || ""}</td>
                    <td>{c.home_location || ""}{c.location_match === "exact" ? " ·exact" : ""}</td>
                    <td>{c.is_fleet_owned ? "Fleet" : "Host"}</td>
                    <td>{c.daily_rate != null ? "₹" + Number(c.daily_rate).toLocaleString("en-IN") : "no plan"}</td>
                    <td>{c.available ? <span className="pill ok">Available</span> : <span className="pill bad" title={c.reason}>{c.reason || "held"}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      )}
    </Modal>
  );
}
