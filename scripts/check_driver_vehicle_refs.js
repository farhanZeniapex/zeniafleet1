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

    const [cols] = await conn.query(`
      SELECT TABLE_NAME, COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = 'pulpit_fleet_ops'
        AND (COLUMN_NAME LIKE '%driver%' OR COLUMN_NAME LIKE '%vehicle%')
      ORDER BY TABLE_NAME, COLUMN_NAME
    `);

    console.log('Columns referencing driver or vehicle:');
    const tableSet = new Set(cols.map(c => c.TABLE_NAME));
    for (const tbl of tableSet) {
      const matchingCols = cols.filter(c => c.TABLE_NAME === tbl).map(c => c.COLUMN_NAME);
      const [[{ cnt }]] = await conn.query(`SELECT COUNT(*) as cnt FROM \`${tbl}\``);
      console.log(`${tbl} (${cnt} rows): ${matchingCols.join(', ')}`);
    }

    // Also check documents table: what documentable_type or entity_type exist?
    const [docTypes] = await conn.query(`
      SELECT DISTINCT entity_type, entity_id FROM documents
    `).catch(() => []);
    console.log('\nDocuments distinct entities:', docTypes);

    const [docCols] = await conn.query(`
      SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'pulpit_fleet_ops' AND TABLE_NAME = 'documents'
    `);
    console.log('documents table columns:', docCols.map(c => c.COLUMN_NAME));

    const [docs] = await conn.query(`SELECT * FROM documents LIMIT 10`);
    console.log('Sample documents:', docs);

    await conn.end();
  } catch (err) {
    console.error('Error:', err);
  }
})();
