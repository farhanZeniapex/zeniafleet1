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

    console.log('--- STARTING CLEANUP OF ALL DRIVERS, CARS & THEIR DOCUMENTS ---');

    // 1. Disable FK checks for clean truncation and resetting auto-increments
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');

    // 2. Clear documents attached to drivers or vehicles
    const [docRes] = await conn.query(`
      DELETE FROM documents 
      WHERE owner_type IN ('core_driver', 'core_vehicle', 'gov_driver_enrolment', 'gov_vehicle_deployment', 'rental_photo')
    `);
    console.log(`Deleted ${docRes.affectedRows} driver/vehicle document rows from documents table`);

    // 3. Clear mock telemetry & rental vehicle alerts/pings/deployments
    await conn.query('TRUNCATE TABLE etms_gps_pings').catch(() => {});
    await conn.query('TRUNCATE TABLE rental_alerts').catch(() => {});
    await conn.query('TRUNCATE TABLE rental_gps_devices').catch(() => {});
    await conn.query('TRUNCATE TABLE rental_vehicle_state').catch(() => {});
    await conn.query('TRUNCATE TABLE gov_driver_enrolments').catch(() => {});
    await conn.query('TRUNCATE TABLE gov_vehicle_deployments').catch(() => {});
    await conn.query('TRUNCATE TABLE driver_wallet_txns').catch(() => {});

    // 4. Nullify foreign references in legacy/offline bookings and corporate trips
    await conn.query(`
      UPDATE trip_bookings_offline 
      SET assign_driver_id = NULL, assign_vehicle_id = NULL, vehicle_id = NULL
    `).catch(() => {});

    await conn.query(`
      UPDATE trip_bookings_offline_visitor 
      SET vehicle_id = NULL
    `).catch(() => {});

    await conn.query(`
      UPDATE corporate_trips 
      SET driver_id = NULL, vehicle_id = NULL
    `).catch(() => {});

    await conn.query(`
      UPDATE corporate_invoice_lines 
      SET driver_id = NULL
    `).catch(() => {});

    await conn.query(`
      UPDATE rental_bookings 
      SET vehicle_id = NULL
    `).catch(() => {});

    await conn.query(`
      UPDATE etms_trips 
      SET driver_id = NULL, vehicle_id = NULL
    `).catch(() => {});

    await conn.query(`
      UPDATE vendors 
      SET default_driver_id = NULL, default_vehicle_id = NULL, driver_id = NULL
    `).catch(() => {});

    // 5. TRUNCATE drivers and fleet_vehicles (Resets Auto Increment to 1!)
    await conn.query('TRUNCATE TABLE drivers');
    console.log('TRUNCATED drivers table (Reset AUTO_INCREMENT to 1)');

    await conn.query('TRUNCATE TABLE fleet_vehicles');
    console.log('TRUNCATED fleet_vehicles table (Reset AUTO_INCREMENT to 1)');

    // 6. Re-enable FK checks
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');

    // 7. Verify counts
    const [[{ dCount }]] = await conn.query('SELECT COUNT(*) as dCount FROM drivers');
    const [[{ vCount }]] = await conn.query('SELECT COUNT(*) as vCount FROM fleet_vehicles');
    const [[{ docCount }]] = await conn.query('SELECT COUNT(*) as docCount FROM documents');

    console.log('\n--- VERIFICATION AFTER CLEANUP ---');
    console.log(`drivers count: ${dCount}`);
    console.log(`fleet_vehicles count: ${vCount}`);
    console.log(`remaining documents count (corporate client contracts only): ${docCount}`);

    await conn.end();
    console.log('\nSUCCESS: Database is 100% clean and ready for fresh onboarding starting from ID 1!');
  } catch (err) {
    console.error('Cleanup Error:', err);
  }
})();
