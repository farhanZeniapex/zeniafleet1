import React, { useState, useMemo } from "react";
import { api, inr } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { useCustomer, CustomerBar } from "./_shared.jsx";
import "./etms.css";

const thisMonth = () => new Date().toISOString().slice(0, 7);

export default function EtmsBilling() {
  const cust = useCustomer();
  const [period, setPeriod] = useState(thisMonth());

  // Rate card state
  const [rateModel, setRateModel] = useState("slab"); // slab | flat_km | per_seat
  const [rate, setRate] = useState({
    per_trip: 650,
    included_km: 15,
    per_km: 15,
    night_escort_fee: 250,
    gst_pct: 5,
  });

  const [vendorRate, setVendorRate] = useState({
    per_trip: 500,
    included_km: 15,
    per_km: 12,
    escort_payout: 200,
  });

  const [result, setResult] = useState(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState("calculator"); // calculator | invoices
  const [viewInvoice, setViewInvoice] = useState(null);

  // Fetch Historical Invoices for this Client
  const invoicesQ = useAsync(
    () => (cust.customerId ? api(`/etms/billing/invoices?customer_id=${cust.customerId}`) : Promise.resolve({ invoices: [] })),
    [cust.customerId, result]
  );

  const invoices = invoicesQ.data?.invoices || [];

  // Run Preview or Final Commit
  const runBilling = async (commit = false) => {
    setErr("");
    setLoading(true);
    try {
      const res = await api("/etms/billing/run", {
        method: "POST",
        body: {
          customer_id: cust.customerId,
          period,
          create_invoice: commit,
          rate: {
            per_trip: Number(rate.per_trip),
            included_km: Number(rate.included_km),
            per_km: Number(rate.per_km),
            night_escort_fee: Number(rate.night_escort_fee),
            gst_pct: Number(rate.gst_pct),
          },
          vendor_rate: {
            per_trip: Number(vendorRate.per_trip),
            included_km: Number(vendorRate.included_km),
            per_km: Number(vendorRate.per_km),
            escort_payout: Number(vendorRate.escort_payout),
          },
        },
      });

      if (!res.ok) throw new Error(res.message || "Billing calculation failed");
      setResult(res);
      if (commit) {
        invoicesQ.reload();
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };

  // Quick Action: Complete All Test Trips
  const completeTestTrips = async () => {
    try {
      setErr("");
      const res = await api("/etms/billing/complete-all-test", {
        method: "POST",
        body: { customer_id: cust.customerId },
      });
      alert(`Success: ${res.completed_count} open trips marked completed and ready for billing!`);
      runBilling(false);
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <>
      {/* PAGE HEADER */}
      <div className="etms-header">
        <div>
          <h1>
            Smart Corporate Transport Billing
            <span className="etms-badge etms-badge--ok" style={{ textTransform: "uppercase" }}>
              GST SAC 9964
            </span>
          </h1>
          <div className="sub">
            Dynamic pricing slabs · Night escort guard surcharges · Line-item tax invoices · Vendor margin analytics
          </div>
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <button
            className="etms-btn etms-btn--ghost"
            onClick={completeTestTrips}
            title="Mark any live/allocated test trips as completed for quick billing demo"
          >
            ⚡ Complete Demo Trips
          </button>
        </div>
      </div>

      {/* FILTER & PERIOD SELECTOR */}
      <CustomerBar {...cust}>
        <div className="field-block" style={{ marginBottom: 0, minWidth: 160 }}>
          <label>Billing Month / Period</label>
          <input
            type="month"
            className="etms-input"
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value);
              setResult(null);
            }}
          />
        </div>

        {/* View Switcher Tabs */}
        <div style={{ display: "flex", gap: 6, alignSelf: "flex-end" }}>
          <button
            className={activeTab === "calculator" ? "etms-btn etms-btn--primary" : "etms-btn etms-btn--ghost"}
            onClick={() => setActiveTab("calculator")}
          >
            📊 Rate Card &amp; Month Close
          </button>
          <button
            className={activeTab === "invoices" ? "etms-btn etms-btn--primary" : "etms-btn etms-btn--ghost"}
            onClick={() => setActiveTab("invoices")}
          >
            🧾 Issued Tax Invoices ({invoices.length})
          </button>
        </div>
      </CustomerBar>

      {/* ERROR MESSAGE */}
      {err && (
        <div className="etms-banner etms-banner--bad" style={{ marginBottom: 16 }}>
          <strong>Billing Error:</strong> {err}
        </div>
      )}

      {/* TAB 1: CALCULATOR & MONTH CLOSE */}
      {activeTab === "calculator" && (
        <>
          {/* RATE CARD CONFIGURATOR CARD */}
          <div className="card" style={{ marginBottom: 16, padding: 20 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16 }}>Client Contract &amp; Dynamic Pricing Rules</h3>
                <div className="sub" style={{ fontSize: 11 }}>
                  Configure base trip rates, included km allowance, escort security surcharges, and vendor costs
                </div>
              </div>

              {/* Model Selector Pills */}
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className="btn small"
                  style={{
                    background: rateModel === "slab" ? "var(--ink)" : "var(--bg)",
                    color: rateModel === "slab" ? "var(--surface)" : "var(--text-2)",
                    fontWeight: 600,
                  }}
                  onClick={() => {
                    setRateModel("slab");
                    setRate({ per_trip: 650, included_km: 15, per_km: 15, night_escort_fee: 250, gst_pct: 5 });
                  }}
                >
                  Slab: Base + Extra KM
                </button>
                <button
                  className="btn small"
                  style={{
                    background: rateModel === "flat_km" ? "var(--ink)" : "var(--bg)",
                    color: rateModel === "flat_km" ? "var(--surface)" : "var(--text-2)",
                    fontWeight: 600,
                  }}
                  onClick={() => {
                    setRateModel("flat_km");
                    setRate({ per_trip: 0, included_km: 0, per_km: 18, night_escort_fee: 250, gst_pct: 5 });
                  }}
                >
                  Flat Per-KM (₹18/km)
                </button>
              </div>
            </div>

            {/* Inputs Grid */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
                gap: 14,
                marginBottom: 16,
              }}
            >
              <div className="field-block" style={{ marginBottom: 0 }}>
                <label>Client Base / Trip (₹)</label>
                <input
                  type="number"
                  className="etms-input"
                  value={rate.per_trip}
                  onChange={(e) => setRate({ ...rate, per_trip: e.target.value })}
                />
              </div>

              <div className="field-block" style={{ marginBottom: 0 }}>
                <label>Included KM / Trip</label>
                <input
                  type="number"
                  className="etms-input"
                  value={rate.included_km}
                  onChange={(e) => setRate({ ...rate, included_km: e.target.value })}
                />
              </div>

              <div className="field-block" style={{ marginBottom: 0 }}>
                <label>Extra KM Rate (₹/km)</label>
                <input
                  type="number"
                  className="etms-input"
                  value={rate.per_km}
                  onChange={(e) => setRate({ ...rate, per_km: e.target.value })}
                />
              </div>

              <div className="field-block" style={{ marginBottom: 0 }}>
                <label>Night Escort Guard Fee (₹)</label>
                <input
                  type="number"
                  className="etms-input"
                  value={rate.night_escort_fee}
                  onChange={(e) => setRate({ ...rate, night_escort_fee: e.target.value })}
                />
              </div>

              <div className="field-block" style={{ marginBottom: 0 }}>
                <label>GST % (SAC 9964)</label>
                <input
                  type="number"
                  className="etms-input"
                  value={rate.gst_pct}
                  onChange={(e) => setRate({ ...rate, gst_pct: e.target.value })}
                />
              </div>

              <div className="field-block" style={{ marginBottom: 0 }}>
                <label>Vendor Base / Trip (₹)</label>
                <input
                  type="number"
                  className="etms-input"
                  value={vendorRate.per_trip}
                  onChange={(e) => setVendorRate({ ...vendorRate, per_trip: e.target.value })}
                />
              </div>

              <div className="field-block" style={{ marginBottom: 0 }}>
                <label>Vendor Extra KM (₹/km)</label>
                <input
                  type="number"
                  className="etms-input"
                  value={vendorRate.per_km}
                  onChange={(e) => setVendorRate({ ...vendorRate, per_km: e.target.value })}
                />
              </div>
            </div>

            {/* Action Buttons */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 10, borderTop: "1px solid var(--line)" }}>
              <div className="sub" style={{ fontSize: 12 }}>
                Rule: Completed trips in <strong>{period}</strong> will be audited, priced, and billed under SAC 9964.
              </div>

              <div style={{ display: "flex", gap: 10 }}>
                <button
                  className="btn"
                  style={{ background: "var(--bg)", border: "1px solid var(--line)", fontWeight: 600 }}
                  disabled={loading || !cust.customerId}
                  onClick={() => runBilling(false)}
                >
                  {loading ? "Calculating…" : "👁️ Preview Month Close"}
                </button>
                <button
                  className="btn"
                  style={{ background: "var(--ok)", color: "var(--surface)", fontWeight: 700 }}
                  disabled={loading || !cust.customerId}
                  onClick={() => runBilling(true)}
                >
                  🚀 Raise Official GST Tax Invoice
                </button>
              </div>
            </div>
          </div>

          {/* BILLING RESULTS COCKPIT */}
          {result && (
            <div className="card" style={{ padding: 20 }}>
              {/* Result Header */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <h2 style={{ margin: 0, fontSize: 18 }}>
                      Billing Run: {result.period} ({result.trip_count} Completed Trips)
                    </h2>
                    {result.invoice ? (
                      <span className="pill ok" style={{ fontWeight: 700 }}>
                        ✓ Official Invoice: {result.invoice.invoice_no}
                      </span>
                    ) : (
                      <span className="pill warn" style={{ fontWeight: 700 }}>
                        ⚠️ Preview Simulation Mode
                      </span>
                    )}
                  </div>
                  <div className="sub" style={{ marginTop: 4 }}>
                    {result.preview
                      ? "This is a pro-forma calculation. No documents were saved and trips remain open."
                      : "Official GST Tax Invoice has been generated in Corporate Books and trips marked billed."}
                  </div>
                </div>

                {result.invoice && (
                  <button
                    className="btn small"
                    style={{ background: "var(--brand)", color: "var(--surface)", fontWeight: 700 }}
                    onClick={() => setViewInvoice({ ...result.invoice, client: result.client, breakdown: result.trip_breakdown, period: result.period })}
                  >
                    🖨️ View &amp; Print Tax Invoice
                  </button>
                )}
              </div>

              {result.trip_count === 0 ? (
                <div className="empty" style={{ padding: "30px 0" }}>
                  No completed trips found for {result.period}. Complete active trips in <strong>Dispatcher Tower</strong> or click "⚡ Complete Demo Trips" above.
                </div>
              ) : (
                <>
                  {/* REVENUE & PROFIT KPI CARDS */}
                  <div className="etms-kpi-grid" style={{ marginBottom: 20 }}>
                    <div className="etms-kpi">
                      <div className="etms-kpi__label">
                        <span className="etms-kpi__dot etms-dot--brand" />
                        Base Fleet Fare
                      </div>
                      <div className="etms-kpi__val">
                        {inr(result.client.base_subtotal)}
                      </div>
                      <div className="etms-kpi__sub">
                        {result.trip_count} trips @ {inr(rate.per_trip)}
                      </div>
                    </div>

                    <div className="etms-kpi">
                      <div className="etms-kpi__label">
                        <span className="etms-kpi__dot etms-dot--brand" />
                        Extra KM Allowance
                      </div>
                      <div className="etms-kpi__val">
                        {inr(result.client.km_subtotal)}
                      </div>
                      <div className="etms-kpi__sub">
                        Beyond {rate.included_km} km allowance
                      </div>
                    </div>

                    <div className="etms-kpi">
                      <div className="etms-kpi__label">
                        <span className="etms-kpi__dot etms-dot--warn" />
                        Night Escort Surcharge
                      </div>
                      <div className="etms-kpi__val">
                        {inr(result.client.escort_subtotal)}
                      </div>
                      <div className="etms-kpi__sub">
                        Women safety guards
                      </div>
                    </div>

                    <div className="etms-kpi">
                      <div className="etms-kpi__label">
                        <span className="etms-kpi__dot etms-dot--brand" />
                        GST ({result.client.gst_pct}%)
                      </div>
                      <div className="etms-kpi__val">
                        {inr(result.client.gst)}
                      </div>
                      <div className="etms-kpi__sub">
                        CGST 2.5% + SGST 2.5%
                      </div>
                    </div>

                    <div className="etms-kpi">
                      <div className="etms-kpi__label">
                        <span className="etms-kpi__dot etms-dot--ok" />
                        Client Grand Total
                      </div>
                      <div className="etms-kpi__val">
                        {inr(result.client.total)}
                      </div>
                      <div className="etms-kpi__sub">
                        Final Tax Invoice Amount
                      </div>
                    </div>

                    <div className="etms-kpi">
                      <div className="etms-kpi__label">
                        <span className="etms-kpi__dot etms-dot--ok" />
                        Fleet Gross Profit
                      </div>
                      <div className="etms-kpi__val">
                        {inr(result.margins?.gross_margin)}
                      </div>
                      <div className="etms-kpi__sub">
                        {result.margins?.margin_pct}% Operating Margin
                      </div>
                    </div>
                  </div>

                  {/* SPLIT SECTION: TRIP AUDIT BREAKDOWN + COST CENTER CHARGEBACK */}
                  <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.8fr", gap: 16 }}>
                    {/* LEFT: TRIP-BY-TRIP BREAKDOWN */}
                    <div>
                      <h4 style={{ margin: "0 0 10px", fontSize: 14 }}>Itemized Completed Trips Manifest</h4>
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Date</th>
                              <th>Slip Code</th>
                              <th>Dist (km)</th>
                              <th>Night / Escort</th>
                              <th>Source</th>
                              <th style={{ textAlign: "right" }}>Calculated Fare</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(result.trip_breakdown || []).map((t) => (
                              <tr key={t.id}>
                                <td>{t.ride_date}</td>
                                <td><code>{t.slip_code}</code></td>
                                <td>{t.distance_km} km</td>
                                <td>
                                  {t.is_night ? (
                                    <span className="pill warn" style={{ fontSize: 10 }}>
                                      Night {t.has_escort ? "+ Escort (₹" + t.escort_fee + ")" : ""}
                                    </span>
                                  ) : (
                                    <span className="pill muted" style={{ fontSize: 10 }}>Day</span>
                                  )}
                                </td>
                                <td>
                                  <span className="pill" style={{ fontSize: 10 }}>
                                    {t.cab_source}
                                  </span>
                                </td>
                                <td style={{ textAlign: "right", fontWeight: 700 }}>
                                  {inr(t.fare)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* RIGHT: COST CENTER CHARGEBACK & VENDOR BILLS */}
                    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                      {/* Cost Center Chargeback */}
                      <div className="card" style={{ padding: 14 }}>
                        <h4 style={{ margin: "0 0 8px", fontSize: 13 }}>Departmental Cost-Center Chargeback</h4>
                        <div className="sub" style={{ fontSize: 11, marginBottom: 10 }}>
                          Costs attributed to departments based on passenger manifest
                        </div>
                        <div className="table-wrap">
                          <table className="table">
                            <thead>
                              <tr>
                                <th>Cost Center</th>
                                <th style={{ textAlign: "right" }}>Share Amount</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(result.by_cost_centre || []).map((c, i) => (
                                <tr key={i}>
                                  <td><strong>Cost Center #{c.cost_centre_id || "Operations"}</strong></td>
                                  <td style={{ textAlign: "right", fontWeight: 700 }}>{inr(c.amount)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Vendor Payouts */}
                      {result.vendor_payouts?.length > 0 && (
                        <div className="card" style={{ padding: 14 }}>
                          <h4 style={{ margin: "0 0 8px", fontSize: 13 }}>Vendor Fleet Payouts</h4>
                          <div className="table-wrap">
                            <table className="table">
                              <thead>
                                <tr>
                                  <th>Vendor ID</th>
                                  <th>Trips</th>
                                  <th style={{ textAlign: "right" }}>Payout Due</th>
                                </tr>
                              </thead>
                              <tbody>
                                {result.vendor_payouts.map((v) => (
                                  <tr key={v.vendor_id}>
                                    <td>Vendor #{v.vendor_id}</td>
                                    <td>{v.trip_count}</td>
                                    <td style={{ textAlign: "right", fontWeight: 700, color: "var(--bad)" }}>
                                      {inr(v.amount)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* TAB 2: ISSUED TAX INVOICES HISTORY */}
      {activeTab === "invoices" && (
        <div className="card" style={{ padding: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>Issued GST Tax Invoices (SAC 9964)</h3>
              <div className="sub" style={{ fontSize: 11 }}>
                Historical corporate invoices generated for employee transport services
              </div>
            </div>
          </div>

          {!invoices.length ? (
            <div className="empty" style={{ padding: "30px 0" }}>
              No tax invoices raised yet. Run a month close in <strong>Rate Card &amp; Month Close</strong>.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Invoice No</th>
                    <th>Date</th>
                    <th>Billing Period</th>
                    <th>Trips</th>
                    <th>Taxable Subtotal</th>
                    <th>GST (5%)</th>
                    <th>Grand Total</th>
                    <th>Status</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td><code>{inv.invoice_no}</code></td>
                      <td>{inv.invoice_date}</td>
                      <td><strong>{inv.period_label || "-"}</strong></td>
                      <td>{inv.trip_count || "-"}</td>
                      <td>{inr(inv.subtotal)}</td>
                      <td>{inr(inv.gst)}</td>
                      <td><strong style={{ color: "var(--brand)" }}>{inr(inv.total)}</strong></td>
                      <td><span className="pill ok">{inv.status || "issued"}</span></td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          className="btn small"
                          style={{ background: "var(--ink)", color: "var(--surface)", fontWeight: 600 }}
                          onClick={() => setViewInvoice(inv)}
                        >
                          🖨️ View Invoice
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL: PROFESSIONAL TAX INVOICE DOCUMENT */}
      {viewInvoice && (
        <Modal
          title={`TAX INVOICE: ${viewInvoice.invoice_no || "PRO-FORMA"}`}
          onClose={() => setViewInvoice(null)}
          wide
          actions={
            <div style={{ display: "flex", justifyContent: "space-between", width: "100%" }}>
              <button
                type="button"
                className="btn small"
                onClick={() => window.print()}
                style={{ background: "var(--brand)", color: "var(--surface)", fontWeight: 700 }}
              >
                🖨️ Print / Download PDF
              </button>
              <button type="button" className="btn" onClick={() => setViewInvoice(null)}>
                Close
              </button>
            </div>
          }
        >
          {/* Printable Invoice Sheet */}
          <div
            id="print-invoice"
            style={{
              padding: 24,
              background: "var(--surface)",
              border: "1px solid var(--line)",
              borderRadius: 8,
              fontFamily: "sans-serif",
            }}
          >
            {/* Header / Supplier Info */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20, borderBottom: "2px solid #111", paddingBottom: 14 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 22, color: "var(--brand)" }}>PULPIT MOBILITY PVT LTD</h2>
                <div style={{ fontSize: 12, color: "#475569", marginTop: 4 }}>
                  Fleet Operations &amp; Enterprise Transport Solutions
                </div>
                <div style={{ fontSize: 11, color: "var(--text-3)" }}>
                  GSTIN: <strong>24AAACP1234A1Z5</strong> · SAC Code: <strong>9964</strong>
                </div>
              </div>

              <div style={{ textAlign: "right" }}>
                <span className="pill ok" style={{ fontSize: 12, fontWeight: 800 }}>TAX INVOICE</span>
                <div style={{ fontWeight: 800, fontSize: 16, marginTop: 4 }}>{viewInvoice.invoice_no}</div>
                <div style={{ fontSize: 11, color: "var(--text-3)" }}>Date: {viewInvoice.invoice_date || new Date().toISOString().slice(0, 10)}</div>
                <div style={{ fontSize: 11, color: "var(--text-3)" }}>Period: {viewInvoice.period_label || viewInvoice.period}</div>
              </div>
            </div>

            {/* Buyer / Bill To */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 20, fontSize: 12 }}>
              <div style={{ background: "var(--surface-2)", padding: "12px 14px", borderRadius: 6 }}>
                <div className="sub" style={{ fontSize: 10, textTransform: "uppercase", fontWeight: 700 }}>Billed To (Client):</div>
                <strong style={{ fontSize: 14 }}>{cust.customers?.find((c) => c.id === cust.customerId)?.name || "Corporate Client"}</strong>
                <div style={{ color: "#475569", marginTop: 2 }}>Narmada Tech Campus, S.G. Highway, Ahmedabad</div>
                <div style={{ color: "#475569" }}>GSTIN: <strong>24AAACN9876C1Z1</strong> · State: Gujarat (24)</div>
              </div>

              <div style={{ background: "var(--surface-2)", padding: "12px 14px", borderRadius: 6 }}>
                <div className="sub" style={{ fontSize: 10, textTransform: "uppercase", fontWeight: 700 }}>Service Details:</div>
                <div>Service Type: <strong>Employee Transport (ETMS)</strong></div>
                <div>HSN / SAC Code: <strong>9964 (Passenger Transport)</strong></div>
                <div>Place of Supply: <strong>Gujarat (Intra-State GST)</strong></div>
              </div>
            </div>

            {/* Line Items Table */}
            <div className="table-wrap" style={{ marginBottom: 20 }}>
              <table className="table">
                <thead>
                  <tr style={{ background: "var(--surface-2)" }}>
                    <th>#</th>
                    <th>Description</th>
                    <th>SAC</th>
                    <th>Qty / Trips</th>
                    <th style={{ textAlign: "right" }}>Rate / Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {(viewInvoice.corporate_invoice_lines || [
                    { description: `Employee Transport Fleet Runs (${viewInvoice.trip_count || "Month"} trips)`, sac: "9964", qty: viewInvoice.trip_count || 1, amount: viewInvoice.subtotal || viewInvoice.client?.subtotal },
                  ]).map((line, idx) => (
                    <tr key={idx}>
                      <td>{idx + 1}</td>
                      <td><strong>{line.description}</strong></td>
                      <td><code>{line.sac || "9964"}</code></td>
                      <td>{line.qty} {line.unit || "trips"}</td>
                      <td style={{ textAlign: "right", fontWeight: 700 }}>{inr(line.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totals & Tax Split */}
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <div style={{ width: 280, fontSize: 13 }}>
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                  <span>Taxable Subtotal:</span>
                  <strong>{inr(viewInvoice.subtotal || viewInvoice.client?.subtotal)}</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", color: "#475569" }}>
                  <span>CGST (2.5%):</span>
                  <span>{inr((viewInvoice.gst || viewInvoice.client?.gst) / 2)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", color: "#475569" }}>
                  <span>SGST (2.5%):</span>
                  <span>{inr((viewInvoice.gst || viewInvoice.client?.gst) / 2)}</span>
                </div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    padding: "8px 0",
                    borderTop: "2px solid #111",
                    fontSize: 16,
                    fontWeight: 900,
                    color: "var(--brand)",
                  }}
                >
                  <span>Grand Total:</span>
                  <span>{inr(viewInvoice.total || viewInvoice.client?.total)}</span>
                </div>
              </div>
            </div>

            {/* Footer Notice */}
            <div style={{ marginTop: 24, paddingTop: 12, borderTop: "1px dashed var(--line)", fontSize: 11, color: "var(--text-3)", textAlign: "center" }}>
              This is a computer-generated tax invoice under the GST Act, 2017. Services covered under SAC 9964.
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
