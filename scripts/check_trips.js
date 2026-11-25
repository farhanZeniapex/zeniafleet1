const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });
  const [cols] = await conn.execute("DESCRIBE etms_trips");
  console.log('TRIP COLS:', cols.map(c => c.Field));
  const [trips] = await conn.execute("SELECT * FROM etms_trips ORDER BY id DESC LIMIT 5");
  console.log('LATEST TRIPS:', trips);
  await conn.end();
})();
