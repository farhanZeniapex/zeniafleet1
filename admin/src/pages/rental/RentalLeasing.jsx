import React, { useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { Kpi, fmtDate, rupees } from "./_shared.jsx";

const LEAD = ["new", "contacted", "quoted", "negotiating", "won", "lost"];
const leadTone = { new: "info", contacted: "warn", quoted: "warn", negotiating: "warn", won: "ok", lost: "bad" };

export default function RentalLeasing() {
  const inq = useAsync(() => api("/rental/inquiries"), []);
  const owners = useAsync(() => api("/rental/owners"), []);
  const [addOpen, setAddOpen] = useState(false);
  const [settleOwner, setSettleOwner] = useState(null);
  const inquiries = inq.data?.inquiries || [];
  const hosts = owners.data?.owners || [];
  const openLeads = inquiries.filter((i) => !["won", "lost"].includes(i.lead_status));

  const setStatus = async (id, lead_status) => { try { await api(`/rental/inquiries/${id}`, { method: "PATCH", body: { lead_status } }); inq.reload(); } catch (_) {} };

  return (
    <>
      <div className="page-head">
        {/* QA-2026-11 A4-18: there is no lease contract entity yet; say what this page is */}
        <div><h1>Leasing inquiries (preview)</h1><div className="sub">Long-term lease enquiries and payouts to vehicle owners. Lease contracts and lease invoicing are not built yet.</div></div>
        <button className="btn primary" onClick={() => setAddOpen(true)}>+ New enquiry</button>
      </div>

      <div className="kpi-row" style={{ marginBottom: 16 }}>
        <Kpi value={openLeads.length} label="Open enquiries" tone={openLeads.length ? "good" : undefined} />
        <Kpi value={inquiries.filter((i) => i.lead_status === "won").length} label="Won" />
        <Kpi value={hosts.length} label="Vehicle owners" />
        <Kpi value={hosts.reduce((s, h) => s + h.vehicles, 0)} label="Hosted vehicles" />
      </div>

      <h3>Lease enquiries</h3>
      {inq.loading && !inquiries.length ? <div className="empty">Loading…</div> : !inquiries.length ? <div className="empty">No lease enquiries yet.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Enquiry</th><th>Requirement</th><th>Period</th><th>Budget</th><th>Stage</th></tr></thead>
          <tbody>
            {inquiries.map((i) => (
              <tr key={i.id}>
                <td><strong>{i.name || "-"}</strong><div className="muted-sub">{i.phone || i.email || ""}</div></td>
                <td>{i.vehicle_type || "Any"}{i.km_requirement ? <div className="muted-sub">{i.km_requirement} km</div> : null}</td>
                <td>{i.pickup_at ? `${fmtDate(i.pickup_at)} → ${fmtDate(i.return_at)}` : (i.duration_days ? `${i.duration_days} days` : "-")}</td>
                <td>{i.budget ? rupees(i.budget) : "-"}</td>
                <td>
                  <select className={`pill ${leadTone[i.lead_status] || "muted"}`} style={{ border: "none", fontWeight: 700, cursor: "pointer" }}
                    value={i.lead_status || "new"} onChange={(e) => setStatus(i.id, e.target.value)}>
                    {LEAD.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      <h3 style={{ marginTop: 20 }}>Owners &amp; payouts</h3>
      {owners.loading && !hosts.length ? <div className="empty">Loading…</div> : !hosts.length ? <div className="empty">No vehicles are hosted by third-party owners.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Owner</th><th>Vehicles</th><th>Payout model</th><th></th></tr></thead>
          <tbody>
            {hosts.map((h) => (
              <tr key={h.owner_id}>
                <td><strong>{h.name}</strong><div className="muted-sub">{h.phone || ""}</div></td>
                <td>{h.vehicles}</td>
                <td>{(h.payout_type || "").replace(/_/g, " ")}</td>
                <td style={{ textAlign: "right" }}><button className="btn small" onClick={() => setSettleOwner(h)}>Payouts</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {addOpen && <AddInquiry onClose={() => setAddOpen(false)} onDone={() => { setAddOpen(false); inq.reload(); }} />}
      {settleOwner && <OwnerPayouts owner={settleOwner} onClose={() => setSettleOwner(null)} />}
    </>
  );
}

function AddInquiry({ onClose, onDone }) {
  const [f, setF] = useState({ name: "", phone: "", vehicle_type: "", duration_days: "", budget: "", km_requirement: "", notes: "" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const up = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr(""); setBusy(true);
    try { await api("/rental/inquiries", { method: "POST", body: { ...f, source: "console" } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title="New lease enquiry" onClose={onClose} actions={<button className="btn primary" disabled={busy || !f.name} onClick={save}>{busy ? "Saving…" : "Save"}</button>}>
      {err && <div className="error-note">{err}</div>}
      <div className="form-grid">
        <div className="field-block"><label className="field">Company / name</label><input className="input" value={f.name} onChange={up("name")} /></div>
        <div className="field-block"><label className="field">Phone</label><input className="input" value={f.phone} onChange={up("phone")} /></div>
        <div className="field-block"><label className="field">Vehicle type</label><input className="input" value={f.vehicle_type} onChange={up("vehicle_type")} placeholder="SUV, Sedan…" /></div>
        <div className="field-block"><label className="field">Duration (days)</label><input type="number" className="input" value={f.duration_days} onChange={up("duration_days")} /></div>
        <div className="field-block"><label className="field">Budget (₹/mo)</label><input type="number" className="input" value={f.budget} onChange={up("budget")} /></div>
        <div className="field-block"><label className="field">KM / month</label><input type="number" className="input" value={f.km_requirement} onChange={up("km_requirement")} /></div>
      </div>
      <div className="field-block"><label className="field">Notes</label><input className="input" value={f.notes} onChange={up("notes")} /></div>
    </Modal>
  );
}

function OwnerPayouts({ owner, onClose }) {
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const list = useAsync(() => api(`/rental/owners/${owner.owner_id}/settlements`), [owner.owner_id]);
  const settlements = list.data?.settlements || [];

  const run = async () => {
    setErr(""); setBusy(true);
    try { await api(`/rental/owners/${owner.owner_id}/settle-period`, { method: "POST", body: { period } }); list.reload(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const pay = async (id) => { try { await api(`/rental/owner-settlements/${id}/pay`, { method: "POST" }); list.reload(); } catch (e) { setErr(e.message); } };

  return (
    <Modal title={`Payouts · ${owner.name}`} onClose={onClose} wide>
      {err && <div className="error-note">{err}</div>}
      <div className="chiprow" style={{ gap: 8, alignItems: "flex-end", marginBottom: 12 }}>
        <div className="field-block" style={{ marginBottom: 0, maxWidth: 180 }}><label className="field">Settlement month</label><input type="month" className="input" value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
        <button className="btn primary" disabled={busy} onClick={run}>{busy ? "Running…" : "Run monthly settlement"}</button>
      </div>
      <div className="muted-sub" style={{ marginBottom: 8 }}>Revenue-share hosts are paid per booking at settlement; this run covers fixed-monthly and minimum-guarantee owners.</div>

      {!settlements.length ? <div className="empty">No payouts recorded for this owner.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Period</th><th>Gross</th><th>Owner share</th><th>Net payable</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {settlements.map((s) => (
              <tr key={s.id}>
                <td>{s.period}</td>
                <td>{rupees(s.gross)}</td>
                <td>{rupees(s.owner_share)}</td>
                <td><strong>{rupees(s.net_payable)}</strong></td>
                <td><span className={`pill ${s.payout_status === "paid" ? "ok" : "warn"}`}>{s.payout_status}</span></td>
                <td style={{ textAlign: "right" }}>{s.payout_status !== "paid" && <button className="btn small" onClick={() => pay(s.id)}>Mark paid</button>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Modal>
  );
}
