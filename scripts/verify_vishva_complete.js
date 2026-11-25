const mysql = require('mysql2/promise');
(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });
  const [cust] = await conn.execute("SELECT id, tenant_id, name, entity_type, pan, gstin, address, city, contract_status, work_order_no FROM customers WHERE id = 42");
  console.log('CUSTOMER:', cust[0]);
  const [sites] = await conn.execute("SELECT id, customer_id, name, code, address, lat, lng FROM etms_sites WHERE customer_id = 42");
  console.log('SITES:', sites);
  const [shifts] = await conn.execute("SELECT id, code, name, login_time, logout_time FROM etms_shifts WHERE customer_id = 42");
  console.log('SHIFTS:', shifts);
  const [docs] = await conn.execute("SELECT id, slot, original_name, doc_no, status FROM documents WHERE owner_type = 'corporate_client' AND owner_id = 42");
  console.log('DOCS:', docs);
  const [contacts] = await conn.execute("SELECT id, name, designation, phone, email, is_primary FROM customer_contacts WHERE customer_id = 42");
  console.log('CONTACTS:', contacts);
  const [rateCards] = await conn.execute("SELECT id, client_id, state, vehicle_class, slab1, extra_km FROM corporate_rate_cards WHERE client_id = 42");
  console.log('RATE CARDS:', rateCards);
  const [emp] = await conn.execute("SELECT count(*) as c FROM etms_employees WHERE customer_id = 42");
  console.log('EMPLOYEE COUNT:', emp[0].c);
  const [roster] = await conn.execute("SELECT ride_date, direction, count(*) as c FROM etms_rosters WHERE customer_id = 42 GROUP BY ride_date, direction");
  console.log('ROSTER COUNTS BY DATE & DIRECTION:', roster);
  await conn.end();
})();
