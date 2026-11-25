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

    const [dCols] = await conn.query('DESCRIBE drivers');
    console.log('drivers columns:', dCols.map(c => c.Field));

    const [vCols] = await conn.query('DESCRIBE fleet_vehicles');
    console.log('fleet_vehicles columns:', vCols.map(c => c.Field));

    // Check rows in dependent tables
    const checkTables = [
      'corporate_trips',
      'corporate_invoice_lines',
      'driver_wallet_txns',
      'trip_bookings_offline',
      'gov_driver_enrolments',
      'gov_vehicle_deployments',
      'rental_alerts',
      'rental_bookings',
      'rental_gps_devices',
      'rental_vehicle_state',
      'etms_gps_pings',
      'etms_trips',
      'vendors'
    ];

    console.log('\n--- Checking rows in dependent tables ---');
    for (const t of checkTables) {
      const [[{ cnt }]] = await conn.query(`SELECT COUNT(*) as cnt FROM \`${t}\``);
      console.log(`${t}: ${cnt} rows`);
    }

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
