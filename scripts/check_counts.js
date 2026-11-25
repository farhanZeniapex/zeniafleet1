const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });
  const [custs] = await conn.execute("SELECT id, tenant_id, name, segment, status FROM customers");
  console.log('CUSTOMERS:', custs);
  const [empCusts] = await conn.execute("SELECT tenant_id, customer_id, count(*) as count FROM etms_employees GROUP BY tenant_id, customer_id");
  console.log('EMP CUSTS:', empCusts);
  const [rosterCusts] = await conn.execute("SELECT tenant_id, customer_id, ride_date, count(*) as count FROM etms_rosters GROUP BY tenant_id, customer_id, ride_date");
  console.log('ROSTER CUSTS:', rosterCusts);
  const [trips] = await conn.execute("SELECT id, tenant_id, customer_id, slip_code, ride_date, status FROM etms_trips ORDER BY id DESC LIMIT 5");
  console.log('TRIPS:', trips);
  await conn.end();
})();
