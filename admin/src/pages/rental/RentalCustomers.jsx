import React from "react";
import { api, apiUpload, openDoc } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { StatCard, StatGrid, Card, Button, Badge, Avatar, EmptyState, Skeleton } from "../../components/ui.jsx";
import { toast } from "../../components/toast.jsx";
import Icon from "../../icons.jsx";
import { rupees, fmtDate, RentalPill } from "./_shared.jsx";

export default function RentalCustomers() {
  const [q, setQ] = React.useState("");
  const [results, setResults] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [open, setOpen] = React.useState(null);
  async function search(e) {
    e?.preventDefault?.(); if (!q.trim()) return; setBusy(true);
    try { const r = await api(`/rental/customer-search?q=${encodeURIComponent(q.trim())}`); setResults(r.results || []); }
    catch (err) { toast.bad("Search failed", err.message); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="page-head">
        <div><h1>Customers</h1><div className="sub">Search by mobile, name, PAN or driving licence. Full history, KYC review and risk on one page. Aadhaar is never stored in full, only its masked reference.</div></div>
      </div>
      <Card style={{ marginBottom: 16 }}>
        <form onSubmit={search} className="u-flex" style={{ gap: 10, maxWidth: 640 }}>
          <div className="search" style={{ flex: 1 }}>
            <Icon name="search" size={16} />
            <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Mobile, name, PAN or DL number" autoFocus />
          </div>
          <Button primary busy={busy} icon="search" type="submit">Search</Button>
        </form>
        <div className="sub" style={{ marginTop: 8 }}>Tip: a 10-digit mobile finds the customer instantly, even mid-call. Rental customers are the same people as Fleet Ops riders, so one person has one profile.</div>
      </Card>
      {results == null ? (
        <EmptyState icon="users" title="Search for a customer" hint="Their 360 profile shows trips, KYC documents to review, identity checks, late returns, lifetime spend and the blacklist flag." />
      ) : !results.length ? (
        <EmptyState icon="search" title={`No customer matched "${q}"`} hint="Try the mobile number, or a part of the name." />
      ) : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Customer</th><th>Phone</th><th>Trips</th><th>KYC</th><th>Risk</th><th></th></tr></thead>
          <tbody>
            {results.map((c) => (
              <tr key={c.id} className="row-click" onClick={() => setOpen(c.id)}>
                <td><div className="tbl-user"><Avatar name={c.name} /><div><b>{c.name}</b>{c.blacklisted ? <small><Badge tone="bad" tiny dot>blacklisted</Badge></small> : <small>Customer #{c.id}</small>}</div></div></td>
                <td className="num">{c.phone}</td><td>{c.trips}</td>
                <td><Badge tone={c.kyc_status === "verified" ? "ok" : c.kyc_status === "submitted" ? "warn" : c.kyc_status === "rejected" ? "bad" : "muted"} dot>{c.kyc_status === "submitted" ? "to review" : c.kyc_status}</Badge></td>
                <td><Badge tone={c.risk_status === "blocked" ? "bad" : c.risk_status === "watch" ? "warn" : "ok"} dot>{c.risk_status}</Badge></td>
                <td className="u-right"><Button small icon="arrowRight" onClick={(e) => { e.stopPropagation(); setOpen(c.id); }}>Open 360</Button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {open != null && <C360 ref_id={open} onClose={() => setOpen(null)} onChange={() => search()} />}
    </>
  );
}

const CHECKS = [["dl", "Driving licence", "car"], ["pan", "PAN", "fileText"], ["aadhaar", "Aadhaar", "shield"], ["rc", "RC", "contract"]];
const DOC_TYPES = [["dl", "Driving licence"], ["pan", "PAN card"], ["address", "Address proof"], ["police", "Police verification"]];
const dOnly = (v) => (v ? String(v).slice(0, 10) : "");

function C360({ ref_id, onClose, onChange }) {
  const dq = useAsync(() => api(`/rental/customer-360/${ref_id}`), [ref_id]);
  const kq = useAsync(() => api(`/rental/customers/${ref_id}/kyc-docs`), [ref_id]);
  const d = dq.data; const k = kq.data;
  const reloadAll = () => { dq.reload?.(); kq.reload?.(); onChange?.(); };
  const kyc = k?.kyc || null;
  const [f, setF] = React.useState(null);
  React.useEffect(() => { if (kyc || k) setF({ dl_number: kyc?.dl_number || "", dl_expiry: dOnly(kyc?.dl_expiry), dob: dOnly(kyc?.dob), pan: kyc?.pan || "", city: kyc?.city || "", state: kyc?.state || "" }); }, [k]); // eslint-disable-line
  const [saving, setSaving] = React.useState(false);
  const [check, setCheck] = React.useState({ kind: "dl", number: "" });
  const [checking, setChecking] = React.useState(false);
  const [up, setUp] = React.useState({ doc_type: "dl", doc_no: "", expires_on: "", file: null });
  const [uploading, setUploading] = React.useState(false);
  const [rejecting, setRejecting] = React.useState(null); // reason text while open
  const [blocking, setBlocking] = React.useState(null);
  const set = (key) => (e) => setF((s) => ({ ...s, [key]: e.target.value }));

  async function saveKyc() {
    setSaving(true);
    try { await api(`/rental/customers/${ref_id}/kyc`, { method: "POST", body: { ...f, dl_expiry: f.dl_expiry || null, dob: f.dob || null } }); toast.ok("KYC details saved"); reloadAll(); }
    catch (e) { toast.bad("Could not save", e.message); } finally { setSaving(false); }
  }
  async function decide(verified) {
    try {
      if (verified) await api(`/rental/customers/${ref_id}/kyc/verify`, { method: "POST" });
      else await api(`/rental/customers/${ref_id}/kyc/reject`, { method: "POST", body: { reason: rejecting || null } });
      setRejecting(null); toast.ok(verified ? "KYC approved" : "KYC rejected", verified ? "The customer can now be handed a car" : undefined); reloadAll();
    } catch (e) { toast.bad("Could not update KYC", e.message); }
  }
  async function runCheck() {
    if (!check.number.trim()) return; setChecking(true);
    try { await api("/rental/identity/check", { method: "POST", body: { subject_type: "customer", subject_id: ref_id, kind: check.kind, number: check.number.trim(), name: d?.customer?.name } }); setCheck((s) => ({ ...s, number: "" })); toast.ok(`${check.kind.toUpperCase()} check recorded`); reloadAll(); }
    catch (e) { toast.bad("Check failed", e.message); } finally { setChecking(false); }
  }
  async function upload() {
    if (!up.file) return; setUploading(true);
    try {
      const fd = new FormData();
      fd.append("subject_type", "customer"); fd.append("subject_id", String(ref_id)); fd.append("doc_type", up.doc_type);
      if (up.doc_no) fd.append("doc_no", up.doc_no); if (up.expires_on) fd.append("expires_on", up.expires_on);
      fd.append("file", up.file);
      await apiUpload("/rental/compliance/upload", fd);
      setUp({ doc_type: up.doc_type, doc_no: "", expires_on: "", file: null }); toast.ok("Document uploaded", "Review it, then approve the KYC"); reloadAll();
    } catch (e) { toast.bad("Upload failed", e.message); } finally { setUploading(false); }
  }
  async function toggleBlacklist() {
    const blocked = !d.blacklisted;
    try { await api(`/rental/customer-360/${ref_id}/blacklist`, { method: "POST", body: { blocked, reason: blocking || null } }); setBlocking(null); reloadAll(); toast.ok(blocked ? "Customer blacklisted" : "Blacklist removed"); }
    catch (e) { toast.bad("Could not update", e.message); }
  }

  const status = kyc?.kyc_status || "none";
  const gate = [];
  if (status !== "verified") gate.push("KYC not approved");
  if (!kyc?.dl_number) gate.push("no driving licence number");
  else if (!kyc?.dl_verified) gate.push("licence not verified");
  if (kyc?.dl_expiry && new Date(kyc.dl_expiry) < new Date()) gate.push("licence expired");
  if (d?.blacklisted) gate.push("blacklisted");
  const docs = k?.documents || [];

  return (
    <Modal title={d ? <span className="mh"><Avatar name={d.customer.name} size="lg" /><span>{d.customer.name}<small>Customer 360 · {d.customer.phone}</small></span></span> : "Customer 360"} wide onClose={onClose}
      actions={d && (blocking != null
        ? <><input className="input" style={{ width: 280 }} value={blocking} onChange={(e) => setBlocking(e.target.value)} placeholder="Reason (kept on the audit log)" autoFocus /><Button className="danger-soft" icon="alert" onClick={toggleBlacklist}>Confirm blacklist</Button><Button onClick={() => setBlocking(null)}>Cancel</Button></>
        : <><Button className={d.blacklisted ? "" : "danger-soft"} icon={d.blacklisted ? "checkSmall" : "alert"} onClick={() => (d.blacklisted ? toggleBlacklist() : setBlocking(""))}>{d.blacklisted ? "Remove blacklist" : "Blacklist"}</Button><Button onClick={onClose}>Close</Button></>)}>
      {dq.loading && !d ? <Skeleton rows={4} /> : d && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {d.blacklisted && <div className="error-note"><Icon name="alert" size={16} />This customer is blacklisted and cannot be booked.</div>}
          <StatGrid cols={4} style={{ marginBottom: 0 }}>
            <StatCard compact label="Trips" value={d.stats.trips} icon="car" tone="brand" />
            <StatCard compact label="Completed" value={d.stats.completed} icon="checkCircle" tone="ok" />
            <StatCard compact label="Late returns" value={d.stats.overdue_history} icon="clock" tone={d.stats.overdue_history ? "bad" : "ink"} />
            <StatCard compact label="Lifetime spend" value={rupees(d.stats.spend)} icon="rupee" tone="info" />
          </StatGrid>
          <div style={{ display: "grid", gap: 14 }}>
            <Card title="KYC review" icon="shield" actions={<Badge tone={status === "verified" ? "ok" : status === "rejected" ? "bad" : status === "submitted" ? "warn" : "muted"} dot>{status === "submitted" ? "to review" : status}</Badge>}>
              <div className={gate.length ? "callout" : "ok-note"} style={{ marginBottom: 12 }}>
                <Icon name={gate.length ? "info" : "checkCircle"} size={15} />
                <span>{gate.length ? <>Not ready to drive: {gate.join(", ")}.</> : <>Ready to drive. Licence verified and KYC approved.</>}</span>
              </div>
              {f && (
                <div className="rental-grid2" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
                  <label className="field">Licence number<input className="mono" value={f.dl_number} onChange={set("dl_number")} /></label>
                  <label className="field">Licence expiry<input type="date" value={f.dl_expiry} onChange={set("dl_expiry")} /></label>
                  <label className="field">Date of birth<input type="date" value={f.dob} onChange={set("dob")} /></label>
                  <label className="field">PAN<input className="mono" value={f.pan} onChange={set("pan")} /></label>
                  <label className="field">City<input value={f.city} onChange={set("city")} /></label>
                  <label className="field">State<input value={f.state} onChange={set("state")} /></label>
                </div>
              )}
              <div className="u-flex" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                <Button small icon="checkSmall" busy={saving} onClick={saveKyc}>Save details</Button>
                <span style={{ flex: 1 }} />
                {rejecting != null ? (
                  <><input className="input" style={{ width: 200 }} value={rejecting} onChange={(e) => setRejecting(e.target.value)} placeholder="Why (the customer is told)" autoFocus /><Button small className="danger-soft" onClick={() => decide(false)}>Reject KYC</Button><Button small plain onClick={() => setRejecting(null)}>Cancel</Button></>
                ) : (
                  <><Button small className="danger-soft" icon="x" onClick={() => setRejecting("")}>Reject</Button><Button small primary icon="checkCircle" disabled={!kyc?.dl_number} onClick={() => decide(true)}>Approve KYC</Button></>
                )}
              </div>

              <div className="eyebrow" style={{ margin: "16px 0 6px" }}>Documents</div>
              {kq.loading && !k ? <Skeleton rows={2} /> : !docs.length ? <div className="sub" style={{ marginBottom: 8 }}>No documents yet. Upload the licence scan below, or the customer uploads it from the app.</div> : (
                <div className="table-wrap" style={{ boxShadow: "none", marginBottom: 8 }}><table className="table mini"><tbody>
                  {docs.map((x) => (
                    <tr key={x.id}>
                      <td><strong>{(DOC_TYPES.find((t) => t[0] === x.type) || [x.type, x.type])[1]}</strong>{x.doc_no ? <div className="sub mono">{x.doc_no}</div> : null}</td>
                      <td className="sub">{x.expires_on ? `expires ${fmtDate(x.expires_on)}` : ""}</td>
                      <td className="u-right"><Button small icon="eye" onClick={() => openDoc(x.id)}>View</Button></td>
                    </tr>
                  ))}
                </tbody></table></div>
              )}
              {k?.aadhaar && <div className="sub" style={{ marginBottom: 8 }}><Icon name="shield" size={13} /> Aadhaar verified through DigiLocker: <span className="mono">{k.aadhaar.masked}</span> (ref {k.aadhaar.ref_no})</div>}
              <div className="callout" style={{ display: "grid", gridTemplateColumns: "1.1fr 1fr 1fr", gap: 8, alignItems: "end" }}>
                <label className="field">Type<select value={up.doc_type} onChange={(e) => setUp((s) => ({ ...s, doc_type: e.target.value }))}>{DOC_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                <label className="field">Number<input className="mono" value={up.doc_no} onChange={(e) => setUp((s) => ({ ...s, doc_no: e.target.value }))} /></label>
                <label className="field">Expiry<input type="date" value={up.expires_on} onChange={(e) => setUp((s) => ({ ...s, expires_on: e.target.value }))} /></label>
                <label className="field" style={{ gridColumn: "1 / 3" }}>File (photo or PDF)<input type="file" accept="image/*,application/pdf" onChange={(e) => setUp((s) => ({ ...s, file: e.target.files?.[0] || null }))} /></label>
                <Button small icon="upload" busy={uploading} disabled={!up.file} onClick={upload}>Upload</Button>
              </div>

              <div className="eyebrow" style={{ margin: "16px 0 6px" }}>Identity checks</div>
              <div className="u-flex" style={{ gap: 8 }}>
                <select className="input" style={{ width: 170 }} value={check.kind} onChange={(e) => setCheck((s) => ({ ...s, kind: e.target.value }))}>{CHECKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                <input className="input mono" style={{ flex: 1 }} value={check.number} onChange={(e) => setCheck((s) => ({ ...s, number: e.target.value }))} placeholder={check.kind === "aadhaar" ? "12 digits, only the masked number is kept" : "number to verify"} onKeyDown={(e) => e.key === "Enter" && runCheck()} />
                <Button small icon="search" busy={checking} disabled={!check.number.trim()} onClick={runCheck}>Verify</Button>
              </div>
              {(d.identity_checks || []).length > 0 && (
                <div className="table-wrap" style={{ marginTop: 10, boxShadow: "none" }}><table className="table mini"><tbody>
                  {d.identity_checks.map((c) => <tr key={c.id}><td><strong>{c.kind.toUpperCase()}</strong></td><td><Badge tone={c.status === "verified" ? "ok" : "bad"} dot>{c.status}</Badge></td><td className="sub">{c.masked_id ? <span className="mono">{c.masked_id} · </span> : null}{c.provider} · <span className="mono">{c.ref_no}</span></td></tr>)}
                </tbody></table></div>
              )}
            </Card>
            <Card title="Trip history" icon="calendar" flush>
              {!d.trips.length ? <EmptyState compact icon="car" title="No trips yet" /> : (
                <div className="table-wrap" style={{ maxHeight: 280, overflowY: "auto", border: 0, borderRadius: 0, boxShadow: "none" }}><table className="table table--soft">
                  <thead><tr><th>Booking</th><th>Vehicle</th><th>When</th><th>Status</th></tr></thead>
                  <tbody>{d.trips.map((t) => <tr key={t.id}><td><strong>{t.booking_no || "#" + t.id}</strong></td><td>{t.vehicle}</td><td className="sub">{fmtDate(t.pickup_at)}</td><td><RentalPill status={t.status} /></td></tr>)}</tbody>
                </table></div>
              )}
            </Card>
          </div>
        </div>
      )}
    </Modal>
  );
}
