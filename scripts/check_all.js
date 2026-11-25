const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });
  const [allEmp] = await conn.execute("SELECT id, tenant_id, customer_id, name, emp_code FROM etms_employees");
  console.log('ALL EMPLOYEES in DB:', allEmp);
  const [allRosters] = await conn.execute("SELECT id, tenant_id, customer_id, employee_id, ride_date, shift_id, direction, status, trip_id FROM etms_rosters");
  console.log('ALL ROSTERS in DB:', allRosters.length, allRosters.slice(0, 5));
  const [allTrips] = await conn.execute("SELECT id, tenant_id, customer_id, trip_code, ride_date, status, vehicle_id, driver_id FROM etms_trips");
  console.log('ALL TRIPS in DB:', allTrips);
  await conn.end();
})();
