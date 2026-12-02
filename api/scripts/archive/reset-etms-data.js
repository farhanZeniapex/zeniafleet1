"use strict";
require("./env");
const { sequelize } = require("./db");

async function main() {
  console.log("=== RESETTING ALL ETMS OPERATIONAL & MASTER DATA TO 0 ===");

  await sequelize.query("SET FOREIGN_KEY_CHECKS = 0;");
  await sequelize.query("TRUNCATE TABLE etms_trip_stops;");
  await sequelize.query("TRUNCATE TABLE etms_trips;");
  await sequelize.query("TRUNCATE TABLE etms_rosters;");
  await sequelize.query("TRUNCATE TABLE etms_employees;");
  await sequelize.query("TRUNCATE TABLE etms_shifts;");
  await sequelize.query("TRUNCATE TABLE etms_leaves;");
  await sequelize.query("SET FOREIGN_KEY_CHECKS = 1;");

  console.log("✓ Successfully reset:");
  console.log("  - etms_trip_stops (0)");
  console.log("  - etms_trips (0)");
  console.log("  - etms_rosters (0)");
  console.log("  - etms_employees (0)");
  console.log("  - etms_shifts (0)");
  console.log("  - etms_leaves (0)");
  console.log("\nNote: Fleet vehicles (29) and Drivers (30) remain intact ready for new assignments.");
  console.log("=== READY FOR FRESH ONBOARDING ===");
  process.exit(0);
}

main().catch(err => {
  console.error("Reset Error:", err);
  process.exit(1);
});
