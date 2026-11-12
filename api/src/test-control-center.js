"use strict";
/**
 * ZeniaFleets Control Center test. Real DB, throwaway tenants and leads,
 * everything removed in finally.
 *
 *   1. price book maths (pure): 25 cabs = 2,934, ETMS 300 employees, minimum,
 *      bundles, graduated slabs, setup fee, validation
 *   2. leads CRUD, stage log, "lost needs a reason", quote, board
 *   3. start-trial: tenant + admin (bcrypt only) + subscription (trial) +
 *      notify templates + demo batch; validation before any write
 *   4. demo delete removes exactly the recorded rows, nothing else
 *   5. site key: origin allow / deny, inactive key, CORS preflight, widget JS
 *   6. tenant self-grant now 202 and changes no entitlement
 *   7. notify secret_env allowlist
 *   8. suspended tenant refused at sign-in, active tenant still signs in
 *   9. /platform refuses a token without realm "platform"
 *  10. /home shape, /tenants extra fields, onboarding, integrations, trial ops
 *  Review 1 fixes (lane B): bundle includes, validateBook gaps, unit cap,
 *  inactive workspace, convert refusals and billing fields (mixed + yearly),
 *  id validation 404 and plain 500s, lead PATCH atomicity, http origins,
 *  PUBLIC_API_URL embeds, start-trial claim, suspended token mid-session,
 *  upgrade request limit, batched /tenants and /home parity.
 *  Review 2 fixes (lane C): convert refused while demo data remains and the
 *  cab meter restarts on convert (H2), setup fee reported (M1), bundle
 *  includes in the vehicle basis (M2), stale and failed start-trial claims
 *  (L1), two converts at once (L2), demo removal checks inside its
 *  transaction (L3), site keys listed without PUBLIC_API_URL (L4), status
 *  lookups shared and DB failures logged once a minute (L5).
 *
 *   node src/test-control-center.js
 */
process.env.DOC_STORAGE = "local";
require("./env");
const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { Op } = require("sequelize");
const { sequelize, models } = require("./db");
const pricebook = require("./services/pricebook");
const S = require("./services/subscription");
const control = require("./routes/platform-control");

const SECRET = process.env.JWT_SECRET || "change-me-local-only";
const RUN = Date.now().toString(36);
const SLUG = `cc-test-${RUN}`;
const ADMIN_EMAIL = `cc.trial.${RUN}@test.local`;
const LOGIN_EMAIL = `cc.login.${RUN}@test.local`;
const STALE_EMAIL = `cc.stale.${RUN}@test.local`;
const HAS_TENANT_MSG = "This lead already has a tenant. Open the customer instead.";
const DEMO_MSG = "Remove the demo data before converting this customer. Demo vehicles would otherwise be billed.";
const LOGIN_PASS = "LoginTest#2026x";
const ORIGIN_OK = "https://abc-travels.test";
const ORIGIN_BAD = "https://evil.test";

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); passed++; };

/**
 * Tenant ids 999960 to 999969 belong to test-control-center-notify.js, which
 * inserts them explicitly. This file creates its tenants through start-trial
 * (auto-increment ids, two per run) and keeps them in 999980 to 999989: the
 * counter is moved to 999980 when it sits anywhere else. Only the counter
 * moves; no row or column changes, and every tenant made here is removed.
 */
const TEST_TENANT_IDS = [999980, 999989];
const TENANTS_PER_RUN = 2;
async function autoIncrement() {
  // SHOW CREATE TABLE reports the live counter (information_schema may be cached)
  const [rows] = await sequelize.query("SHOW CREATE TABLE tenants");
  const ddl = rows?.[0]?.["Create Table"] || "";
  return Number((ddl.match(/AUTO_INCREMENT=(\d+)/) || [])[1] || 0);
}
async function useTestTenantIds() {
  if (sequelize.getDialect() !== "mysql") return;
  const next = await autoIncrement();
  if (next >= TEST_TENANT_IDS[0] && next + TENANTS_PER_RUN - 1 <= TEST_TENANT_IDS[1]) return;
  const [[mx]] = await sequelize.query("SELECT MAX(id) AS m FROM tenants");
  if (Number(mx?.m || 0) < TEST_TENANT_IDS[0]) await sequelize.query(`ALTER TABLE tenants AUTO_INCREMENT = ${TEST_TENANT_IDS[0]}`);
  const now = await autoIncrement();
  if (now < TEST_TENANT_IDS[0] || now + TENANTS_PER_RUN - 1 > TEST_TENANT_IDS[1]) {
    throw new Error(`The tenants id counter is at ${now} and cannot be moved to ${TEST_TENANT_IDS[0]} (a tenant with a higher id exists). Remove leftover test tenants first.`);
  }
}

async function main() {
  await sequelize.authenticate();
  await useTestTenantIds();
  // Earlier e2e runs keep their billing_audit rows on purpose; a reused throwaway id must not inherit them.
  await models.billing_audit.destroy({ where: { tenant_id: { [Op.between]: [999980, 999989] } } });
  const created = { tenants: [], leads: [] };
  const app = express();
  const widget = require("./routes/widget");
  app.use(["/intake/v1", "/widget/v1"], widget.helpers.siteKeyCors);
  app.use(express.json());
  app.use("/intake/v1", require("./routes/intake"));
  app.use("/widget/v1", widget);
  app.use("/admin/v1", require("./routes/admin")); // real auth + guard + realm check
  let STUB_TID = null, STUB_ADMIN_ID = null;
  const stub = (req, _res, next) => { req.tenantId = STUB_TID; req.admin = { id: STUB_ADMIN_ID, email: "owner@cc.test", name: "Owner", role: "org_owner", tid: STUB_TID }; next(); };
  app.use("/t/core", stub, require("./routes/core"));
  app.use("/t/notify", stub, require("./routes/notify"));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;

  const PTOKEN = jwt.sign({ id: 990001, email: "staff@zeniafleets.test", role: "platform_admin", name: "CC Test", tid: null, realm: "platform" }, SECRET, { expiresIn: "1h" });
  const NOREALM = jwt.sign({ id: 990001, email: "staff@zeniafleets.test", role: "platform_admin", name: "CC Test", tid: null }, SECRET, { expiresIn: "1h" });
  const raw = async (m, p, b, headers = {}) => {
    const r = await fetch(root + p, { method: m, headers: { "Content-Type": "application/json", ...headers }, body: b ? JSON.stringify(b) : undefined });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = { text }; }
    return { status: r.status, json, headers: r.headers };
  };
  const P = (m, p, b) => raw(m, `/admin/v1/platform${p}`, b, { Authorization: `Bearer ${PTOKEN}` });
  const okP = async (m, p, b) => { const r = await P(m, p, b); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };

  try {
    // ── 1. price book maths ─────────────────────────────────────────────────
    const book = JSON.parse(JSON.stringify(pricebook.DEFAULT_BOOK));
    assert(pricebook.validateBook(book).ok, "default book validates: " + pricebook.validateBook(book).errors.join("; "));
    let q = pricebook.quote(book, { items: [{ workspace: "fleet_ops", units: 25 }], cycle: "monthly", setup: "none" });
    assert(q.monthly === 2934, `25 cabs = 2934 (got ${q.monthly})`);
    assert(q.yearly === 29340 && q.gst === 528 && q.first_invoice === 3462, `yearly/gst/first invoice (${q.yearly}/${q.gst}/${q.first_invoice})`);
    assert(q.basis.units === 25 && q.basis.marginal_price === 129 && q.basis.unit === "cab", "conversion basis: 25 cabs, next cab 129");
    q = pricebook.quote(book, { items: [{ workspace: "fleet_ops", units: 260 }] });
    assert(q.monthly === 999 + 40 * 129 + 150 * 99 + 60 * 79, `260 cabs graduated (${q.monthly})`);
    q = pricebook.quote(book, { items: [{ workspace: "fleet_ops", units: 4 }] });
    assert(q.monthly === 999, "under the included cabs = base only");
    q = pricebook.quote(book, { items: [{ workspace: "corporate_live", units: 300 }] });
    assert(q.monthly === 300 * 39, `ETMS 300 employees = 11700 (${q.monthly})`);
    q = pricebook.quote(book, { items: [{ workspace: "corporate_live", units: 100 }] });
    assert(q.monthly === 4999, `ETMS 100 employees hits the 4999 minimum (${q.monthly})`);
    q = pricebook.quote(book, { items: [{ workspace: "corporate_live", units: 2500 }] });
    assert(q.monthly === 500 * 39 + 1500 * 29 + 500 * 22, `ETMS 2500 employees graduated (${q.monthly})`);
    q = pricebook.quote(book, { bundle: "operator", items: [{ workspace: "fleet_ops", units: 25 }, { workspace: "finance", units: 3 }] });
    assert(q.monthly === 1999 + 15 * 129, `operator bundle 25 cabs = 3934 (${q.monthly})`);
    q = pricebook.quote(book, { bundle: "enterprise", items: [{ workspace: "fleet_ops", units: 60 }] });
    assert(q.monthly === 19999 + 10 * 79, `enterprise bundle 60 cabs (${q.monthly})`);
    q = pricebook.quote(book, { bundle: "operator", items: [{ workspace: "fleet_ops", units: 12 }, { workspace: "corporate", units: 7 }] });
    assert(q.monthly === 1999 + 2 * 129 + 1499 + 2 * 199, `bundle + workspace outside it (${q.monthly})`);
    q = pricebook.quote(book, { items: [{ workspace: "gov_contracts", units: 8, extras: { contract: 3 } }] });
    assert(q.monthly === 999 + 3 * 99 + 2 * 499, `gov: 8 vehicles + 3 contracts (${q.monthly})`);
    q = pricebook.quote(book, { items: [{ workspace: "fleet_ops", units: 10 }], setup: "assisted" });
    assert(q.setup_fee === 4999 && q.first_invoice === 999 + 4999 + Math.round((999 + 4999) * 0.18), "assisted setup on monthly");
    q = pricebook.quote(book, { items: [{ workspace: "fleet_ops", units: 10 }], setup: "assisted", cycle: "yearly" });
    assert(q.setup_fee === 0 && q.first_invoice === 9990 + Math.round(9990 * 0.18), "assisted setup free on annual");
    let threw = false; try { pricebook.quote(book, { items: [{ workspace: "nope", units: 1 }] }); } catch (e) { threw = e.status === 400; }
    assert(threw, "unknown workspace refused 400");
    const broken = JSON.parse(JSON.stringify(book));
    broken.workspaces[0].slabs = [{ upto: 200, price: 99 }, { upto: 50, price: 129 }, { upto: 500, price: 79 }];
    const v = pricebook.validateBook(broken);
    assert(!v.ok && v.errors.length >= 2, "descending slabs and a capped last slab are refused");
    broken.workspaces[0].slabs = [{ upto: null, price: -5 }];
    assert(!pricebook.validateBook(broken).ok, "negative price refused");

    // M3: bundle includes. Units above what the bundle includes are priced on
    // the workspace's own slabs, with no second base fee and no minimum.
    q = pricebook.quote(book, { bundle: "corporate_etms", items: [{ workspace: "corporate_live", units: 2500 }] });
    assert(q.monthly !== 6999 && q.monthly === 6999 + 300 * 39 + 1500 * 29 + 500 * 22, `corporate_etms with 2,500 employees no longer 6,999 (${q.monthly})`);
    q = pricebook.quote(book, { bundle: "corporate_etms", items: [{ workspace: "corporate_live", units: 150 }, { workspace: "corporate", units: 10 }] });
    assert(q.monthly === 6999, `inside the bundle's includes = bundle price only (${q.monthly})`);
    q = pricebook.quote(book, { bundle: "enterprise", items: [{ workspace: "fleet_ops", units: 60 }, { workspace: "gov_contracts", units: 60, extras: { contract: 3 } }] });
    assert(q.monthly === 19999 + 10 * 79 + 10 * 99 + 2 * 499, `enterprise keeps gov vehicles above 50 and extra contracts (${q.monthly})`);
    q = pricebook.quote(book, { bundle: "operator", items: [{ workspace: "fleet_ops", units: 25 }, { workspace: "finance", units: 7 }] });
    assert(q.monthly === 1999 + 15 * 129 + 2 * 199, `operator: finance users above 5 billed (${q.monthly})`);
    q = pricebook.quote(book, { bundle: "rental_pro", items: [{ workspace: "vehicle_rental", units: 12 }, { workspace: "finance", units: 4 }, { workspace: "enterprise_core", units: 1 }] });
    assert(q.monthly === 4499 + 2 * 179 + 199, `rental_pro: cars and finance above the includes (${q.monthly})`);
    const oldBook = JSON.parse(JSON.stringify(book));
    for (const b of oldBook.bundles) delete b.includes;
    q = pricebook.quote(oldBook, { bundle: "corporate_etms", items: [{ workspace: "corporate_live", units: 2500 }] });
    assert(q.monthly === 6999, "a stored book without includes keeps the old bundle maths in quote()");
    const upg = pricebook.upgradeBook(JSON.parse(JSON.stringify(oldBook)));
    assert(upg.bundles.every((b) => JSON.stringify(b.includes) === JSON.stringify(book.bundles.find((d) => d.key === b.key).includes)), "upgradeBook adds the default includes to known bundles");
    oldBook.bundles[0].base_monthly = 1499; oldBook.bundles[1].includes = {};
    const up2 = pricebook.upgradeBook(JSON.parse(JSON.stringify(oldBook)));
    assert(up2.bundles[0].base_monthly === 1499 && JSON.stringify(up2.bundles[1].includes) === "{}" && JSON.stringify(pricebook.upgradeBook(JSON.parse(JSON.stringify(up2)))) === JSON.stringify(up2), "upgradeBook keeps edited prices, an empty includes, and is idempotent");

    // M2 (b): the conversion basis sums every cab, car and vehicle item
    q = pricebook.quote(book, { items: [{ workspace: "fleet_ops", units: 25 }, { workspace: "vehicle_rental", units: 15 }] });
    assert(q.monthly === 2934 + 1999 + 5 * 179 && q.basis.units === 40 && q.basis.marginal_price === 129, `mixed basis: 40 vehicles, next cab 129 (${q.basis.units}/${q.basis.marginal_price})`);
    q = pricebook.quote(book, { items: [{ workspace: "vehicle_rental", units: 4 }, { workspace: "corporate_live", units: 300 }] });
    assert(q.basis.units === 10 && q.basis.unit === "car" && q.basis.marginal_price === 179, "basis never below what the price already includes, employees are not vehicles");
    q = pricebook.quote(book, { items: [{ workspace: "corporate_live", units: 300 }] });
    assert(q.basis.units === 0 && q.basis.marginal_price === 0, "no vehicle item: no included cabs, no cab price");

    // Review 2 M2: vehicles a bundle includes count in the basis even with no quote line for them
    q = pricebook.quote(book, { bundle: "enterprise", items: [{ workspace: "fleet_ops", units: 60 }] });
    assert(q.monthly === 19999 + 10 * 79 && q.basis.units === 60 + 50 + 50 && q.basis.marginal_price === 79 && q.basis.unit === "cab",
      `enterprise 60 cabs: basis counts the 50 rental cars and 50 gov vehicles it includes (${q.basis.units}/${q.basis.marginal_price})`);
    q = pricebook.quote(book, { bundle: "enterprise", items: [{ workspace: "fleet_ops", units: 60 }, { workspace: "vehicle_rental", units: 30 }] });
    assert(q.basis.units === 60 + 50 + 50, `enterprise with a rental line under its includes: still 50 cars counted, not 30, and not twice (${q.basis.units})`);
    q = pricebook.quote(book, { bundle: "enterprise", items: [{ workspace: "fleet_ops", units: 60 }, { workspace: "gov_contracts", units: 60 }] });
    assert(q.basis.units === 60 + 50 + 60, `enterprise with gov above its includes: 60 gov vehicles counted (${q.basis.units})`);
    q = pricebook.quote(book, { bundle: "operator", items: [{ workspace: "fleet_ops", units: 25 }] });
    assert(q.basis.units === 25, `operator: finance users are not vehicles, basis stays 25 (${q.basis.units})`);
    q = pricebook.quote(book, { bundle: "rental_pro", items: [{ workspace: "vehicle_rental", units: 12 }] });
    assert(q.basis.units === 12 && q.basis.unit === "car", `rental_pro: its slab_from cars are counted once (${q.basis.units})`);
    q = pricebook.quote(oldBook, { bundle: "enterprise", items: [{ workspace: "fleet_ops", units: 60 }] });
    assert(q.basis.units === 60, "a stored book without includes keeps the old basis");
    assert(pricebook.quote(book, { items: [{ workspace: "fleet_ops", units: 25 }] }).gst_pct === 18, "a quote carries the GST rate it used");

    // LOW 5: unit cap. LOW 4: inactive workspace refused.
    let err = null;
    try { pricebook.quote(book, { items: [{ workspace: "fleet_ops", units: 1000001 }] }); } catch (e) { err = e; }
    assert(err && err.status === 400 && err.message === "Units must be 1,000,000 or fewer", "1,000,001 units refused with the plain message");
    err = null;
    try { pricebook.quote(book, { items: [{ workspace: "gov_contracts", units: 5, extras: { contract: 5000000 } }] }); } catch (e) { err = e; }
    assert(err && err.status === 400, "extras above the cap refused");
    assert(pricebook.quote(book, { items: [{ workspace: "fleet_ops", units: 1000000 }] }).monthly > 0, "exactly 1,000,000 units quoted");
    const inactive = JSON.parse(JSON.stringify(book));
    inactive.workspaces.find((w) => w.key === "corporate").active = false;
    err = null;
    try { pricebook.quote(inactive, { items: [{ workspace: "corporate", units: 6 }] }); } catch (e) { err = e; }
    assert(err && err.status === 400 && /not on sale/.test(err.message), "inactive workspace refused 400");

    // LOW 4 + M3: validateBook gaps
    const vb = (mut) => { const b = JSON.parse(JSON.stringify(book)); mut(b); return pricebook.validateBook(b); };
    let vr = vb((b) => { delete b.bundles[0].slab_from; });
    assert(!vr.ok && vr.errors.some((e) => /slab_from/.test(e)), "bundle with neither slab_from nor slabs refused");
    assert(vb((b) => { b.workspaces[0].label = 5; }).ok === false, "non-text workspace label refused");
    assert(vb((b) => { delete b.bundles[1].label; }).ok === false, "bundle without a label refused");
    assert(vb((b) => { b.workspaces.find((w) => w.key === "gov_contracts").extras[0].label = null; }).ok === false, "extra without a label refused");
    vr = vb((b) => { b.bundles[0].workspaces.push("finance"); });
    assert(!vr.ok && vr.errors.some((e) => /listed twice/.test(e)), "duplicate workspace in a bundle refused");
    assert(vb((b) => { b.bundles[0].includes.finance = -1; }).ok === false, "negative includes refused");
    assert(vb((b) => { b.bundles[0].includes.finance = 2.5; }).ok === false, "fractional includes refused");
    const leftover = JSON.parse(JSON.stringify(book)); leftover.bundles[0].workspaces = ["fleet_ops"];
    assert(pricebook.validateBook(leftover).ok && JSON.stringify(pricebook.pickBook(leftover).bundles[0].includes) === JSON.stringify({ fleet_ops: 10 }), "includes left behind for a workspace taken out of the bundle is dropped on save, not an error");
    assert(vb((b) => { b.bundles[0].includes = [5]; }).ok === false, "includes as a list refused");
    const picked = pricebook.pickBook({ ...book, hacked: true, updated_at: "x", updated_by: "y" });
    assert(Object.keys(picked).sort().join(",") === [...pricebook.BOOK_KEYS].sort().join(","), "only the whitelisted top-level keys are kept for saving");
    console.log("  ✓ price book maths");

    // ── realm enforcement (before anything else uses the API) ──────────────
    let r = await raw("GET", "/admin/v1/platform/home", null, { Authorization: `Bearer ${NOREALM}` });
    assert(r.status === 403 && /ZeniaFleets console/.test(r.json.message), `platform_admin token without realm refused (${r.status})`);
    r = await raw("GET", "/admin/v1/platform/home", null);
    assert(r.status === 401, "no token 401");
    console.log("  ✓ realm enforcement");

    // ── 2. pricing over HTTP ────────────────────────────────────────────────
    const gb = await okP("GET", "/pricing/book");
    assert(gb.book.workspaces.length === 7 && gb.book.bundles.length === 4, "GET /pricing/book");
    const pq = await okP("POST", "/pricing/quote", { items: [{ workspace: "fleet_ops", units: 25 }], cycle: "monthly", setup: "none" });
    assert(pq.monthly === 2934 && Array.isArray(pq.lines), "POST /pricing/quote 2934");
    r = await P("PUT", "/pricing/book", { book: broken });
    assert(r.status === 400 && Array.isArray(r.json.errors), "PUT invalid book 400 with errors");
    assert(gb.book.bundles.every((b) => b.includes && typeof b.includes === "object"), "GET /pricing/book: every known bundle carries includes (stored book upgraded on read)");
    const etmsReq = { bundle: "corporate_etms", items: [{ workspace: "corporate_live", units: 2500 }] };
    const etms = await okP("POST", "/pricing/quote", etmsReq);
    const etmsBundle = gb.book.bundles.find((b) => b.key === "corporate_etms");
    assert(etms.monthly === pricebook.quote(gb.book, etmsReq).monthly && etms.monthly > etmsBundle.base_monthly, `POST /pricing/quote: ETMS bundle bills employees above the includes (${etms.monthly})`);
    r = await P("POST", "/pricing/quote", { items: [{ workspace: "fleet_ops", units: 2000000 }] });
    assert(r.status === 400 && r.json.message === "Units must be 1,000,000 or fewer", "POST /pricing/quote unit cap 400");
    const noSlab = JSON.parse(JSON.stringify(book)); delete noSlab.bundles[0].slab_from;
    r = await P("PUT", "/pricing/book", { book: noSlab });
    assert(r.status === 400 && /slab_from/.test(r.json.message), "PUT a bundle without slab_from or slabs refused");
    console.log("  ✓ pricing endpoints");

    // ── LOW 6: ids and plain errors ─────────────────────────────────────────
    for (const [m, p] of [["GET", "/sales/leads/abc"], ["GET", "/sales/leads/0"], ["PATCH", "/sales/leads/1.5"], ["GET", "/tenants/1abc/onboarding"],
      ["POST", "/tenants/-3/trial/convert"], ["GET", "/tenants/abc"], ["GET", "/invoices/x1"], ["PATCH", "/site-keys/xyz"], ["DELETE", "/tenants/1/site-keys/0"],
      ["GET", "/tenants/99999999999/demo"]]) {
      r = await P(m, p, m === "GET" || m === "DELETE" ? null : {});
      assert(r.status === 404 && r.json.ok === false && !/sql|sequelize|ER_|syntax/i.test(r.json.message || ""), `${m} ${p} -> plain 404 (${r.status} ${r.json.message})`);
    }
    {
      const mini = express();
      mini.get("/boom", control.wrap(async () => { throw new Error("ER_PARSE_ERROR: You have an error in your SQL syntax near 'secret'"); }));
      mini.get("/four", control.wrap(async () => { const e = new Error("Choose a plan that exists"); e.status = 400; throw e; }));
      const ms = mini.listen(0);
      const origErr = console.error; console.error = () => {};
      try {
        const b1 = await fetch(`http://127.0.0.1:${ms.address().port}/boom`).then(async (x) => ({ status: x.status, json: await x.json() }));
        assert(b1.status === 500 && b1.json.message === "Something went wrong. Try again, and tell the platform team if it keeps happening." && !/SQL/.test(JSON.stringify(b1.json)), "wrap: unknown error is a plain 500, no SQL text");
        const b2 = await fetch(`http://127.0.0.1:${ms.address().port}/four`).then(async (x) => ({ status: x.status, json: await x.json() }));
        assert(b2.status === 400 && b2.json.message === "Choose a plan that exists", "wrap: a deliberate 4xx keeps its plain message");
      } finally { console.error = origErr; ms.close(); }
    }
    console.log("  ✓ id validation and plain errors");

    // ── 3. leads ────────────────────────────────────────────────────────────
    r = await P("POST", "/sales/leads", { contact_name: "Nobody" });
    assert(r.status === 400, "lead without company refused");
    const L1 = (await okP("POST", "/sales/leads", { company: `CC Test Travels ${RUN}`, contact_name: "Ravi Desai", phone: "9825011111", city: "Ahmedabad", fleet_size: 25, segment: "taxi", workspaces: ["fleet_ops", "finance"], source: "website" })).lead;
    created.leads.push(L1.id);
    assert(L1.stage === "new" && L1.workspaces.length === 2, "lead created in New");
    let list = await okP("GET", `/sales/leads?q=${encodeURIComponent("CC Test Travels " + RUN)}`);
    assert(list.leads.some((l) => l.id === L1.id), "lead search by q");
    let up = await okP("PATCH", `/sales/leads/${L1.id}`, { stage: "contacted", next_action: "Send demo link", next_action_at: new Date(Date.now() - 3600e3).toISOString() });
    assert(up.lead.stage === "contacted", "stage moved");
    r = await P("PATCH", `/sales/leads/${L1.id}`, { stage: "lost" });
    assert(r.status === 400 && /lost_reason/.test(r.json.message), "lost without reason refused");
    r = await P("PATCH", `/sales/leads/${L1.id}`, { segment: "spaceship" });
    assert(r.status === 400, "bad segment refused");
    const act = await okP("POST", `/sales/leads/${L1.id}/activities`, { kind: "call", summary: "Spoke to Ravi, wants a demo", outcome: "positive" });
    assert(act.activity.kind === "call" && act.lead.last_activity_at, "activity logged, last_activity_at set");
    r = await P("POST", `/sales/leads/${L1.id}/activities`, { kind: "telepathy", summary: "x" });
    assert(r.status === 400, "bad activity kind refused");
    const lq = await okP("POST", `/sales/leads/${L1.id}/quote`, { items: [{ workspace: "fleet_ops", units: 25 }] });
    assert(lq.quote.monthly === 2934 && lq.lead.value_monthly === 2934 && lq.lead.quote.monthly === 2934, "lead quote stored, value_monthly set");
    let det = await okP("GET", `/sales/leads/${L1.id}`);
    const stageActs = det.activities.filter((a) => a.kind === "stage");
    assert(stageActs.some((a) => a.meta && a.meta.from === "new" && a.meta.to === "contacted"), "stage change logged automatically");
    const board = await okP("GET", "/sales/board");
    assert(board.stages.length === 7 && board.stages.find((s) => s.key === "contacted").leads.some((l) => l.id === L1.id), "board groups by stage");
    const L2 = (await okP("POST", "/sales/leads", { company: `CC Lost Co ${RUN}` })).lead;
    created.leads.push(L2.id);
    // LOW 7: the effective lost_reason is worked out before any write
    await okP("PATCH", `/sales/leads/${L2.id}`, { lost_reason: "Old reason" });
    r = await P("PATCH", `/sales/leads/${L2.id}`, { stage: "lost", lost_reason: "", notes: "must not be saved" });
    let l2row = await models.platform_leads.findByPk(L2.id);
    assert(r.status === 400 && l2row.stage === "new" && !l2row.notes && l2row.lost_reason === "Old reason", "lost with the reason being cleared: refused, nothing written");
    up = await okP("PATCH", `/sales/leads/${L2.id}`, { stage: "lost", notes: "uses the saved reason" });
    assert(up.lead.stage === "lost" && up.lead.lost_reason === "Old reason" && up.lead.notes === "uses the saved reason", "moving to lost with the saved reason, notes saved together");
    r = await P("PATCH", `/sales/leads/${L2.id}`, { lost_reason: "  " });
    l2row = await models.platform_leads.findByPk(L2.id);
    assert(r.status === 400 && l2row.lost_reason === "Old reason", "a lost lead cannot have its reason blanked");
    up = await okP("PATCH", `/sales/leads/${L2.id}`, { stage: "contacted" });
    up = await okP("PATCH", `/sales/leads/${L2.id}`, { stage: "lost", lost_reason: "Went with a competitor" });
    assert(up.lead.stage === "lost" && up.lead.lost_reason === "Went with a competitor", "lost with reason ok");
    await okP("DELETE", `/sales/leads/${L2.id}`);
    assert(!(await models.platform_leads.findByPk(L2.id)) && !(await models.platform_lead_activities.count({ where: { lead_id: L2.id } })), "lead without tenant deleted with its activities");
    console.log("  ✓ leads");

    // ── 4. start-trial ──────────────────────────────────────────────────────
    r = await P("POST", `/sales/leads/${L1.id}/start-trial`, { slug: SLUG, admin_name: "Ravi Desai" });
    assert(r.status === 400 && /email/.test(r.json.message), "start-trial needs the admin email");
    // LOW 1: a claim in progress (tenant_id 0) refuses a second start
    await models.platform_leads.update({ tenant_id: 0 }, { where: { id: L1.id } });
    r = await P("POST", `/sales/leads/${L1.id}/start-trial`, { slug: SLUG, admin_name: "Ravi Desai", admin_email: ADMIN_EMAIL });
    assert(r.status === 409 && r.json.message === "A trial is already being started for this lead", "claimed lead refuses a second start-trial");
    r = await P("DELETE", `/sales/leads/${L1.id}`);
    assert(r.status === 409, "a lead being claimed cannot be deleted");
    await models.platform_leads.update({ tenant_id: null }, { where: { id: L1.id } });
    // two identical clicks at once: exactly one tenant
    const body1 = { slug: SLUG, admin_name: "Ravi Desai", admin_email: ADMIN_EMAIL, demo_data: true };
    const race = await Promise.all([P("POST", `/sales/leads/${L1.id}/start-trial`, body1), P("POST", `/sales/leads/${L1.id}/start-trial`, body1)]);
    const won = race.filter((x) => x.status === 200), lost = race.filter((x) => x.status !== 200);
    for (const w of won) if (w.json.tenant_id) created.tenants.push(w.json.tenant_id);
    assert(won.length === 1 && lost.length === 1 && lost[0].status === 409
      && ["A trial is already being started for this lead", "This lead already has a tenant. Open the customer instead."].includes(lost[0].json.message),
      `double start-trial: one tenant, one plain 409 (${race.map((x) => x.status).join("/")} ${lost[0]?.json?.message})`);
    assert(await models.tenants.count({ where: { slug: SLUG } }) === 1, "only one tenant created by the race");
    const st = won[0].json;
    assert(st.slug === SLUG && st.admin_email === ADMIN_EMAIL && typeof st.temp_password === "string" && st.temp_password.length >= 16, "start-trial returns tenant, admin, one-time password");
    const T = await models.tenants.findByPk(st.tenant_id);
    const sub = await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id } });
    assert(T && sub.account_type === "trial" && sub.status === "trial" && sub.lead_id === L1.id, "subscription is a trial linked to the lead");
    const dl = Math.ceil((new Date(sub.trial_ends_at) - Date.now()) / 864e5);
    assert(dl === 14, `trial ends in 14 days (${dl})`);
    assert(T.workspaces.includes("fleet_ops") && T.workspaces.includes("finance") && T.workspaces.includes("enterprise_core"), "workspaces from the lead + enterprise core");
    const ctx = await require("./services/subscription").loadContext(T.id);
    assert(require("./services/subscription").resolveEntitlements(ctx.plan, ctx.sub, ctx.entitlementRows).workspaces.includes("finance"), "billing engine resolves the trial's own workspaces");
    const adm = await models.admin_users.findOne({ where: { email: ADMIN_EMAIL } });
    assert(adm && adm.tenant_id === T.id && adm.role_key === "super" && adm.password_hash !== st.temp_password && bcrypt.compareSync(st.temp_password, adm.password_hash), "first admin stored with a bcrypt hash only");
    assert(await models.roles.count({ where: { tenant_id: T.id, key: "super", is_admin: 1 } }) === 1, "super role seeded");
    const nT = await models.notif_templates.count({ where: { tenant_id: T.id } });
    const nR = await models.notif_rules.count({ where: { tenant_id: T.id } });
    const nP = await models.notif_providers.count({ where: { tenant_id: T.id } });
    const refT = new Set(require("./services/notify/templates-default").all().map((d) => `${d.event_key}|${d.channel}|${d.name}`)).size;
    assert(nT > 50 && nT === refT && nR > 50 && nP === 4, `notify seeded like migrate-notify does (${nT} templates of ${refT} defaults, ${nR} rules, ${nP} providers)`);
    assert(await models.entitlements.count({ where: { tenant_id: T.id } }) > 0, "entitlements seeded");
    const audit = await models.billing_audit.findOne({ where: { tenant_id: T.id, field: "tenant_created" } });
    assert(audit, "tenant creation audit row written (field set)");
    const batches = await models.demo_batches.findAll({ where: { tenant_id: T.id } });
    assert(batches.length === 1 && batches[0].counts.fleet_vehicles === 8 && batches[0].counts.drivers === 8 && batches[0].counts.trip_bookings_offline === 10, "demo batch recorded");
    det = await okP("GET", `/sales/leads/${L1.id}`);
    assert(det.lead.stage === "trial" && det.lead.tenant_id === T.id && det.tenant.slug === SLUG, "lead moved to trial and linked");
    r = await P("POST", `/sales/leads/${L1.id}/start-trial`, { slug: SLUG + "x", admin_email: "x" + ADMIN_EMAIL });
    assert(r.status === 409, "second trial on the same lead refused");
    // validation before any write: an email already in use must not leave a tenant behind
    const L3 = (await okP("POST", "/sales/leads", { company: `CC Dup ${RUN}` })).lead;
    created.leads.push(L3.id);
    r = await P("POST", `/sales/leads/${L3.id}/start-trial`, { slug: SLUG + "-dup", admin_email: ADMIN_EMAIL });
    assert(r.status === 409 && !(await models.tenants.findOne({ where: { slug: SLUG + "-dup" } })), "duplicate admin email refused before any write");
    assert((await models.platform_leads.findByPk(L3.id)).tenant_id === null, "a failed start-trial releases its claim on the lead");
    r = await P("POST", "/tenants", { name: "CC Short Pw", slug: SLUG + "-pw", plan_key: "trial", admin_email: `pw.${RUN}@test.local`, admin_password: "short" });
    assert(r.status === 400 && !(await models.tenants.findOne({ where: { slug: SLUG + "-pw" } })), "POST /tenants: short password refused and no tenant created");
    if (sequelize.getDialect() === "mysql") assert(T.id >= TEST_TENANT_IDS[0] && T.id <= TEST_TENANT_IDS[1], `test tenant id ${T.id} is inside ${TEST_TENANT_IDS.join(" to ")}`);

    // Review 2 L1: a stale claim (older than 10 minutes) can be taken over. If
    // linking the lead fails after the tenant is made, the one-time password
    // still comes back, the claim is released, and start-trial again links
    // that tenant instead of making a second one.
    const L4 = (await okP("POST", "/sales/leads", { company: `CC Stale Claim ${RUN}` })).lead;
    created.leads.push(L4.id);
    await models.platform_leads.update({ tenant_id: 0, updated_at: new Date(Date.now() - 11 * 60e3) }, { where: { id: L4.id } });
    const LM = models.platform_leads;
    const ownUpdate = Object.prototype.hasOwnProperty.call(LM, "update");
    const realUpdate = LM.update;
    let failedLinks = 0;
    LM.update = function (values, opts) {
      if (values && Number(values.tenant_id) > 0 && opts?.where?.tenant_id === 0 && opts?.where?.id === L4.id && !failedLinks) {
        failedLinks++;
        return Promise.reject(new Error("simulated failure while linking the lead"));
      }
      return realUpdate.apply(this, arguments);
    };
    const errLines = [];
    const realError = console.error;
    console.error = (...a) => errLines.push(a.join(" "));
    try {
      r = await P("POST", `/sales/leads/${L4.id}/start-trial`, { slug: SLUG + "-stale", admin_email: STALE_EMAIL, demo_data: false });
    } finally {
      if (ownUpdate) LM.update = realUpdate; else delete LM.update;
      console.error = realError;
    }
    if (r.json.tenant_id) created.tenants.push(r.json.tenant_id);
    const staleTid = r.json.tenant_id;
    assert(r.status === 200 && staleTid && failedLinks === 1 && typeof r.json.temp_password === "string" && r.json.lead_linked === false && /Start trial on this lead again/.test(r.json.warning || ""),
      `stale claim taken over; a failed link still returns the one-time password with a plain warning (${r.status} ${r.json.message || r.json.warning})`);
    assert(errLines.some((l) => /linking the lead failed/.test(l) && l.includes(`tenant ${staleTid}`)), "the failed link is logged with the new tenant id");
    let l4row = await models.platform_leads.findByPk(L4.id);
    assert(l4row.tenant_id === null, "the claim is released when linking fails");
    // even if the release had failed too (a fresh claim left behind), start-trial links the tenant made for the lead
    await models.platform_leads.update({ tenant_id: 0, updated_at: new Date() }, { where: { id: L4.id } });
    const realWarn = console.warn; console.warn = () => {};
    try { r = await P("POST", `/sales/leads/${L4.id}/start-trial`, { slug: SLUG + "-stale2", admin_email: "x" + STALE_EMAIL, demo_data: false }); }
    finally { console.warn = realWarn; }
    l4row = await models.platform_leads.findByPk(L4.id);
    assert(r.status === 409 && r.json.message === HAS_TENANT_MSG && l4row.tenant_id === staleTid && !(await models.tenants.findOne({ where: { slug: SLUG + "-stale2" } })),
      `start-trial again links the tenant already made and makes no second one (${r.status} ${r.json.message})`);
    assert(await models.tenants.count({ where: { slug: SLUG + "-stale" } }) === 1, "exactly one tenant for the stale-claim lead");
    if (sequelize.getDialect() === "mysql") assert(staleTid >= TEST_TENANT_IDS[0] && staleTid <= TEST_TENANT_IDS[1], `second test tenant id ${staleTid} is inside the test block`);
    // a fresh claim with no tenant made yet keeps its 409; a stale one can be deleted
    const L5 = (await okP("POST", "/sales/leads", { company: `CC Stale Delete ${RUN}` })).lead;
    created.leads.push(L5.id);
    await models.platform_leads.update({ tenant_id: 0, updated_at: new Date() }, { where: { id: L5.id } });
    r = await P("POST", `/sales/leads/${L5.id}/start-trial`, { slug: SLUG + "-fresh", admin_email: "fresh" + STALE_EMAIL });
    assert(r.status === 409 && r.json.message === "A trial is already being started for this lead", "a claim in progress still refuses a second start-trial");
    r = await P("DELETE", `/sales/leads/${L5.id}`);
    assert(r.status === 409 && (await models.platform_leads.findByPk(L5.id)), "a claim in progress cannot be deleted");
    await models.platform_leads.update({ tenant_id: 0, updated_at: new Date(Date.now() - 11 * 60e3) }, { where: { id: L5.id } });
    r = await P("DELETE", `/sales/leads/${L5.id}`);
    assert(r.status === 200 && !(await models.platform_leads.findByPk(L5.id)), "a lead holding a stale claim (and no tenant) can be deleted");
    console.log("  ✓ start-trial");

    // ── 5. home, tenants list, onboarding, integrations ────────────────────
    const home = await okP("GET", "/home");
    for (const k of ["mrr", "arr", "paying", "trials_active", "trials_ending_7d", "pipeline_value", "won_this_month", "won_mrr_this_month", "leads_this_month", "conversion_pct"]) assert(typeof home.kpis[k] === "number", `kpis.${k} is a number`);
    for (const k of ["funnel", "follow_ups_due", "trials_ending", "onboarding_stuck", "unpaid_invoices"]) assert(Array.isArray(home[k]), `${k} is a list`);
    assert(home.funnel.length === 7 && home.kpis.trials_active >= 1 && home.kpis.paying >= 1, "funnel 7 stages, trials and paying counted");
    const tl = await okP("GET", "/tenants");
    const row = tl.tenants.find((t) => t.id === T.id);
    assert(row && row.account_type === "trial" && row.trial_days_left === 14 && row.lead_id === L1.id && typeof row.onboarding_progress === "number", "GET /tenants rows carry the new fields");
    const pul = tl.tenants.find((t) => t.id === 1);
    assert(!pul || (pul.account_type === "paying" && pul.name), "existing tenant reads as paying");
    // LOW 11: batched reads must agree with the per-tenant functions
    for (const t of tl.tenants) {
      const one = await require("./services/tenant-onboard").computeOnboarding(t.id).catch(() => null);
      assert(t.onboarding_progress === (one ? one.progress : null), `batched onboarding progress = computeOnboarding for tenant ${t.id} (${t.onboarding_progress} vs ${one && one.progress})`);
    }
    const ids = tl.tenants.map((t) => t.id);
    const mb = await control.metersByTenant(ids);
    for (const id of ids) assert(JSON.stringify(mb[id]) === JSON.stringify(await S.readMeters(id)), `batched meters = readMeters for tenant ${id}`);
    const hsub = await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id } });
    const om = await control.onboardingMany([T], { [T.id]: hsub });
    const oc = await require("./services/tenant-onboard").computeOnboarding(T.id, hsub);
    assert(om[T.id].progress === oc.progress && om[T.id].started_at === oc.started_at, "onboardingMany progress and started_at match");
    let ob = await okP("GET", `/tenants/${T.id}/onboarding`);
    const step = (k) => ob.steps.find((s) => s.key === k);
    assert(ob.steps.length === 13 && !step("demo_cleared").done && !step("first_vehicle").done && !step("live").done, "onboarding: demo rows do not count as the customer's own");
    ob = await okP("PATCH", `/tenants/${T.id}/onboarding`, { owner: "staff@zeniafleets.test", notes: "Kickoff done", go_live_target: "2026-11-01" });
    assert(ob.owner === "staff@zeniafleets.test" && ob.notes === "Kickoff done", "onboarding fields saved");
    const integ = await okP("GET", `/tenants/${T.id}/integrations`);
    assert(integ.items.length === 9 && integ.items.every((i) => ["ok", "warn", "off"].includes(i.status)), "integrations: 9 items with a status");
    console.log("  ✓ home, tenants, onboarding, integrations");

    // ── 6. demo delete removes exactly the batch rows ──────────────────────
    const recorded = batches[0].rows;
    const vt = await models.vehicle_types.findOne();
    const real = await models.fleet_vehicles.create({ tenant_id: T.id, registration_number: `GJ01ZZ${String(Date.now()).slice(-4)}`, vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available" });
    r = await P("POST", `/tenants/1/demo`, { workspaces: ["fleet_ops"] });
    assert(r.status === 409 && /paying/.test(r.json.message), "demo refused for a paying customer without force");
    const gd = await okP("GET", `/tenants/${T.id}/demo`);
    assert(gd.batches.length === 1, "GET demo lists the batch");
    // Review 2 L3: the reference check runs inside the removal's transaction,
    // and the batches are read with a row lock. Every count it makes for this
    // tenant, and the batch read, are watched during the DELETE.
    const watched = [];
    const unwatch = [];
    const watch = (M, name, method) => {
      const own = Object.prototype.hasOwnProperty.call(M, method);
      const real = M[method];
      M[method] = function (opts) {
        if (opts?.where?.tenant_id === T.id) watched.push({ name, method, tx: !!opts.transaction, lock: !!opts.lock });
        return real.apply(this, arguments);
      };
      unwatch.push(() => { if (own) M[method] = real; else delete M[method]; });
    };
    for (const [name, M] of Object.entries(models)) if (M && typeof M.count === "function") watch(M, name, "count");
    watch(models.demo_batches, "demo_batches", "findAll");
    let del;
    try { del = await okP("DELETE", `/tenants/${T.id}/demo`); } finally { for (const u of unwatch) u(); }
    assert(del.batches === 1, "demo delete reports one batch");
    const refCounts = watched.filter((w) => w.method === "count");
    const batchRead = watched.find((w) => w.name === "demo_batches" && w.method === "findAll");
    assert(refCounts.length > 0 && refCounts.every((w) => w.tx), `demo removal: all ${refCounts.length} reference counts ran inside the transaction`);
    assert(batchRead && batchRead.tx && batchRead.lock, "demo removal: the batches are read inside the transaction with a row lock");
    for (const [m, ids] of Object.entries(recorded)) {
      const left = await models[m].count({ where: { id: ids } });
      assert(left === 0, `${m}: all ${ids.length} demo rows removed (${left} left)`);
    }
    assert(await models.fleet_vehicles.findByPk(real.id), "a row the customer added survives the demo removal");
    assert(await models.demo_batches.count({ where: { tenant_id: T.id } }) === 0, "batch rows removed");
    const sd = await okP("POST", `/tenants/${T.id}/demo`, { workspaces: ["vehicle_rental", "corporate", "gov_contracts"] });
    assert(sd.batch && sd.batch.counts.rental_bookings === 6 && sd.batch.counts.corporate_trips === 4 && sd.skipped.some((s) => s.workspace === "gov_contracts"), "rental + corporate seeded, gov reported as not available");
    const recorded2 = (await models.demo_batches.findByPk(sd.batch.id)).rows;
    await okP("DELETE", `/tenants/${T.id}/demo`);
    for (const [m, ids] of Object.entries(recorded2)) assert(await models[m].count({ where: { id: ids } }) === 0, `${m}: second batch removed`);
    ob = await okP("GET", `/tenants/${T.id}/onboarding`);
    assert(ob.steps.find((s) => s.key === "demo_cleared").done && ob.steps.find((s) => s.key === "first_vehicle").done, "onboarding sees demo cleared and the real vehicle");
    console.log("  ✓ demo seed and delete");

    // ── 7. site keys ────────────────────────────────────────────────────────
    r = await P("POST", `/tenants/${T.id}/site-keys`, { label: "Main site", allowed_origins: ["ftp://abc.test"] });
    assert(r.status === 400, "non-web origin refused");
    r = await P("POST", `/tenants/${T.id}/site-keys`, { label: "Main site", allowed_origins: ["https://abc-travels.test/contact"] });
    assert(r.status === 400, "origin with a path refused");
    // LOW 8: http only for a site on this computer
    r = await P("POST", `/tenants/${T.id}/site-keys`, { label: "Main site", allowed_origins: ["http://abc-travels.test"] });
    assert(r.status === 400 && /https:\/\//.test(r.json.message) && /localhost/.test(r.json.message), "http origin refused, message says https");
    assert(control.cleanOrigins(["http://localhost:5173", "http://127.0.0.1:8080/"]).join(" ") === "http://localhost:5173 http://127.0.0.1:8080", "http://localhost and http://127.0.0.1 allowed");
    let oerr = null; try { control.cleanOrigins(["http://10.0.0.5"]); } catch (e) { oerr = e; }
    assert(oerr && oerr.status === 400, "http on any other host refused");
    // M5: production without PUBLIC_API_URL refuses to make keys.
    // Review 2 L4: listing still works then, with no snippet and a plain note.
    const envBefore = { NODE_ENV: process.env.NODE_ENV, PUBLIC_API_URL: process.env.PUBLIC_API_URL };
    const setEnv = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
    try {
      setEnv("NODE_ENV", "production"); setEnv("PUBLIC_API_URL", undefined);
      r = await P("POST", `/tenants/${T.id}/site-keys`, { label: "Main site", allowed_origins: [ORIGIN_OK] });
      assert(r.status === 409 && r.json.message === "Set PUBLIC_API_URL on the server before creating website keys", "production without PUBLIC_API_URL: create refused 409");
      r = await P("GET", `/tenants/${T.id}/site-keys`);
      assert(r.status === 200 && Array.isArray(r.json.keys) && r.json.keys.length === 0 && r.json.embed === null && /PUBLIC_API_URL is not set/.test(r.json.embed_note || ""),
        `production without PUBLIC_API_URL: list works, embed null with a plain note (${r.status} ${r.json.message || ""})`);
      assert(await models.tenant_site_keys.count({ where: { tenant_id: T.id } }) === 0, "no key was created");
      setEnv("PUBLIC_API_URL", "https://api.zeniafleets.test/");
      r = await P("GET", `/tenants/${T.id}/site-keys`);
      assert(r.status === 200, "production with PUBLIC_API_URL lists keys");
    } finally { setEnv("NODE_ENV", envBefore.NODE_ENV); setEnv("PUBLIC_API_URL", envBefore.PUBLIC_API_URL); }
    const sk = (await okP("POST", `/tenants/${T.id}/site-keys`, { label: "Main site", allowed_origins: [ORIGIN_OK + "/"] })).key;
    assert(/^zf_pk_[0-9a-f]{24}$/.test(sk.public_key) && sk.allowed_origins[0] === ORIGIN_OK && sk.embed.includes(sk.public_key), "site key created, origin normalised, embed returned");
    const gk = await okP("GET", `/tenants/${T.id}/site-keys`);
    assert(gk.keys.length === 1 && gk.embed.includes("zf-enquiry"), "site keys listed with embed");
    {
      // L4: with keys saved and PUBLIC_API_URL unset in production, staff can
      // still list, switch off and delete them; only the snippet is missing
      const spare = (await okP("POST", `/tenants/${T.id}/site-keys`, { label: "Spare", allowed_origins: [ORIGIN_OK] })).key;
      try {
        setEnv("NODE_ENV", "production"); setEnv("PUBLIC_API_URL", undefined);
        r = await P("GET", `/tenants/${T.id}/site-keys`);
        assert(r.status === 200 && r.json.keys.length === 2 && r.json.keys.every((k) => k.embed === null) && r.json.embed === null && r.json.embed_note,
          `list without PUBLIC_API_URL: both keys, no snippets, a note (${r.status})`);
        r = await P("PATCH", `/site-keys/${spare.id}`, { active: false });
        assert(r.status === 200 && r.json.key.active === false && r.json.key.embed === null, "switching a key off works without PUBLIC_API_URL");
        r = await P("DELETE", `/tenants/${T.id}/site-keys/${spare.id}`);
        assert(r.status === 200 && !(await models.tenant_site_keys.findByPk(spare.id)), "deleting a key works without PUBLIC_API_URL");
        r = await P("POST", `/tenants/${T.id}/site-keys`, { label: "Another", allowed_origins: [ORIGIN_OK] });
        assert(r.status === 409, "creating a key still needs PUBLIC_API_URL");
      } finally { setEnv("NODE_ENV", envBefore.NODE_ENV); setEnv("PUBLIC_API_URL", envBefore.PUBLIC_API_URL); }
      assert(Number((await models.tenant_site_keys.findByPk(sk.id)).active) === 1, "the main key is untouched");
    }
    {
      const before = process.env.PUBLIC_API_URL;
      process.env.PUBLIC_API_URL = "https://api.zeniafleets.test/v1/";
      try {
        const gk2 = await okP("GET", `/tenants/${T.id}/site-keys`);
        assert(gk2.embed.includes(`src="https://api.zeniafleets.test/v1/widget/v1/enquiry.js?key=${sk.public_key}"`) && gk2.keys[0].embed === gk2.embed, "embed points at PUBLIC_API_URL, normalised");
      } finally { if (before === undefined) delete process.env.PUBLIC_API_URL; else process.env.PUBLIC_API_URL = before; }
    }
    const enquiry = { name: "Meena Joshi", phone: "9876501234", city: "Vadodara", message: "Need an Innova for 2 days" };
    r = await raw("POST", "/intake/v1/inquiry", { ...enquiry, site_key: sk.public_key }, { Origin: ORIGIN_BAD });
    assert(r.status === 403, `wrong origin refused (${r.status})`);
    r = await raw("POST", "/intake/v1/inquiry", { ...enquiry, site_key: sk.public_key });
    assert(r.status === 403, "no origin refused");
    r = await raw("POST", "/intake/v1/inquiry", { ...enquiry, site_key: "zf_pk_000000000000000000000000" }, { Origin: ORIGIN_OK });
    assert(r.status === 403, "unknown key refused");
    r = await raw("POST", `/intake/v1/inquiry?site_key=${sk.public_key}`, enquiry, { Origin: ORIGIN_OK });
    assert(r.status === 200 && r.json.ok && r.json.stored_in === "visitors", `allowed origin accepted into Fleet Ops visitors (${r.status} ${r.json.message})`);
    assert(r.headers.get("access-control-allow-origin") === ORIGIN_OK, "CORS allows the key's origin");
    const vis = await models.trip_bookings_offline_visitor.findByPk(r.json.enquiry_id);
    assert(vis && vis.tenant_id === T.id && vis.phone_number === "9876501234" && vis.pickup_city === "Vadodara", "enquiry stored for the key's tenant");
    let keyRow = await models.tenant_site_keys.findByPk(sk.id);
    assert(keyRow.uses === 1 && keyRow.last_used_at, "key use counted");
    r = await raw("POST", "/intake/v1/inquiry", { ...enquiry, site_key: sk.public_key, tenant_id: 1 }, { Origin: ORIGIN_OK, "X-Site-Key": sk.public_key });
    assert(r.status === 200 && r.json.duplicate, "repeat within 10 minutes is the same lead; tenant_id in the body is ignored");
    r = await raw("OPTIONS", `/intake/v1/inquiry?site_key=${sk.public_key}`, null, { Origin: ORIGIN_OK, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" });
    assert(r.status === 204 && r.headers.get("access-control-allow-origin") === ORIGIN_OK, "preflight from the allowed origin");
    r = await raw("OPTIONS", `/intake/v1/inquiry?site_key=${sk.public_key}`, null, { Origin: ORIGIN_BAD, "Access-Control-Request-Method": "POST" });
    assert(r.status === 403 && !r.headers.get("access-control-allow-origin"), "preflight from another origin refused");
    r = await raw("GET", `/widget/v1/enquiry.js?key=${sk.public_key}`);
    assert(r.status === 200 && /javascript/.test(r.headers.get("content-type")) && r.json.text.includes(sk.public_key) && r.json.text.includes("zf-enquiry") && r.json.text.includes("/intake/v1/inquiry"), "widget script served");
    r = await raw("GET", "/widget/v1/enquiry.js?key=zf_pk_bad");
    assert(r.status === 404, "widget refuses a bad key");
    await okP("PATCH", `/site-keys/${sk.id}`, { active: false });
    r = await raw("POST", `/intake/v1/inquiry?site_key=${sk.public_key}`, { ...enquiry, phone: "9876509999" }, { Origin: ORIGIN_OK });
    assert(r.status === 403, "switched-off key refused");
    r = await raw("POST", "/intake/v1/inquiry", { ...enquiry, tenant: T.slug, phone: "9876508888" });
    assert(r.status === 404, "no key: today's behaviour (tenant without vehicle_rental refused)");
    await okP("DELETE", `/site-keys/${sk.id}`);
    assert(!(await models.tenant_site_keys.findByPk(sk.id)), "site key deleted");
    console.log("  ✓ site keys and widget");

    // ── 8. tenant self-grant is now a request ──────────────────────────────
    STUB_TID = T.id; STUB_ADMIN_ID = adm.id;
    const wsBefore = JSON.stringify((await models.tenants.findByPk(T.id)).workspaces);
    const entBefore = JSON.stringify((await models.entitlements.findAll({ where: { tenant_id: T.id }, order: [["id", "ASC"]], raw: true })).map((e) => [e.module_key, e.enabled]));
    const cabsBefore = (await models.tenants.findByPk(T.id)).cabs_limit;
    r = await raw("PATCH", "/t/core/subscription/workspaces", { key: "gov_contracts", on: true });
    assert(r.status === 202 && /sent to ZeniaFleets/.test(r.json.message), `workspace self-grant is 202 (${r.status})`);
    r = await raw("PATCH", "/t/core/subscription/modules", { module_key: "fin.gst", on: true });
    assert(r.status === 202, "module self-grant is 202");
    r = await raw("PATCH", "/t/core/subscription/cabs", { add: 50 });
    assert(r.status === 202, "cab top-up is 202");
    const tAfter = await models.tenants.findByPk(T.id);
    assert(JSON.stringify(tAfter.workspaces) === wsBefore && tAfter.cabs_limit === cabsBefore, "workspaces and cab limit unchanged");
    const entAfter = JSON.stringify((await models.entitlements.findAll({ where: { tenant_id: T.id }, order: [["id", "ASC"]], raw: true })).map((e) => [e.module_key, e.enabled]));
    assert(entAfter === entBefore, "entitlements unchanged");
    const reqActs = await models.platform_lead_activities.count({ where: { lead_id: L1.id, summary: { [Op.like]: "Upgrade request%" } } });
    assert(reqActs === 3, `requests appended to the tenant's open lead (${reqActs})`);
    // LOW 13: at most 5 upgrade requests per tenant per hour
    r = await raw("PATCH", "/t/core/subscription/workspaces", { key: "corporate", on: true });
    assert(r.status === 202, "4th request accepted");
    r = await raw("PATCH", "/t/core/subscription/cabs", { add: 10 });
    assert(r.status === 202, "5th request accepted");
    r = await raw("PATCH", "/t/core/subscription/modules", { module_key: "fin.gst", on: true });
    assert(r.status === 429 && /5 upgrade requests/.test(r.json.message), `6th request in the hour refused 429 (${r.status})`);
    const reqActs2 = await models.platform_lead_activities.count({ where: { lead_id: L1.id, summary: { [Op.like]: "Upgrade request%" } } });
    assert(reqActs2 === 5, `the refused request was not recorded (${reqActs2})`);
    r = await raw("GET", "/t/core/subscription");
    assert(r.status === 200 && r.json.ok, "GET /core/subscription still works");
    console.log("  ✓ self-grant is a request");

    // ── 9. secret_env allowlist ─────────────────────────────────────────────
    for (const bad of ["JWT_SECRET", "DB_PASS", "RAZORPAY_KEY_SECRET", "AWS_SECRET_ACCESS_KEY", "NOTIFY_SECRET_KEY", "MY_SECRET"]) {
      r = await raw("PUT", "/t/notify/providers/email", { secret_env: bad });
      assert(r.status === 400, `secret_env ${bad} refused (${r.status})`);
    }
    // C1: a trial tenant cannot borrow the server's SMTP password; it pastes its own
    r = await raw("PUT", "/t/notify/providers/email", { secret_env: "SMTP_PASSWORD" });
    assert(r.status === 400 && /paste your own/i.test(r.json.message || ""), `SMTP_PASSWORD refused for a non-platform tenant (${r.status} ${r.json.message})`);
    const secretbox = require("./services/notify/secretbox");
    assert(secretbox.credentialFor({ secret_env: "JWT_SECRET" }).source === "blocked", "a stored disallowed name never resolves");
    assert(secretbox.allowedSecretEnv("ZENIACHAT_API_KEY") && secretbox.allowedSecretEnv("TWOFACTOR_API_KEY"), "existing seeded names still allowed");
    console.log("  ✓ secret_env allowlist");

    // ── 10. trial ops + suspended sign-in ──────────────────────────────────
    const ext = await okP("POST", `/tenants/${T.id}/trial/extend`, { days: 7 });
    assert(ext.trial_days_left === 21, `trial extended to 21 days (${ext.trial_days_left})`);
    r = await P("POST", `/tenants/${T.id}/trial/extend`, { days: 0 });
    assert(r.status === 400, "extend by 0 refused");
    r = await P("PATCH", `/tenants/${T.id}/account`, { account_type: "gold" });
    assert(r.status === 400, "bad account type refused");

    await models.admin_users.create({ tenant_id: T.id, name: "Login Test", email: LOGIN_EMAIL, password_hash: bcrypt.hashSync(LOGIN_PASS, 8), role: "admin", role_key: "super", status: 1 });
    r = await raw("POST", "/admin/v1/auth/login", { email: LOGIN_EMAIL, password: LOGIN_PASS });
    assert(r.status === 200 && r.json.token, "trial tenant signs in");
    const TT = { Authorization: `Bearer ${r.json.token}` };
    r = await raw("GET", "/admin/v1/me", null, TT);
    assert(r.status === 200, "trial tenant token works (status now cached)");
    await okP("PATCH", `/tenants/${T.id}/account`, { status: "suspended" });
    // M6: the token issued before the suspension stops at once, inside the cache window
    r = await raw("GET", "/admin/v1/me", null, TT);
    assert(r.status === 403 && r.json.code === "TENANT_SUSPENDED" && /paused/.test(r.json.message), `suspended mid-session: existing token refused (${r.status})`);
    r = await raw("POST", "/admin/v1/auth/login", { email: LOGIN_EMAIL, password: LOGIN_PASS });
    assert(r.status === 403 && r.json.code === "TENANT_SUSPENDED", `suspended tenant refused (${r.status})`);
    // M1: a suspended trial cannot be converted
    r = await P("POST", `/tenants/${T.id}/trial/convert`, { plan_key: "growth" });
    assert(r.status === 409 && /suspended/i.test(r.json.message), "convert refused while suspended");
    const acc = await okP("PATCH", `/tenants/${T.id}/account`, { status: "active" });
    assert(acc.status === "trial", "reinstating a trial account keeps it a trial");
    r = await raw("GET", "/admin/v1/me", null, TT);
    assert(r.status === 200, "resumed: the same token works again");
    r = await raw("POST", "/admin/v1/auth/login", { email: LOGIN_EMAIL, password: LOGIN_PASS });
    assert(r.status === 200, "reinstated tenant signs in again");
    // the cache is real: a change that bypasses the Control Center waits for it
    await models.tenant_subscriptions.update({ status: "cancelled" }, { where: { tenant_id: T.id } });
    r = await raw("GET", "/admin/v1/me", null, TT);
    assert(r.status === 200, "status read from the cache inside its window");
    require("./routes/admin").forgetTenantStatus(T.id);
    r = await raw("GET", "/admin/v1/me", null, TT);
    assert(r.status === 403 && r.json.code === "TENANT_CANCELLED", "cancelled tenant token refused once the cache entry goes");
    r = await P("POST", `/tenants/${T.id}/trial/convert`, { plan_key: "growth" });
    assert(r.status === 409 && /cancelled/.test(r.json.message), "convert refused for a cancelled account");
    await models.tenant_subscriptions.update({ status: "trial" }, { where: { tenant_id: T.id } });
    require("./routes/admin").forgetTenantStatus(T.id);

    // H2 + M1 + M2: convert refusals, nothing written
    const subBefore = JSON.stringify((await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id }, raw: true })));
    for (const [body, re, what] of [
      [{}, /paying plan/, "no plan and no quote (trial plan bills nothing)"],
      [{ plan_key: "trial" }, /paying plan/, "the trial plan"],
      [{ plan_key: "custom" }, /bills nothing/, "a plan that bills nothing"],
      [{ plan_key: "no-such-plan" }, /exists/, "a plan that does not exist"],
      [{ quote: { items: [{ workspace: "fleet_ops", units: 25 }] }, plan_key: "starter" }, /cannot carry/, "a quote on a plan with a yearly discount"],
      [{ quote: { items: [{ workspace: "fleet_ops", units: 2000000 }] } }, /1,000,000/, "a quote above the unit cap"],
    ]) {
      r = await P("POST", `/tenants/${T.id}/trial/convert`, body);
      assert(r.status === 400 && re.test(r.json.message), `convert refused: ${what} (${r.status} ${r.json.message})`);
    }
    assert(JSON.stringify(await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id }, raw: true })) === subBefore, "refused conversions changed nothing");
    // plan choice rules (pure): custom preferred, never a discounted or flat plan, 400 if none
    const fakePlans = [
      { plan_key: "trial", name: "Trial", billing_mode: "flat", yearly_discount_pct: 0 },
      { plan_key: "starter", name: "Starter", billing_mode: "per_cab", yearly_discount_pct: 20 },
      { plan_key: "flat", name: "Flat", billing_mode: "flat", yearly_discount_pct: 0 },
    ];
    assert(control.pickQuotePlan(fakePlans).error && /No plan can carry/.test(control.pickQuotePlan(fakePlans).error), "no qualifying plan: plain error, nothing created");
    assert(control.pickQuotePlan([...fakePlans, { plan_key: "metered", name: "Metered", billing_mode: "hybrid", yearly_discount_pct: 0 }]).plan.plan_key === "metered", "falls back to another per-cab plan with no yearly discount");
    assert(control.pickQuotePlan([...fakePlans, { plan_key: "custom", name: "Custom", billing_mode: "hybrid", yearly_discount_pct: 10 }, { plan_key: "metered", name: "Metered", billing_mode: "per_cab", yearly_discount_pct: 0 }]).plan.plan_key === "metered", "a discounted custom plan is skipped");
    assert(!control.billsSomething({ billing_mode: "hybrid", base_price: 0, price_per_cab: 0, price_per_trip_pack: 0 }) && control.billsSomething({ billing_mode: "per_cab", base_price: 0, price_per_cab: 100 }), "billsSomething");

    // convert at the lead's saved quote: mixed Fleet Ops + Vehicle Rental
    const mixedReq = { items: [{ workspace: "fleet_ops", units: 25 }, { workspace: "vehicle_rental", units: 15 }], cycle: "monthly" };
    await okP("POST", `/sales/leads/${L1.id}/quote`, mixedReq);
    const liveBook = await pricebook.load();
    const mixed = pricebook.quote(liveBook, mixedReq);
    const wsBeforeConvert = JSON.stringify(S.resolveEntitlements(...(await (async () => { const c = await S.loadContext(T.id); return [c.plan, c.sub, c.entitlementRows]; })())).workspaces.slice().sort());

    // Review 2 H2: demo cabs must not be billed. While demo data remains,
    // convert is refused and nothing changes. Removing the demo does not lower
    // this month's peak, so convert restarts the cab meter from the real fleet.
    const period = S.periodOf();
    const cabMeter = () => models.usage_meters.findOne({ where: { tenant_id: T.id, period, metric: "cabs" } });
    const realCabs = await models.fleet_vehicles.count({ where: { tenant_id: T.id, status: 1 } });
    const demoAgain = await okP("POST", `/tenants/${T.id}/demo`, { workspaces: ["fleet_ops"] });
    const demoCabs = demoAgain.batch.counts.fleet_vehicles;
    await S.syncMetersFromMasters(T.id); // what opening the customer or issuing an invoice does
    let cm = await cabMeter();
    assert(realCabs >= 1 && demoCabs === 8 && cm.peak_value >= realCabs + demoCabs, `the trial's cab meter counted the demo cabs (peak ${cm.peak_value}, real ${realCabs})`);
    const subBeforeDemo = JSON.stringify(await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id }, raw: true }));
    const leadBeforeDemo = JSON.stringify(await models.platform_leads.findByPk(L1.id, { raw: true }));
    for (const body of [{ use_lead_quote: true }, { plan_key: "growth" }]) {
      r = await P("POST", `/tenants/${T.id}/trial/convert`, body);
      assert(r.status === 409 && r.json.message === DEMO_MSG, `convert refused while demo data remains (${r.status} ${r.json.message})`);
    }
    assert(JSON.stringify(await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id }, raw: true })) === subBeforeDemo
      && JSON.stringify(await models.platform_leads.findByPk(L1.id, { raw: true })) === leadBeforeDemo, "a convert refused for demo data changes nothing");
    await okP("DELETE", `/tenants/${T.id}/demo`);
    await S.syncMetersFromMasters(T.id);
    cm = await cabMeter();
    assert(cm.current_value === realCabs && cm.peak_value >= realCabs + demoCabs, "after removing the demo the peak still holds the demo cabs (this is what convert must undo)");

    const conv = await okP("POST", `/tenants/${T.id}/trial/convert`, { use_lead_quote: true });
    cm = await cabMeter();
    assert(cm.current_value === realCabs && cm.peak_value === realCabs && conv.cab_meter && conv.cab_meter.cabs === realCabs && conv.cab_meter.reset === true && conv.cab_meter.period === period,
      `convert restarts this month's cab meter from the real fleet (${cm.current_value}/${cm.peak_value}, real ${realCabs})`);
    assert(await models.billing_audit.count({ where: { tenant_id: T.id, field: "cab_meter_reset" } }) === 1, "the cab meter restart is audited");
    assert(conv.setup_fee_to_invoice === 0 && conv.setup_fee_note === undefined, "no setup quoted: setup_fee_to_invoice 0, no note");
    let sub2 = await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id } });
    assert(sub2.account_type === "paying" && sub2.status === "active" && sub2.plan_key === "custom" && sub2.billing_cycle === "monthly", `convert: paying on the custom plan, monthly (${sub2.plan_key})`);
    assert(sub2.base_price === mixed.monthly && sub2.included_cabs === 40 && sub2.price_per_cab === mixed.basis.marginal_price && sub2.price_per_cab === 129,
      `convert: base ${sub2.base_price} = quote ${mixed.monthly}, included cabs 40 (${sub2.included_cabs}), next cab 129 (${sub2.price_per_cab})`);
    assert(sub2.price_per_trip_pack === 0 && sub2.included_trips === 0 && sub2.discount_percent === 0, "convert: trip packs off, no discount");
    assert(conv.lead && conv.lead.stage === "won" && conv.lead.value_monthly === mixed.monthly, "convert moves the lead to won at the billed value");
    const ctx2 = await S.loadContext(T.id);
    assert(JSON.stringify(S.resolveEntitlements(ctx2.plan, ctx2.sub, ctx2.entitlementRows).workspaces.slice().sort()) === wsBeforeConvert, "billing at a quote keeps the trial's workspaces (the custom plan opens nothing new)");
    assert(conv.workspaces_not_on.includes("vehicle_rental"), "the response names quoted workspaces that still need switching on");
    const meters = (cabs) => ({ cabs: { billing_value: cabs }, trips: { billing_value: 900 } });
    const rates2 = S.effectiveRates(ctx2.plan, ctx2.sub);
    assert(S.computeInvoice({ plan: ctx2.plan, rates: rates2, meters: meters(40) }).taxable_amount === mixed.monthly, "invoice at the quoted fleet = the quote, trips not billed");
    assert(S.computeInvoice({ plan: ctx2.plan, rates: rates2, meters: meters(43) }).taxable_amount === mixed.monthly + 3 * 129, "growth above the quoted fleet billed at the next-cab price");
    await S.syncMetersFromMasters(T.id);
    assert(S.computeInvoice({ plan: ctx2.plan, rates: rates2, meters: await S.readMeters(T.id) }).taxable_amount === mixed.monthly,
      "this month's real invoice after convert equals the quote: no demo or trial cabs billed");
    for (const f of ["account_type", "plan_key", "base_price", "included_cabs", "price_per_cab", "price_per_trip_pack", "included_trips"]) {
      assert(await models.billing_audit.count({ where: { tenant_id: T.id, field: f, scope: "subscription" } }) >= 1, `convert audited: ${f}`);
    }
    // M1: a paying account cannot be converted again
    r = await P("POST", `/tenants/${T.id}/trial/convert`, { use_lead_quote: true });
    assert(r.status === 409 && /Only a trial/.test(r.json.message), "convert refused for a paying account");
    // The months before the convert were the free trial: they cannot be invoiced at the new prices.
    const [py, pm] = period.split("-").map(Number);
    const trialMonth = pm === 1 ? `${py - 1}-12` : `${py}-${String(pm - 1).padStart(2, "0")}`;
    r = await P("POST", `/tenants/${T.id}/invoice`, { period: trialMonth });
    assert(r.status === 409 && /free trial/.test(r.json.message) && /Paid billing starts in/.test(r.json.message), `invoice for a trial month before the convert is refused (${r.status})`);
    assert(await models.platform_invoices.count({ where: { tenant_id: T.id, period: trialMonth } }) === 0, "no invoice was made for the trial month");
    r = await raw("POST", "/admin/v1/auth/login", { email: LOGIN_EMAIL, password: LOGIN_PASS });
    assert(r.status === 200, "active paying tenant signs in");

    // M2 (a) + (c): a yearly quote, with a forged total the server ignores
    await okP("PATCH", `/tenants/${T.id}/account`, { account_type: "trial" });
    const yearlyReq = { items: [{ workspace: "fleet_ops", units: 25 }], cycle: "yearly" };
    const yearly = pricebook.quote(liveBook, yearlyReq);
    await okP("POST", `/tenants/${T.id}/trial/convert`, { quote: { monthly: 1, yearly: 12, lines: [], basis: { unit: "cab", units: 9999, marginal_price: 1 }, request: yearlyReq } });
    sub2 = await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id } });
    assert(sub2.base_price === Math.round(yearly.yearly / 12) && sub2.base_price === 2445 && sub2.billing_cycle === "monthly", `yearly quote billed monthly at yearly / 12 (${sub2.base_price})`);
    assert(sub2.included_cabs === 25 && sub2.price_per_cab === 129, "the client-sent quote totals and basis are ignored, the server recomputes");

    // Review 2 M1: the billing engine has no one-time line, so a quoted setup
    // fee is reported back, audited and noted on the lead, never dropped silently
    await okP("PATCH", `/tenants/${T.id}/account`, { account_type: "trial" });
    const setupReq = { items: [{ workspace: "fleet_ops", units: 25 }], cycle: "monthly", setup: "assisted" };
    let cs = await okP("POST", `/tenants/${T.id}/trial/convert`, { quote: setupReq });
    sub2 = await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id } });
    assert(cs.setup_fee_to_invoice === 4999 && /₹4,999/.test(cs.setup_fee_note || "") && /separate one-time invoice/.test(cs.setup_fee_note || ""),
      `assisted setup on a monthly quote: setup_fee_to_invoice 4999 with a plain note (${cs.setup_fee_to_invoice})`);
    assert(sub2.base_price === 2934, "the setup fee is not folded into the monthly price");
    assert(await models.billing_audit.count({ where: { tenant_id: T.id, field: "setup_fee_to_invoice", new_value: "4999" } }) === 1, "the setup fee to invoice is in the billing audit");
    assert(await models.platform_lead_activities.count({ where: { lead_id: L1.id, kind: "note", summary: { [Op.like]: "%setup fee of ₹4,999%" } } }) === 1, "the setup fee to invoice is noted on the lead");
    await okP("PATCH", `/tenants/${T.id}/account`, { account_type: "trial" });
    cs = await okP("POST", `/tenants/${T.id}/trial/convert`, { quote: { ...setupReq, cycle: "yearly" } });
    assert(cs.setup_fee_to_invoice === 0 && cs.setup_fee_note === undefined, "assisted setup is free on a yearly quote (assisted_free_on_annual): nothing to invoice");
    await okP("PATCH", `/tenants/${T.id}/account`, { account_type: "trial" });
    cs = await okP("POST", `/tenants/${T.id}/trial/convert`, { quote: { ...setupReq, cycle: "yearly", setup: "migration" } });
    assert(cs.setup_fee_to_invoice === 9999, "data migration is charged on a yearly quote too");

    // Review 2 L2: two converts at once. The subscription row is locked inside
    // the transaction, so the second sees a paying account: one 200, one plain
    // 409, and the lead is marked won once.
    await okP("PATCH", `/tenants/${T.id}/account`, { account_type: "trial" });
    await okP("PATCH", `/sales/leads/${L1.id}`, { stage: "trial" });
    const wonEntries = async () => (await models.platform_lead_activities.findAll({ where: { lead_id: L1.id, kind: "stage" } }))
      .filter((a) => { const m = typeof a.meta === "string" ? JSON.parse(a.meta) : a.meta; return m && m.to === "won"; }).length;
    const wonBefore = await wonEntries();
    const twin = { quote: { items: [{ workspace: "fleet_ops", units: 25 }], cycle: "monthly" } };
    const pair = await Promise.all([P("POST", `/tenants/${T.id}/trial/convert`, twin), P("POST", `/tenants/${T.id}/trial/convert`, twin)]);
    const okOnes = pair.filter((x) => x.status === 200), refused = pair.filter((x) => x.status !== 200);
    assert(okOnes.length === 1 && refused.length === 1 && refused[0].status === 409 && /^Only a trial can be converted/.test(refused[0].json.message),
      `two converts at once: one 200, one plain 409 (${pair.map((x) => x.status).join("/")} ${refused[0]?.json?.message})`);
    assert(await wonEntries() === wonBefore + 1, "the lead gets one won entry from two simultaneous converts");
    sub2 = await models.tenant_subscriptions.findOne({ where: { tenant_id: T.id } });
    assert(sub2.account_type === "paying" && sub2.base_price === 2934, "the account is paying at the quote after the race");

    // Review 2 L5: the status check behind every tenant request. Lookups that
    // arrive together after the cache expires share one query; a DB failure
    // lets requests through, logs at most once a minute, and keeps the last
    // known status for another minute.
    {
      const A = require("./routes/admin");
      const SUBS = models.tenant_subscriptions;
      const ownFind = Object.prototype.hasOwnProperty.call(SUBS, "findOne");
      const realFind = SUBS.findOne;
      const isStatusLookup = (o) => Array.isArray(o?.attributes) && o.attributes.length === 1 && o.attributes[0] === "status" && o?.where?.tenant_id === T.id;
      let lookups = 0, failing = false;
      SUBS.findOne = function (o) {
        const args = arguments;
        if (!isStatusLookup(o)) return realFind.apply(this, args);
        lookups++;
        if (failing) return Promise.reject(new Error("simulated database outage"));
        return new Promise((done) => setTimeout(done, 40)).then(() => realFind.apply(this, args));
      };
      const realError = console.error;
      const logged = [];
      console.error = (...a) => { const s = a.join(" "); if (/tenant status check failed/.test(s)) logged.push(s); else realError(...a); };
      const realNow = Date.now;
      try {
        A.forgetTenantStatus(T.id);
        const many = await Promise.all(Array.from({ length: 6 }, () => A.tenantStatus(T.id)));
        assert(lookups === 1 && many.every((s) => s === "active"), `six lookups at once share one query (${lookups} queries)`);
        A.forgetTenantStatus(T.id); lookups = 0;
        const reqs = await Promise.all(Array.from({ length: 5 }, () => raw("GET", "/admin/v1/me", null, TT)));
        assert(reqs.every((x) => x.status === 200) && lookups === 1, `five requests at once after expiry: one status query (${lookups})`);

        failing = true; lookups = 0;
        A.forgetTenantStatus(T.id); // nothing known: fail open
        const down = [];
        for (let i = 0; i < 4; i++) down.push(await raw("GET", "/admin/v1/me", null, TT));
        assert(down.every((x) => x.status === 200) && lookups === 4, `DB failure with nothing cached: every request let through (${down.map((x) => x.status).join("/")})`);
        assert(logged.length === 1, `four failed lookups, one log line (${logged.length})`);

        // a suspension known before the outage stays in force through it
        failing = false;
        await SUBS.update({ status: "suspended" }, { where: { tenant_id: T.id } });
        A.forgetTenantStatus(T.id);
        r = await raw("GET", "/admin/v1/me", null, TT);
        assert(r.status === 403 && r.json.code === "TENANT_SUSPENDED", "suspended status cached");
        failing = true; logged.length = 0;
        Date.now = () => realNow() + 61e3; // the cache entry and the last log line are now over a minute old
        r = await raw("GET", "/admin/v1/me", null, TT);
        assert(r.status === 403 && r.json.code === "TENANT_SUSPENDED", "DB failure after expiry: the last known status (suspended) is kept, not failed open");
        assert(logged.length === 1, "a minute later the failure is logged again, once");
        lookups = 0;
        r = await raw("GET", "/admin/v1/me", null, TT);
        assert(r.status === 403 && lookups === 0 && logged.length === 1, "the kept status is cached for another minute: no query, no log line");
      } finally {
        Date.now = realNow;
        if (ownFind) SUBS.findOne = realFind; else delete SUBS.findOne;
        console.error = realError;
        await SUBS.update({ status: "active" }, { where: { tenant_id: T.id } });
        A.forgetTenantStatus(T.id);
      }
      r = await raw("GET", "/admin/v1/me", null, TT);
      assert(r.status === 200, "status restored: the token works again");
    }
    // realm: the platform token opens /platform through the real admin router
    r = await raw("GET", "/admin/v1/platform/home", null, { Authorization: `Bearer ${PTOKEN}` });
    assert(r.status === 200 && r.json.kpis, "platform-realm token opens /platform");
    // a tenant token is refused too
    r = await raw("GET", "/admin/v1/platform/tenants", null, { Authorization: `Bearer ${jwt.sign({ id: adm.id, email: ADMIN_EMAIL, role: "admin", tid: T.id }, SECRET)}` });
    assert(r.status === 403, "tenant token refused on /platform");
    console.log("  ✓ trial ops, suspended sign-in, realm");

    console.log(`\n[test-control-center] ok: ${passed} assertions passed`);
  } finally {
    server.close();
    const tids = created.tenants;
    // tenants created by the run: everything with their tenant_id is the test's own
    if (tids.length) {
      for (const tid of tids) await require("./services/demo-data").removeDemo(tid).catch(() => {});
      for (const m of ["tenant_site_keys", "demo_batches", "trip_bookings_offline_visitor", "crm_leads", "rental_inquiries", "fleet_vehicles",
        "notif_templates", "notif_rules", "notif_providers", "notif_outbox", "entitlements", "roles", "role_grants", "tenant_subscriptions",
        "usage_meters", "billing_audit", "admin_login_attempts", "admin_users", "tenant_settings"]) {
        if (models[m]) await models[m].destroy({ where: { tenant_id: tids } }).catch(() => {});
      }
      await models.tenants.destroy({ where: { id: tids } }).catch(() => {});
    }
    await models.admin_login_attempts.destroy({ where: { email: [LOGIN_EMAIL, ADMIN_EMAIL] } }).catch(() => {});
    await models.admin_users.destroy({ where: { email: [LOGIN_EMAIL, ADMIN_EMAIL] } }).catch(() => {});
    if (created.leads.length) {
      await models.platform_lead_activities.destroy({ where: { lead_id: created.leads } }).catch(() => {});
      await models.platform_leads.destroy({ where: { id: created.leads } }).catch(() => {});
    }
    // leads the upgrade requests opened for the test tenants
    if (tids.length) {
      const extra = await models.platform_leads.findAll({ where: { tenant_id: tids }, attributes: ["id"] }).catch(() => []);
      const xids = extra.map((l) => l.id);
      if (xids.length) {
        await models.platform_lead_activities.destroy({ where: { lead_id: xids } }).catch(() => {});
        await models.platform_leads.destroy({ where: { id: xids } }).catch(() => {});
      }
    }
    // price-book and sales audit rows written by this run
    await models.billing_audit.destroy({ where: { changed_by: "staff@zeniafleets.test" } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\n[test-control-center] FAILED:", e.message); process.exit(1); });
