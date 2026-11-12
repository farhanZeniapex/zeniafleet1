"use strict";
/**
 * SUBSCRIPTION & PLATFORM BILLING ENGINE: what a TENANT owes ZENIA.
 *
 * Not to be confused with services/billing.js, which is what a tenant's CLIENT
 * owes the TENANT. Different direction, different money, different tables.
 *
 * Three questions, one authority:
 *   1. What is this tenant entitled to?  resolveEntitlements()
 *   2. How much have they used?          recordUsage() / readMeters()
 *   3. What do they owe?                 computeInvoice()
 *
 * Design notes worth keeping in mind when editing:
 *
 * · ENTITLEMENTS RESOLVE, THEY DO NOT COPY. A tenant's rights are derived from
 *   plan → subscription overrides → per-module entitlement rows on every
 *   request. Nothing is denormalised onto the tenant, so editing a plan takes
 *   effect immediately and no tenant is ever stranded on a stale snapshot.
 *
 * · NULL MEANS INHERIT. Every override column is nullable and must be read with
 *   `??`. Using `||` would treat a negotiated ₹0 rate as "no override" and
 *   quietly bill the list price: the kind of bug that reaches a customer.
 *
 * · BILLING USES THE PEAK, NOT THE CURRENT VALUE. See models/usage_meters.js.
 *
 * · MONEY IS WHOLE RUPEES. GST is applied once to the discounted subtotal, not
 *   per line, so the lines always sum exactly to the taxable amount.
 */
const { models } = require("../db");
const { WORKSPACES, MODULES, modulesForWorkspaces } = require("../modules");

const GST_PERCENT = 18;

// ── periods ─────────────────────────────────────────────────────────────────
/**
 * The billing period label for an instant, in IST.
 *
 * Deliberately not `toISOString().slice(0,7)`: that is UTC, and a trip closed at
 * 02:00 IST on the 1st would land in the previous month's invoice. India is
 * UTC+5:30, so shift before slicing.
 */
function periodOf(date = new Date()) {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The N most recent periods, newest first: meter history and invoice runs. */
function recentPeriods(n = 6, from = new Date()) {
  const out = [];
  const ist = new Date(from.getTime() + 5.5 * 60 * 60 * 1000);
  let y = ist.getUTCFullYear(), m = ist.getUTCMonth();
  for (let i = 0; i < n; i++) {
    out.push(`${y}-${String(m + 1).padStart(2, "0")}`);
    if (--m < 0) { m = 11; y--; }
  }
  return out;
}

// ── catalogues ──────────────────────────────────────────────────────────────
// `billable` marks meters that can appear on an invoice; the rest show as
// usage-against-limit only. One place, so the UI and the invoice cannot
// disagree about what a metric means.
const METRICS = [
  { key: "cabs", label: "Cabs", unit: "cab", limit_key: "cabs", billable: true, peaked: true },
  { key: "trips", label: "Trips", unit: "trip", limit_key: "trips_month", billable: true, peaked: false },
  { key: "drivers", label: "Drivers", unit: "driver", limit_key: "drivers", billable: false, peaked: true },
  { key: "users", label: "Console users", unit: "user", limit_key: "users", billable: false, peaked: true },
  { key: "cities", label: "Cities / depots", unit: "city", limit_key: "cities", billable: false, peaked: true },
  { key: "whatsapp", label: "WhatsApp messages", unit: "message", limit_key: "whatsapp", billable: false, peaked: false },
];
const METRIC_BY_KEY = Object.fromEntries(METRICS.map((m) => [m.key, m]));

// Cab-native capability flags a plan can switch on. Presentation + soft gating;
// hard module gating stays with the module registry.
const FEATURE_CATALOG = [
  { key: "live_tracking", label: "Live GPS Tracking" },
  { key: "digital_duty_slip", label: "Digital Duty Slip" },
  { key: "whatsapp_automation", label: "WhatsApp Automation" },
  { key: "driver_app", label: "Driver Mobile App" },
  { key: "gst_invoicing", label: "GST Invoicing" },
  { key: "corporate_billing", label: "Corporate Billing & Contracts" },
  { key: "api_access", label: "API Access" },
  { key: "custom_reports", label: "Custom Report Builder" },
  { key: "white_label", label: "White Label / Own Domain" },
  { key: "ai_dispatch", label: "AI Dispatch & Allocation" },
];

const LIMIT_CATALOG = [
  { key: "cabs", label: "Cabs" },
  { key: "drivers", label: "Drivers" },
  { key: "users", label: "Console users" },
  { key: "cities", label: "Cities / depots" },
  { key: "trips_month", label: "Trips / month" },
  { key: "whatsapp", label: "WhatsApp messages / month" },
  { key: "storage_mb", label: "Storage (MB)" },
];

const BILLING_MODES = [
  { key: "flat", label: "Flat monthly", hint: "One price regardless of size" },
  { key: "per_cab", label: "Per cab", hint: "₹ per cab per month beyond the included cabs" },
  { key: "per_trip_pack", label: "Per trip pack", hint: "₹ per pack of N completed trips" },
  { key: "hybrid", label: "Hybrid", hint: "Base + cabs + trips" },
];

// ── resolution ──────────────────────────────────────────────────────────────

/** Read a nullable override. `??` not `||`: a negotiated 0 is a real value. */
const pick = (override, fallback) => (override === null || override === undefined ? fallback : override);

/**
 * Everything a tenant is allowed to do, derived fresh.
 *
 * Order of authority, narrowest last:
 *   plan.enabled_workspaces → subscription.custom_workspaces (if set)
 *   plan.enabled_modules    → subscription.custom_modules    (if set)
 *   …then the per-module `entitlements` rows, which switch an individual module
 *   on or off inside an otherwise-purchased workspace: an add-on sold, or a
 *   module withheld during a payment dispute: without touching the plan.
 */
function resolveEntitlements(plan, sub, entitlementRows) {
  const workspaces = pick(sub?.custom_workspaces, plan?.enabled_workspaces) || [];
  // null enabled_modules = "every module of the entitled workspaces"
  const fromPlan = pick(sub?.custom_modules, plan?.enabled_modules);
  let modules = Array.isArray(fromPlan) ? fromPlan.slice() : modulesForWorkspaces(workspaces);

  if (Array.isArray(entitlementRows) && entitlementRows.length) {
    const on = new Set(modules);
    for (const r of entitlementRows) {
      if (Number(r.enabled) === 1) on.add(r.module_key);
      else on.delete(r.module_key);
    }
    modules = [...on];
  }

  // A module inside a workspace the tenant does not own stays unreachable
  // whatever its row says: otherwise stale entitlement rows resurrect a
  // sold-off workspace one module at a time.
  const wsSet = new Set(workspaces);
  const byKey = Object.fromEntries(MODULES.map((m) => [m.key, m]));
  modules = modules.filter((k) => byKey[k] && wsSet.has(byKey[k].workspace));

  const limits = { ...(plan?.limits || {}), ...(sub?.custom_limits || {}) };
  return {
    plan_key: plan?.plan_key || null,
    plan_name: plan?.name || null,
    status: sub?.status || "active",
    workspaces,
    modules,
    limits,
    features: plan?.features || {},
  };
}

/** Effective rate card = plan rates with the tenant's negotiated overrides applied. */
function effectiveRates(plan, sub) {
  return {
    billing_mode: plan?.billing_mode || "per_cab",
    base_price: pick(sub?.base_price, plan?.base_price ?? 0),
    price_per_cab: pick(sub?.price_per_cab, plan?.price_per_cab ?? 0),
    included_cabs: pick(sub?.included_cabs, plan?.included_cabs ?? 0),
    trip_pack_size: plan?.trip_pack_size || 10,
    price_per_trip_pack: pick(sub?.price_per_trip_pack, plan?.price_per_trip_pack ?? 0),
    included_trips: pick(sub?.included_trips, plan?.included_trips ?? 0),
    discount_percent: sub?.discount_percent ?? 0,
    yearly_discount_pct: plan?.yearly_discount_pct ?? 0,
    billing_cycle: sub?.billing_cycle || "monthly",
  };
}

// ── metering ────────────────────────────────────────────────────────────────

/**
 * Record where a meter stands. Returns the updated row.
 *
 *   mode 'set'  the meter IS this value now (fleet size, user count)
 *   mode 'inc'  add to it (a trip completed, a message sent)
 *
 * The peak only ever rises within a period. That is the whole contract of this
 * function, and the reason a mid-month fleet reduction cannot retroactively
 * shrink an invoice the platform has already carried the cost of.
 */
async function recordUsage(tenantId, metric, value, mode = "set", when = new Date()) {
  if (!METRIC_BY_KEY[metric]) throw new Error(`Unknown metric: ${metric}`);
  const period = periodOf(when);
  const [row] = await models.usage_meters.findOrCreate({
    where: { tenant_id: tenantId, period, metric },
    defaults: { tenant_id: tenantId, period, metric, current_value: 0, peak_value: 0 },
  });
  const next = mode === "inc" ? (row.current_value || 0) + Number(value || 0) : Number(value || 0);
  const patch = { current_value: next, updated_at: new Date() };
  if (next > (row.peak_value || 0)) { patch.peak_value = next; patch.peak_at = when; }
  await row.update(patch);
  return row;
}

/** Every meter for a tenant in a period, keyed by metric, zeros filled in. */
async function readMeters(tenantId, period = periodOf()) {
  const rows = await models.usage_meters.findAll({ where: { tenant_id: tenantId, period } });
  const byMetric = Object.fromEntries(rows.map((r) => [r.metric, r]));
  const out = {};
  for (const m of METRICS) {
    const r = byMetric[m.key];
    out[m.key] = {
      ...m,
      current: r?.current_value ?? 0,
      peak: r?.peak_value ?? 0,
      // What the invoice charges on: peak for capacity, running total for counters.
      billing_value: m.peaked ? (r?.peak_value ?? 0) : (r?.current_value ?? 0),
    };
  }
  return out;
}

/**
 * Refresh the capacity meters from the masters that own the data.
 *
 * Run before computing any invoice, so a tenant who never triggered a write path
 * is still metered honestly: the fleet table is the truth about how many cabs
 * exist, not a counter someone remembered to increment.
 */
async function syncMetersFromMasters(tenantId, when = new Date()) {
  const w = { tenant_id: tenantId };
  const [cabs, drivers, users] = await Promise.all([
    models.fleet_vehicles.count({ where: { ...w, status: 1 } }).catch(() => 0),
    models.drivers.count({ where: { ...w, status: 1 } }).catch(() => 0),
    models.admin_users.count({ where: { ...w, status: 1 } }).catch(() => 0),
  ]);
  await recordUsage(tenantId, "cabs", cabs, "set", when);
  await recordUsage(tenantId, "drivers", drivers, "set", when);
  await recordUsage(tenantId, "users", users, "set", when);
  return { cabs, drivers, users };
}

// ── pricing ─────────────────────────────────────────────────────────────────

const inr = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");

/**
 * Turn a plan + rates + meters into invoice lines and a total.
 *
 * Pure: no database, no clock. Everything it needs is an argument, so the
 * preview a tenant sees and the invoice Zenia issues run identical arithmetic
 * and cannot drift apart.
 */
function computeInvoice({ plan, rates, meters, addons = [], gstPercent = GST_PERCENT }) {
  const lines = [];
  let position = 0;
  const push = (kind, label, detail, quantity, unit_price, amount) =>
    lines.push({ kind, label, detail, quantity, unit_price, amount: Math.round(amount), position: position++ });

  const mode = rates.billing_mode;
  const wantsBase = mode === "flat" || mode === "hybrid" || rates.base_price > 0;
  const wantsCabs = mode === "per_cab" || mode === "hybrid";
  const wantsTrips = mode === "per_trip_pack" || mode === "hybrid";

  if (wantsBase && rates.base_price > 0) {
    push("base", `${plan?.name || "Plan"}: platform fee`, "per month", 1, rates.base_price, rates.base_price);
  }

  const peakCabs = meters?.cabs?.billing_value ?? 0;
  let billableCabs = 0;
  if (wantsCabs) {
    billableCabs = Math.max(0, peakCabs - rates.included_cabs);
    const amount = billableCabs * rates.price_per_cab;
    const detail = rates.included_cabs
      ? `${peakCabs} peak − ${rates.included_cabs} included = ${billableCabs} × ${inr(rates.price_per_cab)}`
      : `${billableCabs} cabs × ${inr(rates.price_per_cab)}`;
    push("cabs", "Cabs on the platform", detail, billableCabs, rates.price_per_cab, amount);
  }

  const trips = meters?.trips?.billing_value ?? 0;
  let packs = 0;
  if (wantsTrips) {
    const billableTrips = Math.max(0, trips - rates.included_trips);
    // Ceil: a started pack is a charged pack. That is what a "₹100 per 10 trips"
    // price means, and rounding down would give away up to 9 trips a month.
    packs = Math.ceil(billableTrips / Math.max(1, rates.trip_pack_size));
    const amount = packs * rates.price_per_trip_pack;
    const detail = rates.included_trips
      ? `${trips} trips − ${rates.included_trips} included → ${packs} × ${rates.trip_pack_size}-trip pack`
      : `${trips} trips → ${packs} × ${rates.trip_pack_size}-trip pack @ ${inr(rates.price_per_trip_pack)}`;
    push("trips", "Trip volume", detail, packs, rates.price_per_trip_pack, amount);
  }

  for (const a of addons) {
    if (!a || !(a.price_monthly > 0)) continue;
    push("addon", a.label || a.module_key, "add-on module", 1, a.price_monthly, a.price_monthly);
  }

  const subtotal = lines.reduce((s, l) => s + l.amount, 0);

  // Cycle discount and negotiated discount stack ADDITIVELY. Two 20% discounts
  // mean 40% off: which is what a salesperson promising "20% annual plus your
  // 20%" has actually told the customer.
  const cycleDiscount = rates.billing_cycle === "yearly" ? (rates.yearly_discount_pct || 0) : 0;
  const discountPct = Math.min(100, (rates.discount_percent || 0) + cycleDiscount);
  const discountAmount = Math.round((subtotal * discountPct) / 100);
  const taxable = subtotal - discountAmount;
  const gstAmount = Math.round((taxable * gstPercent) / 100);
  const total = taxable + gstAmount;

  return {
    lines,
    peak_cabs: peakCabs,
    billable_cabs: billableCabs,
    trips,
    billable_trip_packs: packs,
    subtotal,
    discount_percent: discountPct,
    discount_amount: discountAmount,
    taxable_amount: taxable,
    gst_percent: gstPercent,
    gst_amount: gstAmount,
    total,
    // A yearly subscription is billed as 12 already-discounted months.
    annualised: rates.billing_cycle === "yearly" ? total * 12 : null,
  };
}

/**
 * Load a tenant's plan + subscription + entitlement rows together.
 * Falls back to the lowest-order plan so a tenant created before this system
 * existed still resolves to something coherent rather than to nothing.
 */
async function loadContext(tenantId) {
  const [tenant, sub] = await Promise.all([
    models.tenants.findByPk(tenantId),
    models.tenant_subscriptions.findOne({ where: { tenant_id: tenantId } }),
  ]);
  const planKey = sub?.plan_key || tenant?.plan || "starter";
  let plan = await models.plans.findOne({ where: { plan_key: planKey } });
  if (!plan) plan = await models.plans.findOne({ order: [["display_order", "ASC"]] });
  const entitlementRows = await models.entitlements.findAll({ where: { tenant_id: tenantId } });
  return { tenant, sub, plan, entitlementRows };
}

/** Append-only audit. Never throws into the caller: a lost log must not lose the change. */
async function audit(entry) {
  try { await models.billing_audit.create({ ...entry, created_at: new Date() }); }
  catch (e) { console.error("[billing_audit]", e.message); }
}

module.exports = {
  GST_PERCENT, METRICS, METRIC_BY_KEY, FEATURE_CATALOG, LIMIT_CATALOG, BILLING_MODES, WORKSPACES,
  periodOf, recentPeriods, inr,
  resolveEntitlements, effectiveRates,
  recordUsage, readMeters, syncMetersFromMasters,
  computeInvoice, loadContext, audit,
};
