"use strict";
/**
 * The one ordered list of every model, and a factory that builds the full
 * model registry on ANY Sequelize instance. db.js uses it for the default
 * connection; the SaaS tenant router (services/tenancy) uses it to build the
 * identical schema on each tenant's own database. One list, no drift.
 */

const FACTORIES = [
  require("./models/tenants"),
  require("./models/vehicle_types"),
  require("./models/website_outstation_trip_fare"),
  require("./models/website_outstation_trip_fare_cities"),
  require("./models/website_outstation_trip_fare_fixed_cities"),
  require("./models/website_local_trip_fare"),
  require("./models/website_local_trip_fare_ranges"),
  require("./models/website_rental_trip_fare"),
  require("./models/website_rental_trip_fare_ranges"),
  require("./models/fare_state_cards"),
  require("./models/trip_bookings_offline_visitor"),
  require("./models/trip_bookings_offline"),
  require("./models/trip_bookings_offline_payment_settlement"),
  require("./models/booking_history"),
  require("./models/coupon_code"),
  require("./models/promo_issuance"),
  require("./models/faqs_website"),
  // --- Enterprise Core masters (Layer 1 - every workspace reads these) ---
  require("./models/vendors"),
  require("./models/drivers"),
  require("./models/fleet_vehicles"),
  require("./models/fleets"),
  require("./models/admin_users"),
  // --- entitlements & RBAC (Phase C) ---
  require("./models/entitlements"),
  require("./models/roles"),
  require("./models/role_grants"),
  // --- subscription & platform billing (Phase S) ---
  require("./models/plans"),
  require("./models/tenant_subscriptions"),
  require("./models/usage_meters"),
  require("./models/platform_invoices"),
  require("./models/platform_invoice_lines"),
  require("./models/billing_audit"),
  require("./models/newsletter_subscribers"),
  require("./models/partner_leads"),
  require("./models/partner_otps"),
  require("./models/partner_onboarding"),
  require("./models/business_inquiries"),
  require("./models/customers"),
  require("./models/customer_contacts"),
  require("./models/corporate_guests"),
  require("./models/corporate_trips"),
  require("./models/corporate_trip_payments"),
  require("./models/corporate_vendor_bills"),
  require("./models/corporate_vendor_payments"),
  require("./models/corporate_tds_challans"),
  require("./models/corporate_rate_cards"),
  require("./models/trip_slip_media"),
  require("./models/corporate_trip_legs"),
  require("./models/trip_notifications"),
  require("./models/corporate_invoices"),
  require("./models/corporate_invoice_lines"),
  require("./models/corporate_receipts"),
  require("./models/customer_gst_registrations"),
  require("./models/rider_users"),
  require("./models/rider_otps"),
  require("./models/rider_addresses"),
  require("./models/rider_logins"),
  require("./models/fin_expenses"),
  require("./models/fin_expense_payments"),
  require("./models/driver_wallet_txns"),
  require("./models/crm_leads"),
  require("./models/crm_lead_activities"),
  require("./models/crm_state_rates"),
  require("./models/crm_quotations"),
  require("./models/crm_quotation_lines"),
  require("./models/crm_calls_visits"),
  require("./models/vendor_recons"),
  // --- Government Contracts (GeM tender-to-payment) ---
  // Departments live in `customers` (segment=government) and vendors in `vendors`;
  // gov owns only the contract-specific layer.
  require("./models/gov_tenders"),
  require("./models/gov_contracts"),
  require("./models/gov_vehicle_deployments"),
  require("./models/gov_driver_enrolments"),
  require("./models/gov_logbook_entries"),
  require("./models/gov_logbook_media"),
  require("./models/gov_day_options"),
  require("./models/gov_bills"),
  require("./models/gov_bank_guarantees"),
  require("./models/documents"),
  // --- cancellation & refunds (Fleet Ops) ---
  require("./models/cancellation_policies"),
  require("./models/booking_refunds"),
  // --- Zoho Books mirror (external system of record for real invoicing) ---
  require("./models/zoho_invoices"),
  // --- Tender Management money trail (pay sheet + bank statement + payout report) ---
  require("./models/gov_payment_lines"),
  require("./models/bank_txns"),
  require("./models/sb_txns"),           // Settlement Book - FY bank ⇄ invoice ⇄ vendor ledger
  require("./models/money_ledger"),      // UNIFIED money ledger - supersedes sb_txns + gov_payment_lines + corp vendor payments
  require("./models/bank_payouts"),
  require("./models/gov_contract_vendors"),
  require("./models/gov_cycles"),        // gov money spine: cycle -> invoice -> payouts
  require("./models/gov_invoices"),
  require("./models/gov_payouts"),
  require("./models/gov_contract_terms"),
  require("./models/gov_report_shares"),  // read-only vendor statement links (contract Reports)
  // --- notification engine (core_notif) - supersedes trip_notifications ---
  require("./models/notif_events"),
  require("./models/notif_templates"),
  require("./models/notif_rules"),
  require("./models/notif_providers"),
  require("./models/notif_outbox"),
  require("./models/notif_optouts"),
  require("./models/notif_carousels"),
  require("./models/client_users"),
  require("./models/client_cost_centres"),
  require("./models/client_messages"),
  // ---- Zenia Finance (F1 accounting spine) ----
  require("./models/fin_accounts"),
  require("./models/fin_journals"),
  require("./models/fin_journal_lines"),
  // ---- Employee Transport (ETMS - corporate_live) ----
  // masters first, then rosters/trips, then the safety + audit layer, so
  // each model's associate() can resolve the ones it belongs to.
  require("./models/etms_sites"),
  require("./models/etms_shifts"),
  require("./models/etms_employees"),
  require("./models/etms_rosters"),
  require("./models/etms_leaves"),
  require("./models/etms_vendor_availability"),
  require("./models/etms_geofences"),
  require("./models/etms_trips"),
  require("./models/etms_trip_stops"),
  require("./models/etms_gps_pings"),
  require("./models/etms_sos_events"),
  require("./models/etms_escorts"),
  require("./models/etms_consents"),
  require("./models/etms_incidents"),
  require("./models/etms_audit_log"),
  require("./models/etms_app_otps"),
  require("./models/etms_alerts"),
  require("./models/etms_push_tokens"),
  require("./models/tenant_settings"),
  // ---- Unified login (both apps) - tenant-agnostic phone OTP ----
  require("./models/auth_otps"),
  // ---- Self-Drive Rental (vehicle_rental) ----
  // config/masters first, then bookings, then inspection/money/settlement, so
  // each model's associate() can resolve the ones it belongs to.
  // ---- R1: locations (City -> Hub -> Yard) + location-scoped access ----
  require("./models/rental_locations"),
  require("./models/rental_user_locations"),
  // ---- R2: GPS integration layer (provider-agnostic) ----
  require("./models/rental_gps_devices"),
  require("./models/rental_gps_pings"),
  require("./models/rental_geofences"),
  require("./models/rental_alerts"),
  // ---- R3: onboarding + compliance ----
  require("./models/rental_onboarding"),
  require("./models/rental_compliance_docs"),
  require("./models/rental_verifications"),
  require("./models/rental_incidents"),
  // ---- R4: finance 360 ----
  require("./models/rental_cancellation_rules"),
  // ---- R6: partner network (on the shared Vendor Master), identity, growth ----
  require("./models/rental_partners"),
  require("./models/rental_vendor_wallet"),
  require("./models/rental_wallet_ledger"),
  require("./models/rental_duty_push"),
  require("./models/rental_duty_offers"),
  require("./models/rental_settlement_runs"),
  require("./models/rental_identity_checks"),
  require("./models/rental_loyalty_codes"),
  require("./models/rental_referrals"),
  // ---- R5: SaaS configuration ----
  require("./models/rental_settings"),




  require("./models/rental_vehicle_config"),
  require("./models/rental_vehicle_state"),
  require("./models/rental_rate_plans"),
  require("./models/rental_pricing_rules"),
  require("./models/rental_vehicle_ownership"),
  require("./models/rental_addons"),
  require("./models/rental_customer_kyc"),
  require("./models/rental_inquiries"),
  require("./models/rental_quotes"),
  require("./models/rental_bookings"),
  require("./models/rental_booking_items"),
  require("./models/rental_booking_addons"),
  require("./models/rental_inspections"),
  require("./models/rental_vehicle_conditions"),
  require("./models/rental_damages"),
  require("./models/rental_fuel_txns"),
  require("./models/rental_km_logs"),
  require("./models/rental_extensions"),
  require("./models/rental_deposits"),
  require("./models/rental_agreements"),
  require("./models/rental_payments"),
  require("./models/rental_invoices"),
  require("./models/rental_settlements"),
  require("./models/rental_owner_settlements"),
  require("./models/rental_maintenance"),
  require("./models/rental_challans"),
  require("./models/rental_audit_log"),
  require("./models/admin_login_attempts"),
  // ---- ZeniaFleets Control Center (internal back office) ----
  require("./models/platform_leads"),
  require("./models/platform_lead_activities"),
  require("./models/platform_price_book"),
  require("./models/tenant_site_keys"),
  require("./models/demo_batches"),
  require("./models/platform_db_connections"), // Platform module: saved database connections (password sealed)
];

function buildModels(sequelize, DataTypes) {
  const models = {};
  for (const factory of FACTORIES) {
    const model = factory(sequelize, DataTypes);
    models[model.name] = model;
  }
  for (const model of Object.values(models)) {
    if (typeof model.associate === "function") model.associate(models);
  }
  return models;
}

module.exports = { FACTORIES, buildModels };
