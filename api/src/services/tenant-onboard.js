"use strict";
/**
 * TENANT ONBOARDING: one function creates a tenant, used by both
 *   POST /admin/v1/platform/tenants               (existing "new tenant" form)
 *   POST /admin/v1/platform/sales/leads/:id/start-trial   (Control Center)
 *
 * Order matters and is the point of this file:
 *   1. VALIDATE EVERYTHING (name, slug, plan, workspaces, admin email, password)
 *      before a single row is written. The old route created the tenant and
 *      THEN refused a short password, leaving a half-made tenant behind.
 *   2. WRITE in one transaction: tenant, subscription, entitlements, the
 *      "super" role, the first admin, and the default notification templates,
 *      rules and dry-run providers. Either all of it exists or none of it does.
 *   3. AFTER COMMIT, best effort: the document folder, the billing audit row,
 *      and optional demo data. A failure there never undoes the tenant.
 *
 * seedNotifyDefaults() is the per-tenant half of migrate-notify.js, moved here
 * so a new tenant gets the same templates/rules/providers on day one instead of
 * waiting for the next deploy's migration run. migrate-notify calls it too.
 */
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { sequelize, models } = require("../db");
const { WORKSPACES, modulesForWorkspaces } = require("../modules");

// ── notification defaults (shared with migrate-notify.js) ───────────────────
// Quiet hours 21:30 to 08:00 IST for everything that is not time-critical;
// dedupe windows stop the daily sweeps from repeating.
const RULE_DEFAULTS = {
  quiet_start_min: 21 * 60 + 30,
  quiet_end_min: 8 * 60,
  sweeps: 20 * 60,        // 20h dedupe for anything a daily sweep can re-emit
};
const SWEEP_EVENTS = new Set([
  "fleet.document_expiring", "fleet.payment_overdue", "fleet.enquiry_followup_due",
  "rider.abandoned_quote", "rider.abandoned_quote_24h",
  "corp.trip_awaiting_driver",
  "corp.contract_expiring", "corp.invoice_overdue",
  "gov.tender_deadline_near", "gov.contract_expiring", "gov.vendor_doc_expiring",
  "gov.driver_verification_expiring", "gov.vehicle_doc_expiring", "gov.invoice_overdue",
  "gov.bg_expiring", "gov.fd_maturing",
  "core.vehicle_doc_expiring", "core.driver_doc_expiring",
  "core.plan_limit_near", "core.plan_invoice_due", "core.plan_expiring",
  // QA-2026-11: expired documents (day 0, then weekly) are swept too
  "core.vehicle_doc_expired", "core.driver_doc_expired",
]);
// QA-2026-11: action events that can repeat for the same thing within minutes.
// The control tower re-raises an alert for a vehicle every time its source
// window lapses (400 rows for one booking locally); one message an hour per
// vehicle and recipient is enough.
const DEDUPE_DEFAULTS = { "rental.gps_alert": 60 };

/**
 * Default templates, rules and providers for ONE tenant. Idempotent: only
 * missing rows are created, an edited row is never overwritten.
 * → { templates, rules, providers } counts of rows created.
 */
async function seedNotifyDefaults(tenantId, { transaction, providers: seedProviders = true } = {}) {
  const catalogue = require("./notify/catalogue");
  const defaults = require("./notify/templates-default");
  const renderer = require("./notify/render");
  const opt = transaction ? { transaction } : {};
  let t = 0, r = 0, p = 0;

  const haveT = new Set((await models.notif_templates.findAll({
    where: { tenant_id: tenantId }, attributes: ["event_key", "channel", "name"], raw: true, ...opt,
  })).map((x) => `${x.event_key}|${x.channel}|${x.name}`));
  const newT = [];
  for (const d of defaults.all()) {
    const k = `${d.event_key}|${d.channel}|${d.name}`;
    if (haveT.has(k)) continue;
    haveT.add(k);
    const ev = catalogue.get(d.event_key);
    const now = new Date();
    newT.push({
      tenant_id: tenantId, event_key: d.event_key, channel: d.channel, locale: "en",
      name: d.name, recipient_roles: JSON.stringify(d.roles || []),
      category: ev.category, subject: d.subject || null, body: d.body,
      // Named → positional, in the order the body uses them. Binding a real
      // ZeniaChat template later only has to match this order.
      variable_map: JSON.stringify(renderer.extractVars(d.body)),
      approval_status: "none", status: 1, version: 1,
      created_at: now, updated_at: now,
    });
  }
  if (newT.length) { await models.notif_templates.bulkCreate(newT, opt); t = newT.length; }

  const haveR = new Set((await models.notif_rules.findAll({
    where: { tenant_id: tenantId }, attributes: ["event_key"], raw: true, ...opt,
  })).map((x) => x.event_key));
  const newR = [];
  for (const e of catalogue.EVENTS) {
    if (haveR.has(e.key)) continue;
    haveR.add(e.key);
    const now = new Date();
    newR.push({
      tenant_id: tenantId, event_key: e.key,
      // Priority 1 on by default; the rest are catalogued but silent until an
      // operator turns them on.
      enabled: e.priority === 1,
      channels: null, recipient_roles: null, delay_minutes: 0,
      quiet_start_min: e.bypass_quiet_hours ? null : RULE_DEFAULTS.quiet_start_min,
      quiet_end_min: e.bypass_quiet_hours ? null : RULE_DEFAULTS.quiet_end_min,
      dedupe_window_minutes: SWEEP_EVENTS.has(e.key) ? RULE_DEFAULTS.sweeps : (DEDUPE_DEFAULTS[e.key] || 0),
      created_at: now, updated_at: now,
    });
  }
  if (newR.length) { await models.notif_rules.bulkCreate(newR, opt); r = newR.length; }

  // Providers: WhatsApp points at ZeniaChat, email at SMTP, and BOTH start in
  // dry_run. Nothing reaches a real person until someone flips a channel live.
  // Only a platform-owned tenant (PLATFORM_ENV_CRED_TENANTS, default Pulpit)
  // is pointed at the server's own keys; every other tenant starts with no
  // key and pastes its own (sealed). Existing rows are never touched here.
  if (!seedProviders) return { templates: t, rules: r, providers: p };
  const platformKeys = require("./notify/secretbox").isPlatformEnvTenant(tenantId);
  // QA-2026-11: in-app rows are read by GET /notify/inbox, so the channel gets
  // the in-app inbox driver rather than the mock.
  for (const [channel, driver] of [["whatsapp", "zeniachat"], ["email", "smtp"], ["sms", "mock"], ["inapp", "inapp"]]) {
    const exists = await models.notif_providers.findOne({ where: { tenant_id: tenantId, channel }, ...opt });
    if (exists) continue;
    await models.notif_providers.create({
      tenant_id: tenantId, channel, driver,
      mode: channel === "inapp" ? "live" : "dry_run",   // in-app has no third party to reach
      config: channel === "whatsapp"
        ? JSON.stringify({ base_url: process.env.ZENIACHAT_URL || "http://65.2.146.64" })
        : JSON.stringify({}),
      secret_env: !platformKeys ? null
        : (channel === "whatsapp" ? "ZENIACHAT_API_KEY" : (channel === "email" ? "SMTP_PASSWORD" : null)),
      status: 1, created_at: new Date(), updated_at: new Date(),
    }, opt);
    p++;
  }
  return { templates: t, rules: r, providers: p };
}

/**
 * QA-2026-11: remove a tenant's notification rows. Tenant deletion (tests,
 * cancelled trials) left notif_outbox rows behind: 2,122 locally. This file
 * has no tenant delete path of its own; whoever deletes a tenant calls this
 * first (inside the same transaction when there is one). Returns per-table
 * counts. Opt-outs are KEPT: consent history is not erasable, and a number
 * that said STOP must stay stopped if the company comes back.
 */
async function purgeTenantNotifications(tenantId, { transaction } = {}) {
  const tid = Number(tenantId);
  if (!tid) throw new Error("purgeTenantNotifications needs a tenant id");
  const opt = transaction ? { transaction } : {};
  const out = {};
  for (const m of ["notif_outbox", "notif_templates", "notif_rules", "notif_providers", "notif_carousels"]) {
    if (!models[m]) continue;
    out[m] = await models[m].destroy({ where: { tenant_id: tid }, ...opt });
  }
  try {
    const [res] = await sequelize.query("DELETE FROM notif_settings WHERE tenant_id = ?", { replacements: [tid], ...opt });
    out.notif_settings = res && res.affectedRows != null ? res.affectedRows : 0;
  } catch { out.notif_settings = 0; }
  return out;
}

// ── validation helpers ──────────────────────────────────────────────────────
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function slugify(raw) {
  return String(raw || "").trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

/** A strong one-time password: 20 chars, upper + lower + digit + symbol. */
function generatePassword() {
  const body = crypto.randomBytes(15).toString("base64url"); // 20 url-safe chars
  return `Zf${body.slice(0, 14)}#${crypto.randomInt(10, 99)}a`;
}

function passwordProblem(pw) {
  if (typeof pw !== "string" || pw.length < 10) return "Set an initial password of at least 10 characters for the tenant's first admin, or leave the email blank and add the user later.";
  if (pw.length > 72) return "That password is too long. Use 72 characters or fewer.";
  return null;
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

class OnboardError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/**
 * Validate a tenant-create request without writing anything.
 * → { name, slug, plan, workspaces, moduleKeys, cycle, admin: {email,name,password}|null, ... }
 * Throws OnboardError(status, message).
 */
async function validateCreate(b) {
  const name = String(b.name || "").trim();
  if (name.length < 2) throw new OnboardError(400, "Company name is required");

  // The slug becomes the S3 folder and can never change afterwards without
  // orphaning every document already filed under it, so it is validated hard.
  const slug = slugify(b.slug || name);
  if (slug.length < 2) throw new OnboardError(400, "Could not derive a usable slug from that name. Supply one.");
  if (await models.tenants.findOne({ where: { slug } })) {
    throw new OnboardError(409, `The slug "${slug}" is already taken by another tenant.`);
  }

  const plan = await models.plans.findOne({ where: { plan_key: String(b.plan_key || "") } });
  if (!plan) throw new OnboardError(400, "Choose a plan that exists");

  const cycle = b.billing_cycle === "yearly" ? "yearly" : "monthly";
  // plans.enabled_workspaces, NOT plan.workspaces (which does not exist and
  // silently yields [], creating a tenant who can log in and see nothing).
  let workspaces = Array.isArray(b.workspaces) && b.workspaces.length
    ? b.workspaces.filter((w) => WORKSPACES[w])
    : (plan.enabled_workspaces || []);
  if (b.ensure_core && workspaces.length && !workspaces.includes("enterprise_core")) workspaces = [...workspaces, "enterprise_core"];
  workspaces = [...new Set(workspaces)];
  if (!workspaces.length) {
    throw new OnboardError(400, `Plan "${plan.plan_key}" grants no workspaces. Pick another plan, or pass workspaces explicitly.`);
  }

  // a plan may narrow its workspaces to specific modules; null means all of them
  const narrowed = Array.isArray(plan.enabled_modules) && plan.enabled_modules.length
    ? new Set(plan.enabled_modules) : null;
  const moduleKeys = modulesForWorkspaces(workspaces).filter((k) => !narrowed || narrowed.has(k));

  let admin = null;
  if (b.admin_email) {
    const email = String(b.admin_email).trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 191) throw new OnboardError(400, "Enter a valid email address for the first admin");
    const password = b.generate_password ? generatePassword() : String(b.admin_password || "");
    const prob = passwordProblem(password);
    if (prob) throw new OnboardError(400, prob);
    if (await models.admin_users.findOne({ where: { email } })) {
      throw new OnboardError(409, `${email} already has an account on ZeniaFleets.`);
    }
    admin = { email, name: String(b.admin_name || name).trim().slice(0, 120) || name, password, generated: !!b.generate_password };
  } else if (b.require_admin) {
    throw new OnboardError(400, "The first admin's email is required");
  }

  const trialDays = b.trial ? Math.max(1, Math.min(90, Math.round(Number(b.trial_days) || 14))) : 0;
  const ACCOUNT_TYPES = ["paying", "trial", "demo", "internal"];
  const accountType = b.trial ? "trial" : (ACCOUNT_TYPES.includes(b.account_type) ? b.account_type : "paying");

  return {
    name, slug, plan, workspaces, moduleKeys, cycle, admin, trialDays, accountType,
    cabsLimit: b.cabs_limit != null && Number.isFinite(Number(b.cabs_limit)) ? Number(b.cabs_limit) : 50,
    leadId: b.lead_id ? Number(b.lead_id) : null,
    billingEmail: admin?.email || (b.admin_email ? String(b.admin_email).trim().toLowerCase() : null),
  };
}

/**
 * Create a tenant end to end. Throws OnboardError for anything the caller got
 * wrong; nothing is written in that case.
 * → { tenant, plan, workspaces, modules, admin_user, temp_password?, notify, storage, demo }
 */
async function createTenant(body, { actor = "platform_admin", demoWorkspaces = null } = {}) {
  const v = await validateCreate(body || {});
  const S = require("./subscription");
  const now = new Date();

  const { tenant, adminUser, notify } = await sequelize.transaction(async (transaction) => {
    const tenant = await models.tenants.create({
      name: v.name, slug: v.slug,
      plan: v.plan.plan_key,
      workspaces: v.workspaces,
      cabs_limit: v.cabsLimit,
      status: 1,
    }, { transaction });

    await models.tenant_subscriptions.create({
      tenant_id: tenant.id,
      plan_key: v.plan.plan_key,
      billing_cycle: v.cycle,
      status: v.trialDays ? "trial" : "active",
      payment_status: "pending",
      billing_name: v.name,
      billing_email: v.billingEmail,
      started_at: now,
      trial_ends_at: v.trialDays ? new Date(now.getTime() + v.trialDays * 864e5) : null,
      renewal_date: new Date(now.getTime() + (v.cycle === "yearly" ? 365 : 30) * 864e5),
      // Workspaces that differ from the plan's are a bespoke allow-list, the
      // same record PATCH /platform/tenants/:id/workspaces keeps; without it
      // the billing engine would resolve the plan's list instead.
      custom_workspaces: sameSet(v.workspaces, v.plan.enabled_workspaces || []) ? null : v.workspaces,
      account_type: v.accountType,
      lead_id: v.leadId,
      onboarding: { started_at: now.toISOString(), owner: body.onboarding_owner || null, go_live_target: null, notes: "", live: false },
    }, { transaction });

    if (v.moduleKeys.length) {
      await models.entitlements.bulkCreate(v.moduleKeys.map((module_key) => ({
        tenant_id: tenant.id, module_key, enabled: 1,
      })), { transaction });
    }

    // The tenant's admin role. The first user (and every later admin) holds the
    // key "super"; without this row the permission guard has no role to resolve
    // and refuses everything.
    await models.roles.findOrCreate({
      where: { tenant_id: tenant.id, key: "super" },
      defaults: { tenant_id: tenant.id, key: "super", label: "Super Admin", sub: "Full access to every purchased module", is_admin: 1, status: 1 },
      transaction,
    });

    let adminUser = null;
    if (v.admin) {
      adminUser = await models.admin_users.create({
        tenant_id: tenant.id,
        name: v.admin.name,
        email: v.admin.email,
        password_hash: bcrypt.hashSync(v.admin.password, 10),
        role: "admin",
        role_key: "super",
        status: 1,
      }, { transaction });
    }

    const notify = await seedNotifyDefaults(tenant.id, { transaction });
    return { tenant, adminUser, notify };
  });

  // ── after commit: best effort ─────────────────────────────────────────────
  let storage = { ok: false, note: null };
  try {
    const r = await require("./docstore").provisionTenant(v.slug);
    storage = { ok: true, ...r };
  } catch (e) {
    storage = { ok: false, note: `Tenant created, but its document folder was not: ${e.message}` };
  }

  await S.audit({
    tenant_id: tenant.id, tenant_name: v.name, scope: "subscription", entity: v.plan.plan_key,
    field: "tenant_created",
    new_value: `${v.name} (${v.slug}) on ${v.plan.plan_key}, ${v.workspaces.length} workspace(s), ${v.accountType}`.slice(0, 255),
    changed_by: actor, reason: body.reason || null,
  });

  let demo = null;
  if (demoWorkspaces && demoWorkspaces.length) {
    try {
      demo = await require("./demo-data").seedDemo({ tenantId: tenant.id, workspaces: demoWorkspaces, actor });
    } catch (e) {
      demo = { ok: false, note: `Tenant created, but demo data was not: ${e.message}` };
    }
  }

  return {
    tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
    plan: v.plan.plan_key,
    workspaces: v.workspaces,
    modules: v.moduleKeys.length,
    admin_user: adminUser ? { id: adminUser.id, email: adminUser.email } : null,
    // returned ONCE, to the caller that asked for a generated password; only
    // its bcrypt hash is stored
    temp_password: v.admin?.generated ? v.admin.password : undefined,
    account_type: v.accountType,
    notify, storage, demo,
  };
}

module.exports = {
  createTenant, validateCreate, seedNotifyDefaults, generatePassword, slugify,
  OnboardError, RULE_DEFAULTS, SWEEP_EVENTS, DEDUPE_DEFAULTS, purgeTenantNotifications,
};

// ── onboarding progress (computed from real rows, never typed in) ───────────
const ONBOARDING_STEPS = [
  ["admin_signed_in", "First admin signed in", "Tenant console sign-in page"],
  ["branding", "Logo and brand added", "Settings > White label"],
  ["whatsapp", "WhatsApp switched on", "Settings > Notifications > Providers"],
  ["email", "Email switched on", "Settings > Notifications > Providers"],
  ["sms", "SMS switched on", "Settings > Notifications > Providers"],
  ["first_vehicle", "First vehicle added", "Enterprise Core > Vehicles"],
  ["first_driver", "First driver added", "Enterprise Core > Drivers"],
  ["first_trip_or_booking", "First real trip or booking", "Fleet Ops > Bookings, or Corporate > Trips"],
  ["first_duty_slip", "First duty slip signed", "Corporate > Trips > Duty slip"],
  ["website_connected", "Website enquiry form connected", "Control Center > Customer > Website"],
  ["team_invited", "Team invited", "Enterprise Core > Users and roles"],
  ["demo_cleared", "Demo data removed", "Control Center > Customer > Demo data"],
  ["live", "Marked live", "Control Center > Customer > Onboarding"],
];

const parseJson = (v, d = null) => { if (v == null) return d; if (typeof v === "string") { try { return JSON.parse(v); } catch { return d; } } return v; };
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "");

/**
 * Onboarding checklist for one tenant.
 * Demo rows (recorded in demo_batches) never count as the customer's own data.
 * → { steps: [{key,label,done,detail,where}], progress, owner, go_live_target, notes, started_at, live }
 */
async function computeOnboarding(tenantId, sub = undefined) {
  const { Op } = require("sequelize");
  const tid = Number(tenantId);
  if (sub === undefined) sub = await models.tenant_subscriptions.findOne({ where: { tenant_id: tid } });
  const tenant = await models.tenants.findByPk(tid, { attributes: ["id", "created_at"] });
  const ob = parseJson(sub?.onboarding, {}) || {};
  const demo = await require("./demo-data").recordedIds(tid);
  const notDemo = (model, where = {}) => {
    const ids = demo[model] ? [...demo[model]] : [];
    return ids.length ? { ...where, tenant_id: tid, id: { [Op.notIn]: ids } } : { ...where, tenant_id: tid };
  };
  const safeCount = (model, where) => (models[model] ? models[model].count({ where }).catch(() => 0) : Promise.resolve(0));

  const [lastLogin, settings, providers, vehicles, drivers, bookings, corpTrips, rentalBookings, etmsTrips, slips, siteUses, users, demoBatches] = await Promise.all([
    models.admin_login_attempts.findOne({ where: { tenant_id: tid, ok: true, door: "console" }, order: [["id", "DESC"]] }).catch(() => null),
    models.tenant_settings.findOne({ where: { tenant_id: tid } }).catch(() => null),
    models.notif_providers.findAll({ where: { tenant_id: tid } }).catch(() => []),
    safeCount("fleet_vehicles", notDemo("fleet_vehicles")),
    safeCount("drivers", notDemo("drivers")),
    safeCount("trip_bookings_offline", notDemo("trip_bookings_offline")),
    safeCount("corporate_trips", notDemo("corporate_trips")),
    safeCount("rental_bookings", notDemo("rental_bookings")),
    safeCount("etms_trips", { tenant_id: tid }),
    safeCount("corporate_trips", notDemo("corporate_trips", { slip_submitted_at: { [Op.ne]: null } })),
    models.tenant_site_keys.sum("uses", { where: { tenant_id: tid } }).catch(() => 0),
    safeCount("admin_users", { tenant_id: tid, status: 1 }),
    models.demo_batches.count({ where: { tenant_id: tid } }).catch(() => 0),
  ]);
  const prov = Object.fromEntries(providers.map((p) => [p.channel, p]));
  const channel = (ch) => {
    const p = prov[ch];
    if (!p) return [false, "No provider set up"];
    if (p.driver === "mock") return [false, "No real provider chosen yet"];
    if (p.mode !== "live") return [false, `${p.driver} is set up but still in dry run`];
    return [true, `Live through ${p.driver}`];
  };
  const trips = bookings + corpTrips + rentalBookings + etmsTrips;
  const brandDone = !!(settings && (settings.logo_path || settings.product_name));
  const [wa, waD] = channel("whatsapp"), [em, emD] = channel("email"), [sm, smD] = channel("sms");

  const facts = {
    admin_signed_in: [!!lastLogin, lastLogin ? `Last sign-in ${fmtDate(lastLogin.created_at)}` : "Nobody from this company has signed in yet"],
    branding: [brandDone, brandDone ? "Brand set" : "No logo or product name yet"],
    whatsapp: [wa, waD], email: [em, emD], sms: [sm, smD],
    first_vehicle: [vehicles > 0, vehicles ? `${vehicles} vehicle(s)` : "No vehicles of their own yet"],
    first_driver: [drivers > 0, drivers ? `${drivers} driver(s)` : "No drivers of their own yet"],
    first_trip_or_booking: [trips > 0, trips ? `${trips} trip(s) or booking(s)` : "No real trips or bookings yet"],
    first_duty_slip: [slips > 0, slips ? `${slips} signed slip(s)` : "No duty slip signed yet"],
    website_connected: [Number(siteUses) > 0, Number(siteUses) > 0 ? `${siteUses} enquiry(ies) received from the website` : "No enquiry has arrived from their website yet"],
    team_invited: [users > 1, users > 1 ? `${users} console users` : "Only the first admin so far"],
    demo_cleared: [demoBatches === 0, demoBatches ? `${demoBatches} demo batch(es) still loaded` : "No demo data loaded"],
    live: [!!ob.live, ob.live ? `Live since ${fmtDate(ob.live_at)}` : "Not marked live yet"],
  };
  const steps = ONBOARDING_STEPS.map(([key, label, where]) => ({ key, label, done: !!facts[key][0], detail: facts[key][1], where }));
  const done = steps.filter((s) => s.done).length;
  return {
    steps,
    progress: Math.round((done / steps.length) * 100),
    owner: ob.owner || null,
    go_live_target: ob.go_live_target || null,
    notes: ob.notes || "",
    started_at: ob.started_at || sub?.started_at || tenant?.created_at || null,
    live: !!ob.live,
  };
}

module.exports.computeOnboarding = computeOnboarding;
module.exports.ONBOARDING_STEPS = ONBOARDING_STEPS;
module.exports.parseJson = parseJson;
