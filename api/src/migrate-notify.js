"use strict";
/**
 * Notification engine migration + seed. Idempotent: safe to run on every deploy.
 *
 *   1. tenants gains support_phone / support_email (what templates sign off with)
 *   2. the six notif_* tables are created
 *   3. the event catalogue is upserted (platform-wide)
 *   4. every tenant gets default rules, default templates and dry-run providers
 *   5. trip_notifications is folded into notif_outbox
 *
 * Step 3 VALIDATES the default templates against the catalogue and refuses to
 * run if one references a variable its event does not publish. That check exists
 * so the template file cannot drift away from the event contract quietly: the
 * same rule the UI enforces on save, enforced on the way in.
 */
require("./env");
const { sequelize, models } = require("./db");
const catalogue = require("./services/notify/catalogue");
const defaults = require("./services/notify/templates-default");
const renderer = require("./services/notify/render");

const q = sequelize.getQueryInterface();

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}

/* ----------------------------------------------------------------- rules */
// Rule defaults (quiet hours, sweep dedupe) and the per-tenant seeding of
// templates, rules and providers live in services/tenant-onboard.js, so a
// tenant created from the console gets exactly what this migration gives the
// existing ones.
const { seedNotifyDefaults, RULE_DEFAULTS, SWEEP_EVENTS } = require("./services/tenant-onboard");

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-notify] starting");

  // 1 ─ tenant support identity
  await addColumnIfMissing("tenants", "support_phone", { type: sequelize.Sequelize.STRING(32), allowNull: true });
  await addColumnIfMissing("tenants", "support_email", { type: sequelize.Sequelize.STRING(160), allowNull: true });
  // Internal roles (ops, accounts, compliance) resolve to admin_users. Without a
  // number every WhatsApp to an internal role is skipped_no_contact: correct,
  // but permanently correct, which is not the same as useful.
  await addColumnIfMissing("admin_users", "phone", { type: sequelize.Sequelize.STRING(32), allowNull: true });

  // 2 ─ tables
  await models.notif_events.sync();
  await models.notif_templates.sync();
  await models.notif_rules.sync();
  await models.notif_providers.sync();
  await models.notif_outbox.sync();
  await models.notif_optouts.sync();
  // recipient_roles was added to notif_templates after the first cut
  await addColumnIfMissing("notif_templates", "recipient_roles", { type: sequelize.Sequelize.TEXT, allowNull: true });
  console.log("  ✓ notif_* tables");

  // 3 ─ catalogue (platform-wide) + the contract check on the default templates
  const bad = [];
  for (const t of defaults.all()) {
    if (!catalogue.has(t.event_key)) { bad.push(`${t.event_key} is not in the catalogue`); continue; }
    const v = renderer.validate(t.event_key, t);
    if (!v.ok) bad.push(`${t.event_key} (${t.channel}) uses unknown variable(s): ${v.unknown.join(", ")}`);
  }
  if (bad.length) {
    console.error("[migrate-notify] default templates do not match the event catalogue:");
    for (const b of bad) console.error("   ✗ " + b);
    process.exit(1);
  }

  let added = 0, updated = 0;
  for (const e of catalogue.EVENTS) {
    const row = await models.notif_events.findOne({ where: { key: e.key } });
    const payload = {
      key: e.key, module_key: e.module_key, workspace: e.workspace, label: e.label,
      description: e.description, trigger_kind: e.trigger_kind,
      recipient_roles: JSON.stringify(e.recipient_roles),
      default_channels: JSON.stringify(e.default_channels),
      variables: JSON.stringify(e.variables),
      category: e.category, priority: e.priority, severity: e.severity,
      bypass_quiet_hours: e.bypass_quiet_hours, producer_live: e.producer_live,
      updated_at: new Date(),
    };
    if (row) { await row.update(payload); updated++; }
    else { await models.notif_events.create({ ...payload, created_at: new Date() }); added++; }
  }
  console.log(`  ✓ catalogue: ${added} added, ${updated} refreshed (${catalogue.EVENTS.length} events)`);

  // 4 ─ per-tenant defaults
  const tenants = await models.tenants.findAll();
  for (const tenant of tenants) {
    let t = 0, r = 0, p = 0;

    // Correct rules seeded before an event was reclassified as time-critical.
    // Without this a tenant that migrated early would keep holding driver
    // allotments until 08:00: the exact bug this classification fixes.
    const critical = catalogue.EVENTS.filter((e) => e.bypass_quiet_hours).map((e) => e.key);
    const [relaxed] = await models.notif_rules.update(
      { quiet_start_min: null, quiet_end_min: null, updated_at: new Date() },
      { where: { tenant_id: tenant.id, event_key: critical, quiet_start_min: { [require("sequelize").Op.ne]: null } } }
    );
    if (relaxed) console.log(`  ↻ tenant ${tenant.id}: cleared quiet hours on ${relaxed} time-critical rule(s)`);

    // rider.invoice_email was first catalogued priority 2, so early tenants got
    // its rule seeded DISABLED: and the portal's "Email me this" button
    // silently did nothing. Re-enable it, but only where no operator has ever
    // touched the rule (an untouched seeded row still has created_at =
    // updated_at); a deliberate later disable is left alone.
    const invRule = await models.notif_rules.findOne({ where: { tenant_id: tenant.id, event_key: "rider.invoice_email", enabled: false } });
    if (invRule && String(invRule.created_at?.getTime?.()) === String(invRule.updated_at?.getTime?.())) {
      await invRule.update({ enabled: true, updated_at: new Date() });
      console.log(`  ↻ tenant ${tenant.id}: enabled rider.invoice_email (was seeded off by the pri-2 mistake)`);
    }

    // Same reasoning for the dedupe window: a sweep event with a 0-minute window
    // re-sends every time the sweep runs, which is every six hours.
    const [deduped] = await models.notif_rules.update(
      { dedupe_window_minutes: RULE_DEFAULTS.sweeps, updated_at: new Date() },
      { where: { tenant_id: tenant.id, event_key: [...SWEEP_EVENTS], dedupe_window_minutes: 0 } }
    );
    if (deduped) console.log(`  ↻ tenant ${tenant.id}: set a dedupe window on ${deduped} sweep rule(s)`);

    const seeded = await seedNotifyDefaults(tenant.id);
    t = seeded.templates; r = seeded.rules; p = seeded.providers;
    console.log(`  ✓ tenant ${tenant.id} ${tenant.name}: +${t} templates, +${r} rules, +${p} providers`);
  }

  // 5 ─ fold trip_notifications into the ledger
  const legacy = await models.trip_notifications.findAll();
  let moved = 0;
  const EVENT_FOR = { dispatch: "corp.trip_assigned", trip_closed: "corp.trip_closed", otp: "corp.duty_slip_issued" };
  for (const n of legacy) {
    const already = await models.notif_outbox.findOne({
      where: { tenant_id: n.tenant_id, entity_type: "corporate_trip", entity_id: n.trip_id, channel: n.channel, recipient_contact: n.recipient_contact, event_key: EVENT_FOR[n.event] || "corp.trip_assigned" },
    });
    if (already) continue;
    await models.notif_outbox.create({
      tenant_id: n.tenant_id,
      event_key: EVENT_FOR[n.event] || "corp.trip_assigned",
      channel: n.channel, recipient_role: n.recipient_role,
      recipient_name: n.recipient_name, recipient_contact: n.recipient_contact,
      entity_type: "corporate_trip", entity_id: n.trip_id,
      subject: n.subject, body: n.body_preview,
      // These predate the engine: they were written straight to a log by the
      // route handler, so they are marked as what they are rather than
      // back-dated into a provider they never went through.
      status: n.status === "failed" ? "failed" : "dry_run",
      provider: "legacy", error: "Imported from trip_notifications (pre-engine)",
      sent_at: n.created_at, created_at: n.created_at, updated_at: new Date(),
    });
    moved++;
  }
  if (legacy.length) console.log(`  ✓ trip_notifications → notif_outbox: ${moved} imported (${legacy.length} seen)`);

  const s = catalogue.stats();
  console.log(`[migrate-notify] done: ${s.events} events across ${s.modules} modules, ${s.priority1} priority-1, ${s.live_producers} with live producers`);
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-notify] failed:", e.message); process.exit(1); });
