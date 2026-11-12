import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { useRentalMaps, Kpi, fmtDate, rupees } from "./_shared.jsx";

const sevTone = { minor: "muted", moderate: "warn", major: "bad", total_loss: "bad" };
const claimTone = { open: "warn", assessed: "info", billed: "info", recovered: "ok", disputed: "bad" };
const recTone = { pending: "warn", notified: "info", recovered: "ok", written_off: "muted" };

export default function RentalClaims() {
  const maps = useRentalMaps();
  const q = useAsync(() => api("/rental/claims"), []);
  const damages = q.data?.damages || [];
  const challans = q.data?.challans || [];
  const totals = q.data?.totals || {};
  // QA-2026-11 A4-18: claims are worked from here (close, waive, recover)
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(null);
  const act = async (kind, row, action) => {
    setErr("");
    let body = { action };
    if (action === "recover" && kind === "damages") {
      const amt = window.prompt("Amount recovered from the renter (Rs)", String(row.amount || ""));
      if (amt == null) return;
      body.amount = amt;
    }
    if (action === "waive" && !window.confirm("Waive this claim? The renter will not be charged.")) return;
    const note = action === "recover" && kind === "challans" ? window.prompt("How was it recovered? (deposit, UPI, cash)", "deposit") : null;
    if (note) body.method = note;
    setBusy(`${kind}:${row.id}`);
    try { await api(`/rental/claims/${kind}/${row.id}/action`, { method: "POST", body }); q.reload(); }
    catch (e) { setErr(e.message); }
    finally { setBusy(null); }
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Claims &amp; Recovery</h1><div className="sub">Damage claims and traffic-challan recovery from renters</div></div>
      </div>

      <div className="kpi-row" style={{ marginBottom: 16 }}>
        <Kpi value={damages.length} label="Open damage claims" tone={damages.length ? "danger" : undefined} />
        <Kpi value={rupees(totals.damage_open)} label="Damage value open" />
        <Kpi value={challans.length} label="Pending challans" tone={challans.length ? "danger" : undefined} />
        <Kpi value={rupees(totals.challan_open)} label="Challan value open" />
      </div>

      {err && <div className="error-note">{err}</div>}
      <h3>Damage claims</h3>
      {q.loading && !damages.length ? <div className="empty">Loading…</div> : !damages.length ? <div className="empty">No open damage claims. Damages raised at return inspection appear here.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Booking</th><th>Vehicle</th><th>Part</th><th>Type</th><th>Severity</th><th>Responsibility</th><th>Status</th><th style={{ textAlign: "right" }}>Amount</th><th></th></tr></thead>
          <tbody>
            {damages.map((d) => (
              <tr key={d.id}>
                <td>#{d.booking_id}</td>
                <td>{maps.vehLabel(maps.vBy[d.vehicle_id]?.vehicle_id || d.vehicle_id)}</td>
                <td>{d.part || "-"}</td>
                <td>{(d.damage_type || "-").replace(/_/g, " ")}</td>
                <td><span className={`pill ${sevTone[d.severity] || "muted"}`}>{d.severity || "-"}</span></td>
                <td>{(d.responsibility || "-").replace(/_/g, " ")}</td>
                <td><span className={`pill ${claimTone[d.claim_status] || "muted"}`}>{d.claim_status || "open"}</span></td>
                <td style={{ textAlign: "right" }}>{rupees(d.amount)}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="btn small" disabled={busy === `damages:${d.id}`} onClick={() => act("damages", d, "recover")}>Recover</button>
                  <button className="btn small" style={{ marginLeft: 6 }} disabled={busy === `damages:${d.id}`} onClick={() => act("damages", d, "close")}>Close</button>
                  <button className="btn small" style={{ marginLeft: 6 }} disabled={busy === `damages:${d.id}`} onClick={() => act("damages", d, "waive")}>Waive</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      <h3 style={{ marginTop: 20 }}>Traffic challans</h3>
      {!challans.length ? <div className="empty">No pending challans. VAHAN lookups against on-rent windows land here for recovery.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Challan</th><th>Vehicle</th><th>Booking</th><th>Offence</th><th>Source</th><th>Recovery</th><th style={{ textAlign: "right" }}>Amount</th><th></th></tr></thead>
          <tbody>
            {challans.map((c) => (
              <tr key={c.id}>
                <td>{c.challan_no || `#${c.id}`}</td>
                <td>{maps.vehLabel(c.vehicle_id)}</td>
                <td>{c.booking_id ? `#${c.booking_id}` : "-"}</td>
                <td>{fmtDate(c.offence_at)}</td>
                <td>{c.source || "-"}</td>
                <td><span className={`pill ${recTone[c.recovery_status] || "muted"}`}>{(c.recovery_status || "pending").replace(/_/g, " ")}</span></td>
                <td style={{ textAlign: "right" }}>{rupees(Number(c.amount || 0) + Number(c.admin_fee || 0))}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="btn small" disabled={busy === `challans:${c.id}`} onClick={() => act("challans", c, "recover")}>Recovered</button>
                  <button className="btn small" style={{ marginLeft: 6 }} disabled={busy === `challans:${c.id}`} onClick={() => act("challans", c, "waive")}>Waive</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </>
  );
}
