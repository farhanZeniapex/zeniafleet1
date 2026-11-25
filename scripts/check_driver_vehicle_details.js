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

    console.log('--- Drivers by tenant ---');
    const [dTenants] = await conn.query('SELECT tenant_id, COUNT(*) as cnt FROM drivers GROUP BY tenant_id');
    console.log(dTenants);

    console.log('--- Fleet Vehicles by tenant ---');
    const [vTenants] = await conn.query('SELECT tenant_id, COUNT(*) as cnt FROM fleet_vehicles GROUP BY tenant_id');
    console.log(vTenants);

    console.log('--- Documents by owner_type ---');
    const [docOwners] = await conn.query('SELECT owner_type, COUNT(*) as cnt FROM documents GROUP BY owner_type');
    console.log(docOwners);

    console.log('--- Check if any driver documents table exists ---');
    const [tbls] = await conn.query("SHOW TABLES LIKE '%doc%'");
    console.log(tbls);

    console.log('--- Check if driver or vehicle photos/docs stored in drivers or fleet_vehicles columns ---');
    const [dCols] = await conn.query("SHOW COLUMNS FROM drivers");
    console.log('drivers cols with photo/doc/image/file:', dCols.filter(c => /photo|doc|image|file|license|pan|aadhar/i.test(c.Field)).map(c => c.Field));

    const [vCols] = await conn.query("SHOW COLUMNS FROM fleet_vehicles");
    console.log('fleet_vehicles cols with photo/doc/image/file:', vCols.filter(c => /photo|doc|image|file|rc|insurance|permit/i.test(c.Field)).map(c => c.Field));

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
