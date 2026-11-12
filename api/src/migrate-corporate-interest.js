"use strict";
/**
 * Corporate-interest migration: NON-DESTRUCTIVE.
 *
 * Adds the two columns behind the "we also provide corporate cabs: interested?"
 * prompt on the booking confirmation page. Existing bookings default to 0,
 * which is accurate: nobody was ever asked. Safe to run more than once.
 *
 *   node src/migrate-corporate-interest.js
 */
require("./env");
const { sequelize } = require("./db");

const TABLE = "trip_bookings_offline";
const COLUMNS = [
  ["corporate_interest", "TINYINT NOT NULL DEFAULT 0"],
  ["corporate_interest_at", "DATETIME NULL"],
];

async function main() {
  await sequelize.authenticate();
  const existing = await sequelize.getQueryInterface().describeTable(TABLE);

  for (const [name, ddl] of COLUMNS) {
    if (existing[name]) {
      console.log(`· ${name}: already present, untouched`);
      continue;
    }
    await sequelize.query(`ALTER TABLE \`${TABLE}\` ADD COLUMN \`${name}\` ${ddl}`);
    console.log(`· ${name}: added`);
  }

  const [idx] = await sequelize.query(`SHOW INDEX FROM \`${TABLE}\``);
  if (!idx.some((r) => r.Key_name === "idx_corporate_interest")) {
    // the sales desk filters on this; without the index it scans every booking
    await sequelize.query(`CREATE INDEX \`idx_corporate_interest\` ON \`${TABLE}\` (\`corporate_interest\`)`);
    console.log("· idx_corporate_interest: created");
  } else {
    console.log("· idx_corporate_interest: already present, untouched");
  }

  console.log("Corporate-interest migration complete.");
  await sequelize.close();
}

main().catch((e) => { console.error("migration failed:", e.message); process.exit(1); });
