"use strict";
/**
 * QA-2026-11 notification repairs. DRY RUN by default; writes only with --apply.
 * Idempotent: a second --apply finds nothing left to do.
 *
 *   node src/repair/qa-2026-11-notify.js            # report what would change
 *   node src/repair/qa-2026-11-notify.js --apply    # change it
 *
 * What it does:
 *   1. notif_outbox rows whose tenant no longer exists (tenant deleted by a test
 *      or a cancelled trial): DELETED. Other notif_* tables with orphan rows are
 *      REPORTED; add --purge-orphans to delete those too (notif_optouts are
 *      never deleted: consent history is kept).
 *   2. Providers of non-platform tenants that name a server env credential
 *      (ZENIACHAT_API_KEY / SMTP_PASSWORD) they may never use: secret_env set
 *      to NULL, so the screen stops implying a key is set. A pasted (sealed)
 *      key is untouched.
 *   3. In-app providers still on the mock driver: switched to the in-app inbox
 *      driver (same behaviour, honest label; GET /notify/inbox reads them).
 *   4. rental.gps_alert rules never edited by an operator (created_at =
 *      updated_at) with no dedupe window: set to 60 minutes.
 *   5. notif_settings table and notif_rules.fallback_channel column created
 *      when missing; catalogue rows refreshed and missing default templates /
 *      rules seeded for every tenant (only missing rows; edits never touched).
 *   7. Default templates this fix seeded under names it later replaced (the
 *      corporate reassign / decline and rental cancel events were aligned with
 *      their producers)
 *      are disabled when no operator ever edited them (version 1, no
 *      updated_by): status 0, the same as Delete in the editor.
 *   6. Held messages are reported per tenant. Automatic sending is now the
 *      default; --preserve-manual-gate turns the per-tenant manual approval ON
 *      for every tenant that held a message in the last 30 days and has no
 *      setting yet, so a company that relied on the old default keeps it.
 *
 * Never connect this to production without reading the dry run first.
 */
require("../env");
const { Op } = require("sequelize");
const { sequelize, models } = require("../db");

const APPLY = process.argv.includes("--apply");
const PURGE = process.argv.includes("--purge-orphans");
const PRESERVE = process.argv.includes("--preserve-manual-gate");
const say = (...a) => console.log(...a);

async function orphanCount(table) {
  const [rows] = await sequelize.query(
    `SELECT COUNT(*) AS n FROM ${table} x LEFT JOIN tenants t ON t.id = x.tenant_id WHERE t.id IS NULL`
  ).catch(() => [[{ n: null }]]);
  return rows[0] ? Number(rows[0].n) : 0;
}
async function orphanTenants(table) {
  const [rows] = await sequelize.query(
    `SELECT x.tenant_id, COUNT(*) AS n FROM ${table} x LEFT JOIN tenants t ON t.id = x.tenant_id WHERE t.id IS NULL GROUP BY x.tenant_id ORDER BY n DESC LIMIT 10`
  ).catch(() => [[]]);
  return rows.map((r) => `${r.tenant_id}:${r.n}`).join(", ");
}
async function deleteOrphans(table) {
  const [res] = await sequelize.query(
    `DELETE x FROM ${table} x LEFT JOIN tenants t ON t.id = x.tenant_id WHERE t.id IS NULL`
  );
  return res && res.affectedRows != null ? res.affectedRows : 0;
}

async function run() {
  await sequelize.authenticate();
  say(`[qa-2026-11-notify] ${APPLY ? "APPLY" : "DRY RUN"}${PURGE ? " +purge-orphans" : ""}${PRESERVE ? " +preserve-manual-gate" : ""}`);

  // 5a: schema first, so later steps can read the new column/table
  const nsettings = require("../services/notify/settings");
  if (APPLY) await nsettings.ensureSchema();
  const [tbl] = await sequelize.query("SHOW TABLES LIKE 'notif_settings'");
  const desc = await sequelize.getQueryInterface().describeTable("notif_rules").catch(() => ({}));
  say(`5. schema: notif_settings ${tbl.length ? "present" : "missing (created on --apply or API boot)"}, notif_rules.fallback_channel ${desc.fallback_channel ? "present" : "missing (created on --apply or API boot)"}`);

  // 1: orphans
  const outboxOrphans = await orphanCount("notif_outbox");
  say(`1. notif_outbox rows of deleted tenants: ${outboxOrphans}${outboxOrphans ? ` (tenant:rows ${await orphanTenants("notif_outbox")})` : ""}`);
  if (APPLY && outboxOrphans) say(`   deleted ${await deleteOrphans("notif_outbox")}`);
  for (const t of ["notif_templates", "notif_rules", "notif_providers", "notif_carousels", "notif_optouts", ...(tbl.length ? ["notif_settings"] : [])]) {
    const n = await orphanCount(t);
    if (!n) { say(`   ${t}: 0 orphan rows`); continue; }
    const deletable = t !== "notif_optouts";
    say(`   ${t}: ${n} orphan rows (tenant:rows ${await orphanTenants(t)})${deletable ? (PURGE ? "" : ": reported only, pass --purge-orphans to delete") : ": kept (consent history)"}`);
    if (APPLY && PURGE && deletable) say(`   deleted ${await deleteOrphans(t)}`);
  }

  // 2: env credentials on non-platform tenants
  const secretbox = require("../services/notify/secretbox");
  const withEnv = await models.notif_providers.findAll({ where: { secret_env: { [Op.ne]: null } } });
  const blocked = withEnv.filter((p) => !secretbox.isPlatformEnvTenant(p.tenant_id));
  say(`2. providers of non-platform tenants naming a server credential: ${blocked.length}${blocked.length ? ` (${blocked.map((p) => `#${p.id} t${p.tenant_id} ${p.channel}=${p.secret_env}`).join(", ")})` : ""}`);
  if (APPLY) for (const p of blocked) await p.update({ secret_env: null, updated_by: "repair qa-2026-11-notify", updated_at: new Date() });

  // 3: in-app providers on the mock
  const inappMock = await models.notif_providers.findAll({ where: { channel: "inapp", driver: "mock" } });
  say(`3. in-app providers on the mock driver: ${inappMock.length}${inappMock.length ? ` (${inappMock.map((p) => `#${p.id} t${p.tenant_id}`).join(", ")})` : ""}`);
  if (APPLY) for (const p of inappMock) await p.update({ driver: "inapp", updated_by: "repair qa-2026-11-notify", updated_at: new Date() });

  // 4: gps alert dedupe on untouched rules
  const gps = await models.notif_rules.findAll({ where: { event_key: "rental.gps_alert", dedupe_window_minutes: 0 } });
  const untouched = gps.filter((r) => String(r.created_at?.getTime?.()) === String(r.updated_at?.getTime?.()) && !r.updated_by);
  say(`4. rental.gps_alert rules with no dedupe window: ${gps.length}, never edited: ${untouched.length}`);
  if (APPLY) for (const r of untouched) await r.update({ dedupe_window_minutes: 60, updated_at: new Date() });

  // 5b: catalogue + defaults
  if (APPLY) {
    const r = await require("../services/notify/scheduler").syncCatalogueAndDefaults();
    say(`5. catalogue: +${r.events_added} events, ${r.events_updated} refreshed; defaults: +${r.templates} templates, +${r.rules} rules across ${r.tenants} tenants`);
  } else {
    const catalogue = require("../services/notify/catalogue");
    const defaults = require("../services/notify/templates-default");
    const tenants = await models.tenants.findAll({ attributes: ["id"] });
    const events = new Set((await models.notif_events.findAll({ attributes: ["key"], raw: true })).map((e) => e.key));
    const missingEvents = catalogue.EVENTS.filter((e) => !events.has(e.key)).length;
    let tMiss = 0, rMiss = 0;
    for (const t of tenants) {
      const haveT = new Set((await models.notif_templates.findAll({ where: { tenant_id: t.id }, attributes: ["event_key", "channel", "name"], raw: true })).map((x) => `${x.event_key}|${x.channel}|${x.name}`));
      tMiss += defaults.all().filter((d) => !haveT.has(`${d.event_key}|${d.channel}|${d.name}`)).length;
      const haveR = new Set((await models.notif_rules.findAll({ where: { tenant_id: t.id }, attributes: ["event_key"], raw: true })).map((x) => x.event_key));
      rMiss += catalogue.EVENTS.filter((e) => !haveR.has(e.key)).length;
    }
    say(`5. catalogue rows missing: ${missingEvents}; default templates missing: ${tMiss}; rules missing: ${rMiss} (across ${tenants.length} tenants)`);
  }

  // 6: held messages and the manual gate
  const [held] = await sequelize.query(
    "SELECT o.tenant_id, COUNT(*) AS n, MAX(o.created_at) AS latest FROM notif_outbox o JOIN tenants t ON t.id = o.tenant_id WHERE o.status = 'held' GROUP BY o.tenant_id"
  );
  say(`6. held messages: ${held.length ? held.map((h) => `tenant ${h.tenant_id}: ${h.n} (latest ${new Date(h.latest).toISOString().slice(0, 10)})`).join("; ") : "none"}`);
  say(`   server NOTIF_MANUAL_APPROVAL: ${process.env.NOTIF_MANUAL_APPROVAL == null ? "unset (automatic by default now)" : process.env.NOTIF_MANUAL_APPROVAL}`);
  if (PRESERVE) {
    const since = Date.now() - 30 * 86400_000;
    for (const h of held.filter((x) => new Date(x.latest).getTime() >= since)) {
      const cur = await nsettings.tenantSettings(h.tenant_id);
      if (cur.manual_approval != null) { say(`   tenant ${h.tenant_id}: already set (${cur.manual_approval}), left alone`); continue; }
      say(`   tenant ${h.tenant_id}: manual approval ON${APPLY ? "" : " (would set)"}`);
      if (APPLY) await nsettings.setTenantSettings(h.tenant_id, { manual_approval: true }, "repair qa-2026-11-notify");
    }
  } else if (held.length) {
    say("   (pass --preserve-manual-gate to keep holding for these tenants; otherwise release them from Notification Center > Outbox)");
  }

  // 7: superseded never-edited defaults
  const defaults = require("../services/notify/templates-default");
  const current = new Set(defaults.all().map((d) => `${d.event_key}|${d.channel}|${d.name}`));
  const RETIRE_KEYS = ["corp.trip_reassigned", "corp.trip_declined", "rental.booking_cancelled"];
  const stale = (await models.notif_templates.findAll({ where: { event_key: RETIRE_KEYS, status: 1, version: 1, updated_by: null } }))
    .filter((t) => !current.has(`${t.event_key}|${t.channel}|${t.name}`));
  say(`7. superseded default templates never edited: ${stale.length}${stale.length ? ` (${[...new Set(stale.map((t) => `${t.event_key} "${t.name}"`))].join(", ")})` : ""}`);
  if (APPLY) for (const t of stale) await t.update({ status: 0, updated_by: "repair qa-2026-11-notify", updated_at: new Date() });
  // same name kept, but the seeded body uses a variable the event no longer publishes: refresh it
  const renderer = require("../services/notify/render");
  const byKey = new Map(defaults.all().map((d) => [`${d.event_key}|${d.channel}|${d.name}`, d]));
  const outdated = (await models.notif_templates.findAll({ where: { event_key: RETIRE_KEYS, status: 1, version: 1, updated_by: null } }))
    .filter((t) => byKey.has(`${t.event_key}|${t.channel}|${t.name}`) && !renderer.validate(t.event_key, t).ok);
  say(`   seeded bodies using retired variables: ${outdated.length}`);
  if (APPLY) for (const t of outdated) {
    const d = byKey.get(`${t.event_key}|${t.channel}|${t.name}`);
    await t.update({ body: d.body, subject: d.subject || null, variable_map: JSON.stringify(renderer.extractVars(d.body)), updated_at: new Date() });
  }

  say(APPLY ? "[qa-2026-11-notify] done" : "[qa-2026-11-notify] dry run: nothing written. Re-run with --apply.");
  await sequelize.close();
}

run().catch((e) => { console.error("[qa-2026-11-notify] failed:", e.message); process.exit(1); });
