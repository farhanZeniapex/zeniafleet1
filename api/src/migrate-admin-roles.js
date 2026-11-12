"use strict";
/**
 * SEC-5 / SEC-7 data repair. Run BEFORE the guard stops treating "no role" as
 * "everything the tenant bought".
 *
 *  1. Every role key held by an active console user must have an active role
 *     row in that user's tenant. The tenant-owner key "super" is created (or
 *     revived) as the admin role; tenants created from the platform console
 *     never got one. Any other missing key is only reported.
 *  2. The seeded "Rental Admin" template stops being an admin role (which
 *     bypassed every grant and opened Corporate, Finance and Gov too). It keeps
 *     the full rental workspace through explicit grants.
 *  3. Users who would end up with no access are listed for a human decision.
 *
 * Idempotent. `--dry-run` reports without writing.
 *   node src/migrate-admin-roles.js --dry-run
 *   node src/migrate-admin-roles.js
 */
require("./env");
const { Op } = require("sequelize");
const { sequelize, models } = require("./db");
const { MODULES } = require("./modules");

const DRY = process.argv.includes("--dry-run");
const RENTAL_MODULES = MODULES.filter((m) => m.workspace === "vehicle_rental").map((m) => m.key);

(async () => {
  await sequelize.authenticate();
  console.log(`[migrate-admin-roles] ${DRY ? "DRY RUN - nothing is written" : "applying"}`);

  // 1. missing role rows for keys that active users hold
  const users = await models.admin_users.findAll({
    where: { status: 1, tenant_id: { [Op.ne]: null } },
    attributes: ["id", "tenant_id", "email", "role", "role_key"],
  });
  const noAccess = [];
  for (const u of users) {
    if (!u.role_key) { noAccess.push(`${u.email} (tenant ${u.tenant_id}): no role assigned`); continue; }
    const role = await models.roles.findOne({ where: { tenant_id: u.tenant_id, key: u.role_key } });
    if (role && role.status === 1) continue;
    if (u.role_key === "super") {
      console.log(`  tenant ${u.tenant_id}: ${role ? "revive" : "create"} admin role "super" (held by ${u.email})`);
      if (!DRY) {
        if (role) await role.update({ status: 1, is_admin: 1 });
        else await models.roles.create({ tenant_id: u.tenant_id, key: "super", label: "Super Admin", sub: "Full access to every purchased module", is_admin: 1, status: 1 });
      }
    } else {
      noAccess.push(`${u.email} (tenant ${u.tenant_id}): role "${u.role_key}" ${role ? "was removed" : "does not exist"}`);
    }
  }

  // 2. Rental Admin template: explicit grants, not an admin bypass
  const rentalAdmins = await models.roles.findAll({ where: { key: "rental_admin", is_admin: 1 } });
  for (const r of rentalAdmins) {
    console.log(`  tenant ${r.tenant_id}: "Rental Admin" -> explicit grants on ${RENTAL_MODULES.length} rental modules (no longer an admin role)`);
    if (!DRY) {
      for (const mk of RENTAL_MODULES) {
        await models.role_grants.findOrCreate({ where: { role_id: r.id, module_key: mk }, defaults: { tenant_id: r.tenant_id, role_id: r.id, module_key: mk } });
      }
      await r.update({ is_admin: 0 });
    }
  }

  // 3. who would have no access under the fail-closed rule
  if (noAccess.length) {
    console.log(`  ${noAccess.length} user(s) will have NO access until given a role:`);
    for (const n of noAccess) console.log(`    - ${n}`);
  } else {
    console.log("  every active user holds a valid role");
  }
  console.log("[migrate-admin-roles] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-admin-roles] FAILED", e); process.exit(1); });
