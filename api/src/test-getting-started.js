"use strict";
/**
 * Getting started (GET/POST /admin/v1/settings/onboarding) test. Real DB, the
 * real admin router (sign-in, permission guard, routes), no server process.
 *
 *   1. Tenant 1 (Pulpit), READ ONLY: status answers for an admin and a
 *      non-admin; a non-admin's dismiss is refused (403) and writes nothing.
 *   2. A throwaway tenant (id 999971, inside the 999970 to 999979 range this
 *      file owns): a new company with setup open shows the menu item and the
 *      welcome tour; tour seen, dismiss, restore; other keys of
 *      tenant_settings.extra survive every write; staff never get the tour;
 *      a company with every required step done is complete and shows nothing.
 *      Everything it creates is removed in finally.
 *
 *   node src/test-getting-started.js
 */
process.env.DOC_STORAGE = "local";
require("./env");
const express = require("express");
const jwt = require("jsonwebtoken");
const { sequelize, models } = require("./db");
const cfg = require("./services/tenant-config");
const gettingStarted = require("./services/getting-started");

const SECRET = process.env.JWT_SECRET || "change-me-local-only";
const TID = 999971;
const RUN = Date.now().toString(36);
const ADMIN_EMAIL = `gs.admin.${RUN}@test.local`;
const STAFF_EMAIL = `gs.staff.${RUN}@test.local`;

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); passed++; };
const sign = (u) => jwt.sign(u, SECRET, { expiresIn: "10m" });

async function cleanup() {
  await models.billing_audit.destroy({ where: { tenant_id: TID } }).catch(() => {});
  await models.admin_users.destroy({ where: { tenant_id: TID } });
  await models.roles.destroy({ where: { tenant_id: TID } });
  await models.tenant_settings.destroy({ where: { tenant_id: TID } });
  await models.entitlements.destroy({ where: { tenant_id: TID } });
  await models.tenants.destroy({ where: { id: TID } });
}

(async () => {
  const app = express();
  app.use(express.json());
  app.use("/admin/v1", require("./routes/admin"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/admin/v1`;
  const call = async (method, path, token, body) => {
    const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const computed = () => gettingStarted.stats().computed;
  const extraNow = async () => cfg.extraOf(await cfg.row(TID));

  try {
    // ---- 1. tenant 1, read only ------------------------------------------
    const t1Admin = await models.admin_users.findOne({ where: { tenant_id: 1, status: 1, role_key: "super" } });
    assert(t1Admin, "tenant 1 has an active super admin");
    // an active tenant 1 user whose role is not an admin role (only used for read and refused-write checks)
    const adminKeys = new Set((await models.roles.findAll({ where: { tenant_id: 1, is_admin: 1 } })).map((x) => x.key));
    const t1Staff = (await models.admin_users.findAll({ where: { tenant_id: 1, status: 1 }, order: [["id", "ASC"]] }))
      .find((u) => u.role_key && !adminKeys.has(u.role_key)) || null;
    const before = JSON.stringify(cfg.onboardingOf(await cfg.row(1)));
    const beforeExtra = JSON.stringify((await cfg.row(1))?.extra ?? null);

    const A1 = sign({ id: t1Admin.id, email: t1Admin.email, role: t1Admin.role, name: t1Admin.name, tid: 1 });
    let r = await call("GET", "/settings/onboarding", A1);
    assert(r.status === 200 && r.body.ok, "tenant 1 status answers");
    const s1 = r.body;
    assert(s1.can_manage === true, "tenant 1 super admin can manage");
    assert(Array.isArray(s1.groups) && s1.groups[0]?.key === "company", "groups start with Your company");
    const keysOnce = s1.groups.flatMap((g) => g.steps.map((x) => `${g.key}:${x.key}`));
    assert(keysOnce.filter((k) => k.endsWith(":company")).length === 1 && keysOnce.filter((k) => k.endsWith(":gstin")).length === 1, "company and GSTIN show once");
    assert(s1.done === s1.groups.reduce((n, g) => n + g.done, 0) && s1.total === s1.groups.reduce((n, g) => n + g.total, 0), "totals add up");
    assert(s1.show_menu === (!s1.complete && !s1.dismissed), "menu item shows only while setup is open");
    assert(s1.show_walkthrough === false, "tenant 1 never gets the first-run tour (it already runs real work)");
    console.log(`  tenant 1: ${s1.done} of ${s1.total} done, required ${s1.required_done} of ${s1.required_total}, complete=${s1.complete}, dismissed=${s1.dismissed}, show_menu=${s1.show_menu}`);
    for (const g of s1.groups) {
      const open = g.steps.filter((x) => !x.done).map((x) => `${x.label}${x.required ? "" : " (optional)"}`);
      console.log(`    ${g.label}: ${g.done}/${g.total}${open.length ? `, open: ${open.join("; ")}` : ""}`);
    }

    if (t1Staff) {
      const S1 = sign({ id: t1Staff.id, email: t1Staff.email, role: t1Staff.role, name: t1Staff.name, tid: 1 });
      r = await call("GET", "/settings/onboarding", S1);
      assert(r.status === 200 && r.body.can_manage === false, "tenant 1 non-admin reads the summary");
      assert(r.body.groups.length === 0 && r.body.show_menu === false && !("legal_name" in r.body.company), "non-admin gets no step list, no menu item, no company details");
      assert(r.body.done === s1.done && r.body.total === s1.total, "non-admin sees the same company-wide count");
      r = await call("POST", "/settings/onboarding/dismiss", S1);
      assert(r.status === 403 && /admin/i.test(r.body.message || ""), `non-admin dismiss refused with plain words (${r.status} ${r.body.message})`);
    }
    assert(JSON.stringify(cfg.onboardingOf(await cfg.row(1))) === before, "tenant 1 onboarding state untouched");
    assert(JSON.stringify((await cfg.row(1))?.extra ?? null) === beforeExtra, "tenant 1 tenant_settings.extra untouched");

    // ---- 2. throwaway tenant --------------------------------------------------
    await cleanup();
    await models.tenants.create({ id: TID, name: "Getting Started Test Travels", slug: `gs-test-${RUN}`, plan: "growth", workspaces: ["fleet_ops", "enterprise_core"], status: 1 });
    await models.roles.create({ tenant_id: TID, key: "super", label: "Super Admin", is_admin: 1, status: 1 });
    await models.roles.create({ tenant_id: TID, key: "desk", label: "Desk", is_admin: 0, status: 1 });
    const admin = await models.admin_users.create({ tenant_id: TID, name: "GS Admin", email: ADMIN_EMAIL, password_hash: "x", role: "admin", role_key: "super", status: 1 });
    const staff = await models.admin_users.create({ tenant_id: TID, name: "GS Desk", email: STAFF_EMAIL, password_hash: "x", role: "ops_manager", role_key: "desk", status: 1 });
    await cfg.upsert(TID, { extra: { brand: { brand_name: "GS Brand" }, theme: { primary: "#123456" } } }, "test");
    const A = sign({ id: admin.id, email: admin.email, role: admin.role, name: admin.name, tid: TID });
    const S = sign({ id: staff.id, email: staff.email, role: staff.role, name: staff.name, tid: TID });
    const P = sign({ id: t1Admin.id, email: "platform@test.local", role: "platform_admin", name: "Platform", tid: null });

    r = await call("GET", "/settings/onboarding", A);
    assert(r.status === 200, "new company status answers");
    let s = r.body;
    assert(s.complete === false && s.show_menu === true, "new company: setup open, menu item shows");
    assert(s.show_walkthrough === true && s.walkthrough_seen === false, "new company admin gets the welcome tour");
    assert(s.groups.map((g) => g.key).join(",") === "company,fleet_ops", "groups: Your company, Fleet Ops");
    assert(!s.groups[1].steps.some((x) => x.key === "fare_cards"), "retail fare cards step left out for a company that cannot set them");
    assert(s.groups[0].steps.find((x) => x.key === "team")?.done === true, "two users counts as team invited");
    assert(s.links.vehicle === "/core/vehicles" && s.links.driver === "/core/drivers" && s.links.team === "/core/roles?add=1", "tour links follow the bought modules");
    assert(s.required_done < s.required_total, "required steps open");

    r = await call("GET", "/settings/onboarding", S);
    assert(r.status === 200 && r.body.show_menu === false && r.body.show_walkthrough === false, "non-admin: no menu item, no tour");
    r = await call("POST", "/settings/onboarding/walkthrough", S);
    assert(r.status === 403, "non-admin cannot mark the tour seen on the company");
    r = await call("POST", "/settings/onboarding/dismiss", S);
    assert(r.status === 403 && /admin/i.test(r.body.message || ""), "non-admin dismiss refused with plain words");

    r = await call("GET", `/settings/onboarding?tenant_id=${TID}`, P);
    assert(r.status === 200 && r.body.show_walkthrough === false, "ZeniaFleets staff never get the customer's tour");

    r = await call("POST", "/settings/onboarding/walkthrough", A);
    assert(r.status === 200, "admin marks the tour seen");
    r = await call("POST", "/settings/onboarding/walkthrough", A);
    assert(r.status === 200, "marking twice is harmless");
    assert(cfg.onboardingOf(await cfg.row(TID)).walkthrough_seen_by.join(",") === String(admin.id), "seen list holds the admin once");
    s = (await call("GET", "/settings/onboarding", A)).body;
    assert(s.walkthrough_seen === true && s.show_walkthrough === false && s.show_menu === true, "tour seen: no tour, menu item still there");

    // an open, visible checklist is counted on every read (a step done elsewhere must show)
    let n = computed();
    s = (await call("GET", "/settings/onboarding", A)).body;
    assert(s.cached === false && computed() === n + 1, "open setup: every read counts afresh");

    r = await call("POST", "/settings/onboarding/dismiss", A);
    assert(r.status === 200 && r.body.dismissed === true && r.body.dismissed_by === "GS Admin", "admin hides Getting started");
    s = (await call("GET", "/settings/onboarding", A)).body;
    assert(s.dismissed === true && s.show_menu === false && s.complete === false, "hidden: menu item gone though steps are open");
    assert(s.groups.length === 2, "the checklist stays readable after hiding");

    const extra = (await cfg.row(TID)).extra;
    const ex = typeof extra === "string" ? JSON.parse(extra) : extra;
    assert(ex.brand?.brand_name === "GS Brand" && ex.theme?.primary === "#123456", "other keys of extra survive the writes");
    assert(ex.onboarding?.dismissed_at && Array.isArray(ex.onboarding.walkthrough_seen_by), "state stored under extra.onboarding");

    // hidden: the shell's reads are answered from the cache, the page's ?fresh=1 counts again
    n = computed();
    s = (await call("GET", "/settings/onboarding", A)).body;
    assert(s.cached === true && s.dismissed === true && s.groups.length === 2 && computed() === n, "hidden: the next read is served from the cache with the same steps");
    r = await call("GET", "/settings/onboarding", S);
    assert(r.body.cached === true && r.body.done === s.done && computed() === n, "hidden: a non-admin's read is served from the same cache");
    s = (await call("GET", "/settings/onboarding?fresh=1", A)).body;
    assert(s.cached === false && computed() === n + 1, "?fresh=1 counts again even while hidden");

    r = await call("POST", "/settings/onboarding/restore", A);
    assert(r.status === 200, "admin puts it back");
    n = computed();
    s = (await call("GET", "/settings/onboarding", A)).body;
    assert(s.dismissed === false && s.show_menu === true, "restored: menu item back");
    assert(s.cached === false && computed() === n + 1, "restore forgets the cached answer");

    // two admins at once: hide Getting started while a theme is saved. Both keys
    // of extra must land (each write sets its own key inside MySQL), and the
    // brand saved earlier must still be there.
    const [d1, t1] = await Promise.all([
      call("POST", "/settings/onboarding/dismiss", A),
      call("PUT", "/settings/branding", A, { theme: { primary: "#ABCDEF", sidebar: "dark" } }),
    ]);
    assert(d1.status === 200 && t1.status === 200, `parallel dismiss and theme save both answer 200 (${d1.status}, ${t1.status})`);
    let ex2 = await extraNow();
    assert(ex2.onboarding?.dismissed_at && ex2.onboarding.dismissed_by === "GS Admin", "parallel: Getting started is hidden");
    assert(ex2.theme?.primary === "#ABCDEF" && ex2.theme.sidebar === "dark", `parallel: the theme is saved (${JSON.stringify(ex2.theme)})`);
    assert(ex2.brand?.brand_name === "GS Brand", "parallel: the brand saved earlier survives both");
    assert(t1.body.branding?.theme?.primary === "#ABCDEF", "the theme save answers with its theme");
    // and the other way round: show again while the theme is reset
    const [r1, t2] = await Promise.all([
      call("POST", "/settings/onboarding/restore", A),
      call("PUT", "/settings/branding", A, { theme: null }),
    ]);
    assert(r1.status === 200 && t2.status === 200, "parallel restore and theme reset both answer 200");
    ex2 = await extraNow();
    assert(!ex2.onboarding?.dismissed_at && ex2.theme === null && ex2.brand?.brand_name === "GS Brand", `parallel: shown again, theme reset, brand kept (${JSON.stringify(ex2)})`);
    assert((await call("GET", "/settings/branding", A)).body.branding.theme === null, "branding reads the reset theme");

    // two admins close the welcome tour in the same second: both are remembered
    const admin2 = await models.admin_users.create({ tenant_id: TID, name: "GS Admin Two", email: `gs.admin2.${RUN}@test.local`, password_hash: "x", role: "admin", role_key: "super", status: 1 });
    const A2 = sign({ id: admin2.id, email: admin2.email, role: admin2.role, name: admin2.name, tid: TID });
    const [w1, w2] = await Promise.all([
      call("POST", "/settings/onboarding/walkthrough", A),
      call("POST", "/settings/onboarding/walkthrough", A2),
    ]);
    assert(w1.status === 200 && w2.status === 200, "parallel tour-seen writes both answer 200");
    const seen = cfg.onboardingOf(await cfg.row(TID)).walkthrough_seen_by;
    assert(seen.length === 2 && seen.includes(admin.id) && seen.includes(admin2.id), `both admins are remembered once each (${seen.join(",")})`);
    await call("POST", "/settings/onboarding/walkthrough", A2);
    assert(cfg.onboardingOf(await cfg.row(TID)).walkthrough_seen_by.length === 2, "marking again adds nothing");
    assert((await extraNow()).brand?.brand_name === "GS Brand", "the brand survives the tour writes too");

    // every required step done: complete, nothing shows
    await models.tenants.update({ workspaces: ["enterprise_core"], legal_name: "GS Test Travels Pvt Ltd", address_line1: "1 Test Road", state: "Gujarat", gstin: "24AAAAA0000A1Z5" }, { where: { id: TID } });
    n = computed();
    s = (await call("GET", "/settings/onboarding", A)).body;
    assert(s.complete === true && s.show_menu === false && s.show_walkthrough === false, "complete: no menu item, no tour");
    assert(s.required_done === s.required_total, "every required step done");
    assert(s.cached === false && computed() === n + 1, "the read that found it complete counted");

    // complete: the shell's reads are answered from the cache without running the workspace handlers
    n = computed();
    s = (await call("GET", "/settings/onboarding", A)).body;
    assert(s.cached === true && s.complete === true && s.show_menu === false && computed() === n, "complete: the next read is served from the cache, nothing counted");
    r = await call("GET", "/settings/onboarding", S);
    assert(r.status === 200 && r.body.cached === true && r.body.complete === true && r.body.groups.length === 0 && computed() === n, "complete: a non-admin's read is served from the cache, still without the step list");
    s = (await call("GET", "/settings/onboarding?fresh=1", A)).body;
    assert(s.cached === false && s.complete === true && computed() === n + 1, "?fresh=1 runs the handlers again");
    // a company details save forgets the cached answer
    r = await call("PATCH", "/settings/company", A, { legal_name: "GS Test Travels Private Limited" });
    assert(r.status === 200, "company details saved");
    n = computed();
    s = (await call("GET", "/settings/onboarding", A)).body;
    assert(s.cached === false && computed() === n + 1 && s.groups[0].steps.find((x) => x.key === "company")?.detail === "GS Test Travels Private Limited", "after a company save the next read counts again and shows the new name");
    s = (await call("GET", "/settings/onboarding", A)).body;
    assert(s.cached === true, "and the one after that is cached again");

    console.log(`[test-getting-started] ok: ${passed} checks passed`);
  } finally {
    await cleanup().catch((e) => console.error("cleanup failed:", e.message));
    const left = await models.tenants.count({ where: { id: TID } });
    console.log(`  cleanup: tenant ${TID} rows left = ${left}`);
    server.close();
    await sequelize.close();
  }
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
