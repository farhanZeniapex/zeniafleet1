"use strict";
/**
 * MONEY LEDGER: /admin/v1/finance/money/*
 *
 * The single reconciliation register. Every rupee that moved lives here as one
 * row: cash `amount`, invoice `gross`, the TDS split (194C + GST), the other
 * deductions, the bank reference, and where it came from (fy_book bank spine /
 * corporate operational). The three old overlapping views (Settlement Book,
 * Gov-Tender, Corporate) collapse into this one register. It is a REPORTING and
 * RECONCILIATION surface: it does not post to the double-entry books.
 *
 * Tie-out identity per row:  gross = amount + tds_itds + tds_gst + every other deduction.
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
const DED_COLS = ["tds_itds", "tds_gst", "ded_penalty", "ded_sd", "ded_cess", "toll", "outstation", "ded_other"];

function listWhere(req) {
  const w = { tenant_id: tid(req) };
  if (req.query.direction && ["in", "out"].includes(req.query.direction)) w.direction = req.query.direction;
  if (req.query.source) w.source = req.query.source;
  if (req.query.recon_status) w.recon_status = req.query.recon_status;
  if (req.query.matched === "1") w.bank_matched = true;
  if (req.query.matched === "0") w.bank_matched = { [Op.or]: [false, null] };
  if (req.query.from || req.query.to) {
    w.entry_date = {};
    if (req.query.from) w.entry_date[Op.gte] = req.query.from;
    if (req.query.to) w.entry_date[Op.lte] = req.query.to;
  }
  if (req.query.contract) w.contract_ref = req.query.contract;
  if (req.query.q) {
    const like = { [Op.like]: `%${String(req.query.q).trim()}%` };
    w[Op.or] = [
      { party_name: like }, { contract_ref: like }, { invoice_no: like },
      { bank_ref: like }, { vehicle_no: like }, { vendor_invoice_no: like },
    ];
  }
  if (req.query.has_tds === "1") w[Op.and] = [{ [Op.or]: [{ tds_itds: { [Op.gt]: 0 } }, { tds_gst: { [Op.gt]: 0 } }] }];
  return w;
}

/* ---------------------------------------------------------------- list + summary */
router.get("/money", async (req, res) => {
  const where = listWhere(req);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(300, parseInt(req.query.limit, 10) || 100);
  const { rows, count } = await models.money_ledger.findAndCountAll({
    where, order: [["entry_date", "DESC"], ["id", "DESC"]],
    limit, offset: (page - 1) * limit,
  });

  // KPIs over the FILTERED set, not just the page.
  const all = await models.money_ledger.findAll({ where, raw: true });
  const sum = (list, col = "amount") => Math.round(list.reduce((s, t) => s + num(t[col]), 0) * 100) / 100;
  const ins = all.filter((t) => t.direction === "in"), outs = all.filter((t) => t.direction === "out");
  const tdsOf = (list) => sum(list, "tds_itds") + sum(list, "tds_gst");
  const dedOf = (list) => DED_COLS.reduce((s, c) => s + sum(list, c), 0);

  // scope lists stay register-wide so filters can always be switched out
  const book = await models.money_ledger.findAll({
    where: { tenant_id: tid(req) }, raw: true, attributes: ["source", "contract_ref", "recon_status"],
  });
  const srcCounts = {};
  book.forEach((t) => { srcCounts[t.source || "?"] = (srcCounts[t.source || "?"] || 0) + 1; });

  return ok(res, {
    rows, total: count, page, limit,
    summary: {
      count: all.length,
      in_count: ins.length, out_count: outs.length,
      in_total: sum(ins), out_total: sum(outs), net: Math.round((sum(ins) - sum(outs)) * 100) / 100,
      tds_in: tdsOf(ins),      // client-withheld from us (recoverable, 26AS)
      tds_out: tdsOf(outs),    // we withheld on vendor payouts (payable)
      ded_total: dedOf(all),
      matched: all.filter((t) => t.bank_matched).length,
      unmatched: all.filter((t) => !t.bank_matched).length,
      with_invoice: all.filter((t) => t.invoice_no).length,
      query_count: all.filter((t) => t.recon_status === "query").length,
      hold_count: all.filter((t) => t.recon_status === "hold").length,
      solved_count: all.filter((t) => t.recon_status === "solved").length,
      sources: Object.entries(srcCounts).map(([source, n]) => ({ source, n })).sort((a, b) => b.n - a.n),
      contracts: [...new Set(book.map((t) => t.contract_ref).filter(Boolean))].sort().slice(0, 500),
    },
  });
});

/* ---------------------------------------------------------------- one row + tie-out */
router.get("/money/:id", async (req, res) => {
  const m = await models.money_ledger.findOne({ where: { id: req.params.id, tenant_id: tid(req) }, raw: true });
  if (!m) return fail(res, 404, "not found");
  const deductions = DED_COLS.map((c) => ({ key: c, amount: num(m[c]) })).filter((d) => d.amount > 0);
  const dedTotal = deductions.reduce((s, d) => s + d.amount, 0);
  const tie = {
    gross: num(m.gross), cash: num(m.amount), deductions_total: Math.round(dedTotal * 100) / 100,
    // gross should equal cash + all deductions; expose the gap so a bad import shows
    gap: Math.round((num(m.gross) - (num(m.amount) + dedTotal)) * 100) / 100,
    balanced: num(m.gross) === 0 || Math.abs(num(m.gross) - (num(m.amount) + dedTotal)) < 1,
  };
  return ok(res, { row: m, deductions, tie });
});

/* ---------------------------------------------------------------- manual reconcile */
router.patch("/money/:id", async (req, res) => {
  const m = await models.money_ledger.findOne({ where: { id: req.params.id, tenant_id: tid(req) } });
  if (!m) return fail(res, 404, "not found");
  const patch = {};
  if ("recon_status" in req.body) patch.recon_status = req.body.recon_status || null;
  if ("bank_matched" in req.body) patch.bank_matched = !!req.body.bank_matched;
  if ("bank_ref" in req.body) patch.bank_ref = (req.body.bank_ref || "").trim() || null;
  if ("note" in req.body) patch.note = (req.body.note || "").slice(0, 255) || null;
  if (!Object.keys(patch).length) return fail(res, 400, "nothing to update");
  if (patch.recon_status && !["matched", "query", "hold", "solved", "open", "unmatched"].includes(patch.recon_status)) {
    return fail(res, 400, "recon_status must be matched, query, hold, solved, open or unmatched");
  }
  const before = audit.snap(m, Object.keys(patch));
  await m.update(patch);
  await audit.log(req, { action: "fin.money_ledger_reconciled", entity_type: "money_ledger", entity_id: m.id, ...audit.diff(before, audit.snap(m, Object.keys(patch))) });
  return ok(res, { row: m });
});

module.exports = router;
