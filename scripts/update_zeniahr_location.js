const mysql = require('mysql2/promise');

(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });

  const correctAddress = 'Capitol Icon, Opposite Aashka Hospital, Sargasan Cross Roads, Gandhinagar, Gujarat 382421';
  const correctLat = 23.1857680;
  const correctLng = 72.6183520;

  // 1. Update etms_sites for ZeniaHr (site_id: 4, customer_id: 39)
  const [siteRes] = await conn.execute(
    `UPDATE etms_sites 
     SET address = ?, lat = ?, lng = ?, updated_at = NOW() 
     WHERE id = 4 AND customer_id = 39`,
    [correctAddress, correctLat, correctLng]
  );
  console.log(`Updated etms_sites row(s): ${siteRes.affectedRows}`);

  // 2. Update customers for ZeniaHr (id: 39)
  const [custRes] = await conn.execute(
    `UPDATE customers 
     SET address = ?, city = 'Gandhinagar', updated_at = NOW() 
     WHERE id = 39`,
    [correctAddress]
  );
  console.log(`Updated customers row(s): ${custRes.affectedRows}`);

  // 3. Verify updated records
  const [siteCheck] = await conn.execute('SELECT id, customer_id, name, address, lat, lng FROM etms_sites WHERE id = 4');
  console.log('VERIFIED SITE:', siteCheck[0]);

  const [custCheck] = await conn.execute('SELECT id, name, address, city FROM customers WHERE id = 39');
  console.log('VERIFIED CUSTOMER:', custCheck[0]);

  await conn.end();
})();
