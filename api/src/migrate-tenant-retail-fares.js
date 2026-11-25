"use strict";
/** Add tenant ownership to retail fare tables without changing existing prices. */
require("./env");
const { sequelize } = require("./db");

const TABLES = [
  "website_outstation_trip_fare",
  "website_local_trip_fare",
  "website_rental_trip_fare",
  "website_outstation_trip_fare_cities",
  "website_outstation_trip_fare_fixed_cities",
];

(async () => {
  await sequelize.authenticate();
  for (const table of TABLES) {
    const [cols] = await sequelize.query(`SHOW COLUMNS FROM \`${table}\` LIKE 'tenant_id'`);
    if (!cols.length) await sequelize.query(`ALTER TABLE \`${table}\` ADD COLUMN tenant_id INT NOT NULL DEFAULT 1 AFTER id`);
    await sequelize.query(`UPDATE \`${table}\` SET tenant_id = 1 WHERE tenant_id IS NULL OR tenant_id = 0`);
  }
  console.log(`tenant-scoped retail fare columns ready: ${TABLES.length} tables`);
  await sequelize.close();
})().catch((e) => { console.error(e.stack || e.message); process.exitCode = 1; });
