const mysql = require('mysql2/promise');

(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });

  const customerId = 42;

  // 1. Delete all rosters for customer 42
  const [rosterRes] = await conn.execute('DELETE FROM etms_rosters WHERE customer_id = ?', [customerId]);
  console.log(`Deleted ${rosterRes.affectedRows} rosters for Vishva Enterprise.`);

  // 2. Delete all employees for customer 42
  const [empRes] = await conn.execute('DELETE FROM etms_employees WHERE customer_id = ?', [customerId]);
  console.log(`Deleted ${empRes.affectedRows} employees for Vishva Enterprise.`);

  // 3. Delete any trips for customer 42 (if any)
  const [tripRes] = await conn.execute('DELETE FROM etms_trips WHERE customer_id = ?', [customerId]);
  console.log(`Deleted ${tripRes.affectedRows} trips for Vishva Enterprise.`);

  // 4. Verify customer 42 still exists cleanly
  const [cust] = await conn.execute('SELECT id, tenant_id, name, pan, gstin, address, city FROM customers WHERE id = ?', [customerId]);
  console.log('COMPANY STILL ACTIVE:', cust[0]);

  // 5. Verify counts are 0
  const [empCount] = await conn.execute('SELECT count(*) as c FROM etms_employees WHERE customer_id = ?', [customerId]);
  const [rosterCount] = await conn.execute('SELECT count(*) as c FROM etms_rosters WHERE customer_id = ?', [customerId]);
  const [tripCount] = await conn.execute('SELECT count(*) as c FROM etms_trips WHERE customer_id = ?', [customerId]);
  console.log('REMAINING COUNTS:', {
    employees: empCount[0].c,
    rosters: rosterCount[0].c,
    trips: tripCount[0].c
  });

  await conn.end();
})();
