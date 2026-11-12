"use strict";
/**
 * Per-trip bill = proforma, and website corporate enquiries open a lead
 * (decisions 2026-11-09).
 *
 * Runs the real /corporate and /website routers in-process against the local
 * database, on a throwaway company (tenant 999911) that is removed at the end.
 * Proves:
 *   - a per-trip bill gets a PF number, never an INV number, and books only the
 *     trip's cost (no revenue, no receivable);
 *   - billing again keeps the same PF number;
 *   - the monthly invoice is the only tax invoice, books the revenue, and the
 *     trip's own posting stays cost-only;
 *   - cancelling that invoice puts the trip back to cost-only, not to revenue;
 *   - a trip that already holds an older INV per-trip number keeps its full posting;
 *   - the trip PDF says PROFORMA INVOICE for a PF number;
 *   - the repair script renumbers an orphan INV per-trip bill to PF and moves
 *     its revenue off the trip;
 *   - the website corporate form opens one lead, and a repeat from the same
 *     mobile adds a note instead of a second lead.
 *
 *   node src/test-proforma-leads.js
 */
require("./env");
const express = require("express");
const { execFileSync } = require("child_process");
const { Op } = require("sequelize");
const { sequelize, models } = require("./db");
const { WEBSITE_TENANT_ID } = require("./services/website-tenant");

const T = 999911;
const PHONE = "9876509911";
let pass = 0, failn = 0;
const ok = (name, cond, detail = "") => { cond ? pass++ : failn++; console.log(`  ${cond ? "ok" : "FAIL"}  ${name}${detail !== "" ? `  (${detail})` : ""}`); };

const journals = async (tripId, type) => models.fin_journals.count({ where: { tenant_id: T, source_type: type, source_id: String(tripId) } });

async function cleanup() {
  const tripIds = (await models.corporate_trips.findAll({ where: { tenant_id: T }, attributes: ["id"], raw: true })).map((r) => r.id);
  const jr = await models.fin_journals.findAll({ where: { tenant_id: T }, attributes: ["id"], raw: true });
  if (jr.length) await models.fin_journal_lines.destroy({ where: { journal_id: { [Op.in]: jr.map((j) => j.id) } } });
  await models.fin_journals.destroy({ where: { tenant_id: T } });
  const invs = await models.corporate_invoices.findAll({ where: { tenant_id: T }, attributes: ["id"], raw: true });
  if (invs.length && models.corporate_invoice_lines) await models.corporate_invoice_lines.destroy({ where: { invoice_id: { [Op.in]: invs.map((i) => i.id) } } });
  await models.corporate_invoices.destroy({ where: { tenant_id: T } });
  if (tripIds.length) await models.corporate_trips.destroy({ where: { id: { [Op.in]: tripIds } } });
  await models.customers.destroy({ where: { tenant_id: T } });
  await models.tenants.destroy({ where: { id: T } });
  const leads = await models.crm_leads.findAll({ where: { tenant_id: WEBSITE_TENANT_ID, phone: { [Op.like]: `%${PHONE}%` } }, attributes: ["id"], raw: true });
  if (leads.length) {
    await models.crm_lead_activities.destroy({ where: { lead_id: { [Op.in]: leads.map((l) => l.id) } } });
    await models.crm_leads.destroy({ where: { id: { [Op.in]: leads.map((l) => l.id) } } });
  }
  await models.trip_bookings_offline_visitor.destroy({ where: { tenant_id: WEBSITE_TENANT_ID, phone_number: PHONE, source: "corporate" } });
}

(async () => {
  await cleanup();
  await models.tenants.create({ id: T, name: "Proforma Test Co", slug: "proformatest", workspaces: ["corporate"], invoice_series: "T", state: "Gujarat" });
  const client = await models.customers.create({ tenant_id: T, name: "Test Client Pvt Ltd", state: "Gujarat" });
  const mkTrip = (code, extra = {}) => models.corporate_trips.create({
    tenant_id: T, client_id: client.id, trip_code: code, status: "completed", service_type: "local", vehicle_class: "Sedan",
    state: "Gujarat", trip_date: "2026-11-05", distance_km: 80, toll: 0, parking: 0, other_charges: 0,
    vendor_cost: 1800, gst_pct: 5, guest_name: "Test Guest", ...extra,
  });

  const app = express();
  app.use(express.json());
  app.use("/corporate", (req, _res, next) => { req.tenantId = T; req.admin = { id: 1, name: "Proforma Test", email: "test@local", is_admin: 1, role: "org_owner" }; req._isAdmin = true; next(); }, require("./routes/corporate"));
  app.use("/website", require("./routes/website"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const type = r.headers.get("content-type") || "";
    return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
  const settle = () => new Promise((r) => setTimeout(r, 400)); // ledger posts are fire-and-forget

  try {
    console.log("per-trip bill = proforma");
    const t1 = await mkTrip("PFT-1");
    const b1 = await call("POST", `/corporate/trips/${t1.id}/bill`, { override_total: 5000 });
    await settle();
    ok("bill succeeds", b1.status === 200, b1.status);
    ok("bill number is a proforma (PF...)", /^PF\d{4}T\d{3}$/.test(b1.body.bill_no || ""), b1.body.bill_no);
    const tenantAfter = await models.tenants.findByPk(T);
    ok("tax-invoice counter untouched", !tenantAfter.invoice_counter, tenantAfter.invoice_counter);
    ok("no trip revenue posted", (await journals(t1.id, "trip_billed")) === 0);
    ok("trip cost accrued", (await journals(t1.id, "trip_cost")) === 1);

    const b1again = await call("POST", `/corporate/trips/${t1.id}/bill`, { override_total: 5200 });
    await settle();
    ok("billing again keeps the same PF number", b1again.body.bill_no === b1.body.bill_no, b1again.body.bill_no);
    ok("still one cost accrual", (await journals(t1.id, "trip_cost")) === 1);

    const pdf = await call("GET", `/corporate/trips/${t1.id}/invoice.pdf`);
    const pdfText = Buffer.isBuffer(pdf.body) ? pdf.body.toString("latin1") : "";
    ok("trip PDF renders", pdf.status === 200 && pdfText.startsWith("%PDF"), pdf.status);
    ok("trip PDF says PROFORMA INVOICE", pdfText.includes("PROFORMA INVOICE"), pdfText.includes("TAX INVOICE") ? "says TAX INVOICE" : "title not found in stream");

    console.log("monthly invoice is the tax invoice");
    const inv = await call("POST", "/corporate/invoices", { client_id: client.id, trip_ids: [t1.id], doc_type: "tax_invoice" });
    await settle();
    const invNo = inv.body.invoice?.invoice_no || inv.body.invoice_no;
    ok("monthly tax invoice issues", inv.status === 200 && /^INV/.test(invNo || ""), `${inv.status} ${invNo || JSON.stringify(inv.body).slice(0, 120)}`);
    const invId = inv.body.invoice?.id;
    ok("invoice books the revenue", invId ? (await models.fin_journals.count({ where: { tenant_id: T, source_type: "invoice", source_id: String(invId) } })) === 1 : false);
    ok("trip posting stays cost-only", (await journals(t1.id, "trip_billed")) === 0 && (await journals(t1.id, "trip_cost")) === 1);
    const t1r = await models.corporate_trips.findByPk(t1.id);
    ok("trip keeps its PF number beside the invoice", /^PF/.test(t1r.bill_no) && t1r.invoice_id === invId, `${t1r.bill_no} / ${t1r.invoice_id}`);

    const cancel = invId ? await call("POST", `/corporate/invoices/${invId}/cancel`, {}) : { status: 0 };
    await settle();
    ok("invoice cancels", cancel.status === 200, cancel.status);
    ok("cancel puts the trip back to cost-only, no revenue", (await journals(t1.id, "trip_billed")) === 0 && (await journals(t1.id, "trip_cost")) === 1);

    console.log("older per-trip tax numbers keep their posting");
    const t2 = await mkTrip("PFT-2", { bill_no: "INV2627T901" });
    const b2 = await call("POST", `/corporate/trips/${t2.id}/bill`, { override_total: 3000 });
    await settle();
    ok("older INV number kept on re-bill", b2.body.bill_no === "INV2627T901", b2.body.bill_no);
    ok("older INV trip still books revenue", (await journals(t2.id, "trip_billed")) === 1);
    const j2 = await models.fin_journals.findOne({ where: { tenant_id: T, source_type: "trip_billed", source_id: String(t2.id) } });
    ok("its journal carries the real bill date, not 2001", String(j2?.date || "").startsWith(new Date().toISOString().slice(0, 4)), j2?.date);

    console.log("repair script");
    const env = { ...process.env, TENANT_ID: String(T) };
    const dry = execFileSync("node", ["src/repair-proforma-bills.js"], { cwd: __dirname + "/..", env }).toString();
    ok("dry run finds the orphan INV bill", dry.includes("PFT-2") && dry.includes("INV2627T901") && dry.includes("Nothing changed"));
    ok("dry run changes nothing", (await models.corporate_trips.findByPk(t2.id)).bill_no === "INV2627T901");
    const applied = execFileSync("node", ["src/repair-proforma-bills.js", "--apply"], { cwd: __dirname + "/..", env }).toString();
    const t2r = await models.corporate_trips.findByPk(t2.id);
    ok("apply renumbers to PF", /^PF/.test(t2r.bill_no), t2r.bill_no);
    ok("withdrawn number kept in the notes", (t2r.close_notes || "").includes("INV2627T901 withdrawn"));
    ok("apply moves revenue off the trip, keeps cost", (await journals(t2.id, "trip_billed")) === 0 && (await journals(t2.id, "trip_cost")) === 1);
    ok("apply lists the number for GSTR-1", applied.includes("report as cancelled") && applied.includes("INV2627T901"));
    const again = execFileSync("node", ["src/repair-proforma-bills.js", "--apply"], { cwd: __dirname + "/..", env }).toString();
    ok("repair is idempotent", again.includes(": 0"), again.split("\n")[0]);

    console.log("website corporate form opens a lead");
    const before = await models.crm_leads.count({ where: { tenant_id: WEBSITE_TENANT_ID } });
    const f1 = await call("POST", "/website/business_inquiry", { name: "Riya Shah", phone: PHONE, email: "riya@acme.test", company: "Acme Pharma", services: ["Employee Transport", "Airport Transfers"], utm_campaign: "corp-test" });
    ok("form still answers ok", f1.status === 200, f1.status);
    const lead = await models.crm_leads.findOne({ where: { tenant_id: WEBSITE_TENANT_ID, phone: PHONE }, order: [["id", "DESC"]] });
    ok("lead created in Corporate > Leads", !!lead && lead.company === "Acme Pharma" && lead.status === "new" && lead.source === "Website", lead ? `${lead.code} ${lead.company}` : "none");
    ok("lead carries services as a list", Array.isArray(lead?.services) && lead.services.length === 2, JSON.stringify(lead?.services));
    ok("lead has its first activity", (await models.crm_lead_activities.count({ where: { lead_id: lead?.id || 0 } })) === 1);
    const f2 = await call("POST", "/website/business_inquiry", { name: "Riya Shah", phone: "+91 98765 09911", company: "Acme Pharma" });
    ok("repeat from the same mobile does not duplicate", f2.status === 200 && (await models.crm_leads.count({ where: { tenant_id: WEBSITE_TENANT_ID } })) === before + 1);
    ok("repeat adds a note to the open lead", (await models.crm_lead_activities.count({ where: { lead_id: lead?.id || 0 } })) === 2);
  } finally {
    server.close();
    await cleanup();
    await sequelize.close();
  }
  console.log(`\n${pass} passed, ${failn} failed`);
  process.exit(failn ? 1 : 0);
})().catch(async (e) => { console.error("TEST CRASHED:", e); try { await cleanup(); await sequelize.close(); } catch (_) {} process.exit(1); });
