import React from "react";
import { api, inr } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";

export default function CorporateGuests() {
  const { loading, data, error } = useAsync(() => api("/corporate/guests"), []);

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
        <div className="table-wrap">
          <table>
            <thead><tr><th>Guest</th><th>Company</th><th>Phone</th><th>Trips</th><th>Billed</th></tr></thead>
            <tbody>
              {(data?.guests || []).map((g) => (
                <tr key={g.id}>
                  <td>{g.name}</td>
                  <td>{g.customer?.name || "-"}</td>
                  <td className="num">{g.phone || "-"}</td>
                  <td className="num">{g.trips}</td>
                  <td className="num">{inr(g.billed)}</td>
                </tr>
              ))}
              {!(data?.guests || []).length && <tr><td colSpan="5" className="empty">No guests yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
