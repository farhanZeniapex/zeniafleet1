"use strict";
/**
 * Control Center review 1, lane N (notify and public). Real local DB, throwaway
 * tenants 999960 to 999969 only, everything they own removed in finally.
 *
 *   C1   server (env) credentials: exact per-driver names, platform tenants
 *        only, platform endpoints only; routes and real sends never leak them;
 *        new tenants seeded with secret_env null; tenant 1 resolves as before
 *   H1   keyed widget enquiries are source "widget" and never abandoned quotes
 *   M4   demo phones in the reserved block, refused by the normaliser, and
 *        emit skips demo entities
 *   M5   widget API base from PUBLIC_API_URL only, never from Host
 *   L3   one keyOf(req) for CORS and intake
 *   L9   demo removal refuses while non-demo rows point at demo rows
 *   L10  no em or en dashes in secretbox.js
 *
 *   node src/test-control-center-notify.js
 */
process.env.DOC_STORAGE = "local";
require("./env");
const fs = require("fs");
const path = require("path");
const http = require("http");
const net = require("net");
const express = require("express");
const { Op } = require("sequelize");
const { sequelize, models } = require("./db");
const secretbox = require("./services/notify/secretbox");
const recipients = require("./services/notify/recipients");
const notify = require("./services/notify");
const scheduler = require("./services/notify/scheduler");
const demoData = require("./services/demo-data");
const { seedNotifyDefaults } = require("./services/tenant-onboard");
const widget = require("./routes/widget");

const TIDS = [999960, 999961, 999962, 999963, 999964, 999965, 999966];
const [T_OTHER, T_PLAT, T_SEED, T_SEED_PLAT, T_SEED_OLD, T_WEB, T_DEMO] = TIDS;
const ORIGIN = "https://lane-n.test";
const PLATFORM_KEY = "zk_platform_test_key_lane_n";
const OWN_KEY = "zk_own_key_999960";

// env this test changes, restored in finally
const ENV_KEYS = ["ZENIACHAT_API_KEY", "SMTP_PASSWORD", "TWOFACTOR_API_KEY", "ZENIACHAT_WEBHOOK_SECRET",
  "SMTP_HOST", "ZENIACHAT_URL", "PLATFORM_ENV_CRED_TENANTS", "PUBLIC_API_URL", "NODE_ENV", "NOTIF_MANUAL_APPROVAL"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const setEnv = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); passed++; };

/** Remove everything the throwaway tenants own, across every tenant-scoped model. */
async function wipe() {
  for (const [name, m] of Object.entries(models)) {
    if (name === "tenants" || !m.rawAttributes || !m.rawAttributes.tenant_id) continue;
    await m.destroy({ where: { tenant_id: TIDS }, force: true }).catch(() => {});
  }
  await models.tenants.destroy({ where: { id: TIDS } }).catch(() => {});
}

/** The pre-fix credentialFor, kept here only to prove tenant 1 resolves the same. */
function oldCredentialFor(p) {
  if (p.secret_enc) return secretbox.open(p.secret_enc) ? "stored" : "unreadable";
  if (p.secret_env) {
    const okName = /^(NOTIFY_|ZENIACHAT_|TWOFACTOR_|SMTP_|INTERAKT_|WATI_)[A-Z0-9_]+$/.test(p.secret_env)
      && !/^(JWT_SECRET|NOTIFY_SECRET_KEY|DB_|RAZORPAY|AWS)/.test(p.secret_env);
    if (!okName) return "blocked";
    return process.env[p.secret_env] ? `env:${p.secret_env}` : "missing";
  }
  return "missing";
}

async function main() {
  await sequelize.authenticate();
  await wipe();   // a previous failed run of THIS test may have left rows in its own range

  // ── capture servers: anything a provider sends lands here, on this machine ──
  const captured = [];
  const capture = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      captured.push({ method: req.method, url: req.url, key: req.headers["x-api-key"] || null, body });
      res.setHeader("content-type", "application/json");
      if (req.url.startsWith("/api/v1/templates")) return res.end("[]");
      return res.end(JSON.stringify({ id: "wamid.LANE_N_TEST" }));
    });
  }).listen(0, "127.0.0.1");
  let smtpConnections = 0;
  const smtpTrap = net.createServer((s) => { smtpConnections++; s.destroy(); }).listen(0, "127.0.0.1");
  await new Promise((r) => setTimeout(r, 50));
  const CAPTURE = `http://127.0.0.1:${capture.address().port}`;
  const SMTP_TRAP_PORT = smtpTrap.address().port;

  // ── app under test: public doors + notify routes behind a tenant stub ────────
  const app = express();
  app.use(["/intake/v1", "/widget/v1"], widget.helpers.siteKeyCors);
  app.use(express.json());
  app.use("/intake/v1", require("./routes/intake"));
  app.use("/widget/v1", widget);
  const stub = (req, _res, next) => {
    const tid = Number(req.headers["x-test-tenant"]);
    req.tenantId = tid;
    req.admin = { id: 0, email: "owner@lane-n.test", name: "Lane N", role: "org_owner", tid };
    next();
  };
  app.use("/t/notify", stub, require("./routes/notify"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => setTimeout(r, 50));
  const PORT = server.address().port;
  const root = `http://127.0.0.1:${PORT}`;

  const raw = async (m, p, b, headers = {}) => {
    const r = await fetch(root + p, { method: m, headers: { "Content-Type": "application/json", ...headers }, body: b ? JSON.stringify(b) : undefined });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = { text }; }
    return { status: r.status, json, text, headers: r.headers };
  };
  const T = (tid, m, p, b) => raw(m, `/t/notify${p}`, b, { "x-test-tenant": String(tid) });
  /** GET with an explicit Host header (fetch will not forge one). */
  const getWithHost = (p, host) => new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PORT, path: p, method: "GET", headers: { Host: host } }, (res) => {
      let body = ""; res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"] || "", body }));
    });
    req.on("error", reject); req.end();
  });

  try {
    for (const tid of TIDS) {
      const ws = tid === T_WEB ? ["fleet_ops"] : ["fleet_ops", "corporate", "vehicle_rental"];
      await models.tenants.create({ id: tid, name: `Lane N ${tid}`, slug: `lane-n-${tid}`, workspaces: ws, status: 1 });
    }
    setEnv("ZENIACHAT_API_KEY", PLATFORM_KEY);
    setEnv("SMTP_PASSWORD", "smtp_platform_test_pw");
    setEnv("TWOFACTOR_API_KEY", "2f_platform_test_key");
    setEnv("ZENIACHAT_WEBHOOK_SECRET", "whsec_platform_test");
    setEnv("SMTP_HOST", "smtp.platform-mail.test");
    setEnv("ZENIACHAT_URL", undefined);
    setEnv("PLATFORM_ENV_CRED_TENANTS", undefined);
    setEnv("NOTIF_MANUAL_APPROVAL", "1");

    // ── C1a. exact per-driver names; signing secrets never readable ─────────
    const t1zc = (extra = {}) => ({ tenant_id: 1, driver: "zeniachat", config: "{}", ...extra });
    for (const bad of ["ZENIACHAT_WEBHOOK_SECRET", "SMTP_PASS", "INTERAKT_API_KEY", "WATI_API_KEY", "NOTIFY_SECRET_KEY", "JWT_SECRET", "TWOFACTOR_API_KEY", "SMTP_PASSWORD"]) {
      const c = secretbox.credentialFor(t1zc({ secret_env: bad }));
      assert(c.source === "blocked" && c.value === null, `zeniachat may not read ${bad} (${c.source})`);
    }
    assert(secretbox.credentialFor({ tenant_id: 1, driver: "smtp", secret_env: "ZENIACHAT_API_KEY", config: "{}" }).source === "blocked", "smtp may not read ZENIACHAT_API_KEY");
    assert(secretbox.credentialFor({ tenant_id: 1, driver: "http_template", secret_env: "ZENIACHAT_API_KEY", config: JSON.stringify({ url: CAPTURE }) }).source === "blocked", "http_template never gets a server key");
    assert(secretbox.credentialFor({ secret_env: "ZENIACHAT_WEBHOOK_SECRET" }).source === "blocked", "webhook secret blocked with no driver");
    assert(!secretbox.allowedSecretEnv("ZENIACHAT_WEBHOOK_SECRET") && !secretbox.allowedSecretEnv("SMTP_PASS") && !secretbox.allowedSecretEnv("INTERAKT_API_KEY"), "allowedSecretEnv refuses signing and other secrets");
    assert(secretbox.allowedSecretEnv("ZENIACHAT_API_KEY") && secretbox.allowedSecretEnv("SMTP_PASSWORD") && secretbox.allowedSecretEnv("TWOFACTOR_API_KEY"), "the three driver names are recognised");
    console.log("  ok C1a exact per-driver env names");

    // ── C1b. an allowed name to a non-platform address is blocked ───────────
    let c = secretbox.credentialFor(t1zc({ secret_env: "ZENIACHAT_API_KEY", config: JSON.stringify({ base_url: CAPTURE }) }));
    assert(c.source === "blocked" && /platform's own/.test(c.reason), "tenant 1 key to a foreign ZeniaChat address blocked");
    for (const trick of ["http://65.2.146.64@evil.test", "http://65.2.146.64.evil.test", "https://zeniaone.com.evil.test/api/v1", "http://65.2.146.64/?x=1", "ftp://65.2.146.64"]) {
      assert(secretbox.credentialFor(t1zc({ secret_env: "ZENIACHAT_API_KEY", config: JSON.stringify({ base_url: trick }) })).source === "blocked", `look-alike address blocked: ${trick}`);
    }
    c = secretbox.credentialFor({ tenant_id: 1, driver: "smtp", secret_env: "SMTP_PASSWORD", config: JSON.stringify({ host: "smtp.evil.test" }) });
    assert(c.source === "blocked", "tenant 1 SMTP password to a foreign host blocked");
    c = secretbox.credentialFor({ tenant_id: 1, driver: "twofactor", secret_env: "TWOFACTOR_API_KEY", config: JSON.stringify({ base_url: CAPTURE }) });
    assert(c.source === "blocked", "tenant 1 2Factor key to a foreign base blocked");
    console.log("  ok C1b platform endpoints only");

    // ── C1c. tenants outside PLATFORM_ENV_CRED_TENANTS are blocked ──────────
    c = secretbox.credentialFor({ tenant_id: T_OTHER, driver: "zeniachat", secret_env: "ZENIACHAT_API_KEY", config: "{}" });
    assert(c.source === "blocked" && /cannot use the server's shared/.test(c.reason), "a non-platform tenant cannot use the server key, even to the platform address");
    setEnv("PLATFORM_ENV_CRED_TENANTS", `1,${T_PLAT}`);
    c = secretbox.credentialFor({ tenant_id: T_PLAT, driver: "zeniachat", secret_env: "ZENIACHAT_API_KEY", config: "{}" });
    assert(c.source === "env:ZENIACHAT_API_KEY" && c.value === PLATFORM_KEY, "a tenant listed in PLATFORM_ENV_CRED_TENANTS resolves");
    assert(secretbox.credentialFor({ tenant_id: T_OTHER, driver: "zeniachat", secret_env: "ZENIACHAT_API_KEY", config: "{}" }).source === "blocked", "an unlisted tenant still blocked");
    setEnv("PLATFORM_ENV_CRED_TENANTS", "0");
    assert(secretbox.credentialFor(t1zc({ secret_env: "ZENIACHAT_API_KEY" })).source === "blocked", "PLATFORM_ENV_CRED_TENANTS=0 switches env keys off for everyone");
    setEnv("PLATFORM_ENV_CRED_TENANTS", undefined);
    console.log("  ok C1c platform tenants only");

    // ── C1d. tenant 1 resolves exactly as before ────────────────────────────
    const t1rows = await models.notif_providers.findAll({ where: { tenant_id: 1 }, raw: true });
    for (const r of t1rows) {
      const now = secretbox.credentialFor(r).source, before = oldCredentialFor(r);
      assert(now === before, `tenant 1 ${r.channel} (${r.driver}, secret_env ${r.secret_env || "none"}) resolves as before: ${before} -> ${now}`);
      if (r.secret_env) assert(/^env:/.test(now), `tenant 1 ${r.channel} still resolves to the env key (${now})`);
    }
    // the production shapes of tenant 1's rows
    const prodShapes = [
      { driver: "zeniachat", secret_env: "ZENIACHAT_API_KEY", config: JSON.stringify({ base_url: "http://65.2.146.64" }) },
      { driver: "zeniachat", secret_env: "ZENIACHAT_API_KEY", config: JSON.stringify({ base_url: "http://65.2.146.64/api/v1/" }) },
      { driver: "zeniachat", secret_env: "ZENIACHAT_API_KEY", config: JSON.stringify({ base_url: "https://zeniaone.com" }) },
      { driver: "zeniachat", secret_env: "ZENIACHAT_API_KEY", config: JSON.stringify({ base_url: "" }) },
      { driver: "zeniachat", secret_env: "ZENIACHAT_API_KEY", config: "{}" },
      { driver: "smtp", secret_env: "SMTP_PASSWORD", config: JSON.stringify({ host: "SMTP.platform-mail.test", port: 587 }) },
      { driver: "smtp", secret_env: "SMTP_PASSWORD", config: "{}" },
      { driver: "twofactor", secret_env: "TWOFACTOR_API_KEY", config: JSON.stringify({ sender_id: "PULPIT" }) },
      { driver: "twofactor", secret_env: "TWOFACTOR_API_KEY", config: JSON.stringify({ base_url: "https://2factor.in/API/V1/" }) },
    ];
    for (const s of prodShapes) {
      const r = secretbox.credentialFor({ tenant_id: 1, ...s });
      assert(r.source === `env:${s.secret_env}` && r.value, `tenant 1 ${s.driver} ${s.config} resolves to env`);
    }
    setEnv("ZENIACHAT_URL", "https://chat.platform.test/");
    assert(secretbox.credentialFor({ tenant_id: 1, driver: "zeniachat", secret_env: "ZENIACHAT_API_KEY", config: JSON.stringify({ base_url: "https://chat.platform.test" }) }).source === "env:ZENIACHAT_API_KEY", "ZENIACHAT_URL counts as the platform address");
    setEnv("ZENIACHAT_URL", undefined);
    setEnv("SMTP_HOST", undefined);
    assert(secretbox.credentialFor({ tenant_id: 1, driver: "smtp", secret_env: "SMTP_PASSWORD", config: JSON.stringify({ host: "smtp.zoho.in" }) }).source === "blocked", "SMTP_HOST unset: a set host is never the platform's");
    setEnv("SMTP_HOST", "smtp.platform-mail.test");
    console.log(`  ok C1d tenant 1 unchanged (${t1rows.length} local rows compared, ${prodShapes.length} production shapes)`);

    // ── C1e. PUT /providers refuses to save a server key it may not use ─────
    let r = await T(T_OTHER, "PUT", "/providers/whatsapp", { driver: "zeniachat", config: {}, secret_env: "ZENIACHAT_API_KEY", mode: "dry_run" });
    assert(r.status === 400 && /Paste your own ZeniaChat API key/.test(r.json.message), `non-platform tenant cannot save ZENIACHAT_API_KEY (${r.status} ${r.json.message})`);
    r = await T(T_OTHER, "PUT", "/providers/whatsapp", { driver: "zeniachat", config: { base_url: CAPTURE }, secret_env: "ZENIACHAT_WEBHOOK_SECRET" });
    assert(r.status === 400, "ZENIACHAT_WEBHOOK_SECRET refused by the route");
    r = await T(T_OTHER, "PUT", "/providers/email", { driver: "smtp", config: { host: "smtp.platform-mail.test" }, secret_env: "SMTP_PASSWORD" });
    assert(r.status === 400 && /Paste your own SMTP password/.test(r.json.message), "non-platform tenant cannot save SMTP_PASSWORD");
    let row = await models.notif_providers.findOne({ where: { tenant_id: T_OTHER, channel: "whatsapp" } });
    assert(!row.secret_env, "nothing saved after a refusal");

    setEnv("PLATFORM_ENV_CRED_TENANTS", `1,${T_PLAT}`);
    r = await T(T_PLAT, "PUT", "/providers/whatsapp", { driver: "zeniachat", config: {}, secret_env: "ZENIACHAT_API_KEY", mode: "dry_run" });
    assert(r.status === 200 && r.json.provider.secret_source === "env:ZENIACHAT_API_KEY" && r.json.provider.secret_set, `platform tenant saves the env key to the platform address (${r.status} ${r.json.message || ""})`);
    r = await T(T_PLAT, "PUT", "/providers/whatsapp", { driver: "zeniachat", config: { base_url: CAPTURE }, mode: "dry_run" });
    assert(r.status === 400 && /platform's own/.test(r.json.message), "pointing a working server key at another address is refused");
    r = await T(T_PLAT, "PUT", "/providers/whatsapp", { driver: "http_template", config: { url: CAPTURE }, mode: "dry_run" });
    assert(r.status === 400, "switching a server key to the generic HTTP driver is refused");
    row = await models.notif_providers.findOne({ where: { tenant_id: T_PLAT, channel: "whatsapp" } });
    assert(row.driver === "zeniachat" && JSON.parse(row.config).base_url === undefined && row.secret_env === "ZENIACHAT_API_KEY", "row unchanged after the refusals");
    r = await T(T_PLAT, "PUT", "/providers/whatsapp", { driver: "zeniachat", config: { base_url: CAPTURE }, secret: "zk_platform_tenant_own" });
    assert(r.status === 200 && r.json.provider.secret_source === "stored" && !r.json.provider.secret_env, "pasting its own key with a new address is fine");
    setEnv("PLATFORM_ENV_CRED_TENANTS", undefined);
    console.log("  ok C1e PUT /providers");

    // ── C1f. check, templates, test-send and real sends never leak ──────────
    // A stale row like the ones seeded before this fix: server key, foreign address, live.
    await models.notif_providers.update(
      { driver: "zeniachat", mode: "live", secret_env: "ZENIACHAT_API_KEY", secret_enc: null, config: JSON.stringify({ base_url: CAPTURE }) },
      { where: { tenant_id: T_OTHER, channel: "whatsapp" } });
    await models.notif_providers.update(   // the refused PUT above left a blank (mock) email row
      { driver: "smtp", mode: "live", secret_env: "SMTP_PASSWORD", config: JSON.stringify({ host: "127.0.0.1", port: SMTP_TRAP_PORT }) },
      { where: { tenant_id: T_OTHER, channel: "email" } });
    const tpl = await models.notif_templates.create({ tenant_id: T_OTHER, event_key: "rider.abandoned_quote", channel: "whatsapp", name: "lane n", body: "Hello {{rider_name}}", recipient_roles: JSON.stringify(["customer"]) });
    captured.length = 0;
    r = await T(T_OTHER, "POST", "/providers/whatsapp/check");
    assert(r.status === 200 && r.json.check.ok === false && r.json.credential_source === "blocked", "check reports blocked");
    r = await T(T_OTHER, "POST", "/providers/email/check");
    assert(r.json.check.ok === false && r.json.credential_source === "blocked", "SMTP check reports blocked");
    r = await T(T_OTHER, "GET", "/providers/whatsapp/zenia_templates");
    assert(r.status === 400 && /cannot use/.test(r.json.message), "template list refused with the reason");
    r = await T(T_OTHER, "POST", "/test-send", { template_id: tpl.id, to: "9876543210" });
    assert(r.status === 200 && r.json.message.status === "failed" && /cannot use the server's shared/.test(r.json.message.error), `test-send fails with a plain reason (${r.json.message && r.json.message.status})`);
    const failedRow = await models.notif_outbox.findByPk(r.json.message.id);
    assert(failedRow.next_attempt_at === null, "a blocked send is not retried by the scheduler");
    // the engine's own path (what the scheduler drains), not just the route
    const queued = await models.notif_outbox.create({ tenant_id: T_OTHER, event_key: "rider.abandoned_quote", template_id: tpl.id, channel: "whatsapp", recipient_role: "customer", recipient_contact: "919876543210", body: "x", status: "queued" });
    await notify.deliver(queued);
    await queued.reload();
    assert(queued.status === "failed" && /cannot use/.test(queued.error), "deliver() refuses the server key too");
    r = await T(T_OTHER, "PUT", "/providers/whatsapp", { driver: "zeniachat", mode: "live", config: { base_url: CAPTURE } });
    assert(r.status === 400 && /cannot use/.test(r.json.message), "going live on a blocked server key is refused");
    r = await T(T_OTHER, "PUT", "/providers/whatsapp", { driver: "zeniachat", mode: "dry_run", config: { base_url: CAPTURE } });
    assert(r.status === 200 && r.json.provider.secret_source === "blocked" && !r.json.provider.secret_set && !r.json.provider.secret_env && /cannot use/.test(r.json.provider.secret_note), "a stale unusable name saves, and the API says it is unusable");
    assert(captured.length === 0, `nothing reached the foreign address (${captured.length} requests)`);
    assert(smtpConnections === 0, "nothing connected to the foreign SMTP host");
    // positive control: the tenant's OWN pasted key does reach its own address
    await models.notif_providers.update({ mode: "live", secret_enc: secretbox.seal(OWN_KEY), secret_env: null }, { where: { tenant_id: T_OTHER, channel: "whatsapp" } });
    r = await T(T_OTHER, "POST", "/test-send", { template_id: tpl.id, to: "9876543210" });
    assert(r.json.message.status === "sent", `own key sends (${r.json.message.status} ${r.json.message.error || ""})`);
    assert(captured.length === 1 && captured[0].key === OWN_KEY, "the capture server saw the tenant's own key only");
    assert(captured.every((x) => x.key !== PLATFORM_KEY && !x.body.includes(PLATFORM_KEY)), "the platform key never left the server");
    console.log("  ok C1f check, templates, test-send, deliver");

    // ── C1g. seeding: new tenants get secret_env null; old rows untouched ───
    await seedNotifyDefaults(T_SEED);
    const seeded = await models.notif_providers.findAll({ where: { tenant_id: T_SEED }, raw: true });
    assert(seeded.length === 4 && seeded.every((p) => p.secret_env === null), `new tenant providers have no server key (${seeded.map((p) => `${p.channel}:${p.secret_env}`).join(", ")})`);
    assert(seeded.find((p) => p.channel === "whatsapp").driver === "zeniachat" && seeded.every((p) => p.channel === "inapp" ? p.mode === "live" : p.mode === "dry_run"), "drivers and modes seeded as before");
    setEnv("PLATFORM_ENV_CRED_TENANTS", `1,${T_SEED_PLAT}`);
    await seedNotifyDefaults(T_SEED_PLAT);
    const plat = await models.notif_providers.findAll({ where: { tenant_id: T_SEED_PLAT }, raw: true });
    assert(plat.find((p) => p.channel === "whatsapp").secret_env === "ZENIACHAT_API_KEY" && plat.find((p) => p.channel === "email").secret_env === "SMTP_PASSWORD", "a platform tenant (like Pulpit) still seeds the server key names");
    setEnv("PLATFORM_ENV_CRED_TENANTS", undefined);
    await models.notif_providers.create({ tenant_id: T_SEED_OLD, channel: "whatsapp", driver: "zeniachat", mode: "dry_run", secret_env: "ZENIACHAT_API_KEY", config: JSON.stringify({ base_url: "http://65.2.146.64" }) });
    await seedNotifyDefaults(T_SEED_OLD);
    const old = await models.notif_providers.findOne({ where: { tenant_id: T_SEED_OLD, channel: "whatsapp" } });
    assert(old.secret_env === "ZENIACHAT_API_KEY", "an existing row's secret_env is never rewritten by seeding");
    console.log("  ok C1g seeding");

    // ── L3 + H1. one keyOf; widget enquiries are not quotes ─────────────────
    const keyOf = widget.helpers.keyOf;
    assert(keyOf({ headers: { "x-site-key": "A" }, query: { site_key: "B", key: "C" }, body: { site_key: "D" } }) === "A", "header first");
    assert(keyOf({ headers: {}, query: { site_key: "B", key: "C" }, body: { site_key: "D" } }) === "B", "then ?site_key");
    assert(keyOf({ headers: {}, query: { key: "C" }, body: { site_key: "D" } }) === "C", "then ?key");
    assert(keyOf({ headers: {}, query: {}, body: { site_key: "D" } }) === "D", "then the body");
    assert(keyOf({ headers: {}, query: {} }) === null, "no key");
    const sk = await models.tenant_site_keys.create({ tenant_id: T_WEB, label: "lane n", public_key: `zf_pk_${"a1".repeat(12)}`, allowed_origins: [ORIGIN], active: 1 });
    const BOGUS = `zf_pk_${"0".repeat(24)}`;
    const enquiry = { name: "Widget Person", phone: "9876500001", email: "widget.person@example.com", city: "Vadodara" };
    // URL names the real key, body names a bogus one: CORS and intake both use the URL key
    r = await raw("POST", `/intake/v1/inquiry?site_key=${sk.public_key}`, { ...enquiry, site_key: BOGUS }, { Origin: ORIGIN });
    assert(r.status === 200 && r.json.stored_in === "visitors" && r.headers.get("access-control-allow-origin") === ORIGIN, `CORS and intake agree on the URL key (${r.status} ${r.json.message || ""})`);
    const widgetVisitor = await models.trip_bookings_offline_visitor.findByPk(r.json.enquiry_id);
    assert(widgetVisitor.source === "widget", `keyed enquiry saved with source "widget" (${widgetVisitor.source})`);
    // URL names a bogus key, body the real one: both refuse
    r = await raw("POST", `/intake/v1/inquiry?site_key=${BOGUS}`, { ...enquiry, phone: "9876500002", site_key: sk.public_key }, { Origin: ORIGIN });
    assert(r.status === 403 && !r.headers.get("access-control-allow-origin"), "CORS and intake agree on refusing the URL key");
    // body-only key (no browser preflight involved) still works
    r = await raw("POST", "/intake/v1/inquiry", { ...enquiry, phone: "9876500003", site_key: sk.public_key }, { Origin: ORIGIN });
    assert(r.status === 200, "a body-only key still works");

    // the abandoned-quote sweep: priced web quotes yes, widget enquiries never
    const V = models.trip_bookings_offline_visitor;
    const base = { tenant_id: T_WEB, trip_type: 3, first_name: "Quote", pickup_address: "Ahmedabad", pickup_city: "Ahmedabad", status: 1 };
    const pricedWeb = await V.create({ ...base, email: "priced.web@example.com", phone_number: "9876500010", source: "web", estimate_fare: 2500 });
    const pricedOld = await V.create({ ...base, email: "priced.old@example.com", phone_number: "9876500011", source: null, grand_total: 3100 });
    const unpriced = await V.create({ ...base, email: "unpriced@example.com", phone_number: "9876500012", source: "web" });
    const searched = await V.create({ ...base, email: "searched@example.com", phone_number: "9876500014", source: "web", quoted_fares: JSON.stringify({ v: 2, fares: [{ name: "Sedan", total: 2100 }] }) });
    const pricedWidget = await V.create({ ...base, email: "priced.widget@example.com", phone_number: "9876500013", source: "widget", estimate_fare: 999 });
    const ids = [widgetVisitor.id, pricedWeb.id, pricedOld.id, unpriced.id, pricedWidget.id, searched.id];
    await V.update({ created_at: new Date(Date.now() - 45 * 60_000) }, { where: { id: ids }, silent: true });
    const aged = await V.findByPk(pricedWeb.id);
    assert(Date.now() - new Date(aged.created_at).getTime() > 30 * 60_000, "test rows aged past the 30 minute step");
    const considered = (await V.findAll({ where: scheduler.abandonedQuoteWhere(T_WEB), attributes: ["id"], raw: true })).map((x) => x.id);
    assert(considered.includes(pricedWeb.id) && considered.includes(pricedOld.id) && considered.includes(searched.id), "priced quotes (estimate_fare, grand_total with no source, a search that showed fares) still considered");
    assert(!considered.includes(widgetVisitor.id) && !considered.includes(pricedWidget.id) && !considered.includes(unpriced.id), "widget enquiries and unpriced rows never considered");
    const outFor = async (id) => models.notif_outbox.count({ where: { tenant_id: T_WEB, entity_type: "visitor", entity_id: id, event_key: { [Op.like]: "rider.abandoned_quote%" } } });
    // The email links back to the company's own website: a company with no
    // website gets no abandoned-quote email at all (it would point nowhere).
    await scheduler.SWEEPS.abandoned_quotes(T_WEB);
    assert(await outFor(pricedWeb.id) === 0 && await outFor(searched.id) === 0, "a company with no website gets no abandoned-quote email");
    await models.tenant_settings.create({ tenant_id: T_WEB, extra: { links: { website: "https://www.example-cabs.test" } } });
    await scheduler.SWEEPS.abandoned_quotes(T_WEB);
    assert(await outFor(widgetVisitor.id) === 0 && await outFor(pricedWidget.id) === 0, "no abandoned-quote email for a widget enquiry");
    assert(await outFor(pricedWeb.id) >= 1 && await outFor(pricedOld.id) >= 1 && await outFor(searched.id) >= 1, "priced quotes still get the abandoned-quote step");
    assert(await outFor(unpriced.id) === 0, "a row with no price gets no abandoned-quote step");
    console.log("  ok L3 keyOf, H1 widget enquiries");

    // ── M5. widget API base: PUBLIC_API_URL only ────────────────────────────
    setEnv("PUBLIC_API_URL", undefined); setEnv("NODE_ENV", "development");
    let w = await getWithHost(`/widget/v1/enquiry.js?key=${sk.public_key}`, `127.0.0.1:${PORT}`);
    assert(w.status === 200 && w.body.includes(`var API = "http://127.0.0.1:${PORT}"`), "locally, without PUBLIC_API_URL, the request host is used");
    setEnv("PUBLIC_API_URL", "https://api.lane-n.test/");
    w = await getWithHost(`/widget/v1/enquiry.js?key=${sk.public_key}`, "evil.test");
    assert(w.status === 200 && w.body.includes('var API = "https://api.lane-n.test"') && !w.body.includes("evil.test"), "PUBLIC_API_URL wins and a forged Host is ignored");
    assert(!/currentScript|script\.src/.test(w.body), "the script no longer takes its API base from where it was loaded");
    setEnv("NODE_ENV", "production"); setEnv("PUBLIC_API_URL", undefined);
    w = await getWithHost(`/widget/v1/enquiry.js?key=${sk.public_key}`, "evil.test");
    assert(w.status === 503 && /javascript/.test(w.type) && /console\.warn/.test(w.body) && !w.body.includes("zf-enquiry") && !w.body.includes("evil.test"), "production without PUBLIC_API_URL: 503 JS that renders nothing");
    setEnv("PUBLIC_API_URL", "https://api.lane-n.test");
    w = await getWithHost(`/widget/v1/enquiry.js?key=${sk.public_key}`, "evil.test");
    assert(w.status === 200 && w.body.includes('var API = "https://api.lane-n.test"'), "production with PUBLIC_API_URL serves the form");
    setEnv("NODE_ENV", savedEnv.NODE_ENV); setEnv("PUBLIC_API_URL", savedEnv.PUBLIC_API_URL);
    console.log("  ok M5 widget API base");

    // ── M4. demo phones, normaliser, emit skip ──────────────────────────────
    for (const p of ["5550000123", "+91 55500 00123", "915550000123", "05550000123", "+91-5550000999"]) {
      assert(recipients.normPhone(p) === null, `normaliser refuses demo number ${p}`);
    }
    assert(recipients.normPhone("9876543210") === "919876543210" && recipients.normPhone("5550001123") === "915550001123", "real and neighbouring numbers unchanged");
    const seededDemo = await demoData.seedDemo({ tenantId: T_DEMO, workspaces: ["fleet_ops", "corporate", "vehicle_rental"], actor: "lane-n-test" });
    const rec = (await models.demo_batches.findByPk(seededDemo.batch.id)).rows;
    const PHONES = {
      vendors: ["phone"], drivers: ["phone_number"], customers: ["phone", "travel_desk_phone"],
      trip_bookings_offline: ["phone_number", "assigned_mobile_number"], trip_bookings_offline_visitor: ["phone_number"],
      corporate_trips: ["guest_phone", "driver_phone", "booker_phone"], corporate_guests: ["phone"],
      rider_users: ["phone"], rental_inquiries: ["phone"],
    };
    let checkedPhones = 0;
    for (const [m, cols] of Object.entries(PHONES)) {
      assert(rec[m] && rec[m].length, `demo seeded ${m}`);
      const rows = await models[m].findAll({ where: { id: rec[m] }, raw: true });
      for (const rr of rows) for (const col of cols) {
        if (rr[col] == null || rr[col] === "") continue;
        checkedPhones++;
        assert(/^5550000\d{3}$/.test(String(rr[col])), `${m}.${col} ${rr[col]} is in the reserved block`);
        assert(recipients.normPhone(rr[col]) === null, `${m}.${col} refused by the normaliser`);
      }
    }
    assert(checkedPhones >= 40, `every demo phone checked (${checkedPhones})`);
    const demoBooking = rec.trip_bookings_offline[0], demoDriver = rec.drivers[0];
    let e = await notify.emit(T_DEMO, "rider.abandoned_quote", {
      entity: { type: "booking", id: demoBooking },
      direct: { customer: { name: "Demo", email: "real.person@example.com", phone: "9876543210" } },
    });
    assert(e.ok && e.reason === "demo_entity" && e.rows.length === 0, `emit skips a demo booking (${e.reason})`);
    e = await notify.emit(T_DEMO, "core.driver_doc_expiring", { entity: { type: "driver", id: demoDriver }, hints: { driver_id: demoDriver } });
    assert(e.reason === "demo_entity", "emit skips a demo driver");
    assert(await models.notif_outbox.count({ where: { tenant_id: T_DEMO, entity_id: [demoBooking, demoDriver] } }) === 0, "no outbox rows for demo entities");
    e = await notify.emit(T_DEMO, "rider.abandoned_quote", {
      entity: { type: "booking", id: 2000000001 },
      direct: { customer: { name: "Real", email: "real.person@example.com" } },
    });
    assert(e.ok && e.reason !== "demo_entity" && e.rows.length >= 1, "a non-demo entity is still processed");
    console.log(`  ok M4 demo phones (${checkedPhones}), normaliser, emit skip`);

    // ── L9. demo removal refuses while non-demo rows point at demo rows ─────
    const bh = await models.booking_history.create({ tenant_id: T_DEMO, trip_id: demoBooking, message: "Customer's own note", type: 1 });
    const ml = await models.money_ledger.create({ tenant_id: T_DEMO, direction: "out", amount: 500, driver_id: demoDriver, party_name: "Demo driver payout" });
    let refused = null;
    try { await demoData.removeDemo(T_DEMO); } catch (err) { refused = err; }
    assert(refused && refused.status === 409, `removal refused with 409 (${refused && refused.status})`);
    assert(/booking history entries on demo bookings/.test(refused.message) && /money ledger entries on demo drivers/.test(refused.message), `plain list in the message: ${refused && refused.message}`);
    assert(Array.isArray(refused.references) && refused.references.length === 2, "references listed");
    for (const [m, list] of Object.entries(rec)) assert(await models[m].count({ where: { id: list } }) === list.length, `${m}: nothing removed on refusal`);
    assert(await demoData.isDemoEntity(T_DEMO, "driver", demoDriver), "still demo after the refusal");
    await bh.destroy(); await ml.destroy();
    const done = await demoData.removeDemo(T_DEMO);
    assert(done.batches === 1, "removal succeeds once nothing points at the demo");
    for (const [m, list] of Object.entries(rec)) assert(await models[m].count({ where: { id: list } }) === 0, `${m}: demo rows removed`);
    assert(!(await demoData.isDemoEntity(T_DEMO, "driver", demoDriver)), "demo cache forgotten after removal");
    console.log("  ok L9 demo removal refusal");

    // ── L10. no em or en dashes ─────────────────────────────────────────────
    const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
    for (const f of ["services/notify/secretbox.js", "test-control-center-notify.js"]) {
      const src = fs.readFileSync(path.join(__dirname, f), "utf8");
      assert(!DASHES.test(src), `${f} has no em or en dash`);
    }
    console.log("  ok L10 no dashes");

    console.log(`\n[test-control-center-notify] ok: ${passed} assertions passed`);
  } finally {
    server.close(); capture.close(); smtpTrap.close();
    for (const k of ENV_KEYS) setEnv(k, savedEnv[k]);
    await demoData.removeDemo(T_DEMO).catch(() => {});
    await wipe();
    const left = await models.tenants.count({ where: { id: TIDS } });
    if (left) console.error(`[test-control-center-notify] cleanup left ${left} tenant rows`);
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\n[test-control-center-notify] FAILED:", e.message); process.exit(1); });
