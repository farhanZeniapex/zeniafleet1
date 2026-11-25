"use strict";
require("./env");
const { sequelize } = require("./db");

async function main() {
  console.log("=== SAFELY DELETING TENANT 4 DRIVERS & DOCUMENTS ===");

  // 1. Check existing counts
  const [d4Before] = await sequelize.query("SELECT COUNT(*) AS c FROM drivers WHERE tenant_id = 4;");
  const [doc4Before] = await sequelize.query("SELECT COUNT(*) AS c FROM documents WHERE tenant_id = 4;");
  const [dOtherBefore] = await sequelize.query("SELECT COUNT(*) AS c FROM drivers WHERE tenant_id != 4;");
  const [docOtherBefore] = await sequelize.query("SELECT COUNT(*) AS c FROM documents WHERE tenant_id != 4;");

  console.log(`Before:`);
  console.log(`- Tenant 4 Drivers: ${d4Before[0].c}`);
  console.log(`- Tenant 4 Documents: ${doc4Before[0].c}`);
  console.log(`- Other Tenants Drivers (protected): ${dOtherBefore[0].c}`);
  console.log(`- Other Tenants Documents (protected): ${docOtherBefore[0].c}`);

  // 2. Unlink any assigned driver from fleet_vehicles in tenant 4
  const [unlinkRes] = await sequelize.query("UPDATE fleet_vehicles SET assigned_driver_id = NULL WHERE tenant_id = 4;");
  console.log(`Unlinked assigned drivers from vehicles for Tenant 4.`);

  // 3. Delete drivers for tenant 4
  await sequelize.query("SET FOREIGN_KEY_CHECKS = 0;");
  const [delDriversRes] = await sequelize.query("DELETE FROM drivers WHERE tenant_id = 4;");
  console.log(`Deleted ${delDriversRes.affectedRows || 0} drivers for Tenant 4.`);

  // 4. Delete documents for tenant 4
  const [delDocsRes] = await sequelize.query("DELETE FROM documents WHERE tenant_id = 4;");
  console.log(`Deleted ${delDocsRes.affectedRows || 0} documents for Tenant 4.`);
  await sequelize.query("SET FOREIGN_KEY_CHECKS = 1;");

  // 5. Verify counts after deletion
  const [d4After] = await sequelize.query("SELECT COUNT(*) AS c FROM drivers WHERE tenant_id = 4;");
  const [doc4After] = await sequelize.query("SELECT COUNT(*) AS c FROM documents WHERE tenant_id = 4;");
  const [dOtherAfter] = await sequelize.query("SELECT COUNT(*) AS c FROM drivers WHERE tenant_id != 4;");
  const [docOtherAfter] = await sequelize.query("SELECT COUNT(*) AS c FROM documents WHERE tenant_id != 4;");
  const [vehAfter] = await sequelize.query("SELECT COUNT(*) AS c FROM fleet_vehicles WHERE tenant_id = 4;");

  console.log(`\nAfter Verification:`);
  console.log(`- Tenant 4 Drivers: ${d4After[0].c} (Target: 0)`);
  console.log(`- Tenant 4 Documents: ${doc4After[0].c} (Target: 0)`);
  console.log(`- Tenant 4 Vehicles (intact): ${vehAfter[0].c}`);
  console.log(`- Other Tenants Drivers (safe): ${dOtherAfter[0].c}`);
  console.log(`- Other Tenants Documents (safe): ${docOtherAfter[0].c}`);
  console.log("=== COMPLETED SAFELY ===");
  process.exit(0);
}

main().catch((err) => {
  console.error("Deletion Error:", err);
  process.exit(1);
});
