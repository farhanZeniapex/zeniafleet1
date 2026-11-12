"use strict";
/**
 * ONE-TIME REPAIR (2026-11-09): per-trip bills become proformas.
 *
 * Before the decision, the per-trip "Bill" button gave a trip a number from the
 * TAX-INVOICE series (INV2627C002 ...) without creating an invoice document, so
 * those numbers are not in the invoice register, GSTR-1 or the Zoho push, and
 * some of the same trips were also put on a monthly invoice (two numbers for
 * one trip). This script finds those trips and, with --apply:
 *
 *   1. renumbers the trip's bill to the proforma series (PF...), keeping the
 *      withdrawn INV number in close_notes;
 *   2. moves the trip's own revenue posting off the ledger (an unlocked
 *      trip_billed journal is replaced by its cost-only accrual). A trip that is
 *      already on a monthly tax invoice gets its revenue from that invoice;
 *      one that is not will get it from the next monthly invoice;
 *   3. prints the withdrawn INV numbers, to be reported as cancelled in the
 *      GSTR-1 documents summary.
 *
 * Without --apply it only reports. Locked (filed) journals are never touched.
 *
 *   node src/repair-proforma-bills.js            dry run, tenant 1
 *   node src/repair-proforma-bills.js --apply    make the changes
 *   TENANT_ID=5 node src/repair-proforma-bills.js
 */
require("./env");
const { Op } = require("sequelize");
const { sequelize, models } = require("./db");
const ledger = require("./services/ledger");
const invoiceNo = require("./services/invoice-no");

const APPLY = process.argv.includes("--apply");
const TENANT = Number(process.env.TENANT_ID || 1);
const today = new Date().toISOString().slice(0, 10);

(async () => {
  const trips = await models.corporate_trips.findAll({
    where: { tenant_id: TENANT, bill_no: { [Op.like]: "INV%" } }, order: [["id", "ASC"]],
  });
  const registered = new Set((await models.corporate_invoices.findAll({
    where: { tenant_id: TENANT, invoice_no: { [Op.in]: trips.map((t) => t.bill_no) } },
    attributes: ["invoice_no"], raw: true,
  })).map((r) => r.invoice_no));
  const targets = trips.filter((t) => !registered.has(t.bill_no));

  console.log(`${APPLY ? "APPLY" : "DRY RUN"} · tenant ${TENANT} · per-trip INV bills without an invoice document: ${targets.length}`);
  if (!targets.length) { await sequelize.close(); return; }

  const withdrawn = [];
  for (const t of targets) {
    const oldNo = t.bill_no;
    const inv = t.invoice_id ? await models.corporate_invoices.findOne({ where: { id: t.invoice_id, tenant_id: TENANT } }) : null;
    const onTaxInvoice = !!inv && ["tax_invoice", "bill_of_supply"].includes(inv.doc_type) && !["cancelled", "draft"].includes(inv.status);
    const client = await models.customers.findOne({ where: { id: t.client_id }, attributes: ["name"] });
    const billed = await models.fin_journals.findOne({ where: { tenant_id: TENANT, source_type: "trip_billed", source_id: String(t.id) } });
    const total = Number(t.final_client_billing ?? t.client_billing) || 0;

    let plan;
    if (billed && billed.locked) plan = "journal locked (filed period): renumber only, ledger left as is";
    else if (billed) plan = onTaxInvoice ? "remove leftover trip revenue (invoice already books it), keep cost" : "remove trip revenue until the monthly invoice, keep cost";
    else plan = "ledger already right (no trip revenue posted)";

    console.log(`- ${t.trip_code} · ${client?.name || "client " + t.client_id} · ${t.bill_no} · Rs ${total} + GST ${t.gst_pct ?? 5}% · status ${t.status}`
      + ` · ${onTaxInvoice ? `on tax invoice ${inv.invoice_no}` : inv ? `on ${inv.doc_type} ${inv.invoice_no} (${inv.status})` : "not on any invoice"}`
      + ` · ${plan}`);

    withdrawn.push(oldNo);
    if (!APPLY) continue;

    const pf = (await invoiceNo.nextDocNo(TENANT, "proforma", t.billed_at || new Date())).invoice_no;
    const reason = `${today}: per-trip number ${oldNo} withdrawn (per-trip bills are proformas); now ${pf}.`
      + (onTaxInvoice ? ` Tax invoice: ${inv.invoice_no}.` : " Tax invoice: next monthly invoice.");
    await t.update({ bill_no: pf, close_notes: [t.close_notes, reason].filter(Boolean).join(" | "), updated_at: new Date() });
    if (billed && !billed.locked) {
      await models.fin_journal_lines.destroy({ where: { journal_id: billed.id } });
      await billed.destroy();
      await ledger.postTripCost(TENANT, t, "repair-proforma-bills");
    }
    console.log(`    -> ${pf}`);
  }

  console.log("");
  console.log(`Withdrawn tax-invoice numbers (report as cancelled in the GSTR-1 documents summary): ${withdrawn.join(", ")}`);
  if (!APPLY) console.log("Nothing changed. Run again with --apply to make these changes.");
  await sequelize.close();
})().catch(async (e) => { console.error("FAILED:", e.message); try { await sequelize.close(); } catch (_) {} process.exit(1); });
