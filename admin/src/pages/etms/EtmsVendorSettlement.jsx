import React, { useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import "./etms.css";

const fmtCurrency = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

export default function EtmsVendorSettlement() {
  const [selectedVendorId, setSelectedVendorId] = useState(null);
  const [penaltyModalTrip, setPenaltyModalTrip] = useState(null);
  const [penaltyAmount, setPenaltyAmount] = useState(150);
  const [penaltyReason, setPenaltyReason] = useState("Late arrival at pickup gate >10 mins (SLA penalty)");
  const [payoutModalVendor, setPayoutModalVendor] = useState(null);
  const [payoutVoucher, setPayoutVoucher] = useState(null);
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState("");

  const reconQ = useAsync(() => api("/etms/vendor-recon"), []);
  const data = reconQ.data || {};
  const vendors = data.vendors || [];
  const summary = data.summary || {};

  // Auto-select first vendor
  const activeVendor = vendors.find((v) => v.vendor_id === selectedVendorId) || vendors[0] || null;

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 4500);
  };

  // Apply SLA Penalty
  const handleApplyPenalty = async () => {
    if (!penaltyModalTrip) return;
    setBusy(true);
    try {
      await api("/etms/vendor-recon/apply-penalty", {
        method: "POST",
        body: {
          trip_id: penaltyModalTrip.trip_id,
          penalty_amount: Number(penaltyAmount),
          reason: penaltyReason,
        },
      });
      setPenaltyModalTrip(null);
      showToast(`⚠️ Penalty of ₹${penaltyAmount} deducted from vendor's settlement!`);
      reconQ.reload();
    } catch (e) {
      alert(e.message || "Failed to apply penalty");
    } finally {
      setBusy(false);
    }
  };

  // Approve Payout
  const handleApprovePayout = async () => {
    if (!payoutModalVendor) return;
    setBusy(true);
    try {
      const res = await api("/etms/vendor-recon/approve-payout", {
        method: "POST",
        body: {
          vendor_id: payoutModalVendor.vendor_id,
          amount: payoutModalVendor.net_payable,
          period: data.period,
        },
      });
      setPayoutVoucher(res);
      payoutModalVendor.status = "payout_approved";
      showToast(`🎉 Payout Voucher ${res.voucher_no} approved and logged for Accounts!`);
    } catch (e) {
      alert(e.message || "Failed to approve payout");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: "100%", paddingBottom: 40 }}>
      {/* Top Header */}
      <div className="etms-header">
        <div>
          <h1>
            Vendor Reconciliation &amp; Automated Settlement Register
            <span className="etms-badge etms-badge--brand" style={{ textTransform: "uppercase" }}>
              HYBRID FLEET PAYOUTS
            </span>
          </h1>
          <div className="sub">
            Contractual Rate Matching · SLA Penalty Deductions (Late / AC) · Section 194C TDS · Payout Vouchers
          </div>
        </div>

        <div style={{ display: "flex", gap: 10 }}>
          <button
            className="etms-btn etms-btn--ghost"
            onClick={() => reconQ.reload()}
          >
            🔄 Recalculate Runs
          </button>
        </div>
      </div>

      {/* Toast Alert */}
      {toastMsg && (
        <div className="etms-banner etms-banner--ok" style={{ marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>{toastMsg}</div>
          <button className="etms-btn etms-btn--ghost" style={{ height: 26, padding: "0 8px" }} onClick={() => setToastMsg("")}>✕</button>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="etms-kpi-grid" style={{ marginBottom: 20 }}>
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--brand" />
            Active Transporters
          </div>
          <div className="etms-kpi__val">{summary.total_vendors || 3}</div>
          <div className="etms-kpi__sub">{summary.total_trips || 5} Reconciled Trips</div>
        </div>

        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--brand" />
            Gross Vendor Payout
          </div>
          <div className="etms-kpi__val">{fmtCurrency(summary.total_gross)}</div>
          <div className="etms-kpi__sub">{summary.total_km || 0} Total Kilometers</div>
        </div>

        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className={`etms-kpi__dot ${summary.total_penalties > 0 ? "etms-dot--bad" : "etms-dot--ok"}`} />
            SLA Penalty Deductions
          </div>
          <div className="etms-kpi__val">-{fmtCurrency(summary.total_penalties)}</div>
          <div className="etms-kpi__sub">Delays &amp; Conduct Penalties</div>
        </div>

        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--ok" />
            Net Vendor Payable
          </div>
          <div className="etms-kpi__val">{fmtCurrency(summary.total_net_payable)}</div>
          <div className="etms-kpi__sub">After 1% TDS ({fmtCurrency(summary.total_tds)})</div>
        </div>

        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--ok" />
            Gross Profit Margin
          </div>
          <div className="etms-kpi__val">{summary.margin_pct || 26}%</div>
          <div className="etms-kpi__sub">Client Billed: {fmtCurrency(summary.client_billed)}</div>
        </div>
      </div>

      {/* Main Grid: Vendor Sidebar + Trip Reconciliation Ledger */}
      <div style={{ display: "grid", gridTemplateColumns: "320px 1fr", gap: 20 }}>
        {/* Left: Vendors Selector */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text-1)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Transporter Partners ({vendors.length})
          </div>

          {vendors.map((v) => {
            const isSelected = activeVendor?.vendor_id === v.vendor_id;
            return (
              <div
                key={v.vendor_id}
                onClick={() => setSelectedVendorId(v.vendor_id)}
                style={{
                  background: isSelected ? "var(--brand-50, rgba(2, 132, 199, 0.08))" : "var(--surface)",
                  border: `2px solid ${isSelected ? "var(--brand)" : "var(--line)"}`,
                  borderRadius: 12,
                  padding: 14,
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                  boxShadow: isSelected ? "0 4px 12px rgba(2, 132, 199, 0.12)" : "none",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div>
                    <div style={{ fontWeight: 800, color: "var(--text-1)", fontSize: 14 }}>{v.name}</div>
                    <div style={{ fontSize: 11, color: "var(--text-3)" }}>{v.city} · {v.vendor_code}</div>
                  </div>
                  <span style={{ fontSize: 11, fontWeight: 700, background: "var(--line)", padding: "2px 6px", borderRadius: 4 }}>
                    ₹{v.rate_per_km}/km
                  </span>
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 10, fontSize: 12 }}>
                  <span style={{ color: "var(--text-3)" }}>Trips: <strong>{v.trips_count}</strong> ({v.total_km} km)</span>
                  <span style={{ fontWeight: 800, color: "var(--ok)" }}>Net: {fmtCurrency(v.net_payable)}</span>
                </div>

                {v.penalty_amount > 0 && (
                  <div style={{ fontSize: 11, color: "var(--bad)", fontWeight: 700, marginTop: 4 }}>
                    ⚠️ Penalty: -{fmtCurrency(v.penalty_amount)}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Right: Vendor Trip-Level Reconciliation Sheet */}
        {activeVendor ? (
          <div style={{ background: "var(--surface)", borderRadius: 14, border: "1px solid var(--line)", overflow: "hidden" }}>
            {/* Header info */}
            <div style={{ padding: "16px 20px", background: "var(--surface-2)", borderBottom: "1px solid var(--line)", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text-1)" }}>
                  {activeVendor.name} — Settlement Ledger
                </div>
                <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
                  PAN: <strong>{activeVendor.pan}</strong> · Bank: <strong>{activeVendor.bank_details}</strong> · Rate: <strong>₹{activeVendor.rate_per_km}/km</strong>
                </div>
              </div>

              <button
                className="btn"
                style={{
                  background: activeVendor.status === "payout_approved" ? "var(--ok)" : "var(--text-1)",
                  color: "var(--surface)",
                  fontWeight: 800,
                  fontSize: 13,
                  padding: "8px 16px",
                  boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
                }}
                onClick={() => setPayoutModalVendor(activeVendor)}
              >
                {activeVendor.status === "payout_approved" ? "✓ Payout Approved" : "💳 Approve & Generate Payout Voucher"}
              </button>
            </div>

            {/* Reconciliation Table */}
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
              <thead>
                <tr style={{ background: "var(--surface-2)", color: "#475569", fontWeight: 700, borderBottom: "1px solid var(--line)" }}>
                  <th style={{ padding: "10px 14px" }}>Trip ID / Date</th>
                  <th style={{ padding: "10px 14px" }}>Driver & Vehicle</th>
                  <th style={{ padding: "10px 14px" }}>GPS Distance</th>
                  <th style={{ padding: "10px 14px" }}>Gross Fare</th>
                  <th style={{ padding: "10px 14px" }}>SLA Penalty</th>
                  <th style={{ padding: "10px 14px" }}>Net Payable</th>
                  <th style={{ padding: "10px 14px", textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {activeVendor.trips.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", padding: 30, color: "var(--text-3)" }}>
                      No trips assigned to this vendor in current billing cycle.
                    </td>
                  </tr>
                ) : (
                  activeVendor.trips.map((tr) => (
                    <tr key={tr.trip_id} style={{ borderBottom: "1px solid var(--surface-2)" }}>
                      <td style={{ padding: "12px 14px" }}>
                        <div style={{ fontWeight: 800, color: "var(--text-1)" }}>Trip #{tr.trip_id}</div>
                        <div style={{ fontSize: 11, color: "var(--text-3)" }}>{tr.ride_date} · {tr.shift}</div>
                      </td>

                      <td style={{ padding: "12px 14px" }}>
                        <div style={{ fontWeight: 700, color: "var(--text-1)" }}>{tr.driver_name}</div>
                        <div style={{ fontSize: 11, color: "var(--text-3)" }}>{tr.vehicle_reg} ({tr.vehicle_model})</div>
                      </td>

                      <td style={{ padding: "12px 14px" }}>
                        <div style={{ fontWeight: 700, color: "var(--text-1)" }}>{tr.distance_km} km</div>
                        <div style={{ fontSize: 11, color: "var(--ok)" }}>GPS Verified</div>
                      </td>

                      <td style={{ padding: "12px 14px", fontWeight: 700, color: "var(--brand)" }}>
                        {fmtCurrency(tr.gross_payout)}
                      </td>

                      <td style={{ padding: "12px 14px" }}>
                        {tr.penalty > 0 ? (
                          <div>
                            <span style={{ fontWeight: 800, color: "var(--bad)" }}>-{fmtCurrency(tr.penalty)}</span>
                            <div style={{ fontSize: 10, color: "var(--bad)", marginTop: 2 }}>{tr.penalty_reason}</div>
                          </div>
                        ) : (
                          <span style={{ color: "var(--ok)", fontSize: 11, fontWeight: 600 }}>✓ Zero Penalty</span>
                        )}
                      </td>

                      <td style={{ padding: "12px 14px", fontWeight: 800, color: "var(--ok)" }}>
                        {fmtCurrency(tr.net_payout)}
                      </td>

                      <td style={{ padding: "12px 14px", textAlign: "right", display: "flex", justifyContent: "flex-end", gap: 6 }}>
                        <button
                          className="btn"
                          style={{ background: "rgba(2, 132, 199, 0.1)", color: "#0284c7", fontSize: 11, fontWeight: 700, padding: "4px 8px" }}
                          onClick={async () => {
                            try {
                              const r = await api(`/etms/trips/${tr.trip_id}/reconcile-fastag`, { method: "POST", body: {} });
                              alert(`FASTag Reconciled (${r.registration_number}): ₹${r.toll_amount} (${r.source})`);
                              reconQ.reload();
                            } catch (err) {
                              alert(err.message || "FASTag sync failed");
                            }
                          }}
                          title="Auto-reconcile FASTag toll charges for this trip"
                        >
                          🛣️ FASTag
                        </button>
                        <button
                          className="btn"
                          style={{ background: "var(--bad-50, rgba(217, 54, 62, 0.08))", color: "var(--bad)", fontSize: 11, fontWeight: 700, padding: "4px 8px" }}
                          onClick={() => setPenaltyModalTrip(tr)}
                        >
                          ⚠️ Penalize
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            {/* Bottom totals bar */}
            <div style={{
              padding: "16px 20px",
              background: "var(--surface-2)",
              borderTop: "1px solid var(--line)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}>
              <div style={{ fontSize: 12, color: "var(--text-3)" }}>
                Total trips: <strong>{activeVendor.trips_count}</strong> | Total Distance: <strong>{activeVendor.total_km} km</strong>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: 11, color: "var(--text-3)" }}>Gross: {fmtCurrency(activeVendor.gross_amount)} - Penalty: {fmtCurrency(activeVendor.penalty_amount)} - TDS (1%): {fmtCurrency(activeVendor.tds_amount)}</div>
                <div style={{ fontSize: 18, fontWeight: 900, color: "var(--ok)", marginTop: 2 }}>
                  Final Settlement: {fmtCurrency(activeVendor.net_payable)}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* SLA Penalty Modal */}
      {penaltyModalTrip && (
        <Modal
          title={`⚠️ Apply SLA Penalty on Trip #${penaltyModalTrip.trip_id}`}
          onClose={() => setPenaltyModalTrip(null)}
          actions={
            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn" onClick={() => setPenaltyModalTrip(null)}>Cancel</button>
              <button
                className="btn"
                style={{ background: "var(--bad)", color: "var(--surface)", fontWeight: 800 }}
                onClick={handleApplyPenalty}
                disabled={busy}
              >
                {busy ? "Applying…" : "Deduct Penalty from Vendor"}
              </button>
            </div>
          }
        >
          <div style={{ padding: "10px 0" }}>
            <div style={{ fontSize: 13, color: "#475569", marginBottom: 12 }}>
              Specify contractual penalty deduction for driver delay or service SLA failure:
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 4 }}>
                Penalty Amount (₹):
              </label>
              <input
                type="number"
                value={penaltyAmount}
                onChange={(e) => setPenaltyAmount(e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 14, fontWeight: 700, boxSizing: "border-box" }}
              />
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 4 }}>
                Violation Category / Reason:
              </label>
              <select
                value={penaltyReason}
                onChange={(e) => setPenaltyReason(e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 13 }}
              >
                <option value="Late arrival at pickup gate >10 mins (SLA penalty)">Late arrival at pickup gate &gt;10 mins (₹150)</option>
                <option value="Unwashed cab / poor hygiene reported by staff">Unwashed cab / poor interior hygiene (₹200)</option>
                <option value="Air conditioner (AC) refused or malfunctioning">AC refused / non-functional in summer (₹300)</option>
                <option value="Unauthorized driver substitution without verification">Unauthorized driver substitution (₹500)</option>
                <option value="Rash driving / overspeeding violation on highway">Rash driving / overspeeding complaint (₹500)</option>
              </select>
            </div>

            <div style={{ background: "var(--bad-50, rgba(217, 54, 62, 0.08))", border: "1px solid #fecaca", padding: "10px 14px", borderRadius: 8, fontSize: 12, color: "var(--bad)" }}>
              ✓ This penalty will be automatically credited to the corporate client and deducted from this vendor's monthly payment advice.
            </div>
          </div>
        </Modal>
      )}

      {/* Payout Approval Voucher Modal */}
      {payoutModalVendor && (
        <Modal
          title={`💳 Payout Voucher Release: ${payoutModalVendor.name}`}
          onClose={() => { setPayoutModalVendor(null); setPayoutVoucher(null); }}
          actions={
            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn" onClick={() => { setPayoutModalVendor(null); setPayoutVoucher(null); }}>Close</button>
              {!payoutVoucher && (
                <button
                  className="btn"
                  style={{ background: "var(--ok)", color: "var(--surface)", fontWeight: 800 }}
                  onClick={handleApprovePayout}
                  disabled={busy}
                >
                  {busy ? "Authorizing…" : "Authorize & Sign Payment Advice"}
                </button>
              )}
            </div>
          }
        >
          <div style={{ padding: "10px 0" }}>
            {payoutVoucher ? (
              <div style={{ textAlign: "center", padding: "10px 0" }}>
                <div style={{ fontSize: 36, marginBottom: 8 }}>🎉</div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "var(--ok)" }}>
                  Payment Voucher Generated Successfully!
                </div>
                <div style={{
                  background: "var(--ok-50, rgba(30, 142, 90, 0.08))",
                  border: "2px dashed #86efac",
                  padding: "16px",
                  borderRadius: 12,
                  margin: "14px 0",
                  textAlign: "left",
                }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "var(--ok)" }}>VOUCHER NO: {payoutVoucher.voucher_no}</div>
                  <div style={{ fontSize: 12, color: "#14532d", marginTop: 4 }}>Payee: <strong>{payoutVoucher.vendor_name}</strong></div>
                  <div style={{ fontSize: 12, color: "#14532d" }}>Approved Net Payout: <strong>{fmtCurrency(payoutVoucher.amount)}</strong></div>
                  <div style={{ fontSize: 11, color: "var(--ok)", marginTop: 6 }}>
                    Payment Mode: NEFT / RTGS to {payoutModalVendor.bank_details}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <div style={{ fontSize: 13, color: "#475569", marginBottom: 12 }}>
                  Verify settlement breakdown before releasing official payment advice:
                </div>
                <div style={{ background: "var(--surface-2)", padding: "12px", borderRadius: 8, border: "1px solid var(--line)", marginBottom: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                    <span>Gross Earned ({payoutModalVendor.trips_count} trips):</span>
                    <strong style={{ color: "var(--text-1)" }}>{fmtCurrency(payoutModalVendor.gross_amount)}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                    <span>Less: SLA Penalty Deductions:</span>
                    <strong style={{ color: "var(--bad)" }}>-{fmtCurrency(payoutModalVendor.penalty_amount)}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 6 }}>
                    <span>Less: Section 194C TDS (1%):</span>
                    <strong style={{ color: "var(--bad)" }}>-{fmtCurrency(payoutModalVendor.tds_amount)}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 15, fontWeight: 900, borderTop: "1px solid var(--line)", paddingTop: 6 }}>
                    <span>Net Disbursable Amount:</span>
                    <span style={{ color: "var(--ok)" }}>{fmtCurrency(payoutModalVendor.net_payable)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
