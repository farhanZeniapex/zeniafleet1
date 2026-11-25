const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });
  const [empCnt] = await conn.execute("SELECT count(*) as c FROM pulpit_fleet_ops.etms_employees");
  console.log('COUNT EMPLOYEES:', empCnt);
  const [rosterCnt] = await conn.execute("SELECT count(*) as c FROM pulpit_fleet_ops.etms_rosters");
  console.log('COUNT ROSTERS:', rosterCnt);
  const [tripCnt] = await conn.execute("SELECT count(*) as c FROM pulpit_fleet_ops.etms_trips");
  console.log('COUNT TRIPS:', tripCnt);
  const [allTables] = await conn.execute("SHOW TABLES");
  console.log('ALL TABLES:', allTables.map(t => Object.values(t)[0]));
  await conn.end();
})();
