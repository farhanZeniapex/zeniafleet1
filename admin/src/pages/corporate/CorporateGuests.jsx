import React, { useState } from "react";
import { api, inr } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";

export default function CorporateGuests() {
  const { loading, data, error } = useAsync(() => api("/corporate/guests"), []);
  const [openId, setOpenId] = useState(null);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Guests 360</h1>
          <div className="sub">Corporate traveller directory across client companies</div>
        </div>
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap guests360-table">
          <table className="guests360-table__grid">
            <thead><tr><th>Guest</th><th>Company</th><th>Phone</th><th>Trips</th><th>Billed</th></tr></thead>
            <tbody>
              {(data?.guests || []).map((g) => (
                <React.Fragment key={g.id}>
                <tr className="guests360-table__row" onClick={() => setOpenId((id) => id === g.id ? null : g.id)} aria-expanded={openId === g.id}>
                  <td>{g.name}</td>
                  <td>{g.customer?.name || "-"}</td>
                  <td className="num">{g.phone || "-"}</td>
                  <td className="num">{g.trips}</td>
                  <td className="num">{inr(g.billed)}</td>
                </tr>
                {openId === g.id && <tr className="guests360-table__details">
                  <td colSpan="5">
                    <div className="guests360-detail">
                      <div><span>Guest</span><b>{g.name || "-"}</b></div>
                      <div><span>Company</span><b>{g.customer?.name || "-"}</b></div>
                      <div><span>Phone</span><b>{g.phone || "-"}</b></div>
                      <div><span>Total trips</span><b>{g.trips || 0}</b></div>
                      <div><span>Total billed</span><b>{inr(g.billed)}</b></div>
                    </div>
                  </td>
                </tr>}
                </React.Fragment>
              ))}
              {!(data?.guests || []).length && <tr><td colSpan="5" className="empty">No guests yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
