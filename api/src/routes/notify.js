"use strict";
/**
 * /admin/v1/notify: the Notification Center.
 *
 * Owns the catalogue browser, the rules matrix, the template editor, the outbox
 * ledger, the provider configuration and test-send. Mounted after auth, so
 * req.admin / req.tenantId are set.
 *
 * Two things this file guards carefully:
 *   · a template may not reference a variable its event does not publish: the
 *     save is refused, with the offending names, rather than accepted and
 *     discovered later by a customer;
 *   · switching a channel from dry_run to live is a master-admin act. That is
 *     the moment messages start reaching real people.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models, sequelize } = require("../db");
const notify = require("../services/notify");
const catalogue = require("../services/notify/catalogue");
const renderer = require("../services/notify/render");
const drivers = require("../services/notify/drivers");
const secretbox = require("../services/notify/secretbox");
const carousel = require("../services/notify/carousel");
const nsettings = require("../services/notify/settings");
const { isWebsiteTenant } = require("../services/website-tenant");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message, extra = {}) => res.status(code).json({ ok: false, message, ...extra });
const jparse = (s, fb) => { try { const v = JSON.parse(s); return v ?? fb; } catch { return fb; } };

function scoped(req, where = {}) {
  if (req.tenantId == null) return where;
  return { ...where, tenant_id: req.tenantId };
}

/** Provider changes and going live are admin acts, not operator acts. */
async function isMasterAdmin(req) {
  if (req.admin.role === "platform_admin") return true;
  if (["org_owner", "org_admin"].includes(req.admin.role)) return true;
  const user = await models.admin_users.findByPk(req.admin.id, { attributes: ["role_key"] });
  if (!user?.role_key) return false;
  const role = await models.roles.findOne({ where: { tenant_id: req.tenantId, key: user.role_key, status: 1 } });
  return !!role?.is_admin;
}

/* ---------------------------------------------------------------- overview */
router.get("/overview", async (req, res) => {
  const where = scoped(req, {});
  const since = new Date(Date.now() - 7 * 86400_000);

  const [byStatus, byChannel, providers, recent] = await Promise.all([
    models.notif_outbox.findAll({
      where: { ...where, created_at: { [Op.gte]: since } },
      attributes: ["status", [sequelize.fn("COUNT", sequelize.col("id")), "n"]],
      group: ["status"], raw: true,
    }),
    models.notif_outbox.findAll({
      where: { ...where, created_at: { [Op.gte]: since } },
      attributes: ["channel", [sequelize.fn("COUNT", sequelize.col("id")), "n"]],
      group: ["channel"], raw: true,
    }),
    models.notif_providers.findAll({ where }),
    models.notif_outbox.findAll({ where, order: [["id", "DESC"]], limit: 8 }),
  ]);

  const rules = await models.notif_rules.findAll({ where, attributes: ["event_key", "enabled"], raw: true });
  const s = catalogue.stats();
  // QA-2026-11: the manual gate is visible: how many wait for release, and why
  const held = await models.notif_outbox.count({ where: { ...where, status: "held" } });
  const gate = await nsettings.manualApproval(req.tenantId);

  return ok(res, {
    catalogue: s,
    rules: { total: rules.length, enabled: rules.filter((r) => r.enabled).length },
    outbox_7d: {
      by_status: byStatus.reduce((a, r) => ({ ...a, [r.status]: Number(r.n) }), {}),
      by_channel: byChannel.reduce((a, r) => ({ ...a, [r.channel]: Number(r.n) }), {}),
      total: byStatus.reduce((a, r) => a + Number(r.n), 0),
    },
    providers: providers.map(publicProvider),
    recent: recent.map(publicRow),
    // The single most important fact on this screen. Everything else is detail.
    live_channels: providers.filter((p) => p.mode === "live").map((p) => p.channel),
    held, manual_approval: gate.on, manual_approval_source: gate.source,
  });
});

/* ------------------------------------------------------- tenant settings */
// QA-2026-11: the manual hold gate per company. Off by default.
router.get("/settings", async (req, res) => {
  const gate = await nsettings.manualApproval(req.tenantId);
  const row = await nsettings.tenantSettings(req.tenantId);
  return ok(res, {
    settings: {
      manual_approval: gate.on, manual_approval_source: gate.source,
      tenant_manual_approval: row.manual_approval == null ? null : !!Number(row.manual_approval),
      env_override: nsettings.envManualApproval(),
      updated_by: row.updated_by || null, updated_at: row.updated_at || null,
    },
  });
});

router.put("/settings", async (req, res) => {
  if (!(await isMasterAdmin(req))) return fail(res, 403, "Only a master admin can change how messages are released");
  const b = req.body || {};
  if (b.manual_approval === undefined) return fail(res, 400, "Say whether messages to customers, riders, drivers and guests should wait for release (manual_approval: true or false)");
  await nsettings.setTenantSettings(req.tenantId, { manual_approval: !!b.manual_approval }, req.admin.name || req.admin.email);
  const gate = await nsettings.manualApproval(req.tenantId);
  return ok(res, {
    settings: { manual_approval: gate.on, manual_approval_source: gate.source, env_override: nsettings.envManualApproval() },
    note: gate.source === "env"
      ? `Saved, but the server setting NOTIF_MANUAL_APPROVAL decides for every company right now (${gate.on ? "hold" : "send automatically"}).`
      : (gate.on ? "Messages to customers, riders, drivers and guests now wait in the Outbox for release." : "Messages now go out automatically."),
  });
});

/* --------------------------------------------------------------- catalogue */
router.get("/catalogue", async (req, res) => {
  const where = {};
  if (req.query.workspace) where.workspace = req.query.workspace;
  if (req.query.module_key) where.module_key = req.query.module_key;
  if (req.query.priority) where.priority = Number(req.query.priority);
  if (req.query.q) where[Op.or] = [
    { key: { [Op.like]: `%${req.query.q}%` } },
    { label: { [Op.like]: `%${req.query.q}%` } },
  ];

  const events = await models.notif_events.findAll({ where, order: [["workspace", "ASC"], ["module_key", "ASC"], ["priority", "ASC"], ["key", "ASC"]] });
  const rules = await models.notif_rules.findAll({ where: scoped(req, {}), raw: true });
  const ruleBy = new Map(rules.map((r) => [r.event_key, r]));

  const tpl = await models.notif_templates.findAll({
    where: scoped(req, { status: 1 }), attributes: ["event_key", "channel"], raw: true,
  });
  const fb = await nsettings.fallbackMap(req.tenantId);
  const tplBy = new Map();
  for (const t of tpl) {
    if (!tplBy.has(t.event_key)) tplBy.set(t.event_key, new Set());
    tplBy.get(t.event_key).add(t.channel);
  }

  return ok(res, {
    events: events.map((e) => {
      const r = ruleBy.get(e.key);
      return {
        key: e.key, module_key: e.module_key, workspace: e.workspace, label: e.label,
        description: e.description, trigger_kind: e.trigger_kind, category: e.category,
        priority: e.priority, severity: e.severity, producer_live: !!e.producer_live,
        bypass_quiet_hours: !!e.bypass_quiet_hours,
        recipient_roles: jparse(e.recipient_roles, []),
        default_channels: jparse(e.default_channels, []),
        variables: jparse(e.variables, []),
        enabled: r ? !!r.enabled : true,
        channels: (r && jparse(r.channels, null)) || jparse(e.default_channels, []),
        has_templates: [...(tplBy.get(e.key) || [])],
        // QA-2026-11: does any code emit it? Computed from api/src at boot.
        producer_wired: catalogue.isEmitted(e.key),
        emitted_in: catalogue.emittedIn(e.key),
        fallback_channel: fb.get(e.key) || null,
        roles: (r && jparse(r.recipient_roles, null)) || jparse(e.recipient_roles, []),
      };
    }),
    workspaces: [...new Set(events.map((e) => e.workspace))],
    stats: catalogue.stats(),
  });
});

router.get("/events/:key", async (req, res) => {
  const e = await models.notif_events.findOne({ where: { key: req.params.key } });
  if (!e) return fail(res, 404, "Unknown event");
  const [rule, templates, recentRows] = await Promise.all([
    models.notif_rules.findOne({ where: scoped(req, { event_key: e.key }) }),
    models.notif_templates.findAll({ where: scoped(req, { event_key: e.key }), order: [["channel", "ASC"], ["id", "ASC"]] }),
    models.notif_outbox.findAll({ where: scoped(req, { event_key: e.key }), order: [["id", "DESC"]], limit: 20 }),
  ]);
  return ok(res, {
    event: {
      key: e.key, module_key: e.module_key, workspace: e.workspace, label: e.label,
      description: e.description, trigger_kind: e.trigger_kind, category: e.category,
      priority: e.priority, severity: e.severity, producer_live: !!e.producer_live,
      bypass_quiet_hours: !!e.bypass_quiet_hours,
      recipient_roles: jparse(e.recipient_roles, []),
      default_channels: jparse(e.default_channels, []),
      variables: catalogue.variablesFor(e.key),
      producer_wired: catalogue.isEmitted(e.key),
      emitted_in: catalogue.emittedIn(e.key),
    },
    rule: rule ? { ...publicRule(rule), fallback_channel: await nsettings.fallbackChannel(req.tenantId, e.key) } : null,
    role_options: ROLE_OPTIONS,
    templates: templates.map(publicTemplate),
    recent: recentRows.map(publicRow),
  });
});

/* ------------------------------------------------------------------ rules */
const publicRule = (r) => ({
  id: r.id, event_key: r.event_key, enabled: !!r.enabled,
  channels: jparse(r.channels, null), recipient_roles: jparse(r.recipient_roles, null),
  delay_minutes: r.delay_minutes, quiet_start_min: r.quiet_start_min, quiet_end_min: r.quiet_end_min,
  dedupe_window_minutes: r.dedupe_window_minutes,
  escalate_after_minutes: r.escalate_after_minutes, escalate_to_role: r.escalate_to_role,
  steps: jparse(r.steps, null), updated_by: r.updated_by, updated_at: r.updated_at,
});

// QA-2026-11: every recipient role a rule may name (catalogue roles + the
// internal ones the resolver knows), for the Tune dialog and for validation.
const ROLE_OPTIONS = [...new Set([
  ...catalogue.EVENTS.flatMap((e) => e.recipient_roles || []),
  ...Object.keys(notify.recipients.INTERNAL),
])].sort();

router.get("/rules", async (req, res) => {
  const rows = await models.notif_rules.findAll({ where: scoped(req, {}), order: [["event_key", "ASC"]] });
  const fb = await nsettings.fallbackMap(req.tenantId);
  return ok(res, { rules: rows.map((r) => ({ ...publicRule(r), fallback_channel: fb.get(r.event_key) || null })) });
});

router.patch("/rules/:event_key", async (req, res) => {
  if (!catalogue.has(req.params.event_key)) return fail(res, 404, "Unknown event");
  const b = req.body || {};
  const patch = { updated_by: req.admin.name || req.admin.email, updated_at: new Date() };
  // QA-2026-11: switching ON an event nothing emits would promise messages
  // that never come. Switching one OFF is always allowed.
  if (b.enabled && !catalogue.isEmitted(req.params.event_key)) {
    return fail(res, 409, "No sender wired yet: no module emits this event today, so switching it on would send nothing. It can be switched on once the module that raises it is built.", { producer_wired: false });
  }
  if (b.enabled !== undefined) patch.enabled = !!b.enabled;
  if (b.channels !== undefined) {
    if (b.channels && !Array.isArray(b.channels)) return fail(res, 400, "channels must be an array");
    const bad = (b.channels || []).filter((c) => !notify.CHANNELS.includes(c));
    if (bad.length) return fail(res, 400, `Unknown channel(s): ${bad.join(", ")}`);
    patch.channels = b.channels ? JSON.stringify(b.channels) : null;
  }
  if (b.recipient_roles !== undefined) {
    // QA-2026-11: the Tune dialog edits roles now, so they are validated
    if (b.recipient_roles && !Array.isArray(b.recipient_roles)) return fail(res, 400, "recipient_roles must be a list of roles");
    const badRoles = (b.recipient_roles || []).filter((r) => !ROLE_OPTIONS.includes(r));
    if (badRoles.length) return fail(res, 400, `Unknown recipient role(s): ${badRoles.join(", ")}`, { allowed: ROLE_OPTIONS });
    if (Array.isArray(b.recipient_roles) && !b.recipient_roles.length) return fail(res, 400, "Pick at least one recipient, or switch the event off instead");
    patch.recipient_roles = b.recipient_roles ? JSON.stringify(b.recipient_roles) : null;
  }
  let fallbackSet;
  if (b.fallback_channel !== undefined) {
    const fc = b.fallback_channel ? String(b.fallback_channel) : null;
    if (fc && !notify.CHANNELS.includes(fc)) return fail(res, 400, `Unknown fallback channel: ${fc}`);
    fallbackSet = fc;
  }
  for (const k of ["delay_minutes", "dedupe_window_minutes", "escalate_after_minutes", "quiet_start_min", "quiet_end_min"]) {
    if (b[k] !== undefined) patch[k] = b[k] === null || b[k] === "" ? null : Number(b[k]);
  }
  if (b.escalate_to_role !== undefined) patch.escalate_to_role = b.escalate_to_role || null;
  if (b.steps !== undefined) patch.steps = b.steps ? JSON.stringify(b.steps) : null;

  const [row] = await models.notif_rules.findOrCreate({
    where: scoped(req, { event_key: req.params.event_key }),
    defaults: { tenant_id: req.tenantId, event_key: req.params.event_key, enabled: true },
  });
  await row.update(patch);
  if (fallbackSet !== undefined) {
    const chs = jparse(row.channels, null) || catalogue.get(row.event_key).default_channels;
    if (fallbackSet && chs.length === 1 && chs[0] === fallbackSet) return fail(res, 400, "The fallback channel must differ from the channel it backs up");
    await nsettings.setFallbackChannel(req.tenantId, row.event_key, fallbackSet);
  }
  return ok(res, { rule: { ...publicRule(row), fallback_channel: await nsettings.fallbackChannel(req.tenantId, row.event_key) } });
});

/* -------------------------------------------------------------- templates */
const publicTemplate = (t) => ({
  id: t.id, event_key: t.event_key, channel: t.channel, locale: t.locale, name: t.name,
  recipient_roles: jparse(t.recipient_roles, []), category: t.category,
  subject: t.subject, body: t.body, header_media: t.header_media, buttons: jparse(t.buttons, null),
  provider_template_id: t.provider_template_id, provider_template_name: t.provider_template_name,
  provider_phone_id: t.provider_phone_id || null,   // QA-2026-11: SMS sender header / WABA number
  approval_status: t.approval_status, variable_map: jparse(t.variable_map, []),
  status: t.status, version: t.version, updated_by: t.updated_by, updated_at: t.updated_at,
});

router.get("/templates", async (req, res) => {
  const where = scoped(req, {});
  if (req.query.event_key) where.event_key = req.query.event_key;
  if (req.query.channel) where.channel = req.query.channel;
  const rows = await models.notif_templates.findAll({ where, order: [["event_key", "ASC"], ["channel", "ASC"]] });
  return ok(res, { templates: rows.map(publicTemplate) });
});

/** Shared validation. The one check that stops a template library rotting. */
function checkTemplate(body) {
  if (!catalogue.has(body.event_key)) return { error: "Unknown event" };
  if (!notify.CHANNELS.includes(body.channel)) return { error: `channel must be one of ${notify.CHANNELS.join(", ")}` };
  if (!body.body || !String(body.body).trim()) return { error: "Body is required" };
  const v = renderer.validate(body.event_key, body);
  if (!v.ok) {
    return {
      error: `Unknown variable${v.unknown.length > 1 ? "s" : ""}: ${v.unknown.map((x) => `{{${x}}}`).join(", ")}`,
      extra: { unknown: v.unknown, allowed: v.allowed },
    };
  }
  return { ok: true, used: v.used };
}

router.post("/templates", async (req, res) => {
  const b = req.body || {};
  const c = checkTemplate(b);
  if (c.error) return fail(res, 400, c.error, c.extra || {});
  const row = await models.notif_templates.create({
    tenant_id: req.tenantId, event_key: b.event_key, channel: b.channel,
    locale: b.locale || "en", name: b.name || `${b.event_key} · ${b.channel}`,
    recipient_roles: JSON.stringify(b.recipient_roles || []),
    category: b.category || catalogue.get(b.event_key).category,
    subject: b.subject || null, body: b.body,
    header_media: b.header_media || null,
    buttons: b.buttons ? JSON.stringify(b.buttons) : null,
    provider_template_id: b.provider_template_id || null,
    provider_template_name: b.provider_template_name || null,
    provider_phone_id: b.provider_phone_id ? String(b.provider_phone_id).trim().slice(0, 64) : null,
    approval_status: b.provider_template_id ? "approved" : "none",
    variable_map: JSON.stringify(b.variable_map || c.used),
    status: 1, version: 1,
    updated_by: req.admin.name || req.admin.email,
    created_at: new Date(), updated_at: new Date(),
  });
  return ok(res, { template: publicTemplate(row) });
});

router.patch("/templates/:id", async (req, res) => {
  const row = await models.notif_templates.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Template not found");
  const b = req.body || {};
  const merged = {
    event_key: row.event_key, channel: b.channel || row.channel,
    subject: b.subject !== undefined ? b.subject : row.subject,
    body: b.body !== undefined ? b.body : row.body,
  };
  const c = checkTemplate(merged);
  if (c.error) return fail(res, 400, c.error, c.extra || {});

  const patch = {
    updated_by: req.admin.name || req.admin.email,
    updated_at: new Date(), version: row.version + 1,
  };
  for (const k of ["name", "locale", "subject", "body", "header_media", "category"]) {
    if (b[k] !== undefined) patch[k] = b[k];
  }
  if (b.channel !== undefined) patch.channel = b.channel;
  if (b.status !== undefined) patch.status = b.status ? 1 : 0;
  if (b.recipient_roles !== undefined) patch.recipient_roles = JSON.stringify(b.recipient_roles || []);
  if (b.buttons !== undefined) patch.buttons = b.buttons ? JSON.stringify(b.buttons) : null;
  if (b.provider_template_id !== undefined) {
    patch.provider_template_id = b.provider_template_id || null;
    patch.approval_status = b.provider_template_id ? "approved" : "none";
  }
  if (b.provider_template_name !== undefined) patch.provider_template_name = b.provider_template_name || null;
  // QA-2026-11: SMS go-live. The DLT template id rides in provider_template_id
  // (above) and the sender header in provider_phone_id, which the 2Factor,
  // MSG91 and generic HTTP drivers read.
  if (b.provider_phone_id !== undefined) {
    const v = b.provider_phone_id == null ? "" : String(b.provider_phone_id).trim();
    if (v && (row.channel === "sms" || b.channel === "sms") && !/^[A-Za-z0-9]{3,11}$/.test(v)) {
      return fail(res, 400, "A DLT sender header is 3 to 11 letters or digits (for example ZENIAF)");
    }
    patch.provider_phone_id = v ? v.slice(0, 64) : null;
  }
  if (b.provider_template_id !== undefined && b.provider_template_id && (row.channel === "sms" || b.channel === "sms")
      && !/^[A-Za-z0-9 _.\-]{3,64}$/.test(String(b.provider_template_id).trim())) {
    return fail(res, 400, "The DLT template id should be the id (or, for 2Factor, the template name) your SMS provider shows for the approved template: letters, digits, spaces, dot, dash or underscore");
  }
  if (b.provider_template_id !== undefined && b.provider_template_id) patch.provider_template_id = String(b.provider_template_id).trim().slice(0, 64);
  // Re-derive the positional order whenever the body changes, unless the caller
  // set one explicitly: a reordered body with a stale map sends the driver's
  // name where the date should be.
  if (b.variable_map !== undefined) patch.variable_map = JSON.stringify(b.variable_map);
  else if (b.body !== undefined) patch.variable_map = JSON.stringify(renderer.extractVars(b.body));

  await row.update(patch);

  // Bind-time guard for the ONE mismatch dry-run cannot catch: Meta refuses a
  // template send whose positional value count differs from the bound template's
  // {{n}} count. Warn now, at the bind, instead of on the first real send.
  let warning = null;
  if (row.provider_template_id && b.provider_param_count != null) {
    const mine = jparse(row.variable_map, []).length || renderer.extractVars(row.body).length;
    const theirs = Number(b.provider_param_count);
    if (mine !== theirs) {
      warning = `This template sends ${mine} value(s), but "${row.provider_template_name || "the bound WhatsApp template"}" expects ${theirs}. Meta will reject the send until they match: trim this template's variables to ${theirs}, or add {{${mine}}} to the WhatsApp template.`;
    }
  }
  return ok(res, { template: publicTemplate(row), warning });
});

router.delete("/templates/:id", async (req, res) => {
  const row = await models.notif_templates.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Template not found");
  await row.update({ status: 0, updated_at: new Date() });
  return ok(res, { disabled: true });
});

/** Render with sample values so an editor can see the real thing before saving. */
router.post("/templates/preview", async (req, res) => {
  const b = req.body || {};
  if (!catalogue.has(b.event_key)) return fail(res, 404, "Unknown event");
  // The preview signs with the caller's own company name, never a sample company.
  const tenant = req.tenantId ? await models.tenants.findByPk(req.tenantId, { attributes: ["name"] }) : null;
  const vars = { ...sampleVars(b.event_key), ...(tenant?.name ? { tenant_name: tenant.name } : {}), ...(b.vars || {}) };
  const body = renderer.render(b.body || "", vars);
  const subject = b.subject ? renderer.render(b.subject, vars) : null;
  const v = renderer.validate(b.event_key, b);
  return ok(res, {
    subject: subject?.text || null,
    body: body.text,
    missing: [...new Set([...(subject?.missing || []), ...body.missing])],
    unknown: v.unknown,
    positional: renderer.extractVars(b.body || "").map((n) => ({ name: n, value: vars[n] ?? "" })),
  });
});

/** Plausible values for every variable an event publishes: for preview only. */
function sampleVars(eventKey) {
  const out = {};
  for (const name of catalogue.variablesFor(eventKey)) out[name] = sampleFor(name);
  return out;
}
function sampleFor(name) {
  const n = name.toLowerCase();
  if (n.endsWith("_phone") || n === "phone") return "+91 98250 12345";
  if (n.endsWith("_email") || n === "email") return "ops@example.com";
  if (n.endsWith("_link") || n.endsWith("_url")) return "https://fleets.zeniafleets.com/x/AB12CD";
  if (n.includes("date") || n.endsWith("_on") || n.endsWith("_at")) return "23 Jul 2026";
  if (n.includes("time")) return "06:30 AM";
  if (n.includes("amount") || n.includes("total") || n.includes("fare") || n.includes("charge") || n.includes("due") || n === "amount") return "12,450";
  if (n.includes("_km") || n === "distance_km") return "262";
  if (n.includes("days_left") || n.includes("days_overdue")) return "7";
  if (n.includes("pct")) return "50";
  if (n.includes("count")) return "4";
  if (n === "vehicle_number") return "GJ01AB1234";
  if (n === "utr") return "UTR2607231145";
  if (n === "otp") return "4821";
  // A preview is only useful if it reads like the real message. A placeholder
  // that says "vehicle model" tells an editor nothing about whether the line
  // will fit on a phone.
  const words = {
    tenant_name: "Your company", customer_name: "Rahul Sharma", driver_name: "Suresh Bhai",
    guest_name: "Anita Desai", vendor_name: "Shree Travels", client_name: "DevX Technologies",
    contact_name: "Jignesh Patel", holder_name: "Suresh Bhai", owner_name: "Own fleet",
    account_manager: "Bhavesh Shah", sales_owner: "Bhavesh Shah", owner: "Bhavesh Shah",
    from_city: "Ahmedabad", to_city: "Udaipur", city: "Ahmedabad", state: "Gujarat",
    trip_type: "Outstation Round Trip", vehicle_type: "Innova Crysta", vehicle_model: "Toyota Innova Crysta",
    booking_id: "PC-24118", trip_code: "TRP-7142", order_id: "ORD1784802058318",
    invoice_number: "INV2627P057", contract_no: "GEMC-511687745128192", tender_no: "GEM/2026/B/1148",
    department: "Western Railway", bank_name: "State Bank of India", bg_number: "BG0034911",
    pickup_address: "Nehru Nagar, Ambawadi, Ahmedabad", drop_address: "Fateh Sagar Lake, Udaipur",
    pickup_point: "Gate 2, Prahladnagar", pickup_time: "06:30 AM", reporting_time: "06:15 AM",
    document_type: "Insurance", document_number: "OG-24-1201-1802-00012345",
    payment_mode: "UPI", payment_method: "original payment method",
    cancel_reason: "Plan changed", reason: "Document expired",
    policy_label: "24-48 h before pickup · 50%", period: "Jun 2026",
    plan_name: "Growth", role_name: "Fleet Admin", segment: "Corporate",
    billing_cycle: "Monthly", meter_name: "cabs",
  };
  return words[n] || name.replace(/_/g, " ");
}

/* -------------------------------------------------------------- providers */
const publicProvider = (p) => {
  // The credential itself NEVER leaves the server. Only whether one exists.
  // A server (env) credential counts only when this tenant may use it here.
  const env = p.secret_enc ? null : secretbox.envCredential(p);
  const envOk = !!(env && env.allowed);
  return {
    id: p.id, channel: p.channel, driver: p.driver, mode: p.mode,
    config: jparse(p.config, {}),
    secret_set: !!(p.secret_enc || (envOk && process.env[env.name])),
    secret_env: envOk ? p.secret_env : null,
    secret_source: p.secret_enc ? "stored" : (envOk ? `env:${p.secret_env}` : (p.secret_env ? "blocked" : null)),
    secret_note: env && env.name && !env.allowed ? env.reason : null,
    from_identity: p.from_identity, status: p.status, rate_per_minute: p.rate_per_minute,
    last_check_at: p.last_check_at, last_check_ok: p.last_check_ok, last_error: p.last_error,
    updated_by: p.updated_by, updated_at: p.updated_at,
  };
};

router.get("/providers", async (req, res) => {
  const rows = await models.notif_providers.findAll({ where: scoped(req, {}), order: [["channel", "ASC"]] });
  return ok(res, {
    providers: rows.map(publicProvider),
    available: Object.fromEntries(notify.CHANNELS.map((c) => [c, drivers.forChannel(c)])),
  });
});

router.put("/providers/:channel", async (req, res) => {
  if (!notify.CHANNELS.includes(req.params.channel)) return fail(res, 400, "Unknown channel");
  if (!(await isMasterAdmin(req))) return fail(res, 403, "Only a master admin can change a provider");
  const b = req.body || {};

  const [row] = await models.notif_providers.findOrCreate({
    where: scoped(req, { channel: req.params.channel }),
    defaults: { tenant_id: req.tenantId, channel: req.params.channel, driver: "mock", mode: "dry_run" },
  });

  const patch = { updated_by: req.admin.name || req.admin.email, updated_at: new Date() };
  if (b.driver !== undefined) {
    if (!drivers.DRIVERS[b.driver]) return fail(res, 400, `Unknown driver: ${b.driver}`);
    patch.driver = b.driver;
  }
  if (b.mode !== undefined) {
    if (!["dry_run", "live"].includes(b.mode)) return fail(res, 400, "mode must be dry_run or live");
    patch.mode = b.mode;
  }
  if (b.config !== undefined) patch.config = JSON.stringify(b.config || {});
  if (b.from_identity !== undefined) patch.from_identity = b.from_identity || null;
  // QA-2026-11: the per-provider send budget the queue now honours
  if (b.rate_per_minute !== undefined) {
    const n = Number(b.rate_per_minute);
    if (!Number.isInteger(n) || n < 0 || n > 6000) return fail(res, 400, "Messages per minute must be a whole number from 0 (no limit) to 6000");
    patch.rate_per_minute = n;
  }
  if (b.secret_env !== undefined) {
    const name = b.secret_env ? String(b.secret_env).trim() : null;
    if (name && !secretbox.allowedSecretEnv(name)) {
      return fail(res, 400, "That environment variable cannot hold a provider key. Paste your own key instead.");
    }
    patch.secret_env = name;
  }
  // A pasted credential is sealed immediately and is never readable again.
  if (b.secret) { patch.secret_enc = secretbox.seal(String(b.secret).trim()); patch.secret_env = null; }
  if (b.clear_secret) { patch.secret_enc = null; }

  // The row as it will be after this save. Driver, destination and credential
  // are judged together: the server's key may only go to the platform's own
  // endpoint, and only for a platform-owned tenant (services/notify/secretbox).
  const before = row.toJSON();
  const after = { ...before, ...patch };
  const driver = drivers.get(after.driver);
  const env = after.secret_env ? secretbox.envCredential(after) : null;
  if (env && !env.allowed) {
    // Refuse when this save names the env variable, or when this save is what
    // would point a working server key somewhere else (a new address or
    // driver). A stale name that was already unusable is left alone: it never
    // resolves, and publicProvider says so in secret_note.
    if (b.secret_env) return fail(res, 400, env.reason);
    if (!after.secret_enc && driver.key !== "mock" && secretbox.envCredential(before).allowed) {
      return fail(res, 400, env.reason);
    }
  }
  // Going live is the moment messages start reaching real people. Refuse it
  // while the credential is missing or unusable, rather than discovering it
  // one failed send at a time.
  if (after.mode === "live" && b.mode === "live" && driver.key !== "mock" && !b.secret) {
    const cred = secretbox.credentialFor(after);
    if (cred.source === "blocked") return fail(res, 400, cred.reason);
    if (cred.source === "missing") {
      return fail(res, 400, `Set the ${driver.secretLabel || "credential"} before switching ${req.params.channel} to live`);
    }
  }

  await row.update(patch);
  return ok(res, { provider: publicProvider(row) });
});

router.post("/providers/:channel/check", async (req, res) => {
  if (!notify.CHANNELS.includes(req.params.channel)) return fail(res, 400, "Unknown channel");
  const row = await models.notif_providers.findOne({ where: scoped(req, { channel: req.params.channel }) });
  if (!row) return fail(res, 404, "No provider configured for this channel");
  const driver = drivers.get(row.driver);
  const cred = secretbox.credentialFor(row);
  let result;
  if (cred.source === "blocked") {
    // Nothing is contacted: the server key is not this tenant's to use here.
    result = { ok: false, detail: cred.reason };
  } else {
    try {
      result = await driver.check({ config: jparse(row.config, {}), credential: cred.value });
    } catch (err) {
      result = { ok: false, detail: err.message };
    }
  }
  // QA-2026-11: ok === null is "configured, not verified" (nothing was
  // contacted), stored as null, never as a green 1.
  const verdict = result.ok === null || result.ok === undefined ? null : !!result.ok;
  await row.update({
    last_check_at: new Date(), last_check_ok: verdict,
    last_error: verdict === false ? String(result.detail || "").slice(0, 400) : null,
    updated_at: new Date(),
  });
  if (verdict === null) result = { ...result, ok: null, verified: false, status: "configured_not_verified" };
  return ok(res, { check: result, provider: publicProvider(row), credential_source: cred.source });
});

/** Approved ZeniaChat templates, so a Zenia Fleets template can be bound to one. */
router.get("/providers/whatsapp/zenia_templates", async (req, res) => {
  const row = await models.notif_providers.findOne({ where: scoped(req, { channel: "whatsapp" }) });
  if (!row) return fail(res, 404, "No WhatsApp provider configured");
  if (row.driver !== "zeniachat") return fail(res, 400, `WhatsApp is configured for ${row.driver}, not ZeniaChat`);
  const cred = secretbox.credentialFor(row);
  if (cred.source === "blocked") return fail(res, 400, cred.reason);
  if (!cred.value) return fail(res, 400, "No ZeniaChat API key set for this workspace");
  try {
    const list = await drivers.get("zeniachat").templates({ config: jparse(row.config, {}), credential: cred.value });
    return ok(res, { templates: list });
  } catch (err) {
    return fail(res, 502, err.message);
  }
});

/* ----------------------------------------------------------------- outbox */
const publicRow = (r) => ({
  id: r.id, event_key: r.event_key, channel: r.channel, status: r.status,
  recipient_role: r.recipient_role, recipient_name: r.recipient_name,
  recipient_contact: r.recipient_contact, recipient_ref: r.recipient_ref,
  entity_type: r.entity_type, entity_id: r.entity_id,
  subject: r.subject, body: r.body,
  provider: r.provider, provider_message_id: r.provider_message_id, provider_status: r.provider_status,
  error: r.error, attempts: r.attempts, is_test: !!r.is_test, flow_step: r.flow_step,
  scheduled_at: r.scheduled_at, sent_at: r.sent_at, delivered_at: r.delivered_at,
  read_at: r.read_at, failed_at: r.failed_at, next_attempt_at: r.next_attempt_at,
  created_at: r.created_at,
});

router.get("/outbox", async (req, res) => {
  const where = scoped(req, {});
  if (req.query.status) where.status = { [Op.in]: String(req.query.status).split(",") };
  if (req.query.channel) where.channel = req.query.channel;
  if (req.query.event_key) where.event_key = req.query.event_key;
  if (req.query.entity_type) where.entity_type = req.query.entity_type;
  if (req.query.entity_id) where.entity_id = Number(req.query.entity_id);
  if (req.query.from || req.query.to) {
    where.created_at = {};
    if (req.query.from) where.created_at[Op.gte] = new Date(req.query.from);
    if (req.query.to) where.created_at[Op.lte] = new Date(`${req.query.to}T23:59:59`);
  }
  if (req.query.q) {
    where[Op.or] = [
      { recipient_name: { [Op.like]: `%${req.query.q}%` } },
      { recipient_contact: { [Op.like]: `%${req.query.q}%` } },
      { subject: { [Op.like]: `%${req.query.q}%` } },
      { body: { [Op.like]: `%${req.query.q}%` } },
    ];
  }

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(200, parseInt(req.query.limit, 10) || 40);
  const { rows, count } = await models.notif_outbox.findAndCountAll({
    where, order: [["id", "DESC"]], limit, offset: (page - 1) * limit,
  });
  // Counts describe the WHOLE filter, not the page in view.
  const agg = await models.notif_outbox.findAll({
    where, attributes: ["status", [sequelize.fn("COUNT", sequelize.col("id")), "n"]], group: ["status"], raw: true,
  });
  return ok(res, {
    messages: rows.map(publicRow), total: count, page, limit,
    by_status: agg.reduce((a, r) => ({ ...a, [r.status]: Number(r.n) }), {}),
  });
});

router.get("/outbox/:id", async (req, res) => {
  const row = await models.notif_outbox.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Message not found");
  const template = row.template_id ? await models.notif_templates.findByPk(row.template_id) : null;
  return ok(res, {
    message: publicRow(row),
    variables: jparse(row.variables, {}),
    template: template ? publicTemplate(template) : null,
    event: catalogue.get(row.event_key),
  });
});

router.post("/outbox/:id/retry", async (req, res) => {
  const row = await models.notif_outbox.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Message not found");
  // QA-2026-11: a held message is released, not refused
  if (row.status === "held") {
    await notify.release(row);
    await row.reload();
    return ok(res, { message: publicRow(row), released: true, note: releaseNote(row) });
  }
  if (!["failed", "skipped_quiet", "scheduled", "dry_run"].includes(row.status)) {
    return fail(res, 400, `Cannot retry a message that is ${row.status}`);
  }
  await row.update({ status: "queued", error: null, next_attempt_at: null, scheduled_at: null, updated_at: new Date() });
  await notify.deliver(row);
  await row.reload();
  return ok(res, { message: publicRow(row) });
});

/* QA-2026-11: the manual gate's release controls ------------------------- */
function releaseNote(row) {
  if (row.status === "scheduled") return `Released: goes out at ${new Date(row.scheduled_at).toISOString().replace("T", " ").slice(0, 16)} UTC (quiet hours).`;
  if (["sent", "delivered", "read"].includes(row.status)) return "Released and sent.";
  if (row.status === "dry_run") return "Released. The channel is in dry run, so it was logged, not sent.";
  if (row.status === "failed") return `Released, but the send failed: ${row.error || "unknown error"}`;
  return `Released: ${row.status}.`;
}

router.post("/outbox/:id/release", async (req, res) => {
  const row = await models.notif_outbox.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Message not found");
  if (row.status !== "held") return fail(res, 400, `Only a held message can be released; this one is ${row.status}`);
  await notify.release(row);
  await row.reload();
  return ok(res, { message: publicRow(row), note: releaseNote(row) });
});

/** Release every held message (optionally one event / channel / list of ids). */
router.post("/outbox/release-all", async (req, res) => {
  const b = req.body || {};
  const where = scoped(req, { status: "held" });
  if (b.event_key) where.event_key = String(b.event_key);
  if (b.channel) where.channel = String(b.channel);
  if (Array.isArray(b.ids) && b.ids.length) where.id = { [Op.in]: b.ids.map(Number).filter(Boolean) };
  const limit = Math.min(500, Math.max(1, Number(b.limit) || 500));
  const rows = await models.notif_outbox.findAll({ where, order: [["id", "ASC"]], limit });
  const tally = {};
  for (const row of rows) {
    try { await notify.release(row); await row.reload(); } catch (e) { /* counted below as still held */ }
    tally[row.status] = (tally[row.status] || 0) + 1;
  }
  const left = await models.notif_outbox.count({ where: scoped(req, { status: "held" }) });
  return ok(res, { released: rows.length, by_status: tally, still_held: left });
});

router.post("/outbox/:id/cancel", async (req, res) => {
  const row = await models.notif_outbox.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Message not found");
  if (["sent", "delivered", "read"].includes(row.status)) return fail(res, 400, "Already sent: it cannot be unsent");
  await row.update({ status: "cancelled", error: `Cancelled by ${req.admin.name || req.admin.email}`, updated_at: new Date() });
  return ok(res, { message: publicRow(row) });
});

/** Drain the queue by hand: the same path the scheduler uses. */
router.post("/run-queue", async (req, res) => {
  const result = await notify.runQueue({ limit: Number(req.body?.limit) || 200 });
  const receipts = await notify.pollReceipts({ limit: 50 });
  return ok(res, { queue: result, receipts });
});

/**
 * Run the date sweeps now instead of waiting six hours.
 *
 * Safe to press repeatedly: every sweep event carries a 20-hour dedupe window,
 * so a second run inside the window records skipped_dedupe rows rather than
 * messaging the same vendor twice.
 */
router.post("/sweep", async (req, res) => {
  const scheduler = require("../services/notify/scheduler");
  const only = req.body?.only ? [].concat(req.body.only) : null;
  const totals = await scheduler.sweepAll({ tenantId: req.tenantId, only });
  return ok(res, { swept: totals, sweeps: Object.keys(scheduler.SWEEPS) });
});

/* -------------------------------------------------------------- test send */
/**
 * Send one real message to one address you nominate.
 *
 * This is the only path that sends to an arbitrary contact, so it is marked
 * is_test in the ledger and it refuses a dry-run provider loudly rather than
 * quietly logging: the entire point of pressing it is to find out whether the
 * thing actually works.
 */
router.post("/test-send", async (req, res) => {
  const b = req.body || {};
  const template = await models.notif_templates.findOne({ where: scoped(req, { id: b.template_id }) });
  if (!template) return fail(res, 404, "Template not found");
  if (!b.to) return fail(res, 400, "A destination (phone or email) is required");

  const provider = await notify.providerFor(req.tenantId, template.channel);
  if (!provider) return fail(res, 400, `No ${template.channel} provider configured`);

  const tenant = await models.tenants.findByPk(req.tenantId);
  // the same support contact a real send of this company would sign with
  const support = await notify.supportContact(req.tenantId, tenant);
  const vars = {
    ...sampleVars(template.event_key),
    tenant_name: tenant?.name || "Zenia",
    support_phone: support.phone,
    support_email: support.email,
    ...(b.vars || {}),
  };
  // QA-2026-11: an in-app test goes to a console user's inbox, addressed by email
  const contact = template.channel === "email" || template.channel === "inapp"
    ? notify.recipients.normEmail(b.to)
    : notify.recipients.normPhone(b.to);
  if (!contact) return fail(res, 400, `"${b.to}" is not a valid ${template.channel === "email" || template.channel === "inapp" ? "email address" : "phone number"}`);

  const rendered = renderer.render(template.body, vars);
  const row = await models.notif_outbox.create({
    tenant_id: req.tenantId, event_key: template.event_key, template_id: template.id,
    channel: template.channel, recipient_role: "test",
    recipient_name: `Test · ${req.admin.name || req.admin.email}`, recipient_contact: contact,
    subject: template.subject ? renderer.render(template.subject, vars).text : null,
    body: rendered.text, variables: JSON.stringify(vars),
    status: "queued", is_test: true, created_at: new Date(), updated_at: new Date(),
  });
  await notify.deliver(row);
  await row.reload();

  return ok(res, {
    message: publicRow(row),
    provider: { driver: provider.driver, mode: provider.mode },
    // QA-2026-11: the note follows what actually happened to the row, not the
    // provider's mode (a failed live send used to say "Sent through ...").
    note: row.status === "dry_run"
      ? `${template.channel} is in dry-run: the message was rendered and logged but NOT sent. Switch the provider to live to actually deliver it.`
      : ["sent", "delivered", "read"].includes(row.status)
        ? `Sent through ${row.provider || provider.driver} to ${contact}.`
        : row.status === "failed"
          ? `Not sent: ${row.error || "the provider refused it"}${row.next_attempt_at ? " (it will be retried)" : ""}.`
          : row.status === "scheduled"
            ? `Not sent yet: ${row.error || "waiting in the queue"}.`
            : `Not sent: ${row.status}${row.error ? `: ${row.error}` : ""}.`,
    sent: ["sent", "delivered", "read"].includes(row.status),
  });
});

/* ------------------------------------------------------------------- inbox */
/**
 * QA-2026-11: the in-app channel's consumer. In-app rows addressed to the
 * signed-in console user (by email, or by admin_user:<id> when the user has
 * no email) are their inbox. Opening one marks it read.
 */
function inboxWhere(req) {
  const me = [];
  if (req.admin?.id != null) me.push({ recipient_ref: `admin_user:${req.admin.id}` });
  if (req.admin?.email) me.push({ recipient_contact: String(req.admin.email).toLowerCase() });
  if (!me.length) return null;
  return scoped(req, { channel: "inapp", status: { [Op.in]: ["sent", "delivered", "read"] }, [Op.or]: me });
}

router.get("/inbox", async (req, res) => {
  const where = inboxWhere(req);
  if (!where) return ok(res, { messages: [], unread: 0, total: 0 });
  if (req.query.unread === "1") where.read_at = null;
  const limit = Math.min(100, parseInt(req.query.limit, 10) || 30);
  const [rows, unread, total] = await Promise.all([
    models.notif_outbox.findAll({ where, order: [["id", "DESC"]], limit }),
    models.notif_outbox.count({ where: { ...inboxWhere(req), read_at: null } }),
    models.notif_outbox.count({ where: inboxWhere(req) }),
  ]);
  return ok(res, {
    messages: rows.map((r) => ({
      id: r.id, event_key: r.event_key, label: catalogue.get(r.event_key)?.label || r.event_key,
      body: r.body, entity_type: r.entity_type, entity_id: r.entity_id,
      created_at: r.created_at, read_at: r.read_at, unread: !r.read_at,
    })),
    unread, total,
  });
});

router.post("/inbox/:id/read", async (req, res) => {
  const where = inboxWhere(req);
  const row = where ? await models.notif_outbox.findOne({ where: { ...where, id: Number(req.params.id) } }) : null;
  if (!row) return fail(res, 404, "Message not found");
  if (!row.read_at) await row.update({ status: "read", read_at: new Date(), delivered_at: row.delivered_at || new Date(), updated_at: new Date() });
  return ok(res, { id: row.id, read_at: row.read_at });
});

router.post("/inbox/read-all", async (req, res) => {
  const where = inboxWhere(req);
  if (!where) return ok(res, { marked: 0 });
  const [n] = await models.notif_outbox.update(
    { status: "read", read_at: new Date(), updated_at: new Date() },
    { where: { ...where, read_at: null } }
  );
  return ok(res, { marked: n });
});

/* ----------------------------------------------------------------- carousels */
/**
 * WhatsApp carousels: the message type ZeniaChat's plain /messages refuses, so
 * it has its own endpoint and shape. These rows make the cab carousel (template,
 * language, sender, per-card image/label/vehicle) editable without a code
 * deploy; the website search flow reads the same row. Edit and test-send are
 * admin acts. The whatsapp provider's live/dry-run still decides delivery.
 */
async function ensureCarousels(req) {
  // The built-in carousel is the website tenant's own (its Meta template and its
  // card images). No other company is seeded with it; they create their own.
  if (!isWebsiteTenant(req.tenantId)) return;
  const D = carousel.DEFAULT_CONFIG;
  await models.notif_carousels.findOrCreate({
    where: scoped(req, { ckey: D.ckey }),
    defaults: {
      ...scoped(req, {}),
      ckey: D.ckey, name: D.name, template_name: D.template_name, language: D.language,
      phone_number_id: D.phone_number_id, cards: JSON.stringify(D.cards),
      body_labels: JSON.stringify(D.body_labels), fire_on_search: 1, status: 1,
      created_at: new Date(), updated_at: new Date(),
    },
  }).catch(() => {});
}

function publicCarousel(row) {
  return {
    id: row.id, ckey: row.ckey, name: row.name,
    template_name: row.template_name, language: row.language,
    phone_number_id: row.phone_number_id || null,
    cards: jparse(row.cards, []), body_labels: jparse(row.body_labels, []),
    trigger_events: jparse(row.trigger_events, []),
    fire_on_search: row.fire_on_search, status: row.status,
    updated_by: row.updated_by || null, updated_at: row.updated_at,
  };
}

// The cards a caller may set, sanitised (shared by create + patch).
function cleanCards(cards) {
  return (Array.isArray(cards) ? cards : []).map((c) => ({
    key: String(c.key || "").slice(0, 40),
    label: String(c.label || "").slice(0, 60),
    vehicle_id: c.vehicle_id != null && c.vehicle_id !== "" ? Number(c.vehicle_id) : null,
    keyword: String(c.keyword || "").slice(0, 40),
    image_link: String(c.image_link || "").slice(0, 500),
    caption: String(c.caption == null ? "" : c.caption).slice(0, 120),
  }));
}

// Keep only event keys that exist in the catalogue: a binding to a typo would
// simply never fire, so refuse it at the door rather than store dead config.
function cleanTriggers(events) {
  const list = Array.isArray(events) ? events : [];
  return list.map((e) => String(e)).filter((e) => !!catalogue.get(e));
}

router.get("/carousels", async (req, res) => {
  await ensureCarousels(req);
  const rows = await models.notif_carousels.findAll({ where: scoped(req, {}), order: [["id", "ASC"]] });
  const provider = await notify.providerFor(req.tenantId, "whatsapp");
  return ok(res, {
    carousels: rows.map(publicCarousel),
    whatsapp: provider ? { mode: provider.mode, driver: provider.driver } : null,
  });
});

router.patch("/carousels/:id", async (req, res) => {
  if (!(await isMasterAdmin(req))) return fail(res, 403, "Only an admin can change a carousel");
  const row = await models.notif_carousels.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Carousel not found");
  const b = req.body || {};
  const patch = { updated_at: new Date(), updated_by: req.admin.name || req.admin.email };
  if (b.name != null) patch.name = String(b.name).slice(0, 120);
  if (b.template_name != null) patch.template_name = String(b.template_name).slice(0, 120);
  if (b.language != null) patch.language = String(b.language).slice(0, 12);
  if (b.phone_number_id !== undefined) patch.phone_number_id = b.phone_number_id ? String(b.phone_number_id).slice(0, 40) : null;
  if (b.fire_on_search != null) patch.fire_on_search = b.fire_on_search ? 1 : 0;
  if (b.status != null) patch.status = b.status ? 1 : 0;
  if (Array.isArray(b.cards)) patch.cards = JSON.stringify(cleanCards(b.cards));
  if (Array.isArray(b.trigger_events)) patch.trigger_events = JSON.stringify(cleanTriggers(b.trigger_events));
  await row.update(patch);
  return ok(res, { carousel: publicCarousel(row) });
});

router.post("/carousels", async (req, res) => {
  if (!(await isMasterAdmin(req))) return fail(res, 403, "Only an admin can create a carousel");
  const b = req.body || {};
  // The website tenant's built-in carousel fills blanks for that company only.
  // Any other company starts empty: no template, no cards, switched off until
  // it saves its own approved template and images in the editor.
  const D = carousel.defaultConfigFor(req.tenantId);
  const name = String(b.name || "").trim();
  if (!name) return fail(res, 400, "A name is required");
  // ckey: slug from the name, unique per tenant.
  let base = (b.ckey || name).toString().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 36) || "carousel";
  let ckey = base, n = 1;
  while (await models.notif_carousels.findOne({ where: scoped(req, { ckey }) })) ckey = `${base}_${++n}`;
  const templateName = String(b.template_name || "").slice(0, 120) || D.template_name;
  const row = await models.notif_carousels.create({
    ...scoped(req, {}),
    ckey, name,
    template_name: templateName,
    language: String(b.language || "en").slice(0, 12),
    phone_number_id: b.phone_number_id ? String(b.phone_number_id).slice(0, 40) : null,
    cards: JSON.stringify(cleanCards(b.cards && b.cards.length ? b.cards : D.cards)),
    body_labels: JSON.stringify(D.body_labels),
    trigger_events: JSON.stringify(cleanTriggers(b.trigger_events || [])),
    fire_on_search: 0, // a hand-made carousel is event-driven unless turned on
    status: b.status === 0 || !templateName ? 0 : 1,
    updated_by: req.admin.name || req.admin.email,
    created_at: new Date(), updated_at: new Date(),
  });
  return ok(res, { carousel: publicCarousel(row) });
});

// The catalogue events an operator can bind a carousel to: customer-facing
// ones first (those carry a phone), each with its friendly name.
router.get("/carousels/events", async (req, res) => {
  const list = (catalogue.EVENTS || []).map((e) => ({
    key: e.key, name: e.label || e.key, module: e.module_key || e.workspace || "",
  }));
  return ok(res, { events: list });
});

router.post("/carousels/:id/test-send", async (req, res) => {
  const row = await models.notif_carousels.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Carousel not found");
  const to = (req.body || {}).to;
  if (!to) return fail(res, 400, "A destination phone number is required");
  const contact = notify.recipients.normPhone(to);
  if (!contact) return fail(res, 400, `"${to}" is not a valid phone number`);

  const cfg = await carousel.loadConfig(req.tenantId, row.ckey);
  // A test send has no priced search, so each card shows a sample fare with the
  // configured image: enough to prove the template, sender and images render.
  const sample = [1499, 1899, 2499];
  const cards = (cfg.cards || []).map((spec, i) => ({
    imageLink: spec.image_link,
    price: String(sample[i] || 1999),
    buttonSuffix: `?vehicle_id=${spec.vehicle_id || ""}&test=1`,
  }));
  // Sample promo for the test: the website tenant keeps its own fallback code
  // (the one its live search carousel sends); any other company gets a neutral one.
  const samplePromo = isWebsiteTenant(req.tenantId) ? "PULPIT10" : "WELCOME10";
  const bodyParams = ["there", samplePromo, "Ahmedabad", "Vadodara", "Tomorrow", "09:00 AM"];
  const result = await carousel.sendCarousel({ tenantId: req.tenantId, to: contact, config: cfg, bodyParams, cards });

  if (result.ok) return ok(res, { note: `Carousel sent to ${contact}.`, result });
  const why = {
    dry_run: "WhatsApp is in dry-run: switch the WhatsApp provider to live to actually deliver.",
    no_provider: "No WhatsApp provider is configured (see the Providers tab).",
    no_credential: "The WhatsApp provider has no API key set.",
    disabled: "This carousel is switched off.",
    invalid_number: "That phone number is not valid.",
    no_cards: "This carousel has no cards configured.",
    no_template: "This carousel has no WhatsApp template name set.",
    no_tenant: "Pick a company first.",
  }[result.skipped] || result.error || "Send failed.";
  return fail(res, 400, why, { result });
});

/* --------------------------------------------------------------------- team */
/**
 * The people behind the internal roles: ops, accounts, compliance, admin.
 *
 * This lives here rather than in Roles & Access because this is where the
 * question gets asked: the outbox says "Yogesh Sharma has no phone number", and
 * the fix should be one click from the evidence, not in another screen.
 *
 * `reachable` is computed per channel so a row can say WHY someone is unreachable
 * instead of just showing a blank cell.
 */
router.get("/team", async (req, res) => {
  const [users, roles] = await Promise.all([
    models.admin_users.findAll({ where: scoped(req, { status: 1 }), order: [["name", "ASC"]] }),
    models.roles.findAll({ where: scoped(req, { status: 1 }) }),
  ]);
  const roleBy = new Map(roles.map((r) => [r.key, r]));
  const INTERNAL = notify.recipients.INTERNAL;

  return ok(res, {
    team: users.map((u) => {
      const role = roleBy.get(u.role_key);
      // Which notification roles this person answers to: the same aliasing the
      // resolver uses, surfaced so nobody has to guess who gets what.
      const answers = Object.entries(INTERNAL)
        .filter(([, spec]) => (spec.admin_only ? !!role?.is_admin : (spec.aliases || []).includes(u.role_key)))
        .map(([k]) => k);
      return {
        id: u.id, name: u.name, email: u.email, phone: u.phone || null,
        role_key: u.role_key, role_label: role?.label || u.role_key || u.role,
        is_admin: !!role?.is_admin,
        notification_roles: answers,
        reachable: { whatsapp: !!u.phone, sms: !!u.phone, email: !!u.email, inapp: true },
      };
    }),
    roles: Object.keys(INTERNAL),
  });
});

router.patch("/team/:id", async (req, res) => {
  const u = await models.admin_users.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!u) return fail(res, 404, "User not found");
  const raw = req.body?.phone;
  if (raw === undefined) return fail(res, 400, "phone is required");
  if (raw === null || raw === "") {
    await u.update({ phone: null, updated_at: new Date() });
    return ok(res, { user: { id: u.id, phone: null } });
  }
  const norm = notify.recipients.normPhone(raw);
  if (!norm) return fail(res, 400, `"${raw}" is not a phone number we can send to`);
  await u.update({ phone: norm, updated_at: new Date() });
  return ok(res, { user: { id: u.id, phone: norm } });
});

/* ---------------------------------------------------------------- opt-outs */
router.get("/optouts", async (req, res) => {
  const where = scoped(req, {});
  if (req.query.channel) where.channel = req.query.channel;
  if (req.query.q) where.contact = { [Op.like]: `%${req.query.q}%` };
  const rows = await models.notif_optouts.findAll({ where, order: [["id", "DESC"]], limit: 500 });
  return ok(res, { optouts: rows });
});

router.post("/optouts", async (req, res) => {
  const b = req.body || {};
  if (!b.contact) return fail(res, 400, "contact is required");
  const row = await notify.optOut({
    tenantId: req.tenantId, channel: b.channel || "whatsapp", contact: b.contact,
    category: b.category || "all", source: "manual",
    note: b.note || `Added by ${req.admin.name || req.admin.email}`,
  });
  if (!row) return fail(res, 400, "That does not look like a valid phone number or email address");
  return ok(res, { optout: row });
});

/** Opt back in. The row is kept, stamped: consent history is not erasable. */
router.delete("/optouts/:id", async (req, res) => {
  const row = await models.notif_optouts.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Not found");
  await row.update({ opted_in_at: new Date(), note: `${row.note || ""} · opted back in by ${req.admin.name || req.admin.email}`.trim(), updated_at: new Date() });
  return ok(res, { optout: row });
});

module.exports = router;
module.exports.sampleVars = sampleVars;
