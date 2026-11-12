"use strict";
/**
 * SaaS tenancy foundation: provision two tenants, each with its OWN database,
 * and prove isolation and domain routing.
 *
 * Needs a database user that can CREATE/DROP DATABASE:
 *   DB_USER=root DB_PASS=... DB_HOST=127.0.0.1 DB_PORT=3307 \
 *   CONTROL_DB_NAME=zenia_control_test node src/test-tenancy.js
 *
 * It builds two real tenant databases through the full migrate chain, so it
 * takes a few minutes. It cleans up after itself.
 */
require("./env");
const { control, Tenant, TenantDomain, ensureSchema } = require("./services/tenancy/control");
const provision = require("./services/tenancy/provision");
const router = require("./services/tenancy/router");
const { databaseExists, adminConn } = require("./services/tenancy/admin");

const A = "qa-alpha", B = "qa-bravo";
let pass = 0, failn = 0;
const ok = (name, cond, detail = "") => { cond ? pass++ : failn++; console.log(`  ${cond ? "ok" : "FAIL"}  ${name}${detail !== "" ? `  (${detail})` : ""}`); };
const tableCount = async (db) => { const c = await adminConn(); try { const [r] = await c.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=? AND table_type='BASE TABLE'", [db]); return Number(r[0].n); } finally { await c.end(); } };
const hasIndex = async (db, table, index) => { const c = await adminConn(); try { const [r] = await c.query("SELECT COUNT(*) n FROM information_schema.statistics WHERE table_schema=? AND table_name=? AND index_name=?", [db, table, index]); return Number(r[0].n) > 0; } finally { await c.end(); } };
const hasColumn = async (db, table, col) => { const c = await adminConn(); try { const [r] = await c.query("SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema=? AND table_name=? AND column_name=?", [db, table, col]); return Number(r[0].n) > 0; } finally { await c.end(); } };

(async () => {
  try {
    await ensureSchema();
    console.log("control database ready:", control.config.database);

    // clean any leftovers from a prior run
    for (const s of [A, B]) await provision.dropTenant(s).catch(() => undefined);
    router.invalidateAll();

    console.log(`\n-- provisioning ${A} (full migrate chain, a few minutes) --`);
    const ta = await provision.createTenant({ slug: A, name: "QA Alpha Cabs", industry: "cabs",
      domains: [{ host: "console.qa-alpha.test", role: "console", is_primary: 1 }, { host: "api.qa-alpha.test", role: "api" }] },
      { onStep: (s) => process.stdout.write(".") });
    process.stdout.write("\n");
    ok("alpha is active", ta.status === "active", ta.db_name);

    console.log(`\n-- provisioning ${B} --`);
    const tb = await provision.createTenant({ slug: B, name: "QA Bravo Travels", industry: "cabs",
      domains: [{ host: "console.qa-bravo.test", role: "console", is_primary: 1 }] },
      { onStep: () => process.stdout.write(".") });
    process.stdout.write("\n");
    ok("bravo is active", tb.status === "active", tb.db_name);

    console.log("\n-- each tenant has its own complete, indexed database --");
    const base = await tableCount(process.env.DB_NAME || "pulpit_fleet_ops");
    const na = await tableCount(ta.db_name), nb = await tableCount(tb.db_name);
    ok("alpha database is fully built", na >= base, `${na} tables vs default ${base}`);
    ok("bravo database is fully built", nb >= base, `${nb} tables`);
    ok("alpha has the message-log index", await hasIndex(ta.db_name, "notif_outbox", "ix_outbox_tenant"));
    ok("alpha has the phone_last10 fast-match column", await hasColumn(ta.db_name, "trip_bookings_offline", "phone_last10"));
    ok("the two databases are different names", ta.db_name !== tb.db_name, `${ta.db_name} / ${tb.db_name}`);

    console.log("\n-- data lands in the right database, and nowhere else --");
    const da = router.dbForTenant(ta), db = router.dbForTenant(tb);
    await da.models.drivers.create({ tenant_id: 1, name: "Alpha Driver", phone_number: "9000000001", status: 1 });
    await db.models.drivers.create({ tenant_id: 1, name: "Bravo Driver", phone_number: "9000000002", status: 1 });
    const aDrivers = await da.models.drivers.findAll({ attributes: ["name"] });
    const bDrivers = await db.models.drivers.findAll({ attributes: ["name"] });
    ok("alpha sees only its own driver", aDrivers.length === 1 && aDrivers[0].name === "Alpha Driver", aDrivers.map((d) => d.name).join(","));
    ok("bravo sees only its own driver", bDrivers.length === 1 && bDrivers[0].name === "Bravo Driver", bDrivers.map((d) => d.name).join(","));
    ok("no leak between tenant databases", !aDrivers.some((d) => d.name === "Bravo Driver"));

    console.log("\n-- a domain routes to its tenant's database --");
    const rA = await router.dbForHost("console.qa-alpha.test");
    const rB = await router.dbForHost("https://console.qa-bravo.test/login");
    ok("alpha's console domain -> alpha database", rA && rA.tenant.slug === A, rA && rA.tenant.db_name);
    ok("bravo's console domain (with scheme and path) -> bravo database", rB && rB.tenant.slug === B);
    ok("alpha's api domain -> alpha database", (await router.dbForHost("api.qa-alpha.test"))?.tenant.slug === A);
    ok("an unknown domain resolves to nothing", (await router.dbForHost("random.nowhere.test")) === null);
    const viaRouter = await rA.models.drivers.count();
    ok("the routed connection reads the tenant's data", viaRouter === 1, `${viaRouter} driver`);

    console.log("\n-- domains are whitelisted, one tenant each --");
    let clash = false;
    try { await provision.addDomain(ta.id, "console.qa-bravo.test"); } catch { clash = true; }
    ok("a domain already mapped to another tenant is refused", clash);
    await provision.addDomain(ta.id, "book.qa-alpha.test", "website");
    router.invalidateAll();
    ok("a newly mapped domain routes immediately", (await router.dbForHost("book.qa-alpha.test"))?.tenant.slug === A);

    console.log("\n-- cancelling a tenant drops its database --");
    await router.closeAll();
    await provision.dropTenant(A);
    await provision.dropTenant(B);
    ok("alpha database is gone", !(await databaseExists(ta.db_name)));
    ok("bravo database is gone", !(await databaseExists(tb.db_name)));
    ok("registry has no leftover tenants", (await Tenant.count({ where: { slug: [A, B] } })) === 0);
    ok("registry has no leftover domains", (await TenantDomain.count({ where: { tenant_id: [ta.id, tb.id] } })) === 0);
  } catch (e) {
    failn++; console.error("ERROR", e);
    await provision.dropTenant(A).catch(() => undefined);
    await provision.dropTenant(B).catch(() => undefined);
  } finally {
    await router.closeAll().catch(() => undefined);
    await control.close().catch(() => undefined);
    console.log(`\n[test-tenancy] ${failn ? "FAILED" : "ok"}: ${pass} passed, ${failn} failed`);
    process.exit(failn ? 1 : 0);
  }
})();
