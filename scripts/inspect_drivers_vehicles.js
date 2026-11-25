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

    const [tables] = await conn.query('SHOW TABLES');
    const tblNames = tables.map(r => Object.values(r)[0]);
    console.log('Total tables in DB:', tblNames.length);

    const relevant = tblNames.filter(t => 
      t.includes('driver') || 
      t.includes('veh') || 
      t.includes('car') || 
      t.includes('doc') ||
      t.includes('fleet')
    );

    console.log('\n--- Relevant Driver / Vehicle / Fleet Tables ---');
    for (const t of relevant) {
      try {
        const [[{ cnt }]] = await conn.query(`SELECT COUNT(*) as cnt FROM \`${t}\``);
        console.log(`${t}: ${cnt} rows`);
      } catch (e) {
        console.log(`${t}: error ${e.message}`);
      }
    }

    // Also check foreign key constraints pointing to drivers or vehicles
    const [fks] = await conn.query(`
      SELECT TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
      FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = 'pulpit_fleet_ops'
        AND REFERENCED_TABLE_NAME IN ('drivers', 'vehicles', 'fleet_vehicles')
    `);
    console.log('\n--- Foreign Keys referencing drivers / vehicles ---');
    console.log(JSON.stringify(fks, null, 2));

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
