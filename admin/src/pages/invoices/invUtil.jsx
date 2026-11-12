// Shared bits for the invoice workspace screens.

export const rupees = (n) => "₹" + (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const rupees0 = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");
export const dmy = (v) => {
  if (!v) return "-";
  const d = new Date(String(v).length === 10 ? `${v}T00:00:00` : v);
  return isNaN(d) ? String(v) : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
export const todayYmd = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export const STATUS_LABEL = {
  draft: "Draft", unpaid: "Unpaid", partially_paid: "Partly paid", overdue: "Overdue",
  paid: "Paid", cancelled: "Cancelled", proforma: "Proforma", credit_note: "Credit note", debit_note: "Debit note",
};
export const DOC_LABEL = { tax_invoice: "Tax invoice", bill_of_supply: "Bill of supply", proforma: "Proforma invoice", credit_note: "Credit note", debit_note: "Debit note" };

export function StatusPill({ status }) {
  return <span className={`inv-pill ${status}`}>{STATUS_LABEL[status] || status}</span>;
}

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (s) => String(s || "").trim().toLowerCase();

/**
 * Live totals while editing. The server re-prices on save with the same rules
 * (api/src/services/invoice-engine.js priceDoc): GST per line, CGST + SGST when
 * the place of supply is our own state, IGST otherwise, total rounded to the rupee.
 */
export function priceLines({ lines, supplierState, placeOfSupply, rcm, docType, defaultPct = 5 }) {
  const noTax = rcm || docType === "bill_of_supply";
  const intra = !placeOfSupply || !supplierState || norm(placeOfSupply) === norm(supplierState);
  const rows = (lines || []).map((l) => {
    const qty = l.qty === "" || l.qty == null ? null : Number(l.qty);
    const rate = l.rate === "" || l.rate == null ? null : Number(l.rate);
    const amount = r2(qty != null && rate != null && Number.isFinite(qty * rate) ? qty * rate : l.amount);
    // QA-2026-11 P1-11: a line with no rate takes the company rate, same as the server
    const missing = l.gst_pct === undefined || l.gst_pct === null || l.gst_pct === "";
    const pct = noTax ? 0 : Math.max(0, missing ? Number(defaultPct) || 0 : Number(l.gst_pct) || 0);
    return { amount, tax: r2((amount * pct) / 100), pct };
  });
  const subtotal = r2(rows.reduce((s, r) => s + r.amount, 0));
  const tax = r2(rows.reduce((s, r) => s + r.tax, 0));
  let cgst = 0, sgst = 0, igst = 0;
  if (tax > 0) { if (intra) { cgst = r2(tax / 2); sgst = r2(tax - cgst); } else igst = tax; }
  const raw = subtotal + tax;
  const total = Math.round(raw);
  return { rows, subtotal, tax, cgst, sgst, igst, round_off: r2(total - raw), total, intra };
}
