"use strict";
/**
 * ZENIA PLATFORM CONSOLE: /admin/v1/platform
 *
 * The side of the product only Zenia sees: the plan catalogue, every tenant's
 * subscription, what they are metering, and what they owe. Distinct from
 * /core/subscription, which is one tenant looking at their own bill.
 *
 * ACCESS: platform_admin only. Not merely "hidden in the UI": every route in
 * this file is refused for a tenant-bound account, because the data here is
 * every customer's commercial terms and a tenant must never see another's.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const bcrypt = require("bcryptjs");
const { models } = require("../db");
const { WORKSPACES, MODULES, BY_KEY, modulesForWorkspaces } = require("../modules");
const S = require("../services/subscription");
const docstore = require("../services/docstore");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });

// ── the gate ────────────────────────────────────────────────────────────────
router.use((req, res, next) => {
  if (req.admin?.role !== "platform_admin") {
    return fail(res, 403, "Platform console is restricted to Zenia platform administrators");
  }
  next();
});

const who = (req) => req.admin?.email || req.admin?.name || "platform_admin";

// Route ids are positive whole numbers; anything else is a plain 404 before
// any query runs (so no SQL error text can reach the caller).
router.param("id", (req, res, next, v) => (/^[1-9]\d{0,9}$/.test(String(v)) && Number(v) <= 2147483647
  ? next() : fail(res, 404, "Not found. Check the address and try again.")));

// ZeniaFleets Control Center (home, sales, pricing, customer ops). Mounted
// after the gate above, so it inherits the platform_admin check.
const control = require("./platform-control");
router.use(control);
const onboard = require("../services/tenant-onboard");

/** Indian financial year label for an invoice number: 2026-07 → "2026-27". */
function fyOf(period) {
  const [y, m] = String(period).split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

// ═══════════════════════════════════════════════════════════ catalog
/** Everything the plan editor needs to render itself: no hardcoded lists in the UI. */
router.get("/catalog", (_req, res) =>
  ok(res, {
    workspaces: Object.entries(WORKSPACES).map(([key, label]) => ({
      key, label, modules: modulesForWorkspaces([key]).length,
    })),
    modules: MODULES.map((m) => ({ key: m.key, label: m.label, workspace: m.workspace, group: m.group || null })),
    metrics: S.METRICS,
    features: S.FEATURE_CATALOG,
    limits: S.LIMIT_CATALOG,
    billing_modes: S.BILLING_MODES,
    gst_percent: S.GST_PERCENT,
  })
);

// ═══════════════════════════════════════════════════════════ overview
router.get("/overview", async (_req, res) => {
  const [plans, subs, tenants] = await Promise.all([
    models.plans.findAll({ order: [["display_order", "ASC"]] }),
    models.tenant_subscriptions.findAll(),
    models.tenants.findAll(),
  ]);
  const planByKey = Object.fromEntries(plans.map((p) => [p.plan_key, p]));
  const period = S.periodOf();

  // Run the real engine per tenant rather than a headline guess: MRR that
  // disagrees with the invoices is worse than no MRR at all.
  let mrr = 0;
  const rows = [];
  for (const t of tenants) {
    const sub = subs.find((s) => s.tenant_id === t.id) || null;
    const plan = planByKey[sub?.plan_key || t.plan] || null;
    if (!plan) continue;
    const meters = await S.readMeters(t.id, period);
    const rates = S.effectiveRates(plan, sub);
    const inv = S.computeInvoice({ plan, rates, meters });
    mrr += inv.taxable_amount;
    rows.push({
      tenant_id: t.id, name: t.name, plan_key: plan.plan_key, plan_name: plan.name,
      color: plan.color, status: sub?.status || "active", payment_status: sub?.payment_status || "pending",
      cabs: meters.cabs.billing_value, trips: meters.trips.billing_value,
      monthly: inv.taxable_amount, monthly_label: S.inr(inv.taxable_amount),
    });
  }

  const distribution = plans.map((p) => ({
    plan_key: p.plan_key, name: p.name, color: p.color,
    tenants: rows.filter((r) => r.plan_key === p.plan_key).length,
  }));

  const unpaid = await models.platform_invoices.count({ where: { status: { [Op.in]: ["issued", "draft"] } } });

  return ok(res, {
    period,
    kpis: {
      tenants: tenants.length,
      active: rows.filter((r) => r.status === "active").length,
      suspended: rows.filter((r) => r.status === "suspended").length,
      mrr, mrr_label: S.inr(mrr), arr_label: S.inr(mrr * 12),
      cabs: rows.reduce((a, r) => a + r.cabs, 0),
      trips: rows.reduce((a, r) => a + r.trips, 0),
      unpaid_invoices: unpaid,
    },
    distribution,
    tenants: rows.sort((a, b) => b.monthly - a.monthly),
  });
});

// ═══════════════════════════════════════════════════════════ plans
router.get("/plans", async (_req, res) => {
  const plans = await models.plans.findAll({ order: [["display_order", "ASC"]] });
  const subs = await models.tenant_subscriptions.findAll();
  return ok(res, {
    plans: plans.map((p) => ({
      ...p.toJSON(),
      tenants: subs.filter((s) => s.plan_key === p.plan_key).length,
      module_count: Array.isArray(p.enabled_modules)
        ? p.enabled_modules.length
        : modulesForWorkspaces(p.enabled_workspaces || []).length,
    })),
  });
});

const PLAN_WRITABLE = [
  "name", "description", "status", "color", "display_order", "billing_mode",
  "base_price", "price_per_cab", "included_cabs", "trip_pack_size",
  "price_per_trip_pack", "included_trips", "yearly_discount_pct",
  "enabled_workspaces", "enabled_modules", "limits", "features",
];

router.post("/plans", async (req, res) => {
  const b = req.body || {};
  const key = String(b.plan_key || "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (!key) return fail(res, 400, "plan_key is required");
  if (await models.plans.findOne({ where: { plan_key: key } })) return fail(res, 409, "That plan key already exists");
  const plan = await models.plans.create({
    plan_key: key,
    name: b.name || key,
    enabled_workspaces: b.enabled_workspaces || ["fleet_ops", "enterprise_core"],
    limits: b.limits || {},
    features: b.features || {},
    ...Object.fromEntries(PLAN_WRITABLE.filter((f) => b[f] !== undefined).map((f) => [f, b[f]])),
  });
  await S.audit({ scope: "plan", entity: key, field: "created", new_value: plan.name, changed_by: who(req), reason: b.reason });
  return ok(res, { plan });
});

router.patch("/plans/:key", async (req, res) => {
  const plan = await models.plans.findOne({ where: { plan_key: req.params.key } });
  if (!plan) return fail(res, 404, "Plan not found");
  const b = req.body || {};
  const patch = {};
  for (const f of PLAN_WRITABLE) if (b[f] !== undefined) patch[f] = b[f];
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to update");

  // Field-level audit BEFORE the write, so old values are still readable.
  for (const [f, v] of Object.entries(patch)) {
    const oldV = plan[f];
    const a = typeof oldV === "object" ? JSON.stringify(oldV) : String(oldV ?? "");
    const bb = typeof v === "object" ? JSON.stringify(v) : String(v ?? "");
    if (a !== bb) {
      await S.audit({ scope: "plan", entity: plan.plan_key, field: f, old_value: a.slice(0, 255), new_value: bb.slice(0, 255), changed_by: who(req), reason: b.reason });
    }
  }
  await plan.update({ ...patch, updated_at: new Date() });

  const affected = await models.tenant_subscriptions.count({ where: { plan_key: plan.plan_key } });
  return ok(res, { plan, tenants_affected: affected });
});

router.delete("/plans/:key", async (req, res) => {
  const plan = await models.plans.findOne({ where: { plan_key: req.params.key } });
  if (!plan) return fail(res, 404, "Plan not found");
  if (plan.is_system) return fail(res, 400, "System plans cannot be deleted: archive it instead");
  const inUse = await models.tenant_subscriptions.count({ where: { plan_key: plan.plan_key } });
  if (inUse) return fail(res, 400, `${inUse} tenant(s) are on this plan: move them first`);
  await plan.destroy();
  await S.audit({ scope: "plan", entity: req.params.key, field: "deleted", old_value: plan.name, changed_by: who(req) });
  return ok(res, { deleted: req.params.key });
});

// ═══════════════════════════════════════════════════════════ tenants
router.get("/tenants", async (_req, res) => {
  const [tenants, subs, plans] = await Promise.all([
    models.tenants.findAll({ order: [["id", "ASC"]] }),
    models.tenant_subscriptions.findAll(),
    models.plans.findAll(),
  ]);
  const planByKey = Object.fromEntries(plans.map((p) => [p.plan_key, p]));
  const subByTenant = {};
  for (const s of subs) if (!subByTenant[s.tenant_id]) subByTenant[s.tenant_id] = s;
  const period = S.periodOf();
  // Batched: one query each for meters, entitlements and every onboarding
  // fact, grouped by tenant, instead of about 16 queries per tenant.
  const ids = tenants.map((t) => t.id);
  const [metersBy, entRows, onbBy] = await Promise.all([
    control.metersByTenant(ids, period),
    ids.length ? models.entitlements.findAll({ where: { tenant_id: ids } }) : [],
    control.onboardingMany(tenants, subByTenant).catch((e) => { console.error("[platform] onboarding batch:", e.message); return {}; }),
  ]);
  const entsBy = {};
  for (const e of entRows) (entsBy[e.tenant_id] = entsBy[e.tenant_id] || []).push(e);
  const out = [];
  for (const t of tenants) {
    const sub = subByTenant[t.id] || null;
    const plan = planByKey[sub?.plan_key || t.plan] || null;
    const meters = metersBy[t.id];
    const rates = plan ? S.effectiveRates(plan, sub) : null;
    const inv = plan ? S.computeInvoice({ plan, rates, meters }) : null;
    const ents = entsBy[t.id] || [];
    const resolved = plan ? S.resolveEntitlements(plan, sub, ents) : null;
    out.push({
      id: t.id, name: t.name, slug: t.slug, status: t.status,
      plan_key: plan?.plan_key || null, plan_name: plan?.name || "No plan", plan_color: plan?.color,
      billing_cycle: sub?.billing_cycle || "monthly",
      sub_status: sub?.status || "active", payment_status: sub?.payment_status || "pending",
      renewal_date: sub?.renewal_date || null,
      discount_percent: sub?.discount_percent || 0,
      workspaces: resolved?.workspaces || [],
      workspace_count: (resolved?.workspaces || []).length,
      module_count: (resolved?.modules || []).length,
      cabs: meters.cabs.billing_value, drivers: meters.drivers.billing_value,
      trips: meters.trips.billing_value, users: meters.users.billing_value,
      monthly: inv?.taxable_amount || 0, monthly_label: S.inr(inv?.taxable_amount || 0),
      has_overrides: !!(sub && (sub.price_per_cab != null || sub.base_price != null || sub.custom_workspaces || sub.custom_modules)),
      // Control Center (additive): commercial account type and onboarding
      account_type: sub?.account_type || "paying",
      trial_ends_at: sub?.trial_ends_at || null,
      trial_days_left: sub?.trial_ends_at ? Math.ceil((new Date(sub.trial_ends_at).getTime() - Date.now()) / 864e5) : null,
      onboarding_progress: onbBy[t.id]?.progress ?? null,
      lead_id: sub?.lead_id || null,
    });
  }
  return ok(res, { tenants: out, period });
});

/**
 * Onboard a new tenant: the "we sold Zenia to someone" button.
 *
 * One call does everything a new customer needs to exist: the tenant row, a
 * subscription on the chosen plan, entitlements for that plan's workspaces, and
 * their folder in the document bucket (ZENIA_DOCS/<SLUG>/…). Splitting these
 * across four screens is how a tenant ends up half-created: able to log in,
 * but with uploads failing because nobody ran the storage step.
 */
router.post("/tenants", async (req, res) => {
  const b = req.body || {};
  // Validation of EVERY field happens before any write, and the writes run in
  // one transaction (services/tenant-onboard.js). The first admin's password is
  // supplied by the operator here, never generated: an invented one would have
  // to travel back through this response and then through chat or email.
  try {
    const r = await onboard.createTenant({
      name: b.name, slug: b.slug, plan_key: b.plan_key, billing_cycle: b.billing_cycle,
      workspaces: b.workspaces, cabs_limit: b.cabs_limit, trial: !!b.trial,
      admin_email: b.admin_email, admin_name: b.admin_name, admin_password: b.admin_password,
      reason: b.reason,
    }, { actor: who(req) });
    return ok(res, {
      tenant: r.tenant, plan: r.plan, workspaces: r.workspaces, modules: r.modules,
      admin_user: r.admin_user, storage: r.storage,
    });
  } catch (e) {
    if (e instanceof onboard.OnboardError) return fail(res, e.status, e.message);
    console.error("[platform] tenant create failed:", e.message);
    return fail(res, 500, `Could not create the tenant, nothing was saved: ${e.message}`);
  }
});

/** Re-run folder provisioning for a tenant whose bucket layout is missing. */
router.post("/tenants/:id/provision-storage", async (req, res) => {
  const tenant = await models.tenants.findByPk(Number(req.params.id));
  if (!tenant) return fail(res, 404, "Tenant not found");
  try {
    const r = await docstore.provisionTenant(tenant.slug);
    return ok(res, { storage: { ok: true, ...r } });
  } catch (e) {
    return fail(res, 502, `Could not provision storage: ${e.message}`);
  }
});

router.get("/tenants/:id", async (req, res) => {
  const id = Number(req.params.id);
  const { tenant, sub, plan, entitlementRows } = await S.loadContext(id);
  if (!tenant) return fail(res, 404, "Tenant not found");

  await S.syncMetersFromMasters(id);
  const period = req.query.period || S.periodOf();
  const meters = await S.readMeters(id, period);
  const rates = S.effectiveRates(plan, sub);
  const resolved = S.resolveEntitlements(plan, sub, entitlementRows);

  // Add-ons = enabled entitlement rows carrying their own price, i.e. modules
  // sold on top of the plan rather than included in it.
  const addons = entitlementRows
    .filter((r) => Number(r.enabled) === 1 && r.price_monthly > 0)
    .map((r) => ({ module_key: r.module_key, label: BY_KEY[r.module_key]?.label || r.module_key, price_monthly: r.price_monthly }));

  const preview = S.computeInvoice({ plan, rates, meters, addons });
  const [invoices, auditRows, plans] = await Promise.all([
    models.platform_invoices.findAll({ where: { tenant_id: id }, order: [["period", "DESC"]], limit: 12 }),
    models.billing_audit.findAll({ where: { tenant_id: id }, order: [["id", "DESC"]], limit: 30 }),
    models.plans.findAll({ order: [["display_order", "ASC"]] }),
  ]);

  // Usage against the plan's limits: the number that tells sales when to call.
  const usage = S.METRICS.map((m) => {
    const lim = resolved.limits?.[m.limit_key];
    const val = meters[m.key].billing_value;
    const unlimited = lim === -1 || lim === undefined || lim === null;
    return {
      key: m.key, label: m.label, value: val, limit: unlimited ? null : lim,
      pct: unlimited ? null : Math.min(100, Math.round((val / Math.max(1, lim)) * 100)),
      over: !unlimited && val > lim,
    };
  });

  return ok(res, {
    tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug, status: tenant.status },
    subscription: sub,
    plan,
    plans: plans.map((p) => ({ plan_key: p.plan_key, name: p.name, color: p.color, billing_mode: p.billing_mode })),
    rates, resolved, usage, addons,
    period, preview,
    invoices, audit: auditRows,
    workspaces: Object.entries(WORKSPACES).map(([key, label]) => ({
      key, label, on: resolved.workspaces.includes(key),
      modules: modulesForWorkspaces([key]).map((k) => ({
        key: k, label: BY_KEY[k]?.label || k, on: resolved.modules.includes(k),
      })),
    })),
  });
});

/** Change a tenant's plan, cycle, negotiated rates or status: every field audited. */
router.patch("/tenants/:id/subscription", async (req, res) => {
  const id = Number(req.params.id);
  const tenant = await models.tenants.findByPk(id);
  if (!tenant) return fail(res, 404, "Tenant not found");
  const b = req.body || {};

  if (b.plan_key && !(await models.plans.findOne({ where: { plan_key: b.plan_key } }))) {
    return fail(res, 400, "Unknown plan_key");
  }

  const [sub] = await models.tenant_subscriptions.findOrCreate({
    where: { tenant_id: id },
    defaults: { tenant_id: id, plan_key: b.plan_key || tenant.plan || "starter", billing_name: tenant.name },
  });

  const WRITABLE = [
    "plan_key", "billing_cycle", "status", "payment_status", "base_price", "price_per_cab",
    "included_cabs", "price_per_trip_pack", "included_trips", "discount_percent",
    "custom_workspaces", "custom_modules", "custom_limits", "renewal_date", "trial_ends_at",
    "gstin", "billing_name", "billing_address", "billing_email",
  ];
  const patch = {};
  for (const f of WRITABLE) if (b[f] !== undefined) patch[f] = b[f];
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to update");

  for (const [f, v] of Object.entries(patch)) {
    const oldV = sub[f];
    const a = typeof oldV === "object" && oldV !== null ? JSON.stringify(oldV) : String(oldV ?? "");
    const bb = typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "");
    if (a !== bb) {
      await S.audit({
        tenant_id: id, tenant_name: tenant.name, scope: "subscription", entity: sub.plan_key,
        field: f, old_value: a.slice(0, 255), new_value: bb.slice(0, 255),
        changed_by: who(req), reason: b.reason,
      });
    }
  }
  await sub.update({ ...patch, updated_at: new Date() });
  // the sign-in status cache (routes/admin.js) must see a suspension at once
  if (patch.status !== undefined) control.forgetTenantStatus?.(id);

  // Mirror the tier onto tenants.plan so the pre-existing entitlement path and
  // anything still reading tenants.plan agree with the subscription record.
  if (patch.plan_key) await tenant.update({ plan: patch.plan_key, updated_at: new Date() });

  // A plan change rewrites which workspaces the tenant holds, unless they are on
  // a bespoke allow-list: in which case the negotiated list wins.
  if (patch.plan_key && !sub.custom_workspaces) {
    const plan = await models.plans.findOne({ where: { plan_key: patch.plan_key } });
    if (plan) await tenant.update({ workspaces: plan.enabled_workspaces || [], updated_at: new Date() });
  }
  return ok(res, { subscription: sub });
});

/** Grant/revoke one workspace for one tenant: the bespoke-deal lever. */
router.patch("/tenants/:id/workspaces", async (req, res) => {
  const id = Number(req.params.id);
  const { key, on } = req.body || {};
  if (!WORKSPACES[key]) return fail(res, 400, "Unknown workspace");
  const tenant = await models.tenants.findByPk(id);
  if (!tenant) return fail(res, 404, "Tenant not found");
  const { sub, plan, entitlementRows } = await S.loadContext(id);
  const resolved = S.resolveEntitlements(plan, sub, entitlementRows);

  const next = new Set(resolved.workspaces);
  if (on) next.add(key); else next.delete(key);
  if (!on && key === "enterprise_core") {
    return fail(res, 400, "Enterprise Core holds the masters every workspace reads: it cannot be revoked");
  }
  if (!next.size) return fail(res, 400, "A tenant must keep at least one workspace");

  const [row] = await models.tenant_subscriptions.findOrCreate({
    where: { tenant_id: id }, defaults: { tenant_id: id, plan_key: plan?.plan_key || "starter" },
  });
  // Diverging from the plan is itself the record that this is a bespoke deal.
  await row.update({ custom_workspaces: [...next], updated_at: new Date() });
  await tenant.update({ workspaces: [...next], updated_at: new Date() });

  const keys = modulesForWorkspaces([key]);
  for (const module_key of keys) {
    await models.entitlements.findOrCreate({
      where: { tenant_id: id, module_key },
      defaults: { tenant_id: id, module_key, enabled: on ? 1 : 0 },
    });
    await models.entitlements.update({ enabled: on ? 1 : 0 }, { where: { tenant_id: id, module_key } });
  }
  await S.audit({
    tenant_id: id, tenant_name: tenant.name, scope: "workspace", entity: key,
    field: "enabled", old_value: String(!on), new_value: String(!!on), changed_by: who(req), reason: req.body?.reason,
  });
  return ok(res, { key, on: !!on, workspaces: [...next], modules_affected: keys.length });
});

/** Per-module toggle + add-on pricing inside a purchased workspace. */
router.patch("/tenants/:id/modules", async (req, res) => {
  const id = Number(req.params.id);
  const { module_key, on, price_monthly } = req.body || {};
  if (!BY_KEY[module_key]) return fail(res, 400, "Unknown module_key");
  const tenant = await models.tenants.findByPk(id);
  if (!tenant) return fail(res, 404, "Tenant not found");
  const [row] = await models.entitlements.findOrCreate({
    where: { tenant_id: id, module_key },
    defaults: { tenant_id: id, module_key, enabled: on ? 1 : 0 },
  });
  const patch = { enabled: on ? 1 : 0, updated_at: new Date() };
  if (price_monthly !== undefined) patch.price_monthly = price_monthly;
  await S.audit({
    tenant_id: id, tenant_name: tenant.name, scope: "subscription", entity: module_key,
    field: "module_enabled", old_value: String(Number(row.enabled) === 1), new_value: String(!!on),
    changed_by: who(req), reason: req.body?.reason,
  });
  await row.update(patch);
  return ok(res, { module_key, on: !!on, price_monthly: row.price_monthly });
});

// ═══════════════════════════════════════════════════════════ invoices
/**
 * Issue the invoice for a period. Idempotent per (tenant, period): re-running
 * returns the existing document rather than minting a second one, because an
 * accidental double-run must never produce two bills for one month.
 */
router.post("/tenants/:id/invoice", async (req, res) => {
  const id = Number(req.params.id);
  const period = req.body?.period || S.periodOf();
  const { tenant, sub, plan, entitlementRows } = await S.loadContext(id);
  if (!tenant) return fail(res, 404, "Tenant not found");
  if (!plan) return fail(res, 400, "Tenant has no resolvable plan");

  const existing = await models.platform_invoices.findOne({ where: { tenant_id: id, period } });
  if (existing) {
    const lines = await models.platform_invoice_lines.findAll({ where: { invoice_id: existing.id }, order: [["position", "ASC"]] });
    return ok(res, { invoice: existing, lines, already_existed: true });
  }

  // A trial converted to paying is billed from the month it converted. The
  // months before were the free trial; billing them now would charge the
  // trial's cabs at the new prices. Tenants never converted are unaffected.
  const converted = await models.billing_audit.findOne({
    where: { tenant_id: id, field: "account_type", old_value: "trial", new_value: "paying" },
    order: [["created_at", "DESC"]],
  });
  const paidFrom = converted ? S.periodOf(new Date(converted.created_at)) : null;
  if (paidFrom && String(period) < paidFrom) {
    return fail(res, 409, `${tenant.name} was on a free trial in ${period}. Paid billing starts in ${paidFrom}, the month it was converted.`);
  }

  if (period === S.periodOf()) await S.syncMetersFromMasters(id);
  const meters = await S.readMeters(id, period);
  const rates = S.effectiveRates(plan, sub);
  const addons = entitlementRows
    .filter((r) => Number(r.enabled) === 1 && r.price_monthly > 0)
    .map((r) => ({ module_key: r.module_key, label: BY_KEY[r.module_key]?.label || r.module_key, price_monthly: r.price_monthly }));
  const c = S.computeInvoice({ plan, rates, meters, addons });

  const seq = (await models.platform_invoices.count()) + 1;
  const invoice = await models.platform_invoices.create({
    invoice_no: `ZEN/${fyOf(period)}/${String(seq).padStart(4, "0")}`,
    tenant_id: id, period,
    tenant_name: sub?.billing_name || tenant.name,
    gstin: sub?.gstin || null,
    billing_address: sub?.billing_address || null,
    plan_key: plan.plan_key, plan_name: plan.name, billing_cycle: rates.billing_cycle,
    peak_cabs: c.peak_cabs, billable_cabs: c.billable_cabs,
    trips: c.trips, billable_trip_packs: c.billable_trip_packs,
    subtotal: c.subtotal, discount_amount: c.discount_amount, taxable_amount: c.taxable_amount,
    gst_percent: c.gst_percent, gst_amount: c.gst_amount, total: c.total,
    status: "issued", issued_at: new Date(), due_at: new Date(Date.now() + 7 * 864e5),
  });
  for (const l of c.lines) await models.platform_invoice_lines.create({ ...l, invoice_id: invoice.id });

  await S.audit({
    tenant_id: id, tenant_name: tenant.name, scope: "invoice", entity: invoice.invoice_no,
    field: "issued", new_value: String(c.total), changed_by: who(req),
  });
  const lines = await models.platform_invoice_lines.findAll({ where: { invoice_id: invoice.id }, order: [["position", "ASC"]] });
  return ok(res, { invoice, lines });
});

router.get("/invoices", async (req, res) => {
  const where = {};
  if (req.query.status) where.status = req.query.status;
  if (req.query.tenant_id) where.tenant_id = Number(req.query.tenant_id);
  const invoices = await models.platform_invoices.findAll({ where, order: [["id", "DESC"]], limit: 200 });
  const tenants = await models.tenants.findAll();
  const nameById = Object.fromEntries(tenants.map((t) => [t.id, t.name]));
  return ok(res, {
    invoices: invoices.map((i) => ({ ...i.toJSON(), tenant_name: i.tenant_name || nameById[i.tenant_id] })),
    totals: {
      issued: invoices.filter((i) => i.status === "issued").reduce((a, i) => a + i.total, 0),
      paid: invoices.filter((i) => i.status === "paid").reduce((a, i) => a + i.total, 0),
    },
  });
});

router.get("/invoices/:id", async (req, res) => {
  const invoice = await models.platform_invoices.findByPk(Number(req.params.id));
  if (!invoice) return fail(res, 404, "Invoice not found");
  const lines = await models.platform_invoice_lines.findAll({ where: { invoice_id: invoice.id }, order: [["position", "ASC"]] });
  return ok(res, { invoice, lines });
});

router.patch("/invoices/:id", async (req, res) => {
  const invoice = await models.platform_invoices.findByPk(Number(req.params.id));
  if (!invoice) return fail(res, 404, "Invoice not found");
  const { status, payment_ref } = req.body || {};
  if (!["issued", "paid", "void"].includes(status)) return fail(res, 400, "status must be issued | paid | void");
  await S.audit({
    tenant_id: invoice.tenant_id, tenant_name: invoice.tenant_name, scope: "invoice",
    entity: invoice.invoice_no, field: "status", old_value: invoice.status, new_value: status,
    changed_by: who(req), reason: req.body?.reason,
  });
  await invoice.update({
    status, payment_ref: payment_ref || invoice.payment_ref,
    paid_at: status === "paid" ? new Date() : null, updated_at: new Date(),
  });
  // The subscription's payment flag follows the invoice, so a suspended-for-
  // non-payment tenant is released the moment the money is recorded.
  if (status === "paid") {
    await models.tenant_subscriptions.update({ payment_status: "paid" }, { where: { tenant_id: invoice.tenant_id } });
  }
  return ok(res, { invoice });
});

// ═══════════════════════════════════════════════════════════ audit
router.get("/audit", async (req, res) => {
  const where = {};
  if (req.query.tenant_id) where.tenant_id = Number(req.query.tenant_id);
  if (req.query.scope) where.scope = req.query.scope;
  const rows = await models.billing_audit.findAll({ where, order: [["id", "DESC"]], limit: 300 });
  return ok(res, { audit: rows });
});

module.exports = router;
