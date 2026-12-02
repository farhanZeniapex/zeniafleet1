"use strict";
/**
 * QA-2026-11 REPAIR: ETMS + Vehicle Rental + app OTPs (idempotent).
 *
 * DRY RUN by default: prints what it would change. Writes only with --apply.
 * Local / staging only. It uses the normal db.js connection from api/.env and
 * never talks to production by itself; do not point .env at production.
 *
 *   node src/repair/qa-2026-11-etms-rental.js            dry run, every tenant
 *   node src/repair/qa-2026-11-etms-rental.js --apply    make the changes
 *   TENANT_ID=1 node src/repair/qa-2026-11-etms-rental.js
 *   ... --backfill-invoices   also raise the missing final invoice for completed
 *                             bookings that have a settlement but no invoice
 *                             (consumes tax-invoice serials; decide first)
 *
 * What it looks at (each section is safe to re-run):
 *   1. schema: etms_app_otps.code_hash + attempts, auth_otps.code_hash
 *   2. rental: more than one settlement row per booking (report; keeps the oldest)
 *   3. rental: bookings stuck in `inspection` that already have a settlement
 *      (the P0-7 crash): raise the invoice from the settlement, complete the
 *      booking, free the vehicle, all in one transaction per booking
 *   4. rental: a settlement on a cancelled / no-show booking with no invoice
 *      (orphan from the crash + a later cancel): void it and put the deposit
 *      back to `held` so the office refunds it
 *   5. rental: completed bookings with a settlement but no invoice (report;
 *      raised only with --backfill-invoices)
 *   6. ETMS: trips that may have been billed twice (re-ended after a billing
 *      run under the old code): report for a credit-note decision, no auto edit
 *   7. ETMS: short / guessable slip codes (ETRP- + 6 digits) re-issued as
 *      ETRP- + 12 random characters
 *   8. app OTPs: live or stale rows that still hold a plaintext code are purged
 */
require("../env");
const crypto = require("crypto");
const { Op, DataTypes } = require("sequelize");
const { sequelize, models } = require("../db");
const invoiceNo = require("../services/invoice-no");

const APPLY = process.argv.includes("--apply");
const BACKFILL = process.argv.includes("--backfill-invoices");
const TENANT = process.env.TENANT_ID ? Number(process.env.TENANT_ID) : null;
const tw = (where = {}) => (TENANT ? { ...where, tenant_id: TENANT } : where);
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const ALNUM = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const slipCode = () => { let s = "ETRP-"; for (let i = 0; i < 12; i++) s += ALNUM[crypto.randomInt(0, ALNUM.length)]; return s; };
const log = (...a) => console.log(...a);
const summary = {};
const count = (k, n = 1) => { summary[k] = (summary[k] || 0) + n; };

async function ensureColumns() {
  const qi = sequelize.getQueryInterface();
  const a = await qi.describeTable("etms_app_otps");
  const b = await qi.describeTable("auth_otps");
  const todo = [];
  if (!a.code_hash) todo.push(["etms_app_otps", "code_hash", { type: DataTypes.STRING(64), allowNull: true }]);
  if (!a.attempts) todo.push(["etms_app_otps", "attempts", { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 }]);
  if (!b.code_hash) todo.push(["auth_otps", "code_hash", { type: DataTypes.STRING(64), allowNull: true }]);
  log(`\n[1] schema: ${todo.length ? todo.map((x) => x[0] + "." + x[1]).join(", ") + " missing" : "OTP hash columns present"}`);
  if (APPLY) for (const [t, c, def] of todo) { await qi.addColumn(t, c, def); count("columns_added"); }
}

async function duplicateSettlements() {
  const [rows] = await sequelize.query(
    `SELECT tenant_id, booking_id, COUNT(*) n, GROUP_CONCAT(id ORDER BY id) ids FROM rental_settlements
     ${TENANT ? "WHERE tenant_id = :t" : ""} GROUP BY tenant_id, booking_id HAVING COUNT(*) > 1`, { replacements: { t: TENANT } });
  log(`\n[2] duplicate settlements per booking: ${rows.length}`);
  for (const r of rows) {
    log(`    tenant ${r.tenant_id} booking ${r.booking_id}: settlements ${r.ids} (keep the first, void the rest)`);
    count("duplicate_settlement_groups");
    if (APPLY) {
      const extra = String(r.ids).split(",").slice(1).map(Number);
      await models.rental_settlements.update({ settle_status: "void", updated_at: new Date() }, { where: { id: { [Op.in]: extra } } });
      count("settlements_voided", extra.length);
    }
  }
}

/** Invoice fields for a settlement row (same math as settleBooking). */
async function invoiceFieldsFor(s, b, t) {
  const plan = b.rate_plan_id ? await models.rental_rate_plans.findOne({ where: { tenant_id: b.tenant_id, id: b.rate_plan_id }, transaction: t }) : null;
  const gst = r2(s.tax);
  const sgst = Math.floor(Math.round(gst * 100) / 2) / 100;
  const total = r2(Number(s.gross || 0) + gst + Number(s.damage_amt || 0) - Number(s.discount || 0));
  return { sac_code: plan?.sac_code || null, gst_pct: plan ? Number(plan.gst_pct || 0) : null, taxable: r2(s.gross), cgst: r2(gst - sgst), sgst, igst: 0, total, locked: 0 };
}

async function stuckInInspection() {
  const sets = await models.rental_settlements.findAll({ where: tw({ settle_status: "final" }) });
  const stuck = [];
  for (const s of sets) {
    const b = await models.rental_bookings.findOne({ where: { tenant_id: s.tenant_id, id: s.booking_id } });
    if (b && b.status === "inspection") stuck.push({ s, b });
  }
  log(`\n[3] bookings stuck in inspection with a settlement: ${stuck.length}`);
  for (const { s, b } of stuck) {
    const inv = await models.rental_invoices.findOne({ where: { tenant_id: b.tenant_id, booking_id: b.id, invoice_type: "final" } });
    log(`    tenant ${b.tenant_id} booking ${b.id} ${b.booking_no}: settlement ${s.id} gross ${s.gross} tax ${s.tax}; invoice ${inv ? inv.invoice_no : "missing (will be raised)"}; booking -> completed, vehicle -> available`);
    count("stuck_bookings");
    if (!APPLY) continue;
    await sequelize.transaction(async (t) => {
      const lb = await models.rental_bookings.findOne({ where: { tenant_id: b.tenant_id, id: b.id }, transaction: t, lock: t.LOCK.UPDATE });
      if (!lb || lb.status !== "inspection") return;
      if (!inv) {
        const no = (await invoiceNo.nextInvoiceNo(b.tenant_id, new Date(), { transaction: t })).invoice_no;
        await models.rental_invoices.create({ tenant_id: b.tenant_id, booking_id: b.id, invoice_no: no, invoice_type: "final", ...(await invoiceFieldsFor(s, b, t)) }, { transaction: t });
        log(`      raised ${no}`);
        count("invoices_raised");
      }
      await lb.update({ status: "completed", updated_at: new Date() }, { transaction: t });
      const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: b.tenant_id, vehicle_id: b.vehicle_id }, transaction: t, lock: t.LOCK.UPDATE });
      if (st && (!st.last_booking_id || st.last_booking_id === b.id)) await st.update({ rental_status: "available", updated_at: new Date() }, { transaction: t });
      await models.rental_audit_log.create({ tenant_id: b.tenant_id, entity: "booking", entity_id: b.id, action: "qa_repair_settle", actor_kind: "system", actor_id: "repair/qa-2026-11-etms-rental", before_json: { status: "inspection" }, after_json: { status: "completed" } }, { transaction: t });
      count("bookings_completed");
    });
  }
}

async function orphanSettlements() {
  const sets = await models.rental_settlements.findAll({ where: tw({ settle_status: { [Op.ne]: "void" } }) });
  const orphans = [];
  for (const s of sets) {
    const b = await models.rental_bookings.findOne({ where: { tenant_id: s.tenant_id, id: s.booking_id } });
    if (!b || !["cancelled", "no_show"].includes(b.status)) continue;
    const inv = await models.rental_invoices.findOne({ where: { tenant_id: s.tenant_id, booking_id: s.booking_id } });
    if (!inv) orphans.push({ s, b });
  }
  log(`\n[4] settlements on cancelled / no-show bookings with no invoice: ${orphans.length}`);
  for (const { s, b } of orphans) {
    const d = await models.rental_deposits.findOne({ where: { tenant_id: b.tenant_id, booking_id: b.id } });
    log(`    tenant ${b.tenant_id} booking ${b.id} ${b.booking_no} (${b.status}): settlement ${s.id} -> void; deposit ${d ? `${d.deposit_state} held ${d.held_amount} adjusted ${d.adjusted_amount} -> held, adjusted 0 (refund due)` : "none"}`);
    count("orphan_settlements");
    if (!APPLY) continue;
    await sequelize.transaction(async (t) => {
      await models.rental_settlements.update({ settle_status: "void", updated_at: new Date() }, { where: { id: s.id }, transaction: t });
      if (d && Number(d.refunded_amount || 0) === 0) {
        await models.rental_deposits.update({ adjusted_amount: 0, deposit_state: "held", refund_at: null, updated_at: new Date() }, { where: { id: d.id }, transaction: t });
      }
      await models.rental_audit_log.create({ tenant_id: b.tenant_id, entity: "settlement", entity_id: s.id, action: "qa_repair_void", actor_kind: "system", actor_id: "repair/qa-2026-11-etms-rental", before_json: { settle_status: s.settle_status }, after_json: { settle_status: "void" } }, { transaction: t });
      count("settlements_voided");
    });
  }
}

async function completedWithoutInvoice() {
  const [rows] = await sequelize.query(
    `SELECT s.id sid, s.tenant_id, s.booking_id FROM rental_settlements s
     JOIN rental_bookings b ON b.id = s.booking_id AND b.tenant_id = s.tenant_id AND b.status = 'completed'
     LEFT JOIN rental_invoices i ON i.booking_id = s.booking_id AND i.tenant_id = s.tenant_id
     WHERE s.settle_status = 'final' AND i.id IS NULL ${TENANT ? "AND s.tenant_id = :t" : ""}`, { replacements: { t: TENANT } });
  log(`\n[5] completed bookings with a settlement but no invoice: ${rows.length}${rows.length ? ` (bookings ${rows.slice(0, 30).map((r) => r.booking_id).join(", ")}${rows.length > 30 ? " ..." : ""})` : ""}`);
  log(`    ${BACKFILL ? "backfilling (--backfill-invoices)" : "report only; add --backfill-invoices with --apply to raise them (uses tax-invoice serials)"}`);
  count("completed_without_invoice", rows.length);
  if (!(APPLY && BACKFILL)) return;
  for (const r of rows) {
    await sequelize.transaction(async (t) => {
      const s = await models.rental_settlements.findByPk(r.sid, { transaction: t });
      const b = await models.rental_bookings.findOne({ where: { tenant_id: r.tenant_id, id: r.booking_id }, transaction: t, lock: t.LOCK.UPDATE });
      const exists = await models.rental_invoices.findOne({ where: { tenant_id: r.tenant_id, booking_id: r.booking_id }, transaction: t });
      if (exists) return;
      const no = (await invoiceNo.nextInvoiceNo(r.tenant_id, new Date(), { transaction: t })).invoice_no;
      await models.rental_invoices.create({ tenant_id: r.tenant_id, booking_id: r.booking_id, invoice_no: no, invoice_type: "final", ...(await invoiceFieldsFor(s, b, t)) }, { transaction: t });
      count("invoices_backfilled");
    });
  }
}

async function etmsDoubleBilled() {
  // Under the old code a billed trip could be started/ended again (status back
  // to completed) and charged by the next run. Evidence: a billed trip with more
  // than one "end" in its audit trail, or an end after a billing run.
  const [rows] = await sequelize.query(
    `SELECT t.id, t.tenant_id, t.customer_id, t.ride_date, t.status,
            SUM(a.action = 'end') ends, SUM(a.action = 'start') starts
       FROM etms_trips t JOIN etms_audit_log a ON a.tenant_id = t.tenant_id AND a.entity = 'trip' AND a.entity_id = t.id
      WHERE t.status IN ('billed', 'completed') ${TENANT ? "AND t.tenant_id = :t" : ""}
      GROUP BY t.id HAVING ends > 1 OR starts > 1`, { replacements: { t: TENANT } });
  log(`\n[6] ETMS trips re-started / re-ended (possible double billing): ${rows.length}`);
  for (const r of rows) {
    const period = String(r.ride_date instanceof Date ? r.ride_date.toISOString() : r.ride_date).slice(0, 7);
    const invs = await models.corporate_invoices.findAll({ where: { tenant_id: r.tenant_id, client_id: r.customer_id, period_label: period, notes: { [Op.like]: "ETMS%" } }, attributes: ["id", "invoice_no", "trip_count", "total"] });
    log(`    tenant ${r.tenant_id} trip ${r.id} (${r.status}, ${period}): starts ${r.starts}, ends ${r.ends}; ETMS invoices for client ${r.customer_id} ${period}: ${invs.map((i) => `${i.invoice_no} (${i.trip_count} trips, ${i.total})`).join("; ") || "none"}${invs.length > 1 ? "  <-- review for a credit note" : ""}`);
    count("etms_rebill_suspects");
  }
  log("    report only: a duplicate charge needs a credit note, which is a finance decision");
}

async function shortSlipCodes() {
  const rows = await models.etms_trips.findAll({ where: tw({ slip_code: { [Op.ne]: null } }), attributes: ["id", "tenant_id", "slip_code", "status"] });
  const short = rows.filter((r) => !/^ETRP-[A-Z0-9]{12,}$/.test(String(r.slip_code)));
  log(`\n[7] ETMS short / guessable slip codes: ${short.length}${short.length ? ` (${short.slice(0, 10).map((r) => `${r.id}:${r.slip_code}`).join(", ")}${short.length > 10 ? " ..." : ""})` : ""}`);
  count("short_slip_codes", short.length);
  if (!APPLY) return;
  for (const r of short) {
    for (let i = 0; i < 5; i++) {
      try { await models.etms_trips.update({ slip_code: slipCode(), updated_at: new Date() }, { where: { id: r.id } }); count("slip_codes_reissued"); break; }
      catch (e) { if (e.name !== "SequelizeUniqueConstraintError") throw e; }
    }
  }
}

async function plaintextOtps() {
  const ea = await models.etms_app_otps.count({ where: tw({ code: { [Op.ne]: "#" } }) });
  const au = TENANT ? 0 : await models.auth_otps.count({ where: { code: { [Op.ne]: "#" } } });
  log(`\n[8] OTP rows holding a plaintext code: etms_app_otps ${ea}, auth_otps ${au}${TENANT ? " (auth_otps is tenant-agnostic; run without TENANT_ID to purge it)" : ""}`);
  count("plaintext_otp_rows", ea + au);
  if (!APPLY) return;
  const d1 = await models.etms_app_otps.destroy({ where: tw({ code: { [Op.ne]: "#" } }) });
  const d2 = TENANT ? 0 : await models.auth_otps.destroy({ where: { code: { [Op.ne]: "#" } } });
  count("plaintext_otp_rows_deleted", d1 + d2);
}

(async () => {
  log(`QA-2026-11 ETMS + rental + OTP repair: ${APPLY ? "APPLY" : "DRY RUN (no writes; add --apply)"}${TENANT ? `, tenant ${TENANT}` : ", all tenants"}`);
  log(`database: ${sequelize.config.database} @ ${sequelize.config.host}`);
  await ensureColumns();
  await duplicateSettlements();
  await stuckInInspection();
  await orphanSettlements();
  await completedWithoutInvoice();
  await etmsDoubleBilled();
  await shortSlipCodes();
  await plaintextOtps();
  log("\nsummary:", JSON.stringify(summary));
  await sequelize.close();
})().catch(async (e) => { console.error("repair failed:", e); try { await sequelize.close(); } catch (_) {} process.exit(1); });
