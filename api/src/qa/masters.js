"use strict";
/**
 * Are the models actually WIRED to the masters, or do they just look like it?
 *
 * Every workspace is supposed to read one set of masters: tenants, customers,
 * vendors, drivers, fleet_vehicles. The failure this catches is a module that
 * carries its own private copy of a name instead of a foreign key, or one that
 * holds a key pointing at a row that no longer exists. Both look completely
 * healthy on screen and both are how two screens end up disagreeing about who a
 * customer is.
 *
 * Run: node src/qa/masters.js
 */
require("../env");
const { sequelize, models } = require("../db");
const { testCase, expect, warn, section, report } = require("./runner");

const MASTERS = {
  tenants: "id",
  customers: "id",
  vendors: "id",
  drivers: "id",
  fleet_vehicles: "id",
  vehicle_types: "id",
  admin_users: "id",
};

/**
 * Declared links: model.column → master. Written out rather than inferred,
 * because the point is to check reality against what we INTEND, and an
 * inferred rule would just re-derive whatever the code happens to do.
 */
const LINKS = [
  ["trip_bookings_offline", "vehicle_id", "vehicle_types"],
  ["trip_bookings_offline", "assign_driver_id", "drivers"],
  ["trip_bookings_offline", "assign_vehicle_id", "fleet_vehicles"],
  ["trip_bookings_offline", "visitor_id", "trip_bookings_offline_visitor"],
  ["trip_bookings_offline_payment_settlement", "trip_bookings_offline_id", "trip_bookings_offline"],
  ["booking_history", "trip_id", "trip_bookings_offline"],
  ["drivers", "vendor_id", "vendors"],
  ["drivers", "assigned_vehicle_id", "fleet_vehicles"],
  ["drivers", "fleet_id", "fleets"],
  ["fleet_vehicles", "vendor_id", "vendors"],
  ["fleet_vehicles", "assigned_driver_id", "drivers"],
  ["fleet_vehicles", "vehicle_type_id", "vehicle_types"],
  ["fleet_vehicles", "fleet_id", "fleets"],
  ["customer_contacts", "customer_id", "customers"],
  ["corporate_trips", "client_id", "customers"],
  ["corporate_trips", "driver_id", "drivers"],
  ["corporate_invoices", "client_id", "customers"],
  ["corporate_rate_cards", "client_id", "customers"],
  ["gov_contracts", "customer_id", "customers"],
  ["gov_contracts", "vendor_id", "vendors"],
  ["gov_vehicle_deployments", "contract_id", "gov_contracts"],
  ["gov_vehicle_deployments", "vehicle_id", "fleet_vehicles"],
  ["gov_driver_enrolments", "contract_id", "gov_contracts"],
  ["gov_driver_enrolments", "driver_id", "drivers"],
  ["gov_bills", "contract_id", "gov_contracts"],
  ["gov_bank_guarantees", "contract_id", "gov_contracts"],
  ["gov_logbook_entries", "contract_id", "gov_contracts"],
  ["zoho_invoices", "customer_id", "customers"],
  ["website_outstation_trip_fare", "vehicle_type_id", "vehicle_types"],
  ["website_local_trip_fare", "vehicle_type_id", "vehicle_types"],
  ["website_rental_trip_fare", "vehicle_type_id", "vehicle_types"],
  ["website_local_trip_fare_ranges", "website_local_trip_fare_id", "website_local_trip_fare"],
  ["website_rental_trip_fare_ranges", "website_rental_trip_fare_id", "website_rental_trip_fare"],
  ["entitlements", "tenant_id", "tenants"],
  ["role_grants", "role_id", "roles"],
  ["tenant_subscriptions", "tenant_id", "tenants"],
  ["usage_meters", "tenant_id", "tenants"],
  ["platform_invoices", "tenant_id", "tenants"],
  ["platform_invoice_lines", "invoice_id", "platform_invoices"],
  ["crm_leads", "converted_client_id", "customers"],
  ["crm_quotations", "lead_id", "crm_leads"],
  ["crm_quotation_lines", "quotation_id", "crm_quotations"],
  ["vendor_recons", "vendor_id", "vendors"],
  ["notif_outbox", "tenant_id", "tenants"],
  ["notif_templates", "tenant_id", "tenants"],
  ["notif_rules", "tenant_id", "tenants"],
  ["fare_state_cards", "tenant_id", "tenants"],
  ["documents", "tenant_id", "tenants"],
  // tender management money trail
  ["gov_payment_lines", "contract_id", "gov_contracts"],
  ["gov_payment_lines", "zoho_invoice_id", "zoho_invoices"],
  ["gov_payment_lines", "driver_id", "drivers"],
  ["gov_payment_lines", "vehicle_id", "fleet_vehicles"],
  ["gov_payment_lines", "payout_id", "bank_payouts"],
  ["gov_payment_lines", "receipt_txn_id", "bank_txns"],
  ["bank_txns", "contract_id", "gov_contracts"],
  ["bank_payouts", "driver_id", "drivers"],
  ["bank_payouts", "vendor_id", "vendors"],
  ["bank_payouts", "payment_line_id", "gov_payment_lines"],
];

/** Links keyed by a business code instead of an id: equally valid, checked the same way. */
const CODE_LINKS = [
  ["tenant_subscriptions", "plan_key", "plans", "plan_key"],
];

const q = (sql) => sequelize.query(sql, { type: sequelize.QueryTypes.SELECT });

async function tableExists(t) {
  const r = await q(`SELECT COUNT(*) n FROM information_schema.tables
                     WHERE table_schema = DATABASE() AND table_name = '${t}'`);
  return Number(r[0].n) > 0;
}
async function columnExists(t, c) {
  const r = await q(`SELECT COUNT(*) n FROM information_schema.columns
                     WHERE table_schema = DATABASE() AND table_name='${t}' AND column_name='${c}'`);
  return Number(r[0].n) > 0;
}

async function main() {
  await sequelize.authenticate();
  console.log(`\nZenia Fleets: model / master-data audit\n${"=".repeat(60)}`);

  // ---- every model backed by a real table -------------------------------
  section("Models are backed by real tables");
  const modelNames = Object.keys(models);
  await testCase({
    id: "MOD-01", area: "Models", title: "Every registered model has a table in the database",
    expected: `All ${modelNames.length} models resolve to a table`,
    steps: ["List models from the Sequelize registry", "Check information_schema for each"],
  }, async (c) => {
    const missing = [];
    for (const name of modelNames) {
      const t = models[name].getTableName();
      if (!(await tableExists(typeof t === "string" ? t : t.tableName))) missing.push(name);
    }
    expect(missing.length === 0, `${missing.length} models have no table: ${missing.join(", ")}`, { missing });
    c.actual = `${modelNames.length} models, ${modelNames.length} tables`;
    return { models: modelNames.length };
  });

  await testCase({
    id: "MOD-02", area: "Models", title: "Every tenant-scoped table actually carries tenant_id",
    expected: "No operational table silently missing its tenant column",
    steps: ["Check tenant_id exists on each multi-tenant table"],
  }, async (c) => {
    const shouldHave = [
      "trip_bookings_offline", "trip_bookings_offline_visitor", "drivers", "fleet_vehicles",
      "vendors", "customers", "gov_contracts", "corporate_trips", "entitlements",
      "notif_outbox", "fare_state_cards", "zoho_invoices", "documents",
    ];
    const missing = [];
    for (const t of shouldHave) if (!(await columnExists(t, "tenant_id"))) missing.push(t);
    expect(missing.length === 0, `missing tenant_id: ${missing.join(", ")}`, { missing });
    c.actual = `${shouldHave.length} tenant-scoped tables all carry tenant_id`;
    return { checked: shouldHave.length };
  });

  // ---- declared links resolve -------------------------------------------
  section("Declared links resolve to master rows");
  for (const [table, col, master] of LINKS) {
    const id = `LNK-${String(LINKS.indexOf([table, col, master]) + 1)}`;
    await testCase({
      id: `LNK-${LINKS.findIndex((l) => l[0] === table && l[1] === col) + 1}`.padEnd(6).trim(),
      area: `Master wiring: ${master}`,
      title: `${table}.${col} → ${master}`,
      expected: `Every non-null ${col} points at a ${master} row that exists`,
      steps: [`LEFT JOIN ${table} to ${master} and count unmatched non-null keys`],
    }, async (c) => {
      if (!(await tableExists(table))) { warn(c, `table ${table} does not exist`); return; }
      if (!(await columnExists(table, col))) { warn(c, `${table} has no column ${col}`); return; }
      if (!(await tableExists(master))) { warn(c, `master table ${master} does not exist`); return; }

      const rows = await q(`
        SELECT COUNT(*) total,
               SUM(t.\`${col}\` IS NOT NULL) linked,
               SUM(t.\`${col}\` IS NOT NULL AND m.id IS NULL) orphans
        FROM \`${table}\` t
        LEFT JOIN \`${master}\` m ON m.id = t.\`${col}\``);
      const { total, linked, orphans } = rows[0];
      expect(Number(orphans) === 0,
        `${orphans} rows point at a ${master} that does not exist`,
        { table, col, master, total: Number(total), linked: Number(linked), orphans: Number(orphans) });

      if (Number(total) > 0 && Number(linked) === 0) {
        warn(c, `${total} rows but NONE are linked to ${master}: the column is never populated`);
        return { total: Number(total), linked: 0 };
      }
      c.actual = `${linked}/${total} rows linked, 0 orphans`;
      return { total: Number(total), linked: Number(linked), orphans: 0 };
    });
  }

  section("Links keyed by a business code");
  for (const [table, col, master, mcol] of CODE_LINKS) {
    await testCase({
      id: `CODE-${CODE_LINKS.findIndex((l) => l[0] === table && l[1] === col) + 1}`,
      area: `Master wiring: ${master}`,
      title: `${table}.${col} → ${master}.${mcol}`,
      expected: `Every ${col} matches a ${master} row`,
      steps: [`JOIN on the code column and count unmatched rows`],
    }, async (c) => {
      const rows = await q(`SELECT COUNT(*) total, SUM(m.id IS NULL) orphans
                            FROM \`${table}\` t LEFT JOIN \`${master}\` m ON m.\`${mcol}\` = t.\`${col}\``);
      const { total, orphans } = rows[0];
      expect(Number(orphans) === 0, `${orphans} rows reference a ${master} that does not exist`, { total, orphans });
      c.actual = `${total} rows, 0 orphans (keyed by ${mcol}, not id)`;
      return { total: Number(total), orphans: 0 };
    });
  }

  section("Links that exist only as free text");
  await testCase({
    id: "TXT-01", area: "Master wiring: fleet_vehicles",
    title: "corporate_trips records its cab as a label, not a link to the fleet master",
    expected: "Either a foreign key to fleet_vehicles, or labels that at least match a real registration number",
    steps: ["corporate_trips has no vehicle_id", "Match vehicle_label against fleet_vehicles.registration_number"],
  }, async (c) => {
    const rows = await q(`SELECT COUNT(*) trips,
        SUM(t.vehicle_label IS NOT NULL AND t.vehicle_label <> '') labelled,
        SUM(v.id IS NOT NULL) matching
      FROM corporate_trips t
      LEFT JOIN fleet_vehicles v ON v.registration_number = t.vehicle_label`);
    const { trips, labelled, matching } = rows[0];
    if (Number(matching) === 0 && Number(labelled) > 0) {
      warn(c, `${labelled} of ${trips} corporate trips name a cab, and NONE of those labels match a vehicle in the fleet master: the corporate workspace is not wired to the vehicle master`);
      return { trips: Number(trips), labelled: Number(labelled), matching: 0 };
    }
    c.actual = `${matching}/${labelled} labels resolve to a real cab`;
    return { trips: Number(trips), labelled: Number(labelled), matching: Number(matching) };
  });

  report({ target: "database", suite: "model / master audit" });
  await sequelize.close();
}

main().catch((e) => { console.error("\nAudit crashed:", e); process.exit(1); });
