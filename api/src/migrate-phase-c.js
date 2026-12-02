"use strict";
/**
 * Phase C migration: NON-DESTRUCTIVE.
 *
 * Adds the entitlement/RBAC tables and back-fills them from what each tenant
 * already has, so an existing deployment gains real authorisation without
 * losing a single operational row. Safe to run more than once.
 *
 *   node src/migrate-phase-c.js
 */
require("./env");
const { sequelize, models } = require("./db");
const { MODULES, modulesForWorkspaces } = require("./modules");

const ROLE_DEFS = [
  { key: "super", label: "Super Admin", sub: "Full access to every purchased module", is_admin: 1, grants: null },
  { key: "fleetadmin", label: "Fleet Admin", sub: "Fleet Ops + the masters", grants: (m) => m.workspace === "fleet_ops" || (m.workspace === "enterprise_core" && (m.group === "Masters" || m.key === "core.overview" || m.key === "core.pricing")) },
  { key: "clientadmin", label: "Client Admin", sub: "Corporate & employee transport only", grants: (m) => m.workspace === "corporate" || m.workspace === "corporate_live" },
  { key: "govdesk", label: "Government Desk", sub: "GeM contracts, logbook & billing", grants: (m) => m.workspace === "gov_contracts" || m.key === "core.overview" },
  { key: "accounts", label: "Accounts", sub: "Finance, billing & reconciliation", grants: (m) => ["core_acc", "core_billing", "core_pay", "core_exp", "core.overview", "core.customers"].includes(m.key) || ["corp.invoicing", "corp.vendor_recon", "gov.billing", "gov.recon", "fleet.settlements"].includes(m.key) },
];

async function main() {
  await sequelize.authenticate();
  // the three new tables plus admin_users.role_key; every new column is
  // nullable, so nothing already on file is invalidated. Columns only:
  // schema-sync.js explains why this stopped alter-syncing every model.
  schema.report("entitlements & roles", await schema.ensureSchema(sequelize, [
    models.entitlements, models.roles, models.role_grants, models.admin_users,
  ]));

  const tenants = await models.tenants.findAll();
  for (const t of tenants) {
    // ---- entitlements: derive from what the tenant already had ----
    const have = await models.entitlements.count({ where: { tenant_id: t.id } });
    if (!have) {
      const keys = modulesForWorkspaces(t.workspaces || []);
      await models.entitlements.bulkCreate(keys.map((module_key) => ({
        tenant_id: t.id, module_key, enabled: 1,
      })));
      console.log(`· ${t.name}: ${keys.length} entitlements created from workspaces`);
    } else {
      console.log(`· ${t.name}: ${have} entitlements already present: untouched`);
    }

    // ---- roles + grants ----
    const owned = new Set(modulesForWorkspaces(t.workspaces || []));
    for (const def of ROLE_DEFS) {
      const [role, made] = await models.roles.findOrCreate({
        where: { tenant_id: t.id, key: def.key },
        defaults: { tenant_id: t.id, key: def.key, label: def.label, sub: def.sub, is_admin: def.is_admin || 0, status: 1 },
      });
      if (!made || !def.grants) continue;
      const keys = MODULES.filter((m) => owned.has(m.key) && def.grants(m)).map((m) => m.key);
      if (keys.length) {
        await models.role_grants.bulkCreate(keys.map((module_key) => ({
          tenant_id: t.id, role_id: role.id, module_key,
        })));
      }
      console.log(`  · role ${def.key}: ${keys.length} grants`);
    }
  }

  // ---- every existing user keeps full access until someone scopes them ----
  // Silently demoting live users would lock them out of their own console.
  const [n] = await models.admin_users.update(
    { role_key: "super" },
    { where: { role_key: null } }
  );
  console.log(`· ${n} existing user(s) assigned the Super Admin role (no access lost)`);

  console.log("Phase C migration complete.");
  await sequelize.close();
}

main().catch((e) => { console.error("migration failed:", e.message); process.exit(1); });
