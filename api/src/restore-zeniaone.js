"use strict";
const bcrypt = require("bcryptjs");
const { sequelize, models } = require("./db");
const { modulesForWorkspaces } = require("./modules");

async function main() {
  try {
    const workspaces = [
      "fleet_ops",
      "corporate",
      "corporate_live",
      "gov_contracts",
      "vehicle_rental",
      "enterprise_core"
    ];

    // 1. Insert tenant 3 if missing
    const [tExists] = await sequelize.query("SELECT id FROM tenants WHERE id = 3");
    if (tExists.length === 0) {
      await sequelize.query(
        `INSERT INTO tenants (
          id, name, slug, plan, workspaces, cabs_limit, support_phone, support_email,
          billing_phone, billing_email, bank_ifsc, status, created_at, updated_at
        ) VALUES (
          3, 'Zeniaone', 'zeniaone', 'enterprise', :workspaces, 100, '7567557307', 'kureshi786@gmail.com',
          '8799046710', 'kureshif624@gmail.com', 'DEMO0000001', 1, NOW(), NOW()
        )`,
        {
          replacements: { workspaces: JSON.stringify(workspaces) }
        }
      );
      console.log("Restored tenant 3 (Zeniaone)");
    } else {
      console.log("Tenant 3 already exists in tenants");
    }

    // 2. Role super for tenant 3
    await models.roles.findOrCreate({
      where: { tenant_id: 3, key: "super" },
      defaults: {
        tenant_id: 3,
        key: "super",
        label: "Super Admin",
        sub: "Full access to every purchased module",
        is_admin: 1,
        status: 1
      }
    });
    console.log("Restored role super for tenant 3");

    // 3. Entitlements for tenant 3
    const moduleKeys = modulesForWorkspaces(workspaces);
    for (const mk of moduleKeys) {
      await models.entitlements.findOrCreate({
        where: { tenant_id: 3, module_key: mk },
        defaults: { tenant_id: 3, module_key: mk, enabled: 1 }
      });
    }
    console.log(`Restored ${moduleKeys.length} entitlements for tenant 3`);

    // 4. Admin user Farhan kureshi (id: 8)
    const existingUser = await models.admin_users.findOne({ where: { email: "kureshif624@gmail.com" } });
    if (!existingUser) {
      const passwordHash = bcrypt.hashSync("Farhan@5482", 10);
      await models.admin_users.create({
        id: 8,
        tenant_id: 3,
        name: "Farhan kureshi",
        email: "kureshif624@gmail.com",
        password_hash: passwordHash,
        role: "admin",
        role_key: "super",
        status: 1
      });
      console.log("Created admin user kureshif624@gmail.com (id: 8)");
    } else {
      console.log("Admin user kureshif624@gmail.com already exists");
    }

    console.log("SUCCESSFULLY COMPLETED RESTORE");
  } catch (err) {
    console.error("Error during restore:", err);
  } finally {
    process.exit(0);
  }
}

main();
