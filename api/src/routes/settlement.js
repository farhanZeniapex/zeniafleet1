"use strict";
/**
 * SETTLEMENT BOOK: /admin/v1/finance/sb/*
 *
 * The FY bank statement worked as a ledger: connect a CR to its Zoho invoice
 * and type the deductions until the tie-out is zero; connect a DR to its
 * vendor with the agreed amount and the TDS withheld. The green sheet and both
 * TDS registers are DERIVED from the rows: there is no second book.
 *
 * Party names are canonical: linking an invoice stamps `customer_name` and
 * `contract_no` from the `zoho_invoices` mirror, so a report filtered on
 * "SR.DSC" catches every receipt no matter how the bank spelt the narration.
 */
const router = require("express").Router();
const { models, sequelize } = require("../db");
const { needTenant } = require("../services/require-tenant");
const audit = require("../services/audit");
const { Op } = require("sequelize");

const ok = (res, body) => res.json({ ok: true, ...body });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
// Every route here works on one company's books. needTenant answers 400 for
// platform staff who have not chosen a company (it used to fall back to
// tenant 1), so tid(req) below is always a real company id.
router.use(needTenant);
const tid = (req) => req.tenantId;
const num = (v) => (v == null || v === "" ? 0 : Math.round(parseFloat(v) * 100) / 100);
const orNull = (v) => (v === undefined || v === null || v === "" ? null : v);

const DED_COLS = ["ded_itds", "ded_gst_tds", "ded_penalty", "ded_sd", "ded_cess", "ded_other"];
const dedTotal = (t) => DED_COLS.reduce((s, c) => s + num(t[c]), 0);

/**
 * MAIN HEADS: the accountant's ~15 free-text heads folded into 6 buckets so
 * one click isolates a money story instead of meshing everything together.
 * Matching is on substrings of the stored head; `other` = whatever matches none.
 */
const MAIN_HEADS = {
  revenue: { label: "Revenue", pats: ["revenue", "service income", "other receipts"] },
  vendor: { label: "Vendor / Driver", pats: ["vendor", "driver payment"] },
  fuel: { label: "Fuel", pats: ["fuel"] },
  salary: { label: "Salary & Staff", pats: ["salary", "stipend", "esic", "welfare", "reabursment", "reimbursement", "wage"] },
  office: { label: "Office & Admin", pats: ["office", "statutory", "software", "tax"] },
  finance: { label: "Loans & Deposits", pats: ["deposit", "investment", "loan", "closure", "cash withdrawal"] },
};
const mheadOf = (head) => {
  const h = String(head || "").toLowerCase();
  for (const [key, def] of Object.entries(MAIN_HEADS)) if (def.pats.some((p) => h.includes(p))) return key;
  return "other";
};
function mheadCondition(key) {
  if (MAIN_HEADS[key]) return { [Op.or]: MAIN_HEADS[key].pats.map((p) => ({ head: { [Op.like]: `%${p}%` } })) };
  // other = no head at all, or a head no bucket claims
  const allPats = Object.values(MAIN_HEADS).flatMap((d) => d.pats);
  return { [Op.or]: [{ head: null }, { [Op.and]: allPats.map((p) => ({ head: { [Op.notLike]: `%${p}%` } })) }] };
}

/** The shared filter: every list, KPI and export answers the SAME question. */
function bookWhere(req) {
  const w = { tenant_id: tid(req) };
  if (req.query.crdr && ["CR", "DR"].includes(req.query.crdr)) w.crdr = req.query.crdr;
  if (req.query.head) w.head = req.query.head;
  if (req.query.mhead) Object.assign(w, mheadCondition(req.query.mhead));
  if (req.query.customer) w.customer_name = req.query.customer;
  if (req.query.contract) w.contract_no = req.query.contract;
  if (req.query.vendor) w.vendor_name = req.query.vendor;
  if (req.query.link === "linked") w.invoice_no = { [Op.ne]: null };
  if (req.query.link === "unlinked") w.invoice_no = null;
  // accounting workflow: open (default state, null) | query | hold | solved
  if (req.query.status === "open") w.recon_status = null;
  else if (["query", "hold", "solved"].includes(req.query.status)) w.recon_status = req.query.status;
  if (req.query.from) w.value_date = { ...(w.value_date || {}), [Op.gte]: req.query.from };
  if (req.query.to) w.value_date = { ...(w.value_date || {}), [Op.lte]: req.query.to };
  if (req.query.q) {
    const like = { [Op.like]: `%${req.query.q}%` };
    w[Op.or] = [
      { txn_id: like }, { invoice_no: like }, { customer_name: like }, { contract_no: like },
      { client_dept: like }, { vendor_name: like }, { particulars: like }, { bank_desc: like },
      { vehicle_no: like }, { head: like },
    ];
  }
  return w;
}

/* ---------------------------------------------------------------- list + KPIs */
router.get("/sb", async (req, res) => {
  const where = bookWhere(req);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(300, parseInt(req.query.limit, 10) || 100);
  const { rows, count } = await models.sb_txns.findAndCountAll({
    where, order: [["value_date", "ASC"], ["sr_no", "ASC"], ["id", "ASC"]],
    limit, offset: (page - 1) * limit,
  });

  // KPIs over the FILTERED set (not the page): the header describes exactly
  // what the filters selected, so FY 24-25 never meshes with FY 25-26.
  const all = await models.sb_txns.findAll({ where, raw: true });
  const cr = all.filter((t) => t.crdr === "CR"), dr = all.filter((t) => t.crdr === "DR");
  const sum = (list, col = "amount") => Math.round(list.reduce((s, t) => s + num(t[col]), 0) * 100) / 100;
  const linked = all.filter((t) => t.invoice_no);

  // Main-head chip counts respect the date window (and customer) but NOT the
  // mhead/crdr/link/q filters themselves: a chip must show what clicking it
  // would reveal, not vanish once a different chip is active.
  const scopeWhere = { tenant_id: tid(req) };
  if (where.value_date) scopeWhere.value_date = where.value_date;
  if (req.query.customer) scopeWhere.customer_name = req.query.customer;
  const scope = await models.sb_txns.findAll({ where: scopeWhere, raw: true, attributes: ["head", "crdr"] });
  const mcounts = {};
  scope.forEach((t) => { const k = mheadOf(t.head); mcounts[k] = (mcounts[k] || 0) + 1; });
  const mheads = [...Object.entries(MAIN_HEADS).map(([key, d]) => ({ key, label: d.label, n: mcounts[key] || 0 })),
    { key: "other", label: "Other / no head", n: mcounts.other || 0 }].filter((m) => m.n > 0);

  // dropdown option lists stay BOOK-wide so you can always switch filters out
  const book = await models.sb_txns.findAll({
    where: { tenant_id: tid(req) }, raw: true, attributes: ["head", "customer_name", "vendor_name", "contract_no"],
  });
  const heads = {};
  book.forEach((t) => { if (t.head) heads[t.head] = (heads[t.head] || 0) + 1; });

  return ok(res, {
    txns: rows, total: count, page, limit,
    summary: {
      count: all.length, cr_count: cr.length, dr_count: dr.length,
      cr_total: sum(cr), dr_total: sum(dr),
      linked: linked.length, unlinked: all.length - linked.length,
      query_count: all.filter((t) => t.recon_status === "query").length,
      hold_count: all.filter((t) => t.recon_status === "hold").length,
      solved_count: all.filter((t) => t.recon_status === "solved").length,
      unexplained_cr: cr.filter((t) => !t.invoice_no && !/other receipts|closure|deposit|loan/i.test(t.head || "")).length,
      tds_on_us: sum(all, "ded_itds") + sum(all, "ded_gst_tds"),
      tds_imported_unsplit: sum(all.filter((t) => !num(t.ded_itds) && !num(t.ded_gst_tds)), "imported_tds"),
      tds_payable: sum(dr, "tds_payable"),
      mheads,
      heads: Object.entries(heads).sort((a, b) => b[1] - a[1]).map(([head, n]) => ({ head, n })),
      customers: [...new Set(book.map((t) => t.customer_name).filter(Boolean))].sort(),
      vendors: [...new Set(book.map((t) => t.vendor_name).filter(Boolean))].sort(),
      contracts: [...new Set(book.map((t) => t.contract_no).filter(Boolean))].sort(),
    },
  });
});

/* ---------------------------------------------------------------- import (upsert by txn_id) */
router.post("/sb/import", async (req, res) => {
  const rows = req.body?.rows;
  if (!Array.isArray(rows) || !rows.length) return fail(res, 400, "rows[] required");
  if (rows.length > 500) return fail(res, 400, "max 500 rows per call: batch the import");
  const source = String(req.body?.source || "import").slice(0, 120);

  // canonical names for rows that arrive already carrying an invoice number
  const invNos = [...new Set(rows.map((r) => r.invoice_no).filter(Boolean))];
  const mirror = invNos.length ? await models.zoho_invoices.findAll({
    where: { tenant_id: tid(req), invoice_number: { [Op.in]: invNos } }, raw: true, // QA-2026-11: tenant scoped
  }) : [];
  const byNo = Object.fromEntries(mirror.map((m) => [m.invoice_number, m]));

  let added = 0, updated = 0, skipped = 0;
  for (const r of rows) {
    if (!r.txn_id || !r.value_date || r.amount == null || !r.crdr) { skipped++; continue; }
    const m = r.invoice_no ? byNo[r.invoice_no] : null;
    const vals = {
      tenant_id: tid(req),
      sr_no: orNull(r.sr_no), value_date: String(r.value_date).slice(0, 10),
      txn_id: String(r.txn_id).slice(0, 32), crdr: String(r.crdr).toUpperCase().slice(0, 2),
      amount: num(r.amount),
      head: orNull(r.head), client_dept: orNull(r.client_dept),
      invoice_no: orNull(r.invoice_no),
      invoice_amt: orNull(r.invoice_amt) != null ? num(r.invoice_amt) : (m ? num(m.total) : null),
      basic_amt: orNull(r.basic_amt) != null ? num(r.basic_amt) : (m ? num(m.sub_total) : null),
      gst_amt: orNull(r.gst_amt) != null ? num(r.gst_amt) : (m ? num(m.tax_total) : null),
      imported_tds: orNull(r.imported_tds) != null ? num(r.imported_tds) : null,
      customer_name: m ? m.customer_name : orNull(r.customer_name),
      contract_no: m ? m.contract_no : orNull(r.contract_no),
      vendor_name: orNull(r.vendor_name),
      agreed_amount: orNull(r.agreed_amount) != null ? num(r.agreed_amount) : null,
      tds_payable: orNull(r.tds_payable) != null ? num(r.tds_payable) : null,
      vehicle_no: orNull(r.vehicle_no), particulars: orNull(r.particulars), bank_desc: orNull(r.bank_desc),
      source_file: source,
    };
    const existing = await models.sb_txns.findOne({ where: { tenant_id: tid(req), txn_id: vals.txn_id } });
    if (existing) {
      // Re-import refreshes the imported facts but NEVER clobbers work done in
      // the console: a settled row keeps its links and deductions.
      const patch = {};
      for (const k of ["sr_no", "head", "client_dept", "particulars", "bank_desc", "vehicle_no"]) {
        if (existing[k] == null && vals[k] != null) patch[k] = vals[k];
      }
      if (!existing.invoice_no && vals.invoice_no) {
        Object.assign(patch, {
          invoice_no: vals.invoice_no, invoice_amt: vals.invoice_amt, basic_amt: vals.basic_amt,
          gst_amt: vals.gst_amt, customer_name: vals.customer_name, contract_no: vals.contract_no,
          imported_tds: vals.imported_tds,
        });
      }
      if (!existing.vendor_name && vals.vendor_name) {
        Object.assign(patch, { vendor_name: vals.vendor_name, agreed_amount: vals.agreed_amount, tds_payable: vals.tds_payable });
      }
      if (Object.keys(patch).length) { await existing.update(patch); updated++; } else skipped++;
    } else {
      await models.sb_txns.create(vals);
      added++;
    }
  }
  if (added || updated) await audit.log(req, { action: "fin.settlement_book_import", entity_type: "sb_txn", entity_id: null, after: { added, updated, skipped, source } });
  return ok(res, { added, updated, skipped });
});

/* ---------------------------------------------------------------- settle / link (the drawer's save) */
router.patch("/sb/:id", async (req, res) => {
  const txn = await models.sb_txns.findOne({ where: { tenant_id: tid(req), id: req.params.id } });
  if (!txn) return fail(res, 404, "Transaction not found");
  const b = req.body || {};
  const patch = {};

  for (const k of ["head", "client_dept", "vendor_name", "vehicle_no", "particulars", "ded_note", "query_note"]) {
    if (b[k] !== undefined) patch[k] = orNull(String(b[k] || "").slice(0, 200));
  }
  // accounting workflow status: Query (can't settle yet) / Hold / Solved / open
  if (b.recon_status !== undefined) {
    const s = orNull(b.recon_status);
    if (s !== null && !["query", "hold", "solved"].includes(s)) {
      return fail(res, 400, "recon_status must be query, hold, solved or null (open)");
    }
    patch.recon_status = s;
  }
  for (const k of [...DED_COLS, "invoice_amt", "basic_amt", "gst_amt", "agreed_amount", "tds_payable", "imported_tds"]) {
    if (b[k] !== undefined) patch[k] = b[k] === null || b[k] === "" ? null : num(b[k]);
  }
  if (b.tds_pct !== undefined) patch.tds_pct = b.tds_pct === null || b.tds_pct === "" ? null : parseFloat(b.tds_pct);
  if (b.utr !== undefined) patch.utr = orNull(String(b.utr || "").trim().slice(0, 60));

  // Match this bank DR to the operational vendor payment it settled: that part
  // becomes the source of truth (register counts it, not this row). Copy the
  // vendor + UTR across for display so the book reads consistently.
  if (b.vendor_payment_id !== undefined) {
    const vpid = b.vendor_payment_id ? parseInt(b.vendor_payment_id, 10) : null;
    patch.vendor_payment_id = vpid;
    if (vpid) {
      const part = await models.corporate_vendor_payments.findOne({ where: { tenant_id: tid(req), id: vpid }, raw: true });
      if (!part) return fail(res, 404, "That vendor payment does not exist");
      const vb = await models.corporate_vendor_bills.findOne({ where: { tenant_id: tid(req), id: part.vendor_bill_id }, raw: true });
      if (vb?.vendor_name && b.vendor_name === undefined) patch.vendor_name = vb.vendor_name;
      if (part.reference && b.utr === undefined) patch.utr = String(part.reference).slice(0, 60);
    }
  }

  // Nature of a money-out row decides its withholding register:
  //  · contractor → 194C, we withhold tds_pct% (auto-filled if not typed)
  //  · salary     → 192, no 194C: any 194C figure is cleared
  //  · none       → below threshold / reimbursement: no withholding
  if (b.pay_nature !== undefined) {
    const n = orNull(b.pay_nature);
    if (n !== null && !["contractor", "salary", "none"].includes(n)) {
      return fail(res, 400, "pay_nature must be contractor, salary, none or null");
    }
    patch.pay_nature = n;
    if (n === "salary" || n === "none") { patch.tds_pct = null; patch.tds_payable = null; }
    if (n === "contractor") {
      const pct = patch.tds_pct != null ? patch.tds_pct : (txn.tds_pct != null ? Number(txn.tds_pct) : 1);
      patch.tds_pct = pct;
      // auto-withhold on the agreed amount unless a figure was typed this save
      if (b.tds_payable === undefined && (patch.agreed_amount != null || txn.agreed_amount != null)) {
        const base = patch.agreed_amount != null ? patch.agreed_amount : Number(txn.agreed_amount);
        patch.tds_payable = Math.round(base * pct) / 100;
      }
    }
  }

  // Date corrections: the FY register carries the accountant's typos (a 1936,
  // a couple of day/month swaps); the fix belongs here, on the record, not in
  // a re-import. Bank-imported rows can be corrected too, but the statement
  // date is normally the truth: the UI only surfaces this for typo repair.
  if (b.value_date !== undefined) {
    const d = String(b.value_date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return fail(res, 400, "value_date must be YYYY-MM-DD");
    patch.value_date = d;
  }

  // Linking an invoice pulls the mirror's facts: canonical name, contract,
  // basic/GST/total: so five spellings of one department become one party.
  if (b.invoice_no !== undefined) {
    patch.invoice_no = orNull(String(b.invoice_no || "").trim().slice(0, 40));
    if (patch.invoice_no) {
      const m = await models.zoho_invoices.findOne({ where: { tenant_id: tid(req), invoice_number: patch.invoice_no }, raw: true });
      if (m) {
        patch.customer_name = m.customer_name;
        patch.contract_no = m.contract_no;
        if (b.invoice_amt === undefined) patch.invoice_amt = num(m.total);
        if (b.basic_amt === undefined) patch.basic_amt = num(m.sub_total);
        if (b.gst_amt === undefined) patch.gst_amt = num(m.tax_total);
      } else if (b.force_unknown !== true) {
        return fail(res, 404, `${patch.invoice_no} is not in the Zoho mirror: run Zoho sync, or save with force_unknown`);
      }
    } else {
      patch.customer_name = null; patch.contract_no = null;
      patch.invoice_amt = null; patch.basic_amt = null; patch.gst_amt = null;
    }
    patch.linked_by = req.admin?.name || req.admin?.email || null;
    patch.linked_at = new Date();
  }

  const before = audit.snap(txn, Object.keys(patch));
  await txn.update(patch);
  await audit.log(req, { action: "fin.settlement_book_edited", entity_type: "sb_txn", entity_id: txn.id, ...audit.diff(before, audit.snap(txn, Object.keys(patch))) });
  return ok(res, { txn });
});

/* -------------------------------------------------- one-invoice money map / tie-out */
/**
 * The whole money story of a single invoice in one shape: what came in from the
 * client (net of ITDS 194C + GST-TDS Sec 51), and every vendor/driver payout it
 * funded, each part with its date, UTR and the 194C withheld, then the margin
 * retained and whether the two sides tie out. This is the "1 invoice = N vendor
 * payments" view, derived from the Settlement Book, never a second book.
 */
router.get("/sb/invoice/:invoiceNo", async (req, res) => {
  const invNo = String(req.params.invoiceNo || "").trim();
  if (!invNo) return fail(res, 400, "invoice number required");
  const sum = (list, col = "amount") => Math.round(list.reduce((s, t) => s + num(t[col]), 0) * 100) / 100;

  const rows = await models.sb_txns.findAll({
    where: { tenant_id: tid(req), invoice_no: invNo },
    order: [["value_date", "ASC"], ["id", "ASC"]], raw: true,
  });
  const mirror = await models.zoho_invoices.findOne({ where: { tenant_id: tid(req), invoice_number: invNo }, raw: true });
  if (!rows.length && !mirror) return fail(res, 404, `${invNo} is not linked to any bank row or in the Zoho mirror`);

  const cr = rows.filter((r) => r.crdr === "CR");
  const dr = rows.filter((r) => r.crdr === "DR");

  const invoiceTotal = mirror ? num(mirror.total) : (cr[0] ? num(cr[0].invoice_amt) : 0);
  const received = sum(cr, "amount");
  const itds = sum(cr, "ded_itds");
  const gstTds = sum(cr, "ded_gst_tds");
  const otherDed = sum(cr, "ded_penalty") + sum(cr, "ded_sd") + sum(cr, "ded_cess") + sum(cr, "ded_other");
  const receiptGap = Math.round((invoiceTotal - (received + itds + gstTds + otherDed)) * 100) / 100;

  const parts = dr.map((r) => ({
    id: r.id, date: r.value_date, utr: r.utr || r.txn_id || null,
    vendor: r.vendor_name || r.customer_name || "-",
    amount: num(r.amount), agreed: r.agreed_amount != null ? num(r.agreed_amount) : null,
    pay_nature: r.pay_nature || (r.tds_pct ? "contractor" : null),
    tds_pct: r.tds_pct != null ? Number(r.tds_pct) : null,
    tds_payable: num(r.tds_payable),
    vehicle_no: r.vehicle_no || null, particulars: r.particulars || null,
    status: r.recon_status || null,
  }));
  const vendorPaid = sum(dr, "amount");
  const vendorTds = sum(dr, "tds_payable");
  const marginRetained = Math.round((received - vendorPaid) * 100) / 100;

  return ok(res, {
    invoice_no: invNo,
    customer: (cr[0] || dr[0] || {}).customer_name || mirror?.customer_name || null,
    contract_no: (cr[0] || dr[0] || {}).contract_no || mirror?.contract_no || null,
    invoice_total: invoiceTotal,
    basic: mirror ? num(mirror.sub_total) : (cr[0] ? num(cr[0].basic_amt) : 0),
    gst: mirror ? num(mirror.tax_total) : (cr[0] ? num(cr[0].gst_amt) : 0),
    balance_zoho: mirror ? num(mirror.balance) : null,
    receipts: cr.map((r) => ({
      id: r.id, date: r.value_date, utr: r.utr || r.txn_id || null, amount: num(r.amount),
      itds: num(r.ded_itds), gst_tds: num(r.ded_gst_tds),
      other: num(r.ded_penalty) + num(r.ded_sd) + num(r.ded_cess) + num(r.ded_other),
      status: r.recon_status || null,
    })),
    received, itds, gst_tds: gstTds, other_deductions: otherDed, receipt_gap: receiptGap,
    parts, vendor_paid: vendorPaid, vendor_tds: vendorTds, part_count: parts.length,
    margin_retained: marginRetained,
    tie_out: Math.abs(receiptGap) < 1,
  });
});

/* ------------------------------------------ operational vendor-payment matches */
// Candidate operational vendor payments (corporate_vendor_payments) a bank DR
// row can be matched to. Ranked by amount closeness; searchable by vendor / UTR
// / bill / invoice. Selecting one sets sb_txns.vendor_payment_id (PATCH above).
router.get("/sb/vendor-payments", async (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const amount = req.query.amount ? num(req.query.amount) : null;
  const parts = await models.corporate_vendor_payments.findAll({
    where: { tenant_id: tid(req) }, order: [["pay_date", "DESC"], ["id", "DESC"]], limit: 600, raw: true,
  });
  const billIds = [...new Set(parts.map((p) => p.vendor_bill_id).filter(Boolean))];
  const bills = billIds.length ? await models.corporate_vendor_bills.findAll({
    where: { tenant_id: tid(req), id: { [Op.in]: billIds } }, raw: true,
  }) : [];
  const billBy = Object.fromEntries(bills.map((b) => [b.id, b]));
  const invIds = [...new Set(bills.map((b) => b.client_invoice_id).filter(Boolean))];
  const invs = invIds.length ? await models.corporate_invoices.findAll({
    where: { tenant_id: tid(req), id: { [Op.in]: invIds } }, attributes: ["id", "invoice_no"], raw: true,
  }) : [];
  const invBy = Object.fromEntries(invs.map((i) => [i.id, i.invoice_no]));

  let rows = parts.map((p) => {
    const b = billBy[p.vendor_bill_id] || {};
    return {
      id: p.id, vendor: b.vendor_name || null, bill_no: b.bill_no || null,
      invoice_no: b.client_invoice_id ? (invBy[b.client_invoice_id] || null) : null,
      pay_date: p.pay_date, pay_time: p.pay_time, mode: p.mode, reference: p.reference,
      amount: num(p.amount), tds_amount: num(p.tds_amount),
    };
  });
  if (q) rows = rows.filter((r) => [r.vendor, r.reference, r.bill_no, r.invoice_no]
    .some((v) => String(v || "").toLowerCase().includes(q)));
  if (amount != null) {
    rows = rows.filter((r) => Math.abs(r.amount - amount) <= Math.max(1, amount * 0.05))
      .sort((a, b) => Math.abs(a.amount - amount) - Math.abs(b.amount - amount));
  }
  return ok(res, { payments: rows.slice(0, 25) });
});

/* ---------------------------------------------------------------- auto-suggest */
const digits = (s) => String(s || "").replace(/\D/g, "");
router.get("/sb/:id/suggest", async (req, res) => {
  const txn = await models.sb_txns.findOne({ where: { tenant_id: tid(req), id: req.params.id }, raw: true });
  if (!txn) return fail(res, 404, "Transaction not found");
  const text = `${txn.particulars || ""} ${txn.bank_desc || ""} ${txn.client_dept || ""}`.toUpperCase();
  const textDigits = digits(text);
  const amt = num(txn.amount);

  const candidates = await models.zoho_invoices.findAll({
    where: { tenant_id: tid(req) }, raw: true,
    attributes: ["invoice_number", "customer_name", "date", "total", "sub_total", "tax_total", "balance", "contract_no", "vehicle_no"],
  });

  const scored = [];
  for (const m of candidates) {
    let score = 0; const why = [];
    // 1 · the invoice number itself hides in the narration
    if (m.invoice_number && text.includes(String(m.invoice_number).toUpperCase())) { score += 100; why.push("invoice no in narration"); }
    // 2 · GEMC digits overlap (bank truncates, so prefix-match ≥12 digits)
    const cd = digits(m.contract_no);
    if (cd.length >= 12) {
      for (let L = Math.min(cd.length, 18); L >= 12; L--) {
        if (textDigits.includes(cd.slice(0, L))) { score += 60; why.push("contract no in narration"); break; }
      }
    }
    // 3 · amount pattern: credit is 92-100% of invoice (typical 2%/2%+2% TDS)
    const total = num(m.total);
    if (txn.crdr === "CR" && total > 0 && amt <= total && amt >= total * 0.92) {
      score += 25; why.push(`credit is ${((amt / total) * 100).toFixed(1)}% of invoice`);
      if (num(m.balance) > 0) { score += 10; why.push("balance open in Zoho"); }
    }
    if (score >= 35) scored.push({ ...m, score, reason: why.join(" · ") });
  }
  scored.sort((a, b) => b.score - a.score);
  return ok(res, { suggestions: scored.slice(0, 6) });
});

/* ---------------------------------------------------------------- green sheet (recon) */
router.get("/sb/green", async (req, res) => {
  const where = bookWhere(req);
  where.invoice_no = { [Op.ne]: null };
  const rows = await models.sb_txns.findAll({ where, raw: true, order: [["value_date", "ASC"]] });

  const invNos = [...new Set(rows.map((r) => r.invoice_no))];
  const mirror = invNos.length ? await models.zoho_invoices.findAll({
    where: { tenant_id: tid(req), invoice_number: { [Op.in]: invNos } }, raw: true, // QA-2026-11: tenant scoped
  }) : [];
  const byNo = Object.fromEntries(mirror.map((m) => [m.invoice_number, m]));

  const groups = {};
  for (const inv of invNos) {
    const m = byNo[inv] || {};
    const mine = rows.filter((r) => r.invoice_no === inv);
    const crs = mine.filter((r) => r.crdr === "CR"), drs = mine.filter((r) => r.crdr === "DR");
    const sum = (list, col = "amount") => Math.round(list.reduce((s, t) => s + num(t[col]), 0) * 100) / 100;
    const typedDed = crs.reduce((s, t) => s + dedTotal(t), 0);
    const tdsDed = typedDed || sum(crs, "imported_tds");
    const received = sum(crs);
    const vendorPaid = sum(drs);
    const vendorTds = sum(drs, "tds_payable");
    const recoverable = sum(crs, "ded_itds") + sum(crs, "ded_gst_tds") || tdsDed; // imported counts until split
    const invoiceTotal = num(m.total) || num(mine[0].invoice_amt);
    const row = {
      invoice_no: inv,
      invoice_date: m.date || null,
      customer_name: m.customer_name || mine[0].customer_name || mine[0].client_dept || "-",
      contract_no: m.contract_no || mine[0].contract_no || null,
      vehicle_no: m.vehicle_no || mine[0].vehicle_no || null,
      invoice_total: invoiceTotal, basic: num(m.sub_total), zoho_balance: num(m.balance),
      tds_ded: Math.round(tdsDed * 100) / 100, received,
      rec_date: crs.length ? crs[crs.length - 1].value_date : null,
      vendors: [...new Set(drs.map((d) => d.vendor_name).filter(Boolean))],
      agreed: drs.length ? Math.max(...drs.map((d) => num(d.agreed_amount)), 0) : 0,
      vendor_paid: vendorPaid, vendor_tds: vendorTds,
      margin: drs.length && crs.length
        ? Math.round((received + recoverable - vendorPaid - vendorTds) * 100) / 100
        : null,
      state: !crs.length ? "no receipt" : !drs.length ? "vendor unpaid"
        : (drs.length && num(mine[0].agreed_amount) && vendorPaid + vendorTds < Math.max(...drs.map((d) => num(d.agreed_amount)))) ? "part-paid" : "settled",
    };
    const gkey = row.contract_no || row.customer_name || "Ungrouped";
    (groups[gkey] ||= { key: gkey, customer_name: row.customer_name, contract_no: row.contract_no, rows: [] }).rows.push(row);
  }
  return ok(res, { groups: Object.values(groups).sort((a, b) => String(a.key).localeCompare(String(b.key))) });
});

/* ---------------------------------------------------------------- TDS register */
router.get("/sb/tds", async (req, res) => {
  const rows = await models.sb_txns.findAll({ where: bookWhere(req), raw: true });
  const months = {};
  const M = (mkey) => (months[mkey] ||= {
    month: mkey, itds_on_us: 0, gst_tds_on_us: 0, imported_unsplit: 0, other_ded: 0,
    tds_bank_legacy: 0, tds_operational: 0, tds_payable: 0,
  });
  for (const t of rows) {
    const m = M(String(t.value_date).slice(0, 7));
    m.itds_on_us += num(t.ded_itds);
    m.gst_tds_on_us += num(t.ded_gst_tds);
    if (!num(t.ded_itds) && !num(t.ded_gst_tds)) m.imported_unsplit += num(t.imported_tds);
    m.other_ded += num(t.ded_penalty) + num(t.ded_sd) + num(t.ded_cess) + num(t.ded_other);
    // Vendor 194C from a bank row counts ONLY when the row is NOT matched to an
    // operational vendor payment: matched rows are counted from the operational
    // model below, so the same rupee is never in the register twice.
    if (t.crdr === "DR" && !t.vendor_payment_id) m.tds_bank_legacy += num(t.tds_payable);
  }

  // Operational vendor payouts (corporate_vendor_payments / _bills) are the
  // source of truth for 194C withheld: same date window, whole-bill-mode TDS
  // sits on the bill, per-part-mode on each part.
  const from = req.query.from, to = req.query.to;
  const inWin = (d) => !((from && d < from) || (to && d > to));
  try {
    const parts = await models.corporate_vendor_payments.findAll({
      where: { tenant_id: tid(req) }, attributes: ["pay_date", "tds_amount"], raw: true,
    });
    for (const p of parts) {
      const d = p.pay_date ? String(p.pay_date).slice(0, 10) : null;
      if (!num(p.tds_amount) || !d || !inWin(d)) continue;
      M(d.slice(0, 7)).tds_operational += num(p.tds_amount);
    }
    const bills = await models.corporate_vendor_bills.findAll({
      // only fully-paid bill-mode bills: matches when the ledger books the 194C
      where: { tenant_id: tid(req), tds_mode: "bill", status: "paid" }, attributes: ["tds_amount", "paid_at", "created_at"], raw: true,
    });
    for (const b of bills) {
      const raw = b.paid_at || b.created_at;
      const d = raw ? String(raw).slice(0, 10) : null;
      if (!num(b.tds_amount) || !d || !inWin(d)) continue;
      M(d.slice(0, 7)).tds_operational += num(b.tds_amount);
    }
  } catch { /* operational model absent -> register stays bank-only */ }

  const out = Object.values(months).map((m) => {
    m.tds_payable = m.tds_bank_legacy + m.tds_operational;
    return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === "number" ? Math.round(v * 100) / 100 : v]));
  }).sort((a, b) => a.month.localeCompare(b.month));
  return ok(res, { months: out });
});

/* ---------------------------------------------------------------- report download (CSV: opens in Excel) */
const esc = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
router.get("/sb/export", async (req, res) => {
  const rows = await models.sb_txns.findAll({
    where: bookWhere(req), raw: true,
    order: [["value_date", "ASC"], ["sr_no", "ASC"]],
  });
  const cols = [
    ["Value Date", (t) => t.value_date], ["Txn ID", (t) => t.txn_id], ["Cr/Dr", (t) => t.crdr],
    ["Amount", (t) => t.amount], ["Accounting Head", (t) => t.head],
    ["Customer (Zoho)", (t) => t.customer_name], ["Contract No", (t) => t.contract_no],
    ["Client/Dept (as imported)", (t) => t.client_dept],
    ["Invoice No", (t) => t.invoice_no], ["Invoice Amt", (t) => t.invoice_amt],
    ["Basic", (t) => t.basic_amt], ["GST", (t) => t.gst_amt],
    ["ITDS", (t) => t.ded_itds], ["GST-TDS", (t) => t.ded_gst_tds], ["Penalty", (t) => t.ded_penalty],
    ["SD/Deposit", (t) => t.ded_sd], ["Cess", (t) => t.ded_cess], ["Other Ded", (t) => t.ded_other],
    ["Approx TDS (imported)", (t) => t.imported_tds], ["Ded Note", (t) => t.ded_note],
    ["Status", (t) => t.recon_status || "open"], ["Query Note", (t) => t.query_note],
    ["Vendor", (t) => t.vendor_name], ["Agreed", (t) => t.agreed_amount],
    ["TDS Payable", (t) => t.tds_payable], ["Vehicle", (t) => t.vehicle_no],
    ["Particulars", (t) => t.particulars], ["Bank Description", (t) => t.bank_desc],
  ];
  const lines = [cols.map((c) => c[0]).join(",")];
  for (const t of rows) lines.push(cols.map(([, f]) => esc(f(t))).join(","));
  const label = [req.query.fy_label, req.query.mhead, req.query.status, req.query.customer, req.query.contract, req.query.from, req.query.to].filter(Boolean).join("_") || "all";
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="settlement-book_${label.replace(/[^\w.-]+/g, "-")}.csv"`);
  res.send("﻿" + lines.join("\n")); // BOM so Excel opens ₹-columns as UTF-8
});

module.exports = router;
