"use strict";
/**
 * Seed the plan catalog + backfill a subscription for every existing tenant.
 *
 * Idempotent: re-running updates the system plans in place and leaves any plan
 * Zenia sales created by hand untouched. Safe to run against a populated DB.
 *
 *     node src/seed-plans.js
 */
require("./env");
const { sequelize, models } = require("./db");
const sub = require("./services/subscription");

const ALL_WS = ["fleet_ops", "corporate", "corporate_live", "gov_contracts", "vehicle_rental", "enterprise_core"];

// Every feature off, then switch on what a tier includes: safer than listing
// what's off, because a NEW feature added later defaults to locked rather than
// silently appearing on the free tier.
const noFeatures = () => Object.fromEntries(sub.FEATURE_CATALOG.map((f) => [f.key, false]));
const features = (...on) => ({ ...noFeatures(), ...Object.fromEntries(on.map((k) => [k, true])) });

const PLANS = [
  {
    plan_key: "trial", name: "Trial", description: "14 days, one workspace, no card. Everything a single-city operator needs to judge it.",
    color: "#64748b", display_order: 1, is_system: 1,
    billing_mode: "flat", base_price: 0, price_per_cab: 0, included_cabs: 5,
    trip_pack_size: 10, price_per_trip_pack: 0, included_trips: 100, yearly_discount_pct: 0,
    enabled_workspaces: ["fleet_ops", "enterprise_core"],
    limits: { cabs: 5, drivers: 8, users: 2, cities: 1, trips_month: 100, whatsapp: 0, storage_mb: 512 },
    features: features("digital_duty_slip"),
  },
  {
    // The user's "₹100 per 10 trips" model: a seasonal operator pays for motion,
    // not for standing fleet.
    plan_key: "payg", name: "Pay as you go", description: "No monthly fee. ₹100 per 10 completed trips: you pay when the wheels turn.",
    color: "#0ea5e9", display_order: 2, is_system: 1,
    billing_mode: "per_trip_pack", base_price: 0, price_per_cab: 0, included_cabs: 0,
    trip_pack_size: 10, price_per_trip_pack: 100, included_trips: 20, yearly_discount_pct: 0,
    enabled_workspaces: ["fleet_ops", "enterprise_core"],
    limits: { cabs: 15, drivers: 25, users: 3, cities: 2, trips_month: -1, whatsapp: 500, storage_mb: 2048 },
    features: features("digital_duty_slip", "gst_invoicing", "whatsapp_automation"),
  },
  {
    // The user's "₹100 per cab" model.
    plan_key: "starter", name: "Starter", description: "₹100 per cab per month. Fleet Ops end to end for a growing single-city fleet.",
    color: "#22c55e", display_order: 3, is_system: 1,
    billing_mode: "per_cab", base_price: 0, price_per_cab: 100, included_cabs: 5,
    trip_pack_size: 10, price_per_trip_pack: 0, included_trips: 0, yearly_discount_pct: 20,
    enabled_workspaces: ["fleet_ops", "enterprise_core"],
    limits: { cabs: 40, drivers: 60, users: 5, cities: 3, trips_month: -1, whatsapp: 2000, storage_mb: 5120 },
    features: features("digital_duty_slip", "gst_invoicing", "whatsapp_automation", "live_tracking", "driver_app"),
  },
  {
    plan_key: "growth", name: "Growth", description: "Corporate contracts and rate cards on top of Fleet Ops. Base fee plus per-cab.",
    color: "#8b5cf6", display_order: 4, is_system: 1,
    billing_mode: "hybrid", base_price: 4999, price_per_cab: 90, included_cabs: 10,
    trip_pack_size: 10, price_per_trip_pack: 0, included_trips: 0, yearly_discount_pct: 20,
    enabled_workspaces: ["fleet_ops", "corporate", "enterprise_core"],
    limits: { cabs: 150, drivers: 220, users: 15, cities: 10, trips_month: -1, whatsapp: 10000, storage_mb: 51200 },
    features: features("digital_duty_slip", "gst_invoicing", "whatsapp_automation", "live_tracking",
      "driver_app", "corporate_billing", "custom_reports"),
  },
  {
    plan_key: "business", name: "Business", description: "Government tenders and self-drive rental unlocked. Multi-city, multi-depot.",
    color: "#f59e0b", display_order: 5, is_system: 1,
    billing_mode: "hybrid", base_price: 12999, price_per_cab: 75, included_cabs: 25,
    trip_pack_size: 10, price_per_trip_pack: 0, included_trips: 0, yearly_discount_pct: 20,
    enabled_workspaces: ["fleet_ops", "corporate", "gov_contracts", "vehicle_rental", "enterprise_core"],
    limits: { cabs: 500, drivers: 800, users: 50, cities: 25, trips_month: -1, whatsapp: -1, storage_mb: 204800 },
    features: features("digital_duty_slip", "gst_invoicing", "whatsapp_automation", "live_tracking",
      "driver_app", "corporate_billing", "custom_reports", "api_access"),
  },
  {
    plan_key: "enterprise", name: "Enterprise", description: "Every workspace, unlimited scale, white label and AI dispatch.",
    color: "#4f46e5", display_order: 6, is_system: 1,
    billing_mode: "hybrid", base_price: 29999, price_per_cab: 60, included_cabs: 50,
    trip_pack_size: 10, price_per_trip_pack: 0, included_trips: 0, yearly_discount_pct: 25,
    enabled_workspaces: ALL_WS.slice(),
    limits: { cabs: -1, drivers: -1, users: -1, cities: -1, trips_month: -1, whatsapp: -1, storage_mb: -1 },
    features: Object.fromEntries(sub.FEATURE_CATALOG.map((f) => [f.key, true])),
  },
  {
    plan_key: "custom", name: "Custom", description: "Negotiated pricing and entitlements, configured per tenant.",
    color: "#e11d48", display_order: 7, is_system: 1, is_custom: 1,
    billing_mode: "hybrid", base_price: 0, price_per_cab: 0, included_cabs: 0,
    trip_pack_size: 10, price_per_trip_pack: 0, included_trips: 0, yearly_discount_pct: 0,
    enabled_workspaces: ALL_WS.slice(),
    limits: { cabs: -1, drivers: -1, users: -1, cities: -1, trips_month: -1, whatsapp: -1, storage_mb: -1 },
    features: Object.fromEntries(sub.FEATURE_CATALOG.map((f) => [f.key, true])),
  },
];

(async () => {
  await sequelize.authenticate();
  await sequelize.sync(); // creates the six new tables on first run; no-op after

  let created = 0, updated = 0;
  for (const p of PLANS) {
    const existing = await models.plans.findOne({ where: { plan_key: p.plan_key } });
    if (existing) { await existing.update({ ...p, updated_at: new Date() }); updated++; }
    else { await models.plans.create(p); created++; }
  }
  console.log(`plans: ${created} created, ${updated} updated`);

  // Backfill a subscription for every tenant that lacks one, honouring whatever
  // `tenants.plan` already said so nobody silently changes tier.
  const tenants = await models.tenants.findAll();
  for (const t of tenants) {
    const has = await models.tenant_subscriptions.findOne({ where: { tenant_id: t.id } });
    if (has) { console.log(`  tenant ${t.id} ${t.name}: subscription exists (${has.plan_key})`); continue; }
    const known = await models.plans.findOne({ where: { plan_key: t.plan || "" } });
    const plan_key = known ? known.plan_key : "growth";
    await models.tenant_subscriptions.create({
      tenant_id: t.id, plan_key, billing_cycle: "monthly", status: "active", payment_status: "paid",
      // Existing tenants keep the workspaces they already had, so a backfill can
      // never remove access somebody is using today.
      custom_workspaces: Array.isArray(t.workspaces) && t.workspaces.length ? t.workspaces : null,
      billing_name: t.name, started_at: t.created_at || new Date(),
      renewal_date: new Date(Date.now() + 30 * 864e5),
    });
    console.log(`  tenant ${t.id} ${t.name} → ${plan_key} (workspaces preserved)`);

    // Seed this period's meters from the masters so the console shows real
    // numbers on first load rather than zeros.
    const m = await sub.syncMetersFromMasters(t.id);
    console.log(`    meters: ${m.cabs} cabs · ${m.drivers} drivers · ${m.users} users`);
  }

  console.log("\ndone.");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
