"use strict";
/**
 * ZENIA FINANCE API (F1): everything reads the dimensioned journal.
 *
 * The statements are aggregate queries, deliberately: a trial balance that
 * comes from anywhere other than SUM(debit), SUM(credit) will one day
 * disagree with the ledger, and that day is an audit.
 */
const router = require("express").Router();
const { models, sequelize } = require("../db");
const { needTenant } = require("../services/require-tenant");
const { isWebsiteTenant } = require("../services/website-tenant");
const { Op } = require("sequelize");
const ledger = require("../services/ledger");
const audit = require("../services/audit");
const { callerIsAdmin } = require("../services/access");

const ok = (res, body) => res.json({ ok: true, ...body });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
// Every route here works on one company's books. needTenant answers 400 for
// platform staff who have not chosen a company (it used to fall back to
// tenant 1), so tid(req) below is always a real company id.
router.use(needTenant);
const tid = (req) => req.tenantId;

// QA-2026-11 P3: the master-admin check reads the user's role from the database
// on every call, like the admin wall, so a demotion takes effect on the next
// request instead of when the 12-hour token expires.
async function isMaster(req) {
  if (req._isMaster !== undefined) return req._isMaster;
  let yes = false;
  if (req.admin?.role === "platform_admin") yes = true;
  else if (req.admin?.id) {
    const me = await models.admin_users.findByPk(req.admin.id, { attributes: ["id", "role", "status", "tenant_id"] });
    yes = !!(me && me.status === 1 && Number(me.tenant_id) === Number(tid(req)) &&
      (["org_owner", "org_admin"].includes(me.role) || (await callerIsAdmin(req))));
  }
  req._isMaster = yes;
  return yes;
}

/** Period + dimension filter shared by every statement. */
function lineWhere(req) {
  const w = { tenant_id: tid(req) };
  for (const dim of ["client_id", "driver_id", "vendor_id", "vehicle_id", "trip_id"]) {
    if (req.query[dim]) w[dim] = req.query[dim];
  }
  if (req.query.state) w.state = req.query.state;
  if (req.query.service) w.service_type = req.query.service;
  return w;
}
function journalDateWhere(req) {
  const w = {};
  if (req.query.from) w[Op.gte] = req.query.from;
  if (req.query.to) w[Op.lte] = req.query.to;
  return Object.getOwnPropertySymbols(w).length ? w : null;
}

/** SUM(debit), SUM(credit) per account over the filtered lines. */
async function balances(req, { upTo } = {}) {
  const where = lineWhere(req);
  const dateW = upTo ? { [Op.lte]: upTo } : journalDateWhere(req);
  const rows = await models.fin_journal_lines.findAll({
    attributes: ["account_code",
      [sequelize.fn("SUM", sequelize.col("debit")), "dr"],
      [sequelize.fn("SUM", sequelize.col("credit")), "cr"]],
    where,
    include: [{ model: models.fin_journals, attributes: [], where: { ...(dateW ? { date: dateW } : {}) } }],
    group: ["account_code"], raw: true,
  });
  const accounts = await models.fin_accounts.findAll({ where: { tenant_id: tid(req) }, raw: true });
  const byCode = Object.fromEntries(accounts.map((a) => [a.code, a]));
  return rows.map((r) => {
    const a = byCode[r.account_code] || { name: r.account_code, type: "asset" };
    const dr = Number(r.dr) || 0, cr = Number(r.cr) || 0;
    const debitNature = a.type === "asset" || a.type === "expense";
    return {
      code: r.account_code, name: a.name, type: a.type, grp: a.grp,
      dr, cr, balance: debitNature ? dr - cr : cr - dr, // in the account's own nature
    };
  }).sort((x, y) => x.code.localeCompare(y.code));
}

// ---- chart of accounts ----
router.get("/accounts", async (req, res) => {
  await ledger.ensureCoA(tid(req));
  const accounts = await models.fin_accounts.findAll({ where: { tenant_id: tid(req), status: 1 }, order: [["code", "ASC"]] });
  return ok(res, { accounts });
});
router.post("/accounts", async (req, res) => {
  if (!(await isMaster(req))) return fail(res, 403, "Only the master admin edits the chart of accounts");
  const b = req.body || {};
  if (!b.code || !b.name || !["asset", "liability", "equity", "income", "expense"].includes(b.type))
    return fail(res, 400, "code, name and a valid type are required");
  const dupe = await models.fin_accounts.findOne({ where: { tenant_id: tid(req), code: String(b.code) } });
  if (dupe) return fail(res, 409, `Account code ${b.code} already exists (${dupe.name})`);
  const a = await models.fin_accounts.create({
    tenant_id: tid(req), code: String(b.code).slice(0, 12), name: String(b.name).slice(0, 120),
    type: b.type, grp: b.grp || null, parent_code: b.parent_code || null,
  });
  await audit.log(req, { action: "fin.account_created", entity_type: "fin_account", entity_id: a.code, after: audit.snap(a, ["code", "name", "type", "grp", "parent_code"]) });
  return ok(res, { account: a });
});
router.patch("/accounts/:code", async (req, res) => {
  if (!(await isMaster(req))) return fail(res, 403, "Only the master admin edits the chart of accounts");
  const a = await models.fin_accounts.findOne({ where: { tenant_id: tid(req), code: req.params.code } });
  if (!a) return fail(res, 404, "Account not found");
  const patch = {};
  if (req.body?.name) patch.name = String(req.body.name).slice(0, 120);
  if (req.body?.status !== undefined && !a.is_system) patch.status = req.body.status ? 1 : 0;
  const before = audit.snap(a, ["name", "status"]);
  await a.update({ ...patch, updated_at: new Date() });
  await audit.log(req, { action: "fin.account_updated", entity_type: "fin_account", entity_id: a.code, ...audit.diff(before, audit.snap(a, ["name", "status"])) });
  return ok(res, { account: a });
});

// ---- journal ----
router.get("/journal", async (req, res) => {
  const where = { tenant_id: tid(req) };
  const dateW = journalDateWhere(req);
  if (dateW) where.date = dateW;
  if (req.query.source) where.source_type = req.query.source;
  const journals = await models.fin_journals.findAll({
    where, order: [["date", "DESC"], ["id", "DESC"]], limit: 300,
    include: [{ model: models.fin_journal_lines }],
  });
  return ok(res, { journals });
});

router.post("/journal", async (req, res) => {
  if (!(await isMaster(req))) return fail(res, 403, "Only the master admin posts manual journal entries");
  const b = req.body || {};
  await ledger.ensureCoA(tid(req));
  try {
    const jrn = await ledger.post(tid(req), {
      date: b.date, narration: b.narration,
      source_type: "manual", source_id: `m-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      posted_by: req.admin?.name || req.admin?.email,
      lines: (b.lines || []).map((l) => ({
        account: l.account_code || l.account, debit: l.debit, credit: l.credit, memo: l.memo,
        client_id: l.client_id, driver_id: l.driver_id, vehicle_id: l.vehicle_id, vendor_id: l.vendor_id,
      })),
    });
    if (!jrn) return fail(res, 400, "Entry needs at least one non-zero line");
    await audit.log(req, { action: "fin.journal_posted", entity_type: "fin_journal", entity_id: jrn.id, after: { jrn_no: jrn.jrn_no, date: jrn.date, narration: jrn.narration, total: jrn.total, lines: (b.lines || []).map((l) => ({ account: l.account_code || l.account, debit: l.debit || 0, credit: l.credit || 0 })) } });
    return ok(res, { journal: jrn });
  } catch (e) { return fail(res, 400, e.message); }
});

// opening balances: one balanced entry against 3100
router.post("/opening-balances", async (req, res) => {
  if (!(await isMaster(req))) return fail(res, 403, "Only the master admin sets opening balances");
  const b = req.body || {};
  await ledger.ensureCoA(tid(req));
  const lines = (b.lines || []).map((l) => ({
    account: l.account_code || l.account, debit: l.debit || 0, credit: l.credit || 0, memo: "Opening balance",
  }));
  const dr = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const cr = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const diff = Math.round((dr - cr) * 100) / 100;
  if (diff > 0) lines.push({ account: "3100", credit: diff, memo: "Opening balance equity" });
  if (diff < 0) lines.push({ account: "3100", debit: -diff, memo: "Opening balance equity" });
  try {
    const jrn = await ledger.post(tid(req), {
      date: b.date || new Date().toISOString().slice(0, 10),
      narration: "Opening balances", source_type: "opening", source_id: b.date || "opening",
      posted_by: req.admin?.name, lines,
    });
    if (!jrn) return fail(res, 409, "Opening balances for this date are already posted");
    await audit.log(req, { action: "fin.opening_balances", entity_type: "fin_journal", entity_id: jrn.id, after: { date: jrn.date, total: jrn.total, lines: lines.length } });
    return ok(res, { journal: jrn });
  } catch (e) { return fail(res, 400, e.message); }
});

// ---- ledger statement for one account (running balance) ----
router.get("/ledger/:code", async (req, res) => {
  const account = await models.fin_accounts.findOne({ where: { tenant_id: tid(req), code: req.params.code } });
  if (!account) return fail(res, 404, "Account not found");
  const dateW = journalDateWhere(req);
  const lines = await models.fin_journal_lines.findAll({
    where: { ...lineWhere(req), account_code: req.params.code },
    include: [{ model: models.fin_journals, where: { ...(dateW ? { date: dateW } : {}) } }],
    order: [[models.fin_journals, "date", "ASC"], ["id", "ASC"]], limit: 1000,
  });
  const debitNature = account.type === "asset" || account.type === "expense";
  let run = 0;
  const rows = lines.map((l) => {
    run += debitNature ? l.debit - l.credit : l.credit - l.debit;
    return {
      date: l.fin_journal?.date, jrn_no: l.fin_journal?.jrn_no, narration: l.fin_journal?.narration,
      source: l.fin_journal?.source_type, memo: l.memo, debit: l.debit, credit: l.credit,
      balance: Math.round(run * 100) / 100,
      trip_id: l.trip_id, client_id: l.client_id, driver_id: l.driver_id,
    };
  });
  return ok(res, { account, rows });
});

// ---- statements ----
router.get("/trial-balance", async (req, res) => {
  const rows = (await balances(req)).filter((r) => r.dr || r.cr);
  const totals = rows.reduce((s, r) => ({ dr: s.dr + r.dr, cr: s.cr + r.cr }), { dr: 0, cr: 0 });
  return ok(res, { rows, totals, balanced: Math.abs(totals.dr - totals.cr) < 0.02 });
});

router.get("/pnl", async (req, res) => {
  const rows = await balances(req);
  const income = rows.filter((r) => r.type === "income" && r.balance !== 0);
  const expense = rows.filter((r) => r.type === "expense" && r.balance !== 0);
  const totalIncome = income.reduce((s, r) => s + r.balance, 0);
  const totalExpense = expense.reduce((s, r) => s + r.balance, 0);
  return ok(res, { income, expense, totalIncome, totalExpense, netProfit: Math.round((totalIncome - totalExpense) * 100) / 100 });
});

router.get("/balance-sheet", async (req, res) => {
  // as-of statement: everything up to the date, P&L folded into retained earnings
  const upTo = req.query.as_of || new Date().toISOString().slice(0, 10);
  const rows = await balances(req, { upTo });
  const pick = (t) => rows.filter((r) => r.type === t && Math.abs(r.balance) > 0.005);
  const sum = (list) => Math.round(list.reduce((s, r) => s + r.balance, 0) * 100) / 100;
  const assets = pick("asset"), liabilities = pick("liability"), equity = pick("equity");
  const profit = sum(pick("income")) - sum(pick("expense"));
  return ok(res, {
    as_of: upTo, assets, liabilities, equity,
    totals: {
      assets: sum(assets), liabilities: sum(liabilities),
      equity: Math.round((sum(equity) + profit) * 100) / 100, retained_profit: Math.round(profit * 100) / 100,
    },
  });
});

router.get("/daybook", async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const journals = await models.fin_journals.findAll({
    where: { tenant_id: tid(req), date },
    order: [["id", "ASC"]], include: [{ model: models.fin_journal_lines }],
  });
  return ok(res, { date, journals, total: journals.reduce((s, j) => s + j.total, 0) });
});

/* ═══════════════ F4 · purchases & expenses + driver wallet ═══════════════ */

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const EXP_AUDIT = ["vendor_id", "vendor_name", "bill_no", "bill_date", "due_date", "category", "taxable", "gst_amount", "tds_amount", "total", "amount_paid", "status", "recurring"];
const expBalance = (e) => Math.max(0, r2((e.total || 0) - (e.tds_amount || 0) - (e.amount_paid || 0)));

/**
 * The expenses screen in one call: bills (filterable), the expense categories
 * (= expense accounts, so custom CoA rows appear automatically), the vendor
 * list for the picker, and payables aging over unpaid bill balances.
 */
router.get("/expenses", async (req, res) => {
  const where = { tenant_id: tid(req), recurring: 0 };
  if (req.query.status) where.status = req.query.status;
  if (req.query.category) where.category = req.query.category;
  if (req.query.vendor_id) where.vendor_id = req.query.vendor_id;
  const dateW = {};
  if (req.query.from) dateW[Op.gte] = req.query.from;
  if (req.query.to) dateW[Op.lte] = req.query.to;
  if (Object.getOwnPropertySymbols(dateW).length) where.bill_date = dateW;

  const expenses = await models.fin_expenses.findAll({ where, order: [["bill_date", "DESC"], ["id", "DESC"]], limit: 300 });
  const templates = await models.fin_expenses.findAll({ where: { tenant_id: tid(req), recurring: 1, status: { [Op.ne]: "cancelled" } } });
  await ledger.ensureCoA(tid(req));
  const categories = await models.fin_accounts.findAll({
    where: { tenant_id: tid(req), type: "expense", status: 1 }, order: [["code", "ASC"]], raw: true,
  });
  const vendors = await models.vendors.findAll({
    where: { tenant_id: tid(req) }, attributes: ["id", "name", "vendor_type", "gstin", "pan"], order: [["name", "ASC"]], raw: true,
  });

  // payables aging over open bills (TDS never gets paid to the vendor)
  const open = (await models.fin_expenses.findAll({ where: { tenant_id: tid(req), recurring: 0, status: { [Op.notIn]: ["paid", "cancelled"] } } }))
    .filter((e) => expBalance(e) > 0);
  const today = new Date();
  const aging = { current: 0, d30: 0, d60: 0, d90p: 0, total: 0 };
  for (const e of open) {
    const due = new Date(e.due_date || e.bill_date);
    const od = Math.floor((today - due) / 86400_000);
    const bal = expBalance(e);
    aging[od <= 0 ? "current" : od <= 30 ? "d30" : od <= 60 ? "d60" : "d90p"] += bal;
    aging.total += bal;
  }
  Object.keys(aging).forEach((k) => { aging[k] = r2(aging[k]); });

  // KPIs the accounts desk actually watches
  const monthStart = new Date().toISOString().slice(0, 8) + "01";
  const monthBills = await models.fin_expenses.findAll({
    where: { tenant_id: tid(req), recurring: 0, status: { [Op.ne]: "cancelled" }, bill_date: { [Op.gte]: monthStart } }, raw: true,
  });
  const kpis = {
    unpaid_total: aging.total,
    month_spend: r2(monthBills.reduce((s, e) => s + (e.taxable || 0) + (e.itc_eligible ? 0 : e.gst_amount || 0), 0)),
    itc_month: r2(monthBills.filter((e) => e.itc_eligible).reduce((s, e) => s + (e.gst_amount || 0), 0)),
    tds_deducted: r2((await models.fin_expenses.findAll({ where: { tenant_id: tid(req), recurring: 0, status: { [Op.ne]: "cancelled" } }, raw: true }))
      .reduce((s, e) => s + (e.tds_amount || 0), 0)),
  };
  return ok(res, { expenses, templates, categories, vendors, aging, kpis });
});

/** Record a bill (or a recurring template with recurring=1 + recur_day). */
router.post("/expenses", async (req, res) => {
  const b = req.body || {};
  const taxable = r2(b.taxable), gst = r2(b.gst_amount), tds = r2(b.tds_amount);
  if (taxable <= 0) return fail(res, 400, "taxable amount is required");
  if (gst < 0 || tds < 0) return fail(res, 400, "GST and TDS cannot be negative");
  if (tds > taxable + gst) return fail(res, 400, "TDS cannot be more than the bill");
  if (!b.category) return fail(res, 400, "category (expense account) is required");
  await ledger.ensureCoA(tid(req));
  const acct = await models.fin_accounts.findOne({ where: { tenant_id: tid(req), code: String(b.category), type: "expense" } });
  if (!acct) return fail(res, 400, `${b.category} is not an expense account`);
  let vendor = null;
  if (b.vendor_id) vendor = await models.vendors.findOne({ where: { tenant_id: tid(req), id: b.vendor_id } });
  const recurring = b.recurring ? 1 : 0;
  const exp = await models.fin_expenses.create({
    tenant_id: tid(req), vendor_id: vendor?.id || null,
    vendor_name: vendor?.name || b.vendor_name || null,
    bill_no: b.bill_no || null,
    bill_date: b.bill_date || new Date().toISOString().slice(0, 10),
    due_date: b.due_date || null,
    category: String(b.category), description: b.description || null,
    vehicle_id: b.vehicle_id || null, driver_id: b.driver_id || null,
    taxable, gst_amount: gst, itc_eligible: b.itc_eligible ? 1 : 0, tds_amount: tds,
    total: r2(taxable + gst),
    recurring, recur_day: recurring ? Math.min(28, Math.max(1, parseInt(b.recur_day, 10) || 1)) : null,
    recur_until: recurring ? (b.recur_until || null) : null,
    notes: b.notes || null, created_by: req.admin?.name || req.admin?.email,
  });
  if (!recurring) {
    ledger.postExpense(tid(req), exp, req.admin?.name).catch((e) => console.warn("[ledger] expense failed:", e.message));
  }
  await audit.log(req, { action: "fin.expense_created", entity_type: "fin_expense", entity_id: exp.id, after: audit.snap(exp, EXP_AUDIT) });
  return ok(res, { expense: exp });
});

/** Pre-payment corrections; a paid bill is history, not an editor. */
router.patch("/expenses/:id", async (req, res) => {
  const exp = await models.fin_expenses.findOne({ where: { tenant_id: tid(req), id: req.params.id } });
  if (!exp) return fail(res, 404, "Bill not found");
  if ((exp.amount_paid || 0) > 0) return fail(res, 400, "Money has moved on this bill: cancel and re-enter instead of editing");
  const b = req.body || {};
  const patch = {};
  ["bill_no", "bill_date", "due_date", "description", "notes", "vendor_name", "recur_day", "recur_until"].forEach((k) => {
    if (b[k] !== undefined) patch[k] = b[k] || null;
  });
  for (const k of ["taxable", "gst_amount", "tds_amount"]) if (b[k] !== undefined) patch[k] = r2(b[k]);
  if (b.itc_eligible !== undefined) patch.itc_eligible = b.itc_eligible ? 1 : 0;
  if (b.category) {
    const acct = await models.fin_accounts.findOne({ where: { tenant_id: tid(req), code: String(b.category), type: "expense" } });
    if (!acct) return fail(res, 400, `${b.category} is not an expense account`);
    patch.category = String(b.category);
  }
  const taxable = patch.taxable ?? exp.taxable, gst = patch.gst_amount ?? exp.gst_amount;
  if (taxable <= 0) return fail(res, 400, "taxable amount must be more than 0");
  if (gst < 0 || (patch.tds_amount ?? 0) < 0) return fail(res, 400, "GST and TDS cannot be negative");
  patch.total = r2(taxable + gst);
  const before = audit.snap(exp, EXP_AUDIT);
  await exp.update({ ...patch, updated_at: new Date() });
  await audit.log(req, { action: "fin.expense_updated", entity_type: "fin_expense", entity_id: exp.id, ...audit.diff(before, audit.snap(exp, EXP_AUDIT)) });
  // the numbers changed → the journal must follow (templates never posted)
  if (!exp.recurring) {
    await ledger.unpost(tid(req), "expense", exp.id);
    ledger.postExpense(tid(req), exp, req.admin?.name).catch((e) => console.warn("[ledger] expense repost failed:", e.message));
  }
  return ok(res, { expense: exp });
});

router.post("/expenses/:id/cancel", async (req, res) => {
  if (!(await isMaster(req))) return fail(res, 403, "Only the master admin cancels bills");
  const exp = await models.fin_expenses.findOne({ where: { tenant_id: tid(req), id: req.params.id } });
  if (!exp) return fail(res, 404, "Bill not found");
  if ((exp.amount_paid || 0) > 0) return fail(res, 400, "Money has moved on this bill: reverse the payment first");
  if (exp.status === "cancelled") return fail(res, 400, "This bill is already cancelled");
  const before = audit.snap(exp, EXP_AUDIT);
  await exp.update({ status: "cancelled", updated_at: new Date() });
  await ledger.unpost(tid(req), "expense", exp.id);
  await audit.log(req, { action: "fin.expense_cancelled", entity_type: "fin_expense", entity_id: exp.id, before, after: { status: "cancelled" } });
  return ok(res, { expense: exp });
});

/** Pay a vendor bill (net of the TDS already deducted at entry). */
router.post("/expenses/:id/pay", async (req, res) => {
  const exp = await models.fin_expenses.findOne({ where: { tenant_id: tid(req), id: req.params.id } });
  if (!exp) return fail(res, 404, "Bill not found");
  if (exp.recurring) return fail(res, 400, "This is a recurring template: pay the generated bill, not the template");
  if (exp.status === "cancelled") return fail(res, 400, "This bill is cancelled");
  const amount = r2(req.body?.amount);
  if (amount <= 0) return fail(res, 400, "amount is required");
  if (!req.body?.reference && !/cash/i.test(String(req.body?.mode || ""))) return fail(res, 400, "UTR / reference is required");
  const paidAt = req.body.paid_at ? String(req.body.paid_at).slice(0, 10) : new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidAt)) return fail(res, 400, "paid_at must be a date (YYYY-MM-DD)");
  const before = audit.snap(exp, EXP_AUDIT);
  // QA-2026-11 rule 7: the balance is checked on the locked row, so two clicks
  // (or two tabs) cannot both pay the same bill in full
  let pay;
  try {
    pay = await sequelize.transaction(async (t) => {
      const row = await models.fin_expenses.findOne({ where: { tenant_id: tid(req), id: exp.id }, transaction: t, lock: t.LOCK.UPDATE });
      const balance = expBalance(row);
      if (amount > balance + 0.01) {
        const e = new Error(`Only ₹${balance.toLocaleString("en-IN")} is payable on this bill (TDS is deposited to the government, not paid to the vendor)`);
        e.status = 400; throw e;
      }
      const p = await models.fin_expense_payments.create({
        tenant_id: tid(req), expense_id: row.id, amount,
        mode: req.body.mode || null, reference: req.body.reference || null,
        paid_at: paidAt, recorded_by: req.admin?.name || req.admin?.email,
      }, { transaction: t });
      const paid = r2((row.amount_paid || 0) + amount);
      await row.update({
        amount_paid: paid,
        status: paid >= r2((row.total || 0) - (row.tds_amount || 0)) - 0.01 ? "paid" : "partially_paid",
        updated_at: new Date(),
      }, { transaction: t });
      await audit.log(req, { action: "fin.expense_paid", entity_type: "fin_expense", entity_id: row.id, before, after: { ...audit.snap(row, EXP_AUDIT), payment: audit.snap(p, ["id", "amount", "mode", "reference", "paid_at"]) }, transaction: t });
      return p;
    });
  } catch (e) {
    if (e.status) return fail(res, e.status, e.message);
    throw e;
  }
  await exp.reload();
  ledger.postExpensePayment(tid(req), exp, pay, req.admin?.name).catch((e) => console.warn("[ledger] expense pay failed:", e.message));
  return ok(res, { payment: pay, expense: exp });
});

/**
 * Materialise recurring templates: each template whose recur_day has passed
 * this month (and that hasn't generated this month's instance yet) becomes a
 * real bill. Idempotent: run it as often as you like.
 */
router.post("/expenses/generate-recurring", async (req, res) => {
  const templates = await models.fin_expenses.findAll({
    where: { tenant_id: tid(req), recurring: 1, status: { [Op.ne]: "cancelled" } },
  });
  const today = new Date();
  const ym = today.toISOString().slice(0, 7);
  const made = [];
  for (const t of templates) {
    if (t.recur_until && t.recur_until < today.toISOString().slice(0, 10)) continue;
    if (today.getDate() < (t.recur_day || 1)) continue;
    const billDate = `${ym}-${String(t.recur_day || 1).padStart(2, "0")}`;
    const dupe = await models.fin_expenses.findOne({
      where: { tenant_id: tid(req), parent_expense_id: t.id, bill_date: billDate },
    });
    if (dupe) continue;
    const inst = await models.fin_expenses.create({
      tenant_id: tid(req), vendor_id: t.vendor_id, vendor_name: t.vendor_name,
      bill_no: null, bill_date: billDate, due_date: null,
      category: t.category, description: t.description, vehicle_id: t.vehicle_id, driver_id: t.driver_id,
      taxable: t.taxable, gst_amount: t.gst_amount, itc_eligible: t.itc_eligible, tds_amount: t.tds_amount,
      total: t.total, parent_expense_id: t.id,
      notes: `Recurring · from template #${t.id}`, created_by: req.admin?.name || "recurring",
    });
    ledger.postExpense(tid(req), inst, req.admin?.name).catch((e) => console.warn("[ledger] recurring expense failed:", e.message));
    made.push(inst.id);
  }
  if (made.length) await audit.log(req, { action: "fin.expense_recurring_generated", entity_type: "fin_expense", entity_id: null, after: { ids: made } });
  return ok(res, { generated: made.length, ids: made });
});

/* ---- driver wallet ---- */

router.get("/driver-wallet", async (req, res) => {
  const txns = await models.driver_wallet_txns.findAll({
    where: { tenant_id: tid(req), ...(req.query.driver_id ? { driver_id: req.query.driver_id } : {}) },
    include: [{ model: models.drivers, attributes: ["name", "phone_number"] }],
    order: [["id", "DESC"]], limit: 400,
  });
  const balances = {};
  for (const t of await models.driver_wallet_txns.findAll({ where: { tenant_id: tid(req) } })) {
    const b = (balances[t.driver_id] = balances[t.driver_id] || { driver_id: t.driver_id, advances: 0, penalties: 0, recovered: 0 });
    if (t.kind === "advance") b.advances += t.amount;
    else if (t.kind === "penalty") b.penalties += t.amount;
    else b.recovered += t.amount;
  }
  const drivers = await models.drivers.findAll({ where: { tenant_id: tid(req) }, attributes: ["id", "name", "phone_number"], raw: true });
  const byId = Object.fromEntries(drivers.map((d) => [d.id, d]));
  const rows = Object.values(balances).map((b) => ({
    ...b, name: byId[b.driver_id]?.name || `#${b.driver_id}`, phone: byId[b.driver_id]?.phone_number,
    balance: r2(b.advances + b.penalties - b.recovered), // what the driver owes us
  })).sort((a, b2) => b2.balance - a.balance);
  return ok(res, { rows, txns, drivers });
});

router.post("/driver-wallet", async (req, res) => {
  const b = req.body || {};
  if (!["advance", "penalty", "recover"].includes(b.kind)) return fail(res, 400, "kind must be advance, penalty or recover");
  const driver = await models.drivers.findOne({ where: { tenant_id: tid(req), id: b.driver_id } });
  if (!driver) return fail(res, 404, "Driver not found");
  const amount = r2(b.amount);
  if (amount <= 0) return fail(res, 400, "amount is required");
  const at = b.at ? String(b.at).slice(0, 10) : new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(at)) return fail(res, 400, "at must be a date (YYYY-MM-DD)");
  // QA-2026-11 rule 7: lock the driver row so two recoveries cannot both pass the "owes" check
  let txn;
  try {
    txn = await sequelize.transaction(async (t) => {
      await models.drivers.findOne({ where: { tenant_id: tid(req), id: driver.id }, transaction: t, lock: t.LOCK.UPDATE });
      let owedBefore = null;
      const txs = await models.driver_wallet_txns.findAll({ where: { tenant_id: tid(req), driver_id: driver.id }, transaction: t });
      owedBefore = r2(txs.reduce((s, x) => s + (x.kind === "recover" ? -x.amount : x.amount), 0));
      if (b.kind === "recover" && amount > owedBefore + 0.01) {
        const e = new Error(`${driver.name} owes ₹${owedBefore.toLocaleString("en-IN")}: cannot recover more than that`); e.status = 400; throw e;
      }
      const row = await models.driver_wallet_txns.create({
        tenant_id: tid(req), driver_id: driver.id, kind: b.kind, amount,
        mode: b.mode || null, reference: b.reference || null, note: b.note || null,
        at, recorded_by: req.admin?.name || req.admin?.email,
      }, { transaction: t });
      const owedAfter = r2(owedBefore + (b.kind === "recover" ? -amount : amount));
      await audit.log(req, { action: `fin.wallet_${b.kind}`, entity_type: "driver_wallet", entity_id: driver.id, before: { owes: owedBefore }, after: { owes: owedAfter, txn_id: row.id, amount, reference: row.reference }, transaction: t });
      return row;
    });
  } catch (e) {
    if (e.status) return fail(res, e.status, e.message);
    throw e;
  }
  ledger.postWalletTxn(tid(req), txn, req.admin?.name).catch((e) => console.warn("[ledger] wallet failed:", e.message));
  return ok(res, { txn });
});

/* ═══════════════ F5 · banking & reconciliation ═══════════════ */

/**
 * Tolerant statement parser. Banks disagree about everything except that a
 * statement has a date, a story, and money moving one of two ways: so the
 * header row is sniffed by name and everything else follows from it.
 */
function parseStatementCsv(text) {
  const lines = String(text || "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], error: "No data rows found" };
  const split = (l) => {
    const out = []; let cur = "", q = false;
    for (const ch of l) {
      if (ch === '"') q = !q;
      else if (ch === "," && !q) { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  // find the header line (ICICI exports carry preamble rows above it)
  let hi = -1, header = [];
  for (let i = 0; i < Math.min(lines.length, 20); i++) {
    const cols = split(lines[i]).map((c) => c.toLowerCase());
    if (cols.some((c) => /date/.test(c)) && cols.some((c) => /narrat|descrip|particular|remark/.test(c) || /withdraw|debit|deposit|credit|amount/.test(c))) {
      hi = i; header = cols; break;
    }
  }
  if (hi < 0) return { rows: [], error: "Could not find a header row (need date + narration/amount columns)" };
  const idx = (re) => header.findIndex((c) => re.test(c));
  const iDate = (() => { const v = idx(/value date/); return v >= 0 ? v : idx(/date/); })();
  const iNarr = idx(/narrat|descrip|particular|remark/);
  const iRef = idx(/cheque|ref|txn id|transaction id/);
  const iDr = idx(/withdraw|debit|\bdr\b/);
  const iCr = idx(/deposit|credit|\bcr\b/);
  const iAmt = idx(/^amount|transaction amount/);
  const iType = idx(/type|cr\/dr|dr\/cr/);
  const iBal = idx(/balance/);
  const num = (v) => { const n = parseFloat(String(v || "").replace(/[₹,\s]/g, "")); return Number.isFinite(n) ? n : 0; };
  const dateOf = (v) => {
    const s = String(v || "").trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})/); // Indian banks: DD/MM/YYYY
    if (m) {
      const y = m[3].length === 2 ? `20${m[3]}` : m[3];
      return `${y}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
    }
    const d = new Date(s);
    return isNaN(d) ? null : d.toISOString().slice(0, 10);
  };
  const rows = [];
  for (const line of lines.slice(hi + 1)) {
    const c = split(line);
    const date = dateOf(c[iDate]);
    if (!date) continue;
    let amount = 0, crdr = null;
    if (iDr >= 0 || iCr >= 0) {
      const dr = iDr >= 0 ? num(c[iDr]) : 0, cr = iCr >= 0 ? num(c[iCr]) : 0;
      if (dr > 0) { amount = dr; crdr = "DR"; }
      else if (cr > 0) { amount = cr; crdr = "CR"; }
    } else if (iAmt >= 0) {
      amount = Math.abs(num(c[iAmt]));
      crdr = iType >= 0 && /cr/i.test(String(c[iType])) ? "CR" : num(c[iAmt]) < 0 ? "DR" : /dr/i.test(String(c[iType] || "")) ? "DR" : "CR";
    }
    if (!amount || !crdr) continue;
    rows.push({
      value_date: date, narration: (c[iNarr] || "").slice(0, 400),
      txn_ref: (iRef >= 0 && c[iRef]) ? String(c[iRef]).slice(0, 24) : null,
      crdr, amount, balance: iBal >= 0 ? num(c[iBal]) : null,
    });
  }
  return { rows };
}

/**
 * Does the narration carry this reference? Compared with everything that
 * isn't a letter or digit stripped from BOTH sides: banks hyphenate,
 * truncate and space UTRs differently on every export.
 */
const refInNarration = (narration, ref) => {
  const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const r = norm(ref);
  return r.length >= 6 && norm(narration).includes(r);
};

/**
 * Everything money could have matched to, in one shape:
 * {type, id, date, amount, dir, ref, label}. `claimed` marks records some
 * other bank line already took: one receipt never explains two bank lines.
 */
async function reconCandidates(tenantId) {
  const claimed = new Set((await models.bank_txns.findAll({
    where: { tenant_id: tenantId, recon_type: { [Op.notIn]: ["ignored", "manual", "gov"] }, recon_id: { [Op.ne]: null } },
    attributes: ["recon_type", "recon_id"], raw: true,
  })).map((r) => `${r.recon_type}:${r.recon_id}`));
  const out = [];
  for (const r of await models.corporate_receipts.findAll({ where: { tenant_id: tenantId }, raw: true })) {
    if ((r.amount || 0) > 0) out.push({
      type: "receipt", id: r.id, date: r.received_at, amount: r.amount, dir: "CR",
      ref: r.reference || "", label: `Client receipt · ${r.mode || ""} ${r.reference || ""}`,
    });
  }
  for (const p of await models.corporate_trip_payments.findAll({ where: { tenant_id: tenantId }, raw: true })) {
    out.push(p.direction === "in"
      ? { type: "trip_in", id: p.id, date: String(p.paid_at || "").slice(0, 10), amount: p.amount, dir: "CR", ref: p.reference || "", label: `Trip receipt · ${p.reference || ""}` }
      : { type: "payout", id: p.id, date: String(p.paid_at || "").slice(0, 10), amount: p.amount, dir: "DR", ref: p.reference || "", label: `Driver payout · ${p.reference || ""}` });
  }
  for (const p of await models.fin_expense_payments.findAll({ where: { tenant_id: tenantId }, raw: true })) {
    out.push({ type: "expense_pay", id: p.id, date: p.paid_at, amount: p.amount, dir: "DR", ref: p.reference || "", label: `Vendor payment · ${p.reference || ""}` });
  }
  for (const w of await models.driver_wallet_txns.findAll({ where: { tenant_id: tenantId, kind: "advance" }, raw: true })) {
    out.push({ type: "wallet", id: w.id, date: w.at, amount: w.amount, dir: "DR", ref: w.reference || "", label: `Driver advance · ${w.note || ""}` });
  }
  return out.filter((c) => (Number(c.amount) || 0) > 0 && !claimed.has(`${c.type}:${c.id}`));
}

const daysBetween = (a, b) => Math.abs((new Date(a) - new Date(b)) / 86400_000);

function scoreCandidates(txn, candidates) {
  const amt = Number(txn.amount);
  return candidates
    .filter((c) => c.dir === txn.crdr && Math.abs(Number(c.amount) - amt) < 0.01)
    .map((c) => {
      const dd = c.date && txn.value_date ? daysBetween(c.date, txn.value_date) : 99;
      return { ...c, ref_match: refInNarration(txn.narration, c.ref), day_gap: Math.round(dd) };
    })
    .filter((c) => c.ref_match || c.day_gap <= 7)
    .sort((a, b) => (b.ref_match - a.ref_match) || (a.day_gap - b.day_gap));
}

/** The banking screen: transactions, the tie-out, and the exceptions count. */
router.get("/bank", async (req, res) => {
  const where = { tenant_id: tid(req) };
  if (req.query.status === "unmatched") where.recon_type = null;
  if (req.query.status === "matched") where.recon_type = { [Op.ne]: null };
  if (req.query.from) where.value_date = { ...(where.value_date || {}), [Op.gte]: req.query.from };
  if (req.query.to) where.value_date = { ...(where.value_date || {}), [Op.lte]: req.query.to };
  const txns = await models.bank_txns.findAll({ where, order: [["value_date", "DESC"], ["id", "DESC"]], limit: 400 });
  const all = await models.bank_txns.findAll({ where: { tenant_id: tid(req) }, raw: true });
  const sum = (list) => Math.round(list.reduce((s, t) => s + (t.crdr === "CR" ? 1 : -1) * Number(t.amount), 0) * 100) / 100;
  const unmatched = all.filter((t) => !t.recon_type && !t.contract_id);
  // the honest number: what the ledger thinks the bank holds vs the statement
  const bankLines = await models.fin_journal_lines.findAll({
    attributes: [[sequelize.fn("SUM", sequelize.col("debit")), "dr"], [sequelize.fn("SUM", sequelize.col("credit")), "cr"]],
    where: { tenant_id: tid(req), account_code: "1100" }, raw: true,
  });
  const ledgerBank = Math.round(((Number(bankLines[0]?.dr) || 0) - (Number(bankLines[0]?.cr) || 0)) * 100) / 100;
  const latest = all.filter((t) => t.balance != null).sort((a, b) => String(b.value_date).localeCompare(String(a.value_date)))[0];
  return ok(res, {
    txns,
    summary: {
      total: all.length,
      matched: all.filter((t) => t.recon_type || t.contract_id).length,
      unmatched: unmatched.length,
      unmatched_cr: sum(unmatched.filter((t) => t.crdr === "CR")),
      unmatched_dr: Math.abs(sum(unmatched.filter((t) => t.crdr === "DR"))),
      statement_net: sum(all),
      statement_balance: latest ? Number(latest.balance) : null,
      ledger_bank: ledgerBank,
    },
  });
});

/** Import a statement CSV (pasted or uploaded as text). Dedup is absolute. */
router.post("/bank/import", async (req, res) => {
  // The statement belongs to the caller's own bank account: the one named in
  // the request, else the account on the company's own record. It used to
  // default to Pulpit's ICICI account for every company.
  let accountNo = String(req.body?.account_no || "").trim();
  if (!accountNo) {
    const own = await models.tenants.findByPk(tid(req), { attributes: ["bank_account_no"] });
    accountNo = String(own?.bank_account_no || "").trim();
  }
  // Pulpit's import has always defaulted to this account; it stays its fallback
  // (and only its) if its company record ever loses the number.
  if (!accountNo && isWebsiteTenant(tid(req))) accountNo = "016505006005";
  if (!accountNo) {
    return fail(res, 400, "Which bank account is this statement for? Add your company's bank account number in the company details, or send account_no with the statement.");
  }
  const account = accountNo.slice(0, 24);
  const parsed = req.body?.rows?.length ? { rows: req.body.rows } : parseStatementCsv(req.body?.csv);
  if (parsed.error) return fail(res, 400, parsed.error);
  if (!parsed.rows.length) return fail(res, 400, "No transactions found in that file");
  let added = 0, dupes = 0;
  for (const r of parsed.rows) {
    const ref = r.txn_ref || null;
    const dupe = await models.bank_txns.findOne({
      where: ref
        ? { tenant_id: tid(req), account_no: account, txn_ref: ref, amount: r.amount }
        : { tenant_id: tid(req), account_no: account, value_date: r.value_date, amount: r.amount, crdr: r.crdr, narration: r.narration },
    });
    if (dupe) { dupes++; continue; }
    const utr = (String(r.narration || "").match(/\b[A-Z]{4,6}\d{6,}\b|\bUTR\S*?(\w{12,22})\b/i) || [])[0] || null;
    await models.bank_txns.create({
      tenant_id: tid(req), account_no: account,
      txn_ref: ref || `IMP-${Date.now().toString(36)}-${added}`,
      value_date: r.value_date, narration: r.narration || null,
      crdr: r.crdr, amount: r.amount, balance: r.balance,
      utr, source_file: (req.body?.source || "manual import").slice(0, 160),
    });
    added++;
  }
  if (added) await audit.log(req, { action: "fin.bank_import", entity_type: "bank_txn", entity_id: null, after: { account: account, added, dupes, source: req.body?.source || "manual import" } });
  return ok(res, { added, dupes });
});

/**
 * Auto-match: a UTR/reference found in the narration wins outright; otherwise
 * a UNIQUE same-amount record within 7 days. Two plausible candidates match
 * nothing: ambiguity goes to the exceptions queue, not into the books.
 */
router.post("/bank/auto-match", async (req, res) => {
  const candidates = await reconCandidates(tid(req));
  const txns = await models.bank_txns.findAll({
    where: { tenant_id: tid(req), recon_type: null, contract_id: null },
    order: [["value_date", "ASC"]],
  });
  let matched = 0, ambiguous = 0;
  const taken = new Set();
  for (const txn of txns) {
    const scored = scoreCandidates(txn, candidates.filter((c) => !taken.has(`${c.type}:${c.id}`)));
    const refHits = scored.filter((c) => c.ref_match);
    const pick = refHits.length === 1 ? refHits[0] : (scored.length === 1 ? scored[0] : null);
    if (!pick) { if (scored.length > 1) ambiguous++; continue; }
    await txn.update({
      recon_type: pick.type, recon_id: pick.id,
      recon_note: `auto · ${pick.ref_match ? "reference" : "amount+date"} · ${pick.label}`.slice(0, 160),
      recon_by: "auto-match", recon_at: new Date(),
    });
    taken.add(`${pick.type}:${pick.id}`);
    matched++;
    await audit.log(req, { action: "fin.bank_auto_matched", entity_type: "bank_txn", entity_id: txn.id, before: { recon_type: null }, after: { recon_type: pick.type, recon_id: pick.id, how: pick.ref_match ? "reference" : "amount+date" } });
  }
  return ok(res, { matched, ambiguous, still_unmatched: txns.length - matched });
});

/** The exceptions queue helper: who COULD this line be? */
router.get("/bank/:id/candidates", async (req, res) => {
  const txn = await models.bank_txns.findOne({ where: { tenant_id: tid(req), id: req.params.id } });
  if (!txn) return fail(res, 404, "Transaction not found");
  const scored = scoreCandidates(txn, await reconCandidates(tid(req))).slice(0, 12);
  return ok(res, { txn, candidates: scored });
});

/** Manual match / ignore / undo. */
router.patch("/bank/:id", async (req, res) => {
  const txn = await models.bank_txns.findOne({ where: { tenant_id: tid(req), id: req.params.id } });
  if (!txn) return fail(res, 404, "Transaction not found");
  const b = req.body || {};
  const RA = ["recon_type", "recon_id", "recon_note"];
  const before = audit.snap(txn, RA);
  if (b.unmatch) {
    await txn.update({ recon_type: null, recon_id: null, recon_note: null, recon_by: null, recon_at: null });
    await audit.log(req, { action: "fin.bank_unmatched", entity_type: "bank_txn", entity_id: txn.id, before, after: audit.snap(txn, RA) });
    return ok(res, { txn });
  }
  if (b.ignore) {
    await txn.update({ recon_type: "ignored", recon_id: null, recon_note: (b.note || "not ours / bank charge").slice(0, 160), recon_by: req.admin?.name, recon_at: new Date() });
    await audit.log(req, { action: "fin.bank_ignored", entity_type: "bank_txn", entity_id: txn.id, before, after: audit.snap(txn, RA) });
    return ok(res, { txn });
  }
  if (!["receipt", "trip_in", "expense_pay", "payout", "wallet", "manual"].includes(b.type)) {
    return fail(res, 400, "type must be one of receipt, trip_in, expense_pay, payout, wallet, manual");
  }
  // QA-2026-11 P1-14: the record must exist in this company for its type, and
  // one record explains one bank line: a second link needs force:true
  const TARGET = {
    receipt: ["corporate_receipts", {}], trip_in: ["corporate_trip_payments", { direction: "in" }],
    payout: ["corporate_trip_payments", { direction: { [Op.ne]: "in" } }], expense_pay: ["fin_expense_payments", {}],
    wallet: ["driver_wallet_txns", {}],
  };
  const targetId = b.id == null || b.id === "" ? null : Number(b.id);
  if (b.type !== "manual") {
    if (!Number.isInteger(targetId) || targetId <= 0) return fail(res, 400, `Choose the ${b.type.replace("_", " ")} this bank line matches (id)`);
  }
  try {
    await sequelize.transaction(async (t) => {
      // re-read the bank line under a lock: two people matching it at once must not both win
      const line = await models.bank_txns.findOne({ where: { tenant_id: tid(req), id: txn.id }, transaction: t, lock: t.LOCK.UPDATE });
      if (b.type !== "manual") {
        const [model, extra] = TARGET[b.type];
        const target = await models[model].findOne({ where: { tenant_id: tid(req), id: targetId, ...extra }, transaction: t, lock: t.LOCK.UPDATE });
        if (!target) { const e = new Error(`No ${b.type.replace("_", " ")} #${targetId} exists in this company`); e.status = 404; throw e; }
        const dir = b.type === "receipt" || b.type === "trip_in" ? "CR" : "DR";
        if (line.crdr !== dir && !b.force) {
          const e = new Error(`This bank line is a ${line.crdr === "CR" ? "credit (money in)" : "debit (money out)"}; a ${b.type.replace("_", " ")} is money ${dir === "CR" ? "in" : "out"}. Send force:true to link it anyway.`); e.status = 400; throw e;
        }
        const other = await models.bank_txns.findOne({
          where: { tenant_id: tid(req), recon_type: b.type, recon_id: targetId, id: { [Op.ne]: line.id } }, transaction: t, attributes: ["id", "value_date", "amount"],
        });
        if (other && !b.force) {
          const e = new Error(`That ${b.type.replace("_", " ")} is already matched to bank line #${other.id} (${other.value_date}, ₹${Number(other.amount).toLocaleString("en-IN")}). Unmatch it there first, or send force:true if one record really explains both lines.`);
          e.status = 409; throw e;
        }
      }
      await line.update({
        recon_type: b.type, recon_id: b.type === "manual" ? (targetId || null) : targetId,
        recon_note: (b.note || (b.force ? "matched by hand (forced)" : "matched by hand")).slice(0, 160),
        recon_by: req.admin?.name || req.admin?.email, recon_at: new Date(),
      }, { transaction: t });
      await audit.log(req, { action: b.force ? "fin.bank_matched_forced" : "fin.bank_matched", entity_type: "bank_txn", entity_id: line.id, before, after: audit.snap(line, RA), transaction: t });
    });
  } catch (e) {
    if (e.status) return fail(res, e.status, e.message);
    throw e;
  }
  await txn.reload();
  return ok(res, { txn });
});

/* ═══════════════ F6 · GST returns: workings straight from the documents ═══════════════ */

const monthBounds = (period) => {
  if (!/^\d{4}-\d{2}$/.test(String(period || ""))) return null;
  const [y, m] = period.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, "0")}` };
};

/** GST split for a per-trip bill, decided the same way billing decided it. */
function tripGst(trip, client, tenant) {
  const taxable = r2(trip.final_client_billing ?? trip.client_billing);
  const pct = Number(trip.gst_pct) || 0;
  const gst = Math.round(taxable * pct) / 100 ? Math.round(taxable * (pct / 100)) : 0;
  const rcm = !!client?.rcm && pct === 0 ? 1 : 0; // RCM bills were billed at pct 0 by design
  const norm = (s) => String(s || "").trim().toLowerCase();
  const intra = !client?.home_state || !tenant?.state || norm(client.home_state) === norm(tenant.state);
  return {
    taxable, pct, rcm,
    cgst: !rcm && intra ? r2(gst / 2) : 0, sgst: !rcm && intra ? r2(gst / 2) : 0,
    igst: !rcm && !intra ? gst : 0, tax: rcm ? 0 : gst,
  };
}

/**
 * Every outward document of the period, one shape:
 * consolidated invoices + per-trip bills (not absorbed) + credit/debit notes.
 */
async function outwardDocs(req, period) {
  const b = monthBounds(period);
  if (!b) return null;
  const tenant = await models.tenants.findByPk(tid(req));
  const docs = [];
  const invs = (await models.corporate_invoices.findAll({
    where: {
      tenant_id: tid(req), invoice_date: { [Op.between]: [b.from, b.to] },
      status: { [Op.notIn]: ["cancelled", "draft", "proforma"] }, doc_type: { [Op.ne]: "proforma" },
    },
    include: [{ model: models.customers, attributes: ["name", "gstin", "home_state", "rcm"] }],
  }));
  for (const i of invs) {
    docs.push({
      kind: i.doc_type, no: i.invoice_no, date: i.invoice_date,
      client: i.customer?.name, buyer_gstin: i.buyer_gstin || i.customer?.gstin || null,
      pos: i.place_of_supply || i.customer?.home_state || tenant?.state,
      sac: i.sac || "9964", rcm: i.rcm ? 1 : 0, locked: !!i.locked, id: i.id,
      taxable: r2(i.subtotal), cgst: r2(i.cgst), sgst: r2(i.sgst), igst: r2(i.igst),
      tax: r2(i.gst), total: r2(i.total), rate: i.rcm ? 5 : (i.subtotal > 0 ? r2((i.gst / i.subtotal) * 100) : 0),
      reason: i.reason || null, parent_invoice_id: i.parent_invoice_id || null,
    });
  }
  const trips = await models.corporate_trips.findAll({
    where: {
      tenant_id: tid(req), archived_at: null, bill_no: { [Op.ne]: null }, invoice_id: null,
      billed_at: { [Op.between]: [b.from + " 00:00:00", b.to + " 23:59:59"] },
    },
    include: [{ model: models.customers, attributes: ["name", "gstin", "home_state", "rcm"] }],
  });
  for (const t of trips) {
    const g = tripGst(t, t.customer, tenant);
    if (g.taxable <= 0) continue;
    docs.push({
      kind: "tax_invoice", no: t.bill_no, date: String(t.billed_at).slice(0, 10),
      client: t.customer?.name, buyer_gstin: t.customer?.gstin || null,
      pos: t.customer?.home_state || t.state || tenant?.state,
      sac: tenant?.hsn_sac || "9964", rcm: g.rcm, locked: false, trip_id: t.id,
      taxable: g.taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst,
      tax: g.tax, total: r2(g.taxable + g.tax), rate: g.rcm ? 5 : g.pct,
      reason: null, parent_invoice_id: null,
    });
  }
  return { docs: docs.sort((a, b2) => String(a.date).localeCompare(String(b2.date)) || String(a.no).localeCompare(String(b2.no))), tenant };
}

/** GSTR-1 working: B2B, B2CS, CDNR, HSN/SAC summary, document series. */
router.get("/gst/gstr1", async (req, res) => {
  const out = await outwardDocs(req, req.query.period);
  if (!out) return fail(res, 400, "period=YYYY-MM is required");
  const { docs, tenant } = out;
  const isNote = (d) => ["credit_note", "debit_note"].includes(d.kind);
  const b2b = docs.filter((d) => !isNote(d) && d.buyer_gstin);
  const b2cDocs = docs.filter((d) => !isNote(d) && !d.buyer_gstin);
  const cdnr = docs.filter(isNote);
  // B2CS aggregates by place of supply + rate: the portal's own shape
  const b2cs = Object.values(b2cDocs.reduce((acc, d) => {
    const k = `${d.pos}|${d.rate}`;
    const r = (acc[k] = acc[k] || { pos: d.pos, rate: d.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, docs: 0 });
    r.taxable = r2(r.taxable + d.taxable); r.cgst = r2(r.cgst + d.cgst);
    r.sgst = r2(r.sgst + d.sgst); r.igst = r2(r.igst + d.igst); r.docs++;
    return acc;
  }, {}));
  const hsn = Object.values(docs.reduce((acc, d) => {
    const sign = d.kind === "credit_note" ? -1 : 1;
    const r = (acc[d.sac] = acc[d.sac] || { sac: d.sac, docs: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 });
    r.docs++; r.taxable = r2(r.taxable + sign * d.taxable);
    r.cgst = r2(r.cgst + sign * d.cgst); r.sgst = r2(r.sgst + sign * d.sgst); r.igst = r2(r.igst + sign * d.igst);
    return acc;
  }, {}));
  const sum = (list, k) => r2(list.reduce((s, d) => s + (d[k] || 0), 0));
  const noteSign = (d) => (d.kind === "credit_note" ? -1 : 1);
  const totals = {
    docs: docs.length,
    taxable: r2(docs.reduce((s, d) => s + noteSign(d) * d.taxable, 0)),
    cgst: r2(docs.reduce((s, d) => s + noteSign(d) * d.cgst, 0)),
    sgst: r2(docs.reduce((s, d) => s + noteSign(d) * d.sgst, 0)),
    igst: r2(docs.reduce((s, d) => s + noteSign(d) * d.igst, 0)),
    rcm_taxable: sum(docs.filter((d) => d.rcm && !isNote(d)), "taxable"),
  };
  const series = docs.filter((d) => !isNote(d)).map((d) => d.no).sort();
  const filed = (tenant?.doc_counters || {})[`gstr1:${req.query.period}`] || null;
  return ok(res, {
    period: req.query.period, supplier_gstin: tenant?.gstin || null,
    b2b, b2cs, cdnr, hsn, totals,
    doc_series: { count: series.length, from: series[0] || null, to: series[series.length - 1] || null },
    filed_at: filed,
  });
});

/** GSTR-3B working: outward tax vs eligible ITC, month by month. */
router.get("/gst/gstr3b", async (req, res) => {
  const out = await outwardDocs(req, req.query.period);
  if (!out) return fail(res, 400, "period=YYYY-MM is required");
  const b = monthBounds(req.query.period);
  const { docs } = out;
  const isNote = (d) => ["credit_note", "debit_note"].includes(d.kind);
  const noteSign = (d) => (d.kind === "credit_note" ? -1 : 1);
  const fwd = docs.filter((d) => !d.rcm);
  const outward = {
    taxable: r2(fwd.reduce((s, d) => s + noteSign(d) * d.taxable, 0)),
    cgst: r2(fwd.reduce((s, d) => s + noteSign(d) * d.cgst, 0)),
    sgst: r2(fwd.reduce((s, d) => s + noteSign(d) * d.sgst, 0)),
    igst: r2(fwd.reduce((s, d) => s + noteSign(d) * d.igst, 0)),
  };
  const rcmOut = docs.filter((d) => d.rcm && !isNote(d));
  const exps = await models.fin_expenses.findAll({
    where: {
      tenant_id: tid(req), recurring: 0, status: { [Op.ne]: "cancelled" },
      bill_date: { [Op.between]: [b.from, b.to] },
    }, raw: true,
  });
  const itc = r2(exps.filter((e) => e.itc_eligible).reduce((s, e) => s + (e.gst_amount || 0), 0));
  const blocked = r2(exps.filter((e) => !e.itc_eligible).reduce((s, e) => s + (e.gst_amount || 0), 0));
  const outputTax = r2(outward.cgst + outward.sgst + outward.igst);
  return ok(res, {
    period: req.query.period,
    outward,
    rcm_outward: { taxable: r2(rcmOut.reduce((s, d) => s + d.taxable, 0)), docs: rcmOut.length,
      note: "Tax payable by the RECIPIENT under Notif. 13/2017: reported, not payable by us" },
    itc: { eligible: itc, blocked_in_cost: blocked, bills: exps.length },
    net_payable: Math.max(0, r2(outputTax - itc)),
    output_tax: outputTax,
  });
});

/** RCM register: every reverse-charge supply of the period. */
router.get("/gst/rcm-register", async (req, res) => {
  const out = await outwardDocs(req, req.query.period);
  if (!out) return fail(res, 400, "period=YYYY-MM is required");
  const rows = out.docs.filter((d) => d.rcm);
  return ok(res, {
    period: req.query.period, rows,
    total_taxable: r2(rows.reduce((s, d) => s + d.taxable, 0)),
    note: "Cab hire to a body corporate: GST @5% payable by the recipient (Notif. 13/2017). Their liability, our disclosure.",
  });
});

/** Portal-shaped CSV exports: section = b2b | b2cs | cdnr | hsn | rcm. */
router.get("/gst/gstr1.csv", async (req, res) => {
  const out = await outwardDocs(req, req.query.period);
  if (!out) return fail(res, 400, "period=YYYY-MM is required");
  const { docs } = out;
  const isNote = (d) => ["credit_note", "debit_note"].includes(d.kind);
  const section = req.query.section || "b2b";
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  let head = [], rows = [];
  if (section === "b2b") {
    head = ["GSTIN/UIN of Recipient", "Receiver Name", "Invoice Number", "Invoice date", "Invoice Value", "Place Of Supply", "Reverse Charge", "Invoice Type", "Rate", "Taxable Value", "Integrated Tax", "Central Tax", "State/UT Tax"];
    rows = docs.filter((d) => !isNote(d) && d.buyer_gstin).map((d) =>
      [d.buyer_gstin, d.client, d.no, d.date, d.total, d.pos, d.rcm ? "Y" : "N", "Regular", d.rate, d.taxable, d.igst, d.cgst, d.sgst]);
  } else if (section === "b2cs") {
    head = ["Type", "Place Of Supply", "Rate", "Taxable Value", "Integrated Tax", "Central Tax", "State/UT Tax"];
    const agg = {};
    docs.filter((d) => !isNote(d) && !d.buyer_gstin).forEach((d) => {
      const k = `${d.pos}|${d.rate}`;
      const r = (agg[k] = agg[k] || { pos: d.pos, rate: d.rate, taxable: 0, igst: 0, cgst: 0, sgst: 0 });
      r.taxable = r2(r.taxable + d.taxable); r.igst = r2(r.igst + d.igst); r.cgst = r2(r.cgst + d.cgst); r.sgst = r2(r.sgst + d.sgst);
    });
    rows = Object.values(agg).map((r) => ["OE", r.pos, r.rate, r.taxable, r.igst, r.cgst, r.sgst]);
  } else if (section === "cdnr") {
    head = ["GSTIN/UIN of Recipient", "Receiver Name", "Note Number", "Note date", "Note Type", "Against Invoice", "Reason", "Note Value", "Rate", "Taxable Value", "Integrated Tax", "Central Tax", "State/UT Tax"];
    const parents = {};
    for (const d of docs.filter(isNote)) {
      if (d.parent_invoice_id && !parents[d.parent_invoice_id]) {
        const p = await models.corporate_invoices.findByPk(d.parent_invoice_id);
        parents[d.parent_invoice_id] = p?.invoice_no || "";
      }
      rows.push([d.buyer_gstin, d.client, d.no, d.date, d.kind === "credit_note" ? "C" : "D",
        parents[d.parent_invoice_id] || "", d.reason, d.total, d.rate, d.taxable, d.igst, d.cgst, d.sgst]);
    }
  } else if (section === "hsn") {
    head = ["HSN/SAC", "Description", "UQC", "Total Quantity", "Taxable Value", "Integrated Tax", "Central Tax", "State/UT Tax"];
    const agg = {};
    docs.forEach((d) => {
      const sign = d.kind === "credit_note" ? -1 : 1;
      const r = (agg[d.sac] = agg[d.sac] || { sac: d.sac, q: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0 });
      r.q++; r.taxable = r2(r.taxable + sign * d.taxable);
      r.igst = r2(r.igst + sign * d.igst); r.cgst = r2(r.cgst + sign * d.cgst); r.sgst = r2(r.sgst + sign * d.sgst);
    });
    rows = Object.values(agg).map((r) => [r.sac, "Passenger transport services", "OTH", r.q, r.taxable, r.igst, r.cgst, r.sgst]);
  } else if (section === "rcm") {
    head = ["Document No", "Date", "Recipient", "Recipient GSTIN", "Place of Supply", "Taxable Value", "Tax payable by recipient @5%"];
    rows = docs.filter((d) => d.rcm).map((d) => [d.no, d.date, d.client, d.buyer_gstin, d.pos, d.taxable, r2(d.taxable * 0.05)]);
  } else return fail(res, 400, "section must be b2b, b2cs, cdnr, hsn or rcm");
  const csv = "﻿" + [head.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="GSTR1-${section}-${req.query.period}.csv"`);
  return res.send(csv);
});

/**
 * Mark the period filed: every document of the month locks (row + journal),
 * and the filing date is remembered. One-way, master only: this is the
 * "lock-after-filing" the F2 documents were built around.
 */
router.post("/gst/lock-period", async (req, res) => {
  if (!(await isMaster(req))) return fail(res, 403, "Only the master admin marks a period filed");
  const period = req.body?.period;
  const b = monthBounds(period);
  if (!b) return fail(res, 400, "period=YYYY-MM is required");
  const invs = await models.corporate_invoices.findAll({
    where: {
      tenant_id: tid(req), invoice_date: { [Op.between]: [b.from, b.to] },
      status: { [Op.notIn]: ["cancelled", "draft", "proforma"] }, doc_type: { [Op.ne]: "proforma" }, locked: 0,
    },
  });
  for (const inv of invs) {
    await inv.update({ locked: 1, locked_at: new Date(), locked_by: req.admin?.name || "gst filing" });
    await models.fin_journals.update({ locked: 1 }, {
      where: { tenant_id: tid(req), source_type: ["credit_note", "debit_note"].includes(inv.doc_type) ? inv.doc_type : "invoice", source_id: String(inv.id) },
    });
  }
  const tenant = await models.tenants.findByPk(tid(req));
  const counters = { ...(tenant.doc_counters || {}) };
  counters[`gstr1:${period}`] = new Date().toISOString();
  await tenant.update({ doc_counters: counters });
  await audit.log(req, { action: "fin.gst_period_locked", entity_type: "gst_period", entity_id: period, after: { locked_documents: invs.length } });
  return ok(res, { locked_documents: invs.length, period });
});

/**
 * GSTR-2B purchase recon: paste the portal's 2B JSON, compare against the F4
 * bills. Three buckets: matched, in-2B-only (credit visible, bill missing),
 * in-books-only (bill entered, supplier hasn't filed).
 */
router.post("/gst/recon-2b", async (req, res) => {
  const b = monthBounds(req.body?.period);
  if (!b) return fail(res, 400, "period=YYYY-MM is required");
  let parsed = req.body?.json;
  if (typeof parsed === "string") { try { parsed = JSON.parse(parsed); } catch { return fail(res, 400, "That is not valid JSON"); } }
  // the portal's shape: data.docdata.b2b[] = { ctin, trdnm, inv: [{ inum, dt, val, itms: [...] }] }
  const b2b = parsed?.data?.docdata?.b2b || parsed?.docdata?.b2b || parsed?.b2b || [];
  const twoB = [];
  for (const sup of b2b) {
    for (const inv of sup.inv || []) {
      const tax = (inv.itms || []).reduce((s, it) => s + (it.igst || it.iamt || 0) + (it.cgst || it.camt || 0) + (it.sgst || it.samt || 0), 0);
      twoB.push({ gstin: sup.ctin, supplier: sup.trdnm, no: inv.inum, date: inv.dt, value: inv.val, tax: r2(tax) });
    }
  }
  const exps = await models.fin_expenses.findAll({
    where: { tenant_id: tid(req), recurring: 0, status: { [Op.ne]: "cancelled" }, bill_date: { [Op.between]: [b.from, b.to] }, gst_amount: { [Op.gt]: 0 } },
    include: [{ model: models.vendors, attributes: ["gstin", "name"] }],
  });
  const books = exps.map((e) => ({
    id: e.id, gstin: (e.vendor?.gstin || "").toUpperCase(), vendor: e.vendor_name, no: e.bill_no,
    taxable: e.taxable, tax: r2(e.gst_amount), itc_eligible: !!e.itc_eligible,
  }));
  const matched = [], onlyBooks = [...books], only2B = [];
  for (const t of twoB) {
    const i = onlyBooks.findIndex((bk) =>
      (bk.gstin && bk.gstin === String(t.gstin || "").toUpperCase() && Math.abs(bk.tax - t.tax) < 1)
      || (bk.no && t.no && String(bk.no).toUpperCase() === String(t.no).toUpperCase()));
    if (i >= 0) matched.push({ ...t, expense_id: onlyBooks[i].id, itc_eligible: onlyBooks[i].itc_eligible }), onlyBooks.splice(i, 1);
    else only2B.push(t);
  }
  return ok(res, {
    period: req.body.period,
    matched, in_2b_only: only2B, in_books_only: onlyBooks,
    summary: {
      matched: matched.length, in_2b_only: only2B.length, in_books_only: onlyBooks.length,
      itc_confirmed: r2(matched.filter((m) => m.itc_eligible).reduce((s, m) => s + m.tax, 0)),
      itc_at_risk: r2(onlyBooks.filter((m) => m.itc_eligible).reduce((s, m) => s + m.tax, 0)),
    },
  });
});

// ---- rebuild: replay every existing event (idempotent) ----
router.post("/rebuild", async (req, res) => {
  if (!(await isMaster(req))) return fail(res, 403, "Only the master admin can rebuild the journal");
  const out = await ledger.rebuild(tid(req), req.admin?.name || "rebuild", { reset: req.query.reset === "1" || req.body?.reset === true });
  await audit.log(req, { action: "fin.ledger_rebuilt", entity_type: "fin_journal", entity_id: null, after: { reset: req.query.reset === "1" || req.body?.reset === true, ...(typeof out === "object" ? out : {}) } });
  return ok(res, out);
});

// Settlement Book: the FY bank ⇄ invoice ⇄ vendor ledger (/finance/sb/*)
router.use(require("./settlement"));

// Money Ledger: the single reconciliation register (/finance/money/*)
router.use(require("./money"));

module.exports = router;
