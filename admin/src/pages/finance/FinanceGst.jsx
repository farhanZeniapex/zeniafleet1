import React, { useState } from "react";
import { api, inr, openPdf } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";

/**
 * ZENIA FINANCE F6: the GST month, ready to file.
 * GSTR-1 straight from the documents (consolidated invoices AND per-trip
 * bills), GSTR-3B output vs ITC, the RCM register, portal-format CSVs, 2B
 * purchase recon, and the one-way "mark filed & lock" that freezes the month.
 */
const EM = "#047857";
const num = (n) => inr(Math.round(Number(n) || 0));
const td = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
const dmy = (v) => (v ? new Date(v).toLocaleDateString("en-GB") : "-");

function useIsMaster() {
  return React.useMemo(() => {
    try {
      const u = JSON.parse(localStorage.getItem("fleet_ops_user") || "{}");
      return ["org_owner", "org_admin", "platform_admin"].includes(u.role)
        || u.is_admin_role || u.role_key === "super" || /super admin/i.test(u.roleLabel || "");
    } catch { return false; }
  }, []);
}

function Recon2BModal({ period, onClose }) {
  const [json, setJson] = useState("");
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const onFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => setJson(String(r.result || ""));
    r.readAsText(f);
  };
  const go = async () => {
    setBusy(true); setErr("");
    try { setOut(await api("/finance/gst/recon-2b", { method: "POST", body: { period, json } })); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={`GSTR-2B reconciliation · ${period}`} onClose={onClose} wide>
      {!out ? (
        <>
          <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginBottom: 8 }}>
            Download the month's 2B JSON from the GST portal and drop it here: it is compared against the F4 purchase bills.
          </div>
          <input type="file" accept=".json" onChange={onFile} style={{ marginBottom: 8 }} />
          <textarea className="input" rows={8} style={{ width: "100%", fontFamily: "monospace", fontSize: 11 }}
            placeholder='{"data":{"docdata":{"b2b":[...]}}}' value={json} onChange={(e) => setJson(e.target.value)} />
          {err && <div className="pill bad" style={{ marginTop: 8 }}>{err}</div>}
          <button className="btn primary" style={{ marginTop: 10 }} disabled={busy || !json.trim()} onClick={go}>
            {busy ? "Comparing…" : "Compare"}
          </button>
        </>
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            <span className="pill ok">{out.summary.matched} matched · ITC confirmed {num(out.summary.itc_confirmed)}</span>
            <span className="pill warn">{out.summary.in_books_only} in books only · ITC at risk {num(out.summary.itc_at_risk)}</span>
            <span className="pill">{out.summary.in_2b_only} in 2B only (bill not entered)</span>
          </div>
          {out.in_books_only.length > 0 && (
            <>
              <div className="section-title">In our books, NOT in 2B: supplier hasn't filed; ITC at risk</div>
              <table className="table small"><tbody>
                {out.in_books_only.map((x) => (
                  <tr key={x.id}><td>{x.vendor}</td><td>{x.gstin || "no GSTIN on vendor"}</td><td>{x.no || "-"}</td>
                    <td style={td}>{num(x.tax)}</td><td>{x.itc_eligible ? <span className="pill warn" style={{ fontSize: 10 }}>ITC claimed</span> : <span className="pill" style={{ fontSize: 10 }}>blocked anyway</span>}</td></tr>
                ))}
              </tbody></table>
            </>
          )}
          {out.in_2b_only.length > 0 && (
            <>
              <div className="section-title">In 2B, NOT in our books: enter these bills to claim what's yours</div>
              <table className="table small"><tbody>
                {out.in_2b_only.map((x, i) => (
                  <tr key={i}><td>{x.supplier}</td><td>{x.gstin}</td><td>{x.no}</td><td>{dmy(x.date)}</td><td style={td}>{num(x.tax)}</td></tr>
                ))}
              </tbody></table>
            </>
          )}
          <button className="btn ghost small" style={{ marginTop: 10 }} onClick={() => setOut(null)}>← Compare another file</button>
        </>
      )}
    </Modal>
  );
}

export default function FinanceGst() {
  const [period, setPeriod] = useState(() => {
    const d = new Date(); d.setMonth(d.getMonth() - 1);
    return d.toISOString().slice(0, 7);
  });
  const [tab, setTab] = useState("gstr1");
  const { data: g1, reload: r1 } = useAsync(() => api(`/finance/gst/gstr1?period=${period}`), [period]);
  const { data: g3 } = useAsync(() => api(`/finance/gst/gstr3b?period=${period}`), [period]);
  const isMaster = useIsMaster();
  const [show2b, setShow2b] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState("");

  const csv = (section) => openPdf(`/finance/gst/gstr1.csv?period=${period}&section=${section}`, { download: `GSTR1-${section}-${period}.csv` });
  const lock = async () => {
    if (!window.confirm(`Mark ${period} as FILED? Every invoice and note of the month locks permanently: corrections after this are credit/debit notes only.`)) return;
    setBusy(true); setFlash("");
    try {
      const r = await api("/finance/gst/lock-period", { method: "POST", body: { period } });
      setFlash(`${r.locked_documents} document(s) locked · ${period} marked filed`); r1();
    } catch (e) { setFlash(e.message); }
    finally { setBusy(false); }
  };

  const t = g1?.totals || {};
  const TabBtn = ({ k, children }) => (
    <button className={`btn small ${tab === k ? "primary" : "ghost"}`} onClick={() => setTab(k)}>{children}</button>
  );
  return (
    <>
      <div className="page-head">
        <div><h1>GST Returns</h1><div className="sub">GSTR-1 · GSTR-3B · RCM register · 2B recon · F6</div></div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input className="input" type="month" style={{ width: 160 }} value={period} onChange={(e) => setPeriod(e.target.value)} />
          <button className="btn ghost small" onClick={() => setShow2b(true)}>2B recon</button>
          {isMaster && (g1?.filed_at
            ? <span className="pill bad">🔒 filed {dmy(g1.filed_at)}</span>
            : <button className="btn small" style={{ background: "#b45309" }} disabled={busy} onClick={lock}>Mark filed & lock</button>)}
        </div>
      </div>
      <div className="card" style={{ background: "#fffbeb", border: "1px solid #f2e2b3", fontSize: 12.5, color: "#8a6d1a", marginBottom: 12 }}>
        <b>Working papers, not the filing:</b> during the parallel run these numbers exist to be CHECKED against
        Zoho's GSTR-1 for the same month. File from Zoho until the cutover.
      </div>
      <div className="stat-row">
        <div className="stat"><div className="k">Documents · {period}</div><div className="v">{t.docs ?? 0}</div></div>
        <div className="stat"><div className="k">Taxable value</div><div className="v">{num(t.taxable)}</div></div>
        <div className="stat"><div className="k">Tax (CGST+SGST+IGST)</div><div className="v">{num((t.cgst || 0) + (t.sgst || 0) + (t.igst || 0))}</div></div>
        <div className="stat"><div className="k">RCM supplies (recipient pays)</div><div className="v">{num(t.rcm_taxable)}</div></div>
        <div className="stat accent"><div className="k">3B net payable (after ITC {num(g3?.itc?.eligible)})</div><div className="v">{num(g3?.net_payable)}</div></div>
      </div>
      {flash && <div className="pill" style={{ marginBottom: 8 }}>{flash}</div>}

      <div className="statebar" style={{ gap: 8, marginBottom: 10 }}>
        <TabBtn k="gstr1">GSTR-1 · B2B ({(g1?.b2b || []).length})</TabBtn>
        <TabBtn k="b2cs">B2C ({(g1?.b2cs || []).length})</TabBtn>
        <TabBtn k="cdnr">Notes ({(g1?.cdnr || []).length})</TabBtn>
        <TabBtn k="hsn">HSN/SAC</TabBtn>
        <TabBtn k="rcm">RCM register</TabBtn>
        <TabBtn k="gstr3b">GSTR-3B</TabBtn>
        {tab !== "gstr3b" && (
          <button className="btn ghost small" style={{ marginLeft: "auto" }}
            onClick={() => csv(tab === "gstr1" ? "b2b" : tab)}>⬇ CSV (portal format)</button>
        )}
      </div>

      {tab === "gstr1" && (
        <table className="table">
          <thead><tr><th>GSTIN</th><th>Client</th><th>Doc no</th><th>Date</th><th>POS</th><th>RCM</th>
            <th style={td}>Taxable</th><th style={td}>IGST</th><th style={td}>CGST</th><th style={td}>SGST</th><th style={td}>Total</th></tr></thead>
          <tbody>
            {(g1?.b2b || []).map((d, i) => (
              <tr key={i}>
                <td style={{ fontSize: 12 }}>{d.buyer_gstin}</td><td>{d.client}</td>
                <td><b>{d.no}</b>{d.locked ? " 🔒" : ""}</td><td>{dmy(d.date)}</td><td>{d.pos}</td>
                <td>{d.rcm ? <span className="pill warn" style={{ fontSize: 10 }}>Y</span> : "N"}</td>
                <td style={td}>{num(d.taxable)}</td><td style={td}>{d.igst ? num(d.igst) : ""}</td>
                <td style={td}>{d.cgst ? num(d.cgst) : ""}</td><td style={td}>{d.sgst ? num(d.sgst) : ""}</td>
                <td style={{ ...td, fontWeight: 700 }}>{num(d.total)}</td>
              </tr>
            ))}
            {!(g1?.b2b || []).length && <tr><td colSpan={11} style={{ padding: 18, color: "var(--ink-faint)" }}>No B2B documents in {period}.</td></tr>}
          </tbody>
        </table>
      )}
      {tab === "b2cs" && (
        <table className="table" style={{ maxWidth: 720 }}>
          <thead><tr><th>Place of supply</th><th style={td}>Rate %</th><th style={td}>Docs</th><th style={td}>Taxable</th><th style={td}>IGST</th><th style={td}>CGST</th><th style={td}>SGST</th></tr></thead>
          <tbody>
            {(g1?.b2cs || []).map((r, i) => (
              <tr key={i}><td>{r.pos}</td><td style={td}>{r.rate}</td><td style={td}>{r.docs}</td>
                <td style={td}>{num(r.taxable)}</td><td style={td}>{num(r.igst)}</td><td style={td}>{num(r.cgst)}</td><td style={td}>{num(r.sgst)}</td></tr>
            ))}
            {!(g1?.b2cs || []).length && <tr><td colSpan={7} style={{ padding: 18, color: "var(--ink-faint)" }}>No B2C supplies in {period}.</td></tr>}
          </tbody>
        </table>
      )}
      {tab === "cdnr" && (
        <table className="table">
          <thead><tr><th>Note no</th><th>Type</th><th>Client</th><th>Date</th><th>Reason</th><th style={td}>Taxable</th><th style={td}>Tax</th><th style={td}>Value</th></tr></thead>
          <tbody>
            {(g1?.cdnr || []).map((d, i) => (
              <tr key={i}><td><b>{d.no}</b></td><td>{d.kind === "credit_note" ? "Credit" : "Debit"}</td><td>{d.client}</td>
                <td>{dmy(d.date)}</td><td>{d.reason}</td><td style={td}>{num(d.taxable)}</td><td style={td}>{num(d.tax)}</td><td style={td}>{num(d.total)}</td></tr>
            ))}
            {!(g1?.cdnr || []).length && <tr><td colSpan={8} style={{ padding: 18, color: "var(--ink-faint)" }}>No credit/debit notes in {period}.</td></tr>}
          </tbody>
        </table>
      )}
      {tab === "hsn" && (
        <table className="table" style={{ maxWidth: 760 }}>
          <thead><tr><th>SAC</th><th style={td}>Docs</th><th style={td}>Taxable</th><th style={td}>IGST</th><th style={td}>CGST</th><th style={td}>SGST</th></tr></thead>
          <tbody>
            {(g1?.hsn || []).map((r, i) => (
              <tr key={i}><td><b>{r.sac}</b> · Passenger transport</td><td style={td}>{r.docs}</td>
                <td style={td}>{num(r.taxable)}</td><td style={td}>{num(r.igst)}</td><td style={td}>{num(r.cgst)}</td><td style={td}>{num(r.sgst)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {tab === "rcm" && <RcmTab period={period} />}
      {tab === "gstr3b" && g3 && (
        <div style={{ maxWidth: 640 }}>
          <table className="table">
            <tbody>
              <tr><td>3.1(a) Outward taxable supplies (forward charge)</td><td style={td}>{num(g3.outward.taxable)}</td></tr>
              <tr><td style={{ paddingLeft: 26 }}>IGST</td><td style={td}>{num(g3.outward.igst)}</td></tr>
              <tr><td style={{ paddingLeft: 26 }}>CGST</td><td style={td}>{num(g3.outward.cgst)}</td></tr>
              <tr><td style={{ paddingLeft: 26 }}>SGST</td><td style={td}>{num(g3.outward.sgst)}</td></tr>
              <tr><td>Supplies under RCM (tax payable by recipient) · {g3.rcm_outward.docs} doc(s)</td><td style={td}>{num(g3.rcm_outward.taxable)}</td></tr>
              <tr><td>4. Eligible ITC (from {g3.itc.bills} purchase bill(s))</td><td style={td}>{num(g3.itc.eligible)}</td></tr>
              <tr><td style={{ color: "var(--ink-faint)" }}>Blocked GST kept in expense cost (5% scheme)</td><td style={{ ...td, color: "var(--ink-faint)" }}>{num(g3.itc.blocked_in_cost)}</td></tr>
              <tr style={{ fontWeight: 800 }}><td>Net tax payable in cash</td><td style={{ ...td, color: EM }}>{num(g3.net_payable)}</td></tr>
            </tbody>
          </table>
        </div>
      )}

      {show2b && <Recon2BModal period={period} onClose={() => setShow2b(false)} />}
    </>
  );
}

function RcmTab({ period }) {
  const { data } = useAsync(() => api(`/finance/gst/rcm-register?period=${period}`), [period]);
  return (
    <>
      <div className="card" style={{ fontSize: 12.5, color: "var(--ink-soft)", marginBottom: 10, maxWidth: 700 }}>{data?.note}</div>
      <table className="table" style={{ maxWidth: 900 }}>
        <thead><tr><th>Doc no</th><th>Date</th><th>Recipient</th><th>GSTIN</th><th>POS</th><th style={{ textAlign: "right" }}>Taxable</th><th style={{ textAlign: "right" }}>Tax payable by them @5%</th></tr></thead>
        <tbody>
          {(data?.rows || []).map((d, i) => (
            <tr key={i}><td><b>{d.no}</b></td><td>{dmy(d.date)}</td><td>{d.client}</td><td style={{ fontSize: 12 }}>{d.buyer_gstin}</td><td>{d.pos}</td>
              <td style={td}>{num(d.taxable)}</td><td style={td}>{num(d.taxable * 0.05)}</td></tr>
          ))}
          {!(data?.rows || []).length && <tr><td colSpan={7} style={{ padding: 18, color: "var(--ink-faint)" }}>No RCM supplies in {period}.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
