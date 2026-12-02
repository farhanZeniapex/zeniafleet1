"use strict";
/**
 * Self-Drive Rental R6 - partner network, identity, growth, booking desk.
 * Creates the nine R6 tables and adds the desk columns to two existing ones:
 *   rental_partners          a Vendor Master row's membership in the partner network
 *   rental_vendor_wallet     one running wallet per partner (vendor_id -> vendors.id)
 *   rental_wallet_ledger     every wallet movement with balance_after
 *   rental_duty_push         the duty buzzer (+ the customer deal it fulfils)
 *   rental_duty_offers       per-partner offer state
 *   rental_settlement_runs   payout / demand runs
 *   rental_identity_checks   Aadhaar / DL / PAN / RC pulls (masked, never raw Aadhaar)
 *   rental_loyalty_codes     loyalty + referral codes
 *   rental_referrals         referral identity + reward state
 *   rental_inquiries.vehicle_id / booking_id / contacted_at   (inquiry -> booking link, SLA)
 *   rental_vehicle_config.transmission                        (gearbox filter)
 * ensureSchema creates missing tables and adds only missing columns (never
 * re-asserts indexes), so it is idempotent and safe on a live database.
 * END of the migrate chain, after migrate-rental-r5.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

const R6 = [
  models.rental_partners, models.rental_vendor_wallet, models.rental_wallet_ledger,
  models.rental_duty_push, models.rental_duty_offers, models.rental_settlement_runs,
  models.rental_identity_checks, models.rental_loyalty_codes, models.rental_referrals,
  models.rental_inquiries, models.rental_vehicle_config, // for the new columns
];

(async () => {
  console.log("[migrate-rental-r6] starting");
  await sequelize.authenticate();
  const r = await ensureSchema(sequelize, R6);
  if (r.created.length) console.log("  + created:", r.created.join(", "));
  if (r.columns.length) console.log("  + columns:", r.columns.join(", "));
  if (!r.created.length && !r.columns.length) console.log("  (schema already current)");
  console.log("[migrate-rental-r6] done");
  await sequelize.close();
})().catch((err) => { console.error("[migrate-rental-r6] FAILED", err); process.exit(1); });
