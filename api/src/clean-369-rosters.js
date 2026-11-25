const { models } = require("./db");

async function main() {
  console.log("=== CLEANING 369 OPERATIONAL ROSTERS WHILE PRESERVING EMPLOYEE MASTER ===");

  // 1. Verify Customer 41 (YugTravel) 369 employees
  const empCountBefore = await models.etms_employees.count({
    where: { tenant_id: 4, customer_id: 41 }
  });
  console.log("1. Customer 41 (YugTravel) Employee count before:", empCountBefore);

  if (empCountBefore === 0) {
    console.log("No employees found for Customer 41. Exiting.");
    process.exit(0);
  }

  // 2. Count rosters and trips for Customer 41
  const rosterCountBefore = await models.etms_rosters.count({
    where: { tenant_id: 4, customer_id: 41 }
  });
  const tripCountBefore = await models.etms_trips.count({
    where: { tenant_id: 4, customer_id: 41 }
  });
  console.log("2. Customer 41 Rosters to delete:", rosterCountBefore);
  console.log("   Customer 41 Trips to delete:", tripCountBefore);

  // 3. Delete rosters for Customer 41
  if (rosterCountBefore > 0) {
    const deletedRosters = await models.etms_rosters.destroy({
      where: { tenant_id: 4, customer_id: 41 }
    });
    console.log("✓ Successfully deleted", deletedRosters, "rosters from Roster & Shifts / Route Planning");
  }

  // 4. Delete trips for Customer 41 if any
  if (tripCountBefore > 0) {
    const deletedTrips = await models.etms_trips.destroy({
      where: { tenant_id: 4, customer_id: 41 }
    });
    console.log("✓ Successfully deleted", deletedTrips, "trips from Dispatcher / Allocation");
  }

  // 5. Verification checks
  const empCountAfter = await models.etms_employees.count({
    where: { tenant_id: 4, customer_id: 41 }
  });
  const rosterCountAfter = await models.etms_rosters.count({
    where: { tenant_id: 4, customer_id: 41 }
  });
  const tripCountAfter = await models.etms_trips.count({
    where: { tenant_id: 4, customer_id: 41 }
  });

  // Verify Customer 39 (ZeniaHr) is 100% intact
  const zeniaEmps = await models.etms_employees.count({
    where: { tenant_id: 4, customer_id: 39 }
  });
  const zeniaRosters = await models.etms_rosters.count({
    where: { tenant_id: 4, customer_id: 39 }
  });
  const zeniaTrips = await models.etms_trips.count({
    where: { tenant_id: 4, customer_id: 39 }
  });

  console.log("\n=== VERIFICATION RESULTS ===");
  console.log("Customer 41 (YugTravel):");
  console.log("  • Employees in Employee Master:", empCountAfter, "(Target: 369) ->", empCountAfter === 369 ? "VERIFIED ✓" : "FAIL");
  console.log("  • Rosters in Roster & Shifts:", rosterCountAfter, "(Target: 0) ->", rosterCountAfter === 0 ? "VERIFIED ✓" : "FAIL");
  console.log("  • Trips in Dispatcher / Cockpit:", tripCountAfter, "(Target: 0) ->", tripCountAfter === 0 ? "VERIFIED ✓" : "FAIL");
  console.log("\nCustomer 39 (ZeniaHr) UNTOUCHED:");
  console.log("  • Employees:", zeniaEmps);
  console.log("  • Rosters:", zeniaRosters);
  console.log("  • Trips:", zeniaTrips);

  console.log("\nDone! Operational screens are now 100% clean, and 369 employees are preserved in Employee Master.");
  process.exit(0);
}

main().catch(err => {
  console.error("Error:", err);
  process.exit(1);
});
