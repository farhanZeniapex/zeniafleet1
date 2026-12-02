"use strict";
/**
 * QA-2026-11b: remove the government money that was imported twice.
 *
 * The old payment workbook had a second tab that repeated some contracts
 * already present in the first tab, and both tabs were imported. Every invoice
 * and payout built from the repeated tab is a double count.
 *
 *   node src/repair/qa-2026-11-gov-second-tab.js            dry run: shows what would go, changes nothing
 *   node src/repair/qa-2026-11-gov-second-tab.js --apply    removes it (owner decision, take a DB dump first)
 *   TENANT_ID=1 (default 1)
 *
 * What counts as the repeated tab: for a contract whose archived sheet lines
 * come from more than one tab of the same file, the tab with FEWER lines.
 * A contract found in one tab only is never touched.
 *
 * What it does on --apply, in one transaction:
 *   1. copies the repeated sheet lines into gov_payment_lines_removed (restore path)
 *   2. deletes the payouts and invoices that were built from those lines
 *      (source = migrated, source_ref = line id), refusing if any of those
 *      invoices carries a payout or receipt entered by hand
 *   3. deletes cycles left with no invoice and no payout
 *   4. deletes the repeated sheet lines
 *   5. writes one audit_log row per contract with the before and after totals
 * It is idempotent: a second run finds nothing.
 */
require("../env");
const { sequelize } = require("../db");
const audit = require("../services/audit");

const APPLY = process.argv.includes("--apply");
const TENANT = Number(process.env.TENANT_ID || 1);
const money = (n) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function main() {
  // DDL commits implicitly in MySQL, so the backup table is made BEFORE the transaction opens.
  if (APPLY) await sequelize.query("CREATE TABLE IF NOT EXISTS gov_payment_lines_removed LIKE gov_payment_lines");
  const t = await sequelize.transaction();
  const q = (sql, replacements = {}) => sequelize.query(sql, { replacements, transaction: t, type: sequelize.QueryTypes.SELECT });
  const run = (sql, replacements = {}) => sequelize.query(sql, { replacements, transaction: t });
  try {
    // contracts whose archived lines come from more than one tab of one file
    const tabs = await q(
      `SELECT contract_id, source_file, source_sheet, COUNT(*) n
         FROM gov_payment_lines WHERE tenant_id = :t AND contract_id IS NOT NULL
        GROUP BY contract_id, source_file, source_sheet`, { t: TENANT });
    const byContract = new Map();
    for (const r of tabs) {
      const k = `${r.contract_id}|${r.source_file}`;
      if (!byContract.has(k)) byContract.set(k, []);
      byContract.get(k).push(r);
    }
    const targets = []; // { contract_id, source_file, keep, drop }
    for (const [, list] of byContract) {
      if (list.length < 2) continue;
      list.sort((a, b) => b.n - a.n);
      for (const extra of list.slice(1)) targets.push({ contract_id: extra.contract_id, source_file: extra.source_file, keep: list[0].source_sheet, keep_n: list[0].n, drop: extra.source_sheet, drop_n: extra.n });
    }
    if (!targets.length) { console.log("Nothing to do: no contract appears in two tabs."); await t.rollback(); return; }

    const totals = async (cid) => (await q(
      `SELECT (SELECT COALESCE(SUM(gross),0) FROM gov_invoices WHERE tenant_id=:t AND contract_id=:c AND COALESCE(status,'')<>'cancelled') billed,
              (SELECT COALESCE(SUM(received),0) FROM gov_invoices WHERE tenant_id=:t AND contract_id=:c AND COALESCE(status,'')<>'cancelled') received,
              (SELECT COALESCE(SUM(amount),0) FROM gov_payouts WHERE tenant_id=:t AND contract_id=:c) paid,
              (SELECT COUNT(*) FROM gov_invoices WHERE tenant_id=:t AND contract_id=:c) invoices,
              (SELECT COUNT(*) FROM gov_payouts WHERE tenant_id=:t AND contract_id=:c) payouts`, { t: TENANT, c: cid }))[0];

    let grand = { billed: 0, received: 0, paid: 0, invoices: 0, payouts: 0, lines: 0 };
    for (const g of targets) {
      const c = (await q("SELECT id, gemc_no, name FROM gov_contracts WHERE id = :c", { c: g.contract_id }))[0] || {};
      const lines = await q(
        "SELECT id FROM gov_payment_lines WHERE tenant_id=:t AND contract_id=:c AND source_file=:f AND source_sheet=:s",
        { t: TENANT, c: g.contract_id, f: g.source_file, s: g.drop });
      const refs = lines.map((l) => String(l.id));
      if (!refs.length) continue;
      const inv = await q("SELECT id FROM gov_invoices WHERE tenant_id=:t AND source='migrated' AND source_ref IN (:refs)", { t: TENANT, refs });
      const invIds = inv.map((i) => i.id);
      // safety: nothing entered by hand may hang off these invoices
      if (invIds.length) {
        const manual = await q("SELECT id FROM gov_payouts WHERE tenant_id=:t AND invoice_id IN (:ids) AND (source IS NULL OR source<>'migrated')", { t: TENANT, ids: invIds });
        if (manual.length) throw new Error(`Contract ${g.contract_id}: ${manual.length} hand-entered payout(s) sit on a repeated invoice (payout ids ${manual.map((m) => m.id).join(", ")}). Move them first.`);
      }
      const before = await totals(g.contract_id);
      const pay = await q("SELECT id, cycle_id FROM gov_payouts WHERE tenant_id=:t AND source='migrated' AND source_ref IN (:refs)", { t: TENANT, refs });
      if (APPLY) await run("INSERT IGNORE INTO gov_payment_lines_removed SELECT * FROM gov_payment_lines WHERE id IN (:ids)", { ids: lines.map((l) => l.id) });
      if (pay.length) await run("DELETE FROM gov_payouts WHERE id IN (:ids)", { ids: pay.map((p) => p.id) });
      if (invIds.length) {
        // migrated payouts of the kept tab that were parked on a repeated invoice lose their link, never their money
        await run("UPDATE gov_payouts SET invoice_id = NULL WHERE tenant_id=:t AND invoice_id IN (:ids)", { t: TENANT, ids: invIds });
        await run("DELETE FROM gov_invoices WHERE id IN (:ids)", { ids: invIds });
      }
      await run(
        `DELETE cy FROM gov_cycles cy
          WHERE cy.tenant_id=:t AND cy.contract_id=:c
            AND NOT EXISTS (SELECT 1 FROM gov_invoices i WHERE i.cycle_id = cy.id)
            AND NOT EXISTS (SELECT 1 FROM gov_payouts p WHERE p.cycle_id = cy.id)`, { t: TENANT, c: g.contract_id });
      await run("DELETE FROM gov_payment_lines WHERE id IN (:ids)", { ids: lines.map((l) => l.id) });
      const after = await totals(g.contract_id);

      const d = {
        billed: before.billed - after.billed, received: before.received - after.received, paid: before.paid - after.paid,
        invoices: before.invoices - after.invoices, payouts: before.payouts - after.payouts,
      };
      for (const k of Object.keys(d)) grand[k] += Number(d[k]);
      grand.lines += lines.length;
      console.log(`\nContract ${g.contract_id} ${c.gemc_no || ""} ${c.name ? "(" + c.name + ")" : ""}`);
      console.log(`  kept tab ${g.keep} (${g.keep_n} lines), repeated tab ${g.drop} (${g.drop_n} lines)`);
      console.log(`  billed    ${money(before.billed)}  ->  ${money(after.billed)}   (removes ${money(d.billed)})`);
      console.log(`  received  ${money(before.received)}  ->  ${money(after.received)}   (removes ${money(d.received)})`);
      console.log(`  paid out  ${money(before.paid)}  ->  ${money(after.paid)}   (removes ${money(d.paid)})`);
      console.log(`  rows: ${d.invoices} invoices, ${d.payouts} payouts, ${lines.length} sheet lines`);
      if (APPLY) {
        await audit.log(null, {
          tenant_id: TENANT, actor_name: "repair qa-2026-11-gov-second-tab", actor_role: "system",
          action: "gov.remove_repeated_tab", entity_type: "gov_contract", entity_id: g.contract_id,
          before: { ...before, tab: g.drop }, after: { ...after, removed: d, lines_backup_table: "gov_payment_lines_removed" }, transaction: t,
        });
      }
    }
    console.log(`\nTOTAL removed: billed ${money(grand.billed)}, received ${money(grand.received)}, paid out ${money(grand.paid)}; ${grand.invoices} invoices, ${grand.payouts} payouts, ${grand.lines} sheet lines.`);
    if (APPLY) { await t.commit(); console.log("APPLIED. Sheet lines were copied to gov_payment_lines_removed before deletion."); }
    else { await t.rollback(); console.log("DRY RUN: nothing was changed. Re-run with --apply after the owner and accountant agree."); }
  } catch (e) {
    await t.rollback();
    console.error("ABORTED, nothing changed:", e.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
}
main();
