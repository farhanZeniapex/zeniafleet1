const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });
  const [empCounts] = await conn.execute("SELECT customer_id, count(*) as count FROM etms_employees GROUP BY customer_id");
  console.log('EMP COUNTS:', empCounts);
  const [sampleEmp] = await conn.execute("SELECT * FROM etms_employees LIMIT 2");
  console.log('SAMPLE EMP ANY:', sampleEmp);
  const [rosterCounts] = await conn.execute("SELECT customer_id, ride_date, count(*) as count FROM etms_rosters GROUP BY customer_id, ride_date");
  console.log('ROSTER COUNTS:', rosterCounts);
  await conn.end();
})();
