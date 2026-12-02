"use strict";
/**
 * PERFORMANCE INDEXES for the one platform, sized for large data.
 *
 * Every index here answers a filter the app really runs, found in three places
 * (26 Oct 2026): the live admin server's query statistics (performance_schema
 * digests with no index used), the full local test run with MySQL's
 * "queries not using indexes" log, and a scan of the code's where-clauses.
 *
 * Safe on a live database:
 *   - each index is added ONLINE (ALGORITHM=INPLACE, LOCK=NONE), so the table
 *     stays readable and writable while it builds;
 *   - an index whose exact column list already exists (under any name) is
 *     skipped, as is any table or column this server does not have;
 *   - idempotent: run it on every deploy.
 *
 * Also adds phone_last10, a VIRTUAL generated column (last 10 digits of
 * phone_number) on the two booking tables, so "this rider's bookings" is an
 * index lookup instead of a LIKE '%digits' scan of every booking.
 *
 *   node src/migrate-indexes.js            # apply
 *   DRY_RUN=1 node src/migrate-indexes.js  # list what it would add
 */
require("./env");
const { sequelize } = require("./db");

const DRY = process.env.DRY_RUN === "1";

/* [table, index name, columns, note]. "exact" entries are added even when a
 * longer index starts with the same columns: on the big tables a plain
 * (tenant_id) index is what serves "newest first" lists, because InnoDB keeps
 * the primary key at the end of every secondary index. */
const INDEXES = [
  // Message log: every WhatsApp, email and SMS. Grows fastest.
  ["notif_outbox", "ix_outbox_tenant", ["tenant_id"], "exact"],
  ["notif_outbox", "ix_outbox_status_sched", ["status", "scheduled_at"]],         // queue drain, every minute
  ["notif_outbox", "ix_outbox_status_next", ["status", "next_attempt_at"]],       // retries
  ["notif_outbox", "ix_outbox_status_sent", ["status", "sent_at"]],               // delivery receipts, every minute
  ["notif_outbox", "ix_outbox_tenant_created", ["tenant_id", "created_at"]],      // 7-day overview, date filters
  ["notif_outbox", "ix_outbox_tenant_contact", ["tenant_id", "recipient_contact"]], // opt-outs, a rider's messages

  // Website enquiries: one row per search on pulpitcabs.com.
  ["trip_bookings_offline_visitor", "ix_tbov_tenant", ["tenant_id"], "exact"],
  ["trip_bookings_offline_visitor", "ix_tbov_tenant_status_created", ["tenant_id", "status", "created_at"]], // abandoned quotes, follow-ups
  ["trip_bookings_offline_visitor", "ix_tbov_tenant_phone", ["tenant_id", "phone_number"]],
  ["trip_bookings_offline_visitor", "ix_tbov_phone10", ["phone_last10"]],
  ["trip_bookings_offline_visitor", "ix_tbov_email", ["email"]],
  ["trip_bookings_offline_visitor", "ix_tbov_razorpay_order", ["razorpay_order_id"]],

  // Bookings.
  ["trip_bookings_offline", "ix_tbo_tenant", ["tenant_id"], "exact"],
  ["trip_bookings_offline", "ix_tbo_tenant_status_date", ["tenant_id", "status", "booked_date"]], // pickup reminders, status lists
  ["trip_bookings_offline", "ix_tbo_tenant_created", ["tenant_id", "created_at"]],
  ["trip_bookings_offline", "ix_tbo_rider_user", ["rider_user_id"]],
  ["trip_bookings_offline", "ix_tbo_phone10", ["phone_last10"]],
  ["trip_bookings_offline", "ix_tbo_email", ["email"]],
  ["booking_history", "ix_bh_tenant", ["tenant_id"]],
  ["trip_bookings_offline_payment_settlement", "ix_tbops_tenant", ["tenant_id"]],

  // People and fleet. Phone lookups are cross-company (sign-in finds the person first).
  ["drivers", "ix_drivers_tenant_status", ["tenant_id", "status"]],
  ["drivers", "ix_drivers_tenant_vendor", ["tenant_id", "vendor_id"]],
  ["drivers", "ix_drivers_tenant_name", ["tenant_id", "name"]],
  ["drivers", "ix_drivers_phone", ["phone_number"]],
  ["vendors", "ix_vendors_phone", ["phone"]],
  ["rider_users", "ix_rider_phone", ["phone"]],
  ["etms_employees", "ix_emp_phone", ["phone"]],
  ["fleet_vehicles", "ix_fv_tenant_status", ["tenant_id", "status"]],
  ["fleet_vehicles", "ix_fv_tenant_vendor", ["tenant_id", "vendor_id"]],
  ["fleet_vehicles", "ix_fv_assigned_driver", ["assigned_driver_id"]],
  ["customers", "ix_cust_tenant_status", ["tenant_id", "status"]],

  // Corporate.
  ["corporate_trips", "ix_ct_tenant_date", ["tenant_id", "trip_date"]],
  ["corporate_trips", "ix_ct_tenant_status", ["tenant_id", "status"]],
  ["corporate_trips", "ix_ct_invoice", ["invoice_id"]],

  // Aggregate keys for core.js connectionCounts (grouped COUNT by the foreign
  // key on every vehicle/driver/vendor list), and the master-list string
  // status filters and sorts the older tinyint-status indexes do not serve.
  ["trip_bookings_offline", "ix_tbo_assign_vehicle", ["assign_vehicle_id"]],
  ["trip_bookings_offline", "ix_tbo_assign_driver", ["assign_driver_id"]],
  ["corporate_trips", "ix_ct_driver", ["driver_id"]],
  ["corporate_trips", "ix_ct_tenant_client", ["tenant_id", "client_id"]],
  ["gov_vehicle_deployments", "ix_gvd_vehicle", ["vehicle_id"]],
  ["gov_driver_enrolments", "ix_gde_driver", ["driver_id"]],
  ["gov_contracts", "ix_gc_vendor", ["vendor_id"]],
  ["drivers", "ix_drivers_tenant_dstatus", ["tenant_id", "driver_status"]],
  ["fleet_vehicles", "ix_fv_tenant_vstatus", ["tenant_id", "veh_status"]],
  ["fleet_vehicles", "ix_fv_tenant_reg", ["tenant_id", "registration_number"]],
  ["vendors", "ix_vendors_tenant_vstatus", ["tenant_id", "vendor_status"]],
  ["money_ledger", "ix_ml_tenant", ["tenant_id"], "exact"],
  ["money_ledger", "ix_ml_tenant_entry", ["tenant_id", "entry_date"]],
  ["corporate_invoices", "ix_ci_tenant_date", ["tenant_id", "invoice_date"]],
  ["corporate_invoices", "ix_ci_tenant_status", ["tenant_id", "status"]],
  ["corporate_rate_cards", "ix_crc_tenant", ["tenant_id"]],
  ["corporate_trip_payments", "ix_ctp_tenant", ["tenant_id"]],
  ["corporate_guests", "ix_cg_tenant", ["tenant_id"]],
  ["client_cost_centres", "ix_ccc_tenant", ["tenant_id"]],
  ["client_messages", "ix_cm_tenant", ["tenant_id"]],
  ["trip_slip_media", "ix_tsm_tenant", ["tenant_id"]],
  ["trip_notifications", "ix_tn_tenant", ["tenant_id"]],
  ["vendor_recons", "ix_vr_tenant_vendor", ["tenant_id", "vendor_id"]],
  ["cancellation_policies", "ix_cp_tenant", ["tenant_id"]],

  // Government contracts.
  ["gov_contracts", "ix_gc_tenant_status", ["tenant_id", "status"]],
  ["gov_tenders", "ix_gt_tenant", ["tenant_id"]],
  ["gov_bills", "ix_gb_tenant_status", ["tenant_id", "status"]],
  ["gov_bank_guarantees", "ix_gbg_tenant", ["tenant_id"]],
  ["gov_logbook_entries", "ix_gle_tenant_contract_date", ["tenant_id", "contract_id", "log_date"]],
  ["gov_logbook_entries", "ix_gle_deployment_date", ["deployment_id", "log_date"]],
  ["gov_logbook_media", "ix_glm_tenant", ["tenant_id"]],

  // Rental and ETMS. Joins from a trip or booking to its rows run on the id
  // alone, which a (tenant_id, ...) index cannot serve.
  ["rental_alerts", "ix_ra_tenant_vehicle_kind_at", ["tenant_id", "vehicle_id", "kind", "at"]], // GPS sweep dedupe, every 5 min
  ["rental_alerts", "ix_ra_tenant_booking", ["tenant_id", "booking_id"]],
  ["rental_booking_items", "ix_rbi_booking", ["booking_id"]],
  ["etms_trip_stops", "ix_ets_trip", ["trip_id"]],

  // Sales, finance, settings.
  ["crm_leads", "ix_crml_tenant", ["tenant_id"]],
  ["crm_lead_activities", "ix_crmla_tenant", ["tenant_id"]],
  ["crm_calls_visits", "ix_crmcv_tenant", ["tenant_id"]],
  ["crm_quotations", "ix_crmq_tenant", ["tenant_id"]],
  ["crm_quotation_lines", "ix_crmql_tenant", ["tenant_id"]],
  ["crm_state_rates", "ix_crmsr_tenant", ["tenant_id"]],
  ["fin_expense_payments", "ix_fep_tenant", ["tenant_id"]],
  ["business_inquiries", "ix_bi_tenant", ["tenant_id"]],
  ["partner_onboarding", "ix_po_tenant", ["tenant_id"]],
  ["fleets", "ix_fleets_tenant", ["tenant_id"]],
  ["coupon_code", "ix_coupon_code", ["code"]],                     // website apply_coupon
  ["coupon_code", "ix_coupon_tenant", ["tenant_id"]],
  ["promo_issuance", "ix_promo_tenant", ["tenant_id"]],
  ["notif_events", "ix_ne_tenant", ["tenant_id"]],
  ["role_grants", "ix_rg_tenant_module", ["tenant_id", "module_key"]],
];

/* phone_last10: VIRTUAL, so adding it is instant and stores nothing; only its
 * index takes space. Matches "+91 97129 92210", "919712992210" and
 * "9712992210" alike. */
const PHONE_TAIL = "RIGHT(REGEXP_REPLACE(COALESCE(`phone_number`, ''), '[^0-9]', ''), 10)";
const GENERATED = [
  ["trip_bookings_offline", "phone_last10", `VARCHAR(10) GENERATED ALWAYS AS (${PHONE_TAIL}) VIRTUAL`],
  ["trip_bookings_offline_visitor", "phone_last10", `VARCHAR(10) GENERATED ALWAYS AS (${PHONE_TAIL}) VIRTUAL`],
];

const q = (id) => "`" + String(id).replace(/`/g, "``") + "`";

async function run() {
  await sequelize.authenticate();
  const db = sequelize.config.database;
  console.log(`[migrate-indexes] ${DRY ? "dry run on" : "applying to"} ${db}`);
  const rows = async (sql, repl) => (await sequelize.query(sql, { replacements: repl, type: sequelize.QueryTypes.SELECT }));

  const tables = new Set((await rows("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'", [db])).map((r) => r.t || r.TABLE_NAME));
  const columnsOf = async (t) => new Set((await rows("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = ? AND table_name = ?", [db, t])).map((r) => r.c || r.COLUMN_NAME));
  const indexesOf = async (t) => {
    const r = await rows("SELECT index_name AS n, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS cols FROM information_schema.statistics WHERE table_schema = ? AND table_name = ? GROUP BY index_name", [db, t]);
    return r.map((x) => ({ name: x.n || x.INDEX_NAME, cols: String(x.cols || x.COLS || "").split(",") }));
  };

  let added = 0, present = 0, skipped = 0;

  for (const [t, col, spec] of GENERATED) {
    if (!tables.has(t)) continue;
    const cols = await columnsOf(t);
    if (cols.has(col)) { present++; continue; }
    if (!cols.has("phone_number")) { skipped++; console.log(`  - ${t}.${col}: no phone_number column`); continue; }
    if (DRY) { console.log(`  would add column ${t}.${col}`); continue; }
    await sequelize.query(`ALTER TABLE ${q(t)} ADD COLUMN ${q(col)} ${spec}, ALGORITHM=INSTANT`)
      .catch(() => sequelize.query(`ALTER TABLE ${q(t)} ADD COLUMN ${q(col)} ${spec}`));
    added++;
    console.log(`  + ${t}.${col} (virtual)`);
  }

  for (const [t, name, want, mode] of INDEXES) {
    if (!tables.has(t)) { skipped++; continue; }
    const cols = await columnsOf(t);
    const missing = want.filter((c) => !cols.has(c));
    if (missing.length) { skipped++; console.log(`  - ${t}.${name}: no column ${missing.join(", ")}`); continue; }
    const existing = await indexesOf(t);
    const same = existing.find((i) => i.name === name || i.cols.join(",") === want.join(","));
    const covered = mode !== "exact" && existing.find((i) => i.cols.slice(0, want.length).join(",") === want.join(","));
    if (same || covered) { present++; continue; }
    if (DRY) { console.log(`  would add ${t}.${name} (${want.join(", ")})`); continue; }
    const t0 = Date.now();
    await sequelize.query(`ALTER TABLE ${q(t)} ADD INDEX ${q(name)} (${want.map(q).join(", ")}), ALGORITHM=INPLACE, LOCK=NONE`);
    added++;
    console.log(`  + ${t}.${name} (${want.join(", ")}) in ${Date.now() - t0} ms`);
  }

  console.log(`[migrate-indexes] done: ${added} added, ${present} already there, ${skipped} skipped`);
  await sequelize.close();
}
run().catch((e) => { console.error("[migrate-indexes] FAILED", e.message); process.exit(1); });
