"use strict";
/**
 * THE NOTIFICATION ENGINE.
 *
 *   module route handler
 *         │  emit(req, "fleet.driver_assigned", { … })
 *         ▼
 *   1. catalogue    is this a known event? which variables may it publish?
 *   2. rules        channels, recipients, delay, quiet hours: tenant data
 *   3. recipients   roles → real contacts FROM THE MASTERS
 *   4. render       {{named}} merge fields → subject + body
 *   5. outbox       one row per (recipient × channel): the ledger
 *   6. driver       zeniachat | smtp | http_template | mock
 *
 * The one rule: MODULES DO NOT SEND MESSAGES, MODULES EMIT EVENTS. A producer
 * that knows a phone number, a template and a channel is a producer that has to
 * be edited every time any of the three changes.
 *
 * emit() never throws into its caller. A booking must not fail because a
 * WhatsApp template has a typo in it: the notification failure is recorded in
 * the outbox, which is exactly where someone would look for it.
 */
const crypto = require("crypto");
const { Op } = require("sequelize");
const { models } = require("../../db");
const catalogue = require("./catalogue");
const recipients = require("./recipients");
const renderer = require("./render");
const drivers = require("./drivers");
const secretbox = require("./secretbox");
const premiumBridge = require("./premium-bridge");
const settings = require("./settings");
const { isWebsiteTenant } = require("../website-tenant");

const CHANNELS = ["whatsapp", "email", "sms", "inapp"];
// 1m → 5m → 15m → 1h → 4h. Five attempts over five hours: long enough to ride
// out a provider outage, short enough that a pickup reminder is still useful.
const BACKOFF_MIN = [1, 5, 15, 60, 240];
const MAX_ATTEMPTS = BACKOFF_MIN.length;

/* ------------------------------------------------------------------ time */
// The server may be UTC; the fleet is not. "Quiet hours 21:30-08:00" means IST,
// and comparing against a UTC clock would silence 03:00-13:30 instead.
const IST_OFFSET_MIN = 330;
function istMinutes(d = new Date()) {
  const utcMin = d.getUTCHours() * 60 + d.getUTCMinutes();
  return (utcMin + IST_OFFSET_MIN) % 1440;
}
/** The next instant after `from` at which `mins` IST occurs. */
function nextIst(mins, from = new Date()) {
  const cur = istMinutes(from);
  let delta = mins - cur;
  if (delta <= 0) delta += 1440;
  return new Date(from.getTime() + delta * 60_000);
}
function inQuietHours(start, end, at = new Date()) {
  if (start == null || end == null) return false;
  const m = istMinutes(at);
  return start <= end ? m >= start && m < end : m >= start || m < end;  // window may wrap midnight
}

const jparse = (s, fb) => { try { const v = JSON.parse(s); return v ?? fb; } catch { return fb; } };
const tenantOf = (ctx) => (typeof ctx === "object" && ctx ? (ctx.tenantId ?? ctx.tenant_id ?? ctx) : ctx);
const actorOf = (ctx) => (ctx && ctx.user ? (ctx.user.name || ctx.user.email) : null);

/* ------------------------------------------------------------------ rules */
/** The tenant's rule for an event, falling back to the catalogue's defaults. */
async function effectiveRule(tenantId, event) {
  const row = await models.notif_rules.findOne({ where: { tenant_id: tenantId, event_key: event.key } });
  return {
    enabled: row ? !!row.enabled : true,
    channels: (row && jparse(row.channels, null)) || event.default_channels,
    roles: (row && jparse(row.recipient_roles, null)) || event.recipient_roles,
    delay_minutes: row?.delay_minutes || 0,
    quiet_start_min: row?.quiet_start_min ?? null,
    quiet_end_min: row?.quiet_end_min ?? null,
    dedupe_window_minutes: row?.dedupe_window_minutes || 0,
    escalate_after_minutes: row?.escalate_after_minutes ?? null,
    escalate_to_role: row?.escalate_to_role || null,
    steps: (row && jparse(row.steps, null)) || null,
    _row: row || null,
  };
}

/** Best template for (event, channel, role): role-specific first, then generic. */
function pickTemplate(list, channel, role, locale = "en") {
  const forChannel = list.filter((t) => t.channel === channel && t.status === 1);
  const byLocale = (arr) => arr.filter((t) => t.locale === locale).concat(arr.filter((t) => t.locale !== locale));
  const roleMatch = byLocale(forChannel).find((t) => (jparse(t.recipient_roles, []) || []).includes(role));
  return roleMatch || byLocale(forChannel).find((t) => !t.recipient_roles || !jparse(t.recipient_roles, []).length) || byLocale(forChannel)[0] || null;
}

async function providerFor(tenantId, channel) {
  const row = await models.notif_providers.findOne({ where: { tenant_id: tenantId, channel, status: 1 } });
  return row || null;
}

/** Legally binding, checked before every send. Utility survives a marketing opt-out. */
async function isOptedOut(tenantId, channel, contact, category) {
  if (!contact) return false;
  const rows = await models.notif_optouts.findAll({
    where: { tenant_id: tenantId, channel, contact, opted_in_at: null },
  });
  return rows.some((r) => r.category === "all" || r.category === category);
}

const dedupeHash = (parts) => crypto.createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 32);

/**
 * The support phone and email a message signs with: this company's own, never a
 * server-wide value (one SUPPORT_PHONE in the server env would sign every
 * company's messages with the same number).
 *
 * Other companies: Settings > Branding (tenant_settings) first, then the
 * company record (tenants). The website tenant keeps exactly what it signs with
 * today, its company record, so none of its live messages change.
 */
async function supportContact(tenantId, tenant) {
  const own = { phone: tenant?.support_phone || "", email: tenant?.support_email || "" };
  if (!tenantId || isWebsiteTenant(tenantId)) return own;
  let s = null;
  try {
    s = await models.tenant_settings.findOne({ where: { tenant_id: tenantId }, attributes: ["support_phone", "support_email"] });
  } catch { s = null; }
  return { phone: s?.support_phone || own.phone, email: s?.support_email || own.email };
}

/* ------------------------------------------------------------------ emit */
/**
 * Announce that something happened.
 *
 * @param ctx      an express req (tenant + actor come off it) or a tenant id
 * @param eventKey a key from the catalogue: an unknown one is a programming
 *                 error and is reported, not silently dropped
 * @param p.vars   the event's variables
 * @param p.entity { type, id }: what the message is ABOUT
 * @param p.hints  { driver_id, customer_id, vendor_id } for master lookups
 * @param p.direct { role: {name, phone, email} } when there is no master row yet
 * @returns a summary; NEVER throws into the caller
 */
async function emit(ctx, eventKey, p = {}) {
  const tenantId = tenantOf(ctx);
  try {
    const event = catalogue.get(eventKey);
    if (!event) return { ok: false, reason: "unknown_event", event: eventKey, rows: [] };
    if (!tenantId) return { ok: false, reason: "no_tenant", event: eventKey, rows: [] };

    // Demo rows (Control Center demo data) carry made-up people. Nothing about
    // them is ever sent, whatever the rules say. Cached per tenant, so this is
    // one small query a minute at most.
    if (p.entity && p.entity.id != null && !p.test
        && (await require("../demo-data").isDemoEntity(tenantId, p.entity.type, p.entity.id))) {
      return { ok: true, reason: "demo_entity", event: eventKey, rows: [] };
    }

    const rule = await effectiveRule(tenantId, event);
    if (!rule.enabled) return { ok: true, reason: "rule_disabled", event: eventKey, rows: [] };

    const tenant = await models.tenants.findByPk(tenantId);
    const support = await supportContact(tenantId, tenant);
    const vars = {
      tenant_name: tenant?.name || "Zenia",
      support_phone: support.phone,
      support_email: support.email,
      now_date: new Date().toISOString().slice(0, 10),
      now_time: new Date().toISOString().slice(11, 16),
      ...(p.vars || {}),
    };

    const templates = await models.notif_templates.findAll({
      where: { tenant_id: tenantId, event_key: eventKey, status: 1 },
    });

    const channels = (p.channels || rule.channels || []).filter((c) => CHANNELS.includes(c));
    const roles = p.roles || rule.roles || [];
    const now = new Date();
    const baseAt = p.scheduled_at
      ? new Date(p.scheduled_at)
      : new Date(now.getTime() + (rule.delay_minutes || 0) * 60_000);

    const planned = [];
    for (const role of roles) {
      const people = await recipients.resolve(tenantId, role, {
        hints: p.hints || {}, direct: p.direct || {}, module_key: event.module_key,
        primary: role === roles[0],          // QA-2026-11: role-less direct contact
      });

      if (!people.length) {
        // The honest failure. One row per channel so the log reads the same way
        // whether the vendor had no number or the message bounced.
        for (const channel of channels) {
          planned.push({
            channel, role, name: null, contact: null, ref: null,
            status: "skipped_no_contact",
            error: `No contact found for role "${role}"`,
          });
        }
        continue;
      }

      for (const person of people) {
        for (const channel of channels) {
          let contact = recipients.contactFor(channel, person);
          // Email with no address, but we have a phone: look the number up in the
          // masters + enquiry/booking history and reuse any email on file for it.
          // A person who once left an email on any trip still gets the mail.
          let via = null;
          if (!contact && channel === "email" && person.phone) {
            const found = await recipients.emailByPhone(tenantId, person.phone);
            if (found) { contact = found; via = "mobile"; }
          }
          if (!contact) {
            planned.push({
              channel, role, name: person.name, contact: null, ref: person.ref,
              status: "skipped_no_contact",
              error: `${person.name || role} has no ${channel === "email" ? "email address" : "phone number"}`,
            });
            continue;
          }
          // Placeholder / internal addresses (e.g. the seeded admin@pulpitcabs.local)
          // are not routable: a live send just bounces back to the From. Skip them
          // so ops copies never generate NDRs; set a real ops email to receive these.
          if (channel === "email" && /@[^@]*\.(local|internal|invalid|test|example)$/i.test(contact)) {
            planned.push({
              channel, role, name: person.name, contact, ref: person.ref,
              status: "skipped_no_contact",
              error: `${contact} is a placeholder address (not a real inbox): set a real ops email to receive these`,
            });
            continue;
          }
          const template = pickTemplate(templates, channel, role, p.locale || "en");
          const ref = via ? `${person.ref || role} (email via ${via})` : person.ref;
          planned.push({ channel, role, name: person.name, contact, ref, template });
        }
      }
    }

    const rows = [];
    for (const item of planned) {
      const row = await materialise({ tenantId, event, rule, item, vars, p, baseAt, now, actor: actorOf(ctx) });
      if (row) rows.push(row);
    }

    // Anything due now and live is attempted inline. Anything delayed, quiet-houred
    // or failed is left for the scheduler: one path for both, so a retry behaves
    // exactly like a first attempt.
    const sendable = rows.filter((r) => r.status === "queued");
    for (const r of sendable) await deliver(r).catch(() => undefined);

    // A one-time code must not stay readable in the outbox / delivery log. Once
    // delivery has been attempted, the stored copy is masked; a failed code is
    // simply requested again, never retried from the log.
    if (event.category === "authentication") {
      const secrets = ["otp", "code"].map((k) => vars && vars[k]).filter((v) => v != null && String(v).length >= 4).map(String);
      if (secrets.length) {
        for (const r of rows) {
          if (!r || typeof r.save !== "function") continue;
          let body = String(r.body || ""), subject = r.subject == null ? null : String(r.subject);
          for (const sec of secrets) { body = body.split(sec).join("••••"); if (subject) subject = subject.split(sec).join("••••"); }
          let v = {}; try { v = JSON.parse(r.variables || "{}"); } catch (_) { /* keep empty */ }
          for (const k of ["otp", "code"]) if (k in v) v[k] = "••••";
          r.body = body; r.subject = subject; r.variables = JSON.stringify(v);
          await r.save().catch(() => undefined);
        }
      }
    }

    // Carousels BOUND to this event fire alongside the normal messages, to the
    // customer phone the event published. Lazy-required to avoid the index↔carousel
    // cycle, and fire-and-forget + guarded: a carousel must never delay or fail
    // the notification, or the business action, that emitted this event.
    require("./carousel").dispatchForEvent(eventKey, { tenantId, vars }).catch(() => undefined);

    return {
      ok: true, event: eventKey, rows: rows.map((r) => r.id),
      counts: rows.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {}),
    };
  } catch (err) {
    // A notification must never take down the business action that caused it.
    console.error(`[notify] emit(${eventKey}) failed:`, err.message);
    return { ok: false, reason: "error", event: eventKey, error: err.message, rows: [] };
  }
}

// Manual gate. When it is on, customer / rider / driver / guest messages are
// HELD for an operator to review and release (Notification Center > Outbox,
// or the trip's Communications panel). Internal/ops recipients still auto-send.
//
// QA-2026-11: the gate used to be ON unless NOTIF_MANUAL_APPROVAL=0, invisibly,
// so a new company saw every customer message pile up as "held" and believed
// notifications were broken. Automatic is now the default; the gate is on only
// with NOTIF_MANUAL_APPROVAL=1 on the server or the company's own setting
// (settings.js). NOTIF_MANUAL_APPROVAL=0 still forces it off everywhere.
const HOLD_ROLES = new Set(["customer", "rider", "driver", "guest"]);
const manualApproval = async (tenantId) => (await settings.manualApproval(tenantId)).on;

/** One planned message → one outbox row, with every skip reason recorded. */
async function materialise({ tenantId, event, rule, item, vars, p, baseAt, now, actor }) {
  const common = {
    tenant_id: tenantId,
    event_key: event.key,
    channel: item.channel,
    recipient_role: item.role,
    recipient_name: item.name || null,
    recipient_contact: item.contact || null,
    recipient_ref: item.ref || null,
    entity_type: p.entity?.type || null,
    entity_id: p.entity?.id || null,
    variables: JSON.stringify(vars),
    is_test: !!p.test,
    flow_step: p.flow_step || 1,
    created_at: now, updated_at: now,
  };

  if (item.status === "skipped_no_contact") {
    return models.notif_outbox.create({ ...common, status: "skipped_no_contact", error: item.error });
  }

  const template = item.template;
  if (!template) {
    return models.notif_outbox.create({
      ...common, status: "skipped_no_template",
      error: `No ${item.channel} template for ${event.key}`,
    });
  }

  // Opt-out. Safety events (bypass_quiet_hours) still honour a marketing
  // opt-out but not a blanket one: an SOS to an emergency contact is the one
  // message a person cannot pre-emptively refuse.
  const category = template.category || event.category || "utility";
  if (await isOptedOut(tenantId, item.channel, item.contact, category)) {
    if (!(event.bypass_quiet_hours && event.severity === "critical")) {
      return models.notif_outbox.create({
        ...common, template_id: template.id, status: "skipped_optout",
        error: `${item.contact} has opted out of ${category} messages`,
      });
    }
  }

  const rendered = renderer.render(template.body, vars);
  const subject = template.subject ? renderer.render(template.subject, vars).text : null;

  // Dedupe: the same message, to the same person, about the same thing, inside
  // the window. Stops a threshold sweep that runs hourly from sending the same
  // "document expiring" WhatsApp twenty-four times a day.
  let dedupe_key = null;
  if (rule.dedupe_window_minutes > 0 && !p.test) {
    const bucket = Math.floor(Date.now() / (rule.dedupe_window_minutes * 60_000));
    // QA-2026-11: p.dedupe_ref separates two things about one entity (a
    // vehicle's insurance and its PUC expiring the same week)
    const parts = [tenantId, event.key, p.entity?.type || "", p.entity?.id || "", item.contact, item.channel, bucket];
    if (p.dedupe_ref) parts.push(String(p.dedupe_ref));
    dedupe_key = dedupeHash(parts);
    const existing = await models.notif_outbox.findOne({ where: { dedupe_key } });
    if (existing) {
      return models.notif_outbox.create({
        ...common, template_id: template.id, status: "skipped_dedupe",
        error: `Already sent within the last ${rule.dedupe_window_minutes} minutes (#${existing.id})`,
      });
    }
  }

  // Quiet hours. Held, not dropped: a 22:40 invoice reminder becomes an 08:00
  // one. Critical events go straight through.
  let scheduled_at = baseAt;
  let status = "queued";
  if (!event.bypass_quiet_hours && inQuietHours(rule.quiet_start_min, rule.quiet_end_min, baseAt)) {
    scheduled_at = nextIst(rule.quiet_end_min, baseAt);
    status = "scheduled";
  } else if (baseAt.getTime() > now.getTime() + 30_000) {
    status = "scheduled";
  }

  // Manual gate (initial phase): hold customer/rider/driver messages for an
  // operator to send by hand. Test sends and internal recipients are unaffected.
  // One-time codes are never held: a code waiting for an operator expires, and
  // the operator would see it (an office user could then sign or log in as the
  // renter). They go straight out and are redacted after delivery (emit()).
  // A fallback sibling is never held again: its original was either sent on
  // its own or released by an operator, so the content is already approved.
  if (!p.test && !p.fallback_of && HOLD_ROLES.has(item.role) && event.category !== "authentication" && (await manualApproval(tenantId))) {
    status = "held";
  }

  return models.notif_outbox.create({
    ...common,
    template_id: template.id,
    subject,
    body: rendered.text,
    status,
    scheduled_at,
    dedupe_key,
    error: rendered.missing.length ? `Rendered without: ${rendered.missing.join(", ")}` : null,
  });
}

/* --------------------------------------------------------------- delivery */
/**
 * Hand one outbox row to its driver.
 *
 * dry_run is the safety property of the whole system: the row renders, the row
 * is written, and nothing leaves the building. Going live is a deliberate,
 * per-channel act in the Notification Center.
 */
async function deliver(row) {
  if (!["queued", "scheduled", "failed"].includes(row.status)) return row;

  const provider = await providerFor(row.tenant_id, row.channel);
  if (!provider) {
    await row.update({ status: "failed", error: `No ${row.channel} provider configured`, failed_at: new Date(), next_attempt_at: null, updated_at: new Date() });
    await fallback(row).catch(() => undefined);
    return row;
  }

  const template = row.template_id ? await models.notif_templates.findByPk(row.template_id) : null;
  const vars = jparse(row.variables, {});

  if (provider.mode !== "live") {
    await row.update({
      status: "dry_run", provider: provider.driver,
      provider_message_id: null, sent_at: new Date(), updated_at: new Date(),
      error: "Provider is in dry-run: rendered and logged, not sent",
    });
    return row;
  }

  const driver = drivers.get(provider.driver);
  const cred = secretbox.credentialFor(provider);
  if (cred.source === "unreadable") {
    await row.update({
      status: "failed", provider: provider.driver, failed_at: new Date(), updated_at: new Date(),
      next_attempt_at: null,
      error: "Stored credential could not be decrypted: re-enter it in Notification Center › Providers",
    });
    await fallback(row).catch(() => undefined);
    return row;
  }
  // The server's key is not this tenant's to use, or not at this address.
  // Permanent: no retry, nothing contacted.
  if (cred.source === "blocked") {
    await row.update({
      status: "failed", provider: provider.driver, failed_at: new Date(), updated_at: new Date(),
      next_attempt_at: null, error: String(cred.reason || "Provider key not allowed").slice(0, 400),
    });
    await fallback(row).catch(() => undefined);
    return row;
  }

  // QA-2026-11: notif_providers.rate_per_minute was stored and never read. A
  // provider over its budget for the current minute gets the row back as
  // "scheduled" for when the window has room; runQueue picks it up then.
  const gate = rateGate(provider);
  if (!gate.ok) {
    const at = new Date(Date.now() + gate.waitMs);
    await row.update({
      status: "scheduled", scheduled_at: at, updated_at: new Date(),
      error: `Waiting for the ${provider.rate_per_minute}/minute ${row.channel} rate limit: goes out at ${at.toISOString().slice(11, 19)} UTC`,
    });
    return row;
  }

  // Customer-facing emails get the premium HTML design, rendered from the same
  // variables the plain-text body used. The plain text rides along as the
  // fallback part. Events with no premium mapping (ops copies, WhatsApp, SMS)
  // are untouched: html stays null and the driver sends plain text as before.
  // The design carries the website tenant's brand, so only that company gets it;
  // every other company sends its own plain body.
  const premiumEmail = row.channel === "email" ? premiumBridge.renderPremium(row.event_key, vars, row.tenant_id) : null;

  await row.update({ status: "sending", attempts: row.attempts + 1, updated_at: new Date() });
  try {
    const res = await driver.send({
      channel: row.channel,
      to: row.recipient_contact,
      subject: row.subject,
      body: row.body,
      html: premiumEmail ? premiumEmail.html : null,
      template,
      positional: template ? renderer.positional(template, vars) : [],
      vars,                       // QA-2026-11: button URLs, MSG91 named vars
      dedupeKey: row.dedupe_key || `outbox:${row.id}`,
      config: jparse(provider.config, {}),
      credential: cred.value,
      from: provider.from_identity,
    });
    await row.update({
      status: "sent", provider: provider.driver,
      provider_message_id: res.message_id || null,
      provider_status: res.status || null,
      sent_at: new Date(), error: null, next_attempt_at: null, updated_at: new Date(),
    });
  } catch (err) {
    const retryable = err.retryable !== false && row.attempts < MAX_ATTEMPTS;
    await row.update({
      status: "failed",
      provider: provider.driver,
      error: errorText(err).slice(0, 400),
      failed_at: new Date(),
      // QA-2026-11: attempts was already incremented above, so the first
      // failure (attempts 1) waits BACKOFF_MIN[0] = 1 minute, not 5.
      next_attempt_at: retryable ? new Date(Date.now() + BACKOFF_MIN[Math.min(Math.max(row.attempts - 1, 0), MAX_ATTEMPTS - 1)] * 60_000) : null,
      updated_at: new Date(),
    });
    if (!retryable) await fallback(row).catch(() => undefined);
  }
  return row;
}

/** QA-2026-11: the useful part of a network error ("fetch failed" hides ECONNREFUSED in err.cause). */
function errorText(err) {
  const msg = String((err && err.message) || err || "Send failed");
  const cause = err && err.cause && (err.cause.code || err.cause.message);
  return cause && !msg.includes(String(cause)) ? `${msg}: ${cause}` : msg;
}

/* ------------------------------------------------------------ rate limiting */
// One sliding 60-second window per provider row, in this process. The drain
// runs in one process per server, which is where volume comes from; an inline
// send from a click counts against the same window.
const rateWindows = new Map();   // provider.id -> [timestamps]
function rateGate(provider, now = Date.now()) {
  const limit = Number(provider && provider.rate_per_minute);
  if (!provider || !limit || limit <= 0) return { ok: true };
  const list = (rateWindows.get(provider.id) || []).filter((t) => now - t < 60_000);
  if (list.length >= limit) {
    rateWindows.set(provider.id, list);
    return { ok: false, waitMs: Math.max(1_000, 60_000 - (now - list[0]) + 250) };
  }
  list.push(now);
  rateWindows.set(provider.id, list);
  return { ok: true };
}

/* --------------------------------------------------------- channel fallback */
/**
 * QA-2026-11: when a message fails for good (not retryable, or out of
 * attempts) and the rule names a fallback_channel, the same message goes out
 * once on that channel as a sibling row. The sibling carries
 * "(fallback of #id)" in recipient_ref, so it never falls back again and a
 * second failure of the original never creates a second sibling.
 */
const PHONE_CHANNELS = new Set(["whatsapp", "sms"]);
async function fallback(row) {
  if (!row || row.is_test) return null;
  if (String(row.recipient_ref || "").includes("(fallback of #")) return null;
  const channel = await settings.fallbackChannel(row.tenant_id, row.event_key);
  if (!channel || channel === row.channel || !CHANNELS.includes(channel)) return null;
  const marker = `(fallback of #${row.id})`;
  const existing = await models.notif_outbox.findOne({
    where: { tenant_id: row.tenant_id, event_key: row.event_key, channel, recipient_ref: { [Op.like]: `%${marker}%` } },
  });
  if (existing) return existing;

  const event = catalogue.get(row.event_key);
  if (!event) return null;
  const rule = await effectiveRule(row.tenant_id, event);
  const vars = jparse(row.variables, {});
  let contact = null;
  if (PHONE_CHANNELS.has(channel)) {
    contact = PHONE_CHANNELS.has(row.channel) ? row.recipient_contact : null;
  } else if (channel === "email") {
    contact = PHONE_CHANNELS.has(row.channel) ? await recipients.emailByPhone(row.tenant_id, row.recipient_contact) : null;
  } else if (channel === "inapp") {
    contact = row.recipient_contact;
  }
  const ref = `${String(row.recipient_ref || row.recipient_role).slice(0, 40)} ${marker}`.slice(0, 64);
  const templates = await models.notif_templates.findAll({ where: { tenant_id: row.tenant_id, event_key: row.event_key, status: 1 } });
  const item = contact
    ? { channel, role: row.recipient_role, name: row.recipient_name, contact, ref, template: pickTemplate(templates, channel, row.recipient_role) }
    : { channel, role: row.recipient_role, name: row.recipient_name, contact: null, ref, status: "skipped_no_contact",
        error: `Fallback to ${channel}: no ${channel === "email" ? "email address" : "phone number"} for ${row.recipient_name || row.recipient_role}` };
  const now = new Date();
  const sibling = await materialise({
    tenantId: row.tenant_id, event, rule, item, vars,
    p: { entity: row.entity_type ? { type: row.entity_type, id: row.entity_id } : null, flow_step: row.flow_step, fallback_of: row.id },
    baseAt: now, now, actor: null,
  });
  if (!sibling) return null;
  await row.update({ error: `${String(row.error || "Failed").slice(0, 340)}; fell back to ${channel} as #${sibling.id}`, updated_at: new Date() }).catch(() => undefined);
  if (sibling.status === "queued") await deliver(sibling).catch(() => undefined);
  return sibling;
}

/* ----------------------------------------------------------------- release */
/**
 * QA-2026-11: release a HELD message (the manual gate). It goes out now, or at
 * its scheduled time when that is still ahead (quiet hours are honoured).
 */
async function release(row) {
  if (!row || row.status !== "held") return row;
  const due = row.scheduled_at && new Date(row.scheduled_at).getTime() > Date.now() + 30_000;
  await row.update({ status: due ? "scheduled" : "queued", updated_at: new Date() });
  if (!due) await deliver(row);
  return row;
}

/**
 * Everything due: scheduled rows whose time has come, and failed rows whose
 * backoff has elapsed. Called by the scheduler; safe to call from anywhere.
 */
async function runQueue({ limit = 200 } = {}) {
  const now = new Date();
  const due = await models.notif_outbox.findAll({
    where: {
      [Op.or]: [
        { status: "scheduled", scheduled_at: { [Op.lte]: now } },
        { status: "queued" },
        { status: "failed", next_attempt_at: { [Op.ne]: null, [Op.lte]: now } },
      ],
    },
    order: [["id", "ASC"]],
    limit,
  });
  let sent = 0, failed = 0, deferred = 0;
  for (const row of due) {
    await deliver(row).catch(() => undefined);
    await row.reload();
    if (row.status === "sent" || row.status === "dry_run") sent++;
    else if (row.status === "failed") failed++;
    else if (row.status === "scheduled") deferred++;     // QA-2026-11: rate limited
  }
  return { considered: due.length, sent, failed, deferred };
}

/**
 * Pull delivery receipts for messages the provider has taken but not confirmed.
 *
 * ZeniaChat exposes status by wamid; it does not currently push a
 * `message.status` webhook (only `message.received`), so this polls. The webhook
 * receiver in routes/notify.js accepts a push the moment one exists: whichever
 * arrives first wins, and both write the same columns.
 */
async function pollReceipts({ limit = 100 } = {}) {
  const rows = await models.notif_outbox.findAll({
    where: {
      status: "sent",
      provider_message_id: { [Op.ne]: null },
      sent_at: { [Op.gte]: new Date(Date.now() - 48 * 3600_000) },   // give up after two days
    },
    order: [["sent_at", "ASC"]],
    limit,
  });
  let updated = 0;
  for (const row of rows) {
    const provider = await providerFor(row.tenant_id, row.channel);
    if (!provider || provider.mode !== "live") continue;
    const driver = drivers.get(provider.driver);
    if (!driver.status) continue;
    try {
      const cred = secretbox.credentialFor(provider);
      const res = await driver.status({
        messageId: row.provider_message_id, config: jparse(provider.config, {}), credential: cred.value,
      });
      if (!res || !res.status || res.status === row.status) continue;
      const patch = { status: res.status, provider_status: res.provider_status || null, updated_at: new Date() };
      if (res.status === "delivered") patch.delivered_at = new Date();
      if (res.status === "read") { patch.read_at = new Date(); if (!row.delivered_at) patch.delivered_at = new Date(); }
      if (res.status === "failed") { patch.failed_at = new Date(); patch.error = "Provider reported the message as failed"; }
      await row.update(patch);
      updated++;
    } catch { /* a receipt we could not fetch is not a delivery failure */ }
  }
  return { checked: rows.length, updated };
}

/** Record a delivery receipt pushed by a provider webhook. */
async function applyReceipt({ messageId, status, providerStatus, error }) {
  if (!messageId) return null;
  const row = await models.notif_outbox.findOne({ where: { provider_message_id: messageId } });
  if (!row) return null;
  const patch = { provider_status: providerStatus || status || null, updated_at: new Date() };
  if (status === "delivered") { patch.status = "delivered"; patch.delivered_at = new Date(); }
  else if (status === "read") { patch.status = "read"; patch.read_at = new Date(); if (!row.delivered_at) patch.delivered_at = new Date(); }
  else if (status === "failed") { patch.status = "failed"; patch.failed_at = new Date(); patch.error = error || "Provider reported the message as failed"; }
  else if (status === "sent" && row.status === "queued") { patch.status = "sent"; patch.sent_at = new Date(); }
  await row.update(patch);
  return row;
}

/** Record a STOP. Never message someone in the instant they asked us not to. */
async function optOut({ tenantId, channel, contact, category = "all", source = "inbound_stop", note = null }) {
  const norm = channel === "email" ? recipients.normEmail(contact) : recipients.normPhone(contact);
  if (!norm) return null;
  const existing = await models.notif_optouts.findOne({
    where: { tenant_id: tenantId, channel, contact: norm, category, opted_in_at: null },
  });
  if (existing) return existing;
  // Cancel anything already queued for them: an opt-out that lets the already
  // scheduled reminder through is not an opt-out.
  await models.notif_outbox.update(
    { status: "skipped_optout", error: "Recipient opted out before this was sent", updated_at: new Date() },
    { where: { tenant_id: tenantId, channel, recipient_contact: norm, status: { [Op.in]: ["queued", "scheduled", "failed"] } } }
  );
  return models.notif_optouts.create({
    tenant_id: tenantId, channel, contact: norm, category, source, note, opted_out_at: new Date(),
  });
}

module.exports = {
  emit, deliver, runQueue, pollReceipts, applyReceipt, optOut, release, fallback, rateGate, errorText,
  manualApproval, settings, HOLD_ROLES,
  effectiveRule, pickTemplate, providerFor, isOptedOut, supportContact,
  istMinutes, inQuietHours, nextIst,
  CHANNELS, BACKOFF_MIN, MAX_ATTEMPTS,
  catalogue, recipients, renderer, drivers, secretbox,
};
