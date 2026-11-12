"use strict";
/**
 * INVOICE NUMBERS: one unbroken series per tenant, per financial year.
 *
 *     INV · 2627 · C · 061        →  INV2627C061
 *     prefix  FY   series serial
 *
 * A tax invoice number cannot repeat and cannot skip. Deriving it from a row id
 * (`CB/2026/00433`, which is what this codebase did) breaks both rules the
 * moment a trip is deleted or two tenants share the table: and it leaks how
 * many trips exist to anyone holding a bill.
 *
 * The counter therefore lives on the tenant and is incremented inside a
 * transaction with a row lock: two invoices raised in the same second get 061
 * and 062, never 061 twice. It resets when the financial year rolls over, which
 * is why the FY the counter belongs to is stored beside it.
 */
const { sequelize, models } = require("../db");

/** Indian FY: April to March. 12 Aug 2026 → "2627". */
function financialYear(date = new Date()) {
  const d = new Date(date);
  const y = d.getFullYear(), m = d.getMonth() + 1;
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}${String(start + 1).slice(2)}`;
}

/**
 * Take the next number for this tenant. Atomic: the tenant row is locked for
 * the read-modify-write, so concurrent billing cannot duplicate a serial.
 *
 * @returns {Promise<{invoice_no, serial, fy}>}
 */
async function nextInvoiceNo(tenantId, when = new Date(), opts = {}) {
  const fy = financialYear(when);
  // QA-2026-11 P0-7: a caller already inside a transaction passes it, so the
  // serial is taken (and rolled back) together with the document it numbers.
  const run = (fn) => (opts && opts.transaction ? fn(opts.transaction) : sequelize.transaction(fn));
  return run(async (t) => {
    const tenant = await models.tenants.findByPk(tenantId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!tenant) throw new Error(`Tenant ${tenantId} not found`);

    // A new financial year starts its own series at 1: that is the rule the
    // auditor checks, not a nicety.
    const rolled = tenant.invoice_fy !== fy;
    const serial = (rolled ? 0 : tenant.invoice_counter || 0) + 1;
    await tenant.update({ invoice_counter: serial, invoice_fy: fy }, { transaction: t });

    const prefix = tenant.invoice_prefix || "INV";
    const series = tenant.invoice_series || String(tenant.slug || "X").charAt(0).toUpperCase();
    return { invoice_no: `${prefix}${fy}${series}${String(serial).padStart(3, "0")}`, serial, fy };
  });
}

/**
 * Numbers for the OTHER document types. A credit note, debit note or proforma
 * must never consume a tax-invoice serial: that would put a hole in the
 * unbroken run: so each keeps its own counter, same FY-reset rule, same
 * row-lock. Stored in tenants.doc_counters: {cn:{fy,n}, dn:{fy,n}, pf:{fy,n}}.
 */
const DOC_KEYS = { credit_note: ["cn", "CN"], debit_note: ["dn", "DN"], proforma: ["pf", "PF"] };

async function nextDocNo(tenantId, docType, when = new Date()) {
  if (!DOC_KEYS[docType]) return nextInvoiceNo(tenantId, when); // tax invoice & bill of supply share the statutory series
  const [key, prefix] = DOC_KEYS[docType];
  const fy = financialYear(when);
  return sequelize.transaction(async (t) => {
    const tenant = await models.tenants.findByPk(tenantId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!tenant) throw new Error(`Tenant ${tenantId} not found`);
    const counters = { ...(tenant.doc_counters || {}) };
    const cur = counters[key] && counters[key].fy === fy ? counters[key].n : 0;
    const serial = cur + 1;
    counters[key] = { fy, n: serial };
    await tenant.update({ doc_counters: counters }, { transaction: t });
    const series = tenant.invoice_series || String(tenant.slug || "X").charAt(0).toUpperCase();
    return { invoice_no: `${prefix}${fy}${series}${String(serial).padStart(3, "0")}`, serial, fy };
  });
}

/**
 * The GST split. Same state as the place of supply → CGST + SGST, each half the
 * rate; different state → IGST at the full rate. Getting this backwards is the
 * kind of error a client's accounts department bounces the invoice for.
 */
function gstSplit({ taxable, pct = 5, supplierState, placeOfSupply }) {
  const rate = Number(pct) || 0;
  const norm = (s) => String(s || "").trim().toLowerCase();
  const intra = !placeOfSupply || !supplierState || norm(placeOfSupply) === norm(supplierState);
  const round2 = (n) => Math.round(n * 100) / 100;

  if (intra) {
    const halfPct = rate / 2;
    // QA-2026-11 E32: round the TOTAL tax once, then split; the odd paisa goes
    // on CGST. 225 x 5% = 11.25 -> CGST 5.63 + SGST 5.62 (was 5.63 + 5.63 = 11.26).
    const totalPaise = Math.round((Number(taxable) * rate) + Number.EPSILON * 100);
    const sgstPaise = Math.floor(totalPaise / 2);
    const cgst = (totalPaise - sgstPaise) / 100, sgst = sgstPaise / 100;
    return {
      intra: true,
      rows: [
        { label: `CGST${halfPct} (${halfPct}%)`, amount: cgst },
        { label: `SGST${halfPct} (${halfPct}%)`, amount: sgst },
      ],
      tax_total: round2(totalPaise / 100),
    };
  }
  const igst = round2((taxable * rate) / 100);
  return { intra: false, rows: [{ label: `IGST${rate} (${rate}%)`, amount: igst }], tax_total: igst };
}

module.exports = { financialYear, nextInvoiceNo, nextDocNo, gstSplit };
