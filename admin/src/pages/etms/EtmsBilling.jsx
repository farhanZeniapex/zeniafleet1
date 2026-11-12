import React, { useState } from "react";
import { api, inr } from "../../api.js";
import { useCustomer, CustomerBar } from "./_shared.jsx";

const thisMonth = () => new Date().toISOString().slice(0, 7);

export default function EtmsBilling() {
  const cust = useCustomer();
  const [period, setPeriod] = useState(thisMonth());
  const [rate, setRate] = useState({ per_trip: 150, per_km: 12, gst_pct: 5 });
  const [vendor, setVendor] = useState({ per_trip: 120, per_km: 10 });
  const [result, setResult] = useState(null);
  const [err, setErr] = useState("");
  const [createInvoice, setCreateInvoice] = useState(true);

  const run = async () => {
    setErr(""); setResult(null);
    try {
      const r = await api("/etms/billing/run", { method: "POST", body: { customer_id: cust.customerId, period, create_invoice: createInvoice, rate: { per_trip: Number(rate.per_trip), per_km: Number(rate.per_km), gst_pct: Number(rate.gst_pct) }, vendor_rate: { per_trip: Number(vendor.per_trip), per_km: Number(vendor.per_km) } } });
      setResult(r);
    } catch (e) { setErr(e.message); }
  };

  return (
    <>
      <div className="page-head"><div><h1>Transport Billing</h1><div className="sub">Month close · GST invoice · vendor payout</div></div></div>

      <CustomerBar {...cust}>
        <div className="field-block" style={{ marginBottom: 0 }}><label>Period</label><input type="month" className="input" value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
      </CustomerBar>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Rate card</h3>
        <div className="chiprow" style={{ gap: 12, flexWrap: "wrap" }}>
          <div className="field-block"><label>Client / trip (₹)</label><input className="input" value={rate.per_trip} onChange={(e) => setRate({ ...rate, per_trip: e.target.value })} /></div>
          <div className="field-block"><label>Client / km (₹)</label><input className="input" value={rate.per_km} onChange={(e) => setRate({ ...rate, per_km: e.target.value })} /></div>
          <div className="field-block"><label>GST %</label><input className="input" value={rate.gst_pct} onChange={(e) => setRate({ ...rate, gst_pct: e.target.value })} /></div>
          <div className="field-block"><label>Vendor / trip (₹)</label><input className="input" value={vendor.per_trip} onChange={(e) => setVendor({ ...vendor, per_trip: e.target.value })} /></div>
          <div className="field-block"><label>Vendor / km (₹)</label><input className="input" value={vendor.per_km} onChange={(e) => setVendor({ ...vendor, per_km: e.target.value })} /></div>
        </div>
        <label className="chiprow" style={{ gap: 8, alignItems: "center", marginTop: 12 }}>
          <input type="checkbox" checked={createInvoice} onChange={(e) => setCreateInvoice(e.target.checked)} /> Raise the GST tax invoice in the corporate book
        </label>
        {/* QA-2026-11 E35: without the invoice this is a preview; trips are only closed when the invoice is raised */}
        {!createInvoice && <div className="sub" style={{ marginTop: 6 }}>Preview only: nothing is saved and the trips stay open for billing.</div>}
        <button className="btn" style={{ background: "var(--indigo)", marginTop: 8 }} disabled={!cust.customerId} onClick={run}>{createInvoice ? "Run month close" : "Preview month close"}</button>
      </div>

      {err && <div className="error-note">{err}</div>}

      {result && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{result.period} · {result.trip_count} completed trips</h3>
          {result.invoice && <div className="pill ok" style={{ marginBottom: 10 }}>GST invoice raised: {result.invoice.invoice_no}</div>}
          {result.preview && result.trip_count > 0 && <div className="pill warn" style={{ marginBottom: 10 }}>Preview: no invoice raised, trips not marked billed</div>}
          {result.trip_count === 0 ? <div className="empty">No completed trips to bill in this period.</div> : (
            <>
              <div className="kpi-row" style={{ marginBottom: 12 }}>
                <div className="kpi"><div className="stat">{inr(result.client.subtotal)}</div><label>Subtotal</label></div>
                <div className="kpi"><div className="stat">{inr(result.client.gst)}</div><label>GST ({result.client.gst_pct}%)</label></div>
                <div className="kpi kpi--good"><div className="stat">{inr(result.client.total)}</div><label>Client invoice total</label></div>
              </div>
              {result.vendor_payouts.length > 0 && (
                <>
                  <h4>Vendor payouts</h4>
                  <div className="table-wrap"><table className="table"><thead><tr><th>Vendor</th><th>Trips</th><th>Amount</th><th>Vendor bill</th></tr></thead>
                    <tbody>{result.vendor_payouts.map((v) => <tr key={v.vendor_id}><td>{v.vendor_id}</td><td>{v.trip_count ?? "-"}</td><td>{inr(v.amount)}</td><td>{v.bill_no || (result.preview ? "on close" : "-")}</td></tr>)}</tbody></table></div>
                </>
              )}
              {result.by_cost_centre.length > 0 && (
                <>
                  <h4>Cost-centre chargeback</h4>
                  <div className="table-wrap"><table className="table"><thead><tr><th>Cost centre</th><th>Amount</th></tr></thead>
                    <tbody>{result.by_cost_centre.map((c, i) => <tr key={i}><td>{c.cost_centre_id || "Unassigned"}</td><td>{inr(c.amount)}</td></tr>)}</tbody></table></div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
