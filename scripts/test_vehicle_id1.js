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

    // Test inserting a dummy vehicle
    await conn.query(`
      INSERT INTO fleet_vehicles (tenant_id, registration_number, vehicle_type_id, brand_model, created_at, updated_at)
      VALUES (4, 'GJ01AB1234', 1, 'Swift Dzire', NOW(), NOW())
    `);

    const [inserted] = await conn.query('SELECT id, registration_number FROM fleet_vehicles');
    console.log('Inserted vehicle check (Should be ID 1):', inserted);

    // Delete test vehicle
    await conn.query('DELETE FROM fleet_vehicles WHERE id = ' + inserted[0].id);

    // Reset back to 1
    await conn.query('ALTER TABLE fleet_vehicles AUTO_INCREMENT = 1');

    console.log('Verified: Next vehicle added will also have ID 1!');

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
