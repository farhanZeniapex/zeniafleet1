"use strict";
/**
 * Unified identity resolver test.
 *
 * Seeds ONE mobile number into five identity tables across two tenants:
 *   tenant 777 (user side):    rider_users, etms_employees, client_users
 *   tenant 888 (partner side): drivers, vendors
 * client_users is seeded with a SEPARATED number ("98765 00123") to prove the
 * tolerant match. Then it asserts resolvePhone finds all five, groups them into
 * the two apps, and mints a token per grant in the exact claim shape each
 * existing app wall verifies.
 *
 * Run:  DOC_STORAGE=local node src/test-auth-resolver.js
 */
require("./env");
const jwt = require("jsonwebtoken");
const { sequelize, models } = require("./db");
const resolver = require("./services/identity-resolver");

const SECRET = process.env.JWT_SECRET || "change-me-local-only";
const PHONE = "9876500123";
const T_USER = 777, T_PARTNER = 888, CUST = 555;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok  " + m); } else { fail++; console.log("  XX  " + m); } };

async function cleanup() {
  await models.drivers.destroy({ where: { phone_number: PHONE } });
  await models.vendors.destroy({ where: { phone: PHONE } });
  await models.rider_users.destroy({ where: { phone: PHONE } });
  await models.etms_employees.destroy({ where: { phone: PHONE } });
  await models.client_users.destroy({ where: { customer_id: CUST, tenant_id: T_USER } });
  await models.auth_otps.destroy({ where: { phone: PHONE } });
}

(async () => {
  console.log("[test-auth-resolver] starting");
  await sequelize.authenticate();
  await cleanup();

  // ---- seed ---------------------------------------------------------------
  const drv = await models.drivers.create({ tenant_id: T_PARTNER, name: "Test Driver", phone_number: PHONE, driver_status: "active", status: 1 });
  const ven = await models.vendors.create({ tenant_id: T_PARTNER, name: "Test Transporter", phone: PHONE, vendor_code: "TV-1", vendor_type: "cab_supplier", vendor_status: "active", status: 1 });
  const emp = await models.etms_employees.create({ tenant_id: T_USER, customer_id: CUST, emp_code: "E-1", name: "Test Employee", phone: PHONE, gender: "F", active: 1 });
  const rid = await models.rider_users.create({ tenant_id: T_USER, name: "Test Rider", email: "resolver.test@example.com", phone: PHONE, password_hash: "x", status: 1 });
  const cli = await models.client_users.create({ tenant_id: T_USER, customer_id: CUST, name: "Test Desk", email: "resolver.desk@example.com", phone: "98765 00123", password_hash: "x", role: "desk", status: 1 });

  // ---- resolve (with tokens, as verify-otp does) --------------------------
  const r = await resolver.resolvePhone("+91 98765 00123", { withTokens: true });
  ok(r.ok, "resolve returns ok for a valid formatted number");
  ok(r.phone === PHONE, `phone normalised to 10 digits (${r.phone})`);
  ok(r.count === 5, `found all 5 identities across 2 tenants (got ${r.count})`);

  const bySource = Object.fromEntries(r.profiles.map((p) => [p.source, p]));
  ok(!!bySource.drivers && bySource.drivers.app === "partner", "driver -> partner app");
  ok(!!bySource.vendors && bySource.vendors.app === "partner", "vendor -> partner app");
  ok(!!bySource.etms_employees && bySource.etms_employees.app === "user", "employee -> user app");
  ok(!!bySource.rider_users && bySource.rider_users.app === "user", "rider -> user app");
  ok(!!bySource.client_users && bySource.client_users.app === "user", "client (separated number) -> user app, tolerant match works");

  const userApp = r.profiles.filter((p) => p.app === "user");
  const partnerApp = r.profiles.filter((p) => p.app === "partner");
  ok(userApp.length === 3, `user app has 3 profiles (got ${userApp.length})`);
  ok(partnerApp.length === 2, `partner app has 2 profiles (got ${partnerApp.length})`);

  // dual-role rows
  ok(bySource.vendors.grants.map((g) => g.aud).sort().join(",") === "own,ven", "vendor row grants both ven + own");
  ok(bySource.rider_users.grants.map((g) => g.aud).sort().join(",") === "cust,rider", "rider row grants both rider + cust");

  const totalGrants = r.profiles.reduce((n, p) => n + p.grants.length, 0);
  ok(totalGrants === 7, `7 tokens minted in total (got ${totalGrants})`);

  // ---- every token decodes to the exact claim its wall checks -------------
  const check = (source, aud, idField, expectId, expectTid, extra) => {
    const p = bySource[source];
    const g = p.grants.find((x) => x.aud === aud);
    let d; try { d = jwt.verify(g.token, SECRET); } catch { d = null; }
    let good = d && d.aud === aud && d[idField] === expectId && d.tid === expectTid;
    if (good && extra) for (const [k, v] of Object.entries(extra)) good = good && d[k] === v;
    ok(good, `${source} -> aud:${aud} token has ${idField}=${expectId}, tid=${expectTid}${extra ? ", " + JSON.stringify(extra) : ""}`);
  };
  check("drivers", "drv", "did", drv.id, T_PARTNER);
  check("vendors", "ven", "vid", ven.id, T_PARTNER);
  check("vendors", "own", "oid", ven.id, T_PARTNER);
  check("etms_employees", "emp", "eid", emp.id, T_USER);
  check("rider_users", "rider", "rid", rid.id, T_USER);
  check("rider_users", "cust", "cid", rid.id, T_USER);
  check("client_users", "client", "cuid", cli.id, T_USER, { cid: CUST });

  // ---- a bare resolve must NOT hand out tokens ----------------------------
  const bare = await resolver.resolvePhone(PHONE);
  ok(bare.ok && bare.count === 5 && bare.profiles.every((p) => p.grants.every((g) => !g.token)), "bare resolve (no verify) mints no tokens");

  // ---- input validation ---------------------------------------------------
  const bad = await resolver.resolvePhone("12345");
  ok(!bad.ok, "too-short number is refused, not resolved");
  const foreign = await resolver.resolvePhone("5551234567");
  ok(!foreign.ok, "number not starting 6-9 is refused");

  // ---- OTP lifecycle round-trip (model level) ----------------------------
  await models.auth_otps.create({ phone: PHONE, code: "4321", expires_at: new Date(Date.now() + 300e3) });
  const live = await models.auth_otps.findOne({ where: { phone: PHONE, used: 0, expires_at: { [require("sequelize").Op.gt]: new Date() } }, order: [["id", "DESC"]] });
  ok(!!live && live.code === "4321", "auth_otps stores and finds a live code");

  await cleanup();
  console.log(`[test-auth-resolver] done - ${pass} passed, ${fail} failed`);
  await sequelize.close();
  process.exit(fail ? 1 : 0);
})().catch(async (err) => { console.error("[test-auth-resolver] FAILED", err); try { await cleanup(); await sequelize.close(); } catch (_) {} process.exit(1); });
