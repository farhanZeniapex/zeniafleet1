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

    const [drivers] = await conn.query('SELECT id, tenant_id, name, phone, license_no, driver_code FROM drivers LIMIT 5');
    console.log('Sample drivers:', drivers);

    const [vehicles] = await conn.query('SELECT id, tenant_id, reg_no, model, vehicle_class FROM fleet_vehicles LIMIT 5');
    console.log('Sample fleet_vehicles:', vehicles);

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
