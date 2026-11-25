const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });
  const [cust] = await conn.execute('SELECT id, tenant_id, name, segment, status FROM customers WHERE id = 42');
  console.log('CUSTOMER 42:', cust);
  await conn.end();
})();
