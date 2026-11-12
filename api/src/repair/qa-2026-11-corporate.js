"use strict";
/**
 * QA-2026-11 data hygiene for the corporate workspace (P2-13, A1 TC81-TC86,
 * A6 T09 / problem 16).
 *
 * DRY RUN by default: prints what it would change. Writes only with --apply.
 * Idempotent: a second --apply finds nothing to fix. Local use only.
 *
 *   node src/repair/qa-2026-11-corporate.js            # report
 *   node src/repair/qa-2026-11-corporate.js --apply    # fix
 *   node src/repair/qa-2026-11-corporate.js --tenant 1 # one company
 *
 * FIXED with --apply
 *   1. status "billed" with no bill number and no invoice -> "completed"
 *      (nothing ever billed it; the consolidated invoice or Bill can now do so)
 *   2. service_type casing / aliases ("Rental", "local") -> rental | airport | outstation
 *   3. guessable slip codes (equal to lower(trip_code), shorter than 12
 *      characters, or shared by two trips) -> a fresh random code
 *
 * REPORTED only (each needs a person to decide)
 *   4. settled with no driver, or settled while the payout is short of the cost
 *   5. invoices with no lines
 *   6. end_km < start_km
 *   7. client_received greater than what was billed (incl. GST)
 *   8. service_type that is not a known service
 */
require("../env");
const { Op } = require("sequelize");
const { models, sequelize } = require("../db");
const rules = require("../services/corp-trip-rules");

const APPLY = process.argv.includes("--apply");
const ti = process.argv.indexOf("--tenant");
const TENANT = ti > 0 ? Number(process.argv[ti + 1]) : null;
const scope = (w = {}) => (TENANT ? { ...w, tenant_id: TENANT } : w);
const say = (...a) => console.log(...a);
const short = (t) => `#${t.id} ${t.trip_code || "-"} (tenant ${t.tenant_id})`;

(async () => {
  say(`[qa-2026-11-corporate] ${APPLY ? "APPLY" : "DRY RUN (no writes; add --apply to fix)"}${TENANT ? ` tenant ${TENANT}` : ""}`);
  let changed = 0;

  // 1. billed with nothing billed
  const billedNoBill = await models.corporate_trips.findAll({
    where: scope({ status: "billed", bill_no: null, invoice_id: null }), attributes: ["id", "tenant_id", "trip_code", "final_client_billing"],
  });
  say(`\n1. billed with no bill number and no invoice: ${billedNoBill.length}`);
  for (const t of billedNoBill) {
    say(`   ${short(t)} billed -> completed (final ${t.final_client_billing ?? "none"})`);
    if (APPLY) {
      await models.corporate_trips.update(
        { status: "completed", close_notes: sequelize.fn("CONCAT_WS", " | ", sequelize.col("close_notes"), "QA-2026-11 repair: status billed with no bill or invoice, set to completed"), updated_at: new Date() },
        { where: { id: t.id, status: "billed", bill_no: null, invoice_id: null } });
      changed++;
    }
  }

  // 2. service type casing / aliases
  const svcRows = await models.corporate_trips.findAll({
    where: scope({ service_type: { [Op.ne]: null } }), attributes: ["id", "tenant_id", "trip_code", "service_type"],
  });
  const fixSvc = [], badSvc = [];
  for (const t of svcRows) {
    const c = rules.cleanServiceType(t.service_type);
    if (c.error) badSvc.push(t);
    else if (c.value !== t.service_type) fixSvc.push([t, c.value]);
  }
  say(`\n2. service_type to normalise: ${fixSvc.length}`);
  const bySvc = {};
  for (const [t, v] of fixSvc) bySvc[`${t.service_type} -> ${v}`] = (bySvc[`${t.service_type} -> ${v}`] || 0) + 1;
  for (const [k, n] of Object.entries(bySvc)) say(`   ${k}: ${n} trip(s)`);
  if (APPLY) for (const [t, v] of fixSvc) { await models.corporate_trips.update({ service_type: v }, { where: { id: t.id } }); changed++; }

  // 3. slip codes
  const slipRows = await models.corporate_trips.findAll({
    where: scope({ slip_code: { [Op.ne]: null } }), attributes: ["id", "tenant_id", "trip_code", "slip_code", "status", "slip_submitted_at"],
    order: [["id", "ASC"]],
  });
  const seen = new Map();
  const weak = [];
  for (const t of slipRows) {
    const code = String(t.slip_code).toLowerCase();
    const dup = seen.has(code);
    seen.set(code, true);
    if (dup || rules.isWeakSlipCode(t.slip_code, t.trip_code)) weak.push({ t, why: dup ? "shared with another trip" : (code.length < 12 ? "shorter than 12" : "equals the trip code") });
  }
  say(`\n3. guessable or shared slip codes to rotate: ${weak.length}`);
  for (const { t, why } of weak) {
    const live = !t.slip_submitted_at && ["assign_pending", "assigned", "on_trip"].includes(t.status);
    say(`   ${short(t)} "${t.slip_code}" (${why})${live ? "  LIVE: resend the new link to the driver" : ""}`);
    if (APPLY) { await models.corporate_trips.update({ slip_code: rules.newSlipCode() }, { where: { id: t.id, slip_code: t.slip_code } }); changed++; }
  }

  // 4. settled that is not really settled
  const settled = await models.corporate_trips.findAll({
    where: scope({ status: "settled" }), attributes: ["id", "tenant_id", "trip_code", "driver_id", "driver_name", "vendor_cost", "vendor_paid", "final_client_billing", "client_billing"],
  });
  const noDriver = settled.filter((t) => !t.driver_id && !t.driver_name);
  const short2 = settled.filter((t) => (Number(t.vendor_paid) || 0) < (Number(t.vendor_cost) || 0) - 0.01);
  const nonPos = await models.corporate_trips.findAll({
    where: scope({ status: { [Op.in]: ["billed", "settled"] }, final_client_billing: { [Op.lte]: 0 } }), attributes: ["id", "tenant_id", "trip_code", "final_client_billing"],
  });
  say(`\n4. settled with no driver: ${noDriver.length}; settled with payout short of cost: ${short2.length}; billed/settled with billing <= 0: ${nonPos.length} (report only)`);
  for (const t of noDriver) say(`   no driver   ${short(t)} cost ${t.vendor_cost} paid ${t.vendor_paid}`);
  for (const t of short2) say(`   short payout ${short(t)} cost ${t.vendor_cost} paid ${t.vendor_paid}`);
  for (const t of nonPos) say(`   billing <= 0 ${short(t)} final ${t.final_client_billing}`);

  // 5. invoices with no lines
  const [emptyInv] = await sequelize.query(
    `SELECT i.id, i.tenant_id, i.invoice_no, i.doc_type, i.status, i.total FROM corporate_invoices i
     LEFT JOIN corporate_invoice_lines l ON l.invoice_id = i.id
     WHERE l.id IS NULL ${TENANT ? "AND i.tenant_id = :t" : ""} ORDER BY i.id`, { replacements: { t: TENANT } });
  say(`\n5. invoices with no lines: ${emptyInv.length} (report only)`);
  for (const i of emptyInv) say(`   #${i.id} ${i.invoice_no} ${i.doc_type} ${i.status} total ${i.total} (tenant ${i.tenant_id})`);

  // 6. odometer backwards
  const [odo] = await sequelize.query(
    `SELECT id, tenant_id, trip_code, start_km, end_km FROM corporate_trips WHERE end_km IS NOT NULL AND start_km IS NOT NULL AND end_km < start_km ${TENANT ? "AND tenant_id = :t" : ""}`,
    { replacements: { t: TENANT } });
  say(`\n6. end_km < start_km: ${odo.length} (report only)`);
  for (const t of odo) say(`   ${short(t)} start ${t.start_km} end ${t.end_km}`);

  // 7. over-received
  const recv = await models.corporate_trips.findAll({
    where: scope({ client_received: { [Op.gt]: 0 } }), attributes: ["id", "tenant_id", "trip_code", "client_received", "final_client_billing", "client_billing", "gst_pct"],
  });
  const over = recv.filter((t) => Number(t.client_received) > Math.round((Number(t.final_client_billing ?? t.client_billing) || 0) * (1 + (Number(t.gst_pct) || 0) / 100)) + 1);
  say(`\n7. client_received above billed incl. GST: ${over.length} (report only)`);
  for (const t of over) say(`   ${short(t)} received ${t.client_received} billed ${t.final_client_billing ?? t.client_billing} @ ${t.gst_pct}%`);

  // 8. unknown services
  say(`\n8. unknown service_type: ${badSvc.length} (report only)`);
  for (const t of badSvc) say(`   ${short(t)} "${t.service_type}"`);

  say(`\n[qa-2026-11-corporate] ${APPLY ? `${changed} row(s) changed` : "dry run done, nothing written"}`);
  await sequelize.close();
})().catch(async (e) => { console.error("[qa-2026-11-corporate] failed:", e.message); try { await sequelize.close(); } catch (_) {} process.exit(1); });
