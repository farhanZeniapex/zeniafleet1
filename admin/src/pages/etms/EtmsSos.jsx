import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { istDateTime } from "../../api.js";

export default function EtmsSos() {
  const [err, setErr] = useState("");
  const sos = useAsync(() => api("/etms/sos"), []);
  const rows = sos.data?.sos || [];

  const act = async (id, path, body) => {
    try { await api(`/etms/sos/${id}/${path}`, { method: "POST", body: body || {} }); sos.reload(); }
    catch (e) { setErr(e.message); }
  };

  const pill = (s) => {
    const cls = { raised: "bad", acknowledged: "warn", dispatched: "warn", resolved: "ok", false_alarm: "muted" }[s] || "muted";
    return <span className={`pill ${cls}`}>{String(s || "").replace(/_/g, " ")}</span>;
  };

  return (
    <>
      <div className="page-head"><div><h1>SOS &amp; OTP Boarding</h1><div className="sub">Panic response · acknowledge · resolve</div></div></div>
      {err && <div className="error-note">{err}</div>}

      {sos.loading ? <div className="empty">Loading…</div> : !rows.length ? <div className="empty">No SOS events. Quiet is good.</div> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>#</th><th>Raised by</th><th>Trip</th><th>When</th><th>Ack (s)</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>{s.id}</td>
                <td>{s.raised_by_kind}</td>
                <td>{s.trip_id || "-"}</td>
                <td>{istDateTime(s.raised_at)}</td>
                <td>{s.ack_secs != null ? s.ack_secs : "-"}</td>
                <td>{pill(s.status)}</td>
                <td style={{ textAlign: "right" }}>
                  {s.status === "raised" && <button className="btn small" onClick={() => act(s.id, "ack")}>Acknowledge</button>}
                  {["raised", "acknowledged", "dispatched"].includes(s.status) && <>
                    <button className="btn small" style={{ marginLeft: 6 }} onClick={() => act(s.id, "resolve", { note: "resolved" })}>Resolve</button>
                    <button className="btn small" style={{ marginLeft: 6 }} onClick={() => act(s.id, "resolve", { false_alarm: true })}>False alarm</button>
                  </>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </>
  );
}
