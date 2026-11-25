const { Op } = require("sequelize");
const { models } = require("./db");

async function main() {
  const emp10Codes = [
    "EMP-101", "EMP-102", "EMP-103", "EMP-104", "EMP-105",
    "EMP-106", "EMP-107", "EMP-108", "EMP-109", "EMP-110"
  ];

  console.log("Isolating EMP-101..110 to ZeniaHr ONLY and EMP-2001..2369 to YugTravel ONLY...");

  // 1. Remove EMP-101..110 from YugTravel (Customer 41)
  const yug10 = await models.etms_employees.findAll({
    where: { tenant_id: 4, customer_id: 41, emp_code: emp10Codes },
    raw: true
  });
  console.log("Found in YugTravel (41):", yug10.length, "employees to delete");

  if (yug10.length > 0) {
    const yug10Ids = yug10.map((e) => e.id);
    const deletedRosters = await models.etms_rosters.destroy({
      where: { tenant_id: 4, customer_id: 41, employee_id: yug10Ids }
    });
    console.log("✓ Deleted rosters for 10 emps in YugTravel:", deletedRosters);

    const deletedEmps = await models.etms_employees.destroy({
      where: { id: yug10Ids }
    });
    console.log("✓ Deleted", deletedEmps, "employees from YugTravel (Customer 41)");
  }

  // 2. Remove EMP-2001..2369 from ZeniaHr (Customer 39)
  const zenia369 = await models.etms_employees.findAll({
    where: {
      tenant_id: 4,
      customer_id: 39,
      emp_code: { [Op.notIn]: emp10Codes }
    },
    raw: true
  });
  console.log("Found in ZeniaHr (39):", zenia369.length, "employees to clean up");

  if (zenia369.length > 0) {
    const z369Ids = zenia369.map((e) => e.id);
    const deletedRosters = await models.etms_rosters.destroy({
      where: { tenant_id: 4, customer_id: 39, employee_id: z369Ids }
    });
    console.log("✓ Deleted 369 rosters from ZeniaHr:", deletedRosters);

    const deletedEmps = await models.etms_employees.destroy({
      where: { id: z369Ids }
    });
    console.log("✓ Removed", deletedEmps, "onboarded employees from ZeniaHr (leaving only the 10 original!)");
  }

  // 3. Verify counts in both
  const zeniaFinal = await models.etms_employees.findAll({
    where: { tenant_id: 4, customer_id: 39 },
    raw: true
  });
  console.log("\n=================== FINAL VERIFICATION ===================");
  console.log("ZeniaHr (Customer 39) total employees:", zeniaFinal.length);
  zeniaFinal.forEach((e) => console.log(`  ${e.emp_code}: ${e.name} (${e.department})`));

  const yugFinal = await models.etms_employees.findAll({
    where: { tenant_id: 4, customer_id: 41 },
    raw: true
  });
  console.log("\nYugTravel (Customer 41) total employees:", yugFinal.length);
  console.log("YugTravel sample (first 3):", yugFinal.slice(0, 3).map((e) => `${e.emp_code}: ${e.name}`));
  console.log("YugTravel sample (last 3):", yugFinal.slice(-3).map((e) => `${e.emp_code}: ${e.name}`));

  const checkOverlap = yugFinal.filter((e) => emp10Codes.includes(e.emp_code));
  console.log("\nOverlap in YugTravel (must be 0):", checkOverlap.length);

  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
