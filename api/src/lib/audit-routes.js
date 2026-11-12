"use strict";
// QA-2026-11 P1-13: money and state changes in the workspace routers (corporate,
// retail bookings, government, rental, ETMS) land in the same audit_log as the
// Finance and Core changes. One app-level hook, so every listed route is covered
// without threading audit calls through each handler: after a successful answer
// it records who did what to which record, with the request and the result.
const audit = require("../services/audit");

const ID = "([^/]+)";
const RULES = [
  // corporate
  ["POST", `^/corporate/trips/${ID}/pay-driver$`, "corp.pay_driver", "corporate_trip"],
  ["POST", `^/corporate/trips/${ID}/payout$`, "corp.payout", "corporate_trip"],
  ["POST", `^/corporate/trips/${ID}/receive-payment$`, "corp.receive_payment", "corporate_trip"],
  ["PATCH", `^/corporate/trips/${ID}/status$`, "corp.trip_status", "corporate_trip"],
  ["POST", `^/corporate/trips/${ID}/assign$`, "corp.trip_assigned", "corporate_trip"],
  ["POST", `^/corporate/trips/${ID}/bill$`, "corp.trip_bill", "corporate_trip"],
  ["POST", `^/corporate/trips/${ID}/approve-extra-day$`, "corp.extra_day", "corporate_trip"],
  ["POST", `^/corporate/trips/${ID}/reassign-client$`, "corp.reassign_client", "corporate_trip"],
  ["POST", `^/corporate/invoices$`, "corp.invoice_create", "corporate_invoice"],
  ["PATCH", `^/corporate/invoices/${ID}$`, "corp.invoice_edit", "corporate_invoice"],
  ["POST", `^/corporate/invoices/${ID}/(lock|cancel|note|receive)$`, "corp.invoice_$2", "corporate_invoice"],
  ["POST", `^/corporate/vendor-bills/${ID}/pay$`, "corp.vendor_bill_pay", "vendor_bill"],
  ["DELETE", `^/corporate/vendor-bills/${ID}/pay/[^/]+$`, "corp.vendor_bill_pay_undo", "vendor_bill"],
  ["POST", `^/corporate/vendor-recon/${ID}/payout$`, "corp.vendor_recon_payout", "vendor_recon"],
  ["POST", `^/corporate/reimbursements/${ID}/settle$`, "corp.reimbursement_settle", "reimbursement"],
  ["POST", `^/corporate/tds-payable/remit$`, "corp.tds_remit", "tds_remit"],
  // retail bookings
  ["POST", `^/bookings/${ID}/cancel$`, "fleet.booking_cancel", "booking"],
  ["POST", `^/bookings/${ID}/assigned_driver$`, "fleet.assign_driver", "booking"],
  ["POST", `^/bookings/${ID}/payment_settlement$`, "fleet.settlement", "booking"],
  ["POST", `^/bookings/${ID}/pay_driver$`, "fleet.pay_driver", "booking"],
  ["POST", `^/refunds/${ID}/(approve|reject|mark_settled)$`, "fleet.refund_$2", "refund"],
  ["PATCH", `^/cancellation_policies/${ID}$`, "fleet.cancellation_policy", "cancellation_policy"],
  // government
  ["POST", `^/gov/contracts/${ID}/invoice$`, "gov.invoice_create", "gov_contract"],
  ["PATCH", `^/gov/invoices/${ID}$`, "gov.receipt", "gov_invoice"],
  ["POST", `^/gov/invoices/${ID}/payouts$`, "gov.payout", "gov_invoice"],
  ["DELETE", `^/gov/payouts/${ID}$`, "gov.payout_delete", "gov_payout"],
  ["PATCH", `^/gov/contracts/${ID}$`, "gov.contract_edit", "gov_contract"],
  ["POST", `^/gov/bills$`, "gov.bill_create", "gov_bill"],
  ["PATCH", `^/gov/bills/${ID}$`, "gov.bill_edit", "gov_bill"],
  // rental
  ["POST", `^/rental/bookings/${ID}/(cancel|deposit|handover|settle|return|extend)$`, "rental.$2", "rental_booking"],
  ["POST", `^/rental/owner-settlements/${ID}/pay$`, "rental.owner_payout", "owner_settlement"],
  ["POST", `^/rental/owners/${ID}/settle-period$`, "rental.owner_settle_period", "rental_owner"],
  ["POST", `^/rental/payments/${ID}/confirm$`, "rental.payment_confirm", "rental_payment"],
  ["POST", `^/rental/settlements/run$`, "rental.settlements_run", "rental_settlement"],
  // ETMS
  ["POST", `^/etms/billing/run$`, "etms.billing_run", "etms_invoice"],
  ["PATCH", `^/etms/trips/${ID}/assign$`, "etms.trip_assign", "etms_trip"],
].map(([method, re, action, entity]) => ({ method, re: new RegExp(re), action, entity }));

// keep the trail readable: drop images and very large blobs from request bodies
function trimBody(b) {
  if (!b || typeof b !== "object") return b ?? null;
  const out = {};
  for (const [k, v] of Object.entries(b)) {
    if (typeof v === "string" && (v.length > 500 || v.startsWith("data:"))) out[k] = `[${v.length} chars]`;
    else out[k] = v;
  }
  return out;
}

function auditRoutes(req, res, next) {
  if (req.method === "GET" || req.method === "OPTIONS" || req.method === "HEAD") return next();
  const path = req.path; // relative to the /admin/v1 mount
  let rule = null, m = null;
  for (const r of RULES) { if (r.method === req.method && (m = path.match(r.re))) { rule = r; break; } }
  if (!rule) return next();
  let result;
  const json = res.json.bind(res);
  res.json = (body) => { result = body; return json(body); };
  res.on("finish", () => {
    if (res.statusCode >= 400 || !req.admin) return;
    const action = rule.action.replace("$2", m[2] || "");
    const summary = result && typeof result === "object"
      ? Object.fromEntries(Object.entries(result).filter(([k]) => k !== "ok").slice(0, 12))
      : null;
    audit.log(req, {
      action, entity_type: rule.entity, entity_id: m[1] || null,
      before: null, after: { request: trimBody(req.body), result: summary },
    }).catch(() => {});
  });
  next();
}

module.exports = { auditRoutes, RULES };
