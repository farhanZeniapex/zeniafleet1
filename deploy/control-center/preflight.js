#!/usr/bin/env node
"use strict";
/**
 * Control Center pre-deploy check. Read-only: it changes nothing.
 *
 *   sudo API_DIR=/opt/zenia-fleets/api node preflight.js
 *
 * Run it on the server AFTER the new api/src files are installed and BEFORE the
 * API is restarted. It loads the server's own .env and the NEW secretbox rules,
 * then answers the questions that decide whether the deploy is safe:
 *
 *   1. Will every live messaging provider of the platform tenants (Pulpit = 1)
 *      still get its credential? A "blocked" here means Pulpit's WhatsApp,
 *      email or SMS would stop after the restart. Exit code 2.
 *   2. Which other tenants name a server key? They stop sending after the
 *      deploy (that is the C1 fix) and must paste their own key first.
 *   3. Which tenants are already marked suspended or cancelled? After this
 *      deploy that status logs their users out within a minute.
 *   4. Are the new environment variables set?
 *
 * It prints sources and names only (stored / env:NAME / blocked / missing),
 * never a secret value.
 */
const path = require("path");

const API_DIR = process.env.API_DIR || "/opt/zenia-fleets/api";
process.chdir(API_DIR);
require(path.join(API_DIR, "src/env"));
const { sequelize } = require(path.join(API_DIR, "src/db"));
const secretbox = require(path.join(API_DIR, "src/services/notify/secretbox"));

const pad = (s, n) => String(s == null ? "" : s).padEnd(n);
const cfgOf = (c) => {
  if (c && typeof c === "object") return c;
  try { return JSON.parse(c || "{}") || {}; } catch { return {}; }
};

(async () => {
  await sequelize.authenticate();
  const platform = secretbox.platformEnvTenants();
  let blockers = 0;
  let warnings = 0;

  console.log("ZeniaFleets Control Center pre-deploy check");
  console.log(`API_DIR ${API_DIR}`);
  console.log(`Platform tenants allowed to use server keys: ${[...platform].join(", ") || "NONE"}`);
  if (!platform.has(1)) {
    blockers++;
    console.log("  STOP  Tenant 1 (Pulpit) is not in PLATFORM_ENV_CRED_TENANTS. Its WhatsApp, email and SMS on server keys would stop. Set PLATFORM_ENV_CRED_TENANTS=1 (or remove the line).");
  }
  console.log("");

  // 4. Environment
  console.log("Environment");
  const envRows = [
    ["PLATFORM_ENV_CRED_TENANTS", "optional, default 1 (Pulpit)"],
    ["PUBLIC_API_URL", "needed before staff create website keys"],
    ["ZENIACHAT_URL", "only if Pulpit's WhatsApp base_url is not the built-in address"],
    ["SMTP_HOST", "needed if a platform tenant's email uses SMTP_PASSWORD with a host"],
    ["NODE_ENV", "should be production"],
  ];
  for (const [name, why] of envRows) {
    const v = process.env[name];
    const shown = !v ? "NOT SET" : (name === "NODE_ENV" || name === "PLATFORM_ENV_CRED_TENANTS" ? v : "set");
    console.log(`  ${pad(name, 28)}${pad(shown, 12)}${why}`);
  }
  if (!process.env.PUBLIC_API_URL) {
    warnings++;
    console.log("  WARN  PUBLIC_API_URL is not set. Creating website keys will be refused until it is.");
  }
  console.log("");

  // 1 + 2. Providers
  const [providers] = await sequelize.query(
    "SELECT tenant_id, channel, driver, mode, secret_env, secret_enc, config FROM notif_providers ORDER BY tenant_id, channel"
  );
  console.log("Messaging providers (only rows that need a credential)");
  console.log(`  ${pad("tenant", 8)}${pad("channel", 10)}${pad("driver", 14)}${pad("mode", 8)}${pad("credential", 26)}destination`);
  for (const p of providers) {
    if (!p.secret_env && !p.secret_enc) continue;
    const cred = secretbox.credentialFor(p);
    const cfg = cfgOf(p.config);
    // Host only: a full URL could carry a key in its path or query.
    const hostOf = (u) => { try { return new URL(String(u)).host; } catch { return "(not a valid address)"; } };
    const dest = cfg.base_url ? hostOf(cfg.base_url) : (cfg.host ? String(cfg.host) : "(built-in address)");
    const mine = platform.has(Number(p.tenant_id)) || Number(p.tenant_id) === 1;
    const live = p.mode === "live";
    console.log(`  ${pad(p.tenant_id, 8)}${pad(p.channel, 10)}${pad(p.driver, 14)}${pad(p.mode, 8)}${pad(cred.source, 26)}${dest}`);
    if (cred.source === "blocked" || cred.source === "missing" || cred.source === "unreadable") {
      if (mine && live) {
        blockers++;
        console.log(`  STOP  Tenant ${p.tenant_id} ${p.channel} would stop sending after the restart.`);
        if (cred.reason) console.log(`        ${cred.reason}`);
        if (p.driver === "smtp" && cfg.host) console.log(`        If ${cfg.host} is Pulpit's real mail server, set SMTP_HOST to it in ${API_DIR}/.env. If not, fix the provider's host first.`);
        if (p.driver === "zeniachat" && cfg.base_url) console.log(`        If ${dest} is the real ZeniaChat server, set ZENIACHAT_URL to that address in ${API_DIR}/.env. If not, fix the provider's address first.`);
      } else if (live) {
        warnings++;
        console.log(`  WARN  Tenant ${p.tenant_id} ${p.channel} is live on a server key it may no longer use. It must paste its own key.`);
      }
    }
  }
  console.log("");

  // 3. Suspended and cancelled tenants
  const [subs] = await sequelize.query(
    "SELECT s.tenant_id, s.status, t.name FROM tenant_subscriptions s LEFT JOIN tenants t ON t.id = s.tenant_id WHERE s.status IN ('suspended','cancelled') ORDER BY s.tenant_id"
  );
  console.log("Tenants already marked suspended or cancelled (their users will be signed out after the deploy)");
  if (!subs.length) console.log("  none");
  for (const s of subs) {
    console.log(`  ${pad(s.tenant_id, 8)}${pad(s.status, 12)}${s.name || ""}`);
    if (platform.has(Number(s.tenant_id))) {
      blockers++;
      console.log(`  STOP  Platform tenant ${s.tenant_id} is marked ${s.status}. Set it back to active before deploying.`);
    } else {
      warnings++;
    }
  }
  console.log("");

  await sequelize.close();
  if (blockers) {
    console.log(`RESULT: DO NOT RESTART. ${blockers} problem(s) would break a platform tenant. Fix them and run this again.`);
    process.exit(2);
  }
  console.log(`RESULT: OK to restart. ${warnings} warning(s) to review above.`);
})().catch((e) => {
  console.error(`Pre-deploy check failed to run: ${e.message}`);
  process.exit(1);
});
