import AuthImg from "../../components/AuthImg.jsx";
import React from "react";
import { api, apiUpload } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import Icon from "../../icons.jsx";
import { CarCard, CarArt, Plate, carClass, classLabel } from "../../components/car.jsx";
import { Kpi, fmtDate, fmtDateTime, rupees } from "./_shared.jsx";

const obTone = { draft: "muted", in_progress: "warn", ready_for_review: "info", approved: "info", listed: "ok", rejected: "bad" };
const verTone = { pending: "muted", submitted: "warn", in_review: "info", cleared: "ok", rejected: "bad" };
const incTone = { open: "bad", investigating: "warn", resolved: "ok", closed: "muted" };
const sevTone = { minor: "muted", moderate: "warn", major: "bad", critical: "bad" };

export default function RentalCompliance() {
  const [tab, setTab] = React.useState("onboarding");
  const [mode, setMode] = React.useState(() => localStorage.getItem("zf_fleet_mode") || "cards");
  const fleetQ = useAsync(() => api("/rental/vehicles"), []);
  const fleetBy = React.useMemo(() => Object.fromEntries((fleetQ.data?.vehicles || []).map((v) => [v.vehicle_id, v])), [fleetQ.data]);
  const ob = useAsync(() => api("/rental/vehicle-onboarding"), []);
  const vers = useAsync(() => api("/rental/verifications"), []);
  const incs = useAsync(() => api("/rental/incidents"), []);
  const [checklist, setChecklist] = React.useState(null);
  const [addVeh, setAddVeh] = React.useState(false);
  const [newVer, setNewVer] = React.useState(false);
  const [newInc, setNewInc] = React.useState(false);
  const [damageBk, setDamageBk] = React.useState("");
  const [showDamage, setShowDamage] = React.useState(false);

  const rows = ob.data?.onboarding || [];
  const verifications = vers.data?.verifications || [];
  const incidents = incs.data?.incidents || [];
  const listed = rows.filter((r) => r.status === "listed" || r.listed).length;
  const pending = rows.filter((r) => r.status !== "listed" && !r.listed).length;
  const openInc = incidents.filter((i) => i.status === "open" || i.status === "investigating").length;

  return (
    <>
      <div className="page-head">
        <div><h1>Onboarding &amp; Compliance</h1><div className="sub">Gated 9-step onboarding with RC, insurance, PUC, permit and the stamped photo set. Document expiry, verification and incidents.</div></div>
        <div className="page-head__actions">
          {tab === "onboarding" && <button className="btn primary" onClick={() => setAddVeh(true)}><Icon name="plus" size={16} />Add vehicle to rental</button>}
          {tab === "verifications" && <button className="btn primary" onClick={() => setNewVer(true)}><Icon name="plus" size={16} />New verification</button>}
          {tab === "incidents" && <button className="btn primary" onClick={() => setNewInc(true)}><Icon name="plus" size={16} />Log incident</button>}
        </div>
      </div>

      <div className="kpi-row kpi-row--4">
        <Kpi value={listed} label="Listed" icon="checkCircle" tone="ok" sub="bookable cars" />
        <Kpi value={pending} label="In onboarding" icon="clock" tone={pending ? "warn" : "ink"} sub="checklist not yet complete" />
        <Kpi value={verifications.filter((v) => v.status !== "cleared" && v.status !== "rejected").length} label="Verifications pending" icon="shield" tone="info" sub="police, background, DL, address" />
        <Kpi value={openInc} label="Open incidents" icon="alert" tone={openInc ? "bad" : "ink"} sub="damage, breakdown, challan" />
      </div>

      <div className="tabs">
        {[["onboarding", "Onboarding", rows.length, "car"], ["verifications", "Verifications", verifications.length, "shield"], ["incidents", "Incidents", incidents.length, "alert"], ["damage", "Damage map", null, "map"]].map(([k, l, n, ic]) => (
          <button key={k} className={`ph-chip ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}><Icon name={ic} size={14} />{l}{n != null && <span className="n">{n}</span>}</button>
        ))}
      </div>

      {tab === "onboarding" && (
        !rows.length ? <div className="empty-state"><span className="empty-state__ic"><Icon name="car" size={24} /></span><b>No vehicles in the rental fleet yet</b><p>Bring one of your fleet vehicles in, then open its checklist to upload photos and documents.</p><button className="btn primary" onClick={() => setAddVeh(true)}><Icon name="plus" size={16} />Add vehicle to rental</button></div> : (
        <>
          <div className="u-between" style={{ marginBottom: 12 }}>
            <div className="sub">{rows.length} car{rows.length === 1 ? "" : "s"} in the rental fleet · {listed} listed</div>
            <div className="seg seg--sm">
              <button type="button" className={`seg__btn ${mode === "cards" ? "on" : ""}`} onClick={() => { setMode("cards"); localStorage.setItem("zf_fleet_mode", "cards"); }}><Icon name="grid" size={14} />Cards</button>
              <button type="button" className={`seg__btn ${mode === "list" ? "on" : ""}`} onClick={() => { setMode("list"); localStorage.setItem("zf_fleet_mode", "list"); }}><Icon name="rows" size={14} />List</button>
            </div>
          </div>
          {mode === "cards" ? (
            <div className="car-grid">
              {rows.map((r) => {
                const v = { ...(fleetBy[r.vehicle_id] || {}), ...r };
                const st = r.status || "draft";
                return (
                  <CarCard key={r.vehicle_id} v={v} status={r.listed ? "Listed" : st.replace(/_/g, " ")} statusTone={r.listed ? "ok" : (obTone[st] || "muted")}
                    sub={r.listed ? "bookable" : "onboarding " + st.replace(/_/g, " ")}
                    rate={v.daily_rate ? rupees(v.daily_rate) : null}
                    actions={<><button className="btn small" onClick={() => setChecklist(r.vehicle_id)}><Icon name="check" size={14} />Checklist</button></>} />
                );
              })}
            </div>
          ) : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Vehicle</th><th>Class</th><th>Status</th><th>Listed</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.vehicle_id}>
                <td><div className="tbl-user"><CarArt cls={fleetBy[r.vehicle_id] || r} width={48} /><div><b>{r.brand_model || "Vehicle #" + r.vehicle_id}</b><small><Plate no={r.registration_number} size="sm" /></small></div></div></td>
                <td><span className="pill">{classLabel(carClass(fleetBy[r.vehicle_id] || r))}</span></td>
                <td><span className={`pill ${obTone[r.status] || "muted"}`}>{r.status.replace(/_/g, " ")}</span></td>
                <td>{r.listed ? <span className="pill ok dot">Yes</span> : <span className="pill muted">No</span>}</td>
                <td className="u-right"><button className="btn small" onClick={() => setChecklist(r.vehicle_id)}><Icon name="check" size={14} />Checklist</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
          )}
        </>
      ))}

      {tab === "verifications" && (
        <>
          {!verifications.length ? <div className="empty-state"><span className="empty-state__ic"><Icon name="shield" size={24} /></span><b>No verifications yet</b><p>Police, background, DL and address checks appear here.</p></div> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Subject</th><th>Kind</th><th>Ref</th><th>Status</th><th>Updated</th><th></th></tr></thead>
              <tbody>
                {verifications.map((v) => (
                  <tr key={v.id}>
                    <td>{v.subject_type} #{v.subject_id}</td>
                    <td>{v.kind}</td>
                    <td>{v.ref_no || ""}</td>
                    <td><span className={`pill ${verTone[v.status] || "muted"}`}>{v.status.replace(/_/g, " ")}</span></td>
                    <td>{fmtDate(v.updated_at)}</td>
                    <td style={{ textAlign: "right" }}>
                      {v.status !== "cleared" && <button className="btn" onClick={() => setStatus(v.id, "cleared")} style={{ marginRight: 6 }}>Clear</button>}
                      {v.status !== "rejected" && <button className="btn" onClick={() => setStatus(v.id, "rejected")}>Reject</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </>
      )}

      {tab === "incidents" && (
        <>
          {!incidents.length ? <div className="empty-state"><span className="empty-state__ic"><Icon name="checkCircle" size={24} /></span><b>No incidents logged</b><p>Damage, breakdowns and challans are logged here with their cost and resolution.</p></div> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Incident</th><th>Type</th><th>Severity</th><th>Status</th><th>Cost</th><th></th></tr></thead>
              <tbody>
                {incidents.map((i) => (
                  <tr key={i.id}>
                    <td><strong>{i.title}</strong><div className="sub">{i.vehicle_id ? "veh #" + i.vehicle_id : ""}{i.location ? " · " + i.location : ""}</div></td>
                    <td>{i.type}</td>
                    <td><span className={`pill ${sevTone[i.severity] || "muted"}`}>{i.severity}</span></td>
                    <td><span className={`pill ${incTone[i.status] || "muted"}`}>{i.status}</span></td>
                    <td>{i.cost != null ? rupees(i.cost) : ""}</td>
                    <td style={{ textAlign: "right" }}>{i.status !== "resolved" && i.status !== "closed" && <button className="btn" onClick={() => resolveInc(i.id)}>Resolve</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </>
      )}

      {tab === "damage" && (
        <div>
          <div className="rental-grid2" style={{ maxWidth: 420, marginBottom: 12 }}>
            <label className="field">Booking ID<input value={damageBk} onChange={(e) => setDamageBk(e.target.value)} placeholder="e.g. 42" /></label>
            <div style={{ display: "flex", alignItems: "flex-end" }}><button className="btn primary" disabled={!damageBk} onClick={() => setShowDamage(true)}>Open damage map</button></div>
          </div>
          <div className="sub">Opens the visual body map for a booking: existing damage from handover and new damage from return, placed on the car diagram.</div>
        </div>
      )}

      {addVeh && <AddVehicleModal onClose={() => setAddVeh(false)} onAdded={() => { setAddVeh(false); ob.reload?.(); }} />}
      {checklist && <ChecklistModal vehicleId={checklist} onClose={() => setChecklist(null)} onListed={() => { setChecklist(null); ob.reload?.(); }} />}
      {newVer && <VerificationModal onClose={() => setNewVer(false)} onSaved={() => { setNewVer(false); vers.reload?.(); }} />}
      {newInc && <IncidentModal onClose={() => setNewInc(false)} onSaved={() => { setNewInc(false); incs.reload?.(); }} />}
      {showDamage && <DamageMapModal bookingId={Number(damageBk)} onClose={() => setShowDamage(false)} />}
    </>
  );

  async function setStatus(id, status) { await api(`/rental/verifications/${id}`, { method: "PATCH", body: { status } }); vers.reload?.(); }
  async function resolveInc(id) { const r = prompt("Resolution note:"); if (r == null) return; await api(`/rental/incidents/${id}`, { method: "PATCH", body: { status: "resolved", resolution: r } }); incs.reload?.(); }
}

function AddVehicleModal({ onClose, onAdded }) {
  const availQ = useAsync(() => api("/rental/fleet-available"), []);
  const locQ = useAsync(() => api("/rental/locations"), []);
  const [f, setF] = React.useState({ vehicle_id: "", branch_id: "", fuel_policy: "full_to_full", deposit_default: "" });
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const available = availQ.data?.available || [];
  const locations = locQ.data?.locations || [];
  async function save() {
    setErr("");
    if (!f.vehicle_id) { setErr("Choose a vehicle"); return; }
    setBusy(true);
    try {
      await api("/rental/vehicles", { method: "POST", body: { vehicle_id: Number(f.vehicle_id), branch_id: f.branch_id ? Number(f.branch_id) : null, fuel_policy: f.fuel_policy, deposit_default: f.deposit_default === "" ? null : Number(f.deposit_default) } });
      onAdded();
    } catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <Modal title="Add vehicle to rental" onClose={onClose}
      actions={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.vehicle_id} onClick={save}>{busy ? "Adding…" : "Add to rental"}</button></>}>
      {err && <div className="empty" style={{ color: "#c0392b", marginBottom: 10 }}>{err}</div>}
      {availQ.loading ? <div className="empty">Loading fleet…</div> : !available.length ? <div className="empty">Every fleet vehicle is already in the rental fleet.</div> : (
        <div className="rental-grid2">
          <label className="field" style={{ gridColumn: "1 / -1" }}>Fleet vehicle
            <select value={f.vehicle_id} onChange={set("vehicle_id")}>
              <option value="">Select a vehicle…</option>
              {available.map((v) => <option key={v.vehicle_id} value={v.vehicle_id}>{v.registration_number} · {v.brand_model || ""} {v.vehicle_class ? "(" + v.vehicle_class + ")" : ""}</option>)}
            </select>
          </label>
          <label className="field">Home location
            <select value={f.branch_id} onChange={set("branch_id")}>
              <option value="">None yet</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.kind})</option>)}
            </select>
          </label>
          <label className="field">Fuel policy
            <select value={f.fuel_policy} onChange={set("fuel_policy")}>
              <option value="full_to_full">Full to full</option><option value="same_to_same">Same to same</option><option value="included">Included</option><option value="pay_diff">Pay difference</option>
            </select>
          </label>
          <label className="field">Default deposit (₹)<input value={f.deposit_default} onChange={set("deposit_default")} placeholder="5000" /></label>
        </div>
      )}
    </Modal>
  );
}

function ChecklistModal({ vehicleId, onClose, onListed }) {
  const q = useAsync(() => api(`/rental/vehicle-onboarding/${vehicleId}`), [vehicleId]);
  const photosQ = useAsync(() => api(`/rental/vehicles/${vehicleId}/photos`), [vehicleId]);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [tab, setTab] = React.useState("steps");
  const chk = q.data?.check;
  const reload = () => { q.reload?.(); photosQ.reload?.(); };
  async function listIt() {
    setErr(""); setBusy(true);
    try { await api(`/rental/vehicle-onboarding/${vehicleId}/list`, { method: "POST" }); onListed(); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <Modal title={`Onboarding checklist - vehicle #${vehicleId}`} wide onClose={onClose}
      actions={<><button className="btn" onClick={onClose}>Close</button><button className="btn primary" disabled={busy || !chk?.ready} onClick={listIt}>{busy ? "Listing…" : chk?.ready ? "List vehicle" : "Not ready"}</button></>}>
      <div className="tabs" style={{ display: "flex", gap: 6, marginBottom: 12 }}>
        {[["steps", "Steps"], ["photos", "Photos"], ["docs", "Documents"]].map(([k, l]) => (
          <button key={k} className={`ph-chip ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {q.loading && !chk ? <div className="empty">Loading…</div> : chk && tab === "steps" && (
        <>
          <div className="sub" style={{ marginBottom: 10 }}>{chk.done}/{chk.total} steps complete{chk.ready ? " - ready to list" : ""}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {chk.steps.map((s, i) => (
              <div key={s.key} style={{ display: "flex", gap: 10, alignItems: "center", padding: "7px 10px", borderRadius: 8, background: s.done ? "rgba(46,139,87,.08)" : "rgba(192,57,43,.06)" }}>
                <span style={{ width: 22, height: 22, borderRadius: "50%", display: "grid", placeItems: "center", color: "#fff", fontSize: 12, background: s.done ? "#2e8b57" : "#c0392b", flex: "0 0 auto" }}>{s.done ? "\u2713" : i + 1}</span>
                <div style={{ flex: 1 }}><strong>{s.label}</strong><div className="sub">{s.detail}</div></div>
              </div>
            ))}
          </div>
        </>
      )}
      {tab === "photos" && <PhotoPanel vehicleId={vehicleId} photosQ={photosQ} onChange={reload} />}
      {tab === "docs" && <DocPanel vehicleId={vehicleId} onChange={reload} />}
      {err && <div className="empty" style={{ color: "#c0392b", marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

const PHOTO_SLOTS = [["front", "Front"], ["back", "Back"], ["left", "Left side"], ["right", "Right side"], ["interior", "Interior"], ["odometer", "Odometer"]];
function PhotoPanel({ vehicleId, photosQ, onChange }) {
  const [busy, setBusy] = React.useState("");
  const [err, setErr] = React.useState("");
  const photos = photosQ.data?.photos || [];
  const bySlot = {}; for (const p of photos) bySlot[p.slot] = p;
  async function upload(slot, file) {
    if (!file) return; setErr(""); setBusy(slot);
    try { const fd = new FormData(); fd.append("file", file); fd.append("slot", slot); await apiUpload(`/rental/vehicles/${vehicleId}/photos`, fd); onChange(); }
    catch (e) { setErr(e.message); } finally { setBusy(""); }
  }
  return (
    <>
      <div className="sub" style={{ marginBottom: 10 }}>Six mandatory stamped photos. JPG or PNG, up to 10 MB each.</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        {PHOTO_SLOTS.map(([slot, label]) => {
          const have = bySlot[slot];
          return (
            <div key={slot} style={{ border: "1px solid var(--line,#e6e3dc)", borderRadius: 10, padding: 10, display: "flex", gap: 10, alignItems: "center", background: have ? "rgba(46,139,87,.06)" : "#fbfaf8" }}>
              {have ? <AuthImg src={have.url} alt={label} style={{ width: 54, height: 42, objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)" }} /> : <div style={{ width: 54, height: 42, borderRadius: 6, background: "#eef2f6", display: "grid", placeItems: "center", color: "#9aa7b4", fontSize: 11 }}>none</div>}
              <div style={{ flex: 1 }}>
                <strong>{label}</strong>{have ? <span className="pill ok" style={{ marginLeft: 6 }}>uploaded</span> : ""}
                <div><label className="btn" style={{ marginTop: 6, cursor: "pointer", display: "inline-block" }}>{busy === slot ? "Uploading…" : have ? "Replace" : "Upload"}<input type="file" accept="image/*" hidden onChange={(e) => upload(slot, e.target.files[0])} /></label></div>
              </div>
            </div>
          );
        })}
      </div>
      {err && <div className="empty" style={{ color: "#c0392b", marginTop: 10 }}>{err}</div>}
    </>
  );
}

const DOC_TYPES = [["rc", "Registration Certificate", false], ["insurance", "Insurance policy", true], ["permit", "Self-drive permit", true], ["fitness", "Fitness certificate", true], ["puc", "PUC certificate", true]];
function DocPanel({ vehicleId, onChange }) {
  const q = useAsync(() => api(`/rental/compliance/docs?subject_type=vehicle&subject_id=${vehicleId}`), [vehicleId]);
  const docs = q.data?.docs || [];
  const byType = {}; for (const d of docs) byType[d.doc_type] = d;
  const [form, setForm] = React.useState({});
  const [busy, setBusy] = React.useState("");
  const [err, setErr] = React.useState("");
  const setF = (t, k, v) => setForm((s) => ({ ...s, [t]: { ...(s[t] || {}), [k]: v } }));
  async function upload(t, needExpiry) {
    const f = form[t] || {}; setErr("");
    if (!f.file) { setErr("Choose a file for " + t); return; }
    if (needExpiry && !f.expires_on) { setErr("Expiry date is required for " + t); return; }
    setBusy(t);
    try {
      const fd = new FormData(); fd.append("file", f.file); fd.append("subject_type", "vehicle"); fd.append("subject_id", vehicleId); fd.append("doc_type", t);
      if (f.doc_no) fd.append("doc_no", f.doc_no); if (f.expires_on) fd.append("expires_on", f.expires_on);
      await apiUpload("/rental/compliance/upload", fd); q.reload?.(); onChange();
    } catch (e) { setErr(e.message); } finally { setBusy(""); }
  }
  async function verify(id) { await api(`/rental/compliance/docs/${id}/verify`, { method: "POST", body: { verified: true } }); q.reload?.(); onChange(); }
  return (
    <>
      <div className="sub" style={{ marginBottom: 10 }}>The five documents that make a self-drive vehicle legal. Verify after upload to turn the step green.</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {DOC_TYPES.map(([t, label, needExpiry]) => {
          const d = byType[t];
          return (
            <div key={t} style={{ border: "1px solid var(--line,#e6e3dc)", borderRadius: 10, padding: 10, background: d && d.ok ? "rgba(46,139,87,.06)" : "#fbfaf8" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <strong>{label}{needExpiry ? "" : " (no expiry)"}</strong>
                {d ? <span className={`pill ${d.ok ? "ok" : d.status === "verified" ? "warn" : "muted"}`}>{d.expiry_state === "expired" ? "expired" : d.status}</span> : <span className="pill muted">missing</span>}
              </div>
              <div className="rental-grid2" style={{ alignItems: "end" }}>
                <label className="field">Number<input value={(form[t]?.doc_no) ?? (d?.doc_no || "")} onChange={(e) => setF(t, "doc_no", e.target.value)} /></label>
                {needExpiry && <label className="field">Expiry<input type="date" value={(form[t]?.expires_on) ?? (d?.expires_on || "")} onChange={(e) => setF(t, "expires_on", e.target.value)} /></label>}
                <label className="btn" style={{ cursor: "pointer" }}>{(form[t]?.file) ? form[t].file.name.slice(0, 14) : "Choose file"}<input type="file" hidden onChange={(e) => setF(t, "file", e.target.files[0])} /></label>
                <button className="btn primary" disabled={busy === t} onClick={() => upload(t, needExpiry)}>{busy === t ? "Uploading…" : "Upload"}</button>
                {d && d.status !== "verified" && <button className="btn" onClick={() => verify(d.id)}>Verify</button>}
              </div>
            </div>
          );
        })}
      </div>
      {err && <div className="empty" style={{ color: "#c0392b", marginTop: 10 }}>{err}</div>}
    </>
  );
}

function VerificationModal({ onClose, onSaved }) {
  const [f, setF] = React.useState({ subject_type: "customer", subject_id: "", kind: "police", ref_no: "" });
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function save() {
    setErr(""); setBusy(true);
    try { await api("/rental/verifications", { method: "POST", body: { ...f, subject_id: Number(f.subject_id) } }); onSaved(); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <Modal title="New verification" onClose={onClose}
      actions={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Create"}</button></>}>
      {err && <div className="empty" style={{ color: "#c0392b", marginBottom: 10 }}>{err}</div>}
      <div className="rental-grid2">
        <label className="field">Subject<select value={f.subject_type} onChange={set("subject_type")}><option value="customer">Customer</option><option value="owner">Owner</option><option value="vehicle">Vehicle</option></select></label>
        <label className="field">Subject ID<input value={f.subject_id} onChange={set("subject_id")} /></label>
        <label className="field">Kind<select value={f.kind} onChange={set("kind")}><option value="police">Police</option><option value="background">Background</option><option value="dl">DL</option><option value="address">Address</option></select></label>
        <label className="field">Reference<input value={f.ref_no} onChange={set("ref_no")} /></label>
      </div>
    </Modal>
  );
}

function IncidentModal({ onClose, onSaved }) {
  const [f, setF] = React.useState({ title: "", type: "accident", severity: "moderate", vehicle_id: "", location: "", description: "" });
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function save() {
    setErr(""); setBusy(true);
    try { await api("/rental/incidents", { method: "POST", body: { ...f, vehicle_id: f.vehicle_id ? Number(f.vehicle_id) : null } }); onSaved(); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <Modal title="Log incident" onClose={onClose}
      actions={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.title} onClick={save}>{busy ? "Saving…" : "Log"}</button></>}>
      {err && <div className="empty" style={{ color: "#c0392b", marginBottom: 10 }}>{err}</div>}
      <div className="rental-grid2">
        <label className="field" style={{ gridColumn: "1 / -1" }}>Title<input value={f.title} onChange={set("title")} placeholder="Rear-end on SG Highway" /></label>
        <label className="field">Type<select value={f.type} onChange={set("type")}>{["accident", "theft", "breakdown", "fine", "complaint", "fire", "other"].map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label className="field">Severity<select value={f.severity} onChange={set("severity")}>{["minor", "moderate", "major", "critical"].map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label className="field">Vehicle ID<input value={f.vehicle_id} onChange={set("vehicle_id")} /></label>
        <label className="field">Location<input value={f.location} onChange={set("location")} /></label>
        <label className="field" style={{ gridColumn: "1 / -1" }}>Description<input value={f.description} onChange={set("description")} /></label>
      </div>
    </Modal>
  );
}

const partSev = { minor: "#e0a800", moderate: "#e8590c", major: "#c0392b", critical: "#c0392b" };
function DamageMapModal({ bookingId, onClose }) {
  const q = useAsync(() => api(`/rental/damage-map/${bookingId}`), [bookingId]);
  const data = q.data;
  const points = data?.points || [];
  return (
    <Modal title={`Damage map - booking #${bookingId}`} wide onClose={onClose}
      actions={<button className="btn" onClick={onClose}>Close</button>}>
      {q.loading && !data ? <div className="empty">Loading…</div> : (
        <div style={{ display: "grid", gridTemplateColumns: "320px 1fr", gap: 16 }}>
          <CarBody points={points} />
          <div>
            {!points.length ? <div className="empty">No damage points recorded for this booking.</div> : (
              <div className="table-wrap"><table className="table">
                <thead><tr><th>Part</th><th>Type</th><th>Severity</th><th>When</th><th>Cost</th></tr></thead>
                <tbody>
                  {points.map((p) => (
                    <tr key={p.id}>
                      <td>{(p.part || "").replace(/_/g, " ")}</td>
                      <td>{p.damage_type || ""}</td>
                      <td><span className="pill" style={{ background: partSev[p.severity] || "#999", color: "#fff" }}>{p.severity || ""}</span></td>
                      <td>{p.inspection_kind || ""}{p.is_new ? " (new)" : p.is_existing ? " (existing)" : ""}</td>
                      <td>{p.est_cost != null ? rupees(p.est_cost) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Top-down car silhouette with damage points placed at normalized pos_x/pos_y. */
function CarBody({ points }) {
  const W = 300, H = 460;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", maxWidth: 300, border: "1px solid var(--line,#e6e3dc)", borderRadius: 12, background: "#f6f8fa" }}>
      <rect x="70" y="20" width="160" height="420" rx="46" fill="#fff" stroke="#c7d0d8" strokeWidth="2" />
      <rect x="92" y="70" width="116" height="70" rx="16" fill="#eef2f6" stroke="#c7d0d8" />
      <rect x="92" y="300" width="116" height="70" rx="16" fill="#eef2f6" stroke="#c7d0d8" />
      <rect x="96" y="152" width="108" height="130" rx="10" fill="#f1f4f7" stroke="#dbe2e8" />
      <text x={W / 2} y="14" fontSize="10" textAnchor="middle" fill="#9aa7b4">FRONT</text>
      <text x={W / 2} y="454" fontSize="10" textAnchor="middle" fill="#9aa7b4">REAR</text>
      {points.filter((p) => p.pos_x != null && p.pos_y != null).map((p) => (
        <g key={p.id}>
          <circle cx={70 + p.pos_x * 160} cy={20 + p.pos_y * 420} r="9" fill={partSev[p.severity] || "#999"} stroke="#fff" strokeWidth="2" opacity="0.9" />
          <title>{`${(p.part || "").replace(/_/g, " ")} - ${p.damage_type || ""} (${p.severity || ""})`}</title>
        </g>
      ))}
    </svg>
  );
}
