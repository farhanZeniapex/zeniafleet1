"use strict";
/**
 * Push a finalized Zenia invoice into Zoho Books: as a DRAFT.
 *
 * WHY A DRAFT. Zoho is the statutory book. A draft creates the customer, the
 * line items, our number (as reference_number) and the date: i.e. it kills the
 * double data-entry: but posts nothing to GST until a human opens it in Zoho,
 * confirms the tax (which Zoho suggests from the contact's GST treatment +
 * place of supply) and approves. Getting GST tax_ids wrong in the filing book is
 * far worse than one extra click, so the human stays in the loop for that step.
 *
 * TWO GATES. Nothing pushes unless (a) Zoho creds are on the server AND (b) the
 * caller is allowed: auto-push on finalize requires ZOHO_PUSH_ENABLED=true; the
 * manual "Push to Zoho" button forces past that flag (but still needs creds), so
 * the office can test-push one invoice before turning the automatic path on.
 *
 * BEST EFFORT. Every failure is caught and returned as a status string: a Zoho
 * outage must never stop an invoice being raised in Zenia.
 */
const zoho = require("./zoho");
const { WEBSITE_TENANT_ID } = require("./website-tenant");

/**
 * ONE ZOHO ORG PER SERVER. The ZOHO_* credentials on this server belong to one
 * company: ZOHO_TENANT_ID (the older ZOHO_IMPORT_TENANT_ID name is still read),
 * else the website tenant. Only that company may push to or sync from Zoho;
 * every other company is refused, so its invoices never land in that book.
 */
const ZOHO_OTHER_COMPANY =
  "Zoho Books is connected for another company on this server. Ask ZeniaFleets support to connect your own Zoho account.";

function zohoTenantId() {
  for (const k of ["ZOHO_TENANT_ID", "ZOHO_IMPORT_TENANT_ID"]) {
    // The .env loader keeps quotes, so strip them before reading the number.
    const n = Number(String(process.env[k] ?? "").replace(/["'\s]/g, ""));
    if (Number.isInteger(n) && n > 0) return n;
  }
  return WEBSITE_TENANT_ID;
}
const isZohoTenant = (tenantId) => tenantId != null && Number(tenantId) === zohoTenantId();

const pushable = (invoice) => ["tax_invoice", "bill_of_supply"].includes(invoice.doc_type);

/** The Zoho contact id: from the import link, else found by name, else created. */
async function resolveContactId(customer) {
  const ac = String(customer.account_code || "");
  if (/^zoho:/.test(ac)) return ac.slice(5);

  try {
    const hits = await zoho.searchContacts(customer.name);
    const want = customer.name.trim().toLowerCase();
    const exact = hits.find((c) => (c.contact_name || "").trim().toLowerCase() === want) || hits[0];
    if (exact) {
      await customer.update({ account_code: `zoho:${exact.contact_id}` }).catch(() => {});
      return exact.contact_id;
    }
  } catch { /* fall through and create one */ }

  const c = await zoho.createContact({
    contact_name: customer.name,
    company_name: customer.name,
    ...(customer.gstin
      ? { gst_no: customer.gstin, gst_treatment: "business_gst" }
      : { gst_treatment: "consumer" }),
    ...(customer.home_state ? { place_of_contact: customer.home_state } : {}),
  });
  await customer.update({ account_code: `zoho:${c.contact_id}` }).catch(() => {});
  return c.contact_id;
}

/**
 * @returns { pushed, status, zoho_invoice_id?, zoho_number?, error? }
 *   status: not_configured | disabled | skipped | pushed | error
 *   A company that does not own this server's Zoho org gets status "skipped"
 *   with reason "other_company" and a plain message, and nothing is sent.
 */
async function pushInvoice(invoice, lines, customer, opts = {}) {
  if (!isZohoTenant(invoice && invoice.tenant_id)) {
    return { pushed: false, status: "skipped", reason: "other_company", message: ZOHO_OTHER_COMPANY };
  }
  if (!zoho.isConfigured()) return { pushed: false, status: "not_configured" };
  if (!opts.force && process.env.ZOHO_PUSH_ENABLED !== "true") return { pushed: false, status: "disabled" };
  if (!pushable(invoice)) return { pushed: false, status: "skipped" };
  if (!customer) return { pushed: false, status: "error", error: "No customer on the invoice" };

  try {
    const customerId = await resolveContactId(customer);

    const line_items = (lines || [])
      .filter((l) => (l.amount || 0) !== 0)
      .map((l) => ({
        name: (l.description || "Cab hire").slice(0, 100),
        rate: Math.round((l.amount || 0) * 100) / 100,
        quantity: 1,
        hsn_or_sac: l.sac || invoice.sac || "9964",
      }));
    if (!line_items.length) {
      line_items.push({ name: "Cab hire", rate: invoice.subtotal || 0, quantity: 1, hsn_or_sac: invoice.sac || "9964" });
    }

    // Draft: reference_number carries OUR number so the two books reconcile; the
    // contact's GST treatment drives the tax Zoho suggests on approval.
    const created = await zoho.createInvoice({
      customer_id: customerId,
      reference_number: invoice.invoice_no,
      date: invoice.invoice_date,
      line_items,
      notes: [
        invoice.period_label ? `Period: ${invoice.period_label}` : "",
        invoice.notes || "",
        `Raised in Zenia Fleets as ${invoice.invoice_no}: confirm GST and approve.`,
      ].filter(Boolean).join("\n"),
    });

    return {
      pushed: true, status: "pushed",
      zoho_invoice_id: String(created.invoice_id),
      zoho_number: created.invoice_number || invoice.invoice_no,
    };
  } catch (err) {
    return { pushed: false, status: "error", error: String(err && err.message || "push failed").slice(0, 240) };
  }
}

module.exports = { pushInvoice, pushable, zohoTenantId, isZohoTenant, ZOHO_OTHER_COMPANY };
