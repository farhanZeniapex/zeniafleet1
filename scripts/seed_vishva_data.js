const mysql = require('mysql2/promise');

(async () => {
  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3307,
    user: 'fleetops',
    password: 'fleetops_local',
    database: 'pulpit_fleet_ops'
  });

  const tenantId = 4;
  const customerId = 42;
  const siteId = 7;
  const shiftGen1Id = 1;
  const shiftNgtId = 2;

  // Clear any existing dummy employees/rosters for client 42 if any
  await conn.execute('DELETE FROM etms_rosters WHERE customer_id = ?', [customerId]);
  await conn.execute('DELETE FROM etms_employees WHERE customer_id = ?', [customerId]);

  const employees = [
    {
      emp_code: 'VSH-101',
      name: 'Hardik Shah',
      phone: '+91 98250 11001',
      email: 'hardik.shah@vishvaenterprise.com',
      gender: 'M',
      department: 'Software Engineering',
      home_address: 'B-204, Shivalik Residency, Near Trimandir, Adalaj, Ahmedabad 382421',
      home_lat: 23.1645,
      home_lng: 72.5810,
      pickup_point: 'Trimandir Main Gate, Adalaj',
      emergency_phone: '+91 98250 99001'
    },
    {
      emp_code: 'VSH-102',
      name: 'Pooja Patel',
      phone: '+91 98250 11002',
      email: 'pooja.patel@vishvaenterprise.com',
      gender: 'F',
      department: 'Product UI/UX',
      home_address: 'A-12, Stadium Enclave, Motera, Ahmedabad 380005',
      home_lat: 23.0980,
      home_lng: 72.5950,
      pickup_point: 'Narendra Modi Stadium Gate 2, Motera',
      emergency_phone: '+91 98250 99002'
    },
    {
      emp_code: 'VSH-103',
      name: 'Bhavik Dave',
      phone: '+91 98250 11003',
      email: 'bhavik.dave@vishvaenterprise.com',
      gender: 'M',
      department: 'Cloud & DevOps',
      home_address: '402, Samruddhi Heights, Visat Circle, Chandkheda, Ahmedabad 382424',
      home_lat: 23.1090,
      home_lng: 72.5830,
      pickup_point: 'Visat Petrol Pump BRTS, Chandkheda',
      emergency_phone: '+91 98250 99003'
    },
    {
      emp_code: 'VSH-104',
      name: 'Ritu Sharma',
      phone: '+91 98250 11004',
      email: 'ritu.sharma@vishvaenterprise.com',
      gender: 'F',
      department: 'Operations',
      home_address: '15, Railway Colony, Sabarmati D-Cabin, Ahmedabad 380019',
      home_lat: 23.0850,
      home_lng: 72.5780,
      pickup_point: 'Sabarmati Tollnaka, Ahmedabad',
      emergency_phone: '+91 98250 99004'
    },
    {
      emp_code: 'VSH-105',
      name: 'Chirag Prajapati',
      phone: '+91 98250 11005',
      email: 'chirag.prajapati@vishvaenterprise.com',
      gender: 'M',
      department: 'Quality Assurance',
      home_address: 'C-701, Godrej Garden City, SG Highway, Gota, Ahmedabad 382481',
      home_lat: 23.1150,
      home_lng: 72.5380,
      pickup_point: 'Godrej Garden City Main Gate, Gota',
      emergency_phone: '+91 98250 99005'
    },
    {
      emp_code: 'VSH-106',
      name: 'Jignesh Solanki',
      phone: '+91 98250 11006',
      email: 'jignesh.solanki@vishvaenterprise.com',
      gender: 'M',
      department: 'Accounts & Finance',
      home_address: '88, Paras Nagar, Ranip, Ahmedabad 382480',
      home_lat: 23.0780,
      home_lng: 72.5650,
      pickup_point: 'Ranip Bus Terminal, Ahmedabad',
      emergency_phone: '+91 98250 99006'
    },
    {
      emp_code: 'VSH-107',
      name: 'Anjali Varma',
      phone: '+91 98250 11007',
      email: 'anjali.varma@vishvaenterprise.com',
      gender: 'F',
      department: 'Human Resources',
      home_address: 'Plot 45, Tragad Underpass Road, Chandkheda, Ahmedabad 382470',
      home_lat: 23.1250,
      home_lng: 72.5680,
      pickup_point: 'Tragad Cross Roads, Ahmedabad',
      emergency_phone: '+91 98250 99007'
    },
    {
      emp_code: 'VSH-108',
      name: 'Kunal Joshi',
      phone: '+91 98250 11008',
      email: 'kunal.joshi@vishvaenterprise.com',
      gender: 'M',
      department: 'Security Architecture',
      home_address: 'Sector 2-B, Kudasan, Gandhinagar 382421',
      home_lat: 23.1780,
      home_lng: 72.6350,
      pickup_point: 'Bhaijipura Cross Roads, Kudasan',
      emergency_phone: '+91 98250 99008'
    },
    {
      emp_code: 'VSH-109',
      name: 'Neha Panchal',
      phone: '+91 98250 11009',
      email: 'neha.panchal@vishvaenterprise.com',
      gender: 'F',
      department: 'Legal & Compliance',
      home_address: '1004, Adani Shantigram, SG Highway, Ahmedabad 382421',
      home_lat: 23.1360,
      home_lng: 72.5480,
      pickup_point: 'Vaishnodevi Circle SG Highway, Ahmedabad',
      emergency_phone: '+91 98250 99009'
    },
    {
      emp_code: 'VSH-110',
      name: 'Darshan Raval',
      phone: '+91 98250 11010',
      email: 'darshan.raval@vishvaenterprise.com',
      gender: 'M',
      department: 'Mobile Tech',
      home_address: 'B-102, Shreerang Heights, Sargasan Cross Roads, Gandhinagar 382421',
      home_lat: 23.1890,
      home_lng: 72.6210,
      pickup_point: 'Sargasan Cross Roads Circle, Gandhinagar',
      emergency_phone: '+91 98250 99010'
    }
  ];

  const empIds = [];
  for (const emp of employees) {
    const eligibilityJson = JSON.stringify({ door: true, nodal: true, night_eligible: true });
    const emergencyJson = JSON.stringify({ name: 'Emergency Contact', relation: 'Family', phone: emp.emergency_phone });

    const [res] = await conn.execute(
      `INSERT INTO etms_employees 
      (tenant_id, customer_id, site_id, emp_code, name, phone, email, gender, department, grade, home_address, home_lat, home_lng, pickup_point, pickup_lat, pickup_lng, eligibility, emergency_contact, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'L2', ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW(), NOW())`,
      [
        tenantId,
        customerId,
        siteId,
        emp.emp_code,
        emp.name,
        emp.phone,
        emp.email,
        emp.gender,
        emp.department,
        emp.home_address,
        emp.home_lat,
        emp.home_lng,
        emp.pickup_point,
        emp.home_lat,
        emp.home_lng,
        eligibilityJson,
        emergencyJson
      ]
    );
    empIds.push({ id: res.insertId, ...emp });
  }

  console.log(`Successfully created ${empIds.length} employees for Vishva Enterprise!`);

  // Create Roster demand for 2026-11-24 (Today) and 2026-11-25 (Tomorrow)
  const dates = ['2026-11-24', '2026-11-25'];
  let rosterCount = 0;

  for (const d of dates) {
    // 1. GEN-1 Morning Login (Pickup) - 10 employees
    for (const emp of empIds) {
      await conn.execute(
        `INSERT INTO etms_rosters 
        (tenant_id, customer_id, site_id, employee_id, shift_id, ride_date, direction, pickup_point, status, source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'login', ?, 'booked', 'admin', NOW(), NOW())`,
        [tenantId, customerId, siteId, emp.id, shiftGen1Id, d, emp.pickup_point]
      );
      rosterCount++;
    }

    // 2. GEN-1 Evening Logout (Drop) - 10 employees
    for (const emp of empIds) {
      await conn.execute(
        `INSERT INTO etms_rosters 
        (tenant_id, customer_id, site_id, employee_id, shift_id, ride_date, direction, pickup_point, status, source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'logout', ?, 'booked', 'admin', NOW(), NOW())`,
        [tenantId, customerId, siteId, emp.id, shiftGen1Id, d, emp.home_address]
      );
      rosterCount++;
    }

    // 3. NGT Shift (Night Login & Logout) - 4 employees
    const nightEmps = [empIds[0], empIds[2], empIds[4], empIds[7]];
    for (const emp of nightEmps) {
      await conn.execute(
        `INSERT INTO etms_rosters 
        (tenant_id, customer_id, site_id, employee_id, shift_id, ride_date, direction, pickup_point, status, source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'login', ?, 'booked', 'admin', NOW(), NOW())`,
        [tenantId, customerId, siteId, emp.id, shiftNgtId, d, emp.pickup_point]
      );
      rosterCount++;

      await conn.execute(
        `INSERT INTO etms_rosters 
        (tenant_id, customer_id, site_id, employee_id, shift_id, ride_date, direction, pickup_point, status, source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'logout', ?, 'booked', 'admin', NOW(), NOW())`,
        [tenantId, customerId, siteId, emp.id, shiftNgtId, d, emp.home_address]
      );
      rosterCount++;
    }
  }

  console.log(`Successfully created ${rosterCount} roster rides across 2026-11-24 and 2026-11-25 for Vishva Enterprise!`);

  await conn.end();
})();
