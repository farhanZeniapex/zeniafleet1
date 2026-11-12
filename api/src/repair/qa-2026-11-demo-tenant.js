"use strict";
/**
 * QA-2026-11 P1-18 / A7 DM1: the Zenia demo tenant, with fictional data only.
 *
 *   node src/repair/qa-2026-11-demo-tenant.js            DRY RUN: prints what it would do
 *   node src/repair/qa-2026-11-demo-tenant.js --apply    creates / completes it
 *
 * What it does (each step is skipped when already done, so a second --apply
 * changes nothing):
 *   1. Creates tenant slug "zenia-demo" ("Zenia Demo Fleets") through the SAME
 *      code path the Control Center uses (services/tenant-onboard createTenant),
 *      on the enterprise plan (every workspace), account type "demo", with a
 *      first admin (DEMO_ADMIN_EMAIL, default demo-admin@zeniafleets.com) and a
 *      generated one-time password printed once on --apply.
 *   2. Seeds services/demo-data.js workspaces fleet_ops + zenia_demo in ONE demo
 *      batch: 3 vendors, 8 cabs, 8 drivers, Narmada Textiles Pvt Ltd with rate
 *      cards and two client-portal users (desk + viewer), 12 corporate trips
 *      across every stage (3 billed on one issued tax invoice, PDF from
 *      Invoices), 10 website bookings, 2 vendor bills + 1 reconciliation, a
 *      government contract with 3 cycles, an ETMS site with a roster, and
 *      2 rental bookings. Phones come from the reserved demo block, so nobody
 *      is ever messaged. Removable from Control Center > Customers > Demo data.
 *   3. Maps the demo hosts in tenant_settings: primary_domain demo.zeniafleets.com,
 *      domains [client-demo.zeniafleets.com], links.client_portal for e-mails.
 *
 * Flags: --admin-email x@y  --client-password <pw> (else DEMO_CLIENT_PASSWORD
 * or generated and printed). Never run against production without the runbook
 * (deploy/runbooks/demo-tenant.md): it needs a DB user that can write and the
 * DNS + nginx changes listed there.
 */
require("../env");
const crypto = require("crypto");
const { models } = require("../db");

const APPLY = process.argv.includes("--apply");
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const SLUG = "zenia-demo";
const NAME = "Zenia Demo Fleets";
const PRIMARY = "demo.zeniafleets.com";
const EXTRA = ["client-demo.zeniafleets.com"];
const ADMIN_EMAIL = (arg("--admin-email") || process.env.DEMO_ADMIN_EMAIL || "demo-admin@zeniafleets.com").toLowerCase();
const line = (s = "") => console.log(s);
const strongPw = () => `Zd-${crypto.randomBytes(9).toString("base64url")}9!`;

async function main() {
  line(`${APPLY ? "APPLY" : "DRY RUN"}: demo tenant ${SLUG} (${NAME})`);
  const onboard = require("../services/tenant-onboard");
  const demo = require("../services/demo-data");

  // ── 1. tenant ──
  let tenant = await models.tenants.findOne({ where: { slug: SLUG } });
  let tempPassword = null;
  if (tenant) line(`1. tenant exists: #${tenant.id} ${tenant.name}`);
  else if (!APPLY) line(`1. would create tenant ${SLUG} on plan "enterprise", account type demo, first admin ${ADMIN_EMAIL}`);
  else {
    const plan = (await models.plans.findOne({ where: { plan_key: "enterprise" } })) || (await models.plans.findOne({ where: { plan_key: "business" } }));
    if (!plan) throw new Error("No enterprise or business plan in this database: run seed-plans.js first");
    const r = await onboard.createTenant({
      name: NAME, slug: SLUG, plan_key: plan.plan_key, ensure_core: true, account_type: "demo",
      admin_email: ADMIN_EMAIL, admin_name: "Demo Admin", generate_password: true, require_admin: true,
      reason: "QA-2026-11 P1-18 demo tenant (fictional data)",
    }, { actor: "repair:qa-2026-11-demo-tenant" });
    tenant = await models.tenants.findByPk(r.tenant.id);
    tempPassword = r.temp_password;
    line(`1. created tenant #${tenant.id} on ${r.plan}, ${r.workspaces.length} workspaces, ${r.modules} modules, admin ${r.admin_user?.email}`);
  }

  // ── 2. demo data ──
  const batches = tenant ? await models.demo_batches.findAll({ where: { tenant_id: tenant.id } }) : [];
  const seeded = batches.some((b) => {
    let w = b.workspaces; if (typeof w === "string") { try { w = JSON.parse(w); } catch { w = []; } }
    return (w || []).includes("zenia_demo");
  });
  let clientPw = null;
  if (seeded) line("2. showcase data already seeded (demo batch with zenia_demo)");
  else if (!APPLY) line(`2. would seed demo-data workspaces fleet_ops + zenia_demo (${demo.SUPPORTED.fleet_ops}; ${demo.SHOWCASE.zenia_demo})`);
  else {
    clientPw = arg("--client-password") || process.env.DEMO_CLIENT_PASSWORD || strongPw();
    const r = await demo.seedDemo({ tenantId: tenant.id, workspaces: ["fleet_ops", "zenia_demo"], actor: "repair:qa-2026-11-demo-tenant", options: { clientPassword: clientPw } });
    line(`2. seeded batch #${r.batch?.id}: ${Object.entries(r.batch?.counts || {}).map(([m, n]) => `${m} ${n}`).join(", ")}`);
    if (r.skipped?.length) line(`   skipped: ${r.skipped.map((x) => `${x.workspace} (${x.reason})`).join("; ")}`);
  }

  // ── 3. hosts ──
  const s = tenant ? await models.tenant_settings.findOne({ where: { tenant_id: tenant.id } }) : null;
  let extra = s?.extra; if (typeof extra === "string") { try { extra = JSON.parse(extra); } catch { extra = {}; } }
  let doms = s?.domains; if (typeof doms === "string") { try { doms = JSON.parse(doms); } catch { doms = []; } }
  const haveHosts = s && s.primary_domain === PRIMARY && EXTRA.every((h) => (doms || []).includes(h)) && extra?.links?.client_portal;
  // a host can only belong to one tenant
  const clash = await models.tenant_settings.findOne({ where: { primary_domain: PRIMARY } });
  if (clash && tenant && clash.tenant_id !== tenant.id) throw new Error(`${PRIMARY} is already bound to tenant #${clash.tenant_id}: unbind it there first`);
  if (haveHosts) line(`3. hosts already mapped: ${PRIMARY}, ${EXTRA.join(", ")}`);
  else if (!APPLY) line(`3. would map tenant_settings: primary_domain ${PRIMARY}, domains ${JSON.stringify(EXTRA)}, links.client_portal https://${EXTRA[0]}`);
  else {
    const [row] = await models.tenant_settings.findOrCreate({ where: { tenant_id: tenant.id }, defaults: { tenant_id: tenant.id } });
    const nextExtra = { ...(extra || {}), links: { ...((extra || {}).links || {}), client_portal: `https://${EXTRA[0]}`, console: `https://${PRIMARY}` } };
    await row.update({
      primary_domain: PRIMARY, domains: [...new Set([...(doms || []), ...EXTRA])],
      product_name: row.product_name || NAME, login_tagline: row.login_tagline || "Demo workspace: every name, number and trip here is fictional",
      extra: nextExtra, updated_by: "repair:qa-2026-11-demo-tenant", updated_at: new Date(),
    });
    line(`3. mapped ${PRIMARY} + ${EXTRA.join(", ")} to tenant #${tenant.id}`);
  }

  if (APPLY && (tempPassword || clientPw)) {
    line("");
    line("One-time credentials (shown once, store them in the team password manager):");
    if (tempPassword) line(`  console admin  ${ADMIN_EMAIL}  ${tempPassword}`);
    if (clientPw) line(`  client portal  desk@narmada-demo.example.com / viewer@narmada-demo.example.com  ${clientPw}`);
  }
  line(APPLY ? "Done." : "Dry run only. Re-run with --apply to write.");
}

main().then(() => process.exit(0)).catch((e) => { console.error("ERR", e.message); process.exit(1); });
