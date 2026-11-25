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

    console.log('Inserting test driver with id = 1...');
    await conn.query(`
      INSERT INTO drivers (id, tenant_id, name, phone_number, licence_number)
      VALUES (1, 4, 'Test Driver 1', '9876543210', 'GJ01-2026-TEST1')
    `);

    const [d] = await conn.query('SELECT id, name FROM drivers');
    console.log('Inserted driver:', d);

    // Delete test driver
    await conn.query('DELETE FROM drivers WHERE id = 1');

    // Now test inserting without id
    await conn.query(`
      INSERT INTO drivers (tenant_id, name, phone_number, licence_number)
      VALUES (4, 'Test Driver 2', '9876543211', 'GJ01-2026-TEST2')
    `);

    const [d2] = await conn.query('SELECT id, name FROM drivers');
    console.log('Inserted driver without specifying id:', d2);

    // Clean up test driver
    await conn.query('DELETE FROM drivers WHERE id = ' + d2[0].id);

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
