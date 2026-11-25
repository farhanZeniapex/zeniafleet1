const mysql = require('mysql2/promise');

(async () => {
  try {
    const conn = await mysql.createConnection({
      host: '127.0.0.1',
      port: 3307,
      user: 'fleetops',
      password: 'fleetops_local',
      database: 'pulpit_fleet_ops'
    });

    const [fks] = await conn.query(`
      SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME
      FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = 'pulpit_fleet_ops'
        AND (TABLE_NAME IN ('drivers', 'fleet_vehicles') OR REFERENCED_TABLE_NAME IN ('drivers', 'fleet_vehicles'))
    `);
    console.log('All FKs involving drivers or fleet_vehicles:', fks);

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
