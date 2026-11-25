const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({host: '127.0.0.1', port: 3307, user: 'fleetops', password: 'fleetops_local', database: 'pulpit_fleet_ops'});
  const [cols] = await conn.execute("SHOW FULL COLUMNS FROM etms_employees WHERE Field = 'gender'");
  console.log('GENDER COL:', cols);
  await conn.end();
})();
