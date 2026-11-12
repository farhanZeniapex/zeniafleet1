import React, { useState } from "react";
import { api, inr, currentUser } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";

const monthEdge = (shift) => {
  const d = new Date();
  const a = new Date(d.getFullYear(), d.getMonth() + shift, 1);
  const b = new Date(d.getFullYear(), d.getMonth() + shift + 1, 0);
  const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  return [iso(a), iso(b)];
};

/**
 * Margin Register: every trip's ESTIMATED margin (fixed at booking) beside its
 * FINAL margin (auto = invoiced billing − actual payout), the gap between them,
 * and an editable override that wins when set. The final number moves the moment
 * the driver payment changes, so nothing here is static.
 */
export default function CorporateMargin() {
  const [period, setPeriod] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [clientId, setClientId] = useState("");
  const [only, setOnly] = useState("all"); // all | est | final | override
  const [toast, setToast] = useState("");
  const [editing, setEditing] = useState(null); // trip row being overridden

  const [lo, hi] = period === "this" ? monthEdge(0) : period === "last" ? monthEdge(-1)
    : period === "custom" ? [from, to] : ["", ""];
  const qs = new URLSearchParams();
  if (lo) qs.set("from", lo);
  if (hi) qs.set("to", hi);
  if (clientId) qs.set("client_id", clientId);

  const { loading, data, error, reload } = useAsync(() => api(`/corporate/margin${qs.toString() ? `?${qs}` : ""}`),
    [period, from, to, clientId]);
  const { data: cl } = useAsync(() => api("/corporate/clients"), []);
  const allClients = cl?.clients || [];

  const role = sessionStorage.getItem("fleet_ops_view_role") || currentUser()?.role;
  const locked = role === "dispatcher" || role === "ops_manager";

  const say = (m) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? "" : t)), 3000); };

  if (locked) {
    return (
      <>
        <div className="page-head"><div><h1>Margin Register</h1><div className="sub">Estimated vs final margin per trip</div></div></div>
        <div className="card" style={{ maxWidth: 480, textAlign: "center", padding: 40 }}>
          <div style={{ fontSize: 30 }}>🔒</div>
          <p style={{ fontWeight: 700, marginTop: 8 }}>Margins hidden for this role</p>
          <p style={{ color: "var(--ink-soft)", fontSize: 13 }}>Switch "Viewing as" to Super Admin to see the margin register.</p>
        </div>
      </>
    );
  }

  const all = data?.trips || [];
  const totals = data?.totals || { est_margin: 0, final_margin: 0, est_billing: 0, final_billing: 0, final_margin_pct: 0 };
  const trips = all.filter((t) =>
    only === "est" ? !t.is_final : only === "final" ? t.is_final : only === "override" ? t.margin_override != null : true);
  const gapTotal = totals.final_margin - totals.est_margin;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Margin Register</h1>
          <div className="sub">Estimate is fixed at booking · final = invoiced billing − actual payout · override wins · excludes archived</div>
        </div>
      </div>

      <div className="statebar" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {[["all", "All time"], ["this", "This month"], ["last", "Last month"], ["custom", "Custom"]].map(([k, label]) => (
          <button key={k} className={`ph-chip ${period === k ? "on" : ""}`} onClick={() => setPeriod(k)}>{label}</button>
        ))}
        {period === "custom" && (
          <>
            <input className="input" type="date" style={{ width: 150 }} value={from} onChange={(e) => setFrom(e.target.value)} />
            <span style={{ color: "var(--ink-faint)" }}>→</span>
            <input className="input" type="date" style={{ width: 150 }} value={to} onChange={(e) => setTo(e.target.value)} />
          </>
        )}
        <select className="input" style={{ width: 220 }} value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">All clients</option>
          {allClients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input" style={{ width: 170 }} value={only} onChange={(e) => setOnly(e.target.value)}>
          <option value="all">All trips</option>
          <option value="est">On estimate only</option>
          <option value="final">Finalised only</option>
          <option value="override">Overridden only</option>
        </select>
        {(period !== "all" || clientId || only !== "all") && (
          <button className="btn ghost small" onClick={() => { setPeriod("all"); setClientId(""); setOnly("all"); setFrom(""); setTo(""); }}>Clear</button>
        )}
      </div>

      {toast && <div className="toast" style={{ marginBottom: 10 }}>{toast}</div>}
      {loading && <div className="empty">Loading…</div>}
      {error && <div className="error-note">{error}</div>}
      {!loading && !error && (
        <>
          <div className="stat-row">
            <div className="stat"><div className="k">Estimated margin</div><div className="v">{inr(totals.est_margin)}</div></div>
            <div className="stat accent"><div className="k">Final margin</div><div className="v">{inr(totals.final_margin)}</div></div>
            <div className="stat"><div className="k">Est → final drift</div><div className="v" style={{ color: gapTotal < 0 ? "var(--bad)" : "var(--ok)" }}>{gapTotal >= 0 ? "+" : ""}{inr(gapTotal)}</div></div>
            <div className="stat"><div className="k">Blended margin</div><div className="v">{totals.final_margin_pct}%</div></div>
          </div>

          <div className="card" style={{ padding: 0, overflow: "hidden" }}>
            <div className="table-wrap">
              <table className="ctable">
                <thead>
                  <tr>
                    <th>Trip</th><th>Client · guest</th><th className="num">Billed</th><th className="num">Payout</th>
                    <th className="num">Est. margin</th><th className="num">Final margin</th><th className="num">Drift</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {trips.map((t) => {
                    const drift = t.final_margin - t.est_margin;
                    return (
                      <tr key={t.id}>
                        <td>
                          <b>{t.trip_code}</b>
                          <div className="cmut" style={{ fontSize: 11 }}>{t.trip_date || "-"}{t.bill_no ? ` · ${t.bill_no}` : ""}</div>
                        </td>
                        <td style={{ fontSize: 12.5 }}>{t.client || "-"}<div className="cmut" style={{ fontSize: 11 }}>{t.guest_name || t.route || ""}</div></td>
                        <td className="num" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {inr(t.final_billing)}{!t.invoiced && <div className="cmut" style={{ fontSize: 10 }}>est</div>}
                        </td>
                        <td className="num" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {inr(t.actual_cost)}{t.vendor_paid > 0 ? <div className="cmut" style={{ fontSize: 10 }}>paid</div> : <div className="cmut" style={{ fontSize: 10 }}>committed</div>}
                        </td>
                        <td className="num cmut" style={{ fontVariantNumeric: "tabular-nums" }}>{inr(t.est_margin)}</td>
                        <td className="num" style={{ fontVariantNumeric: "tabular-nums", fontWeight: 700, color: t.final_margin < 0 ? "var(--bad)" : "var(--ok)" }}>
                          {inr(t.final_margin)}
                          {t.margin_override != null && <span title={t.margin_note || "manual override"} style={{ marginLeft: 5, fontSize: 9, fontWeight: 800, color: "#fff", background: "var(--teal)", borderRadius: 999, padding: "1px 6px" }}>SET</span>}
                        </td>
                        <td className="num" style={{ fontVariantNumeric: "tabular-nums", color: drift < 0 ? "var(--bad)" : drift > 0 ? "var(--ok)" : "var(--ink-faint)" }}>
                          {drift === 0 ? "-" : `${drift > 0 ? "+" : ""}${inr(drift)}`}
                        </td>
                        <td>
                          {!t.is_final && <span className="pill warn" style={{ fontSize: 10 }}>estimate</span>}
                          {t.is_final && t.margin_override == null && <span className="pill" style={{ fontSize: 10, background: "var(--teal-wash)", color: "var(--teal-dark)" }}>final</span>}
                          <button className="btn ghost small" style={{ marginLeft: 6 }} onClick={() => setEditing(t)}>Adjust</button>
                        </td>
                      </tr>
                    );
                  })}
                  {!trips.length && <tr><td colSpan="8" className="empty">No trips match this filter.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {editing && (
        <OverrideModal trip={editing} onClose={() => setEditing(null)}
          onSaved={(msg) => { setEditing(null); say(msg); reload(); }} />
      )}
    </>
  );
}

/** Type a final margin by hand (or clear it back to the auto figure). */
function OverrideModal({ trip, onClose, onSaved }) {
  const [val, setVal] = useState(trip.margin_override != null ? String(trip.margin_override) : "");
  const [note, setNote] = useState(trip.margin_note || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const save = async (clear) => {
    setBusy(true); setErr("");
    try {
      await api(`/corporate/trips/${trip.id}/margin`, {
        method: "PATCH",
        body: clear ? { margin_override: "" } : { margin_override: val, margin_note: note },
      });
      onSaved(clear ? `${trip.trip_code}: override cleared` : `${trip.trip_code}: final margin set to ₹${val}`);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={`Adjust margin · ${trip.trip_code}`} onClose={onClose}
      actions={<>
        <button className="btn ghost small" disabled={busy || trip.margin_override == null} onClick={() => save(true)}>Clear override</button>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={busy || val === ""} onClick={() => save(false)}>{busy ? "Saving…" : "Set margin"}</button>
      </>}>
      <div className="cb-ref" style={{ marginBottom: 12 }}>
        Auto final margin is <b>{inr(trip.auto_margin)}</b> ({inr(trip.final_billing)} billed − {inr(trip.actual_cost)} {trip.vendor_paid > 0 ? "paid" : "committed"}).
        Type a figure to override it, or clear to go back to auto.
      </div>
      <label className="field">Final margin (₹)</label>
      <input className="input" inputMode="decimal" autoFocus value={val}
        placeholder={`auto ${inr(trip.auto_margin)}`}
        onChange={(e) => setVal(e.target.value.replace(/[^0-9.\-]/g, ""))} />
      <label className="field" style={{ marginTop: 10 }}>Why (optional)</label>
      <input className="input" value={note} maxLength={255}
        placeholder="e.g. driver overpaid, adjusted at settlement" onChange={(e) => setNote(e.target.value)} />
      {err && <div className="error-note" style={{ marginTop: 8 }}>{err}</div>}
    </Modal>
  );
}
