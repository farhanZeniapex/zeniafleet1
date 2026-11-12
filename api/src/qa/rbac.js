"use strict";
/**
 * Does turning something off actually turn it off?
 *
 * A nav item that disappears is not access control: it is decoration. The only
 * question worth testing is whether the API refuses the request when the
 * workspace is revoked, because anyone who has ever opened devtools can call
 * the API directly. Every case here revokes something from the Zenia platform
 * admin, then attacks the tenant API to see if it still answers.
 *
 * The suite restores whatever it changed, and verifies the restore, so it is
 * safe to run against a populated database.
 *
 * Run: node src/qa/rbac.js
 */
require("../env");
const { testCase, expect, warn, skip, section, report } = require("./runner");

const BASE = process.env.QA_BASE || "http://localhost:5055";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@pulpitcabs.local";
const ADMIN_PASS = process.env.QA_ADMIN_PASS || "FleetOps@2026";
const PLATFORM_EMAIL = process.env.QA_PLATFORM_EMAIL || "platform@zenia.local";
const PLATFORM_PASS = process.env.QA_PLATFORM_PASS || ADMIN_PASS;

let TENANT_TOKEN = "";
let PLATFORM_TOKEN = "";
let TENANT_ID = 1;

async function call(method, path, { body, token } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

/** Every route that must die when its workspace is revoked. */
const GUARDED = {
  gov_contracts: ["/admin/v1/gov/contracts", "/admin/v1/gov/tenders"],
  corporate: ["/admin/v1/corporate/clients", "/admin/v1/corporate/trips"],
};

async function main() {
  console.log(`\nZenia Fleets: roles & entitlement enforcement\n${"=".repeat(60)}`);

  section("Sessions");

  await testCase({
    id: "RB-01", area: "RBAC", title: "Tenant operator signs in",
    expected: "A tenant-scoped token",
    steps: ["POST /admin/v1/auth/login"],
  }, async (c) => {
    const r = await call("POST", "/admin/v1/auth/login", { body: { email: ADMIN_EMAIL, password: ADMIN_PASS } });
    expect(r.json?.token, `login failed: ${r.status} ${r.text.slice(0, 120)}`);
    TENANT_TOKEN = r.json.token;
    TENANT_ID = r.json.user?.tenant_id || 1;
    c.actual = `tenant ${TENANT_ID}, role ${r.json.user?.role}`;
    return { tenant: TENANT_ID, role: r.json.user?.role };
  });

  await testCase({
    id: "RB-02", area: "RBAC", title: "Zenia platform admin signs in through its own door",
    expected: "A platform token from /auth/platform_login: separate from the tenant session",
    steps: ["POST /admin/v1/auth/platform_login"],
  }, async (c) => {
    const r = await call("POST", "/admin/v1/auth/platform_login", { body: { email: PLATFORM_EMAIL, password: PLATFORM_PASS } });
    if (!r.json?.token) { skip(c, `platform login unavailable here: ${r.status} ${r.json?.message || ""}`); return; }
    PLATFORM_TOKEN = r.json.token;
    c.actual = `platform session established`;
    return { ok: true };
  });

  await testCase({
    id: "RB-03", area: "RBAC", title: "A tenant token cannot reach the Zenia platform console",
    expected: "The tenant operator is refused every /platform route",
    steps: ["Call /admin/v1/platform/tenants with the TENANT token"],
  }, async (c) => {
    const r = await call("GET", "/admin/v1/platform/tenants", { token: TENANT_TOKEN });
    expect(r.status !== 200, `a tenant operator listed every tenant on the platform (HTTP 200)`, { body: r.json });
    c.actual = `refused with HTTP ${r.status}: ${r.json?.message || ""}`;
    return { status: r.status };
  });

  // ------------------------------------------------------------------------
  section("Revoking a workspace must break it at the API, not just the nav");

  for (const [ws, paths] of Object.entries(GUARDED)) {
    await testCase({
      id: `RB-W-${ws}`, area: "Entitlements",
      title: `Revoking "${ws}" blocks its API for the tenant`,
      expected: `While revoked, every ${ws} route returns 403 MODULE_NOT_ENTITLED; after restore they answer again`,
      steps: [
        `Confirm ${paths[0]} answers now`,
        `PATCH /platform/tenants/${TENANT_ID}/workspaces {key:"${ws}", on:false}`,
        `Re-call every ${ws} route with the tenant token`,
        `Restore the workspace and re-verify`,
      ],
    }, async (c) => {
      if (!PLATFORM_TOKEN) { skip(c, "no platform session: cannot revoke"); return; }

      const before = await call("GET", paths[0], { token: TENANT_TOKEN });
      expect(before.status === 200, `${paths[0]} was not reachable before the test (HTTP ${before.status})`);

      const off = await call("PATCH", `/admin/v1/platform/tenants/${TENANT_ID}/workspaces`,
        { token: PLATFORM_TOKEN, body: { key: ws, on: false, reason: "QA enforcement test" } });
      expect(off.status === 200, `could not revoke ${ws}: ${off.status} ${off.json?.message}`, { body: off.json });

      const denied = [];
      const leaked = [];
      for (const p of paths) {
        const r = await call("GET", p, { token: TENANT_TOKEN });
        if (r.status === 403 && r.json?.code === "MODULE_NOT_ENTITLED") denied.push(p);
        else leaked.push({ path: p, status: r.status });
      }

      // Restore before asserting, so a failure never leaves the tenant crippled.
      const on = await call("PATCH", `/admin/v1/platform/tenants/${TENANT_ID}/workspaces`,
        { token: PLATFORM_TOKEN, body: { key: ws, on: true, reason: "QA enforcement test: restore" } });
      const after = await call("GET", paths[0], { token: TENANT_TOKEN });

      expect(leaked.length === 0,
        `${leaked.length} ${ws} routes still answered while the workspace was revoked`,
        { leaked, denied });
      expect(on.status === 200 && after.status === 200,
        `${ws} was not restored cleanly (restore ${on.status}, re-read ${after.status})`,
        { restore: on.status, reread: after.status });

      c.actual = `${denied.length}/${paths.length} routes returned 403 MODULE_NOT_ENTITLED while revoked; restored and answering again`;
      return { revoked_denied: denied, modules_affected: off.json?.modules_affected, restored: after.status === 200 };
    });
  }

  await testCase({
    id: "RB-04", area: "Entitlements", title: "Enterprise Core cannot be revoked: it holds the masters",
    expected: "The platform refuses to switch off the workspace every other workspace reads",
    steps: ["Attempt to revoke enterprise_core"],
  }, async (c) => {
    if (!PLATFORM_TOKEN) { skip(c, "no platform session"); return; }
    const r = await call("PATCH", `/admin/v1/platform/tenants/${TENANT_ID}/workspaces`,
      { token: PLATFORM_TOKEN, body: { key: "enterprise_core", on: false } });
    expect(r.status !== 200, "Enterprise Core was revoked: every other workspace loses its masters", { body: r.json });
    c.actual = `refused: ${r.json?.message}`;
    return { status: r.status, message: r.json?.message };
  });

  await testCase({
    id: "RB-05", area: "Entitlements", title: "A single module can be revoked inside a purchased workspace",
    expected: "Turning off one module blocks only that module; siblings keep working",
    steps: ["Revoke fleet.rates", "Check /rates is refused but /bookings still answers", "Restore"],
  }, async (c) => {
    if (!PLATFORM_TOKEN) { skip(c, "no platform session"); return; }
    const probe = "/admin/v1/rates/outstation";
    const sibling = "/admin/v1/bookings?limit=1";
    const modKey = "fleet.rates";

    const off = await call("PATCH", `/admin/v1/platform/tenants/${TENANT_ID}/modules`,
      { token: PLATFORM_TOKEN, body: { module_key: modKey, on: false } });
    if (off.status !== 200) { warn(c, `module ${modKey} not toggleable here: ${off.json?.message}`); return; }

    const blocked = await call("GET", probe, { token: TENANT_TOKEN });
    const stillOk = await call("GET", sibling, { token: TENANT_TOKEN });

    await call("PATCH", `/admin/v1/platform/tenants/${TENANT_ID}/modules`,
      { token: PLATFORM_TOKEN, body: { module_key: modKey, on: true } });
    const restored = await call("GET", probe, { token: TENANT_TOKEN });

    expect(blocked.status === 403, `${probe} still answered with ${modKey} revoked (HTTP ${blocked.status})`, { body: blocked.json });
    expect(stillOk.status === 200, `revoking ${modKey} also broke ${sibling} (HTTP ${stillOk.status})`);
    expect(restored.status === 200, `${probe} did not recover after restore (HTTP ${restored.status})`);
    c.actual = `rates 403 while revoked, bookings unaffected, restored to 200`;
    return { blocked: blocked.status, sibling: stillOk.status, restored: restored.status };
  });

  // ------------------------------------------------------------------------
  section("Tenant isolation");

  await testCase({
    id: "RB-06", area: "Tenant isolation", title: "A tenant cannot read another tenant's bookings by asking nicely",
    expected: "Passing ?tenant_id= for someone else's tenant returns nothing of theirs",
    steps: ["Read own bookings", "Re-read with ?tenant_id=2", "Compare the id sets"],
  }, async (c) => {
    const mine = await call("GET", "/admin/v1/bookings?limit=100", { token: TENANT_TOKEN });
    const theirs = await call("GET", "/admin/v1/bookings?limit=100&tenant_id=2", { token: TENANT_TOKEN });
    expect(mine.status === 200, "could not read own bookings");
    if (theirs.status !== 200) { c.actual = `cross-tenant read refused outright (HTTP ${theirs.status})`; return { status: theirs.status }; }
    const mineIds = new Set((mine.json.bookings || []).map((b) => b.id));
    const theirIds = (theirs.json.bookings || []).map((b) => b.id);
    const foreign = theirIds.filter((id) => !mineIds.has(id));
    expect(foreign.length === 0,
      `${foreign.length} bookings from another tenant were returned`, { foreign: foreign.slice(0, 10) });
    c.actual = `tenant_id override ignored: same ${theirIds.length} rows as the caller's own tenant`;
    return { own: mineIds.size, with_override: theirIds.length, foreign: 0 };
  });

  report({ target: BASE, suite: "roles & entitlements" });
}

main().catch((e) => { console.error("\nRBAC suite crashed:", e); process.exit(1); });
