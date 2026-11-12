"use strict";
/**
 * Self-Drive Rental (vehicle_rental): P3 schema. Creates the 27 rental_*
 * tables (config, pricing, ownership, customer/KYC, inquiry/quote, booking,
 * inspection, damage, fuel, km, deposit, agreement, payment, invoice,
 * settlement, owner-settlement, maintenance, challan, audit). No existing table
 * gains a column, so this sits at the END of the migrate chain. Uses
 * ensureSchema (create-if-missing), never sync({alter:true}). Idempotent.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

const RENTAL = [
  models.rental_vehicle_config,
  models.rental_vehicle_state,
  models.rental_rate_plans,
  models.rental_pricing_rules,
  models.rental_vehicle_ownership,
  models.rental_addons,
  models.rental_customer_kyc,
  models.rental_inquiries,
  models.rental_quotes,
  models.rental_bookings,
  models.rental_booking_items,
  models.rental_booking_addons,
  models.rental_inspections,
  models.rental_vehicle_conditions,
  models.rental_damages,
  models.rental_fuel_txns,
  models.rental_km_logs,
  models.rental_extensions,
  models.rental_deposits,
  models.rental_agreements,
  models.rental_payments,
  models.rental_invoices,
  models.rental_settlements,
  models.rental_owner_settlements,
  models.rental_maintenance,
  models.rental_challans,
  models.rental_audit_log,
];

(async () => {
  console.log("[migrate-rental] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, RENTAL);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  if (!r.created.length && !r.columns.length) console.log("  (schema already current)");
  console.log("[migrate-rental] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-rental] FAILED", err); process.exit(1); });
