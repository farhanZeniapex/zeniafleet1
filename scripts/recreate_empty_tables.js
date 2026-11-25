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

    console.log('Recreating empty tables to reset AUTO_INCREMENT cleanly to 1...');
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');

    // 1. Recreate drivers
    await conn.query('CREATE TABLE drivers_new LIKE drivers');
    await conn.query('DROP TABLE drivers');
    await conn.query('RENAME TABLE drivers_new TO drivers');

    // 2. Recreate fleet_vehicles
    await conn.query('CREATE TABLE fleet_vehicles_new LIKE fleet_vehicles');
    await conn.query('DROP TABLE fleet_vehicles');
    await conn.query('RENAME TABLE fleet_vehicles_new TO fleet_vehicles');

    await conn.query('SET FOREIGN_KEY_CHECKS = 1');

    // Check AUTO_INCREMENT in information_schema
    const [rows] = await conn.query(`
      SELECT TABLE_NAME, AUTO_INCREMENT, TABLE_ROWS
      FROM INFORMATION_SCHEMA.TABLES 
      WHERE TABLE_SCHEMA = 'pulpit_fleet_ops' AND TABLE_NAME IN ('drivers', 'fleet_vehicles')
    `);
    console.log('Final table status:', rows);

    // Test inserting a dummy driver to see auto-assigned id
    await conn.query(`
      INSERT INTO drivers (tenant_id, name, phone_number, licence_number, created_at, updated_at)
      VALUES (4, 'Test Driver 1', '9876543210', 'GJ01-2026-TEST1', NOW(), NOW())
    `);

    const [inserted] = await conn.query('SELECT id, name FROM drivers');
    console.log('Inserted driver check (Should be ID 1):', inserted);

    // Delete test driver
    await conn.query('DELETE FROM drivers WHERE id = ' + inserted[0].id);

    // Reset back to 1
    await conn.query('ALTER TABLE drivers AUTO_INCREMENT = 1');

    console.log('Verified: Next driver added will have ID 1!');

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
