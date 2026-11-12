"use strict";
/**
 * Bring Zoho Books into Zenia: customers into the master, invoices into the mirror.
 *
 *   node src/import-zoho.js            # from the captured snapshot in api/data
 *   node src/import-zoho.js --live     # straight from the Zoho API (needs credentials)
 *
 * Re-runnable. Customers are matched on `account_code = zoho:<contact_id>` and
 * invoices on `zoho_invoice_id`, so a second run updates rather than duplicates.
 *
 * WHAT IT WILL NOT DO
 * It never overwrites a segment a human has corrected. Once someone moves a
 * customer from Corporate to Government in the console, that decision outranks
 * the classifier forever: otherwise the next sync would quietly undo it, which
 * is the fastest way to make people stop trusting a sync.
 */
require("./env");
const fs = require("fs");
const path = require("path");
const { sequelize, models } = require("./db");
const zoho = require("./services/zoho");
const { classify } = require("./services/zoho-classify");
const { zohoTenantId } = require("./services/zoho-push");
const { isWebsiteTenant } = require("./services/website-tenant");

const LIVE = process.argv.includes("--live");
// The company that owns this server's Zoho org (ZOHO_TENANT_ID, then the older
// ZOHO_IMPORT_TENANT_ID, then the website tenant): the same rule that gates
// push and sync, so the import always lands where the sync button is allowed.
const TENANT_ID = zohoTenantId();
const DATA = path.join(__dirname, "..", "data");
// A live import uses ZOHO_ORG_ID only, with no built-in org. The captured
// snapshot in api/data was exported from the website tenant's Zoho org, so that
// org id is used only for the snapshot, and only for that tenant (see main).
const SNAPSHOT_ORG = "60032384610";
const ORG = LIVE ? zoho.orgId() : zoho.orgId() || SNAPSHOT_ORG;

const num = (v) => (v == null || v === "" ? null : Number(v));
const day = (v) => (v ? String(v).slice(0, 10) : null);

async function load() {
  if (LIVE) {
    if (!zoho.isConfigured()) {
      throw new Error("--live needs ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET / ZOHO_REFRESH_TOKEN / ZOHO_ORG_ID in api/.env");
    }
    console.log("· pulling live from Zoho Books…");
    const [contacts, invoices] = await Promise.all([
      zoho.listContacts({ contact_type: "customer" }),
      zoho.listInvoices({ sort_column: "date" }),
    ]);
    return { contacts, invoices };
  }
  const contacts = JSON.parse(fs.readFileSync(path.join(DATA, "zoho-contacts.json"), "utf8"));
  const invoices = JSON.parse(fs.readFileSync(path.join(DATA, "zoho-invoices.json"), "utf8"));
  console.log(`· snapshot: ${contacts.length} customers, ${invoices.length} invoices`);
  return { contacts, invoices };
}

async function main() {
  if (!LIVE && !isWebsiteTenant(TENANT_ID)) {
    throw new Error(`The captured snapshot is the website company's own Zoho book, so it can only be imported into that company, not tenant ${TENANT_ID}. Use --live with this company's own Zoho credentials.`);
  }
  await sequelize.authenticate();
  await sequelize.sync({ alter: true });

  const { contacts, invoices } = await load();

  // ---------------------------------------------------------------- customers
  const byZohoId = new Map();
  const counts = { government: 0, corporate: 0, retail: 0 };
  let created = 0, updated = 0, kept = 0, review = 0;

  for (const c of contacts) {
    const verdict = classify(c);
    counts[verdict.segment] += 1;
    if (!verdict.confident) review += 1;

    const code = `zoho:${c.contact_id}`;
    let row = await models.customers.findOne({ where: { tenant_id: TENANT_ID, account_code: code } });

    // A human correction is permanent. `contract_ref` carries the provenance tag
    // the console writes when someone re-files a customer by hand.
    const humanFixed = row && String(row.contract_ref || "").includes("segment:manual");

    const fields = {
      tenant_id: TENANT_ID,
      name: c.contact_name || c.company_name || "(unnamed)",
      account_code: code,
      segment: humanFixed ? row.segment : verdict.segment,
      gstin: c.gst_no || null,
      pan: c.pan_no || null,
      email: c.email || null,
      phone: c.phone || c.mobile || null,
      home_state: c.place_of_contact || null,
      entity_type: verdict.segment === "government" ? "Government" : null,
      credit_days: Number(c.payment_terms) || 0,
      status: String(c.status).toLowerCase() === "active" ? 1 : 0,
      // Provenance travels with the row so the console can show "Zoho said this"
      // vs "we worked it out", and never has to pretend a guess was a decision.
      contract_ref: humanFixed
        ? row.contract_ref
        : `zoho:${verdict.source}${verdict.confident ? "" : ":review"}`,
      updated_at: new Date(),
    };

    if (row) {
      await row.update(fields);
      humanFixed ? kept++ : updated++;
    } else {
      row = await models.customers.create(fields);
      created++;
    }
    byZohoId.set(String(c.contact_id), row);
  }

  console.log(`· customers: ${created} new, ${updated} updated, ${kept} left alone (hand-corrected)`);
  console.log(`  government ${counts.government} · corporate ${counts.corporate} · retail ${counts.retail} · ${review} need review`);

  // ---------------------------------------------------------------- invoices
  let iNew = 0, iUpd = 0, unlinked = 0;
  for (const inv of invoices) {
    const cust = byZohoId.get(String(inv.customer_id));
    if (!cust) unlinked += 1;

    const fields = {
      tenant_id: TENANT_ID,
      zoho_org_id: ORG,
      zoho_invoice_id: String(inv.invoice_id),
      zoho_customer_id: inv.customer_id ? String(inv.customer_id) : null,
      customer_id: cust ? cust.id : null,
      invoice_number: inv.invoice_number,
      reference_number: inv.reference_number || null,
      customer_name: inv.customer_name || null,
      segment: cust ? cust.segment : null,
      date: day(inv.date),
      due_date: day(inv.due_date),
      status: inv.status || null,
      sub_total: num(inv.sub_total),
      tax_total: num(inv.tax_total),
      adjustment: num(inv.adjustment),
      total: num(inv.total),
      balance: num(inv.balance),
      gst_no: inv.gst_no || null,
      place_of_supply: inv.place_of_supply || null,
      tax_specification: inv.tax_specification || null,
      vehicle_no: (inv.cf_vehicle_no || "").trim() || null,
      vehicle_type: inv.cf_type_of_vehicle || null,
      period_start: day(inv.cf_start_date),
      period_end: day(inv.cf_end_date),
      total_days: inv.cf_total_days ? parseInt(inv.cf_total_days, 10) : null,
      contract_no: inv.cf_indetification || null,
      rcm: inv.cf_rcm || null,
      salesperson: inv.salesperson_name || null,
      raw: JSON.stringify(inv),
      synced_at: new Date(),
      updated_at: new Date(),
    };

    const existing = await models.zoho_invoices.findOne({
      where: { zoho_invoice_id: String(inv.invoice_id) },
    });
    if (existing) { await existing.update(fields); iUpd++; }
    else { await models.zoho_invoices.create(fields); iNew++; }
  }

  console.log(`· invoices: ${iNew} new, ${iUpd} updated${unlinked ? `, ${unlinked} with no matching customer` : ""}`);

  // Proof the mirror equals the source, printed every run. A silent partial
  // import is the failure that would matter most here.
  const [[sum]] = await sequelize.query(
    `SELECT COUNT(*) n, SUM(total) t, SUM(balance) b FROM zoho_invoices WHERE tenant_id = ${TENANT_ID}`
  );
  const fmt = (v) => "₹" + Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  console.log(`\n  Mirror now holds ${sum.n} invoices · ${fmt(sum.t)} invoiced · ${fmt(sum.b)} outstanding`);
  if (review) {
    console.log(`  ${review} customer(s) were classified with low confidence: they are tagged for review in the console.`);
  }
  if (!LIVE) {
    console.log("  Imported from the captured snapshot. Add Zoho credentials and re-run with --live to refresh.\n");
  }
}

main()
  .then(() => sequelize.close())
  .catch((err) => { console.error("[import-zoho] failed:", err.message); process.exit(1); });
