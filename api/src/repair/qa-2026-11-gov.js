"use strict";
/**
 * QA-2026-11 P1-7 + A3 T7.4-T7.12: repair the government money spine that the
 * sheet migration (migrate-gov-money-spine.js) left behind.
 *
 *   (a) TDS on continuation lines. 15 sheet lines carry a tds_deduction but no
 *       invoice (is_continuation = 1, invoice_amount empty), so the migration
 *       never booked them: TDS-in was short by 422,792.00. Each one is added to
 *       the IT-TDS of its line group's invoice. Where the migration had parked
 *       the same gap in other_ded (gross - TDS - received), other_ded is reduced
 *       by the same amount so the deduction is not counted twice. Then
 *       net = gross - it_tds - gst_tds - other_ded is recomputed on every
 *       invoice whose stored net disagrees. The sheet has no IT / GST split
 *       (tds_it and tds_gst are empty on every line), so GST-TDS stays empty.
 *       Verified: sum(it_tds + gst_tds) on migrated invoices must equal
 *       sum(gov_payment_lines.tds_deduction).
 *   (b) month_label in one convention: "Jan 2025" -> "January 2025".
 *   (d) duplicate (contract, month_label) cycles merged: invoices and payouts
 *       move to the oldest cycle, the emptied cycles are deleted. Orphan manual
 *       cycles (no label, no invoice, no payout) are deleted too.
 *   (c) cycles without a window get period_from / period_to from their label
 *       and the contract's billing day (calendar month when none is set).
 *   (e) payouts.paid_on backfilled from the sheet's pay month (the last day of
 *       that month, the same date the reports already used to place them) and
 *       noted on the payout, so an estimated date is never mistaken for a bank
 *       date.
 *   (f) invoices whose payouts exceed their gross are REPORTED, not changed.
 *
 * Totals that must not move: gross, received, payouts. They are printed before
 * and after and the run aborts (rolls back) if any of them changes.
 *
 * Idempotent. DRY RUN by default; writes only with --apply (one transaction).
 *   node src/repair/qa-2026-11-gov.js            # dry run
 *   node src/repair/qa-2026-11-gov.js --apply    # write (LOCAL only)
 */
require("../env");
const { sequelize } = require("../db");
const { normaliseMonthLabel, windowForLabel } = require("../services/gov-contract-reports").cycleHelpers;

const APPLY = process.argv.includes("--apply");
const MARK = "QA-2026-11";
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v) => Number(v || 0);
const fmt = (n) => r2(n).toFixed(2);

async function q(sql, replacements = {}, t) {
  const [rows] = await sequelize.query(sql, { replacements, transaction: t });
  return rows;
}

async function totals(t) {
  const [i] = await q(`SELECT COUNT(*) n, ROUND(SUM(gross),2) gross, ROUND(SUM(received),2) received,
      ROUND(SUM(IFNULL(it_tds,0)+IFNULL(gst_tds,0)),2) tds_in, ROUND(SUM(other_ded),2) other_ded,
      ROUND(SUM(GREATEST(0, IFNULL(gross,0)-IFNULL(it_tds,0)-IFNULL(gst_tds,0)-IFNULL(other_ded,0)-IFNULL(received,0))),2) pending,
      SUM(gross IS NOT NULL AND (net IS NULL OR ABS(net - (gross-IFNULL(it_tds,0)-IFNULL(gst_tds,0)-IFNULL(other_ded,0))) > 0.005)) net_mismatch
    FROM gov_invoices`, {}, t);
  const [im] = await q(`SELECT ROUND(SUM(IFNULL(it_tds,0)+IFNULL(gst_tds,0)),2) tds_in_migrated FROM gov_invoices WHERE source='migrated'`, {}, t);
  const [sh] = await q(`SELECT ROUND(SUM(tds_deduction),2) sheet_tds FROM gov_payment_lines`, {}, t);
  const [p] = await q(`SELECT COUNT(*) n, ROUND(SUM(amount),2) amount, SUM(paid_on IS NULL) undated FROM gov_payouts`, {}, t);
  const [c] = await q(`SELECT COUNT(*) n, SUM(period_from IS NULL OR period_to IS NULL) windowless,
      SUM(month_label IS NOT NULL AND month_label NOT REGEXP '^(January|February|March|April|May|June|July|August|September|October|November|December) [0-9]{4}$') short_label
    FROM gov_cycles`, {}, t);
  const [d] = await q(`SELECT COUNT(*) groups_, IFNULL(SUM(n),0) cycles FROM
      (SELECT COUNT(*) n FROM gov_cycles WHERE month_label IS NOT NULL GROUP BY tenant_id, contract_id, month_label HAVING COUNT(*) > 1) x`, {}, t);
  const [e] = await q(`SELECT COUNT(*) n FROM gov_cycles cy WHERE NOT EXISTS (SELECT 1 FROM gov_invoices i WHERE i.cycle_id = cy.id)
      AND NOT EXISTS (SELECT 1 FROM gov_payouts p WHERE p.cycle_id = cy.id)`, {}, t);
  return {
    invoices: Number(i.n), gross: num(i.gross), received: num(i.received), tds_in: num(i.tds_in),
    tds_in_migrated: num(im.tds_in_migrated), sheet_tds: num(sh.sheet_tds), other_ded: num(i.other_ded),
    pending: num(i.pending), net_mismatch: Number(i.net_mismatch) || 0,
    payouts: Number(p.n), payout_amount: num(p.amount), payouts_undated: Number(p.undated) || 0,
    cycles: Number(c.n), cycles_windowless: Number(c.windowless) || 0, cycles_short_label: Number(c.short_label) || 0,
    duplicate_groups: Number(d.groups_) || 0, duplicate_cycles: Number(d.cycles) || 0, empty_cycles: Number(e.n) || 0,
  };
}

function printTotals(tag, x) {
  console.log(`\n[${tag}]`);
  console.log(`  invoices ${x.invoices}  gross ${fmt(x.gross)}  received ${fmt(x.received)}  pending ${fmt(x.pending)}`);
  console.log(`  TDS in (all) ${fmt(x.tds_in)}  TDS in (migrated) ${fmt(x.tds_in_migrated)}  sheet tds_deduction ${fmt(x.sheet_tds)}  other_ded ${fmt(x.other_ded)}`);
  console.log(`  invoices with net != gross - deductions: ${x.net_mismatch}`);
  console.log(`  payouts ${x.payouts}  amount ${fmt(x.payout_amount)}  without paid_on ${x.payouts_undated}`);
  console.log(`  cycles ${x.cycles}  without window ${x.cycles_windowless}  short labels ${x.cycles_short_label}  duplicate groups ${x.duplicate_groups} (${x.duplicate_cycles} cycles)  empty ${x.empty_cycles}`);
}

const plausibleYear = (label) => { const y = Number(String(label || "").slice(-4)); return y >= 2015 && y <= 2035; };
function monthEnd(label) {
  const w = windowForLabel(label, 1);
  return w ? w.period_to : null;
}

async function run() {
  await sequelize.authenticate();
  console.log(`[qa-2026-11-gov] ${APPLY ? "APPLY" : "DRY RUN (pass --apply to write)"}`);
  const before = await totals();
  printTotals("before", before);

  const t = await sequelize.transaction();
  const log = { a: [], net: 0, b: 0, bSkipped: [], d: [], dDeleted: 0, orphans: 0, c: 0, cSkipped: [], e: 0, eSkipped: 0, f: [] };
  try {
    // ---------------------------------------------------------------- (a)
    const cont = await q(`SELECT l.id, l.tenant_id, l.contract_id, l.line_group, l.tds_deduction
        FROM gov_payment_lines l
        LEFT JOIN gov_invoices i ON i.tenant_id = l.tenant_id AND i.source = 'migrated' AND i.source_ref = l.id
       WHERE l.is_continuation = 1 AND l.invoice_amount IS NULL AND IFNULL(l.tds_deduction,0) <> 0
         AND l.contract_id IS NOT NULL AND i.id IS NULL
       ORDER BY l.id`, {}, t);
    for (const l of cont) {
      // the group's invoice: the one booked from a non-continuation line, with a gross, oldest first
      const [inv] = await q(`SELECT i.* FROM gov_invoices i JOIN gov_payment_lines p
            ON i.tenant_id = p.tenant_id AND i.source = 'migrated' AND i.source_ref = p.id
          WHERE p.tenant_id = :tid AND p.contract_id = :cid AND p.line_group = :g
          ORDER BY (i.gross IS NULL), p.is_continuation, i.id LIMIT 1 FOR UPDATE`,
        { tid: l.tenant_id, cid: l.contract_id, g: l.line_group }, t);
      if (!inv) { log.a.push({ line: l.id, skipped: "no invoice in its line group" }); continue; }
      const marker = `cont-tds:${l.id}`;
      if (String(inv.note || "").includes(marker)) continue; // already attached on an earlier run
      const add = r2(l.tds_deduction);
      const itTds = r2(num(inv.it_tds) + add);
      const otherBefore = inv.other_ded == null ? null : r2(inv.other_ded);
      const takeOther = otherBefore == null ? 0 : Math.min(otherBefore, add);
      const other = otherBefore == null ? null : (r2(otherBefore - takeOther) > 0.005 ? r2(otherBefore - takeOther) : null);
      const net = inv.gross == null ? inv.net : r2(num(inv.gross) - itTds - num(inv.gst_tds) - num(other));
      const note = `${inv.note ? inv.note + "; " : ""}${MARK} ${marker} +${fmt(add)} IT-TDS`.slice(0, 255);
      log.a.push({ line: l.id, invoice: inv.id, add, it_tds: `${fmt(inv.it_tds)} -> ${fmt(itTds)}`, other_ded: `${otherBefore == null ? "null" : fmt(otherBefore)} -> ${other == null ? "null" : fmt(other)}`, net, warn: net != null && net < 0 ? "net below zero: sheet figure needs the accountant" : "" });
      await q(`UPDATE gov_invoices SET it_tds = :itTds, other_ded = :other, net = :net, note = :note WHERE id = :id`,
        { itTds, other, net, note, id: inv.id }, t);
    }
    // every stored net that disagrees with gross - deductions (T7.5)
    const [nm] = await q(`SELECT COUNT(*) n FROM gov_invoices WHERE gross IS NOT NULL
        AND (net IS NULL OR ABS(net - (gross-IFNULL(it_tds,0)-IFNULL(gst_tds,0)-IFNULL(other_ded,0))) > 0.005)`, {}, t);
    log.net = Number(nm.n) || 0;
    await q(`UPDATE gov_invoices SET net = ROUND(gross-IFNULL(it_tds,0)-IFNULL(gst_tds,0)-IFNULL(other_ded,0),2)
      WHERE gross IS NOT NULL AND (net IS NULL OR ABS(net - (gross-IFNULL(it_tds,0)-IFNULL(gst_tds,0)-IFNULL(other_ded,0))) > 0.005)`, {}, t);

    // ---------------------------------------------------------------- (b)
    const labels = await q(`SELECT id, month_label FROM gov_cycles WHERE month_label IS NOT NULL FOR UPDATE`, {}, t);
    for (const cy of labels) {
      const norm = normaliseMonthLabel(cy.month_label);
      if (!norm) { log.bSkipped.push(`${cy.id}:"${cy.month_label}"`); continue; }
      if (norm === cy.month_label) continue;
      log.b++;
      await q(`UPDATE gov_cycles SET month_label = :norm WHERE id = :id`, { norm, id: cy.id }, t);
    }

    // ---------------------------------------------------------------- (d)
    const dups = await q(`SELECT tenant_id, contract_id, month_label, GROUP_CONCAT(id ORDER BY id) ids
        FROM gov_cycles WHERE month_label IS NOT NULL GROUP BY tenant_id, contract_id, month_label HAVING COUNT(*) > 1`, {}, t);
    for (const g of dups) {
      const ids = String(g.ids).split(",").map(Number);
      const keep = ids[0];
      const drop = ids.slice(1);
      const [mi] = await q(`SELECT COUNT(*) n FROM gov_invoices WHERE cycle_id IN (:drop)`, { drop }, t);
      const [mp] = await q(`SELECT COUNT(*) n FROM gov_payouts WHERE cycle_id IN (:drop)`, { drop }, t);
      log.d.push({ contract: g.contract_id, label: g.month_label, keep, merged: drop.length, invoices_moved: Number(mi.n), payouts_moved: Number(mp.n) });
      await q(`UPDATE gov_invoices SET cycle_id = :keep WHERE cycle_id IN (:drop)`, { keep, drop }, t);
      await q(`UPDATE gov_payouts SET cycle_id = :keep WHERE cycle_id IN (:drop)`, { keep, drop }, t);
      const gone = await q(`SELECT id FROM gov_cycles cy WHERE id IN (:drop)
          AND NOT EXISTS (SELECT 1 FROM gov_invoices i WHERE i.cycle_id = cy.id) AND NOT EXISTS (SELECT 1 FROM gov_payouts p WHERE p.cycle_id = cy.id)`, { drop }, t);
      if (gone.length) await q(`DELETE FROM gov_cycles WHERE id IN (:ids)`, { ids: gone.map((x) => x.id) }, t);
      log.dDeleted += gone.length;
    }
    // orphan manual cycles from the old non-transactional invoice path: no label, nothing on them
    const orphans = await q(`SELECT id FROM gov_cycles cy WHERE month_label IS NULL AND source = 'manual'
        AND NOT EXISTS (SELECT 1 FROM gov_invoices i WHERE i.cycle_id = cy.id) AND NOT EXISTS (SELECT 1 FROM gov_payouts p WHERE p.cycle_id = cy.id)`, {}, t);
    if (orphans.length) await q(`DELETE FROM gov_cycles WHERE id IN (:ids)`, { ids: orphans.map((x) => x.id) }, t);
    log.orphans = orphans.length;

    // ---------------------------------------------------------------- (c)
    const bare = await q(`SELECT cy.id, cy.month_label, cy.period_from, cy.period_to, c.cycle_day
        FROM gov_cycles cy JOIN gov_contracts c ON c.id = cy.contract_id
       WHERE cy.period_from IS NULL OR cy.period_to IS NULL FOR UPDATE`, {}, t);
    for (const cy of bare) {
      const win = cy.month_label && plausibleYear(cy.month_label) ? windowForLabel(cy.month_label, cy.cycle_day) : null;
      if (!win) { log.cSkipped.push(`${cy.id}:"${cy.month_label}"`); continue; }
      log.c++;
      await q(`UPDATE gov_cycles SET period_from = IFNULL(period_from, :pf), period_to = IFNULL(period_to, :pt) WHERE id = :id`,
        { pf: win.period_from, pt: win.period_to, id: cy.id }, t);
    }

    // ---------------------------------------------------------------- (e)
    const undated = await q(`SELECT p.id, p.note, l.driver_paid_on, l.pay_month, cy.month_label, cy.period_to
        FROM gov_payouts p
        LEFT JOIN gov_payment_lines l ON p.source = 'migrated' AND l.tenant_id = p.tenant_id AND l.id = p.source_ref
        LEFT JOIN gov_cycles cy ON cy.id = p.cycle_id
       WHERE p.paid_on IS NULL AND p.source = 'migrated' FOR UPDATE`, {}, t);
    for (const p of undated) {
      let date = null, from = null;
      if (p.driver_paid_on) { date = String(p.driver_paid_on).slice(0, 10); from = "sheet pay date"; }
      else if (p.pay_month && plausibleYear(p.pay_month) && monthEnd(p.pay_month)) { date = monthEnd(p.pay_month); from = `sheet pay month ${p.pay_month}`; }
      else if (p.month_label && plausibleYear(p.month_label) && monthEnd(p.month_label)) { date = monthEnd(p.month_label); from = `sheet cycle month ${p.month_label}`; }
      if (!date) { log.eSkipped++; continue; }
      log.e++;
      const note = `${p.note ? p.note + "; " : ""}${MARK} paid_on estimated from ${from}`.slice(0, 255);
      await q(`UPDATE gov_payouts SET paid_on = :date, note = :note WHERE id = :id`, { date, note, id: p.id }, t);
    }

    // ---------------------------------------------------------------- (f)
    log.f = await q(`SELECT i.id invoice, i.contract_id, i.invoice_no, i.source, ROUND(i.gross,2) gross, ROUND(SUM(p.amount),2) payouts
        FROM gov_invoices i JOIN gov_payouts p ON p.invoice_id = i.id
       GROUP BY i.id, i.contract_id, i.invoice_no, i.source, i.gross
      HAVING SUM(p.amount) > IFNULL(MAX(i.gross),0) + 0.005 ORDER BY (SUM(p.amount) - IFNULL(MAX(i.gross),0)) DESC`, {}, t);

    const after = await totals(t);
    // the money that must not move
    const moved = ["gross", "received", "payout_amount", "invoices", "payouts"].filter((k) => Math.abs(after[k] - before[k]) > 0.005);
    const tdsOk = Math.abs(after.tds_in_migrated - after.sheet_tds) <= 0.005;

    console.log(`\n(a) continuation TDS attached: ${log.a.filter((x) => x.invoice).length} lines, ${fmt(log.a.reduce((s, x) => s + (x.add || 0), 0))}`);
    for (const x of log.a) console.log(`    line ${x.line} -> invoice ${x.invoice || "-"} +${fmt(x.add || 0)}  it_tds ${x.it_tds || ""}  other_ded ${x.other_ded || ""}  net ${x.net == null ? "null" : fmt(x.net)} ${x.warn || x.skipped || ""}`);
    console.log(`    net recomputed on ${log.net} invoices (net = gross - it_tds - gst_tds - other_ded)`);
    console.log(`    VERIFY TDS-in (migrated) ${fmt(after.tds_in_migrated)} == sheet tds_deduction ${fmt(after.sheet_tds)}: ${tdsOk ? "OK" : "MISMATCH"}`);
    console.log(`(b) month labels normalised: ${log.b}; left as they are (not a month): ${log.bSkipped.length} ${log.bSkipped.slice(0, 10).join(" ")}`);
    console.log(`(d) duplicate groups merged: ${log.d.length}, cycles deleted: ${log.dDeleted}, invoices moved: ${log.d.reduce((s, x) => s + x.invoices_moved, 0)}, payouts moved: ${log.d.reduce((s, x) => s + x.payouts_moved, 0)}; orphan manual cycles deleted: ${log.orphans}`);
    for (const x of log.d.slice(0, 8)) console.log(`    contract ${x.contract} "${x.label}": keep ${x.keep}, merged ${x.merged}, moved ${x.invoices_moved} inv / ${x.payouts_moved} payouts`);
    if (log.d.length > 8) console.log(`    ... ${log.d.length - 8} more groups`);
    console.log(`(c) cycle windows derived: ${log.c}; left without a window: ${log.cSkipped.length} ${log.cSkipped.slice(0, 10).join(" ")}`);
    console.log(`(e) payouts dated from the sheet: ${log.e}; no month to date them by: ${log.eSkipped}`);
    console.log(`(f) invoices whose payouts exceed gross (report only): ${log.f.length}`);
    for (const x of log.f.slice(0, 12)) console.log(`    invoice ${x.invoice} (${x.source}, contract ${x.contract_id}, ${x.invoice_no || "no number"}) gross ${x.gross == null ? "null" : fmt(x.gross)} payouts ${fmt(x.payouts)}`);
    if (log.f.length > 12) console.log(`    ... ${log.f.length - 12} more`);
    printTotals("after", after);

    if (moved.length) throw new Error(`totals moved (${moved.join(", ")}): rolled back`);
    if (!tdsOk) throw new Error("TDS-in does not match the sheet: rolled back");
    if (APPLY) { await t.commit(); console.log("\n[qa-2026-11-gov] APPLIED. gross / received / payouts unchanged."); }
    else { await t.rollback(); console.log("\n[qa-2026-11-gov] dry run: nothing written. Re-run with --apply."); }
  } catch (e) {
    await t.rollback().catch(() => {});
    console.error("[qa-2026-11-gov] FAILED:", e.message);
    process.exitCode = 1;
  }
  await sequelize.close();
}

run();
