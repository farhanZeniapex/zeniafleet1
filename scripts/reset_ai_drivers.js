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

    console.log('Dropping FKs to allow full TRUNCATE and AUTO_INCREMENT reset to 1...');
    await conn.query('ALTER TABLE corporate_trips DROP FOREIGN KEY corporate_trips_ibfk_4').catch(e => console.log(e.message));
    await conn.query('ALTER TABLE driver_wallet_txns DROP FOREIGN KEY driver_wallet_txns_ibfk_1').catch(e => console.log(e.message));
    await conn.query('ALTER TABLE trip_bookings_offline DROP FOREIGN KEY trip_bookings_offline_ibfk_3').catch(e => console.log(e.message));
    await conn.query('ALTER TABLE trip_bookings_offline DROP FOREIGN KEY trip_bookings_offline_ibfk_4').catch(e => console.log(e.message));

    await conn.query('TRUNCATE TABLE drivers');
    await conn.query('TRUNCATE TABLE fleet_vehicles');

    console.log('Re-adding FKs...');
    await conn.query(`
      ALTER TABLE corporate_trips 
      ADD CONSTRAINT corporate_trips_ibfk_4 
      FOREIGN KEY (driver_id) REFERENCES drivers (id) ON DELETE SET NULL ON UPDATE CASCADE
    `).catch(e => console.log(e.message));

    await conn.query(`
      ALTER TABLE driver_wallet_txns 
      ADD CONSTRAINT driver_wallet_txns_ibfk_1 
      FOREIGN KEY (driver_id) REFERENCES drivers (id) ON DELETE CASCADE ON UPDATE CASCADE
    `).catch(e => console.log(e.message));

    await conn.query(`
      ALTER TABLE trip_bookings_offline 
      ADD CONSTRAINT trip_bookings_offline_ibfk_3 
      FOREIGN KEY (assign_driver_id) REFERENCES drivers (id) ON DELETE SET NULL ON UPDATE CASCADE
    `).catch(e => console.log(e.message));

    await conn.query(`
      ALTER TABLE trip_bookings_offline 
      ADD CONSTRAINT trip_bookings_offline_ibfk_4 
      FOREIGN KEY (assign_vehicle_id) REFERENCES fleet_vehicles (id) ON DELETE SET NULL ON UPDATE CASCADE
    `).catch(e => console.log(e.message));

    const [rows] = await conn.query(`
      SELECT TABLE_NAME, AUTO_INCREMENT 
      FROM INFORMATION_SCHEMA.TABLES 
      WHERE TABLE_SCHEMA = 'pulpit_fleet_ops' AND TABLE_NAME IN ('drivers', 'fleet_vehicles')
    `);
    console.log('AUTO_INCREMENT values now:', rows);

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
