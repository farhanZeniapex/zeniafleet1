"use strict";
/**
 * ZENIAFLEETS CONTROL CENTER API, mounted inside routes/platform.js AFTER its
 * platform_admin gate, so every path here is /admin/v1/platform/... and is
 * only reachable with a platform sign-in (realm "platform", see admin.js).
 *
 * Contract: docs/control-center/CONTRACT.md. Sections:
 *   Home      GET  /home
 *   Sales     /sales/leads..., /sales/board
 *   Pricing   /pricing/book, /pricing/quote
 *   Customers /tenants/:id/account | trial/* | onboarding | integrations | site-keys | demo
 *
 * Nothing here changes how an existing tenant is billed. Money is whole rupees.
 */
const router = require("express").Router();
const crypto = require("crypto");
const { Op, fn, col } = require("sequelize");
const { sequelize, models } = require("../db");
const { WORKSPACES } = require("../modules");
const S = require("../services/subscription");
const pricebook = require("../services/pricebook");
const onboard = require("../services/tenant-onboard");
const demoData = require("../services/demo-data");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message, extra = {}) => res.status(code).json({ ok: false, message, ...extra });
const who = (req) => req.admin?.email || req.admin?.name || "platform_admin";
const pj = onboard.parseJson;
const DAY = 864e5;
const daysLeft = (d) => (d ? Math.ceil((new Date(d).getTime() - Date.now()) / DAY) : null);

/**
 * Every handler runs through wrap(). A 4xx thrown on purpose (err.status) is
 * sent as its plain message. Anything else is logged here, with the detail,
 * and the caller only gets a plain sentence: SQL and stack text never leave
 * the server.
 */
const PLAIN_500 = "Something went wrong. Try again, and tell the platform team if it keeps happening.";
const wrap = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch((e) => {
  const st = Number(e?.status);
  if (st >= 400 && st < 500) return fail(res, st, e.message);
  if (e?.name === "SequelizeUniqueConstraintError") {
    return fail(res, 409, "That already exists. Change the name, web address or email and try again.");
  }
  console.error(`[platform-control] ${req.method} ${req.originalUrl} failed:`, e?.stack || e?.message || e);
  if (res.headersSent) return undefined;
  return fail(res, 500, PLAIN_500);
});

/** Route ids are positive whole numbers. Anything else is a 404, before any query runs. */
const validId = (v) => /^[1-9]\d{0,9}$/.test(String(v)) && Number(v) <= 2147483647;
router.param("id", (req, res, next, v) => (validId(v) ? next() : fail(res, 404, "Not found. Check the address and try again.")));
router.param("keyId", (req, res, next, v) => (validId(v) ? next() : fail(res, 404, "Website key not found")));

/**
 * The admin auth middleware caches each tenant's subscription status for about
 * a minute (routes/admin.js). A status change made here clears that tenant's
 * entry, so a suspension bites on the very next request.
 */
function forgetTenantStatus(tenantId) {
  try { require("./admin").forgetTenantStatus?.(tenantId); } catch (e) { console.error("[platform-control] status cache:", e.message); }
}

// ═══════════════════════════════════════════════════════════ batched reads
/** Same shape as S.readMeters(), for many tenants in one query. → { [tenant_id]: meters } */
function metersFrom(rows) {
  const byMetric = Object.fromEntries(rows.map((r) => [r.metric, r]));
  const out = {};
  for (const m of S.METRICS) {
    const r = byMetric[m.key];
    out[m.key] = {
      ...m,
      current: r?.current_value ?? 0,
      peak: r?.peak_value ?? 0,
      billing_value: m.peaked ? (r?.peak_value ?? 0) : (r?.current_value ?? 0),
    };
  }
  return out;
}
async function metersByTenant(ids, period = S.periodOf()) {
  const rows = ids.length ? await models.usage_meters.findAll({ where: { tenant_id: ids, period } }) : [];
  const by = {};
  for (const r of rows) (by[r.tenant_id] = by[r.tenant_id] || []).push(r);
  return Object.fromEntries(ids.map((id) => [id, metersFrom(by[id] || [])]));
}

/**
 * Onboarding progress for many tenants with one query per fact (GROUP BY
 * tenant_id), instead of onboard.computeOnboarding() per tenant. Must agree
 * with computeOnboarding() exactly; test-control-center.js checks that.
 * → { [tenant_id]: { progress, started_at, live } }
 */
async function onboardingMany(tenants, subByTenant = {}) {
  const ids = tenants.map((t) => t.id);
  if (!ids.length) return {};
  const where = { tenant_id: ids };
  const batches = await models.demo_batches.findAll({ where, attributes: ["tenant_id", "rows"] }).catch(() => []);
  // Demo row ids, per model. Ids are table-wide, so excluding every tenant's
  // demo ids at once is the same as excluding each tenant's own.
  const demo = {};
  const demoBatches = {};
  for (const b of batches) {
    demoBatches[b.tenant_id] = (demoBatches[b.tenant_id] || 0) + 1;
    for (const [m, list] of Object.entries(pj(b.rows, {}) || {})) {
      demo[m] = demo[m] || new Set();
      for (const id of list || []) demo[m].add(Number(id));
    }
  }
  const notDemo = (m, extra = {}) => (demo[m] && demo[m].size ? { ...extra, ...where, id: { [Op.notIn]: [...demo[m]] } } : { ...extra, ...where });
  const countBy = async (m, w) => {
    if (!models[m]) return {};
    try {
      const rows = await models[m].count({ where: w, group: ["tenant_id"] });
      return Object.fromEntries(rows.map((r) => [r.tenant_id, Number(r.count) || 0]));
    } catch { return {}; }
  };
  const [logins, settings, providers, vehicles, drivers, bookings, corpTrips, rentals, etms, slips, siteUses, users] = await Promise.all([
    models.admin_login_attempts.findAll({ where: { ...where, ok: true, door: "console" }, attributes: ["tenant_id"], group: ["tenant_id"], raw: true }).catch(() => []),
    models.tenant_settings.findAll({ where }).catch(() => []),
    models.notif_providers.findAll({ where }).catch(() => []),
    countBy("fleet_vehicles", notDemo("fleet_vehicles")),
    countBy("drivers", notDemo("drivers")),
    countBy("trip_bookings_offline", notDemo("trip_bookings_offline")),
    countBy("corporate_trips", notDemo("corporate_trips")),
    countBy("rental_bookings", notDemo("rental_bookings")),
    countBy("etms_trips", where),
    countBy("corporate_trips", notDemo("corporate_trips", { slip_submitted_at: { [Op.ne]: null } })),
    models.tenant_site_keys.findAll({ where, attributes: ["tenant_id", [fn("SUM", col("uses")), "uses"]], group: ["tenant_id"], raw: true }).catch(() => []),
    countBy("admin_users", { ...where, status: 1 }),
  ]);
  const signedIn = new Set(logins.map((r) => r.tenant_id));
  const settingsBy = {};
  for (const s of settings) if (!settingsBy[s.tenant_id]) settingsBy[s.tenant_id] = s;
  const provBy = {};
  for (const p of providers) (provBy[p.tenant_id] = provBy[p.tenant_id] || {})[p.channel] = p;
  const usesBy = Object.fromEntries(siteUses.map((r) => [r.tenant_id, Number(r.uses) || 0]));
  const live = (p) => !!p && p.driver !== "mock" && p.mode === "live";

  const out = {};
  for (const t of tenants) {
    const id = t.id;
    const sub = subByTenant[id] || null;
    const ob = pj(sub?.onboarding, {}) || {};
    const st = settingsBy[id];
    const prov = provBy[id] || {};
    const trips = (bookings[id] || 0) + (corpTrips[id] || 0) + (rentals[id] || 0) + (etms[id] || 0);
    const facts = {
      admin_signed_in: signedIn.has(id),
      branding: !!(st && (st.logo_path || st.product_name)),
      whatsapp: live(prov.whatsapp), email: live(prov.email), sms: live(prov.sms),
      first_vehicle: (vehicles[id] || 0) > 0,
      first_driver: (drivers[id] || 0) > 0,
      first_trip_or_booking: trips > 0,
      first_duty_slip: (slips[id] || 0) > 0,
      website_connected: (usesBy[id] || 0) > 0,
      team_invited: (users[id] || 0) > 1,
      demo_cleared: !demoBatches[id],
      live: !!ob.live,
    };
    const steps = onboard.ONBOARDING_STEPS;
    const done = steps.filter(([key]) => facts[key]).length;
    out[id] = {
      progress: Math.round((done / steps.length) * 100),
      started_at: ob.started_at || sub?.started_at || t.created_at || null,
      live: !!ob.live,
    };
  }
  return out;
}

const STAGES = [
  ["new", "New"], ["contacted", "Contacted"], ["demo", "Demo"], ["trial", "Trial"],
  ["proposal", "Proposal"], ["won", "Won"], ["lost", "Lost"],
];
const STAGE_KEYS = STAGES.map((s) => s[0]);
const STAGE_LABEL = Object.fromEntries(STAGES);
const OPEN_STAGES = ["new", "contacted", "demo", "trial", "proposal"];
const SOURCES = ["website", "referral", "whatsapp", "inbound_call", "outbound", "event", "partner", "other"];
const SEGMENTS = ["taxi", "travel_agency", "rental", "etms", "gov", "corporate", "other"];
const ACTIVITY_KINDS = ["call", "whatsapp", "email", "meeting", "demo", "note"];
const ACCOUNT_TYPES = ["paying", "trial", "demo", "internal"];
const TRIAL_BUSY = "A trial is already being started for this lead";
const HAS_TENANT = "This lead already has a tenant. Open the customer instead.";
const DEMO_BEFORE_CONVERT = "Remove the demo data before converting this customer. Demo vehicles would otherwise be billed.";

/**
 * A start-trial claims its lead by setting tenant_id to 0 (see start-trial).
 * A claim older than CLAIM_STALE_MS is left over from a request that died
 * part way (a restart, a lost connection) and may be taken over. The claim's
 * age is the lead's updated_at, which the claim sets; anything else that
 * touches the lead only makes the claim look newer, never older.
 */
const CLAIM_STALE_MS = 10 * 60e3;
const isStaleClaim = (lead) => lead.tenant_id === 0
  && !!lead.updated_at && Date.now() - new Date(lead.updated_at).getTime() > CLAIM_STALE_MS;

/**
 * The tenant a start-trial already created for this lead, if the lead never
 * got linked to it (linking failed, or the process stopped after the tenant
 * was committed). The subscription keeps the lead id, so it is found there.
 * → tenant row or null
 */
async function tenantMadeForLead(leadId) {
  const sub = await models.tenant_subscriptions.findOne({ where: { lead_id: leadId }, order: [["id", "ASC"]] });
  return sub ? models.tenants.findByPk(sub.tenant_id) : null;
}
/**
 * Link a lead to the tenant already made for it when that link is missing
 * (the lead has no tenant, or still holds a claim). Never makes a tenant.
 * → true when the lead is now linked
 */
async function relinkLead(lead) {
  if (!(lead.tenant_id === null || lead.tenant_id === 0)) return false;
  const tenant = await tenantMadeForLead(lead.id);
  if (!tenant) return false;
  const [n] = await models.platform_leads.update(
    { tenant_id: tenant.id, updated_at: new Date() },
    { where: { id: lead.id, [Op.or]: [{ tenant_id: null }, { tenant_id: 0 }] } },
  );
  if (n) console.warn(`[platform-control] lead ${lead.id} was not linked to tenant ${tenant.id} (${tenant.slug}); linked it now`);
  return n > 0;
}
/** Where a start-trial may claim a lead: no tenant yet, or a stale claim. */
const claimableWhere = (leadId) => ({
  id: leadId,
  [Op.or]: [{ tenant_id: null }, { tenant_id: 0, updated_at: { [Op.lt]: new Date(Date.now() - CLAIM_STALE_MS) } }],
});

const monthStart = () => {
  // IST month start, as a UTC instant
  const ist = new Date(Date.now() + 5.5 * 3600e3);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 5.5 * 3600e3);
};

// ═══════════════════════════════════════════════════════════ serializers
function leadOut(l) {
  if (!l) return null;
  const j = l.toJSON ? l.toJSON() : l;
  return {
    id: j.id, company: j.company, contact_name: j.contact_name || "", phone: j.phone || "", email: j.email || "",
    city: j.city || "", state: j.state || "", fleet_size: j.fleet_size, segment: j.segment,
    workspaces: pj(j.workspaces, []) || [], source: j.source, stage: j.stage, owner: j.owner || "",
    value_monthly: j.value_monthly || 0, quote: pj(j.quote, null),
    next_action_at: j.next_action_at, next_action: j.next_action || "", last_activity_at: j.last_activity_at,
    lost_reason: j.lost_reason || null, tenant_id: j.tenant_id || null, notes: j.notes || "",
    won_at: j.won_at || null, stage_changed_at: j.stage_changed_at || null,
    created_at: j.created_at, updated_at: j.updated_at,
  };
}
const activityOut = (a) => ({ id: a.id, lead_id: a.lead_id, kind: a.kind, summary: a.summary || "", outcome: a.outcome || null, meta: pj(a.meta, null), by: a.by, at: a.at });

async function tenantCtx(id) {
  const tenant = await models.tenants.findByPk(Number(id));
  if (!tenant) return {};
  const sub = await models.tenant_subscriptions.findOne({ where: { tenant_id: tenant.id } });
  return { tenant, sub };
}

async function auditField(req, tenant, field, oldV, newV, scope = "account") {
  const s = (v) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  if (s(oldV) === s(newV)) return;
  await S.audit({
    tenant_id: tenant?.id ?? null, tenant_name: tenant?.name ?? null, scope, entity: tenant?.slug || null,
    field, old_value: s(oldV).slice(0, 255), new_value: s(newV).slice(0, 255),
    changed_by: who(req), reason: req.body?.reason || null,
  });
}

// ═══════════════════════════════════════════════════════════ HOME
router.get("/home", wrap(async (_req, res) => {
  const [tenants, subs, plans, leads, invoices] = await Promise.all([
    models.tenants.findAll({ order: [["id", "ASC"]] }),
    models.tenant_subscriptions.findAll(),
    models.plans.findAll(),
    models.platform_leads.findAll(),
    models.platform_invoices.findAll({ where: { status: "issued" }, order: [["due_at", "ASC"]] }),
  ]);
  const planByKey = Object.fromEntries(plans.map((p) => [p.plan_key, p]));
  const subByTenant = Object.fromEntries(subs.map((s) => [s.tenant_id, s]));
  const period = S.periodOf();
  const now = Date.now();
  const mStart = monthStart();

  // One batched read for the meters and one for onboarding, instead of a
  // dozen queries per tenant.
  const off = (s) => ["suspended", "cancelled"].includes(s?.status || "active");
  const meterIds = [], onbTenants = [];
  for (const t of tenants) {
    const sub = subByTenant[t.id] || null;
    const type = sub?.account_type || "paying";
    if (type === "paying" && !off(sub) && planByKey[sub?.plan_key || t.plan]) meterIds.push(t.id);
    const ob = pj(sub?.onboarding, null);
    if ((type === "trial" || ob) && !ob?.live && !off(sub)) onbTenants.push(t);
  }
  const [metersBy, onbBy] = await Promise.all([metersByTenant(meterIds, period), onboardingMany(onbTenants, subByTenant)]);

  let mrr = 0, paying = 0, trialsActive = 0, trialsEnding7 = 0;
  const trialsEnding = [], stuck = [];
  for (const t of tenants) {
    const sub = subByTenant[t.id] || null;
    const type = sub?.account_type || "paying";
    const status = sub?.status || "active";
    if (type === "paying" && !["suspended", "cancelled"].includes(status)) {
      paying++;
      const plan = planByKey[sub?.plan_key || t.plan];
      if (plan) {
        const meters = metersBy[t.id];
        mrr += S.computeInvoice({ plan, rates: S.effectiveRates(plan, sub), meters }).taxable_amount;
      }
    }
    if (type === "trial" && !["suspended", "cancelled"].includes(status)) {
      const left = daysLeft(sub?.trial_ends_at);
      if (left == null || left >= 0) trialsActive++;
      if (left != null && left <= 7) {
        if (left >= 0) trialsEnding7++;
        trialsEnding.push({ tenant_id: t.id, name: t.name, trial_ends_at: sub.trial_ends_at, days_left: left });
      }
    }
    const o = onbBy[t.id];
    if (o) {
      const since = o.started_at ? Math.floor((now - new Date(o.started_at).getTime()) / DAY) : 0;
      if (o.progress < 100 && since >= 7) stuck.push({ tenant_id: t.id, name: t.name, progress: o.progress, days_since_start: since });
    }
  }
  const tenantName = Object.fromEntries(tenants.map((t) => [t.id, t.name]));

  const open = leads.filter((l) => OPEN_STAGES.includes(l.stage));
  const wonMonth = leads.filter((l) => l.stage === "won" && l.won_at && new Date(l.won_at) >= mStart);
  const won = leads.filter((l) => l.stage === "won").length, lost = leads.filter((l) => l.stage === "lost").length;
  // follow-ups due = anything scheduled before the end of today, IST
  const ist = new Date(now + 5.5 * 3600e3);
  const endOfToday = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1) - 5.5 * 3600e3);

  return ok(res, {
    kpis: {
      mrr, arr: mrr * 12, paying,
      trials_active: trialsActive, trials_ending_7d: trialsEnding7,
      pipeline_value: open.reduce((a, l) => a + (l.value_monthly || 0), 0),
      won_this_month: wonMonth.length,
      won_mrr_this_month: wonMonth.reduce((a, l) => a + (l.value_monthly || 0), 0),
      leads_this_month: leads.filter((l) => new Date(l.created_at) >= mStart).length,
      conversion_pct: won + lost ? Math.round((won / (won + lost)) * 100) : 0,
    },
    funnel: STAGES.map(([stage, label]) => ({ stage, label, count: leads.filter((l) => l.stage === stage).length })),
    follow_ups_due: open
      .filter((l) => l.next_action_at && new Date(l.next_action_at) < endOfToday)
      .sort((a, b) => new Date(a.next_action_at) - new Date(b.next_action_at))
      .slice(0, 50)
      .map((l) => ({ lead_id: l.id, company: l.company, next_action_at: l.next_action_at, next_action: l.next_action || "", owner: l.owner || "" })),
    trials_ending: trialsEnding.sort((a, b) => a.days_left - b.days_left),
    onboarding_stuck: stuck.sort((a, b) => b.days_since_start - a.days_since_start),
    unpaid_invoices: invoices.map((i) => ({
      id: i.id, tenant: i.tenant_name || (tenantName[i.tenant_id] ?? ""), tenant_id: i.tenant_id,
      number: i.invoice_no, total: i.total,
      days_overdue: i.due_at ? Math.max(0, Math.floor((now - new Date(i.due_at).getTime()) / DAY)) : 0,
    })),
  });
}));

// ═══════════════════════════════════════════════════════════ SALES
const LEAD_FIELDS = ["company", "contact_name", "phone", "email", "city", "state", "fleet_size", "segment",
  "workspaces", "source", "stage", "owner", "value_monthly", "next_action_at", "next_action", "lost_reason", "notes"];

/** Clean a lead patch. Throws {status:400} with a fixable message. */
function cleanLead(b, { creating = false } = {}) {
  const bad = (m) => { const e = new Error(m); e.status = 400; throw e; };
  const out = {};
  for (const f of LEAD_FIELDS) if (b[f] !== undefined) out[f] = b[f];
  if (creating || out.company !== undefined) {
    out.company = String(out.company || "").trim().slice(0, 160);
    if (!out.company) bad("Company name is required");
  }
  for (const f of ["contact_name", "phone", "email", "city", "state", "owner", "next_action", "lost_reason"]) {
    if (out[f] !== undefined) out[f] = out[f] == null || out[f] === "" ? null : String(out[f]).trim().slice(0, f === "next_action" || f === "lost_reason" ? 255 : 160);
  }
  if (out.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(out.email)) bad("Enter a valid email address, or leave it empty");
  if (out.segment !== undefined) { if (!SEGMENTS.includes(out.segment)) bad(`Segment must be one of: ${SEGMENTS.join(", ")}`); }
  if (out.source !== undefined) { if (!SOURCES.includes(out.source)) bad(`Source must be one of: ${SOURCES.join(", ")}`); }
  if (out.stage !== undefined) { if (!STAGE_KEYS.includes(out.stage)) bad(`Stage must be one of: ${STAGE_KEYS.join(", ")}`); }
  if (out.workspaces !== undefined) {
    if (out.workspaces == null) out.workspaces = [];
    if (!Array.isArray(out.workspaces)) bad("workspaces must be a list");
    const unknown = out.workspaces.filter((w) => !WORKSPACES[w]);
    if (unknown.length) bad(`Unknown workspace: ${unknown.join(", ")}`);
  }
  for (const f of ["fleet_size", "value_monthly"]) {
    if (out[f] === undefined) continue;
    if (out[f] === null || out[f] === "") { out[f] = f === "value_monthly" ? 0 : null; continue; }
    const n = Number(out[f]);
    if (!Number.isInteger(n) || n < 0) bad(`${f === "fleet_size" ? "Fleet size" : "Monthly value"} must be a whole number, 0 or more`);
    out[f] = n;
  }
  if (out.next_action_at !== undefined && out.next_action_at !== null && out.next_action_at !== "") {
    const d = new Date(out.next_action_at);
    if (Number.isNaN(d.getTime())) bad("next_action_at is not a valid date");
    out.next_action_at = d;
  } else if (out.next_action_at === "") out.next_action_at = null;
  if (out.notes !== undefined) out.notes = out.notes == null ? null : String(out.notes).slice(0, 10000);
  return out;
}

async function logActivity(lead, { kind, summary, outcome = null, meta = null, by }, transaction = null) {
  const a = await models.platform_lead_activities.create({ lead_id: lead.id, kind, summary, outcome, meta, by, at: new Date() }, { transaction });
  await lead.update({ last_activity_at: a.at, updated_at: new Date() }, { transaction });
  return a;
}

/** Move a lead's stage, logging it. Enforces "lost needs a reason". */
async function moveStage(req, lead, to, extra = {}, transaction = null) {
  if (to === lead.stage) return null;
  const reason = extra.lost_reason !== undefined ? extra.lost_reason : lead.lost_reason;
  if (to === "lost" && (!reason || !String(reason).trim())) {
    const e = new Error("Say why the lead was lost (lost_reason) before moving it to Lost"); e.status = 400; throw e;
  }
  const from = lead.stage;
  const patch = { stage: to, stage_changed_at: new Date(), updated_at: new Date() };
  if (to === "won") patch.won_at = new Date();
  if (from === "won" && to !== "won") patch.won_at = null;
  await lead.update(patch, { transaction });
  return logActivity(lead, {
    kind: "stage",
    summary: `Stage moved from ${STAGE_LABEL[from] || from} to ${STAGE_LABEL[to]}${to === "lost" ? `. Reason: ${reason}` : ""}`,
    meta: { from, to }, by: who(req),
  }, transaction);
}

router.get("/sales/leads", wrap(async (req, res) => {
  const where = {};
  if (req.query.stage) where.stage = String(req.query.stage).split(",");
  if (req.query.owner) where.owner = String(req.query.owner);
  if (req.query.segment) where.segment = String(req.query.segment);
  if (req.query.q) {
    const q = `%${String(req.query.q).trim()}%`;
    where[Op.or] = ["company", "contact_name", "phone", "email", "city"].map((f) => ({ [f]: { [Op.like]: q } }));
  }
  const leads = await models.platform_leads.findAll({ where, order: [["updated_at", "DESC"]], limit: 1000 });
  return ok(res, { leads: leads.map(leadOut) });
}));

router.post("/sales/leads", wrap(async (req, res) => {
  const b = cleanLead(req.body || {}, { creating: true });
  const stage = b.stage || "new";
  if (stage === "lost" && !b.lost_reason) return fail(res, 400, "Say why the lead was lost (lost_reason)");
  const lead = await models.platform_leads.create({
    segment: "other", source: "other", workspaces: [], value_monthly: 0, owner: who(req),
    ...b, stage, stage_changed_at: new Date(), won_at: stage === "won" ? new Date() : null,
    created_by: who(req), created_at: new Date(), updated_at: new Date(),
  });
  await logActivity(lead, { kind: "stage", summary: `Lead added in ${STAGE_LABEL[stage]}`, meta: { from: null, to: stage }, by: who(req) });
  return ok(res, { lead: leadOut(lead) });
}));

const findLead = async (id) => {
  const lead = await models.platform_leads.findByPk(Number(id));
  if (!lead) { const e = new Error("Lead not found"); e.status = 404; throw e; }
  return lead;
};

router.get("/sales/leads/:id", wrap(async (req, res) => {
  const lead = await findLead(req.params.id);
  const [acts, tenant] = await Promise.all([
    models.platform_lead_activities.findAll({ where: { lead_id: lead.id }, order: [["at", "DESC"], ["id", "DESC"]] }),
    lead.tenant_id ? models.tenants.findByPk(lead.tenant_id, { attributes: ["id", "name", "slug"] }) : null,
  ]);
  return ok(res, { lead: leadOut(lead), activities: acts.map(activityOut), tenant: tenant ? { id: tenant.id, name: tenant.name, slug: tenant.slug } : null });
}));

router.patch("/sales/leads/:id", wrap(async (req, res) => {
  const lead = await findLead(req.params.id);
  const b = cleanLead(req.body || {});
  const { stage, ...rest } = b;
  if (!Object.keys(rest).length && !stage) return fail(res, 400, "Nothing to update");
  // Work out the lost_reason the lead will END with before writing anything:
  // the patch's own value if it sends one (even an empty one), else the saved one.
  const moving = !!stage && stage !== lead.stage;
  const reason = rest.lost_reason !== undefined ? rest.lost_reason : lead.lost_reason;
  const hasReason = !!(reason && String(reason).trim());
  if ((stage || lead.stage) === "lost" && !hasReason && (moving || rest.lost_reason !== undefined)) {
    return fail(res, 400, moving
      ? "Say why the lead was lost (lost_reason) before moving it to Lost"
      : "A lost lead needs a reason. Keep lost_reason, or move the lead to another stage first.");
  }
  // all or nothing: the field update and the stage move (with its log) commit together
  await sequelize.transaction(async (transaction) => {
    if (Object.keys(rest).length) await lead.update({ ...rest, updated_at: new Date() }, { transaction });
    if (moving) await moveStage(req, lead, stage, { lost_reason: reason }, transaction);
  });
  await lead.reload();
  return ok(res, { lead: leadOut(lead) });
}));

router.delete("/sales/leads/:id", wrap(async (req, res) => {
  const lead = await findLead(req.params.id);
  const HAS = "This lead has a tenant. Mark it lost instead of deleting it.";
  if (await relinkLead(lead)) return fail(res, 409, HAS);
  if (lead.tenant_id === 0 && !isStaleClaim(lead)) return fail(res, 409, TRIAL_BUSY);
  if (lead.tenant_id) return fail(res, 409, HAS);
  // only a lead that is still unclaimed (or holds a stale claim) is deleted,
  // so a start-trial that claims it at this moment wins
  const gone = await models.platform_leads.destroy({ where: claimableWhere(lead.id) });
  if (!gone) {
    const now = await models.platform_leads.findByPk(lead.id, { attributes: ["id", "tenant_id"] });
    if (!now) return fail(res, 404, "Lead not found");
    return fail(res, 409, now.tenant_id ? HAS : TRIAL_BUSY);
  }
  await models.platform_lead_activities.destroy({ where: { lead_id: lead.id } });
  await S.audit({ scope: "sales", entity: `lead:${lead.id}`, field: "deleted", old_value: lead.company, changed_by: who(req) });
  return ok(res, { deleted: lead.id });
}));

router.post("/sales/leads/:id/activities", wrap(async (req, res) => {
  const lead = await findLead(req.params.id);
  const b = req.body || {};
  if (!ACTIVITY_KINDS.includes(b.kind)) return fail(res, 400, `Choose what happened: ${ACTIVITY_KINDS.join(", ")}`);
  const summary = String(b.summary || "").trim();
  if (!summary) return fail(res, 400, "Write a short summary of what happened");
  const activity = await logActivity(lead, { kind: b.kind, summary: summary.slice(0, 5000), outcome: b.outcome ? String(b.outcome).slice(0, 160) : null, by: who(req) });
  const patch = {};
  if (b.next_action_at !== undefined) {
    const d = b.next_action_at ? new Date(b.next_action_at) : null;
    if (d && Number.isNaN(d.getTime())) return fail(res, 400, "next_action_at is not a valid date");
    patch.next_action_at = d;
  }
  if (b.next_action !== undefined) patch.next_action = b.next_action ? String(b.next_action).slice(0, 255) : null;
  if (Object.keys(patch).length) await lead.update({ ...patch, updated_at: new Date() });
  return ok(res, { activity: activityOut(activity), lead: leadOut(lead) });
}));

router.post("/sales/leads/:id/quote", wrap(async (req, res) => {
  const lead = await findLead(req.params.id);
  const book = await pricebook.load();
  const b = req.body || {};
  // the request is kept with the quote: conversion recomputes from it
  const request = { items: Array.isArray(b.items) ? b.items : [], bundle: b.bundle || null, cycle: b.cycle, setup: b.setup, ...(b.units != null ? { units: b.units } : {}) };
  const q = pricebook.quote(book, request);
  await lead.update({
    quote: { ...q, request, quoted_at: new Date().toISOString(), quoted_by: who(req) },
    value_monthly: q.monthly, updated_at: new Date(),
  });
  await logActivity(lead, { kind: "note", summary: `Quote prepared: ₹${q.monthly.toLocaleString("en-IN")} a month (${q.cycle})`, by: who(req) });
  return ok(res, { quote: q, lead: leadOut(lead) });
}));

router.post("/sales/leads/:id/start-trial", wrap(async (req, res) => {
  const lead = await findLead(req.params.id);
  // a tenant already made for this lead whose link was lost: link it, never make a second one
  if (await relinkLead(lead)) return fail(res, 409, HAS_TENANT);
  // tenant_id 0 is the claim a start-trial in progress holds (see below);
  // a stale claim (older than 10 minutes) may be taken over
  if (lead.tenant_id === 0 && !isStaleClaim(lead)) return fail(res, 409, TRIAL_BUSY);
  if (lead.tenant_id) return fail(res, 409, HAS_TENANT);
  const b = req.body || {};
  const book = await pricebook.load();
  const planKey = b.plan_key || ((await models.plans.findOne({ where: { plan_key: "trial" } })) ? "trial"
    : (await models.plans.findOne({ order: [["display_order", "ASC"]] }))?.plan_key);
  let workspaces = Array.isArray(b.workspaces) && b.workspaces.length ? b.workspaces : (pj(lead.workspaces, []) || []);
  const unknown = workspaces.filter((w) => !WORKSPACES[w]);
  if (unknown.length) return fail(res, 400, `Unknown workspace: ${unknown.join(", ")}`);
  if (!b.admin_email) return fail(res, 400, "Enter the email of the customer's first admin");
  const trialDays = b.trial_days != null ? Number(b.trial_days) : (book.terms?.trial_days || 14);
  if (!Number.isInteger(trialDays) || trialDays < 1 || trialDays > 90) return fail(res, 400, "Trial days must be a whole number from 1 to 90");

  // Claim the lead atomically: only one start-trial can move tenant_id from
  // NULL (or a stale 0) to a fresh 0, so a double click or two staff at once
  // cannot create two tenants for one lead. updated_at dates the claim. The
  // claim is released if creation fails, or if linking fails afterwards.
  const [claimed] = await models.platform_leads.update({ tenant_id: 0, updated_at: new Date() }, { where: claimableWhere(lead.id) });
  if (!claimed) {
    const now = await models.platform_leads.findByPk(lead.id, { attributes: ["id", "tenant_id"] });
    return fail(res, 409, now?.tenant_id ? HAS_TENANT : TRIAL_BUSY);
  }
  const release = () => models.platform_leads.update({ tenant_id: null }, { where: { id: lead.id, tenant_id: 0 } })
    .catch((e) => console.error(`[platform-control] could not release the trial claim on lead ${lead.id}:`, e.message));

  let result;
  try {
    result = await onboard.createTenant({
      name: b.tenant_name || lead.company, slug: b.slug || b.tenant_name || lead.company,
      plan_key: planKey, workspaces: workspaces.length ? workspaces : undefined, ensure_core: true,
      admin_email: b.admin_email, admin_name: b.admin_name || lead.contact_name || lead.company,
      generate_password: true, require_admin: true,
      trial: true, trial_days: trialDays, lead_id: lead.id, onboarding_owner: lead.owner || who(req),
      reason: `Trial started from lead #${lead.id}`,
    }, {
      actor: who(req),
      demoWorkspaces: b.demo_data === false ? null : (workspaces.length ? workspaces : ["fleet_ops"]),
    });
  } catch (e) {
    await release();
    if (e instanceof onboard.OnboardError) return fail(res, e.status, e.message);
    if (e?.name === "SequelizeUniqueConstraintError") {
      return fail(res, 409, "That web address (slug) or admin email was just taken by another account. Choose another and try again.");
    }
    throw e;
  }
  // The tenant now exists and its one-time password is only in this response,
  // so nothing below may turn it into an error page. Linking happens only
  // while this request still holds the claim.
  const made = `tenant ${result.tenant.id} (${result.tenant.slug}) was created for lead ${lead.id}`;
  let linked = false;
  try {
    const [n] = await models.platform_leads.update(
      { tenant_id: result.tenant.id, workspaces: result.workspaces, updated_at: new Date() },
      { where: { id: lead.id, tenant_id: 0 } },
    );
    linked = n > 0 || (await models.platform_leads.findByPk(lead.id, { attributes: ["id", "tenant_id"] }))?.tenant_id === result.tenant.id;
    if (!linked) console.error(`[platform-control] ${made}, but the lead no longer held the claim, so it was not linked`);
  } catch (e) {
    console.error(`[platform-control] ${made}, but linking the lead failed:`, e.message);
    await release(); // start-trial again on this lead links this tenant (see relinkLead)
  }
  if (linked) {
    try {
      await lead.reload();
      if (lead.stage !== "trial") await moveStage(req, lead, "trial");
      await logActivity(lead, { kind: "note", summary: `Trial started: tenant ${result.tenant.slug} (#${result.tenant.id}), ${trialDays} days, first admin ${result.admin_user?.email}`, by: who(req) });
    } catch (e) {
      console.error(`[platform-control] ${made} and linked, but the stage move or note failed:`, e.message);
    }
  }
  await lead.reload().catch(() => {});
  return ok(res, {
    tenant_id: result.tenant.id, slug: result.tenant.slug, admin_email: result.admin_user?.email,
    temp_password: result.temp_password, lead: leadOut(lead),
    lead_linked: linked,
    ...(linked ? {} : { warning: "The customer account was created, but the lead could not be linked to it. Copy the one-time password now. Then press Start trial on this lead again: it links the account that was just made and does not create a second one." }),
    // where the new customer's staff sign in (the shared product console until they add their own domain)
    console_url: `${String(process.env.PUBLIC_CONSOLE_URL || "https://fleets.zeniafleets.com").replace(/\/+$/, "")}/login`,
    workspaces: result.workspaces, demo: result.demo, storage: result.storage, notify: result.notify,
  });
}));

router.get("/sales/board", wrap(async (_req, res) => {
  const leads = await models.platform_leads.findAll({ order: [["updated_at", "DESC"]], limit: 2000 });
  return ok(res, {
    stages: STAGES.map(([key, label]) => {
      const ls = leads.filter((l) => l.stage === key);
      return { key, label, count: ls.length, value_monthly: ls.reduce((a, l) => a + (l.value_monthly || 0), 0), leads: ls.map(leadOut) };
    }),
  });
}));

// ═══════════════════════════════════════════════════════════ PRICING
router.get("/pricing/book", wrap(async (_req, res) => ok(res, { book: await pricebook.load() })));

router.put("/pricing/book", wrap(async (req, res) => {
  if (!req.body?.book || typeof req.body.book !== "object") return fail(res, 400, "Send the price book to save", { errors: ["The price book is missing"] });
  // only the keys a price book is made of are validated, audited and stored
  const book = pricebook.pickBook(req.body.book);
  const v = pricebook.validateBook(book);
  if (!v.ok) return fail(res, 400, v.errors[0], { errors: v.errors });
  const before = await pricebook.load();
  const saved = await pricebook.save(book, who(req));
  // field-level audit, one row per changed section, so "who moved the Fleet Ops
  // slab from 129 to 119" is answerable
  const sections = [["currency", (b) => b.currency], ["gst_pct", (b) => b.gst_pct], ["free_tier", (b) => b.free_tier], ["terms", (b) => b.terms]];
  for (const w of new Set([...(before.workspaces || []), ...(book.workspaces || [])].map((x) => x.key))) {
    sections.push([`workspace.${w}`, (b) => (b.workspaces || []).find((x) => x.key === w) || null]);
  }
  for (const k of new Set([...(before.bundles || []), ...(book.bundles || [])].map((x) => x.key))) {
    sections.push([`bundle.${k}`, (b) => (b.bundles || []).find((x) => x.key === k) || null]);
  }
  for (const [field, get] of sections) {
    const a = JSON.stringify(get(before) ?? null), c = JSON.stringify(get(book) ?? null);
    if (a !== c) await S.audit({ scope: "pricing", entity: "price_book", field: field.slice(0, 64), old_value: a.slice(0, 255), new_value: c.slice(0, 255), changed_by: who(req), reason: req.body?.reason || null });
  }
  return ok(res, { book: saved });
}));

router.post("/pricing/quote", wrap(async (req, res) => {
  const book = await pricebook.load();
  return ok(res, pricebook.quote(book, req.body || {}));
}));

// ═══════════════════════════════════════════════════════════ CUSTOMERS
const loadTenant = async (req, res) => {
  const ctx = await tenantCtx(req.params.id);
  if (!ctx.tenant) { fail(res, 404, "Tenant not found"); return null; }
  return ctx;
};
async function ensureSub(tenant, sub) {
  if (sub) return sub;
  const [row] = await models.tenant_subscriptions.findOrCreate({
    where: { tenant_id: tenant.id },
    defaults: { tenant_id: tenant.id, plan_key: tenant.plan || "starter", billing_name: tenant.name },
  });
  return row;
}

router.patch("/tenants/:id/account", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  const { tenant } = ctx;
  const b = req.body || {};
  const patch = {};
  if (b.account_type !== undefined) {
    if (!ACCOUNT_TYPES.includes(b.account_type)) return fail(res, 400, `Account type must be one of: ${ACCOUNT_TYPES.join(", ")}`);
    patch.account_type = b.account_type;
  }
  if (b.status !== undefined) {
    if (!["active", "suspended"].includes(b.status)) return fail(res, 400, "Status must be active or suspended");
    patch.status = b.status;
  }
  if (b.trial_ends_at !== undefined) {
    const d = b.trial_ends_at ? new Date(b.trial_ends_at) : null;
    if (d && Number.isNaN(d.getTime())) return fail(res, 400, "trial_ends_at is not a valid date");
    patch.trial_ends_at = d;
  }
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to update");
  const sub = await ensureSub(tenant, ctx.sub);
  // a suspension or reinstatement on a trial account must not lose the trial
  if (patch.status === "active" && (patch.account_type || sub.account_type) === "trial") patch.status = "trial";
  for (const [f, v] of Object.entries(patch)) await auditField(req, tenant, f, sub[f], v);
  await sub.update({ ...patch, updated_at: new Date() });
  // a suspension (or a resume) applies to tokens already issued from the next request
  if (patch.status !== undefined) forgetTenantStatus(tenant.id);
  return ok(res, { subscription: sub, account_type: sub.account_type, status: sub.status, trial_ends_at: sub.trial_ends_at, trial_days_left: daysLeft(sub.trial_ends_at) });
}));

router.post("/tenants/:id/trial/extend", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  const days = Number(req.body?.days);
  if (!Number.isInteger(days) || days < 1 || days > 90) return fail(res, 400, "Extend by a whole number of days, from 1 to 90");
  const sub = ctx.sub;
  if (!sub || (sub.account_type || "paying") !== "trial") return fail(res, 400, "This customer is not on a trial");
  const from = Math.max(Date.now(), sub.trial_ends_at ? new Date(sub.trial_ends_at).getTime() : 0);
  const next = new Date(from + days * DAY);
  await auditField(req, ctx.tenant, "trial_ends_at", sub.trial_ends_at, next.toISOString());
  await sub.update({ trial_ends_at: next, updated_at: new Date() });
  return ok(res, { trial_ends_at: next, trial_days_left: daysLeft(next) });
}));

/**
 * Billing at a quote needs a plan that meters cabs (per_cab or hybrid) and
 * gives no yearly discount, because the quote's own price goes into the
 * subscription overrides. "custom" is preferred; another plan only if custom
 * does not qualify. Nothing here creates or edits a plan.
 * → { plan } or { error }
 */
const canCarryQuote = (p) => !!p && ["per_cab", "hybrid"].includes(p.billing_mode)
  && Number(p.yearly_discount_pct || 0) === 0 && p.plan_key !== "trial" && (p.status || "active") !== "archived";
function pickQuotePlan(plans, wantedKey = null) {
  if (wantedKey) {
    const p = plans.find((x) => x.plan_key === wantedKey);
    if (!p) return { error: "Choose a plan that exists" };
    if (!canCarryQuote(p)) return { error: `${p.name} cannot carry a quoted price. Leave the plan empty to bill the quote on the Custom plan, or choose a plan billed per cab with no yearly discount.` };
    return { plan: p };
  }
  const custom = plans.find((x) => x.plan_key === "custom");
  if (canCarryQuote(custom)) return { plan: custom };
  const other = plans.find(canCarryQuote);
  if (other) return { plan: other };
  return { error: "No plan can carry a quoted price. It needs a plan billed per cab (or hybrid) with 0% yearly discount. Ask the platform team to set one up in Plans, then convert again." };
}

/** True when these rates can put a rupee on an invoice (same rules as S.computeInvoice). */
function billsSomething(r) {
  if ((r.discount_percent || 0) >= 100) return false;
  if (r.base_price > 0) return true;
  if (["per_cab", "hybrid"].includes(r.billing_mode) && r.price_per_cab > 0) return true;
  if (["per_trip_pack", "hybrid"].includes(r.billing_mode) && r.price_per_trip_pack > 0) return true;
  return false;
}

/**
 * Convert a trial to paying. Two ways, and the caller must pick one:
 *   - bill at a quote: { use_lead_quote: true } (the lead's saved quote) or
 *     { quote: {request} | quote request }. The quote is ALWAYS recomputed here
 *     from its request with today's price book; a client-sent total is never
 *     trusted. The subscription moves to a cab-metered plan with no yearly
 *     discount and carries the quote as overrides: base_price = the quoted
 *     monthly (a yearly quote is billed monthly at yearly / 12), included_cabs
 *     = every cab, car and vehicle the quote covers, price_per_cab = the next
 *     unit's slab price, trip packs off.
 *   - a paying plan: { plan_key } that is not the trial plan and bills something.
 * Refused (409) unless the account is a trial that is not suspended or
 * cancelled, and has no demo data left (demo vehicles are counted by the cab
 * meter, so they would be billed). The subscription row is locked and judged
 * again inside the transaction, so of two converts at once the second gets
 * the plain 409 and the lead is marked won once.
 *
 * On convert the current month's cab meter starts again from the real fleet
 * (current and peak = active vehicles now), so cabs counted during the trial
 * are not billed. Earlier months are not touched.
 *
 * The billing engine has no one-time invoice line, so a quoted setup fee is
 * NOT billed by the subscription. The response says so (setup_fee_to_invoice,
 * setup_fee_note), and the fee is written to the billing audit and the lead.
 */
const httpError = (status, message) => { const e = new Error(message); e.status = status; return e; };
function convertRefusal(tenant, sub) {
  const type = sub?.account_type || "paying";
  if (!sub || type !== "trial") return `Only a trial can be converted. ${tenant.name} is a ${type} account: change its plan or prices on the Plan & billing tab instead.`;
  if (sub.status === "suspended") return `${tenant.name} is suspended. Resume the account first, then convert it.`;
  if (sub.status === "cancelled") return `${tenant.name} is cancelled, so it cannot be converted. Ask the platform team to reopen it first.`;
  return null;
}
const hasDemo = (tenantId, transaction = null) => models.demo_batches.count({ where: { tenant_id: tenantId }, transaction }).then((n) => n > 0);

router.post("/tenants/:id/trial/convert", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  const { tenant, sub } = ctx;
  const refusal = convertRefusal(tenant, sub);
  if (refusal) return fail(res, 409, refusal);
  if (await hasDemo(tenant.id)) return fail(res, 409, DEMO_BEFORE_CONVERT);

  const b = req.body || {};
  const plans = await models.plans.findAll({ order: [["display_order", "ASC"]] });
  const planByKey = Object.fromEntries(plans.map((p) => [p.plan_key, p]));
  const lead = sub.lead_id ? await models.platform_leads.findByPk(sub.lead_id) : await models.platform_leads.findOne({ where: { tenant_id: tenant.id } });

  // which quote request, if any
  let request = null;
  if (b.use_lead_quote) {
    const saved = pj(lead?.quote, null);
    if (!saved || !saved.request || typeof saved.request !== "object") {
      return fail(res, 400, "The lead has no saved quote to bill at. Prepare a quote on the lead first, or choose a paying plan.");
    }
    request = saved.request;
  } else if (b.quote != null) {
    if (typeof b.quote !== "object") return fail(res, 400, "The quote is not readable. Prepare it again on the lead.");
    request = b.quote.request && typeof b.quote.request === "object" ? b.quote.request : b.quote;
  }

  const patch = { account_type: "paying", status: "active" };
  let q = null, plan = null, book = null;
  if (request) {
    book = await pricebook.load();
    q = pricebook.quote(book, request); // 400 on a bad request
    const pick = pickQuotePlan(plans, b.plan_key || null);
    if (pick.error) return fail(res, 400, pick.error);
    plan = pick.plan;
    Object.assign(patch, {
      plan_key: plan.plan_key,
      billing_cycle: "monthly",
      base_price: q.cycle === "yearly" ? Math.round(q.yearly / 12) : q.monthly,
      included_cabs: q.basis?.units || 0,
      price_per_cab: q.basis?.marginal_price || 0,
      price_per_trip_pack: 0,
      included_trips: 0,
      discount_percent: 0, // the quote is the agreed price
    });
  } else {
    const key = b.plan_key || sub.plan_key;
    plan = planByKey[key];
    if (!plan) return fail(res, 400, "Choose a plan that exists");
    if (plan.plan_key === "trial") {
      return fail(res, 400, "Choose a paying plan, or bill at the saved quote. The trial plan bills nothing, so the customer would never be charged.");
    }
    if ((plan.status || "active") === "archived") return fail(res, 400, `${plan.name} is archived. Choose a plan that is on sale.`);
    if (!billsSomething(S.effectiveRates(plan, sub))) {
      return fail(res, 400, `${plan.name} bills nothing at this customer's prices. Choose a paying plan, or bill at the saved quote.`);
    }
    patch.plan_key = plan.plan_key;
  }

  // Workspaces: a conversion never takes one away. Moving to a priced plan
  // adds that plan's workspaces, as before; billing at a quote keeps exactly
  // what they had on trial (the Custom plan would otherwise open everything).
  const had = [...new Set([...(pj(tenant.workspaces, []) || []), ...(pj(sub.custom_workspaces, null) || planByKey[sub.plan_key]?.enabled_workspaces || [])])];
  let ws = null;
  if (!sub.custom_workspaces) ws = q ? had : [...new Set([...(pj(tenant.workspaces, []) || []), ...(plan.enabled_workspaces || [])])];
  const finalWs = ws || pj(sub.custom_workspaces, null) || had;
  // workspaces the quote charges for that the customer does not have yet:
  // staff switch them on from Plan & billing (that also sets their modules)
  const bundleWs = q && q.bundle ? ((book.bundles || []).find((x) => x.key === q.bundle)?.workspaces || []) : [];
  const quoted = q ? [...new Set([...(Array.isArray(request.items) ? request.items : []).map((i) => i?.workspace), ...bundleWs])].filter(Boolean) : [];
  const notOn = quoted.filter((w) => !finalWs.includes(w));

  // every changed field is audited, after the writes commit
  const audits = Object.entries(patch).map(([f, v]) => [f, sub[f], v]);
  if (ws) audits.push(["custom_workspaces", sub.custom_workspaces, ws]);
  const leadValue = q ? patch.base_price : null;
  const leadValueBefore = lead ? lead.value_monthly : null;
  // the quote already applies terms.setup.assisted_free_on_annual
  const setupFee = q ? Number(q.setup_fee) || 0 : 0;
  const setupNote = setupFee > 0
    ? `The setup fee of ${S.inr(setupFee)} (plus GST) is not on the subscription and no invoice will include it. Raise it as a separate one-time invoice.`
    : null;
  const period = S.periodOf();

  let saved = sub, cabMeter = null;
  await sequelize.transaction(async (transaction) => {
    // Lock the subscription and judge it again: a second convert running at
    // the same time waits here, then sees a paying account and stops.
    const locked = await models.tenant_subscriptions.findOne({ where: { id: sub.id }, transaction, lock: transaction.LOCK.UPDATE });
    const again = convertRefusal(tenant, locked);
    if (again) throw httpError(409, again);
    if (await hasDemo(tenant.id, transaction)) throw httpError(409, DEMO_BEFORE_CONVERT);
    await locked.update({ ...patch, ...(ws ? { custom_workspaces: ws } : {}), updated_at: new Date() }, { transaction });
    saved = locked;
    await tenant.update({ plan: patch.plan_key, ...(ws ? { workspaces: ws } : {}), updated_at: new Date() }, { transaction });
    // Start this month's cab meter again from the real fleet (the same count
    // S.syncMetersFromMasters uses), so the trial's cabs are not billed. The
    // peak only rises after this, as usual. No row yet: the next sync makes it.
    const cabs = await models.fleet_vehicles.count({ where: { tenant_id: tenant.id, status: 1 }, transaction });
    const [n] = await models.usage_meters.update(
      { current_value: cabs, peak_value: cabs, peak_at: new Date(), updated_at: new Date() },
      { where: { tenant_id: tenant.id, period, metric: "cabs" }, transaction },
    );
    cabMeter = { period, cabs, reset: n > 0 };
    // The trial to paying row is written in this transaction (not after it,
    // where a failed audit write is only logged): POST /tenants/:id/invoice
    // reads it to refuse billing the free trial months.
    await models.billing_audit.create({
      tenant_id: tenant.id, tenant_name: tenant.name, scope: "subscription", entity: tenant.slug,
      field: "account_type", old_value: "trial", new_value: "paying",
      changed_by: who(req), reason: req.body?.reason || null, created_at: new Date(),
    }, { transaction });
    if (lead) {
      if (q) await lead.update({ value_monthly: leadValue, updated_at: new Date() }, { transaction });
      if (lead.stage !== "won") await moveStage(req, lead, "won", {}, transaction);
      if (setupNote) await logActivity(lead, { kind: "note", summary: `Converted at the quote. ${setupNote}`, by: who(req) }, transaction);
    }
  });
  for (const [f, oldV, newV] of audits) {
    if (f === "account_type") continue; // written inside the transaction above
    await auditField(req, tenant, f, oldV, newV, "subscription");
  }
  if (cabMeter.reset) {
    await S.audit({
      tenant_id: tenant.id, tenant_name: tenant.name, scope: "subscription", entity: tenant.slug,
      field: "cab_meter_reset", new_value: `${cabMeter.period}: ${cabMeter.cabs} cab(s)`, changed_by: who(req),
      reason: "Converted from trial: cabs counted during the trial are not billed",
    });
  }
  if (setupFee > 0) {
    await S.audit({
      tenant_id: tenant.id, tenant_name: tenant.name, scope: "subscription", entity: tenant.slug,
      field: "setup_fee_to_invoice", new_value: String(setupFee), changed_by: who(req),
      reason: "Quoted setup fee, not on the subscription: raise a separate one-time invoice",
    });
  }
  if (lead && q && leadValueBefore !== leadValue) {
    await S.audit({ scope: "sales", entity: `lead:${lead.id}`, field: "value_monthly", old_value: String(leadValueBefore ?? ""), new_value: String(leadValue), changed_by: who(req), reason: `Converted ${tenant.slug} at the quote` });
  }
  forgetTenantStatus(tenant.id);
  return ok(res, {
    subscription: saved, quote: q, lead: leadOut(lead), plan_key: patch.plan_key,
    billed_monthly: q ? patch.base_price : null,
    workspaces_not_on: notOn,
    setup_fee_to_invoice: setupFee,
    ...(setupNote ? { setup_fee_note: setupNote } : {}),
    cab_meter: cabMeter,
  });
}));

router.get("/tenants/:id/onboarding", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  return ok(res, await onboard.computeOnboarding(ctx.tenant.id, ctx.sub));
}));

router.patch("/tenants/:id/onboarding", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  const sub = await ensureSub(ctx.tenant, ctx.sub);
  const b = req.body || {};
  const cur = pj(sub.onboarding, {}) || {};
  const next = { ...cur };
  if (!next.started_at) next.started_at = new Date(sub.started_at || ctx.tenant.created_at || Date.now()).toISOString();
  if (b.owner !== undefined) next.owner = b.owner ? String(b.owner).slice(0, 160) : null;
  if (b.go_live_target !== undefined) {
    if (b.go_live_target && Number.isNaN(new Date(b.go_live_target).getTime())) return fail(res, 400, "go_live_target is not a valid date");
    next.go_live_target = b.go_live_target || null;
  }
  if (b.notes !== undefined) next.notes = String(b.notes || "").slice(0, 5000);
  if (b.live !== undefined) {
    next.live = !!b.live;
    next.live_at = b.live ? (cur.live_at || new Date().toISOString()) : null;
  }
  await auditField(req, ctx.tenant, "onboarding", cur.live ? "live" : "not_live", next.live ? "live" : "not_live", "onboarding");
  await sub.update({ onboarding: next, updated_at: new Date() });
  return ok(res, await onboard.computeOnboarding(ctx.tenant.id, sub));
}));

// ── integrations ────────────────────────────────────────────────────────────
router.get("/tenants/:id/integrations", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  const tid = ctx.tenant.id;
  const [providers, settings, gps, keys, zoho] = await Promise.all([
    models.notif_providers.findAll({ where: { tenant_id: tid } }),
    models.tenant_settings.findOne({ where: { tenant_id: tid } }),
    models.rental_gps_devices ? models.rental_gps_devices.count({ where: { tenant_id: tid } }).catch(() => 0) : 0,
    models.tenant_site_keys.findAll({ where: { tenant_id: tid } }),
    models.zoho_invoices.count({ where: { tenant_id: tid } }).catch(() => 0),
  ]);
  const prov = Object.fromEntries(providers.map((p) => [p.channel, p]));
  const chan = (ch, label) => {
    const p = prov[ch];
    if (!p || p.driver === "mock") return { key: ch, label, status: "off", detail: "No provider chosen yet" };
    if (p.mode !== "live") return { key: ch, label, status: "warn", detail: `${p.driver} in dry run: messages are logged, not sent` };
    if (p.last_check_ok === false) return { key: ch, label, status: "warn", detail: `Live, but the last check failed: ${p.last_error || "unknown error"}` };
    return { key: ch, label, status: "ok", detail: `Live through ${p.driver}` };
  };
  const activeKeys = keys.filter((k) => Number(k.active) === 1);
  const pay = await require("../services/payment-settings").credsFor(tid).catch(() => null);
  const uses = activeKeys.reduce((a, k) => a + (k.uses || 0), 0);
  const docstore = require("../services/docstore");
  const items = [
    chan("whatsapp", "WhatsApp"),
    chan("sms", "SMS"),
    chan("email", "Email"),
    settings?.maps_mode === "custom" && settings?.maps_key_enc
      ? { key: "maps", label: "Maps", status: "ok", detail: "Their own Google Maps key" }
      : process.env.GOOGLE_MAPS_KEY
        ? { key: "maps", label: "Maps", status: "ok", detail: "Shared ZeniaFleets Maps key" }
        : { key: "maps", label: "Maps", status: "warn", detail: "No Maps key on the server: distances are estimated" },
    gps > 0 ? { key: "gps", label: "GPS", status: "ok", detail: `${gps} tracker(s) linked` } : { key: "gps", label: "GPS", status: "off", detail: "No GPS trackers linked" },
    !activeKeys.length ? { key: "website", label: "Website", status: "off", detail: "No website key yet" }
      : uses > 0 ? { key: "website", label: "Website", status: "ok", detail: `${uses} enquiry(ies) received` }
        : { key: "website", label: "Website", status: "warn", detail: "Key created, no enquiry received yet" },
    // Each company's own Razorpay keys (console), or the server's for the website company.
    !pay
      ? { key: "payments", label: "Payments", status: "off", detail: "No Razorpay keys for this company" }
      : pay.mode === "live"
        ? { key: "payments", label: "Payments", status: "ok", detail: `Razorpay live, key ending ${pay.keyId.slice(-4)} (${pay.source === "console" ? "their own keys" : "server keys"})` }
        : { key: "payments", label: "Payments", status: "warn", detail: `Razorpay TEST keys, ending ${pay.keyId.slice(-4)}: real customers cannot pay` },
    zoho > 0 ? { key: "accounting", label: "Accounting", status: "ok", detail: `Zoho Books: ${zoho} invoice(s) synced` } : { key: "accounting", label: "Accounting", status: "off", detail: "No accounting system connected" },
    docstore.MODE === "s3"
      ? { key: "storage", label: "Document storage", status: "ok", detail: `S3 folder for ${ctx.tenant.slug}` }
      : { key: "storage", label: "Document storage", status: "warn", detail: "Local disk on the server (not S3)" },
  ];
  return ok(res, { items });
}));

// ── website keys ────────────────────────────────────────────────────────────
const LOCAL_HTTP = ["localhost", "127.0.0.1"];
function cleanOrigins(list) {
  const bad = (m) => { const e = new Error(m); e.status = 400; throw e; };
  if (!Array.isArray(list)) bad("allowed_origins must be a list of website addresses, e.g. https://abc.in");
  const out = [];
  for (const raw of list) {
    let u;
    try { u = new URL(String(raw).trim()); } catch { bad(`"${raw}" is not a website address. Use the form https://abc.in`); }
    // a live website must be https; plain http only for a site on this computer
    const localHttp = u.protocol === "http:" && LOCAL_HTTP.includes(u.hostname);
    if (u.protocol !== "https:" && !localHttp) bad(`"${raw}" must start with https:// (http:// is only allowed for localhost)`);
    if ((u.pathname && u.pathname !== "/") || u.search || u.hash) bad(`"${raw}" should be just the site address, without a page path`);
    if (!out.includes(u.origin)) out.push(u.origin);
  }
  if (out.length > 20) bad("At most 20 website addresses per key");
  return out;
}

/**
 * Where a customer's website loads the widget from: PUBLIC_API_URL, the public
 * API host (NOT the staff host this console runs on, where the widget cannot
 * load). In production it must be set; locally the request's own host is used.
 * → "https://api.example.com" (no trailing slash) or null when unusable.
 */
const NO_PUBLIC_URL = "Set PUBLIC_API_URL on the server before creating website keys";
function publicBase(req) {
  const raw = String(process.env.PUBLIC_API_URL || "").trim();
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === "https:" || u.protocol === "http:") return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
    } catch { /* not a URL: treated as unset */ }
  }
  if (process.env.NODE_ENV === "production") return null;
  return `${req.protocol}://${req.get("host")}`;
}
const EMBED_NOTE = "The embed snippet is not shown because PUBLIC_API_URL is not set on the server. Existing keys still work and can be switched off or deleted. Ask the platform team to set PUBLIC_API_URL to see the snippet and to add new keys.";
const embedFor = (base, key) => `<div id="zf-enquiry"></div>\n<script src="${base}/widget/v1/enquiry.js?key=${key}" async></script>`;
const keyOut = (base, k) => ({
  id: k.id, label: k.label || "", public_key: k.public_key, allowed_origins: pj(k.allowed_origins, []) || [],
  active: Number(k.active) === 1, uses: k.uses || 0, last_used_at: k.last_used_at, created_at: k.created_at,
  embed: base ? embedFor(base, k.public_key) : null,
});

/**
 * Listing always works, so staff can find and switch off a key even before
 * PUBLIC_API_URL is set; only the snippets are missing then (embed null and
 * a plain embed_note). Creating a key is what needs PUBLIC_API_URL.
 */
router.get("/tenants/:id/site-keys", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  const base = publicBase(req);
  const keys = await models.tenant_site_keys.findAll({ where: { tenant_id: ctx.tenant.id }, order: [["id", "DESC"]] });
  const first = keys.find((k) => Number(k.active) === 1) || keys[0];
  if (!base) return ok(res, { keys: keys.map((k) => keyOut(null, k)), embed: null, embed_note: EMBED_NOTE });
  return ok(res, { keys: keys.map((k) => keyOut(base, k)), embed: first ? embedFor(base, first.public_key) : "" });
}));

router.post("/tenants/:id/site-keys", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  const base = publicBase(req);
  if (!base) return fail(res, 409, NO_PUBLIC_URL);
  const origins = cleanOrigins(req.body?.allowed_origins || []);
  if (!origins.length) return fail(res, 400, "Add the website address that will show the form, e.g. https://abc.in");
  const key = await models.tenant_site_keys.create({
    tenant_id: ctx.tenant.id, label: String(req.body?.label || "Website").slice(0, 120),
    public_key: `zf_pk_${crypto.randomBytes(12).toString("hex")}`, allowed_origins: origins,
    active: 1, uses: 0, created_by: who(req), created_at: new Date(), updated_at: new Date(),
  });
  await auditField(req, ctx.tenant, "site_key_created", null, `${key.public_key} ${origins.join(" ")}`, "website");
  return ok(res, { key: keyOut(base, key) });
}));

async function patchKey(req, res, where) {
  const key = await models.tenant_site_keys.findOne({ where });
  if (!key) return fail(res, 404, "Website key not found");
  const b = req.body || {};
  const patch = {};
  if (b.label !== undefined) patch.label = String(b.label || "").slice(0, 120);
  if (b.allowed_origins !== undefined) {
    patch.allowed_origins = cleanOrigins(b.allowed_origins);
    if (!patch.allowed_origins.length) return fail(res, 400, "Keep at least one website address, or switch the key off instead");
  }
  if (b.active !== undefined) patch.active = b.active ? 1 : 0;
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to update");
  const tenant = await models.tenants.findByPk(key.tenant_id);
  for (const [f, v] of Object.entries(patch)) await auditField(req, tenant, `site_key.${f}`, key[f], v, "website");
  await key.update({ ...patch, updated_at: new Date() });
  // switching a key off must work even before PUBLIC_API_URL is set: no embed then
  return ok(res, { key: keyOut(publicBase(req), key) });
}
async function deleteKey(req, res, where) {
  const key = await models.tenant_site_keys.findOne({ where });
  if (!key) return fail(res, 404, "Website key not found");
  const tenant = await models.tenants.findByPk(key.tenant_id);
  await key.destroy();
  await auditField(req, tenant, "site_key_deleted", key.public_key, null, "website");
  return ok(res, { deleted: key.id });
}
router.patch("/site-keys/:keyId", wrap((req, res) => patchKey(req, res, { id: Number(req.params.keyId) })));
router.delete("/site-keys/:keyId", wrap((req, res) => deleteKey(req, res, { id: Number(req.params.keyId) })));
router.patch("/tenants/:id/site-keys/:keyId", wrap((req, res) => patchKey(req, res, { id: Number(req.params.keyId), tenant_id: Number(req.params.id) })));
router.delete("/tenants/:id/site-keys/:keyId", wrap((req, res) => deleteKey(req, res, { id: Number(req.params.keyId), tenant_id: Number(req.params.id) })));

// ── demo data ───────────────────────────────────────────────────────────────
router.get("/tenants/:id/demo", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  return ok(res, { batches: await demoData.listBatches(ctx.tenant.id), available: demoData.SUPPORTED, not_available: demoData.NOT_YET });
}));

router.post("/tenants/:id/demo", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  const b = req.body || {};
  const type = ctx.sub?.account_type || "paying";
  if (type === "paying" && b.force !== true) {
    return fail(res, 409, "This is a paying customer. Demo rows would mix with their real data. Send force: true only if they asked for it.");
  }
  const ws = Array.isArray(b.workspaces) && b.workspaces.length ? b.workspaces : (pj(ctx.tenant.workspaces, []) || []);
  const unknown = ws.filter((w) => !WORKSPACES[w]);
  if (unknown.length) return fail(res, 400, `Unknown workspace: ${unknown.join(", ")}`);
  const r = await demoData.seedDemo({ tenantId: ctx.tenant.id, workspaces: ws, actor: who(req) });
  if (r.batch) await auditField(req, ctx.tenant, "demo_seeded", null, `batch ${r.batch.id}: ${r.batch.workspaces.join(", ")}`, "demo");
  return ok(res, { batch: r.batch, skipped: r.skipped, batches: await demoData.listBatches(ctx.tenant.id) });
}));

router.delete("/tenants/:id/demo", wrap(async (req, res) => {
  const ctx = await loadTenant(req, res); if (!ctx) return;
  const r = await demoData.removeDemo(ctx.tenant.id);
  if (r.batches) await auditField(req, ctx.tenant, "demo_removed", `${r.batches} batch(es)`, JSON.stringify(r.removed), "demo");
  return ok(res, r);
}));

// Platform (infrastructure) module: DNS addresses, servers, app endpoints,
// databases. Its own file; inherits the platform realm gate through this mount.
router.use("/infra", require("./platform-infra"));

module.exports = router;
// shared with routes/platform.js (GET /tenants) and the tests
module.exports.metersByTenant = metersByTenant;
module.exports.onboardingMany = onboardingMany;
module.exports.pickQuotePlan = pickQuotePlan;
module.exports.billsSomething = billsSomething;
module.exports.cleanOrigins = cleanOrigins;
module.exports.publicBase = publicBase;
module.exports.wrap = wrap;
module.exports.forgetTenantStatus = forgetTenantStatus;
module.exports.validId = validId;
