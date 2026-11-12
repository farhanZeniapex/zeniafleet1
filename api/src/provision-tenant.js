"use strict";
/**
 * Create a tenant from the command line. The Control Center calls the same
 * provision service; this is the ops-side equivalent.
 *
 *   node src/provision-tenant.js --slug acme --name "Acme Cabs" \
 *        --industry cabs --plan operator \
 *        --domain console.acme.zeniafleets.com:console:primary \
 *        --domain api.acme.zeniafleets.com:api
 *
 * --list                 show every tenant and its domains
 * --drop <slug>          cancel a tenant (drops its database); add --yes to confirm
 *
 * Needs a database user that can CREATE DATABASE (not the app's own user).
 */
require("./env");
const { Tenant, TenantDomain, ensureSchema, control } = require("./services/tenancy/control");
const provision = require("./services/tenancy/provision");

function parseArgs(argv) {
  const out = { domains: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list") out.list = true;
    else if (a === "--yes") out.yes = true;
    else if (a === "--drop") out.drop = argv[++i];
    else if (a === "--slug") out.slug = argv[++i];
    else if (a === "--name") out.name = argv[++i];
    else if (a === "--legal") out.legal_name = argv[++i];
    else if (a === "--plan") out.plan = argv[++i];
    else if (a === "--industry") out.industry = argv[++i];
    else if (a === "--region") out.region = argv[++i];
    else if (a === "--domain") {
      const [host, role = "console", flag] = String(argv[++i]).split(":");
      out.domains.push({ host, role, is_primary: flag === "primary" });
    }
  }
  return out;
}

(async () => {
  const args = parseArgs(process.argv.slice(2));
  await ensureSchema();
  try {
    if (args.list) {
      const tenants = await Tenant.findAll({ order: [["id", "ASC"]] });
      for (const t of tenants) {
        const doms = await TenantDomain.findAll({ where: { tenant_id: t.id } });
        console.log(`${t.slug.padEnd(20)} ${t.status.padEnd(12)} ${t.db_name.padEnd(24)} ${doms.map((d) => `${d.host}(${d.role})`).join(", ")}`);
      }
      if (!tenants.length) console.log("no tenants yet");
      return;
    }
    if (args.drop) {
      if (!args.yes) { console.log(`This DROPS the database for "${args.drop}". Re-run with --yes to confirm.`); return; }
      const done = await provision.dropTenant(args.drop);
      console.log(done ? `dropped ${args.drop}` : `no such tenant ${args.drop}`);
      return;
    }
    if (!args.slug) { console.log("give --slug (and --name, --domain ...), or --list, or --drop <slug>"); return; }
    console.log(`provisioning ${args.slug} (building its database)...`);
    const t = await provision.createTenant(args, { onStep: (s) => process.stdout.write(`  ${s}\n`) });
    console.log(`\ncreated: ${t.slug} -> ${t.db_name} (${t.status})`);
  } catch (e) {
    console.error("FAILED:", e.message);
    process.exitCode = 1;
  } finally {
    await control.close().catch(() => undefined);
  }
})();
