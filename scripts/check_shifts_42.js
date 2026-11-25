const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });

  const tenantId = 4;
  const customerId = 42;
  const siteId = 7;

  // 1. Check existing shifts for customer 42
  const [shifts] = await conn.execute('SELECT id, code, name, login_time, logout_time FROM etms_shifts WHERE customer_id = 42');
  console.log('SHIFTS FOR 42:', shifts);

  await conn.end();
})();
