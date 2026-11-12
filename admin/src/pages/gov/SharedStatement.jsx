import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import "./shared-statement.css";

/**
 * PUBLIC vendor payment statement: /s/:token  (no sign-in, no console shell).
 *
 * The office shares this link with a vendor, usually on WhatsApp, so it is
 * built for a phone first and prints cleanly on A4. It reads /duty/share/:token,
 * which answers only this vendor's statement for this contract and period, the
 * operator's public brand, and the generated and valid-until dates.
 */
const pad = (n) => String(n).padStart(2, "0");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function dateText(v) {
  if (!v) return null;
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T00:00:00") : new Date(s);
  if (isNaN(d)) return s;
  return `${pad(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()}`;
}
function dateTimeText(v) {
  const d = new Date(v);
  if (isNaN(d)) return dateText(v);
  return `${dateText(d)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const rupees = (n) => {
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? "-" : "") + "₹" + Math.abs(v).toLocaleString("en-IN");
};
const isNum = (t) => t === "money" || t === "int" || t === "days" || t === "pct";
function show(v, t, header, first) {
  if (v == null || v === "") {
    const word = header === "Agreed" || header === "Balance" ? "Not set" : first && t === "date" ? "Date not recorded" : "Not recorded";
    return <span className="ss-nil">{word}</span>;
  }
  if (t === "money") return rupees(v);
  if (t === "date") return dateText(v);
  if (t === "pct") return `${v}%`;
  return String(v);
}
function periodText(p) {
  if (!p || (!p.from && !p.to)) return "All cycles to date";
  if (p.from && p.to) return `${dateText(p.from)} to ${dateText(p.to)}`;
  return p.from ? `From ${dateText(p.from)}` : `Up to ${dateText(p.to)}`;
}

export default function SharedStatement() {
  const { token } = useParams();
  const [state, setState] = useState({ loading: true, data: null, error: "" });

  useEffect(() => {
    document.title = "Payment statement";
    // a shared statement is private to the vendor: keep it out of search engines
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    let live = true;
    fetch(`/duty/share/${encodeURIComponent(token || "")}`, { headers: { Accept: "application/json" } })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok || !j.ok) setState({ loading: false, data: null, error: j.message || "This link could not be opened. Please ask the office to send it again." });
        else {
          setState({ loading: false, data: j, error: "" });
          if (j.brand?.name) document.title = `Payment statement, ${j.brand.name}`;
        }
      })
      .catch(() => { if (live) setState({ loading: false, data: null, error: "Could not reach the server. Check your internet connection and open the link again." }); });
    return () => { live = false; meta.remove(); };
  }, [token]);

  if (state.loading) {
    return <div className="ss"><div className="ss-sheet ss-sheet--msg"><p className="ss-msg">Opening your statement</p></div></div>;
  }
  if (state.error) {
    return (
      <div className="ss">
        <div className="ss-sheet ss-sheet--msg" role="alert">
          <h1 className="ss-msg__title">This statement is not available</h1>
          <p className="ss-msg">{state.error}</p>
        </div>
      </div>
    );
  }

  const { brand = {}, statement: st, generated_at: generatedAt, expires_at: expiresAt } = state.data;
  const contact = [brand.support_phone, brand.support_email].filter(Boolean);
  const t = st.totals || {};

  return (
    <div className="ss">
      <article className="ss-sheet">
        <header className="ss-head">
          <div className="ss-brand">
            {brand.logo_url && <img className="ss-brand__logo" src={brand.logo_url} alt="" />}
            <div>
              <div className="ss-brand__name">{brand.name || "Payment statement"}</div>
              {contact.length > 0 && <div className="ss-brand__contact">{contact.join("  |  ")}</div>}
            </div>
          </div>
          <div className="ss-doc">
            <h1 className="ss-doc__title">Payment statement</h1>
            <div className="ss-doc__sub">Generated on {dateTimeText(generatedAt)}</div>
          </div>
        </header>

        <dl className="ss-meta">
          <div><dt>Vendor</dt><dd>{st.vendor}</dd></div>
          {st.vehicles?.length > 0 && <div><dt>Vehicle{st.vehicles.length === 1 ? "" : "s"}</dt><dd className="ss-mono">{st.vehicles.join(", ")}</dd></div>}
          <div><dt>Contract</dt><dd className="ss-mono">{st.contract?.ref}</dd></div>
          {st.contract?.department && <div><dt>Department</dt><dd>{st.contract.department}{st.contract.city ? `, ${st.contract.city}` : ""}</dd></div>}
          <div><dt>Period</dt><dd>{periodText(st.period)}</dd></div>
        </dl>

        <section className="ss-sum" aria-label="Summary">
          {t.agreed != null && <Tile label="Agreed" value={t.agreed} />}
          <Tile label="Paid" value={t.paid} />
          <Tile label="TDS withheld" value={t.tds} />
          {t.penalty != null && <Tile label="Penalty" value={t.penalty} />}
          {t.balance != null ? <Tile label="Balance" value={t.balance} strong /> : <Tile label="Net paid to you" value={t.net_paid} strong />}
        </section>

        <section className="ss-block">
          <h2 className="ss-h2">Cycle by cycle</h2>
          <StatementTable t={st} empty="No cycles in this period." />
        </section>

        {st.payments?.rows?.length > 0 && (
          <section className="ss-block">
            <h2 className="ss-h2">Payments</h2>
            <StatementTable t={st.payments} />
          </section>
        )}

        {/* no report notes here: the office's notes are written for the office and the API does not send them on a share link */}

        <footer className="ss-foot">
          <div className="ss-foot__dates">
            <span>Generated on <b>{dateTimeText(generatedAt)}</b></span>
            <span>Valid until <b>{dateText(expiresAt)}</b></span>
          </div>
          <p>
            TDS withheld is deposited against your PAN and shows in your Form 26AS.
            {contact.length > 0 ? ` Questions about this statement? Contact ${brand.name || "the office"}: ${contact.join(" or ")}.` : " Questions about this statement? Please contact the office."}
          </p>
          <button type="button" className="ss-print" onClick={() => window.print()}>Print or save as PDF</button>
        </footer>
      </article>
    </div>
  );
}

function Tile({ label, value, strong }) {
  return (
    <div className={`ss-tile${strong ? " ss-tile--strong" : ""}`}>
      <span className="ss-tile__label">{label}</span>
      <span className={`ss-tile__val${value == null ? " ss-tile__val--nil" : ""}`}>{value == null ? "Not recorded" : rupees(value)}</span>
    </div>
  );
}

function StatementTable({ t, empty }) {
  if (!t.rows?.length) return <p className="ss-empty">{empty || "Nothing in this period."}</p>;
  const showTotals = t.totals_row && t.totals_row.some((v, i) => i > 0 && v != null);
  return (
    <table className="ss-table">
      <thead>
        <tr>{t.headers.map((h, i) => <th key={h} scope="col" className={isNum(t.types[i]) ? "ss-num" : ""}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {t.rows.map((r, ri) => (
          <tr key={ri}>
            {r.map((v, ci) => (
              <td key={ci} data-label={t.headers[ci]} className={`${isNum(t.types[ci]) ? "ss-num" : ""}${ci === 0 ? " ss-first" : ""}`}>
                {show(v, t.types[ci], t.headers[ci], ci === 0)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {showTotals && (
        <tfoot>
          <tr>
            {t.totals_row.map((v, i) => (
              <td key={i} data-label={t.headers[i]} className={`${isNum(t.types[i]) ? "ss-num" : ""}${i === 0 ? " ss-first" : ""}${i > 0 && v == null ? " ss-blank" : ""}`}>
                {i === 0 ? "Total" : v == null ? "" : show(v, t.types[i], t.headers[i])}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  );
}
