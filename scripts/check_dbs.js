const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });
  const [tables] = await conn.execute("SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_ROWS FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME LIKE '%etms%'");
  console.log('ETMS TABLES:', tables);
  const [dbs] = await conn.execute("SHOW DATABASES");
  console.log('DATABASES:', dbs);
  await conn.end();
})();
