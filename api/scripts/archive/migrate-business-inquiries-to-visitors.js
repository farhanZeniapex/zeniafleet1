"use strict";
/**
 * Fold the old Business Inquiries into the Visitors queue.
 *
 * Corporate/B2B "get a quote" leads used to live in their own `business_inquiries`
 * table with a separate console page. That page is gone: every website enquiry
 * now shares one follow-up queue (the Visitors screen). This copies each existing
 * business_inquiries row into `trip_bookings_offline_visitor` as a source=corporate
 * lead, mirroring exactly what the /website/business_inquiry handler now writes
 * for new submissions.
 *
 * Idempotent: a `moved_to_visitor_id` marker on each source row means a re-run
 * (every deploy) moves only rows not already moved. The old table is kept as-is
 * for the record: nothing is deleted.
 */
require("./env");
const { sequelize, models } = require("./db");
const S = sequelize.Sequelize;
const q = sequelize.getQueryInterface();

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-business-inquiries-to-visitors] starting");

  const desc = await q.describeTable("business_inquiries").catch(() => null);
  if (!desc) { console.log("  business_inquiries table absent: nothing to move"); await sequelize.close(); return; }

  await addColumnIfMissing("business_inquiries", "moved_to_visitor_id", { type: S.INTEGER, allowNull: true });

  const pending = await models.business_inquiries.findAll({
    where: { moved_to_visitor_id: null }, order: [["id", "ASC"]],
  });
  let moved = 0;
  for (const bi of pending) {
    const b = bi.payload_json || {};
    const phone = bi.phone_number || b.phone || b.mobile || b.phoneNo || b.phone_number || null;
    const company = bi.company_name || b.company || b.company_name || null;
    const contact = bi.contact_name || b.name || b.fullName || b.firstName || null;
    const email = bi.email || b.email || b.companyEmail || null;
    const services = Array.isArray(b.services) ? b.services.filter(Boolean).join(", ") : (b.services || "");
    const note = [company && `Company: ${company}`, services && `Services: ${services}`,
      b.location && `Location: ${b.location}`, b.employeeVolume && `Employees: ${b.employeeVolume}`,
      b.requirements, bi.message].filter(Boolean).join(" · ") || null;

    const [first_name, ...rest] = String(contact || company || "").trim().split(/\s+/);
    const v = await models.trip_bookings_offline_visitor.create({
      tenant_id: bi.tenant_id || 1,
      trip_type: "0",
      first_name: first_name || company || "Corporate lead",
      last_name: rest.join(" ") || null,
      email,
      phone_number: phone || "",
      pickup_address: company || "Corporate enquiry",
      drop_address: null,
      source: "corporate",
      reason: note,
      // status maps the old 2=contacted onto the visitor's 2=team reached out.
      status: bi.status === 2 ? 2 : 1,
      created_at: bi.created_at || new Date(),
      updated_at: new Date(),
    });
    await bi.update({ moved_to_visitor_id: v.id });
    moved++;
  }
  console.log(`  = moved ${moved} business inquiry(ies) into the Visitors queue (${pending.length ? "" : "already up to date"})`);
  console.log("[migrate-business-inquiries-to-visitors] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-business-inquiries-to-visitors] FAILED", err); process.exit(1); });
