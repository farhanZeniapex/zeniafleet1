"use strict";
/**
 * QA-2026-11 Enterprise Core / Finance data repairs (A6 T22, T34, T15, T39; P1-13, P1-14).
 *
 *   node src/repair/qa-2026-11-core.js            DRY RUN: prints what it would do
 *   node src/repair/qa-2026-11-core.js --apply    writes the safe repairs
 *
 * Checks (report always; APPLY marks what --apply writes):
 *   1. Drivers whose driver_status is not one of the allowed values. APPLY: set "pending"
 *      (a person must look at them before they are assignable again).
 *   2. Vehicles whose veh_status is not allowed. APPLY: set "inactive".
 *   3. Vehicles with seats <= 0. APPLY: set seats NULL (unknown, rather than negative).
 *   4. Duplicate driver phones inside one company (report: a person must pick the owner).
 *   5. Bank lines matched to a record that does not exist in the company. APPLY: unmatch
 *      (recon_note keeps "qa-2026-11-core: target missing").
 *   6. Records matched to more than one bank line (report: a person must keep one).
 *   7. Issued tax invoices at 0% GST to a GST-registered, non-RCM client (report: needs a
 *      credit note and a re-issue, never an edit).
 *   8. The audit_log table. APPLY: create it if missing.
 *
 * Idempotent: a second --apply finds nothing left to write. Local only.
 */
require("../env");
const { sequelize } = require("../db");

const APPLY = process.argv.includes("--apply");
const TAG = "qa-2026-11-core";
const q = (sql, replacements = {}) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
const x = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const line = (s = "") => console.log(s);
const DRIVER = ["active", "pending", "on_leave", "blocked", "inactive"];
const VEHICLE = ["active", "maintenance", "retired", "inactive"];
const TARGET = {
  receipt: ["corporate_receipts", ""], trip_in: ["corporate_trip_payments", "AND t.direction = 'in'"],
  payout: ["corporate_trip_payments", "AND t.direction <> 'in'"], expense_pay: ["fin_expense_payments", ""],
  wallet: ["driver_wallet_txns", ""],
};

async function main() {
  line(`${APPLY ? "APPLY" : "DRY RUN"}: ${TAG}`);

  const d1 = await q(`SELECT id, tenant_id, name, driver_status FROM drivers WHERE driver_status IS NULL OR driver_status NOT IN (:s)`, { s: DRIVER });
  line(`1. drivers with a bad status: ${d1.length}${d1.length ? "  " + d1.slice(0, 10).map((r) => `#${r.id} "${r.driver_status}"`).join(", ") : ""}`);
  if (APPLY && d1.length) await x(`UPDATE drivers SET driver_status = 'pending', updated_at = NOW() WHERE id IN (:ids)`, { ids: d1.map((r) => r.id) });

  const v1 = await q(`SELECT id, tenant_id, registration_number, veh_status FROM fleet_vehicles WHERE veh_status IS NULL OR veh_status NOT IN (:s)`, { s: VEHICLE });
  line(`2. vehicles with a bad status: ${v1.length}${v1.length ? "  " + v1.slice(0, 10).map((r) => `#${r.id} ${r.registration_number} "${r.veh_status}"`).join(", ") : ""}`);
  if (APPLY && v1.length) await x(`UPDATE fleet_vehicles SET veh_status = 'inactive', updated_at = NOW() WHERE id IN (:ids)`, { ids: v1.map((r) => r.id) });

  const v2 = await q(`SELECT id, registration_number, seats FROM fleet_vehicles WHERE seats IS NOT NULL AND seats <= 0`);
  line(`3. vehicles with seats <= 0: ${v2.length}${v2.length ? "  " + v2.map((r) => `#${r.id} (${r.seats})`).join(", ") : ""}`);
  if (APPLY && v2.length) await x(`UPDATE fleet_vehicles SET seats = NULL, updated_at = NOW() WHERE id IN (:ids)`, { ids: v2.map((r) => r.id) });

  const d2 = await q(`SELECT tenant_id, RIGHT(REGEXP_REPLACE(phone_number, '[^0-9]', ''), 10) p, COUNT(*) n, GROUP_CONCAT(id ORDER BY id) ids
                        FROM drivers WHERE phone_number IS NOT NULL AND LENGTH(REGEXP_REPLACE(phone_number, '[^0-9]', '')) >= 10
                       GROUP BY tenant_id, p HAVING n > 1`);
  line(`4. duplicate driver phones (report): ${d2.length}${d2.length ? "  " + d2.slice(0, 12).map((r) => `t${r.tenant_id} ******${String(r.p).slice(-4)} -> drivers ${r.ids}`).join("; ") : ""}`);

  let dangling = [];
  for (const [type, [table, extra]] of Object.entries(TARGET)) {
    const rows = await q(`SELECT b.id, b.tenant_id, b.recon_type, b.recon_id FROM bank_txns b
                           LEFT JOIN ${table} t ON t.id = b.recon_id AND t.tenant_id = b.tenant_id ${extra}
                          WHERE b.recon_type = :type AND b.recon_id IS NOT NULL AND t.id IS NULL`, { type });
    dangling = dangling.concat(rows);
  }
  line(`5. bank lines matched to a missing record: ${dangling.length}${dangling.length ? "  " + dangling.slice(0, 10).map((r) => `#${r.id} -> ${r.recon_type} ${r.recon_id}`).join(", ") : ""}`);
  if (APPLY && dangling.length) {
    await x(`UPDATE bank_txns SET recon_type = NULL, recon_id = NULL, recon_note = :note, recon_by = :tag, recon_at = NOW() WHERE id IN (:ids)`,
      { ids: dangling.map((r) => r.id), note: `${TAG}: target missing, unmatched`, tag: TAG });
  }

  const dup = await q(`SELECT tenant_id, recon_type, recon_id, COUNT(*) n, GROUP_CONCAT(id ORDER BY id) ids FROM bank_txns
                        WHERE recon_type IN ('receipt','trip_in','payout','expense_pay','wallet') AND recon_id IS NOT NULL
                        GROUP BY tenant_id, recon_type, recon_id HAVING n > 1`);
  line(`6. records matched to several bank lines (report): ${dup.length}${dup.length ? "  " + dup.slice(0, 10).map((r) => `${r.recon_type} ${r.recon_id} -> lines ${r.ids}`).join("; ") : ""}`);

  const zero = await q(`SELECT i.id, i.tenant_id, i.invoice_no, c.name, c.gstin FROM corporate_invoices i JOIN customers c ON c.id = i.client_id
                         WHERE (i.doc_type = 'tax_invoice' OR i.doc_type IS NULL) AND i.status NOT IN ('draft','cancelled','proforma')
                           AND COALESCE(i.gst, 0) = 0 AND COALESCE(i.rcm, 0) = 0 AND COALESCE(c.rcm, 0) = 0 AND c.gstin IS NOT NULL AND c.gstin <> ''`);
  line(`7. 0% tax invoices to GST-registered clients (report: credit note + re-issue): ${zero.length}${zero.length ? "  " + zero.slice(0, 10).map((r) => `${r.invoice_no} (${r.name})`).join(", ") : ""}`);

  const [[t]] = await sequelize.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'audit_log'");
  line(`8. audit_log table: ${Number(t.n) ? "present" : "missing"}`);
  if (APPLY && !Number(t.n)) { await require("../services/audit").ensureTable(); line("   created audit_log"); }

  line(APPLY ? "Done." : "Dry run only. Re-run with --apply to write.");
}

main().then(() => process.exit(0)).catch((e) => { console.error("ERR", e.message); process.exit(1); });
