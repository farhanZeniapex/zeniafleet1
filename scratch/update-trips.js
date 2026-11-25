const { sequelize } = require('../api/src/db');
(async () => {
  await sequelize.query("UPDATE etms_trips SET status = 'planned' WHERE tenant_id = 4 AND id IN (8, 9)");
  const [rows] = await sequelize.query("SELECT id, status, vehicle_id, driver_id, notes FROM etms_trips WHERE tenant_id = 4 AND id IN (8, 9)");
  console.log("UPDATED_ROWS:", JSON.stringify(rows, null, 2));
  process.exit(0);
})();
